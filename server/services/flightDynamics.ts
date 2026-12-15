/**
 * AeroNexus AI — 6-DoF Quadcopter Flight Dynamics & RK4 Numerical Integrator
 *
 * COORDINATE CONVENTIONS:
 * - World Frame (Right-Handed ENU, aligned with Three.js):
 *     +X = East (m), +Y = Up / Altitude (m), +Z = North (m)
 *     Gravity acts along -Y: g_world = [0, -g, 0]^T
 * - Body Frame (Right-Handed):
 *     +x_b = Right (starboard), +y_b = Up (along rotor thrust axis), +z_b = Forward (nose)
 * - Attitude Euler Angles (Z-X-Y / intrinsic yaw-pitch-roll):
 *     roll  (phi)   : rotation about +z_b (forward axis)
 *     pitch (theta) : rotation about +x_b (right axis)
 *     yaw   (psi)   : rotation about +y_b (vertical axis)
 *
 * MOTOR INDEXING & ROTATION DIRECTIONS:
 *   X-Frame (arm angle 45 deg from axes):
 *     M1 (Front-Right, +x, +z): CCW (+yaw reaction torque)
 *     M2 (Rear-Left,   -x, -z): CCW (+yaw reaction torque)
 *     M3 (Front-Left,  -x, +z): CW  (-yaw reaction torque)
 *     M4 (Rear-Right,  +x, -z): CW  (-yaw reaction torque)
 *   Plus-Frame (arms aligned with body axes):
 *     M1 (Front, +z): CCW
 *     M2 (Rear,  -z): CCW
 *     M3 (Left,  -x): CW
 *     M4 (Right, +x): CW
 */

import type { FrameType, Vector3Tuple } from '../../src/types/aeronexus.ts';
import { GRAVITY_M_S2 } from './engineeringCalculator.ts';

export interface Quaternion {
  w: number;
  x: number;
  y: number;
  z: number;
}

export interface RigidBodyParams {
  mass_kg: number;
  arm_length_m: number;
  frame_type: FrameType;
  ixx: number;
  iyy: number;
  izz: number;
  max_thrust_per_motor_n: number;
  drag_linear_n_s_m: number;
  drag_quad_n_s2_m2: number;
  angular_damping_n_m_s: number;
  torque_to_thrust_ratio_m: number; // k_tau / k_T (typically 0.015 - 0.025 m)
  max_rpm: number;
  air_density_kg_m3?: number;
  gravity_m_s2?: number;
  motor_order?: [number, number, number, number];
}

export interface SixDofState {
  // Position in World ENU (m)
  x: number;
  y: number;
  z: number;
  // Linear Velocity in World ENU (m/s)
  vx: number;
  vy: number;
  vz: number;
  // Euler angles (rad)
  roll: number;
  pitch: number;
  yaw: number;
  // Body angular velocities (rad/s)
  p: number; // roll rate
  q: number; // pitch rate
  r: number; // yaw rate
}

export interface ControlWrench {
  totalThrustN: number;
  tauRollNm: number;
  tauPitchNm: number;
  tauYawNm: number;
}

export interface MotorMixResult {
  motorThrustsN: [number, number, number, number];
  motorRpms: [number, number, number, number];
  motorCommandsNorm: [number, number, number, number];
  actualWrench: ControlWrench;
  saturated: boolean;
  saturationPct: number;
  motorOrder: [number, number, number, number];
}

export interface MotorMixingRow {
  motor_label: string;
  physical_slot: number;
  position_body_m: [number, number]; // [x_b, z_b]
  spin_dir: 'CCW' | 'CW';
  thrust_coeff: number;
  roll_coeff: number;
  pitch_coeff: number;
  yaw_coeff: number;
}

/**
 * Convert intrinsic Y-X-Z Euler angles (yaw, pitch, roll) to unit quaternion q = [w, x, y, z].
 */
export function eulerToQuaternion(roll: number, pitch: number, yaw: number): Quaternion {
  const cy = Math.cos(yaw * 0.5);
  const sy = Math.sin(yaw * 0.5);
  const cp = Math.cos(pitch * 0.5);
  const sp = Math.sin(pitch * 0.5);
  const cr = Math.cos(roll * 0.5);
  const sr = Math.sin(roll * 0.5);

  const w = cy * cp * cr + sy * sp * sr;
  const x = cy * sp * cr + sy * cp * sr;
  const y = sy * cp * cr - cy * sp * sr;
  const z = cy * cp * sr - sy * sp * cr;
  const norm = Math.hypot(w, x, y, z) || 1;
  return { w: w / norm, x: x / norm, y: y / norm, z: z / norm };
}

/**
 * Convert unit quaternion to intrinsic Y-X-Z Euler angles (roll, pitch, yaw in rad).
 */
export function quaternionToEuler(q: Quaternion): { roll: number; pitch: number; yaw: number } {
  const norm = Math.hypot(q.w, q.x, q.y, q.z) || 1;
  const w = q.w / norm;
  const x = q.x / norm;
  const y = q.y / norm;
  const z = q.z / norm;

  const sinPitch = Math.max(-1, Math.min(1, 2 * (w * x - y * z)));
  const pitch = Math.asin(sinPitch);
  const roll = Math.atan2(2 * (w * z + x * y), 1 - 2 * (x * x + z * z));
  const yaw = Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y));
  return { roll, pitch, yaw };
}

/**
 * Rotate body +y_b thrust unit vector [0, 1, 0]^T into world ENU frame via quaternion q * [0,0,1,0] * q^-1.
 */
export function bodyUpFromQuaternion(q: Quaternion): Vector3Tuple {
  return {
    x: 2 * (q.x * q.y - q.w * q.z),
    y: 1 - 2 * (q.x * q.x + q.z * q.z),
    z: 2 * (q.y * q.z + q.w * q.x),
  };
}

/**
 * Returns the explicit 4-motor allocation matrix rows for X or Plus frame geometry.
 */
export function getMotorMixingMatrix(params: RigidBodyParams): MotorMixingRow[] {
  const L = Math.max(0.08, params.arm_length_m);
  const km = Math.max(0.008, params.torque_to_thrust_ratio_m);
  const order = params.motor_order ?? [1, 2, 3, 4];

  if (params.frame_type === 'X') {
    const lEff = L * Math.SQRT1_2;
    const base: Array<Omit<MotorMixingRow, 'motor_label' | 'physical_slot'>> = [
      { position_body_m: [lEff, lEff], spin_dir: 'CCW', thrust_coeff: 0.25, roll_coeff: -1 / (4 * lEff), pitch_coeff: 1 / (4 * lEff), yaw_coeff: 1 / (4 * km) },
      { position_body_m: [-lEff, -lEff], spin_dir: 'CCW', thrust_coeff: 0.25, roll_coeff: 1 / (4 * lEff), pitch_coeff: -1 / (4 * lEff), yaw_coeff: 1 / (4 * km) },
      { position_body_m: [-lEff, lEff], spin_dir: 'CW', thrust_coeff: 0.25, roll_coeff: 1 / (4 * lEff), pitch_coeff: 1 / (4 * lEff), yaw_coeff: -1 / (4 * km) },
      { position_body_m: [lEff, -lEff], spin_dir: 'CW', thrust_coeff: 0.25, roll_coeff: -1 / (4 * lEff), pitch_coeff: -1 / (4 * lEff), yaw_coeff: -1 / (4 * km) },
    ];
    return base.map((row, idx) => ({
      ...row,
      physical_slot: idx + 1,
      motor_label: `M${order[idx]}`,
    }));
  }

  const basePlus: Array<Omit<MotorMixingRow, 'motor_label' | 'physical_slot'>> = [
    { position_body_m: [0, L], spin_dir: 'CCW', thrust_coeff: 0.25, roll_coeff: 0, pitch_coeff: 1 / (2 * L), yaw_coeff: 1 / (4 * km) },
    { position_body_m: [0, -L], spin_dir: 'CCW', thrust_coeff: 0.25, roll_coeff: 0, pitch_coeff: -1 / (2 * L), yaw_coeff: 1 / (4 * km) },
    { position_body_m: [-L, 0], spin_dir: 'CW', thrust_coeff: 0.25, roll_coeff: 1 / (2 * L), pitch_coeff: 0, yaw_coeff: -1 / (4 * km) },
    { position_body_m: [L, 0], spin_dir: 'CW', thrust_coeff: 0.25, roll_coeff: -1 / (2 * L), pitch_coeff: 0, yaw_coeff: -1 / (4 * km) },
  ];
  return basePlus.map((row, idx) => ({
    ...row,
    physical_slot: idx + 1,
    motor_label: `M${order[idx]}`,
  }));
}

/**
 * Physically consistent motor mixer for X and Plus quadcopter geometries.
 * Maps desired [Total Thrust, tau_roll, tau_pitch, tau_yaw] -> 4 individual motor thrusts [T1, T2, T3, T4],
 * with desaturation priority preserving roll/pitch attitude authority when thrust saturates.
 */
export function mixControlWrenchToMotors(
  wrench: ControlWrench,
  params: RigidBodyParams
): MotorMixResult {
  const L = Math.max(0.08, params.arm_length_m);
  const km = Math.max(0.008, params.torque_to_thrust_ratio_m);
  const T = wrench.totalThrustN;
  const tr = wrench.tauRollNm;
  const tp = wrench.tauPitchNm;
  const ty = wrench.tauYawNm;

  let raw: [number, number, number, number];

  if (params.frame_type === 'X') {
    const lEff = L * Math.SQRT1_2;
    const t1 = 0.25 * T - tr / (4 * lEff) + tp / (4 * lEff) + ty / (4 * km);
    const t2 = 0.25 * T + tr / (4 * lEff) - tp / (4 * lEff) + ty / (4 * km);
    const t3 = 0.25 * T + tr / (4 * lEff) + tp / (4 * lEff) - ty / (4 * km);
    const t4 = 0.25 * T - tr / (4 * lEff) - tp / (4 * lEff) - ty / (4 * km);
    raw = [t1, t2, t3, t4];
  } else {
    // Plus frame: M1 (+z CCW), M2 (-z CCW), M3 (-x CW), M4 (+x CW)
    const t1 = 0.25 * T + tp / (2 * L) + ty / (4 * km);
    const t2 = 0.25 * T - tp / (2 * L) + ty / (4 * km);
    const t3 = 0.25 * T + tr / (2 * L) - ty / (4 * km);
    const t4 = 0.25 * T - tr / (2 * L) - ty / (4 * km);
    raw = [t1, t2, t3, t4];
  }

  const maxT = Math.max(0.1, params.max_thrust_per_motor_n);
  // Attitude-preserving thrust desaturation shift when any motor exceeds maxT
  const maxRaw = Math.max(...raw);
  const minRaw = Math.min(...raw);
  let shifted: [number, number, number, number] = [...raw] as [number, number, number, number];
  let saturated = maxRaw > maxT || minRaw < 0;

  if (maxRaw > maxT && maxRaw - minRaw <= maxT) {
    const excess = maxRaw - maxT;
    shifted = raw.map((v) => v - excess) as [number, number, number, number];
  } else if (minRaw < 0 && maxRaw - minRaw <= maxT) {
    const deficit = -minRaw;
    shifted = raw.map((v) => v + deficit) as [number, number, number, number];
  }

  const motorThrustsN = shifted.map((val) =>
    Math.max(0, Math.min(maxT, val))
  ) as [number, number, number, number];

  const saturationExcess = raw.reduce(
    (acc, val) => acc + Math.max(0, val - maxT) + Math.max(0, -val),
    0
  );
  const saturationPct = Number(
    Math.min(100, (saturationExcess / Math.max(1, maxT * 4)) * 100).toFixed(1)
  );
  if (saturationExcess > 1e-4) saturated = true;

  const actualWrench = motorsToWrench(motorThrustsN, params);

  // RPM proportional to sqrt(Thrust) since T = k_T * omega^2
  const motorRpms = motorThrustsN.map((t) =>
    Math.round(params.max_rpm * Math.sqrt(Math.max(0, t) / maxT))
  ) as [number, number, number, number];

  const motorCommandsNorm = motorThrustsN.map((t) =>
    Number(Math.max(0, Math.min(1, t / maxT)).toFixed(3))
  ) as [number, number, number, number];

  return {
    motorThrustsN,
    motorRpms,
    motorCommandsNorm,
    actualWrench,
    saturated,
    saturationPct,
    motorOrder: params.motor_order ?? [1, 2, 3, 4],
  };
}

/**
 * Forward mapping: 4 motor thrusts [T1..T4] -> net body wrench [Total Thrust, tauRoll, tauPitch, tauYaw]
 */
export function motorsToWrench(
  thrusts: [number, number, number, number],
  params: RigidBodyParams
): ControlWrench {
  const [t1, t2, t3, t4] = thrusts;
  const L = params.arm_length_m;
  const km = params.torque_to_thrust_ratio_m;
  const totalThrustN = t1 + t2 + t3 + t4;

  if (params.frame_type === 'X') {
    const lEff = L * Math.SQRT1_2;
    return {
      totalThrustN,
      tauRollNm: lEff * (t2 + t3 - t1 - t4),
      tauPitchNm: lEff * (t1 + t3 - t2 - t4),
      tauYawNm: km * (t1 + t2 - t3 - t4),
    };
  }
  return {
    totalThrustN,
    tauRollNm: L * (t3 - t4),
    tauPitchNm: L * (t1 - t2),
    tauYawNm: km * (t1 + t2 - t3 - t4),
  };
}

/**
 * Transform Body-frame vertical thrust vector [0, T, 0]^T into World ENU frame
 * via unit quaternion derived from intrinsic Y-X-Z Euler orientation.
 */
export function bodyUpToWorldVector(roll: number, pitch: number, yaw: number): Vector3Tuple {
  const q = eulerToQuaternion(roll, pitch, yaw);
  return bodyUpFromQuaternion(q);
}

/**
 * Computes time derivative dState/dt for the 6-DoF rigid-body quadcopter equations of motion.
 */
export function computeStateDerivative(
  s: SixDofState,
  wrench: ControlWrench,
  windWorld: Vector3Tuple,
  params: RigidBodyParams
): SixDofState {
  const thrustDir = bodyUpToWorldVector(s.roll, s.pitch, s.yaw);

  // Relative air velocity for aerodynamic drag
  const vRelX = s.vx - windWorld.x;
  const vRelY = s.vy - windWorld.y;
  const vRelZ = s.vz - windWorld.z;
  const vRelMag = Math.hypot(vRelX, vRelY, vRelZ);

  const gravity = params.gravity_m_s2 ?? GRAVITY_M_S2;
  const densityRatio = (params.air_density_kg_m3 ?? 1.225) / 1.225;

  const dragX = -(params.drag_linear_n_s_m + params.drag_quad_n_s2_m2 * vRelMag) * densityRatio * vRelX;
  const dragY = -(params.drag_linear_n_s_m + params.drag_quad_n_s2_m2 * vRelMag) * densityRatio * vRelY;
  const dragZ = -(params.drag_linear_n_s_m + params.drag_quad_n_s2_m2 * vRelMag) * densityRatio * vRelZ;

  // Newton's 2nd law in world ENU frame
  const ax = (wrench.totalThrustN * thrustDir.x + dragX) / params.mass_kg;
  const ay = (wrench.totalThrustN * thrustDir.y + dragY) / params.mass_kg - gravity;
  const az = (wrench.totalThrustN * thrustDir.z + dragZ) / params.mass_kg;

  // Euler's rigid-body rotational equations with gyroscopic cross-coupling & aerodynamic rotational damping
  const dp =
    (wrench.tauRollNm - (params.izz - params.iyy) * s.q * s.r - params.angular_damping_n_m_s * densityRatio * s.p) /
    params.ixx;
  const dq =
    (wrench.tauPitchNm - (params.ixx - params.izz) * s.p * s.r - params.angular_damping_n_m_s * densityRatio * s.q) /
    params.iyy;
  const dr =
    (wrench.tauYawNm - (params.iyy - params.ixx) * s.p * s.q - params.angular_damping_n_m_s * densityRatio * s.r) /
    params.izz;

  // Small-to-moderate angle kinematic rate mapping
  const dRoll = s.p + Math.sin(s.roll) * Math.tan(Math.max(-1.1, Math.min(1.1, s.pitch))) * s.q;
  const dPitch = Math.cos(s.roll) * s.q;
  const dYaw = (Math.cos(s.roll) / Math.max(0.25, Math.cos(s.pitch))) * s.r;

  return {
    x: s.vx,
    y: s.vy,
    z: s.vz,
    vx: ax,
    vy: ay,
    vz: az,
    roll: dRoll,
    pitch: dPitch,
    yaw: dYaw,
    p: dp,
    q: dq,
    r: dr,
  };
}

function addScaledState(a: SixDofState, b: SixDofState, scale: number): SixDofState {
  return {
    x: a.x + b.x * scale,
    y: a.y + b.y * scale,
    z: a.z + b.z * scale,
    vx: a.vx + b.vx * scale,
    vy: a.vy + b.vy * scale,
    vz: a.vz + b.vz * scale,
    roll: a.roll + b.roll * scale,
    pitch: a.pitch + b.pitch * scale,
    yaw: a.yaw + b.yaw * scale,
    p: a.p + b.p * scale,
    q: a.q + b.q * scale,
    r: a.r + b.r * scale,
  };
}

/**
 * 4th-Order Runge-Kutta (RK4) integration step.
 */
export function integrateRK4(
  state: SixDofState,
  wrench: ControlWrench,
  windWorld: Vector3Tuple,
  params: RigidBodyParams,
  dt: number
): {
  nextState: SixDofState;
  acceleration: Vector3Tuple;
  angularAcceleration: { dp: number; dq: number; dr: number };
  quaternion: Quaternion;
} {
  const k1 = computeStateDerivative(state, wrench, windWorld, params);
  const k2 = computeStateDerivative(addScaledState(state, k1, dt * 0.5), wrench, windWorld, params);
  const k3 = computeStateDerivative(addScaledState(state, k2, dt * 0.5), wrench, windWorld, params);
  const k4 = computeStateDerivative(addScaledState(state, k3, dt), wrench, windWorld, params);

  const combine = (key: keyof SixDofState) =>
    state[key] + (dt / 6) * (k1[key] + 2 * k2[key] + 2 * k3[key] + k4[key]);

  const nextState: SixDofState = {
    x: combine('x'),
    y: combine('y'),
    z: combine('z'),
    vx: combine('vx'),
    vy: combine('vy'),
    vz: combine('vz'),
    roll: Math.max(-1.2, Math.min(1.2, combine('roll'))),
    pitch: Math.max(-1.2, Math.min(1.2, combine('pitch'))),
    yaw: wrapAngleRad(combine('yaw')),
    p: Math.max(-8, Math.min(8, combine('p'))),
    q: Math.max(-8, Math.min(8, combine('q'))),
    r: Math.max(-6, Math.min(6, combine('r'))),
  };

  // Ground contact plane (y = 0)
  if (nextState.y <= 0) {
    nextState.y = 0;
    if (nextState.vy < 0) nextState.vy = 0;
    // Ground friction slows horizontal sliding and levels chassis
    nextState.vx *= 0.8;
    nextState.vz *= 0.8;
    nextState.roll *= 0.7;
    nextState.pitch *= 0.7;
    nextState.p *= 0.5;
    nextState.q *= 0.5;
    nextState.r *= 0.6;
  }

  return {
    nextState,
    acceleration: { x: k1.vx, y: k1.vy, z: k1.vz },
    angularAcceleration: { dp: k1.p, dq: k1.q, dr: k1.r },
    quaternion: eulerToQuaternion(nextState.roll, nextState.pitch, nextState.yaw),
  };
}

export function wrapAngleRad(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

export function runOpenLoopDynamicsExperiment(params: {
  rigidBody: RigidBodyParams;
  duration_s: number;
  dt_s: number;
  throttle_hover_ratio: number;
  roll_torque_nm: number;
  pitch_torque_nm: number;
  yaw_torque_nm: number;
  wind_x: number;
  wind_z: number;
}) {
  const steps = Math.min(1000, Math.max(20, Math.round(params.duration_s / params.dt_s)));
  let state: SixDofState = {
    x: 0,
    y: 10,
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

  const hoverThrust = params.rigidBody.mass_kg * GRAVITY_M_S2;
  const series = [];

  for (let i = 0; i <= steps; i++) {
    const t = Number((i * params.dt_s).toFixed(3));
    // Apply torque impulse between 0.5s and 1.2s so open-loop response is clearly observable
    const pulseActive = t >= 0.5 && t <= 1.2 ? 1 : 0;
    const wrench: ControlWrench = {
      totalThrustN: hoverThrust * params.throttle_hover_ratio,
      tauRollNm: params.roll_torque_nm * pulseActive,
      tauPitchNm: params.pitch_torque_nm * pulseActive,
      tauYawNm: params.yaw_torque_nm * pulseActive,
    };
    const mixed = mixControlWrenchToMotors(wrench, params.rigidBody);
    const { nextState, acceleration } = integrateRK4(
      state,
      mixed.actualWrench,
      { x: params.wind_x, y: 0, z: params.wind_z },
      params.rigidBody,
      params.dt_s
    );
    if (i % 2 === 0) {
      series.push({
        time_s: t,
        altitude_m: Number(state.y.toFixed(3)),
        x_m: Number(state.x.toFixed(3)),
        z_m: Number(state.z.toFixed(3)),
        vx_m_s: Number(state.vx.toFixed(3)),
        vy_m_s: Number(state.vy.toFixed(3)),
        vz_m_s: Number(state.vz.toFixed(3)),
        accel_y_m_s2: Number(acceleration.y.toFixed(3)),
        roll_deg: Number(((state.roll * 180) / Math.PI).toFixed(2)),
        pitch_deg: Number(((state.pitch * 180) / Math.PI).toFixed(2)),
        yaw_deg: Number(((state.yaw * 180) / Math.PI).toFixed(2)),
        total_thrust_n: Number(mixed.actualWrench.totalThrustN.toFixed(2)),
      });
    }
    state = nextState;
  }

  return {
    integrator: 'Runge-Kutta 4 (RK4)',
    dt_s: params.dt_s,
    duration_s: params.duration_s,
    coordinate_convention: 'World ENU (+X East, +Y Up, +Z North), Right-Handed Body Frame (+x Right, +y Up, +z Forward)',
    frame_type: params.rigidBody.frame_type,
    series,
  };
}
