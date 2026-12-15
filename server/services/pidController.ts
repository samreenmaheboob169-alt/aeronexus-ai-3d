/**
 * AeroNexus AI — 7-Loop Cascaded PID Flight Controller, Derivative Filter,
 * Anti-Windup, Physics-Based Auto-Tuner & Closed-Loop Stability Research Lab
 *
 * Implements:
 *   u(t) = Kp * e(t) + Ki * integral(e(t) dt) + Kd * d_filtered(e(t))/dt
 * across:
 *   1. Roll angle (phi)
 *   2. Pitch angle (theta)
 *   3. Yaw angle (psi)
 *   4. Altitude (y)
 *   5. Vertical velocity (vy)
 *   6. Horizontal position (x, z)
 *   7. Angular rate (p, q, r)
 */

import type {
  PIDAxisGains,
  PIDAxisMetrics,
  PIDSimulationResult,
  PIDStepResponsePoint,
} from '../../src/types/aeronexus.ts';
import { GRAVITY_M_S2 } from './engineeringCalculator.ts';
import {
  eulerToQuaternion,
  integrateRK4,
  mixControlWrenchToMotors,
  wrapAngleRad,
  type ControlWrench,
  type RigidBodyParams,
  type SixDofState,
} from './flightDynamics.ts';
import {
  DEFAULT_SENSOR_CONFIG,
  SimulatedSensorSuite,
  type SensorNoiseConfig,
} from './sensorSimulation.ts';

export interface FullPIDGains {
  roll: PIDAxisGains;
  pitch: PIDAxisGains;
  yaw: PIDAxisGains;
  altitude: PIDAxisGains;
  position: PIDAxisGains;
  vertical_velocity?: PIDAxisGains;
  angular_rate?: PIDAxisGains;
  derivative_filter_alpha?: number; // 0.1..0.95 low-pass filter smoothing factor
}

export const DEFAULT_EXTENDED_GAINS: Required<FullPIDGains> = {
  roll: { kp: 5.2, ki: 0.45, kd: 1.55 },
  pitch: { kp: 5.2, ki: 0.45, kd: 1.55 },
  yaw: { kp: 3.4, ki: 0.25, kd: 0.85 },
  altitude: { kp: 4.8, ki: 1.1, kd: 2.9 },
  position: { kp: 1.25, ki: 0.08, kd: 1.15 },
  vertical_velocity: { kp: 2.2, ki: 0.35, kd: 0.18 },
  angular_rate: { kp: 1.35, ki: 0.08, kd: 0.04 },
  derivative_filter_alpha: 0.72,
};

export function normalizeFullGains(gains: FullPIDGains): Required<FullPIDGains> {
  return {
    roll: gains.roll ?? DEFAULT_EXTENDED_GAINS.roll,
    pitch: gains.pitch ?? DEFAULT_EXTENDED_GAINS.pitch,
    yaw: gains.yaw ?? DEFAULT_EXTENDED_GAINS.yaw,
    altitude: gains.altitude ?? DEFAULT_EXTENDED_GAINS.altitude,
    position: gains.position ?? DEFAULT_EXTENDED_GAINS.position,
    vertical_velocity: gains.vertical_velocity ?? DEFAULT_EXTENDED_GAINS.vertical_velocity,
    angular_rate: gains.angular_rate ?? DEFAULT_EXTENDED_GAINS.angular_rate,
    derivative_filter_alpha: Math.max(
      0.1,
      Math.min(0.95, Number(gains.derivative_filter_alpha ?? DEFAULT_EXTENDED_GAINS.derivative_filter_alpha))
    ),
  };
}

/**
 * Analytical physics-based auto-tuner scaling PID gains to mass, inertia tensor, and actuator headroom.
 */
export function autoTunePIDGains(
  params: RigidBodyParams,
  profile: 'conservative' | 'nominal' | 'aggressive' = 'nominal'
): Required<FullPIDGains> {
  const massScale = Math.sqrt(Math.max(0.4, params.mass_kg / 1.85));
  const inertiaScale = Math.sqrt(Math.max(0.4, params.ixx / 0.0195));
  const yawInertiaScale = Math.sqrt(Math.max(0.4, params.izz / 0.0365));

  const mult =
    profile === 'aggressive'
      ? { kp: 1.48, ki: 1.55, kd: 0.82, alpha: 0.8 }
      : profile === 'conservative'
      ? { kp: 0.68, ki: 0.55, kd: 1.32, alpha: 0.6 }
      : { kp: 1.0, ki: 1.0, kd: 1.0, alpha: 0.72 };

  const r = (v: number) => Number(Math.max(0.01, v).toFixed(2));

  return {
    roll: {
      kp: r(5.2 * inertiaScale * mult.kp),
      ki: r(0.45 * inertiaScale * mult.ki),
      kd: r(1.55 * inertiaScale * mult.kd),
    },
    pitch: {
      kp: r(5.2 * inertiaScale * mult.kp),
      ki: r(0.45 * inertiaScale * mult.ki),
      kd: r(1.55 * inertiaScale * mult.kd),
    },
    yaw: {
      kp: r(3.4 * yawInertiaScale * mult.kp),
      ki: r(0.25 * yawInertiaScale * mult.ki),
      kd: r(0.85 * yawInertiaScale * mult.kd),
    },
    altitude: {
      kp: r(4.8 * massScale * mult.kp),
      ki: r(1.1 * massScale * mult.ki),
      kd: r(2.9 * massScale * mult.kd),
    },
    position: {
      kp: r(1.25 * mult.kp),
      ki: r(0.08 * mult.ki),
      kd: r(1.15 * mult.kd),
    },
    vertical_velocity: {
      kp: r(2.2 * massScale * mult.kp),
      ki: r(0.35 * massScale * mult.ki),
      kd: r(0.18 * mult.kd),
    },
    angular_rate: {
      kp: r(1.35 * inertiaScale * mult.kp),
      ki: r(0.08 * mult.ki),
      kd: r(0.04 * mult.kd),
    },
    derivative_filter_alpha: mult.alpha,
  };
}

export class ScalarPID {
  private integral = 0;
  private prevError = 0;
  private filteredDerivative = 0;
  private initialized = false;
  private lastSaturated = false;
  private readonly integralLimit: number;
  private readonly outputLimit: number;

  constructor(integralLimit = 10, outputLimit = 50) {
    this.integralLimit = integralLimit;
    this.outputLimit = outputLimit;
  }

  reset(): void {
    this.integral = 0;
    this.prevError = 0;
    this.filteredDerivative = 0;
    this.initialized = false;
    this.lastSaturated = false;
  }

  public isSaturated(): boolean {
    return this.lastSaturated;
  }

  public getIntegral(): number {
    return this.integral;
  }

  step(
    error: number,
    gains: PIDAxisGains,
    dt: number,
    measuredRate?: number,
    dFilterAlpha = 0.72
  ): number {
    let rawDerivative: number;
    if (measuredRate !== undefined) {
      // Derivative-on-measurement avoids derivative kick on step setpoints
      rawDerivative = -measuredRate;
    } else if (!this.initialized) {
      rawDerivative = 0;
      this.initialized = true;
    } else {
      rawDerivative = (error - this.prevError) / Math.max(dt, 1e-4);
    }
    this.prevError = error;

    // First-order low-pass derivative filter
    const alpha = Math.max(0.1, Math.min(1.0, dFilterAlpha));
    this.filteredDerivative = alpha * rawDerivative + (1 - alpha) * this.filteredDerivative;

    // Anti-windup conditional integration: freeze integral when saturated in same direction
    const provisionalIntegral = Math.max(
      -this.integralLimit,
      Math.min(this.integralLimit, this.integral + error * dt)
    );
    const provisionalOut =
      gains.kp * error + gains.ki * provisionalIntegral + gains.kd * this.filteredDerivative;

    const wouldSaturateHigh = provisionalOut > this.outputLimit && error > 0;
    const wouldSaturateLow = provisionalOut < -this.outputLimit && error < 0;
    if (!wouldSaturateHigh && !wouldSaturateLow) {
      this.integral = provisionalIntegral;
    }

    const unclamped =
      gains.kp * error + gains.ki * this.integral + gains.kd * this.filteredDerivative;
    const clamped = Math.max(-this.outputLimit, Math.min(this.outputLimit, unclamped));
    this.lastSaturated = Math.abs(unclamped - clamped) > 1e-6;
    return clamped;
  }
}

export interface ControllerDirectOverride {
  roll_rad?: number;
  pitch_rad?: number;
  yaw_rate_rad_s?: number;
  manual_throttle_norm?: number; // 0..1 for MANUAL / STABILIZE
  rate_mode?: boolean; // true for MANUAL acro rate control
  roll_rate_rad_s?: number;
  pitch_rate_rad_s?: number;
  altitude_hold_only?: boolean;
}

export interface ControllerDiagnostics {
  anti_windup_active: boolean;
  saturated_axes: string[];
  vertical_vel_sp_m_s: number;
  desired_attitude_deg: { roll: number; pitch: number; yaw: number };
}

export class CascadedFlightController {
  private rollPid = new ScalarPID(1.2, 4.0);
  private pitchPid = new ScalarPID(1.2, 4.0);
  private yawPid = new ScalarPID(0.8, 1.5);
  private altPid = new ScalarPID(8.0, 25.0);
  private vzPid = new ScalarPID(4.0, 14.0);
  private posXPid = new ScalarPID(3.0, 0.38); // output desired tilt rad (~22 deg max)
  private posZPid = new ScalarPID(3.0, 0.38);
  private ratePPid = new ScalarPID(0.6, 3.0);
  private rateQPid = new ScalarPID(0.6, 3.0);
  private rateRPid = new ScalarPID(0.5, 1.5);

  private lastDiagnostics: ControllerDiagnostics = {
    anti_windup_active: false,
    saturated_axes: [],
    vertical_vel_sp_m_s: 0,
    desired_attitude_deg: { roll: 0, pitch: 0, yaw: 0 },
  };

  reset(): void {
    this.rollPid.reset();
    this.pitchPid.reset();
    this.yawPid.reset();
    this.altPid.reset();
    this.vzPid.reset();
    this.posXPid.reset();
    this.posZPid.reset();
    this.ratePPid.reset();
    this.rateQPid.reset();
    this.rateRPid.reset();
  }

  public getDiagnostics(): ControllerDiagnostics {
    return this.lastDiagnostics;
  }

  computeControlWrench(
    state: SixDofState,
    setpoint: { x: number; y: number; z: number; yaw_rad: number },
    gainsInput: FullPIDGains,
    params: RigidBodyParams,
    dt: number,
    override?: ControllerDirectOverride
  ): ControlWrench {
    const gains = normalizeFullGains(gainsInput);
    const dAlpha = gains.derivative_filter_alpha;
    const gravity = params.gravity_m_s2 ?? GRAVITY_M_S2;
    const hoverThrust = params.mass_kg * gravity;
    const maxTotalThrust = params.max_thrust_per_motor_n * 4;

    // 1. Direct Manual Rate Mode (Acro / Manual)
    if (override?.rate_mode) {
      const targetP = override.roll_rate_rad_s ?? 0;
      const targetQ = override.pitch_rate_rad_s ?? 0;
      const targetR = override.yaw_rate_rad_s ?? 0;
      const throttleNorm = Math.max(0, Math.min(1, override.manual_throttle_norm ?? hoverThrust / Math.max(1, maxTotalThrust)));
      const totalThrustN = throttleNorm * maxTotalThrust;
      const tauRollNm = this.ratePPid.step(targetP - state.p, gains.angular_rate, dt, undefined, dAlpha) * params.ixx * 16;
      const tauPitchNm = this.rateQPid.step(targetQ - state.q, gains.angular_rate, dt, undefined, dAlpha) * params.iyy * 16;
      const tauYawNm = this.rateRPid.step(targetR - state.r, gains.angular_rate, dt, undefined, dAlpha) * params.izz * 10;

      this.updateDiagnostics(0, state.roll, state.pitch, state.yaw);
      return { totalThrustN, tauRollNm, tauPitchNm, tauYawNm };
    }

    // 2. Outer Horizontal Position Control (World X/Z error -> Body-frame desired pitch/roll)
    const maxTiltRad = 0.42; // ~24 deg research envelope limit
    let desiredRoll: number;
    let desiredPitch: number;

    if (override?.roll_rad !== undefined || override?.pitch_rad !== undefined || override?.altitude_hold_only) {
      desiredRoll = Math.max(-maxTiltRad, Math.min(maxTiltRad, override.roll_rad ?? 0));
      desiredPitch = Math.max(-maxTiltRad, Math.min(maxTiltRad, override.pitch_rad ?? 0));
    } else {
      const errX = setpoint.x - state.x;
      const errZ = setpoint.z - state.z;
      const accXCmd = this.posXPid.step(errX, gains.position, dt, state.vx, dAlpha);
      const accZCmd = this.posZPid.step(errZ, gains.position, dt, state.vz, dAlpha);

      const cy = Math.cos(state.yaw);
      const sy = Math.sin(state.yaw);
      const bodyRightCmd = cy * accXCmd - sy * accZCmd;
      const bodyFwdCmd = sy * accXCmd + cy * accZCmd;

      desiredRoll = Math.max(-maxTiltRad, Math.min(maxTiltRad, -bodyRightCmd));
      desiredPitch = Math.max(-maxTiltRad, Math.min(maxTiltRad, bodyFwdCmd));
    }

    // 3. Altitude + Vertical Velocity Cascaded PID -> Vertical thrust with hover feedforward & tilt compensation
    let totalThrustN: number;
    let vzSetpoint = 0;
    const tiltCos = Math.max(0.6, Math.cos(state.roll) * Math.cos(state.pitch));

    if (override?.manual_throttle_norm !== undefined) {
      totalThrustN = Math.max(0, Math.min(maxTotalThrust, override.manual_throttle_norm * maxTotalThrust));
    } else {
      const altErr = setpoint.y - state.y;
      const altAccelCmd = this.altPid.step(altErr, gains.altitude, dt, state.vy, dAlpha);
      vzSetpoint = Math.max(-4.5, Math.min(4.5, altErr * 1.15));
      const vzTrim = this.vzPid.step(vzSetpoint - state.vy, gains.vertical_velocity, dt, undefined, dAlpha) * 0.22;
      totalThrustN = Math.max(
        0,
        Math.min(maxTotalThrust, (hoverThrust + (altAccelCmd + vzTrim) * params.mass_kg) / tiltCos)
      );
    }

    // 4. Inner Attitude Angle + Angular Rate Damping PID -> Body torques scaled by moments of inertia
    const rollErr = desiredRoll - state.roll;
    const pitchErr = desiredPitch - state.pitch;
    const yawErr = wrapAngleRad(setpoint.yaw_rad - state.yaw);

    const tauRollNm = this.rollPid.step(rollErr, gains.roll, dt, state.p, dAlpha) * params.ixx * 16;
    const tauPitchNm = this.pitchPid.step(pitchErr, gains.pitch, dt, state.q, dAlpha) * params.iyy * 16;
    const tauYawNm =
      override?.yaw_rate_rad_s !== undefined
        ? this.rateRPid.step(override.yaw_rate_rad_s - state.r, gains.angular_rate, dt, undefined, dAlpha) * params.izz * 10
        : this.yawPid.step(yawErr, gains.yaw, dt, state.r, dAlpha) * params.izz * 10;

    this.updateDiagnostics(vzSetpoint, desiredRoll, desiredPitch, setpoint.yaw_rad);
    return { totalThrustN, tauRollNm, tauPitchNm, tauYawNm };
  }

  private updateDiagnostics(vzSp: number, rollRad: number, pitchRad: number, yawRad: number): void {
    const saturatedAxes: string[] = [];
    if (this.rollPid.isSaturated()) saturatedAxes.push('Roll');
    if (this.pitchPid.isSaturated()) saturatedAxes.push('Pitch');
    if (this.yawPid.isSaturated()) saturatedAxes.push('Yaw');
    if (this.altPid.isSaturated()) saturatedAxes.push('Altitude');
    if (this.vzPid.isSaturated()) saturatedAxes.push('VertVel');
    if (this.posXPid.isSaturated() || this.posZPid.isSaturated()) saturatedAxes.push('Position');

    this.lastDiagnostics = {
      anti_windup_active: saturatedAxes.length > 0,
      saturated_axes: saturatedAxes,
      vertical_vel_sp_m_s: Number(vzSp.toFixed(2)),
      desired_attitude_deg: {
        roll: Number(((rollRad * 180) / Math.PI).toFixed(1)),
        pitch: Number(((pitchRad * 180) / Math.PI).toFixed(1)),
        yaw: Number(((yawRad * 180) / Math.PI).toFixed(1)),
      },
    };
  }
}

function evaluateStepMetrics(
  axis: string,
  times: number[],
  values: number[],
  initialVal: number,
  targetVal: number
): PIDAxisMetrics {
  const stepSize = targetVal - initialVal;
  if (Math.abs(stepSize) < 1e-6) {
    return {
      axis,
      overshoot_pct: 0,
      settling_time_s: 0,
      rise_time_s: 0,
      steady_state_error: 0,
      stability_observation: 'No step excitation applied.',
    };
  }

  let peakDeviation = 0;
  let t10: number | null = null;
  let t90: number | null = null;
  const band = Math.abs(stepSize) * 0.025; // 2.5% settling band

  for (let i = 0; i < values.length; i++) {
    const progress = (values[i] - initialVal) / stepSize;
    if (progress >= 0.1 && t10 === null) t10 = times[i];
    if (progress >= 0.9 && t90 === null) t90 = times[i];
    if (progress > 1) {
      peakDeviation = Math.max(peakDeviation, (progress - 1) * 100);
    }
  }

  let settlingTime: number | null = null;
  for (let i = values.length - 1; i >= 0; i--) {
    if (Math.abs(values[i] - targetVal) > band) {
      settlingTime = i < values.length - 1 ? times[i + 1] : null;
      break;
    }
    if (i === 0) settlingTime = times[0];
  }

  const finalErr = Math.abs(targetVal - values[values.length - 1]);
  const riseTime = t10 !== null && t90 !== null ? Number((t90 - t10).toFixed(3)) : null;

  let observation = 'Well-damped convergent tracking.';
  if (peakDeviation > 22) {
    observation = 'Underdamped oscillation — consider increasing Kd or reducing Kp.';
  } else if (peakDeviation > 10) {
    observation = 'Moderate overshoot; responsive tracking with slight ringing.';
  } else if (settlingTime === null || finalErr > Math.abs(stepSize) * 0.05) {
    observation = 'Slow convergence or residual steady-state error — consider increasing Ki or Kp.';
  } else if (peakDeviation < 1.5 && (riseTime ?? 99) > 1.2) {
    observation = 'Overdamped smooth response — stable for heavy optical payloads.';
  }

  return {
    axis,
    overshoot_pct: Number(peakDeviation.toFixed(2)),
    settling_time_s: settlingTime !== null ? Number(settlingTime.toFixed(2)) : null,
    rise_time_s: riseTime,
    steady_state_error: Number(finalErr.toFixed(3)),
    stability_observation: observation,
  };
}

export function runPIDStepResponseBenchmark(params: {
  configName: string;
  gains: FullPIDGains;
  rigidBody: RigidBodyParams;
  duration_s?: number;
  dt_s?: number;
  step_altitude_m?: number;
  step_roll_deg?: number;
  step_pitch_deg?: number;
  step_yaw_deg?: number;
}): PIDSimulationResult {
  const dt = params.dt_s ?? 0.02;
  const duration = params.duration_s ?? 8.0;
  const steps = Math.round(duration / dt);

  const targetAlt = params.step_altitude_m ?? 5.0;
  const targetRollDeg = params.step_roll_deg ?? 12.0;
  const targetPitchDeg = params.step_pitch_deg ?? 10.0;
  const targetYawDeg = params.step_yaw_deg ?? 30.0;

  const ctrl = new CascadedFlightController();
  let state: SixDofState = {
    x: 0,
    y: 0.5,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    roll: 0,
    pitch: 0,
    yaw: 0,
    p: 0,
    q: 0,
    r: 0,
  };

  const series: PIDStepResponsePoint[] = [];
  const times: number[] = [];
  const alts: number[] = [];
  const rolls: number[] = [];
  const pitches: number[] = [];
  const yaws: number[] = [];

  for (let i = 0; i <= steps; i++) {
    const t = Number((i * dt).toFixed(3));
    const stepOn = t >= 0.4;
    const spAlt = stepOn ? targetAlt : 0.5;
    const spRollRad = stepOn ? (targetRollDeg * Math.PI) / 180 : 0;
    const spPitchRad = stepOn ? (targetPitchDeg * Math.PI) / 180 : 0;
    const spYawRad = stepOn ? (targetYawDeg * Math.PI) / 180 : 0;

    const wrench = ctrl.computeControlWrench(
      state,
      { x: state.x, y: spAlt, z: state.z, yaw_rad: spYawRad },
      params.gains,
      params.rigidBody,
      dt,
      { roll_rad: spRollRad, pitch_rad: spPitchRad }
    );
    const mixed = mixControlWrenchToMotors(wrench, params.rigidBody);
    const { nextState } = integrateRK4(state, mixed.actualWrench, { x: 0, y: 0, z: 0 }, params.rigidBody, dt);

    const rollDeg = (state.roll * 180) / Math.PI;
    const pitchDeg = (state.pitch * 180) / Math.PI;
    const yawDeg = (state.yaw * 180) / Math.PI;

    if (stepOn) {
      times.push(Number((t - 0.4).toFixed(3)));
      alts.push(state.y);
      rolls.push(rollDeg);
      pitches.push(pitchDeg);
      yaws.push(yawDeg);
    }

    if (i % 2 === 0) {
      series.push({
        time_s: t,
        setpoint_roll: stepOn ? targetRollDeg : 0,
        actual_roll: Number(rollDeg.toFixed(2)),
        setpoint_pitch: stepOn ? targetPitchDeg : 0,
        actual_pitch: Number(pitchDeg.toFixed(2)),
        setpoint_yaw: stepOn ? targetYawDeg : 0,
        actual_yaw: Number(yawDeg.toFixed(2)),
        setpoint_alt: Number(spAlt.toFixed(2)),
        actual_alt: Number(state.y.toFixed(3)),
        error_alt: Number((spAlt - state.y).toFixed(3)),
        controller_output_n: Number(mixed.actualWrench.totalThrustN.toFixed(2)),
      });
    }
    state = nextState;
  }

  return {
    config_name: params.configName,
    dt_s: dt,
    duration_s: duration,
    series,
    metrics: [
      evaluateStepMetrics('Altitude (m)', times, alts, 0.5, targetAlt),
      evaluateStepMetrics('Roll (deg)', times, rolls, 0, targetRollDeg),
      evaluateStepMetrics('Pitch (deg)', times, pitches, 0, targetPitchDeg),
      evaluateStepMetrics('Yaw (deg)', times, yaws, 0, targetYawDeg),
    ],
    limitations: [
      'Controller assumes instantaneous ESC/motor thrust response without first-order rotor lag or battery voltage sag coupling.',
      'Sensor measurement noise, IMU bias drift, and telemetry latency are isolated in the Sensor Fusion Research Experiment.',
      'Linearized small-angle decoupling degrades above ~30 deg attitude tilt; physical flight requires hardware-in-the-loop verification.',
    ],
  };
}

export interface ControlExperimentInput {
  name: string;
  rigidBody: RigidBodyParams;
  gains: FullPIDGains;
  wind_x: number;
  wind_z: number;
  step_x_m: number;
  step_y_m: number;
  step_z_m: number;
  step_yaw_deg: number;
  duration_s: number;
  dt_s: number;
  battery_voltage_v: number;
  battery_capacity_mah: number;
  sensor_config?: Partial<SensorNoiseConfig>;
}

export interface ControlExperimentPoint {
  time_s: number;
  sp_alt_m: number;
  actual_alt_m: number;
  est_alt_m: number;
  sp_x_m: number;
  actual_x_m: number;
  est_x_m: number;
  pos_error_m: number;
  attitude_error_deg: number;
  roll_deg: number;
  est_roll_deg: number;
  pitch_deg: number;
  yaw_deg: number;
  control_effort_n: number;
  torque_effort_nm: number;
  saturation_pct: number;
  power_w: number;
  battery_v: number;
  qw: number;
}

export interface ControlExperimentResult {
  name: string;
  dt_s: number;
  duration_s: number;
  estimator_type: 'ekf' | 'complementary';
  metrics: PIDAxisMetrics[];
  summary: {
    rise_time_alt_s: number | null;
    settling_time_alt_s: number | null;
    overshoot_alt_pct: number;
    steady_state_error_alt_m: number;
    position_rmse_m: number;
    attitude_rmse_deg: number;
    rms_control_effort_n: number;
    peak_saturation_pct: number;
    estimation_pos_rmse_m: number;
    estimation_att_rmse_deg: number;
    energy_used_wh: number;
    twr_peak: number;
  };
  series: ControlExperimentPoint[];
  is_simulated: true;
}

/**
 * Full reproducible closed-loop 6-DoF + Sensor Simulation + EKF/Complementary Filter
 * + Wind Disturbance + Battery Discharge stability research experiment.
 */
export function runControlResearchExperiment(
  input: ControlExperimentInput
): ControlExperimentResult {
  const dt = Math.max(0.005, Math.min(0.05, input.dt_s || 0.02));
  const duration = Math.max(3, Math.min(18, input.duration_s || 10));
  const steps = Math.round(duration / dt);

  const ctrl = new CascadedFlightController();
  const sensorSuite = new SimulatedSensorSuite({
    ...DEFAULT_SENSOR_CONFIG,
    ...(input.sensor_config ?? {}),
  });

  let state: SixDofState = {
    x: 0,
    y: 1.0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    roll: 0,
    pitch: 0,
    yaw: 0,
    p: 0,
    q: 0,
    r: 0,
  };
  sensorSuite.reset(state);

  const series: ControlExperimentPoint[] = [];
  const times: number[] = [];
  const alts: number[] = [];
  const xs: number[] = [];
  const yaws: number[] = [];

  let sumSqPosErr = 0;
  let sumSqAttErr = 0;
  let sumSqEffort = 0;
  let peakSatPct = 0;
  let energyUsedWh = 0;
  let countAfterStep = 0;

  const hoverThrust = input.rigidBody.mass_kg * (input.rigidBody.gravity_m_s2 ?? GRAVITY_M_S2);
  const totalBattWh = (input.battery_voltage_v * input.battery_capacity_mah) / 1000;
  const targetYawRad = (input.step_yaw_deg * Math.PI) / 180;

  for (let i = 0; i <= steps; i++) {
    const t = Number((i * dt).toFixed(3));
    const stepOn = t >= 0.5;
    const sp = {
      x: stepOn ? input.step_x_m : 0,
      y: stepOn ? input.step_y_m : 1.0,
      z: stepOn ? input.step_z_m : 0,
      yaw_rad: stepOn ? targetYawRad : 0,
    };

    const wrench = ctrl.computeControlWrench(state, sp, input.gains, input.rigidBody, dt);
    const mixed = mixControlWrenchToMotors(wrench, input.rigidBody);
    const { nextState, acceleration } = integrateRK4(
      state,
      mixed.actualWrench,
      { x: input.wind_x, y: 0, z: input.wind_z },
      input.rigidBody,
      dt
    );

    const { estimation } = sensorSuite.step(state, acceleration, t, dt);
    const q = eulerToQuaternion(state.roll, state.pitch, state.yaw);

    const thrustRatio = Math.max(0.15, mixed.actualWrench.totalThrustN / Math.max(1, hoverThrust));
    const powerW = input.rigidBody.mass_kg * 122 * Math.pow(thrustRatio, 1.45) + 7.5;
    energyUsedWh += (powerW * dt) / 3600;
    const soc = Math.max(0.05, 1 - energyUsedWh / Math.max(1, totalBattWh));
    const currA = powerW / Math.max(9.0, input.battery_voltage_v);
    const battV = Math.max(9.0, input.battery_voltage_v * (0.9 + 0.12 * soc) - currA * 0.018);

    const posErr = Math.hypot(sp.x - state.x, sp.y - state.y, sp.z - state.z);
    const diag = ctrl.getDiagnostics();
    const rollDeg = (state.roll * 180) / Math.PI;
    const pitchDeg = (state.pitch * 180) / Math.PI;
    const yawDeg = (state.yaw * 180) / Math.PI;
    const attErr = Math.hypot(
      diag.desired_attitude_deg.roll - rollDeg,
      diag.desired_attitude_deg.pitch - pitchDeg
    );
    const torqueEffort = Math.hypot(
      mixed.actualWrench.tauRollNm,
      mixed.actualWrench.tauPitchNm,
      mixed.actualWrench.tauYawNm
    );

    if (stepOn) {
      countAfterStep++;
      times.push(Number((t - 0.5).toFixed(3)));
      alts.push(state.y);
      xs.push(state.x);
      yaws.push(yawDeg);
      sumSqPosErr += posErr * posErr;
      sumSqAttErr += attErr * attErr;
      sumSqEffort += mixed.actualWrench.totalThrustN * mixed.actualWrench.totalThrustN;
      peakSatPct = Math.max(peakSatPct, mixed.saturationPct);
    }

    if (i % 2 === 0) {
      series.push({
        time_s: t,
        sp_alt_m: Number(sp.y.toFixed(2)),
        actual_alt_m: Number(state.y.toFixed(3)),
        est_alt_m: estimation.estimated_position.y,
        sp_x_m: Number(sp.x.toFixed(2)),
        actual_x_m: Number(state.x.toFixed(3)),
        est_x_m: estimation.estimated_position.x,
        pos_error_m: Number(posErr.toFixed(3)),
        attitude_error_deg: Number(attErr.toFixed(2)),
        roll_deg: Number(rollDeg.toFixed(2)),
        est_roll_deg: estimation.estimated_attitude_deg.roll,
        pitch_deg: Number(pitchDeg.toFixed(2)),
        yaw_deg: Number(yawDeg.toFixed(2)),
        control_effort_n: Number(mixed.actualWrench.totalThrustN.toFixed(2)),
        torque_effort_nm: Number(torqueEffort.toFixed(3)),
        saturation_pct: mixed.saturationPct,
        power_w: Number(powerW.toFixed(1)),
        battery_v: Number(battV.toFixed(2)),
        qw: Number(q.w.toFixed(4)),
      });
    }

    state = nextState;
  }

  const altMetric = evaluateStepMetrics('Altitude (m)', times, alts, 1.0, input.step_y_m);
  const xMetric = evaluateStepMetrics('Horizontal X (m)', times, xs, 0.0, input.step_x_m);
  const yawMetric = evaluateStepMetrics('Yaw (deg)', times, yaws, 0.0, input.step_yaw_deg);
  const finalEst = sensorSuite.getLatest().estimation;

  return {
    name: input.name,
    dt_s: dt,
    duration_s: duration,
    estimator_type: finalEst.estimator_type,
    metrics: [altMetric, xMetric, yawMetric],
    summary: {
      rise_time_alt_s: altMetric.rise_time_s,
      settling_time_alt_s: altMetric.settling_time_s,
      overshoot_alt_pct: altMetric.overshoot_pct,
      steady_state_error_alt_m: altMetric.steady_state_error,
      position_rmse_m: Number(Math.sqrt(sumSqPosErr / Math.max(1, countAfterStep)).toFixed(3)),
      attitude_rmse_deg: Number(Math.sqrt(sumSqAttErr / Math.max(1, countAfterStep)).toFixed(2)),
      rms_control_effort_n: Number(Math.sqrt(sumSqEffort / Math.max(1, countAfterStep)).toFixed(2)),
      peak_saturation_pct: Number(peakSatPct.toFixed(1)),
      estimation_pos_rmse_m: finalEst.rmse.position_m,
      estimation_att_rmse_deg: finalEst.rmse.attitude_deg,
      energy_used_wh: Number(energyUsedWh.toFixed(3)),
      twr_peak: Number(((input.rigidBody.max_thrust_per_motor_n * 4) / Math.max(0.1, hoverThrust)).toFixed(2)),
    },
    series,
    is_simulated: true,
  };
}
