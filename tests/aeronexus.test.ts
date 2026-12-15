import { describe, it, expect, beforeAll } from 'vitest';
import { initDatabase, db, mapComponentRow, mapDesignRow } from '../server/db.ts';
import {
  calculateEngineeringPerformance,
  GRAVITY_M_S2,
} from '../server/services/engineeringCalculator.ts';
import {
  bodyUpFromQuaternion,
  bodyUpToWorldVector,
  eulerToQuaternion,
  getMotorMixingMatrix,
  integrateRK4,
  mixControlWrenchToMotors,
  motorsToWrench,
  quaternionToEuler,
  type RigidBodyParams,
  type SixDofState,
} from '../server/services/flightDynamics.ts';
import {
  autoTunePIDGains,
  DEFAULT_EXTENDED_GAINS,
  runControlResearchExperiment,
  runPIDStepResponseBenchmark,
  ScalarPID,
} from '../server/services/pidController.ts';
import { SimulatedSensorSuite } from '../server/services/sensorSimulation.ts';
import { runEngineeringValidationSuite } from '../server/services/engineeringValidation.ts';
import { DigitalTwinSimulationEngine } from '../server/services/simulationEngine.ts';
import {
  generateObstacleFreeWaypoints,
  validateAndAnalyzeMission,
} from '../server/services/missionPlanner.ts';
import { runAITelemetryAnalysis } from '../server/services/anomalyDetector.ts';
import * as THREE from 'three';
import {
  buildCssGradientWithDecay,
  computeOpacityDecayFactor,
  DEFAULT_RIBBON_STYLE,
  getActiveGradientStops,
  GRADIENT_PRESETS,
  OPACITY_DECAY_PRESETS,
  sampleMultiStopGradientToColor,
  sampleMultiStopHex,
} from '../src/components/three/trajectoryRibbonUtils.ts';

describe('AeroNexus AI — Full Aerospace Verification Suite', () => {
  beforeAll(() => {
    initDatabase();
  });

  const getDefaultBundle = () => {
    const design = mapDesignRow(
      db.prepare('SELECT * FROM drone_designs WHERE id = 1').get() as Record<string, unknown>
    );
    const getComp = (id: number) =>
      mapComponentRow(
        db.prepare('SELECT * FROM drone_components WHERE id = ?').get(id) as Record<string, unknown>
      );
    const sensors = design.sensor_ids.map(getComp);
    return {
      design,
      motor: getComp(design.motor_id),
      propeller: getComp(design.propeller_id),
      battery: getComp(design.battery_id),
      esc: getComp(design.esc_id),
      sensors,
    };
  };

  it('calculates mass, weight, hover thrust, TWR (peak vs continuous), battery Wh, and endurance accurately', () => {
    const bundle = getDefaultBundle();
    const calc = calculateEngineeringPerformance(bundle);

    const expectedMass =
      bundle.design.frame_mass_g +
      bundle.motor.mass_g * 4 +
      bundle.propeller.mass_g * 4 +
      bundle.esc.mass_g * 4 +
      bundle.battery.mass_g +
      bundle.design.avionics_mass_g +
      bundle.sensors.reduce((a, s) => a + s.mass_g, 0) +
      bundle.design.payload_mass_g;

    expect(calc.mass_breakdown_g.total_takeoff_mass_g).toBeCloseTo(expectedMass, 1);
    expect(calc.weight_n).toBeCloseTo((expectedMass / 1000) * GRAVITY_M_S2, 2);
    expect(calc.hover_thrust_per_motor_n).toBeCloseTo(calc.weight_n / 4, 2);
    expect(calc.max_thrust_total_n).toBeGreaterThan(calc.continuous_thrust_total_n);
    expect(calc.thrust_to_weight_ratio_peak).toBeGreaterThan(calc.thrust_to_weight_ratio_continuous);
    expect(calc.battery_energy_total_wh).toBeCloseTo(14.8 * 5.2, 1);
    expect(calc.battery_energy_usable_wh).toBeCloseTo(14.8 * 5.2 * 0.8, 1);
    expect(calc.loaded_voltage_under_sag_v).toBeLessThan(calc.nominal_voltage_v);
    expect(calc.estimated_flight_time_hover_min).toBeGreaterThan(8);
    expect(calc.estimated_flight_time_hover_min).toBeLessThan(45);
  });

  it('detects incompatible propulsion combinations (voltage & propeller clearance)', () => {
    const bundle = getDefaultBundle();
    const badBundle = {
      ...bundle,
      design: { ...bundle.design, wheelbase_mm: 240 }, // Too small for 10" (254mm) props
      battery: {
        ...bundle.battery,
        specs: { ...bundle.battery.specs, cell_count: 6, nominal_voltage_v: 22.2 }, // Exceeds 4S motor
      },
    };
    const calc = calculateEngineeringPerformance(badBundle);
    const errors = calc.compatibility.filter((c) => c.severity === 'error');
    expect(errors.length).toBeGreaterThanOrEqual(2);
  });

  it('preserves exact wrench roundtrip in X-Frame and Plus-Frame motor mixers', () => {
    for (const frame_type of ['X', 'PLUS'] as const) {
      const rb: RigidBodyParams = {
        mass_kg: 1.9,
        arm_length_m: 0.225,
        frame_type,
        ixx: 0.02,
        iyy: 0.02,
        izz: 0.036,
        max_thrust_per_motor_n: 18,
        drag_linear_n_s_m: 0.28,
        drag_quad_n_s2_m2: 0.14,
        angular_damping_n_m_s: 0.02,
        torque_to_thrust_ratio_m: 0.018,
        max_rpm: 11200,
      };
      const desired = { totalThrustN: 20, tauRollNm: 0.25, tauPitchNm: -0.18, tauYawNm: 0.05 };
      const mixed = mixControlWrenchToMotors(desired, rb);
      const recovered = motorsToWrench(mixed.motorThrustsN, rb);
      expect(recovered.totalThrustN).toBeCloseTo(desired.totalThrustN, 4);
      expect(recovered.tauRollNm).toBeCloseTo(desired.tauRollNm, 4);
      expect(recovered.tauPitchNm).toBeCloseTo(desired.tauPitchNm, 4);
      expect(recovered.tauYawNm).toBeCloseTo(desired.tauYawNm, 4);
    }
  });

  it('maintains unit norm on body-to-world coordinate transforms and RK4 hover equilibrium', () => {
    const v = bodyUpToWorldVector(0.3, -0.2, 1.1);
    expect(Math.hypot(v.x, v.y, v.z)).toBeCloseTo(1.0, 6);

    const rb: RigidBodyParams = {
      mass_kg: 2.0,
      arm_length_m: 0.225,
      frame_type: 'X',
      ixx: 0.02,
      iyy: 0.02,
      izz: 0.036,
      max_thrust_per_motor_n: 20,
      drag_linear_n_s_m: 0.28,
      drag_quad_n_s2_m2: 0.14,
      angular_damping_n_m_s: 0.02,
      torque_to_thrust_ratio_m: 0.018,
      max_rpm: 11200,
    };
    let state: SixDofState = {
      x: 0, y: 12, z: 0, vx: 0, vy: 0, vz: 0, roll: 0, pitch: 0, yaw: 0, p: 0, q: 0, r: 0,
    };
    const hoverWrench = { totalThrustN: 2.0 * GRAVITY_M_S2, tauRollNm: 0, tauPitchNm: 0, tauYawNm: 0 };
    for (let i = 0; i < 100; i++) {
      state = integrateRK4(state, hoverWrench, { x: 0, y: 0, z: 0 }, rb, 0.02).nextState;
    }
    expect(state.y).toBeCloseTo(12.0, 3);
    expect(state.vy).toBeCloseTo(0.0, 3);
  });

  it('tracks altitude and attitude setpoints stably in PID step-response benchmark', () => {
    const rb: RigidBodyParams = {
      mass_kg: 1.9,
      arm_length_m: 0.225,
      frame_type: 'X',
      ixx: 0.02,
      iyy: 0.02,
      izz: 0.036,
      max_thrust_per_motor_n: 16.5,
      drag_linear_n_s_m: 0.28,
      drag_quad_n_s2_m2: 0.14,
      angular_damping_n_m_s: 0.02,
      torque_to_thrust_ratio_m: 0.018,
      max_rpm: 11200,
    };
    const res = runPIDStepResponseBenchmark({
      configName: 'Test Nominal',
      gains: {
        roll: { kp: 5.2, ki: 0.45, kd: 1.55 },
        pitch: { kp: 5.2, ki: 0.45, kd: 1.55 },
        yaw: { kp: 3.4, ki: 0.25, kd: 0.85 },
        altitude: { kp: 4.8, ki: 1.1, kd: 2.9 },
        position: { kp: 1.25, ki: 0.08, kd: 1.15 },
      },
      rigidBody: rb,
    });
    const altMetric = res.metrics.find((m) => m.axis.includes('Altitude'))!;
    expect(altMetric.steady_state_error).toBeLessThan(0.35);
    expect(res.series.length).toBeGreaterThan(100);
  });

  it('validates geofence boundaries, obstacle collisions, and generates obstacle-free detours', () => {
    const wps = [
      { seq: 1, x: 0, z: 0, altitude_m: 12, speed_m_s: 4, hold_time_s: 1 },
      { seq: 2, x: 40, z: 0, altitude_m: 12, speed_m_s: 4, hold_time_s: 1 },
    ];
    const obstacles = [{ id: 'o1', label: 'Tower', x: 20, z: 0, radius_m: 5, height_m: 30 }];

    const blocked = validateAndAnalyzeMission(wps, obstacles, 50, 100);
    expect(blocked.validation_status).toBe('INVALID');

    const detoured = generateObstacleFreeWaypoints(wps, obstacles);
    expect(detoured.length).toBeGreaterThan(wps.length);
    const cleared = validateAndAnalyzeMission(detoured, obstacles, 50, 100);
    expect(cleared.validation_status).toBe('VALID');
  });

  it('achieves high ROC-AUC and F1 score on reproducible Isolation Forest anomaly detection', () => {
    const ai = runAITelemetryAnalysis({ seed: 42, sampleCount: 240, contamination: 0.08, nEstimators: 100 });
    expect(ai.detected_anomalies).toBeGreaterThan(10);
    expect(ai.evaluation_metrics.roc_auc).toBeGreaterThan(0.85);
    expect(ai.evaluation_metrics.f1_score).toBeGreaterThan(0.65);
    expect(ai.regression_performance.r2_score).toBeGreaterThan(0.85);
  });

  it('persists component CRUD safely in SQLite database', () => {
    const res = db
      .prepare(
        `INSERT INTO drone_components (name, category, manufacturer, mass_g, specs_json, is_illustrative, notes)
         VALUES (?, 'sensor', 'Test Lab', 12.5, '{"sensor_type":"LiDAR"}', 1, 'Unit test')`
      )
      .run('Vitest Sensor Probe');
    const id = Number(res.lastInsertRowid);
    const row = db.prepare('SELECT name FROM drone_components WHERE id = ?').get(id) as { name: string };
    expect(row.name).toBe('Vitest Sensor Probe');
    db.prepare('DELETE FROM drone_components WHERE id = ?').run(id);
  });

  it('maintains unit quaternion norm and accurate Euler roundtrip conversion', () => {
    const roll = 0.28;
    const pitch = -0.19;
    const yaw = 1.05;
    const q = eulerToQuaternion(roll, pitch, yaw);
    expect(Math.hypot(q.w, q.x, q.y, q.z)).toBeCloseTo(1.0, 6);

    const back = quaternionToEuler(q);
    expect(back.roll).toBeCloseTo(roll, 5);
    expect(back.pitch).toBeCloseTo(pitch, 5);
    expect(back.yaw).toBeCloseTo(yaw, 5);

    const up = bodyUpFromQuaternion(q);
    expect(Math.hypot(up.x, up.y, up.z)).toBeCloseTo(1.0, 6);
  });

  it('handles thrust saturation with attitude-preserving desaturation and custom motor numbering', () => {
    const rb: RigidBodyParams = {
      mass_kg: 1.9,
      arm_length_m: 0.225,
      frame_type: 'X',
      ixx: 0.02,
      iyy: 0.02,
      izz: 0.036,
      max_thrust_per_motor_n: 10,
      drag_linear_n_s_m: 0.28,
      drag_quad_n_s2_m2: 0.14,
      angular_damping_n_m_s: 0.02,
      torque_to_thrust_ratio_m: 0.018,
      max_rpm: 11200,
      motor_order: [1, 3, 2, 4],
    };
    const matrix = getMotorMixingMatrix(rb);
    expect(matrix.map((m) => m.motor_label)).toEqual(['M1', 'M3', 'M2', 'M4']);

    // High collective thrust + roll torque causes top motor saturation -> desaturation preserves roll torque
    const mixed = mixControlWrenchToMotors(
      { totalThrustN: 39.5, tauRollNm: 0.35, tauPitchNm: 0, tauYawNm: 0 },
      rb
    );
    expect(mixed.saturated).toBe(true);
    expect(mixed.motorThrustsN.every((t) => t >= 0 && t <= rb.max_thrust_per_motor_n)).toBe(true);
    expect(mixed.actualWrench.tauRollNm).toBeCloseTo(0.35, 2);
  });

  it('enforces anti-windup clamping, derivative filtering, and inertia-scaled PID auto-tuning', () => {
    const pid = new ScalarPID(0.5, 2.0);
    let out = 0;
    for (let i = 0; i < 60; i++) {
      out = pid.step(5.0, { kp: 1.5, ki: 2.0, kd: 0.2 }, 0.02, undefined, 0.7);
    }
    expect(out).toBeLessThanOrEqual(2.0);
    expect(pid.isSaturated()).toBe(true);

    const lightRb: RigidBodyParams = {
      mass_kg: 1.2, arm_length_m: 0.2, frame_type: 'X', ixx: 0.012, iyy: 0.012, izz: 0.022,
      max_thrust_per_motor_n: 14, drag_linear_n_s_m: 0.25, drag_quad_n_s2_m2: 0.12,
      angular_damping_n_m_s: 0.02, torque_to_thrust_ratio_m: 0.018, max_rpm: 11200,
    };
    const heavyRb: RigidBodyParams = { ...lightRb, mass_kg: 3.6, ixx: 0.045, iyy: 0.045, izz: 0.08 };
    const lightGains = autoTunePIDGains(lightRb, 'nominal');
    const heavyGains = autoTunePIDGains(heavyRb, 'nominal');
    expect(heavyGains.roll.kp).toBeGreaterThan(lightGains.roll.kp);
    expect(heavyGains.altitude.kp).toBeGreaterThan(lightGains.altitude.kp);
  });

  it('simulates noisy/delayed sensors and verifies EKF and Complementary Filter tracking accuracy', () => {
    const truth: SixDofState = {
      x: 3.0, y: 10.0, z: -2.0, vx: 0.4, vy: 0.0, vz: -0.2, roll: 0.08, pitch: -0.06, yaw: 0.3, p: 0, q: 0, r: 0,
    };
    for (const estType of ['ekf', 'complementary'] as const) {
      const suite = new SimulatedSensorSuite({ estimator_type: estType, seed: 2026 });
      suite.reset(truth);
      let latest = suite.step(truth, { x: 0, y: 0, z: 0 }, 0.02, 0.02);
      for (let i = 2; i <= 150; i++) {
        latest = suite.step(truth, { x: 0, y: 0, z: 0 }, i * 0.02, 0.02);
      }
      expect(latest.sensors.is_simulated).toBe(true);
      expect(latest.estimation.is_simulated).toBe(true);
      expect(latest.estimation.estimator_type).toBe(estType);
      expect(latest.estimation.rmse.position_m).toBeLessThan(1.8);
      expect(latest.estimation.rmse.attitude_deg).toBeLessThan(5.0);
    }
  });

  it('executes closed-loop stability research experiment under wind and returns step metrics', () => {
    const rb: RigidBodyParams = {
      mass_kg: 1.9, arm_length_m: 0.225, frame_type: 'X', ixx: 0.02, iyy: 0.02, izz: 0.036,
      max_thrust_per_motor_n: 16.5, drag_linear_n_s_m: 0.28, drag_quad_n_s2_m2: 0.14,
      angular_damping_n_m_s: 0.02, torque_to_thrust_ratio_m: 0.018, max_rpm: 11200,
    };
    const res = runControlResearchExperiment({
      name: 'Vitest Wind Rejection',
      rigidBody: rb,
      gains: DEFAULT_EXTENDED_GAINS,
      dt_s: 0.02,
      duration_s: 8,
      wind_x: 2.0,
      wind_z: 1.0,
      step_x_m: 3.0,
      step_y_m: 6.0,
      step_z_m: 1.0,
      step_yaw_deg: 25,
      battery_voltage_v: 14.8,
      battery_capacity_mah: 5200,
    });
    expect(res.is_simulated).toBe(true);
    expect(res.summary.steady_state_error_alt_m).toBeLessThan(0.5);
    expect(res.summary.twr_peak).toBeGreaterThan(2.5);
    expect(res.series.length).toBeGreaterThan(100);
  });

  it('detects invalid engineering parameters via Automated Engineering Validation Suite', () => {
    const bundle = getDefaultBundle();
    const calc = calculateEngineeringPerformance(bundle);
    const rb: RigidBodyParams = {
      mass_kg: calc.mass_breakdown_g.total_takeoff_mass_kg,
      arm_length_m: bundle.design.wheelbase_mm / 2000,
      frame_type: bundle.design.frame_type,
      ixx: calc.moments_of_inertia_kg_m2.ixx,
      iyy: calc.moments_of_inertia_kg_m2.iyy,
      izz: calc.moments_of_inertia_kg_m2.izz,
      max_thrust_per_motor_n: calc.max_thrust_total_n / 4,
      drag_linear_n_s_m: 0.28,
      drag_quad_n_s2_m2: 0.14,
      angular_damping_n_m_s: 0.02,
      torque_to_thrust_ratio_m: 0.018,
      max_rpm: 11200,
    };

    const goodReport = runEngineeringValidationSuite({
      bundle,
      calculation: calc,
      rigidBody: rb,
      gains: DEFAULT_EXTENDED_GAINS,
      dt_s: 0.02,
      motor_order: [1, 2, 3, 4],
    });
    expect(goodReport.failed_count).toBe(0);

    const badReport = runEngineeringValidationSuite({
      bundle: { ...bundle, design: { ...bundle.design, payload_mass_g: -50 } },
      calculation: { ...calc, thrust_to_weight_ratio_peak: 1.1 },
      rigidBody: rb,
      gains: { ...DEFAULT_EXTENDED_GAINS, roll: { kp: -2, ki: 0, kd: 0 } },
      dt_s: 0.2,
      motor_order: [1, 1, 2, 3],
    });
    expect(badReport.overall_status).toBe('FAIL');
    expect(badReport.failed_count).toBeGreaterThanOrEqual(4);
  });

  it('supports all 7 simulated flight control modes in DigitalTwinSimulationEngine', () => {
    const eng = new DigitalTwinSimulationEngine();
    eng.loadDesignFromDb(1);
    const modes = ['MANUAL', 'STABILIZE', 'ALTITUDE_HOLD', 'POSITION_HOLD', 'WAYPOINT_NAV', 'MISSION_AUTO', 'EMERGENCY_STOP'] as const;
    for (const mode of modes) {
      const snap = eng.handleCommand('set_flight_mode', { mode });
      expect(snap.flight_mode).toBe(mode);
      expect(snap.is_simulated).toBe(true);
      expect(snap.certified_flight_controller).toBe(false);
    }
  });
  it('validates multi-stop gradient presets, reversal, and 6-stop positioned color sampling', () => {
    expect(GRADIENT_PRESETS.length).toBeGreaterThanOrEqual(10);
    for (const preset of GRADIENT_PRESETS) {
      expect(preset.stops.length).toBeGreaterThanOrEqual(4);
      expect(preset.stops.length).toBeLessThanOrEqual(6);
      for (let i = 1; i < preset.stops.length; i++) {
        expect(preset.stops[i].position).toBeGreaterThanOrEqual(preset.stops[i - 1].position);
      }
    }

    const machPreset = GRADIENT_PRESETS.find((p) => p.id === 'mach')!;
    expect(machPreset.stops.length).toBe(6);

    const forwardStops = getActiveGradientStops({
      ...DEFAULT_RIBBON_STYLE,
      gradientPreset: 'mach',
      reverseGradient: false,
    });
    const reversedStops = getActiveGradientStops({
      ...DEFAULT_RIBBON_STYLE,
      gradientPreset: 'mach',
      reverseGradient: true,
    });
    expect(reversedStops[0].color).toBe(forwardStops[forwardStops.length - 1].color);
    expect(reversedStops[reversedStops.length - 1].color).toBe(forwardStops[0].color);

    // Sample positioned stops into THREE.Color
    const positions = forwardStops.map((s) => s.position);
    const colors = forwardStops.map((s) => new THREE.Color(s.color));
    const out = new THREE.Color();
    sampleMultiStopGradientToColor(0, positions, colors, forwardStops.length, 'smooth', out);
    expect(out.r).toBeCloseTo(colors[0].r, 4);
    sampleMultiStopGradientToColor(1, positions, colors, forwardStops.length, 'smooth', out);
    expect(out.r).toBeCloseTo(colors[colors.length - 1].r, 4);

    // Hex sampler matches endpoints cleanly
    expect(sampleMultiStopHex(0, forwardStops, 'smooth')).toBe(forwardStops[0].color);
    expect(sampleMultiStopHex(1, forwardStops, 'smooth')).toBe(forwardStops[forwardStops.length - 1].color);
  });

  it('computes accurate opacity decay curves, monotonicity, floor clamping, and CSS preview', () => {
    expect(OPACITY_DECAY_PRESETS.length).toBeGreaterThanOrEqual(5);

    // Flat (none) returns 1.0 everywhere
    expect(computeOpacityDecayFactor(0, 'none', 2.0, 0.1)).toBe(1.0);
    expect(computeOpacityDecayFactor(0.5, 'none', 2.0, 0.1)).toBe(1.0);
    expect(computeOpacityDecayFactor(1, 'none', 2.0, 0.1)).toBe(1.0);

    // Linear, exponential, smoothstep respect tailFloor at 0, 1.0 at 1, and monotonicity
    for (const curve of ['linear', 'exponential', 'smoothstep'] as const) {
      const f0 = computeOpacityDecayFactor(0, curve, 1.8, 0.15);
      const fMid = computeOpacityDecayFactor(0.5, curve, 1.8, 0.15);
      const f1 = computeOpacityDecayFactor(1, curve, 1.8, 0.15);
      expect(f0).toBeCloseTo(0.15, 5);
      expect(f1).toBeCloseTo(1.0, 5);
      expect(fMid).toBeGreaterThanOrEqual(f0);
      expect(fMid).toBeLessThanOrEqual(f1);
    }

    // Higher exponential decay rate fades mid-trail faster than lower rate
    const gentle = computeOpacityDecayFactor(0.5, 'exponential', 0.8, 0.05);
    const steep = computeOpacityDecayFactor(0.5, 'exponential', 3.0, 0.05);
    expect(steep).toBeLessThan(gentle);

    const preview = buildCssGradientWithDecay(getActiveGradientStops(DEFAULT_RIBBON_STYLE), DEFAULT_RIBBON_STYLE);
    expect(preview.startsWith('linear-gradient(90deg,')).toBe(true);
    expect(preview).toContain('rgba(');
  });
});

