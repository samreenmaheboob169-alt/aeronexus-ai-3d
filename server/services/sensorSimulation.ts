/**
 * AeroNexus AI — Simulated Sensor Suite & State Estimation (Complementary Filter & EKF)
 *
 * All sensor readings produced by this module are explicitly SIMULATED for aerospace
 * control-system research. No physical hardware sensors are polled.
 *
 * Sensors modeled:
 *  - 3-Axis Accelerometer (body frame, m/s^2, includes specific force + gravity projection)
 *  - 3-Axis Gyroscope (body frame, rad/s)
 *  - 3-Axis Magnetometer (body frame, microtesla, Earth field reference ~48 uT)
 *  - GNSS / GPS receiver (world ENU -> lat/lon/alt, configurable update rate & delay)
 *  - Barometric Altimeter (altitude m & static pressure hPa, ISA troposphere model)
 */

import type { SixDofState } from './flightDynamics.ts';
import { bodyUpToWorldVector, wrapAngleRad } from './flightDynamics.ts';
import { GRAVITY_M_S2 } from './engineeringCalculator.ts';

export type StateEstimatorType = 'ekf' | 'complementary';

export interface SensorNoiseConfig {
  accel_noise_std: number; // m/s^2
  accel_bias: number; // m/s^2
  gyro_noise_std: number; // rad/s
  gyro_bias: number; // rad/s
  mag_noise_std: number; // uT
  gps_noise_std_m: number; // m horizontal
  gps_rate_hz: number; // Hz (1..20)
  gps_delay_ms: number; // ms (0..400)
  baro_noise_std_m: number; // m
  baro_bias_m: number; // m
  baro_rate_hz: number; // Hz (5..50)
  imu_rate_hz: number; // Hz (25..100)
  estimator_type: StateEstimatorType;
  seed: number;
}

export const DEFAULT_SENSOR_CONFIG: SensorNoiseConfig = {
  accel_noise_std: 0.14,
  accel_bias: 0.04,
  gyro_noise_std: 0.008,
  gyro_bias: 0.002,
  mag_noise_std: 0.65,
  gps_noise_std_m: 0.85,
  gps_rate_hz: 10,
  gps_delay_ms: 80,
  baro_noise_std_m: 0.22,
  baro_bias_m: 0.05,
  baro_rate_hz: 25,
  imu_rate_hz: 50,
  estimator_type: 'ekf',
  seed: 1337,
};

export interface SimulatedSensorPacket {
  is_simulated: true;
  timestamp_s: number;
  accelerometer_m_s2: { x: number; y: number; z: number };
  gyroscope_rad_s: { p: number; q: number; r: number };
  magnetometer_ut: { x: number; y: number; z: number };
  barometer: { altitude_m: number; pressure_hpa: number };
  gps_enu_m: { x: number; y: number; z: number; delay_ms: number; rate_hz: number };
  sensor_health: {
    imu: 'NOMINAL' | 'DEGRADED';
    gps: 'NOMINAL' | 'DEGRADED';
    barometer: 'NOMINAL' | 'DEGRADED';
    magnetometer: 'NOMINAL' | 'DEGRADED';
  };
}

export interface StateEstimationSnapshot {
  is_simulated: true;
  estimator_type: StateEstimatorType;
  estimated_position: { x: number; y: number; z: number };
  estimated_velocity: { x: number; y: number; z: number };
  estimated_attitude_deg: { roll: number; pitch: number; yaw: number };
  errors: {
    position_err_m: number;
    altitude_err_m: number;
    roll_err_deg: number;
    pitch_err_deg: number;
    yaw_err_deg: number;
  };
  rmse: {
    position_m: number;
    altitude_m: number;
    attitude_deg: number;
  };
  ekf_covariance_trace: number;
}

class DeterministicRng {
  private state: number;
  constructor(seed = 1337) {
    this.state = (seed >>> 0) || 1;
  }
  next(): number {
    // Mulberry32 deterministic PRNG
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  gaussian(std = 1): number {
    const u1 = Math.max(1e-7, this.next());
    const u2 = this.next();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2) * std;
  }
}

interface DelayedGpsSample {
  deliverAt: number;
  x: number;
  y: number;
  z: number;
}

export class SimulatedSensorSuite {
  private config: SensorNoiseConfig;
  private rng: DeterministicRng;
  private lastGpsSampleTime = -10;
  private lastBaroSampleTime = -10;
  private gpsQueue: DelayedGpsSample[] = [];
  private latestGps = { x: 0, y: 0, z: 0 };
  private latestBaroAlt = 0;

  // Estimator internal states (Complementary & 9-state diagonal-coupled EKF)
  private estRoll = 0;
  private estPitch = 0;
  private estYaw = 0;
  private estX = 0;
  private estY = 0;
  private estZ = 0;
  private estVx = 0;
  private estVy = 0;
  private estVz = 0;

  // EKF state error variances P_diag = [x, y, z, vx, vy, vz, roll, pitch, yaw]
  private P = [0.25, 0.15, 0.25, 0.1, 0.1, 0.1, 0.02, 0.02, 0.04];

  // Running RMSE accumulators
  private sampleCount = 0;
  private sumSqPosErr = 0;
  private sumSqAltErr = 0;
  private sumSqAttErr = 0;

  private lastSensorPacket: SimulatedSensorPacket;
  private lastEstimation: StateEstimationSnapshot;

  constructor(config: Partial<SensorNoiseConfig> = {}) {
    this.config = { ...DEFAULT_SENSOR_CONFIG, ...config };
    this.rng = new DeterministicRng(this.config.seed);
    this.lastSensorPacket = this.buildDefaultPacket();
    this.lastEstimation = this.buildDefaultEstimation();
  }

  private buildDefaultPacket(): SimulatedSensorPacket {
    return {
      is_simulated: true,
      timestamp_s: 0,
      accelerometer_m_s2: { x: 0, y: GRAVITY_M_S2, z: 0 },
      gyroscope_rad_s: { p: 0, q: 0, r: 0 },
      magnetometer_ut: { x: 0, y: -38, z: 29 },
      barometer: { altitude_m: 0, pressure_hpa: 1013.25 },
      gps_enu_m: { x: 0, y: 0, z: 0, delay_ms: this.config.gps_delay_ms, rate_hz: this.config.gps_rate_hz },
      sensor_health: {
        imu: 'NOMINAL',
        gps: 'NOMINAL',
        barometer: 'NOMINAL',
        magnetometer: 'NOMINAL',
      },
    };
  }

  private buildDefaultEstimation(): StateEstimationSnapshot {
    return {
      is_simulated: true,
      estimator_type: this.config.estimator_type,
      estimated_position: { x: 0, y: 0, z: 0 },
      estimated_velocity: { x: 0, y: 0, z: 0 },
      estimated_attitude_deg: { roll: 0, pitch: 0, yaw: 0 },
      errors: {
        position_err_m: 0,
        altitude_err_m: 0,
        roll_err_deg: 0,
        pitch_err_deg: 0,
        yaw_err_deg: 0,
      },
      rmse: { position_m: 0, altitude_m: 0, attitude_deg: 0 },
      ekf_covariance_trace: Number(this.P.reduce((a, b) => a + b, 0).toFixed(4)),
    };
  }

  public getConfig(): SensorNoiseConfig {
    return { ...this.config };
  }

  public updateConfig(patch: Partial<SensorNoiseConfig>): SensorNoiseConfig {
    this.config = {
      ...this.config,
      accel_noise_std: Math.max(0, Math.min(2.5, Number(patch.accel_noise_std ?? this.config.accel_noise_std))),
      accel_bias: Math.max(-1.0, Math.min(1.0, Number(patch.accel_bias ?? this.config.accel_bias))),
      gyro_noise_std: Math.max(0, Math.min(0.25, Number(patch.gyro_noise_std ?? this.config.gyro_noise_std))),
      gyro_bias: Math.max(-0.1, Math.min(0.1, Number(patch.gyro_bias ?? this.config.gyro_bias))),
      mag_noise_std: Math.max(0, Math.min(8.0, Number(patch.mag_noise_std ?? this.config.mag_noise_std))),
      gps_noise_std_m: Math.max(0, Math.min(8.0, Number(patch.gps_noise_std_m ?? this.config.gps_noise_std_m))),
      gps_rate_hz: Math.max(1, Math.min(20, Number(patch.gps_rate_hz ?? this.config.gps_rate_hz))),
      gps_delay_ms: Math.max(0, Math.min(400, Number(patch.gps_delay_ms ?? this.config.gps_delay_ms))),
      baro_noise_std_m: Math.max(0, Math.min(3.0, Number(patch.baro_noise_std_m ?? this.config.baro_noise_std_m))),
      baro_bias_m: Math.max(-2.0, Math.min(2.0, Number(patch.baro_bias_m ?? this.config.baro_bias_m))),
      baro_rate_hz: Math.max(5, Math.min(50, Number(patch.baro_rate_hz ?? this.config.baro_rate_hz))),
      imu_rate_hz: Math.max(25, Math.min(100, Number(patch.imu_rate_hz ?? this.config.imu_rate_hz))),
      estimator_type:
        patch.estimator_type === 'complementary' || patch.estimator_type === 'ekf'
          ? patch.estimator_type
          : this.config.estimator_type,
      seed: Number.isFinite(Number(patch.seed)) ? Number(patch.seed) : this.config.seed,
    };
    return this.getConfig();
  }

  public reset(initialState?: Partial<SixDofState>): void {
    this.rng = new DeterministicRng(this.config.seed);
    this.lastGpsSampleTime = -10;
    this.lastBaroSampleTime = -10;
    this.gpsQueue = [];
    this.estX = initialState?.x ?? 0;
    this.estY = initialState?.y ?? 0;
    this.estZ = initialState?.z ?? 0;
    this.estVx = initialState?.vx ?? 0;
    this.estVy = initialState?.vy ?? 0;
    this.estVz = initialState?.vz ?? 0;
    this.estRoll = initialState?.roll ?? 0;
    this.estPitch = initialState?.pitch ?? 0;
    this.estYaw = initialState?.yaw ?? 0;
    this.latestGps = { x: this.estX, y: this.estY, z: this.estZ };
    this.latestBaroAlt = this.estY;
    this.P = [0.25, 0.15, 0.25, 0.1, 0.1, 0.1, 0.02, 0.02, 0.04];
    this.sampleCount = 0;
    this.sumSqPosErr = 0;
    this.sumSqAltErr = 0;
    this.sumSqAttErr = 0;
    this.lastSensorPacket = this.buildDefaultPacket();
    this.lastEstimation = this.buildDefaultEstimation();
  }

  public getLatest(): { sensors: SimulatedSensorPacket; estimation: StateEstimationSnapshot } {
    return {
      sensors: this.lastSensorPacket,
      estimation: this.lastEstimation,
    };
  }

  /**
   * Generates noisy/biased/delayed sensor readings from ground truth and runs the active state estimator.
   */
  public step(
    truth: SixDofState,
    worldAccel: { x: number; y: number; z: number },
    simTime: number,
    dt: number
  ): { sensors: SimulatedSensorPacket; estimation: StateEstimationSnapshot } {
    const c = this.config;

    // 1. Specific force in world frame = a_world - g_world = [ax, ay + g, az]
    const sfWorldX = worldAccel.x;
    const sfWorldY = worldAccel.y + GRAVITY_M_S2;
    const sfWorldZ = worldAccel.z;

    // Rotate world vector into body frame using R^T (inverse of R_yaw * R_pitch * R_roll)
    const cr = Math.cos(truth.roll);
    const sr = Math.sin(truth.roll);
    const cp = Math.cos(truth.pitch);
    const sp = Math.sin(truth.pitch);
    const cy = Math.cos(truth.yaw);
    const sy = Math.sin(truth.yaw);

    // R_y(-yaw)
    const hx = cy * sfWorldX - sy * sfWorldZ;
    const hy = sfWorldY;
    const hz = sy * sfWorldX + cy * sfWorldZ;
    // R_x(-pitch)
    const px = hx;
    const py = cp * hy + sp * hz;
    const pz = -sp * hy + cp * hz;
    // R_z(-roll)
    const axBody = cr * px + sr * py + c.accel_bias + this.rng.gaussian(c.accel_noise_std);
    const ayBody = -sr * px + cr * py + c.accel_bias * 0.5 + this.rng.gaussian(c.accel_noise_std);
    const azBody = pz + c.accel_bias * 0.5 + this.rng.gaussian(c.accel_noise_std);

    // 2. Gyroscope (body rates + bias + Gaussian white noise)
    const gx = truth.p + c.gyro_bias + this.rng.gaussian(c.gyro_noise_std);
    const gy = truth.q + c.gyro_bias + this.rng.gaussian(c.gyro_noise_std);
    const gz = truth.r + c.gyro_bias + this.rng.gaussian(c.gyro_noise_std);

    // 3. Magnetometer (Earth field in ENU: North ~29 uT, Up ~-38 uT, East ~0 uT -> body frame)
    const magWorldX = 0;
    const magWorldY = -38;
    const magWorldZ = 29;
    const mhx = cy * magWorldX - sy * magWorldZ;
    const mhz = sy * magWorldX + cy * magWorldZ;
    const magX = mhx + this.rng.gaussian(c.mag_noise_std);
    const magY = magWorldY + this.rng.gaussian(c.mag_noise_std);
    const magZ = mhz + this.rng.gaussian(c.mag_noise_std);

    // 4. Barometer (rate-limited + ISA pressure formula)
    const baroInterval = 1 / Math.max(1, c.baro_rate_hz);
    let baroUpdated = false;
    if (simTime - this.lastBaroSampleTime >= baroInterval - 1e-6) {
      this.lastBaroSampleTime = simTime;
      this.latestBaroAlt = Math.max(0, truth.y + c.baro_bias_m + this.rng.gaussian(c.baro_noise_std_m));
      baroUpdated = true;
    }
    const pressureHpa = 1013.25 * Math.pow(Math.max(0.1, 1 - 2.25577e-5 * this.latestBaroAlt), 5.25588);

    // 5. GPS (rate-limited + configurable transport delay buffer)
    const gpsInterval = 1 / Math.max(1, c.gps_rate_hz);
    if (simTime - this.lastGpsSampleTime >= gpsInterval - 1e-6) {
      this.lastGpsSampleTime = simTime;
      this.gpsQueue.push({
        deliverAt: simTime + c.gps_delay_ms / 1000,
        x: truth.x + this.rng.gaussian(c.gps_noise_std_m),
        y: Math.max(0, truth.y + this.rng.gaussian(c.gps_noise_std_m * 1.35)),
        z: truth.z + this.rng.gaussian(c.gps_noise_std_m),
      });
    }
    let gpsUpdated = false;
    while (this.gpsQueue.length > 0 && this.gpsQueue[0].deliverAt <= simTime + 1e-6) {
      const delivered = this.gpsQueue.shift()!;
      this.latestGps = { x: delivered.x, y: delivered.y, z: delivered.z };
      gpsUpdated = true;
    }

    // Derive tilt & heading measurements from accelerometer & magnetometer
    const accRollMeas = Math.atan2(axBody, Math.max(0.5, ayBody));
    const accPitchMeas = Math.atan2(-azBody, Math.hypot(axBody, Math.max(0.5, ayBody)));
    const magYawMeas = Math.atan2(-magX, magZ);

    // 6. State Estimation: Complementary Filter vs Extended Kalman Filter (EKF)
    if (c.estimator_type === 'complementary') {
      const alphaAtt = 0.96;
      this.estRoll = alphaAtt * (this.estRoll + gx * dt) + (1 - alphaAtt) * accRollMeas;
      this.estPitch = alphaAtt * (this.estPitch + gy * dt) + (1 - alphaAtt) * accPitchMeas;
      const yawPred = wrapAngleRad(this.estYaw + gz * dt);
      const yawInnov = wrapAngleRad(magYawMeas - yawPred);
      this.estYaw = wrapAngleRad(yawPred + 0.04 * yawInnov);

      // Rotate accelerometer specific force to world using estimated attitude for dead-reckoning prediction
      const upEst = bodyUpToWorldVector(this.estRoll, this.estPitch, this.estYaw);
      const specMag = Math.max(0, ayBody);
      const predAx = upEst.x * specMag;
      const predAy = upEst.y * specMag - GRAVITY_M_S2;
      const predAz = upEst.z * specMag;

      this.estVx += predAx * dt;
      this.estVy += predAy * dt;
      this.estVz += predAz * dt;
      this.estX += this.estVx * dt;
      this.estY = Math.max(0, this.estY + this.estVy * dt);
      this.estZ += this.estVz * dt;

      if (baroUpdated) {
        const altErr = this.latestBaroAlt - this.estY;
        this.estY = Math.max(0, this.estY + 0.28 * altErr);
        this.estVy += 0.14 * altErr;
      }
      if (gpsUpdated) {
        const gxErr = this.latestGps.x - this.estX;
        const gzErr = this.latestGps.z - this.estZ;
        this.estX += 0.32 * gxErr;
        this.estZ += 0.32 * gzErr;
        this.estVx += 0.18 * gxErr;
        this.estVz += 0.18 * gzErr;
      }
    } else {
      // Extended Kalman Filter (Predict + Measurement Update)
      // Predict step
      this.estRoll += gx * dt;
      this.estPitch += gy * dt;
      this.estYaw = wrapAngleRad(this.estYaw + gz * dt);

      const upEst = bodyUpToWorldVector(this.estRoll, this.estPitch, this.estYaw);
      const specMag = Math.max(0, ayBody);
      const predAx = upEst.x * specMag;
      const predAy = upEst.y * specMag - GRAVITY_M_S2;
      const predAz = upEst.z * specMag;

      this.estX += this.estVx * dt + 0.5 * predAx * dt * dt;
      this.estY = Math.max(0, this.estY + this.estVy * dt + 0.5 * predAy * dt * dt);
      this.estZ += this.estVz * dt + 0.5 * predAz * dt * dt;
      this.estVx += predAx * dt;
      this.estVy += predAy * dt;
      this.estVz += predAz * dt;

      // Process noise covariance propagation
      const qPos = 0.04 * dt;
      const qVel = Math.max(0.02, c.accel_noise_std * c.accel_noise_std) * dt * 2.0;
      const qAtt = Math.max(1e-4, c.gyro_noise_std * c.gyro_noise_std + 0.002) * dt;
      this.P[0] += this.P[3] * dt + qPos;
      this.P[1] += this.P[4] * dt + qPos;
      this.P[2] += this.P[5] * dt + qPos;
      this.P[3] += qVel;
      this.P[4] += qVel;
      this.P[5] += qVel;
      this.P[6] += qAtt;
      this.P[7] += qAtt;
      this.P[8] += qAtt;

      // Attitude EKF measurement update (accelerometer tilt + magnetometer heading)
      const rAtt = Math.max(0.015, Math.pow(c.accel_noise_std / GRAVITY_M_S2, 2) + 0.02);
      const kRoll = this.P[6] / (this.P[6] + rAtt);
      this.estRoll += kRoll * (accRollMeas - this.estRoll);
      this.P[6] *= 1 - kRoll;

      const kPitch = this.P[7] / (this.P[7] + rAtt);
      this.estPitch += kPitch * (accPitchMeas - this.estPitch);
      this.P[7] *= 1 - kPitch;

      const rYaw = Math.max(0.02, Math.pow(c.mag_noise_std / 29, 2) + 0.015);
      const kYaw = this.P[8] / (this.P[8] + rYaw);
      this.estYaw = wrapAngleRad(this.estYaw + kYaw * wrapAngleRad(magYawMeas - this.estYaw));
      this.P[8] *= 1 - kYaw;

      // Barometer altitude update
      if (baroUpdated) {
        const rBaro = Math.max(0.03, c.baro_noise_std_m * c.baro_noise_std_m);
        const kAlt = this.P[1] / (this.P[1] + rBaro);
        const altInnov = this.latestBaroAlt - this.estY;
        this.estY = Math.max(0, this.estY + kAlt * altInnov);
        this.estVy += kAlt * 0.45 * altInnov;
        this.P[1] *= 1 - kAlt;
        this.P[4] *= 1 - 0.35 * kAlt;
      }

      // GPS horizontal + vertical position update
      if (gpsUpdated) {
        const rGps = Math.max(0.08, c.gps_noise_std_m * c.gps_noise_std_m);
        const kx = this.P[0] / (this.P[0] + rGps);
        const kz = this.P[2] / (this.P[2] + rGps);
        const xInnov = this.latestGps.x - this.estX;
        const zInnov = this.latestGps.z - this.estZ;
        this.estX += kx * xInnov;
        this.estZ += kz * zInnov;
        this.estVx += kx * 0.5 * xInnov;
        this.estVz += kz * 0.5 * zInnov;
        this.P[0] *= 1 - kx;
        this.P[2] *= 1 - kz;
        this.P[3] *= 1 - 0.35 * kx;
        this.P[5] *= 1 - 0.35 * kz;
      }
    }

    // Clamp velocities to avoid numerical drift
    this.estVx = Math.max(-30, Math.min(30, this.estVx));
    this.estVy = Math.max(-20, Math.min(20, this.estVy));
    this.estVz = Math.max(-30, Math.min(30, this.estVz));

    // Compute ground truth vs estimated errors
    const posErr = Math.hypot(this.estX - truth.x, this.estY - truth.y, this.estZ - truth.z);
    const altErr = Math.abs(this.estY - truth.y);
    const rollErrDeg = Math.abs(((this.estRoll - truth.roll) * 180) / Math.PI);
    const pitchErrDeg = Math.abs(((this.estPitch - truth.pitch) * 180) / Math.PI);
    const yawErrDeg = Math.abs((wrapAngleRad(this.estYaw - truth.yaw) * 180) / Math.PI);
    const attErrCombined = Math.hypot(rollErrDeg, pitchErrDeg, yawErrDeg) / Math.sqrt(3);

    this.sampleCount++;
    this.sumSqPosErr += posErr * posErr;
    this.sumSqAltErr += altErr * altErr;
    this.sumSqAttErr += attErrCombined * attErrCombined;

    this.lastSensorPacket = {
      is_simulated: true,
      timestamp_s: Number(simTime.toFixed(2)),
      accelerometer_m_s2: {
        x: Number(axBody.toFixed(3)),
        y: Number(ayBody.toFixed(3)),
        z: Number(azBody.toFixed(3)),
      },
      gyroscope_rad_s: {
        p: Number(gx.toFixed(4)),
        q: Number(gy.toFixed(4)),
        r: Number(gz.toFixed(4)),
      },
      magnetometer_ut: {
        x: Number(magX.toFixed(2)),
        y: Number(magY.toFixed(2)),
        z: Number(magZ.toFixed(2)),
      },
      barometer: {
        altitude_m: Number(this.latestBaroAlt.toFixed(2)),
        pressure_hpa: Number(pressureHpa.toFixed(2)),
      },
      gps_enu_m: {
        x: Number(this.latestGps.x.toFixed(2)),
        y: Number(this.latestGps.y.toFixed(2)),
        z: Number(this.latestGps.z.toFixed(2)),
        delay_ms: c.gps_delay_ms,
        rate_hz: c.gps_rate_hz,
      },
      sensor_health: {
        imu: c.accel_noise_std > 1.2 || c.gyro_noise_std > 0.12 ? 'DEGRADED' : 'NOMINAL',
        gps: c.gps_noise_std_m > 3.5 || c.gps_delay_ms > 250 ? 'DEGRADED' : 'NOMINAL',
        barometer: c.baro_noise_std_m > 1.5 ? 'DEGRADED' : 'NOMINAL',
        magnetometer: c.mag_noise_std > 4.0 ? 'DEGRADED' : 'NOMINAL',
      },
    };

    this.lastEstimation = {
      is_simulated: true,
      estimator_type: c.estimator_type,
      estimated_position: {
        x: Number(this.estX.toFixed(3)),
        y: Number(this.estY.toFixed(3)),
        z: Number(this.estZ.toFixed(3)),
      },
      estimated_velocity: {
        x: Number(this.estVx.toFixed(3)),
        y: Number(this.estVy.toFixed(3)),
        z: Number(this.estVz.toFixed(3)),
      },
      estimated_attitude_deg: {
        roll: Number(((this.estRoll * 180) / Math.PI).toFixed(2)),
        pitch: Number(((this.estPitch * 180) / Math.PI).toFixed(2)),
        yaw: Number(((this.estYaw * 180) / Math.PI).toFixed(2)),
      },
      errors: {
        position_err_m: Number(posErr.toFixed(3)),
        altitude_err_m: Number(altErr.toFixed(3)),
        roll_err_deg: Number(rollErrDeg.toFixed(2)),
        pitch_err_deg: Number(pitchErrDeg.toFixed(2)),
        yaw_err_deg: Number(yawErrDeg.toFixed(2)),
      },
      rmse: {
        position_m: Number(Math.sqrt(this.sumSqPosErr / this.sampleCount).toFixed(3)),
        altitude_m: Number(Math.sqrt(this.sumSqAltErr / this.sampleCount).toFixed(3)),
        attitude_deg: Number(Math.sqrt(this.sumSqAttErr / this.sampleCount).toFixed(2)),
      },
      ekf_covariance_trace: Number(this.P.reduce((a, b) => a + b, 0).toFixed(4)),
    };

    return { sensors: this.lastSensorPacket, estimation: this.lastEstimation };
  }
}
