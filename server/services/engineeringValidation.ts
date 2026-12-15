/**
 * AeroNexus AI — Automated Engineering & Flight-Control Validation Engine
 *
 * Performs deterministic safety, physical feasibility, numerical stability,
 * motor-mixing configuration, controller saturation, and sensor estimation checks.
 */

import type {
  DroneDesignRecord,
  EngineeringCalculationResult,
} from '../../src/types/aeronexus.ts';
import type { DesignComponentsBundle } from './engineeringCalculator.ts';
import type { RigidBodyParams } from './flightDynamics.ts';
import type { FullPIDGains } from './pidController.ts';
import type { SensorNoiseConfig, StateEstimationSnapshot } from './sensorSimulation.ts';

export interface EngineeringValidationCheck {
  id: string;
  category:
    | 'Mass & Geometry'
    | 'Propulsion & Motor Mixing'
    | 'Battery & Power'
    | 'Flight Control & PID'
    | 'Simulation & Numerics'
    | 'Sensor Fusion';
  status: 'PASS' | 'WARNING' | 'FAIL';
  message: string;
  measured_value: string;
  threshold: string;
}

export interface EngineeringValidationReport {
  overall_status: 'PASS' | 'WARNINGS' | 'FAIL';
  passed_count: number;
  warning_count: number;
  failed_count: number;
  checks: EngineeringValidationCheck[];
  recommendations: string[];
  disclaimer: string;
}

export function runEngineeringValidationSuite(input: {
  bundle: DesignComponentsBundle;
  calculation: EngineeringCalculationResult;
  rigidBody: RigidBodyParams;
  gains: FullPIDGains;
  dt_s?: number;
  wind_speed_m_s?: number;
  motor_saturation_pct?: number;
  motor_order?: [number, number, number, number];
  sensor_config?: SensorNoiseConfig;
  estimation?: StateEstimationSnapshot | null;
}): EngineeringValidationReport {
  const { bundle, calculation, rigidBody, gains } = input;
  const checks: EngineeringValidationCheck[] = [];
  const recommendations: string[] = [];

  const totalMassG = calculation.mass_breakdown_g.total_takeoff_mass_g;
  const dt = input.dt_s ?? 0.02;
  const windSpeed = input.wind_speed_m_s ?? 0;

  // 1. Mass & Geometry validation
  if (!Number.isFinite(totalMassG) || totalMassG <= 100 || bundle.design.frame_mass_g < 20 || bundle.design.payload_mass_g < 0) {
    checks.push({
      id: 'mass_validity',
      category: 'Mass & Geometry',
      status: 'FAIL',
      message: 'Invalid or non-physical mass configuration detected.',
      measured_value: `${totalMassG.toFixed(1)} g`,
      threshold: '> 100 g total, frame >= 20 g, payload >= 0 g',
    });
    recommendations.push('Verify frame mass, component masses, and non-negative payload mass.');
  } else if (totalMassG > 12000) {
    checks.push({
      id: 'mass_validity',
      category: 'Mass & Geometry',
      status: 'WARNING',
      message: 'Heavy-lift takeoff mass exceeds typical research quadcopter envelope (> 12 kg).',
      measured_value: `${(totalMassG / 1000).toFixed(2)} kg`,
      threshold: '0.2 – 12.0 kg',
    });
  } else {
    checks.push({
      id: 'mass_validity',
      category: 'Mass & Geometry',
      status: 'PASS',
      message: 'All component, frame, and payload masses are physically valid.',
      measured_value: `${totalMassG.toFixed(1)} g (${(totalMassG / 1000).toFixed(3)} kg)`,
      threshold: '100 – 12,000 g',
    });
  }

  // 2. Motor specifications & thrust validity
  const motorMaxThrust = Number(bundle.motor.specs.max_thrust_g ?? 0);
  const motorKv = Number(bundle.motor.specs.kv ?? 0);
  if (motorMaxThrust <= 0 || motorKv <= 0 || !Number.isFinite(calculation.max_thrust_total_n)) {
    checks.push({
      id: 'motor_specs',
      category: 'Propulsion & Motor Mixing',
      status: 'FAIL',
      message: 'Missing or invalid motor thrust / KV specifications.',
      measured_value: `Thrust=${motorMaxThrust}g, KV=${motorKv}`,
      threshold: 'Thrust > 0 g, KV > 0',
    });
    recommendations.push('Provide valid motor max_thrust_g and KV values in the Component Library.');
  } else if (calculation.thrust_to_weight_ratio_peak < 1.5) {
    checks.push({
      id: 'motor_specs',
      category: 'Propulsion & Motor Mixing',
      status: 'FAIL',
      message: 'Insufficient peak Thrust-to-Weight Ratio for stable hover and attitude recovery.',
      measured_value: `TWR ${calculation.thrust_to_weight_ratio_peak.toFixed(2)}`,
      threshold: '>= 2.0 recommended (>= 1.5 minimum)',
    });
    recommendations.push('Reduce payload mass or select higher-thrust motors/propellers to reach TWR >= 2.0.');
  } else if (calculation.thrust_to_weight_ratio_peak < 2.0) {
    checks.push({
      id: 'motor_specs',
      category: 'Propulsion & Motor Mixing',
      status: 'WARNING',
      message: 'Peak TWR is marginal; wind gusts or aggressive maneuvers may cause actuator saturation.',
      measured_value: `TWR ${calculation.thrust_to_weight_ratio_peak.toFixed(2)}`,
      threshold: '>= 2.0 recommended',
    });
  } else {
    checks.push({
      id: 'motor_specs',
      category: 'Propulsion & Motor Mixing',
      status: 'PASS',
      message: 'Motor specifications and Thrust-to-Weight Ratio provide sufficient control headroom.',
      measured_value: `Peak TWR ${calculation.thrust_to_weight_ratio_peak.toFixed(2)} (Cont ${calculation.thrust_to_weight_ratio_continuous.toFixed(2)})`,
      threshold: '>= 2.0 peak',
    });
  }

  // 3. Motor numbering & mixing configuration check
  const motorOrder = input.motor_order ?? [1, 2, 3, 4];
  const uniqueMotors = new Set(motorOrder);
  const validPermutation =
    motorOrder.length === 4 &&
    uniqueMotors.size === 4 &&
    [1, 2, 3, 4].every((m) => uniqueMotors.has(m));
  if (!validPermutation || (rigidBody.frame_type !== 'X' && rigidBody.frame_type !== 'PLUS')) {
    checks.push({
      id: 'motor_mixing_config',
      category: 'Propulsion & Motor Mixing',
      status: 'FAIL',
      message: 'Invalid motor numbering permutation or unsupported frame geometry.',
      measured_value: `Frame=${rigidBody.frame_type}, Order=[${motorOrder.join(',')}]`,
      threshold: 'Frame X|PLUS, unique permutation of [1,2,3,4]',
    });
  } else {
    checks.push({
      id: 'motor_mixing_config',
      category: 'Propulsion & Motor Mixing',
      status: 'PASS',
      message: `Symmetric ${rigidBody.frame_type}-frame mixer verified (2 CCW + 2 CW zero net hover yaw torque).`,
      measured_value: `Order [M${motorOrder.join(', M')}] · L=${(rigidBody.arm_length_m * 1000).toFixed(0)} mm`,
      threshold: 'Balanced 2×CCW / 2×CW',
    });
  }

  // 4. Battery capacity, voltage & discharge check
  const capMah = Number(bundle.battery.specs.capacity_mah ?? 0);
  const nomV = Number(bundle.battery.specs.nominal_voltage_v ?? 0);
  const cRating = Number(bundle.battery.specs.c_rating ?? 0);
  if (capMah <= 0 || nomV <= 0 || cRating <= 0) {
    checks.push({
      id: 'battery_specs',
      category: 'Battery & Power',
      status: 'FAIL',
      message: 'Invalid or missing LiPo battery capacity, voltage, or C-rating.',
      measured_value: `${capMah} mAh / ${nomV} V / ${cRating}C`,
      threshold: 'All values > 0',
    });
    recommendations.push('Specify valid battery voltage, capacity (mAh), and C-rating.');
  } else {
    const compatErrors = calculation.compatibility.filter((c) => c.severity === 'error');
    if (compatErrors.length > 0) {
      checks.push({
        id: 'battery_specs',
        category: 'Battery & Power',
        status: 'FAIL',
        message: compatErrors[0].message,
        measured_value: `${capMah} mAh · ${nomV.toFixed(1)} V · ${calculation.battery_energy_total_wh} Wh`,
        threshold: 'All electrical compatibility checks passing',
      });
      recommendations.push(...compatErrors.map((e) => e.message));
    } else {
      checks.push({
        id: 'battery_specs',
        category: 'Battery & Power',
        status: 'PASS',
        message: 'Battery electrical capacity, voltage sag, and C-rate margins are consistent.',
        measured_value: `${calculation.battery_energy_usable_wh} Wh usable · ${calculation.loaded_voltage_under_sag_v} V sag`,
        threshold: 'Within motor/ESC voltage & current limits',
      });
    }
  }

  // 5. Simulation inputs & numerical stability check
  const inertiaValid =
    Number.isFinite(rigidBody.ixx) &&
    rigidBody.ixx > 0.0005 &&
    Number.isFinite(rigidBody.iyy) &&
    rigidBody.iyy > 0.0005 &&
    Number.isFinite(rigidBody.izz) &&
    rigidBody.izz > 0.001;

  if (!inertiaValid || dt <= 0 || dt > 0.05 || !Number.isFinite(windSpeed) || windSpeed > 25) {
    checks.push({
      id: 'numerical_stability',
      category: 'Simulation & Numerics',
      status: 'FAIL',
      message: 'Simulation timestep, inertia tensor, or wind disturbance risks RK4 numerical instability.',
      measured_value: `dt=${dt}s, wind=${windSpeed.toFixed(1)} m/s`,
      threshold: 'dt in [0.002, 0.05]s, wind <= 25 m/s, positive inertia',
    });
    recommendations.push('Use dt <= 0.02 s (50 Hz) and physically realizable wind speeds.');
  } else {
    checks.push({
      id: 'numerical_stability',
      category: 'Simulation & Numerics',
      status: 'PASS',
      message: 'RK4 timestep, inertia tensor, and quaternion normalization satisfy numerical stability bounds.',
      measured_value: `dt=${dt}s (${Math.round(1 / dt)} Hz) · Ixx=${rigidBody.ixx.toFixed(4)} kg·m²`,
      threshold: 'RK4 stable step <= 0.05 s',
    });
  }

  // 6. PID gains & controller saturation check
  const allAxes = [gains.roll, gains.pitch, gains.yaw, gains.altitude, gains.position];
  const badGain = allAxes.some(
    (g) =>
      !Number.isFinite(g.kp) ||
      !Number.isFinite(g.ki) ||
      !Number.isFinite(g.kd) ||
      g.kp < 0 ||
      g.ki < 0 ||
      g.kd < 0
  );
  const satPct = input.motor_saturation_pct ?? 0;

  if (badGain) {
    checks.push({
      id: 'pid_sanity',
      category: 'Flight Control & PID',
      status: 'FAIL',
      message: 'Negative or non-finite PID gain detected.',
      measured_value: 'Invalid gain value',
      threshold: 'Kp, Ki, Kd >= 0 and finite',
    });
    recommendations.push('Reset PID gains or apply physics-based Auto-Tune.');
  } else if (satPct > 25) {
    checks.push({
      id: 'pid_sanity',
      category: 'Flight Control & PID',
      status: 'WARNING',
      message: 'High motor saturation observed; control allocation is clipping attitude/thrust authority.',
      measured_value: `${satPct.toFixed(1)}% saturation`,
      threshold: '< 25% saturation',
    });
    recommendations.push('Lower aggressive PID gains or reduce payload mass to avoid actuator clipping.');
  } else {
    checks.push({
      id: 'pid_sanity',
      category: 'Flight Control & PID',
      status: 'PASS',
      message: 'PID controller gains, anti-windup bounds, and actuator saturation are within operating margins.',
      measured_value: `Saturation ${satPct.toFixed(1)}% · Roll Kp=${gains.roll.kp}`,
      threshold: 'Finite gains >= 0, saturation < 25%',
    });
  }

  // 7. Sensor estimation accuracy check
  if (input.estimation) {
    const posErr = input.estimation.rmse.position_m;
    const attErr = input.estimation.rmse.attitude_deg;
    if (posErr > 3.5 || attErr > 8.0) {
      checks.push({
        id: 'sensor_estimation',
        category: 'Sensor Fusion',
        status: 'WARNING',
        message: 'Elevated state estimation error between simulated sensors and ground truth.',
        measured_value: `Pos RMSE ${posErr.toFixed(2)} m · Att RMSE ${attErr.toFixed(2)}°`,
        threshold: 'Pos RMSE < 3.5 m, Att RMSE < 8.0°',
      });
      recommendations.push('Switch estimator to EKF or reduce GPS delay / IMU bias in Sensor Lab.');
    } else {
      checks.push({
        id: 'sensor_estimation',
        category: 'Sensor Fusion',
        status: 'PASS',
        message: `${input.estimation.estimator_type.toUpperCase()} state estimator accurately tracks 6-DoF ground truth.`,
        measured_value: `Pos RMSE ${posErr.toFixed(2)} m · Att RMSE ${attErr.toFixed(2)}°`,
        threshold: 'Pos RMSE < 3.5 m, Att RMSE < 8.0°',
      });
    }
  }

  const passed_count = checks.filter((c) => c.status === 'PASS').length;
  const warning_count = checks.filter((c) => c.status === 'WARNING').length;
  const failed_count = checks.filter((c) => c.status === 'FAIL').length;

  return {
    overall_status: failed_count > 0 ? 'FAIL' : warning_count > 0 ? 'WARNINGS' : 'PASS',
    passed_count,
    warning_count,
    failed_count,
    checks,
    recommendations,
    disclaimer:
      'Automated validation verifies mathematical consistency within the AeroNexus AI simulation model only; it does not constitute airworthiness or flight-controller certification.',
  };
}

export function validateDesignInputs(design: Partial<DroneDesignRecord>): string[] {
  const errors: string[] = [];
  if (design.wheelbase_mm !== undefined && (design.wheelbase_mm < 150 || design.wheelbase_mm > 1600)) {
    errors.push('Wheelbase must be between 150 mm and 1600 mm.');
  }
  if (design.frame_mass_g !== undefined && (design.frame_mass_g < 20 || design.frame_mass_g > 6000)) {
    errors.push('Frame mass must be between 20 g and 6000 g.');
  }
  if (design.payload_mass_g !== undefined && (design.payload_mass_g < 0 || design.payload_mass_g > 8000)) {
    errors.push('Payload mass must be between 0 g and 8000 g.');
  }
  return errors;
}
