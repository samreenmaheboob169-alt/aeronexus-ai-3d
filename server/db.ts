import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import type {
  DroneComponentRecord,
  DroneDesignRecord,
  MissionRecord,
  PIDConfigurationRecord,
  SensorPlacement,
} from '../src/types/aeronexus.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = process.env.AERONEXUS_DB_PATH || path.join(DATA_DIR, 'aeronexus.db');

function removeCorruptedDbFiles(dbPath: string): void {
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${dbPath}${suffix}`;
    try {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch {
      // ignore cleanup errors
    }
  }
}

function openHealthyDatabase(dbPath: string): DatabaseSync {
  const configure = (conn: DatabaseSync): void => {
    conn.exec('PRAGMA journal_mode = DELETE;');
    conn.exec('PRAGMA synchronous = NORMAL;');
    conn.exec('PRAGMA foreign_keys = ON;');
    const check = conn.prepare('PRAGMA quick_check;').get() as Record<string, unknown> | undefined;
    const status = check ? String(Object.values(check)[0] ?? '') : '';
    if (status.toLowerCase() !== 'ok') {
      throw new Error(`SQLite quick_check failed: ${status}`);
    }
  };

  let conn: DatabaseSync | null = null;
  try {
    conn = new DatabaseSync(dbPath);
    configure(conn);
    return conn;
  } catch (err) {
    console.warn('SQLite database integrity error detected; rebuilding clean database:', err);
    try {
      conn?.close();
    } catch {
      // ignore
    }
    if (dbPath !== ':memory:') {
      removeCorruptedDbFiles(dbPath);
    }
    const fresh = new DatabaseSync(dbPath);
    configure(fresh);
    return fresh;
  }
}

export const db = openHealthyDatabase(DB_PATH);

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS drone_components (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('motor','propeller','battery','esc','sensor')),
      manufacturer TEXT NOT NULL,
      mass_g REAL NOT NULL CHECK(mass_g >= 0),
      specs_json TEXT NOT NULL,
      is_illustrative INTEGER NOT NULL DEFAULT 1,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_components_category ON drone_components(category);

    CREATE TABLE IF NOT EXISTS drone_designs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      frame_type TEXT NOT NULL CHECK(frame_type IN ('X','PLUS')) DEFAULT 'X',
      wheelbase_mm REAL NOT NULL CHECK(wheelbase_mm BETWEEN 150 AND 1600),
      arm_diameter_mm REAL NOT NULL DEFAULT 18,
      frame_mass_g REAL NOT NULL CHECK(frame_mass_g >= 20),
      avionics_mass_g REAL NOT NULL DEFAULT 85,
      payload_mass_g REAL NOT NULL DEFAULT 0,
      motor_id INTEGER NOT NULL REFERENCES drone_components(id),
      propeller_id INTEGER NOT NULL REFERENCES drone_components(id),
      battery_id INTEGER NOT NULL REFERENCES drone_components(id),
      esc_id INTEGER NOT NULL REFERENCES drone_components(id),
      sensor_ids_json TEXT NOT NULL DEFAULT '[]',
      sensor_placement_json TEXT NOT NULL,
      is_illustrative INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS drone_configurations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      design_id INTEGER NOT NULL REFERENCES drone_designs(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_configs_design ON drone_configurations(design_id);

    CREATE TABLE IF NOT EXISTS pid_configurations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      gains_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS simulation_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      design_id INTEGER NOT NULL REFERENCES drone_designs(id) ON DELETE CASCADE,
      pid_config_id INTEGER REFERENCES pid_configurations(id),
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at TEXT,
      summary_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_sim_sessions_design ON simulation_sessions(design_id);

    CREATE TABLE IF NOT EXISTS simulation_states (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES simulation_sessions(id) ON DELETE CASCADE,
      sim_time_s REAL NOT NULL,
      flight_mode TEXT NOT NULL,
      state_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sim_states_session ON simulation_states(session_id, sim_time_s);

    CREATE TABLE IF NOT EXISTS missions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      design_id INTEGER NOT NULL REFERENCES drone_designs(id) ON DELETE CASCADE,
      max_altitude_m REAL NOT NULL DEFAULT 50,
      geofence_radius_m REAL NOT NULL DEFAULT 120,
      obstacles_json TEXT NOT NULL DEFAULT '[]',
      total_distance_m REAL NOT NULL DEFAULT 0,
      estimated_duration_s REAL NOT NULL DEFAULT 0,
      validation_status TEXT NOT NULL DEFAULT 'VALID',
      validation_messages_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS waypoints (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mission_id INTEGER NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      x REAL NOT NULL,
      z REAL NOT NULL,
      altitude_m REAL NOT NULL,
      speed_m_s REAL NOT NULL DEFAULT 4.0,
      hold_time_s REAL NOT NULL DEFAULT 1.5
    );
    CREATE INDEX IF NOT EXISTS idx_waypoints_mission ON waypoints(mission_id, seq);

    CREATE TABLE IF NOT EXISTS telemetry_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER REFERENCES simulation_sessions(id) ON DELETE CASCADE,
      sim_time_s REAL NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      altitude_m REAL NOT NULL,
      velocity_m_s REAL NOT NULL,
      battery_voltage_v REAL NOT NULL,
      battery_percentage REAL NOT NULL,
      current_a REAL NOT NULL,
      motor_rpm_json TEXT NOT NULL,
      roll_deg REAL NOT NULL,
      pitch_deg REAL NOT NULL,
      yaw_deg REAL NOT NULL,
      flight_mode TEXT NOT NULL,
      is_simulated INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_telemetry_session ON telemetry_records(session_id, sim_time_s);

    CREATE TABLE IF NOT EXISTS ai_analyses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dataset_seed INTEGER NOT NULL,
      sample_count INTEGER NOT NULL,
      contamination REAL NOT NULL,
      n_estimators INTEGER NOT NULL,
      detected_anomalies INTEGER NOT NULL,
      result_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS engineering_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      design_id INTEGER NOT NULL REFERENCES drone_designs(id) ON DELETE CASCADE,
      design_name TEXT NOT NULL,
      mission_id INTEGER,
      ai_analysis_id INTEGER,
      pid_config_id INTEGER,
      file_name TEXT NOT NULL,
      summary_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS control_experiments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      design_id INTEGER NOT NULL DEFAULT 1,
      estimator_type TEXT NOT NULL DEFAULT 'ekf',
      params_json TEXT NOT NULL,
      summary_json TEXT NOT NULL,
      series_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  seedInitialData();
}

function seedInitialData(): void {
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM drone_components').get() as { cnt: number };
  if (countRow.cnt > 0) return;

  const insertComp = db.prepare(`
    INSERT INTO drone_components (name, category, manufacturer, mass_g, specs_json, is_illustrative, notes)
    VALUES (?, ?, ?, ?, ?, 1, ?)
  `);

  // Illustrative aerospace research component catalog (marked is_illustrative=1)
  const motors = [
    [
      'AeroDrive 2814-900KV Research Brushless',
      'motor',
      'AeroNexus Lab Reference',
      108,
      JSON.stringify({
        kv: 900,
        max_current_a: 32,
        continuous_current_a: 22,
        voltage_min_v: 11.1,
        voltage_max_v: 16.8,
        cells_min: 3,
        cells_max: 4,
        max_thrust_g: 1650,
        continuous_thrust_g: 1180,
        efficiency_g_per_w: 8.6,
        internal_resistance_ohm: 0.085,
      }),
      'Illustrative 4S medium-lift research outrunner motor.',
    ],
    [
      'Helios 3508-700KV High-Efficiency Outrunner',
      'motor',
      'AeroNexus Lab Reference',
      102,
      JSON.stringify({
        kv: 700,
        max_current_a: 26,
        continuous_current_a: 18,
        voltage_min_v: 14.8,
        voltage_max_v: 25.2,
        cells_min: 4,
        cells_max: 6,
        max_thrust_g: 2150,
        continuous_thrust_g: 1550,
        efficiency_g_per_w: 10.4,
        internal_resistance_ohm: 0.11,
      }),
      'Illustrative 4S–6S endurance survey pancake motor.',
    ],
    [
      'Vector 2212-980KV Compact Academic Motor',
      'motor',
      'AeroNexus Lab Reference',
      58,
      JSON.stringify({
        kv: 980,
        max_current_a: 20,
        continuous_current_a: 14,
        voltage_min_v: 11.1,
        voltage_max_v: 16.8,
        cells_min: 3,
        cells_max: 4,
        max_thrust_g: 980,
        continuous_thrust_g: 710,
        efficiency_g_per_w: 7.9,
        internal_resistance_ohm: 0.125,
      }),
      'Illustrative 3S–4S lightweight F450-class training motor.',
    ],
  ];

  const propellers = [
    [
      'CF-1045 Carbon Fiber 10x4.5" 2-Blade',
      'propeller',
      'AeroNexus Composites',
      14,
      JSON.stringify({
        diameter_in: 10.0,
        pitch_in: 4.5,
        blade_count: 2,
        material: 'Carbon Fiber Composite',
        thrust_coeff_ct: 0.098,
        torque_coeff_cq: 0.0042,
        max_rpm: 12000,
        recommended_motor_kv_min: 750,
        recommended_motor_kv_max: 1050,
      }),
      'Illustrative 10-inch balanced multirotor propeller.',
    ],
    [
      'CF-1355 High-Lift 13x5.5" 2-Blade',
      'propeller',
      'AeroNexus Composites',
      21,
      JSON.stringify({
        diameter_in: 13.0,
        pitch_in: 5.5,
        blade_count: 2,
        material: 'Carbon Fiber Composite',
        thrust_coeff_ct: 0.112,
        torque_coeff_cq: 0.0048,
        max_rpm: 9500,
        recommended_motor_kv_min: 550,
        recommended_motor_kv_max: 780,
      }),
      'Illustrative 13-inch endurance lift rotor for low-KV motors.',
    ],
    [
      'GF-0945 Glass-Nylon 9x4.5" 3-Blade',
      'propeller',
      'AeroNexus Composites',
      16,
      JSON.stringify({
        diameter_in: 9.0,
        pitch_in: 4.5,
        blade_count: 3,
        material: 'Glass-Filled Nylon',
        thrust_coeff_ct: 0.106,
        torque_coeff_cq: 0.0051,
        max_rpm: 13500,
        recommended_motor_kv_min: 850,
        recommended_motor_kv_max: 1200,
      }),
      'Illustrative compact 3-blade responsive rotor.',
    ],
  ];

  const batteries = [
    [
      'AeroCell 4S 5200mAh 30C Research LiPo',
      'battery',
      'AeroNexus Energy Lab',
      485,
      JSON.stringify({
        cell_count: 4,
        nominal_voltage_v: 14.8,
        full_voltage_v: 16.8,
        cutoff_voltage_v: 13.2,
        capacity_mah: 5200,
        c_rating: 30,
        usable_dod_pct: 80,
        internal_resistance_mohm: 18,
      }),
      'Illustrative 4S pack assuming 80% usable depth of discharge.',
    ],
    [
      'AeroCell 6S 6000mAh 25C Endurance LiPo',
      'battery',
      'AeroNexus Energy Lab',
      760,
      JSON.stringify({
        cell_count: 6,
        nominal_voltage_v: 22.2,
        full_voltage_v: 25.2,
        cutoff_voltage_v: 19.8,
        capacity_mah: 6000,
        c_rating: 25,
        usable_dod_pct: 80,
        internal_resistance_mohm: 24,
      }),
      'Illustrative 6S high-energy pack for payload survey research.',
    ],
    [
      'AeroCell 3S 3300mAh 35C Compact LiPo',
      'battery',
      'AeroNexus Energy Lab',
      268,
      JSON.stringify({
        cell_count: 3,
        nominal_voltage_v: 11.1,
        full_voltage_v: 12.6,
        cutoff_voltage_v: 9.9,
        capacity_mah: 3300,
        c_rating: 35,
        usable_dod_pct: 80,
        internal_resistance_mohm: 14,
      }),
      'Illustrative lightweight 3S bench & indoor test pack.',
    ],
  ];

  const escs = [
    [
      'PulseESC 40A BLHeli-32 Research ESC',
      'esc',
      'AeroNexus Power',
      18,
      JSON.stringify({
        continuous_current_a: 40,
        peak_current_a: 55,
        cells_min: 3,
        cells_max: 6,
        efficiency_pct: 94,
        protocol: 'DShot600 / PWM',
      }),
      'Illustrative 40A continuous ESC with telemetry feedback.',
    ],
    [
      'PulseESC 30A Compact ESC',
      'esc',
      'AeroNexus Power',
      13,
      JSON.stringify({
        continuous_current_a: 30,
        peak_current_a: 40,
        cells_min: 2,
        cells_max: 4,
        efficiency_pct: 93,
        protocol: 'DShot300 / PWM',
      }),
      'Illustrative 30A ESC for 3S–4S training frames.',
    ],
    [
      'PulseESC 60A Heavy-Lift ESC',
      'esc',
      'AeroNexus Power',
      29,
      JSON.stringify({
        continuous_current_a: 60,
        peak_current_a: 80,
        cells_min: 4,
        cells_max: 6,
        efficiency_pct: 95,
        protocol: 'DShot1200 / CAN',
      }),
      'Illustrative high-headroom 6S ESC.',
    ],
  ];

  const sensors = [
    [
      'GNSS-M9N Dual-Band GPS + Compass Mast',
      'sensor',
      'AeroNexus Avionics',
      32,
      JSON.stringify({
        sensor_type: 'GPS + Magnetometer',
        update_rate_hz: 10,
        power_draw_w: 0.45,
        accuracy_m: 1.5,
      }),
      'Illustrative multi-constellation GNSS receiver with integrated IST8310 magnetometer.',
    ],
    [
      'ICM-42688-P 6-Axis Precision IMU',
      'sensor',
      'AeroNexus Avionics',
      6,
      JSON.stringify({
        sensor_type: 'IMU (Accelerometer + Gyroscope)',
        update_rate_hz: 1000,
        power_draw_w: 0.08,
        gyro_noise_dps: 0.0028,
      }),
      'Illustrative low-noise MEMS accelerometer & gyroscope.',
    ],
    [
      'BMP390 High-Resolution Barometer',
      'sensor',
      'AeroNexus Avionics',
      4,
      JSON.stringify({
        sensor_type: 'Barometer',
        update_rate_hz: 50,
        power_draw_w: 0.03,
        relative_accuracy_m: 0.25,
      }),
      'Illustrative barometric altimeter for vertical damping.',
    ],
    [
      'EO-4K Stabilized Optical Research Camera',
      'sensor',
      'AeroNexus Optics',
      115,
      JSON.stringify({
        sensor_type: 'Camera',
        resolution: '3840x2160 @ 30fps',
        power_draw_w: 3.8,
        fov_deg: 84,
      }),
      'Illustrative forward-mounted 2-axis research optical sensor.',
    ],
  ];

  for (const row of [...motors, ...propellers, ...batteries, ...escs, ...sensors]) {
    insertComp.run(row[0], row[1], row[2], row[3], row[4], row[5]);
  }

  // Insert default illustrative drone designs
  const defaultPlacement: SensorPlacement = {
    gps_offset_m: [0, 0.095, -0.02],
    imu_offset_m: [0, 0.015, 0],
    camera_offset_m: [0, -0.035, 0.11],
    payload_offset_m: [0, -0.075, 0],
    barometer_integrated: true,
    magnetometer_integrated: true,
    camera_enabled: true,
  };

  const insertDesign = db.prepare(`
    INSERT INTO drone_designs (
      name, description, frame_type, wheelbase_mm, arm_diameter_mm, frame_mass_g,
      avionics_mass_g, payload_mass_g, motor_id, propeller_id, battery_id, esc_id,
      sensor_ids_json, sensor_placement_json, is_illustrative
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);

  // IDs: Motors 1,2,3 | Props 4,5,6 | Batteries 7,8,9 | ESCs 10,11,12 | Sensors 13,14,15,16
  insertDesign.run(
    'ANX-450 Research Quadcopter (X-Frame)',
    'Illustrative 450mm carbon-fiber X-frame autonomous UAV baseline for dynamics, PID, and AI telemetry research.',
    'X',
    450,
    18,
    360,
    92,
    250,
    1,
    4,
    7,
    10,
    JSON.stringify([13, 14, 15, 16]),
    JSON.stringify(defaultPlacement)
  );

  insertDesign.run(
    'ANX-650 Long-Endurance Survey Quad (Plus-Frame)',
    'Illustrative 650mm Plus-frame 6S heavy-efficiency configuration with 13-inch rotors and higher payload margin.',
    'PLUS',
    650,
    22,
    540,
    105,
    450,
    2,
    5,
    8,
    12,
    JSON.stringify([13, 14, 15, 16]),
    JSON.stringify({
      ...defaultPlacement,
      gps_offset_m: [0, 0.115, -0.03],
      camera_offset_m: [0, -0.045, 0.14],
    })
  );

  // Seed PID configurations
  const insertPid = db.prepare(`
    INSERT INTO pid_configurations (name, description, gains_json) VALUES (?, ?, ?)
  `);

  insertPid.run(
    'Nominal Critically Damped (Baseline)',
    'Balanced cascaded PID tuning targeting <8% overshoot and fast settling on 450mm class inertia.',
    JSON.stringify({
      roll: { kp: 5.2, ki: 0.45, kd: 1.55 },
      pitch: { kp: 5.2, ki: 0.45, kd: 1.55 },
      yaw: { kp: 3.4, ki: 0.25, kd: 0.85 },
      altitude: { kp: 4.8, ki: 1.1, kd: 2.9 },
      position: { kp: 1.25, ki: 0.08, kd: 1.15 },
    })
  );

  insertPid.run(
    'Aggressive High-Gain (Underdamped)',
    'Higher proportional gain demonstrating faster rise time with measurable overshoot and oscillation.',
    JSON.stringify({
      roll: { kp: 9.8, ki: 1.4, kd: 0.85 },
      pitch: { kp: 9.8, ki: 1.4, kd: 0.85 },
      yaw: { kp: 6.2, ki: 0.8, kd: 0.4 },
      altitude: { kp: 8.6, ki: 2.2, kd: 1.5 },
      position: { kp: 2.1, ki: 0.25, kd: 0.7 },
    })
  );

  insertPid.run(
    'Conservative Overdamped (Payload Smooth)',
    'Heavy derivative damping for optical payload stability with slower response.',
    JSON.stringify({
      roll: { kp: 3.1, ki: 0.2, kd: 2.3 },
      pitch: { kp: 3.1, ki: 0.2, kd: 2.3 },
      yaw: { kp: 2.2, ki: 0.15, kd: 1.2 },
      altitude: { kp: 2.9, ki: 0.55, kd: 3.8 },
      position: { kp: 0.8, ki: 0.04, kd: 1.5 },
    })
  );

  // Seed default Autonomous Mission
  const insertMission = db.prepare(`
    INSERT INTO missions (
      name, description, design_id, max_altitude_m, geofence_radius_m,
      obstacles_json, total_distance_m, estimated_duration_s, validation_status, validation_messages_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const obstacles = [
    { id: 'obs-1', label: 'Radio Mast A', x: 18, z: 16, radius_m: 5, height_m: 32 },
    { id: 'obs-2', label: 'Test Hangar Roof', x: -22, z: 24, radius_m: 8, height_m: 14 },
  ];

  const missionRes = insertMission.run(
    'Perimeter Aerodynamic Survey Alpha',
    'Simulated autonomous 5-waypoint square reconnaissance corridor with altitude step and safe return-to-launch.',
    1,
    45,
    100,
    JSON.stringify(obstacles),
    158.6,
    48.5,
    'VALID',
    JSON.stringify(['All waypoints satisfy simulated geofence radius (100 m), ceiling (45 m), and obstacle clearances.'])
  );

  const missionId = Number(missionRes.lastInsertRowid);
  const insertWp = db.prepare(`
    INSERT INTO waypoints (mission_id, seq, x, z, altitude_m, speed_m_s, hold_time_s)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const defaultWps = [
    [0, 0, 12, 3.5, 2.0],
    [32, 0, 16, 4.5, 2.0],
    [32, 34, 22, 4.5, 2.5],
    [-14, 34, 18, 4.0, 2.0],
    [0, 0, 10, 3.5, 2.0],
  ];
  defaultWps.forEach((wp, idx) => {
    insertWp.run(missionId, idx + 1, wp[0], wp[1], wp[2], wp[3], wp[4]);
  });

  // Seed default app settings
  const insertSetting = db.prepare(`INSERT OR IGNORE INTO app_settings (key, value_json) VALUES (?, ?)`);
  insertSetting.run(
    'platform_settings',
    JSON.stringify({
      gravity_m_s2: 9.80665,
      air_density_kg_m3: 1.225,
      simulation_dt_s: 0.02,
      telemetry_rate_hz: 20,
      default_geofence_radius_m: 120,
      default_max_altitude_m: 50,
      hardware_interface_enabled: false,
      hardware_lock_reason: 'Simulation & Research Mode Only — physical UAV hardware links are disabled by design.',
      active_design_id: 1,
      active_pid_id: 1,
    })
  );
}

export function mapComponentRow(row: Record<string, unknown>): DroneComponentRecord {
  return {
    id: Number(row.id),
    name: String(row.name),
    category: row.category as DroneComponentRecord['category'],
    manufacturer: String(row.manufacturer),
    mass_g: Number(row.mass_g),
    specs: JSON.parse(String(row.specs_json)),
    is_illustrative: Boolean(row.is_illustrative),
    notes: String(row.notes ?? ''),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export function mapDesignRow(row: Record<string, unknown>): DroneDesignRecord {
  return {
    id: Number(row.id),
    name: String(row.name),
    description: String(row.description ?? ''),
    frame_type: (row.frame_type === 'PLUS' ? 'PLUS' : 'X'),
    wheelbase_mm: Number(row.wheelbase_mm),
    arm_diameter_mm: Number(row.arm_diameter_mm),
    frame_mass_g: Number(row.frame_mass_g),
    avionics_mass_g: Number(row.avionics_mass_g),
    payload_mass_g: Number(row.payload_mass_g),
    motor_id: Number(row.motor_id),
    propeller_id: Number(row.propeller_id),
    battery_id: Number(row.battery_id),
    esc_id: Number(row.esc_id),
    sensor_ids: JSON.parse(String(row.sensor_ids_json ?? '[]')),
    sensor_placement: JSON.parse(String(row.sensor_placement_json)),
    is_illustrative: Boolean(row.is_illustrative),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export function mapPidRow(row: Record<string, unknown>): PIDConfigurationRecord {
  const gains = JSON.parse(String(row.gains_json));
  return {
    id: Number(row.id),
    name: String(row.name),
    description: String(row.description ?? ''),
    roll: gains.roll,
    pitch: gains.pitch,
    yaw: gains.yaw,
    altitude: gains.altitude,
    position: gains.position,
    created_at: String(row.created_at),
  };
}

export function getMissionWithWaypoints(missionId: number): MissionRecord | null {
  const row = db.prepare('SELECT * FROM missions WHERE id = ?').get(missionId) as Record<string, unknown> | undefined;
  if (!row) return null;
  const wps = db
    .prepare('SELECT id, seq, x, z, altitude_m, speed_m_s, hold_time_s FROM waypoints WHERE mission_id = ? ORDER BY seq ASC')
    .all(missionId) as Array<Record<string, unknown>>;
  return {
    id: Number(row.id),
    name: String(row.name),
    description: String(row.description ?? ''),
    design_id: Number(row.design_id),
    max_altitude_m: Number(row.max_altitude_m),
    geofence_radius_m: Number(row.geofence_radius_m),
    obstacles: JSON.parse(String(row.obstacles_json ?? '[]')),
    waypoints: wps.map((w) => ({
      id: Number(w.id),
      seq: Number(w.seq),
      x: Number(w.x),
      z: Number(w.z),
      altitude_m: Number(w.altitude_m),
      speed_m_s: Number(w.speed_m_s),
      hold_time_s: Number(w.hold_time_s),
    })),
    total_distance_m: Number(row.total_distance_m),
    estimated_duration_s: Number(row.estimated_duration_s),
    validation_status: String(row.validation_status) as MissionRecord['validation_status'],
    validation_messages: JSON.parse(String(row.validation_messages_json ?? '[]')),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}
