import { db, getMissionWithWaypoints, mapComponentRow, mapDesignRow, mapPidRow } from '../db.ts';
import type {
  FlightMode,
  MissionRecord,
  SimulationStateSnapshot,
  Vector3Tuple,
} from '../../src/types/aeronexus.ts';
import { calculateEngineeringPerformance, GRAVITY_M_S2 } from './engineeringCalculator.ts';
import {
  eulerToQuaternion,
  integrateRK4,
  mixControlWrenchToMotors,
  type Quaternion,
  type RigidBodyParams,
  type SixDofState,
} from './flightDynamics.ts';
import {
  autoTunePIDGains,
  CascadedFlightController,
  DEFAULT_EXTENDED_GAINS,
  normalizeFullGains,
  type ControllerDirectOverride,
  type FullPIDGains,
} from './pidController.ts';
import {
  SimulatedSensorSuite,
  type SensorNoiseConfig,
} from './sensorSimulation.ts';

// Illustrative simulated test-range geographic origin (Aerospace Research Field)
const ORIGIN_LAT = 37.4275;
const ORIGIN_LON = -122.1697;
const METERS_PER_DEG_LAT = 111320;

export class DigitalTwinSimulationEngine {
  private designId = 1;
  private pidConfigId = 1;
  private sessionId: number | null = null;
  private dt = 0.02; // 50 Hz physics sub-step
  private simTime = 0;
  private armed = false;
  private flightMode: FlightMode = 'DISARMED';

  private state: SixDofState = this.createInitialState();
  private acceleration: Vector3Tuple = { x: 0, y: 0, z: 0 };
  private angularAcceleration = { dp: 0, dq: 0, dr: 0 };
  private quaternion: Quaternion = { w: 1, x: 0, y: 0, z: 0 };
  private windWorld: Vector3Tuple = { x: 0.6, y: 0, z: -0.3 };
  private setpoint = { x: 0, y: 0, z: 0, yaw_rad: 0 };

  // Manual/Stabilize/Altitude-Hold pilot stick inputs
  private manualInput = {
    throttle_norm: 0.48,
    roll_cmd_deg: 0,
    pitch_cmd_deg: 0,
    yaw_rate_deg_s: 0,
  };

  private motorRpm: [number, number, number, number] = [0, 0, 0, 0];
  private motorThrustN: [number, number, number, number] = [0, 0, 0, 0];
  private motorCommandsNorm: [number, number, number, number] = [0, 0, 0, 0];
  private motorSaturationPct = 0;
  private totalThrustN = 0;
  private bodyTorquesNm = { roll: 0, pitch: 0, yaw: 0 };

  private batteryEnergyWh = 76.96;
  private batteryRemainingWh = 76.96;
  private nominalVoltageV = 14.8;
  private fullVoltageV = 16.8;
  private batteryIrOhm = 0.018;
  private batteryVoltageV = 16.6;
  private batteryCurrentA = 0.4;
  private powerW = 6.5;
  private temperatureC = 28.5;

  private rigidBody: RigidBodyParams = this.buildDefaultRigidBody();
  private gains: Required<FullPIDGains> = { ...DEFAULT_EXTENDED_GAINS };
  private controller = new CascadedFlightController();
  private sensorSuite = new SimulatedSensorSuite();

  // Active autonomous mission state
  private activeMission: MissionRecord | null = null;
  private activeWaypointIdx = 0;
  private waypointHoldElapsed = 0;
  private missionPaused = false;

  // Subscribers for ~17-20 Hz WebSocket broadcast
  private listeners = new Set<(snap: SimulationStateSnapshot) => void>();
  private loopHandle: ReturnType<typeof setInterval> | null = null;
  private tickCounter = 0;

  private createInitialState(): SixDofState {
    return { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, roll: 0, pitch: 0, yaw: 0, p: 0, q: 0, r: 0 };
  }

  private buildDefaultRigidBody(): RigidBodyParams {
    return {
      mass_kg: 1.85,
      arm_length_m: 0.225,
      frame_type: 'X',
      ixx: 0.0195,
      iyy: 0.0195,
      izz: 0.0365,
      max_thrust_per_motor_n: 16.18,
      drag_linear_n_s_m: 0.28,
      drag_quad_n_s2_m2: 0.14,
      angular_damping_n_m_s: 0.018,
      torque_to_thrust_ratio_m: 0.018,
      max_rpm: 11200,
      air_density_kg_m3: 1.225,
      gravity_m_s2: GRAVITY_M_S2,
      motor_order: [1, 2, 3, 4],
    };
  }

  public getRigidBody(): RigidBodyParams {
    return { ...this.rigidBody };
  }

  public getGains(): Required<FullPIDGains> {
    return {
      roll: { ...this.gains.roll },
      pitch: { ...this.gains.pitch },
      yaw: { ...this.gains.yaw },
      altitude: { ...this.gains.altitude },
      position: { ...this.gains.position },
      vertical_velocity: { ...this.gains.vertical_velocity },
      angular_rate: { ...this.gains.angular_rate },
      derivative_filter_alpha: this.gains.derivative_filter_alpha,
    };
  }

  public getSensorConfig(): SensorNoiseConfig {
    return this.sensorSuite.getConfig();
  }

  public updateSensorConfig(patch: Partial<SensorNoiseConfig>): SensorNoiseConfig {
    return this.sensorSuite.updateConfig(patch);
  }

  public loadDesignFromDb(designId?: number): void {
    const id = designId ?? this.designId;
    const designRow = db.prepare('SELECT * FROM drone_designs WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!designRow) return;
    const design = mapDesignRow(designRow);
    const getComp = (cid: number) =>
      mapComponentRow(db.prepare('SELECT * FROM drone_components WHERE id = ?').get(cid) as Record<string, unknown>);

    const motor = getComp(design.motor_id);
    const propeller = getComp(design.propeller_id);
    const battery = getComp(design.battery_id);
    const esc = getComp(design.esc_id);
    const sensors = design.sensor_ids
      .map((sid) => db.prepare('SELECT * FROM drone_components WHERE id = ?').get(sid) as Record<string, unknown> | undefined)
      .filter((r): r is Record<string, unknown> => Boolean(r))
      .map(mapComponentRow);

    const calc = calculateEngineeringPerformance({ design, motor, propeller, battery, esc, sensors });

    this.designId = design.id;
    const prevOrder = this.rigidBody.motor_order ?? [1, 2, 3, 4];
    const prevAir = this.rigidBody.air_density_kg_m3 ?? 1.225;
    const prevG = this.rigidBody.gravity_m_s2 ?? GRAVITY_M_S2;

    this.rigidBody = {
      mass_kg: calc.mass_breakdown_g.total_takeoff_mass_kg,
      arm_length_m: design.wheelbase_mm / 2000,
      frame_type: design.frame_type,
      ixx: Math.max(0.004, calc.moments_of_inertia_kg_m2.ixx),
      iyy: Math.max(0.004, calc.moments_of_inertia_kg_m2.iyy),
      izz: Math.max(0.008, calc.moments_of_inertia_kg_m2.izz),
      max_thrust_per_motor_n: calc.max_thrust_total_n / 4,
      drag_linear_n_s_m: 0.28,
      drag_quad_n_s2_m2: 0.14,
      angular_damping_n_m_s: 0.02,
      torque_to_thrust_ratio_m: 0.018,
      max_rpm: Number(propeller.specs.max_rpm ?? 11200),
      air_density_kg_m3: prevAir,
      gravity_m_s2: prevG,
      motor_order: prevOrder,
    };
    this.batteryEnergyWh = calc.battery_energy_total_wh;
    this.batteryRemainingWh = calc.battery_energy_total_wh;
    this.nominalVoltageV = calc.nominal_voltage_v;
    this.fullVoltageV = Number(battery.specs.full_voltage_v ?? calc.nominal_voltage_v * 1.13);
    this.batteryIrOhm = Number(battery.specs.internal_resistance_mohm ?? 18) / 1000;
    this.batteryVoltageV = this.fullVoltageV;
    // Update default hover throttle trim for MANUAL / STABILIZE
    const hoverT = this.rigidBody.mass_kg * prevG;
    this.manualInput.throttle_norm = Math.max(
      0.15,
      Math.min(0.85, hoverT / Math.max(1, this.rigidBody.max_thrust_per_motor_n * 4))
    );
  }

  public loadPidFromDb(pidId: number): void {
    const row = db.prepare('SELECT * FROM pid_configurations WHERE id = ?').get(pidId) as
      | Record<string, unknown>
      | undefined;
    if (!row) return;
    const cfg = mapPidRow(row);
    this.pidConfigId = cfg.id;
    this.gains = normalizeFullGains({
      roll: cfg.roll,
      pitch: cfg.pitch,
      yaw: cfg.yaw,
      altitude: cfg.altitude,
      position: cfg.position,
      vertical_velocity: cfg.vertical_velocity,
      angular_rate: cfg.angular_rate,
      derivative_filter_alpha: cfg.derivative_filter_alpha,
    });
  }

  public startLoop(): void {
    if (this.loopHandle) return;
    this.loadDesignFromDb(1);
    this.loadPidFromDb(1);
    this.sensorSuite.reset(this.state);
    // Physics at 50 Hz (20 ms), broadcast every 3rd tick (~16.7 Hz)
    this.loopHandle = setInterval(() => {
      this.stepPhysics();
      this.tickCounter++;
      if (this.tickCounter % 3 === 0) {
        const snap = this.getSnapshot();
        for (const cb of this.listeners) cb(snap);
      }
      // Persist sampled telemetry record every 1 second while armed
      if (this.armed && this.sessionId && this.tickCounter % 50 === 0) {
        this.persistTelemetrySample(this.getSnapshot());
      }
    }, 20);
  }

  public stopLoop(): void {
    if (this.loopHandle) {
      clearInterval(this.loopHandle);
      this.loopHandle = null;
    }
  }

  public subscribe(listener: (snap: SimulationStateSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => this.listeners.delete(listener);
  }

  private ensureSession(): void {
    if (this.sessionId !== null) return;
    const res = db
      .prepare('INSERT INTO simulation_sessions (design_id, pid_config_id, status) VALUES (?, ?, ?)')
      .run(this.designId, this.pidConfigId, 'ACTIVE');
    this.sessionId = Number(res.lastInsertRowid);
  }

  private persistTelemetrySample(snap: SimulationStateSnapshot): void {
    if (!this.sessionId) return;
    try {
      db.prepare(
        `INSERT INTO telemetry_records (
          session_id, sim_time_s, latitude, longitude, altitude_m, velocity_m_s,
          battery_voltage_v, battery_percentage, current_a, motor_rpm_json,
          roll_deg, pitch_deg, yaw_deg, flight_mode, is_simulated
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      ).run(
        this.sessionId,
        snap.sim_time_s,
        snap.gps.latitude,
        snap.gps.longitude,
        snap.position.y,
        Math.hypot(snap.velocity.x, snap.velocity.y, snap.velocity.z),
        snap.battery_voltage_v,
        snap.battery_percentage,
        snap.battery_current_a,
        JSON.stringify(snap.motor_rpm),
        snap.attitude_deg.roll,
        snap.attitude_deg.pitch,
        snap.attitude_deg.yaw,
        snap.flight_mode
      );

      db.prepare(
        `INSERT INTO simulation_states (session_id, sim_time_s, flight_mode, state_json) VALUES (?, ?, ?, ?)`
      ).run(this.sessionId, snap.sim_time_s, snap.flight_mode, JSON.stringify(snap));
    } catch {
      // Non-fatal logging guard
    }
  }

  public handleCommand(cmd: string, payload: Record<string, unknown> = {}): SimulationStateSnapshot {
    switch (cmd) {
      case 'arm':
        this.loadDesignFromDb(this.designId);
        this.ensureSession();
        this.armed = true;
        this.flightMode = 'ARMED_IDLE';
        this.controller.reset();
        break;

      case 'disarm':
        if (this.state.y < 0.35) {
          this.armed = false;
          this.flightMode = 'DISARMED';
          this.activeMission = null;
          this.motorRpm = [0, 0, 0, 0];
          this.motorThrustN = [0, 0, 0, 0];
          this.motorCommandsNorm = [0, 0, 0, 0];
          this.motorSaturationPct = 0;
          this.totalThrustN = 0;
        }
        break;

      case 'set_flight_mode': {
        const mode = String(payload.mode ?? '').toUpperCase() as FlightMode;
        const allowed: FlightMode[] = [
          'MANUAL',
          'STABILIZE',
          'ALTITUDE_HOLD',
          'POSITION_HOLD',
          'WAYPOINT_NAV',
          'MISSION_AUTO',
          'EMERGENCY_STOP',
          'HOVER',
        ];
        if (!allowed.includes(mode)) break;
        if (mode === 'EMERGENCY_STOP') {
          this.armed = false;
          this.activeMission = null;
          this.flightMode = 'EMERGENCY_STOP';
          this.motorRpm = [0, 0, 0, 0];
          this.motorThrustN = [0, 0, 0, 0];
          this.motorCommandsNorm = [0, 0, 0, 0];
          this.totalThrustN = 0;
          break;
        }
        if (!this.armed) {
          this.loadDesignFromDb(this.designId);
          this.ensureSession();
          this.armed = true;
          this.controller.reset();
        }
        if (mode === 'MISSION_AUTO') {
          const missionId = Number(payload.mission_id ?? this.activeMission?.id ?? 1);
          const mission = getMissionWithWaypoints(missionId);
          if (mission && mission.waypoints.length > 0 && mission.validation_status !== 'INVALID') {
            this.activeMission = mission;
            this.activeWaypointIdx = 0;
            this.waypointHoldElapsed = 0;
            this.missionPaused = false;
            const first = mission.waypoints[0];
            this.setpoint = { x: first.x, y: first.altitude_m, z: first.z, yaw_rad: 0 };
          }
        } else {
          this.activeMission = null;
          if (mode === 'POSITION_HOLD' || mode === 'ALTITUDE_HOLD' || mode === 'HOVER') {
            this.setpoint = {
              x: this.state.x,
              y: Math.max(4, this.state.y),
              z: this.state.z,
              yaw_rad: this.state.yaw,
            };
          } else if (mode === 'WAYPOINT_NAV') {
            this.setpoint = {
              x: Number(payload.x ?? this.state.x + 12),
              y: Math.max(3, Math.min(45, Number(payload.y ?? Math.max(10, this.state.y)))),
              z: Number(payload.z ?? this.state.z + 10),
              yaw_rad: ((Number(payload.yaw_deg ?? 0) * Math.PI) / 180),
            };
          } else if (mode === 'MANUAL' || mode === 'STABILIZE') {
            const hoverT = this.rigidBody.mass_kg * (this.rigidBody.gravity_m_s2 ?? GRAVITY_M_S2);
            this.manualInput.throttle_norm = Math.max(
              0.2,
              Math.min(0.85, hoverT / Math.max(1, this.rigidBody.max_thrust_per_motor_n * 4) + (this.state.y < 2 ? 0.04 : 0))
            );
          }
        }
        this.flightMode = mode;
        break;
      }

      case 'set_manual_input': {
        this.manualInput = {
          throttle_norm: Math.max(0, Math.min(1, Number(payload.throttle_norm ?? this.manualInput.throttle_norm))),
          roll_cmd_deg: Math.max(-25, Math.min(25, Number(payload.roll_cmd_deg ?? this.manualInput.roll_cmd_deg))),
          pitch_cmd_deg: Math.max(-25, Math.min(25, Number(payload.pitch_cmd_deg ?? this.manualInput.pitch_cmd_deg))),
          yaw_rate_deg_s: Math.max(-90, Math.min(90, Number(payload.yaw_rate_deg_s ?? this.manualInput.yaw_rate_deg_s))),
        };
        break;
      }

      case 'set_setpoint': {
        if (!this.armed) {
          this.loadDesignFromDb(this.designId);
          this.ensureSession();
          this.armed = true;
          this.flightMode = 'WAYPOINT_NAV';
          this.controller.reset();
        }
        this.setpoint = {
          x: Math.max(-90, Math.min(90, Number(payload.x ?? this.setpoint.x))),
          y: Math.max(1, Math.min(60, Number(payload.y ?? this.setpoint.y))),
          z: Math.max(-90, Math.min(90, Number(payload.z ?? this.setpoint.z))),
          yaw_rad:
            payload.yaw_deg !== undefined
              ? (Number(payload.yaw_deg) * Math.PI) / 180
              : this.setpoint.yaw_rad,
        };
        if (this.flightMode === 'ARMED_IDLE' || this.flightMode === 'DISARMED') {
          this.flightMode = 'WAYPOINT_NAV';
        }
        break;
      }

      case 'set_sensor_config': {
        this.sensorSuite.updateConfig(payload as Partial<SensorNoiseConfig>);
        if (payload.reset_estimator) {
          this.sensorSuite.reset(this.state);
        }
        break;
      }

      case 'set_motor_order': {
        const arr = Array.isArray(payload.motor_order) ? payload.motor_order.map(Number) : null;
        if (arr && arr.length === 4 && [1, 2, 3, 4].every((v) => arr.includes(v))) {
          this.rigidBody.motor_order = arr as [number, number, number, number];
        }
        break;
      }

      case 'set_environment': {
        if (payload.air_density_kg_m3 !== undefined) {
          this.rigidBody.air_density_kg_m3 = Math.max(0.6, Math.min(1.8, Number(payload.air_density_kg_m3)));
        }
        if (payload.gravity_m_s2 !== undefined) {
          this.rigidBody.gravity_m_s2 = Math.max(1.5, Math.min(20, Number(payload.gravity_m_s2)));
        }
        break;
      }

      case 'auto_tune_pid': {
        const profile =
          payload.profile === 'aggressive' || payload.profile === 'conservative' ? payload.profile : 'nominal';
        this.gains = autoTunePIDGains(this.rigidBody, profile);
        this.controller.reset();
        break;
      }

      case 'reset_pid': {
        this.controller.reset();
        break;
      }

      case 'takeoff': {
        if (!this.armed) {
          this.loadDesignFromDb(this.designId);
          this.ensureSession();
          this.armed = true;
          this.controller.reset();
        }
        const targetAlt = Math.max(2, Math.min(45, Number(payload.altitude_m ?? 8)));
        this.setpoint = {
          x: this.state.x,
          y: targetAlt,
          z: this.state.z,
          yaw_rad: this.state.yaw,
        };
        this.flightMode = 'TAKEOFF';
        break;
      }

      case 'hover':
        if (this.armed) {
          this.activeMission = null;
          this.setpoint = {
            x: this.state.x,
            y: Math.max(1.5, this.state.y),
            z: this.state.z,
            yaw_rad: this.state.yaw,
          };
          this.flightMode = 'POSITION_HOLD';
        }
        break;

      case 'move': {
        if (!this.armed) break;
        const dir = String(payload.direction ?? '');
        const stepM = Math.max(1, Math.min(15, Number(payload.step_m ?? 4)));
        const yawStepDeg = Number(payload.yaw_deg ?? 25);
        this.activeMission = null;
        this.flightMode = 'MANUAL_ASSIST';
        const cy = Math.cos(this.setpoint.yaw_rad);
        const sy = Math.sin(this.setpoint.yaw_rad);
        if (dir === 'forward') {
          this.setpoint.x += sy * stepM;
          this.setpoint.z += cy * stepM;
        } else if (dir === 'backward') {
          this.setpoint.x -= sy * stepM;
          this.setpoint.z -= cy * stepM;
        } else if (dir === 'right') {
          this.setpoint.x += cy * stepM;
          this.setpoint.z -= sy * stepM;
        } else if (dir === 'left') {
          this.setpoint.x -= cy * stepM;
          this.setpoint.z += sy * stepM;
        } else if (dir === 'ascend') {
          this.setpoint.y = Math.min(60, this.setpoint.y + Math.min(4, stepM));
        } else if (dir === 'descend') {
          this.setpoint.y = Math.max(1.0, this.setpoint.y - Math.min(4, stepM));
        } else if (dir === 'yaw_left') {
          this.setpoint.yaw_rad += (yawStepDeg * Math.PI) / 180;
        } else if (dir === 'yaw_right') {
          this.setpoint.yaw_rad -= (yawStepDeg * Math.PI) / 180;
        }
        break;
      }

      case 'land':
        if (this.armed) {
          this.activeMission = null;
          this.setpoint = { x: this.state.x, y: 0, z: this.state.z, yaw_rad: this.state.yaw };
          this.flightMode = 'LANDING';
        }
        break;

      case 'emergency_stop':
        this.armed = false;
        this.activeMission = null;
        this.flightMode = 'EMERGENCY_STOP';
        this.motorRpm = [0, 0, 0, 0];
        this.motorThrustN = [0, 0, 0, 0];
        this.motorCommandsNorm = [0, 0, 0, 0];
        this.motorSaturationPct = 0;
        this.totalThrustN = 0;
        break;

      case 'reset':
        if (this.sessionId) {
          db.prepare(`UPDATE simulation_sessions SET status = 'COMPLETED', ended_at = datetime('now') WHERE id = ?`).run(
            this.sessionId
          );
        }
        this.sessionId = null;
        this.simTime = 0;
        this.armed = false;
        this.flightMode = 'DISARMED';
        this.state = this.createInitialState();
        this.acceleration = { x: 0, y: 0, z: 0 };
        this.angularAcceleration = { dp: 0, dq: 0, dr: 0 };
        this.quaternion = { w: 1, x: 0, y: 0, z: 0 };
        this.setpoint = { x: 0, y: 0, z: 0, yaw_rad: 0 };
        this.motorRpm = [0, 0, 0, 0];
        this.motorThrustN = [0, 0, 0, 0];
        this.motorCommandsNorm = [0, 0, 0, 0];
        this.motorSaturationPct = 0;
        this.totalThrustN = 0;
        this.bodyTorquesNm = { roll: 0, pitch: 0, yaw: 0 };
        this.activeMission = null;
        this.activeWaypointIdx = 0;
        this.missionPaused = false;
        this.controller.reset();
        this.loadDesignFromDb(this.designId);
        this.sensorSuite.reset(this.state);
        break;

      case 'set_wind':
        this.windWorld = {
          x: Math.max(-15, Math.min(15, Number(payload.x ?? 0))),
          y: Math.max(-5, Math.min(5, Number(payload.y ?? 0))),
          z: Math.max(-15, Math.min(15, Number(payload.z ?? 0))),
        };
        break;

      case 'set_design': {
        const nextId = Number(payload.design_id);
        if (Number.isFinite(nextId)) {
          this.loadDesignFromDb(nextId);
        }
        break;
      }

      case 'set_pid': {
        if (payload.pid_id) {
          this.loadPidFromDb(Number(payload.pid_id));
        } else if (payload.gains) {
          this.gains = normalizeFullGains(payload.gains as FullPIDGains);
        }
        break;
      }

      case 'start_mission': {
        const missionId = Number(payload.mission_id);
        const mission = getMissionWithWaypoints(missionId);
        if (mission && mission.waypoints.length > 0 && mission.validation_status !== 'INVALID') {
          this.loadDesignFromDb(mission.design_id);
          this.ensureSession();
          this.armed = true;
          this.activeMission = mission;
          this.activeWaypointIdx = 0;
          this.waypointHoldElapsed = 0;
          this.missionPaused = false;
          this.flightMode = 'MISSION_AUTO';
          this.controller.reset();
          const first = mission.waypoints[0];
          this.setpoint = { x: first.x, y: first.altitude_m, z: first.z, yaw_rad: 0 };
        }
        break;
      }

      case 'pause_mission':
        if (this.activeMission) {
          this.missionPaused = true;
          this.setpoint = { x: this.state.x, y: Math.max(2, this.state.y), z: this.state.z, yaw_rad: this.state.yaw };
        }
        break;

      case 'resume_mission':
        if (this.activeMission && this.activeMission.waypoints[this.activeWaypointIdx]) {
          this.missionPaused = false;
          const wp = this.activeMission.waypoints[this.activeWaypointIdx];
          this.setpoint = { x: wp.x, y: wp.altitude_m, z: wp.z, yaw_rad: this.setpoint.yaw_rad };
        }
        break;
    }

    const snap = this.getSnapshot();
    for (const cb of this.listeners) cb(snap);
    return snap;
  }

  private stepPhysics(): void {
    // Even if disarmed while airborne (e.g., emergency stop), gravity integrates down to ground
    if (!this.armed) {
      if (this.state.y > 0.01) {
        const res = integrateRK4(
          this.state,
          { totalThrustN: 0, tauRollNm: 0, tauPitchNm: 0, tauYawNm: 0 },
          this.windWorld,
          this.rigidBody,
          this.dt
        );
        this.state = res.nextState;
        this.acceleration = res.acceleration;
        this.angularAcceleration = res.angularAcceleration;
        this.quaternion = res.quaternion;
        this.simTime += this.dt;
      } else {
        this.quaternion = eulerToQuaternion(this.state.roll, this.state.pitch, this.state.yaw);
      }
      this.sensorSuite.step(this.state, this.acceleration, this.simTime, this.dt);
      this.batteryCurrentA = 0.45;
      this.powerW = Number((this.batteryVoltageV * this.batteryCurrentA).toFixed(1));
      this.temperatureC = Math.max(26, this.temperatureC - 0.01);
      return;
    }

    this.simTime += this.dt;

    // Autonomous mission waypoint progression
    if (this.flightMode === 'MISSION_AUTO' && this.activeMission && !this.missionPaused) {
      const wp = this.activeMission.waypoints[this.activeWaypointIdx];
      if (wp) {
        const dx = wp.x - this.state.x;
        const dy = wp.altitude_m - this.state.y;
        const dz = wp.z - this.state.z;
        const dist = Math.hypot(dx, dy, dz);
        const maxStep = Math.max(1.5, wp.speed_m_s) * 0.7;
        if (dist > 1.0) {
          const factor = Math.min(1, maxStep / dist);
          this.setpoint = {
            x: this.state.x + dx * factor,
            y: this.state.y + dy * factor,
            z: this.state.z + dz * factor,
            yaw_rad: Math.atan2(dx, dz),
          };
          this.waypointHoldElapsed = 0;
        } else {
          this.setpoint = { x: wp.x, y: wp.altitude_m, z: wp.z, yaw_rad: this.setpoint.yaw_rad };
          this.waypointHoldElapsed += this.dt;
          if (this.waypointHoldElapsed >= wp.hold_time_s) {
            this.activeWaypointIdx++;
            this.waypointHoldElapsed = 0;
            if (this.activeWaypointIdx >= this.activeMission.waypoints.length) {
              this.flightMode = 'POSITION_HOLD';
              this.activeMission = null;
            }
          }
        }
      }
    }

    if (this.flightMode === 'ARMED_IDLE') {
      this.motorRpm = [1650, 1650, 1650, 1650];
      this.motorThrustN = [0.25, 0.25, 0.25, 0.25];
      this.motorCommandsNorm = [0.05, 0.05, 0.05, 0.05];
      this.motorSaturationPct = 0;
      this.totalThrustN = 1.0;
      this.batteryCurrentA = 1.4;
      this.powerW = Number((this.batteryVoltageV * this.batteryCurrentA).toFixed(1));
      this.sensorSuite.step(this.state, { x: 0, y: 0, z: 0 }, this.simTime, this.dt);
      return;
    }

    if (this.flightMode === 'LANDING') {
      this.setpoint.y = Math.max(0, this.state.y - 0.8);
      if (this.state.y <= 0.12 && Math.abs(this.state.vy) < 0.25) {
        this.state.y = 0;
        this.state.vy = 0;
        this.armed = false;
        this.flightMode = 'DISARMED';
        this.motorRpm = [0, 0, 0, 0];
        this.motorThrustN = [0, 0, 0, 0];
        this.motorCommandsNorm = [0, 0, 0, 0];
        this.motorSaturationPct = 0;
        this.totalThrustN = 0;
        return;
      }
    }

    if (this.flightMode === 'TAKEOFF' && Math.abs(this.state.y - this.setpoint.y) < 0.35) {
      this.flightMode = 'POSITION_HOLD';
    }

    // Build mode-specific control law overrides for all 7 flight control modes
    let override: ControllerDirectOverride | undefined;
    if (this.flightMode === 'MANUAL') {
      override = {
        rate_mode: true,
        manual_throttle_norm: this.manualInput.throttle_norm,
        roll_rate_rad_s: ((this.manualInput.roll_cmd_deg * 2.5) * Math.PI) / 180,
        pitch_rate_rad_s: ((this.manualInput.pitch_cmd_deg * 2.5) * Math.PI) / 180,
        yaw_rate_rad_s: (this.manualInput.yaw_rate_deg_s * Math.PI) / 180,
      };
    } else if (this.flightMode === 'STABILIZE') {
      override = {
        manual_throttle_norm: this.manualInput.throttle_norm,
        roll_rad: (this.manualInput.roll_cmd_deg * Math.PI) / 180,
        pitch_rad: (this.manualInput.pitch_cmd_deg * Math.PI) / 180,
        yaw_rate_rad_s: (this.manualInput.yaw_rate_deg_s * Math.PI) / 180,
      };
    } else if (this.flightMode === 'ALTITUDE_HOLD') {
      override = {
        altitude_hold_only: true,
        roll_rad: (this.manualInput.roll_cmd_deg * Math.PI) / 180,
        pitch_rad: (this.manualInput.pitch_cmd_deg * Math.PI) / 180,
        yaw_rate_rad_s: (this.manualInput.yaw_rate_deg_s * Math.PI) / 180,
      };
    }

    // Compute cascaded PID wrench & mix to 4 physical motors
    const wrench = this.controller.computeControlWrench(
      this.state,
      this.setpoint,
      this.gains,
      this.rigidBody,
      this.dt,
      override
    );
    const mixed = mixControlWrenchToMotors(wrench, this.rigidBody);
    const rk = integrateRK4(
      this.state,
      mixed.actualWrench,
      this.windWorld,
      this.rigidBody,
      this.dt
    );

    this.state = rk.nextState;
    this.acceleration = rk.acceleration;
    this.angularAcceleration = rk.angularAcceleration;
    this.quaternion = rk.quaternion;
    this.motorRpm = mixed.motorRpms;
    this.motorThrustN = mixed.motorThrustsN.map((n) => Number(n.toFixed(2))) as [number, number, number, number];
    this.motorCommandsNorm = mixed.motorCommandsNorm;
    this.motorSaturationPct = mixed.saturationPct;
    this.totalThrustN = Number(mixed.actualWrench.totalThrustN.toFixed(2));
    this.bodyTorquesNm = {
      roll: Number(mixed.actualWrench.tauRollNm.toFixed(3)),
      pitch: Number(mixed.actualWrench.tauPitchNm.toFixed(3)),
      yaw: Number(mixed.actualWrench.tauYawNm.toFixed(3)),
    };

    // Update simulated sensors + EKF/Complementary state estimator
    this.sensorSuite.step(this.state, this.acceleration, this.simTime, this.dt);

    // Realistic battery power draw, Wh integration, voltage sag & ESC thermal trend
    const hoverThrust = this.rigidBody.mass_kg * (this.rigidBody.gravity_m_s2 ?? GRAVITY_M_S2);
    const thrustRatio = Math.max(0.1, mixed.actualWrench.totalThrustN / Math.max(1, hoverThrust));
    const estimatedHoverPower = this.rigidBody.mass_kg * 122;
    this.powerW = Number((estimatedHoverPower * Math.pow(thrustRatio, 1.45) + 7.5).toFixed(1));
    const soc = Math.max(0, this.batteryRemainingWh / Math.max(1, this.batteryEnergyWh));
    const openCircuitV = this.nominalVoltageV * 0.88 + soc * (this.fullVoltageV - this.nominalVoltageV * 0.88);
    this.batteryCurrentA = Number((this.powerW / Math.max(9.0, openCircuitV)).toFixed(2));
    this.batteryVoltageV = Number(Math.max(9.0, openCircuitV - this.batteryCurrentA * this.batteryIrOhm).toFixed(2));
    this.batteryRemainingWh = Math.max(0, this.batteryRemainingWh - (this.powerW * this.dt) / 3600);
    const targetTemp = 28 + this.batteryCurrentA * 0.85;
    this.temperatureC = Number((this.temperatureC + (targetTemp - this.temperatureC) * 0.01).toFixed(1));

    // Auto-land safety on simulated critical battery (<5%)
    if (soc < 0.05 && this.flightMode !== 'LANDING') {
      this.flightMode = 'LANDING';
      this.activeMission = null;
    }
  }

  public getSnapshot(): SimulationStateSnapshot {
    const lat = ORIGIN_LAT + this.state.z / METERS_PER_DEG_LAT;
    const lon = ORIGIN_LON + this.state.x / (METERS_PER_DEG_LAT * Math.cos((ORIGIN_LAT * Math.PI) / 180));
    const battPct = Math.max(0, Math.min(100, (this.batteryRemainingWh / Math.max(1, this.batteryEnergyWh)) * 100));
    const { sensors, estimation } = this.sensorSuite.getLatest();

    return {
      session_id: this.sessionId,
      design_id: this.designId,
      frame_type: this.rigidBody.frame_type,
      sim_time_s: Number(this.simTime.toFixed(2)),
      dt_s: this.dt,
      armed: this.armed,
      flight_mode: this.flightMode,
      position: {
        x: Number(this.state.x.toFixed(3)),
        y: Number(this.state.y.toFixed(3)),
        z: Number(this.state.z.toFixed(3)),
      },
      velocity: {
        x: Number(this.state.vx.toFixed(3)),
        y: Number(this.state.vy.toFixed(3)),
        z: Number(this.state.vz.toFixed(3)),
      },
      acceleration: {
        x: Number(this.acceleration.x.toFixed(3)),
        y: Number(this.acceleration.y.toFixed(3)),
        z: Number(this.acceleration.z.toFixed(3)),
      },
      attitude_deg: {
        roll: Number(((this.state.roll * 180) / Math.PI).toFixed(2)),
        pitch: Number(((this.state.pitch * 180) / Math.PI).toFixed(2)),
        yaw: Number(((this.state.yaw * 180) / Math.PI).toFixed(2)),
      },
      quaternion: {
        w: Number(this.quaternion.w.toFixed(4)),
        x: Number(this.quaternion.x.toFixed(4)),
        y: Number(this.quaternion.y.toFixed(4)),
        z: Number(this.quaternion.z.toFixed(4)),
      },
      angular_velocity_deg_s: {
        p: Number(((this.state.p * 180) / Math.PI).toFixed(2)),
        q: Number(((this.state.q * 180) / Math.PI).toFixed(2)),
        r: Number(((this.state.r * 180) / Math.PI).toFixed(2)),
      },
      angular_acceleration_deg_s2: {
        dp: Number(((this.angularAcceleration.dp * 180) / Math.PI).toFixed(2)),
        dq: Number(((this.angularAcceleration.dq * 180) / Math.PI).toFixed(2)),
        dr: Number(((this.angularAcceleration.dr * 180) / Math.PI).toFixed(2)),
      },
      motor_rpm: [...this.motorRpm] as [number, number, number, number],
      motor_thrust_n: [...this.motorThrustN] as [number, number, number, number],
      motor_commands_norm: [...this.motorCommandsNorm] as [number, number, number, number],
      motor_order: [...(this.rigidBody.motor_order ?? [1, 2, 3, 4])] as [number, number, number, number],
      motor_saturation_pct: this.motorSaturationPct,
      total_thrust_n: this.totalThrustN,
      body_torques_nm: { ...this.bodyTorquesNm },
      battery_voltage_v: this.batteryVoltageV,
      battery_current_a: this.batteryCurrentA,
      battery_percentage: Number(battPct.toFixed(1)),
      power_w: this.powerW,
      temperature_c: this.temperatureC,
      wind_vector_m_s: { ...this.windWorld },
      setpoint: {
        x: Number(this.setpoint.x.toFixed(2)),
        y: Number(this.setpoint.y.toFixed(2)),
        z: Number(this.setpoint.z.toFixed(2)),
        yaw_deg: Number(((this.setpoint.yaw_rad * 180) / Math.PI).toFixed(1)),
      },
      gps: {
        latitude: Number(lat.toFixed(6)),
        longitude: Number(lon.toFixed(6)),
        altitude_m: Number(this.state.y.toFixed(2)),
        satellites: 14,
        fix_type: '3D-SIM-RTK',
      },
      pid_status: this.controller.getDiagnostics(),
      simulated_sensors: sensors,
      state_estimation: estimation,
      active_mission_id: this.activeMission?.id ?? null,
      active_waypoint_index: this.activeWaypointIdx,
      mission_paused: this.missionPaused,
      is_simulated: true,
      certified_flight_controller: false,
    };
  }
}

export const simulationEngine = new DigitalTwinSimulationEngine();
