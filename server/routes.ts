import express, { type Request, type Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import {
  db,
  getMissionWithWaypoints,
  mapComponentRow,
  mapDesignRow,
  mapPidRow,
} from './db.ts';
import type {
  DroneComponentRecord,
  DroneDesignRecord,
  ObstacleItem,
  WaypointItem,
} from '../src/types/aeronexus.ts';
import {
  calculateEngineeringPerformance,
  type DesignComponentsBundle,
} from './services/engineeringCalculator.ts';
import {
  getMotorMixingMatrix,
  runOpenLoopDynamicsExperiment,
  type RigidBodyParams,
} from './services/flightDynamics.ts';
import {
  autoTunePIDGains,
  normalizeFullGains,
  runControlResearchExperiment,
  runPIDStepResponseBenchmark,
  type FullPIDGains,
} from './services/pidController.ts';
import { runEngineeringValidationSuite } from './services/engineeringValidation.ts';
import { DEFAULT_SENSOR_CONFIG, type SensorNoiseConfig } from './services/sensorSimulation.ts';
import { runAITelemetryAnalysis } from './services/anomalyDetector.ts';
import { generateObstacleFreeWaypoints, validateAndAnalyzeMission } from './services/missionPlanner.ts';
import { simulationEngine } from './services/simulationEngine.ts';
import { generateEngineeringReportPdf, getReportsDir } from './services/reportGenerator.ts';

export const apiRouter = express.Router();

function loadBundle(designId: number): DesignComponentsBundle | null {
  const designRow = db.prepare('SELECT * FROM drone_designs WHERE id = ?').get(designId) as
    | Record<string, unknown>
    | undefined;
  if (!designRow) return null;
  const design = mapDesignRow(designRow);

  const getComp = (id: number): DroneComponentRecord | null => {
    const r = db.prepare('SELECT * FROM drone_components WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? mapComponentRow(r) : null;
  };
  const motor = getComp(design.motor_id);
  const propeller = getComp(design.propeller_id);
  const battery = getComp(design.battery_id);
  const esc = getComp(design.esc_id);
  if (!motor || !propeller || !battery || !esc) return null;

  const sensors = design.sensor_ids
    .map((sid) => getComp(sid))
    .filter((s): s is DroneComponentRecord => s !== null);

  return { design, motor, propeller, battery, esc, sensors };
}

function buildRigidBodyFromDesign(designId: number): RigidBodyParams | null {
  const bundle = loadBundle(designId);
  if (!bundle) return null;
  const calc = calculateEngineeringPerformance(bundle);
  return {
    mass_kg: calc.mass_breakdown_g.total_takeoff_mass_kg,
    arm_length_m: bundle.design.wheelbase_mm / 2000,
    frame_type: bundle.design.frame_type,
    ixx: Math.max(0.004, calc.moments_of_inertia_kg_m2.ixx),
    iyy: Math.max(0.004, calc.moments_of_inertia_kg_m2.iyy),
    izz: Math.max(0.008, calc.moments_of_inertia_kg_m2.izz),
    max_thrust_per_motor_n: calc.max_thrust_total_n / 4,
    drag_linear_n_s_m: 0.28,
    drag_quad_n_s2_m2: 0.14,
    angular_damping_n_m_s: 0.02,
    torque_to_thrust_ratio_m: 0.018,
    max_rpm: Number(bundle.propeller.specs.max_rpm ?? 11200),
  };
}

// 1. HEALTH & DASHBOARD
apiRouter.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'AeroNexus AI Engineering Server',
    simulation_mode: true,
    hardware_interface_enabled: false,
  });
});

apiRouter.get('/dashboard/summary', (req: Request, res: Response) => {
  const designId = Number(req.query.design_id || 1);
  const bundle = loadBundle(designId) || loadBundle(1);
  if (!bundle) {
    res.status(404).json({ error: 'No drone design found in database.' });
    return;
  }
  const calculation = calculateEngineeringPerformance(bundle);
  const count = (tbl: string) =>
    Number((db.prepare(`SELECT COUNT(*) as cnt FROM ${tbl}`).get() as { cnt: number }).cnt);

  const recentReports = db
    .prepare('SELECT * FROM engineering_reports ORDER BY id DESC LIMIT 5')
    .all() as Array<Record<string, unknown>>;
  const missionRows = db.prepare('SELECT id FROM missions ORDER BY id DESC LIMIT 5').all() as Array<{ id: number }>;
  const recentMissions = missionRows
    .map((m) => getMissionWithWaypoints(m.id))
    .filter((m): m is NonNullable<typeof m> => m !== null);

  res.json({
    active_design: bundle.design,
    calculation,
    counts: {
      designs: count('drone_designs'),
      components: count('drone_components'),
      missions: count('missions'),
      sessions: count('simulation_sessions'),
      reports: count('engineering_reports'),
      ai_analyses: count('ai_analyses'),
    },
    latest_simulation: simulationEngine.getSnapshot(),
    recent_reports: recentReports,
    recent_missions: recentMissions,
  });
});

// 2. COMPONENT LIBRARY CRUD
apiRouter.get('/components', (req: Request, res: Response) => {
  const category = typeof req.query.category === 'string' ? req.query.category : null;
  const rows = category
    ? (db.prepare('SELECT * FROM drone_components WHERE category = ? ORDER BY id ASC').all(category) as Array<
        Record<string, unknown>
      >)
    : (db.prepare('SELECT * FROM drone_components ORDER BY category ASC, id ASC').all() as Array<
        Record<string, unknown>
      >);
  res.json(rows.map(mapComponentRow));
});

apiRouter.post('/components', (req: Request, res: Response) => {
  const { name, category, manufacturer, mass_g, specs, is_illustrative = true, notes = '' } = req.body ?? {};
  const validCategories = ['motor', 'propeller', 'battery', 'esc', 'sensor'];
  if (!name || !validCategories.includes(category) || typeof mass_g !== 'number' || mass_g < 0) {
    res.status(400).json({ error: 'Invalid component payload. Provide valid name, category, and non-negative mass_g.' });
    return;
  }
  const result = db
    .prepare(
      `INSERT INTO drone_components (name, category, manufacturer, mass_g, specs_json, is_illustrative, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      String(name).slice(0, 120),
      category,
      String(manufacturer || 'Custom Research Lab').slice(0, 80),
      mass_g,
      JSON.stringify(specs && typeof specs === 'object' ? specs : {}),
      is_illustrative ? 1 : 0,
      String(notes || '').slice(0, 500)
    );
  const created = db.prepare('SELECT * FROM drone_components WHERE id = ?').get(Number(result.lastInsertRowid)) as Record<
    string,
    unknown
  >;
  res.status(201).json(mapComponentRow(created));
});

apiRouter.put('/components/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM drone_components WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Component not found.' });
    return;
  }
  const curr = mapComponentRow(existing);
  const { name, manufacturer, mass_g, specs, notes, is_illustrative } = req.body ?? {};
  db.prepare(
    `UPDATE drone_components
     SET name = ?, manufacturer = ?, mass_g = ?, specs_json = ?, notes = ?, is_illustrative = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    name !== undefined ? String(name).slice(0, 120) : curr.name,
    manufacturer !== undefined ? String(manufacturer).slice(0, 80) : curr.manufacturer,
    typeof mass_g === 'number' && mass_g >= 0 ? mass_g : curr.mass_g,
    specs && typeof specs === 'object' ? JSON.stringify(specs) : JSON.stringify(curr.specs),
    notes !== undefined ? String(notes).slice(0, 500) : curr.notes,
    is_illustrative !== undefined ? (is_illustrative ? 1 : 0) : curr.is_illustrative ? 1 : 0,
    id
  );
  const updated = db.prepare('SELECT * FROM drone_components WHERE id = ?').get(id) as Record<string, unknown>;
  res.json(mapComponentRow(updated));
});

apiRouter.delete('/components/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const inUse = db
    .prepare(
      'SELECT id, name FROM drone_designs WHERE motor_id = ? OR propeller_id = ? OR battery_id = ? OR esc_id = ?'
    )
    .get(id, id, id, id) as { id: number; name: string } | undefined;
  if (inUse) {
    res.status(409).json({
      error: `Component is currently assigned to design "${inUse.name}". Reassign the design before deleting.`,
    });
    return;
  }
  const info = db.prepare('DELETE FROM drone_components WHERE id = ?').run(id);
  if (info.changes === 0) {
    res.status(404).json({ error: 'Component not found.' });
    return;
  }
  res.json({ deleted: true, id });
});

// 3. DRONE DESIGNS CRUD
apiRouter.get('/drones', (_req: Request, res: Response) => {
  const rows = db.prepare('SELECT * FROM drone_designs ORDER BY id ASC').all() as Array<Record<string, unknown>>;
  res.json(rows.map(mapDesignRow));
});

apiRouter.get('/drones/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const bundle = loadBundle(id);
  if (!bundle) {
    res.status(404).json({ error: 'Drone design not found.' });
    return;
  }
  res.json({
    design: bundle.design,
    components: {
      motor: bundle.motor,
      propeller: bundle.propeller,
      battery: bundle.battery,
      esc: bundle.esc,
      sensors: bundle.sensors,
    },
    calculation: calculateEngineeringPerformance(bundle),
  });
});

apiRouter.post('/drones', (req: Request, res: Response) => {
  const b = req.body ?? {};
  if (!b.name || !b.motor_id || !b.propeller_id || !b.battery_id || !b.esc_id) {
    res.status(400).json({ error: 'Missing required design fields (name, motor_id, propeller_id, battery_id, esc_id).' });
    return;
  }
  const frameType = b.frame_type === 'PLUS' ? 'PLUS' : 'X';
  const wheelbase = Math.max(180, Math.min(1400, Number(b.wheelbase_mm ?? 450)));
  const placement = b.sensor_placement ?? {
    gps_offset_m: [0, 0.095, -0.02],
    imu_offset_m: [0, 0.015, 0],
    camera_offset_m: [0, -0.035, 0.11],
    payload_offset_m: [0, -0.075, 0],
    barometer_integrated: true,
    magnetometer_integrated: true,
    camera_enabled: true,
  };
  const info = db
    .prepare(
      `INSERT INTO drone_designs (
        name, description, frame_type, wheelbase_mm, arm_diameter_mm, frame_mass_g,
        avionics_mass_g, payload_mass_g, motor_id, propeller_id, battery_id, esc_id,
        sensor_ids_json, sensor_placement_json, is_illustrative
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      String(b.name).slice(0, 120),
      String(b.description ?? '').slice(0, 400),
      frameType,
      wheelbase,
      Math.max(8, Math.min(45, Number(b.arm_diameter_mm ?? 18))),
      Math.max(50, Math.min(4000, Number(b.frame_mass_g ?? 360))),
      Math.max(20, Math.min(800, Number(b.avionics_mass_g ?? 92))),
      Math.max(0, Math.min(5000, Number(b.payload_mass_g ?? 0))),
      Number(b.motor_id),
      Number(b.propeller_id),
      Number(b.battery_id),
      Number(b.esc_id),
      JSON.stringify(Array.isArray(b.sensor_ids) ? b.sensor_ids.map(Number) : [13, 14, 15, 16]),
      JSON.stringify(placement),
      b.is_illustrative === false ? 0 : 1
    );

  const created = mapDesignRow(
    db.prepare('SELECT * FROM drone_designs WHERE id = ?').get(Number(info.lastInsertRowid)) as Record<string, unknown>
  );
  // Save configuration snapshot
  db.prepare('INSERT INTO drone_configurations (design_id, label, snapshot_json) VALUES (?, ?, ?)').run(
    created.id,
    'Initial Revision',
    JSON.stringify(created)
  );
  res.status(201).json(created);
});

apiRouter.put('/drones/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM drone_designs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Drone design not found.' });
    return;
  }
  const curr = mapDesignRow(existing);
  const b = req.body ?? {};
  const next: DroneDesignRecord = {
    ...curr,
    name: b.name !== undefined ? String(b.name).slice(0, 120) : curr.name,
    description: b.description !== undefined ? String(b.description).slice(0, 400) : curr.description,
    frame_type: b.frame_type === 'PLUS' ? 'PLUS' : b.frame_type === 'X' ? 'X' : curr.frame_type,
    wheelbase_mm:
      b.wheelbase_mm !== undefined ? Math.max(180, Math.min(1400, Number(b.wheelbase_mm))) : curr.wheelbase_mm,
    arm_diameter_mm:
      b.arm_diameter_mm !== undefined ? Math.max(8, Math.min(45, Number(b.arm_diameter_mm))) : curr.arm_diameter_mm,
    frame_mass_g:
      b.frame_mass_g !== undefined ? Math.max(50, Math.min(4000, Number(b.frame_mass_g))) : curr.frame_mass_g,
    avionics_mass_g:
      b.avionics_mass_g !== undefined ? Math.max(20, Math.min(800, Number(b.avionics_mass_g))) : curr.avionics_mass_g,
    payload_mass_g:
      b.payload_mass_g !== undefined ? Math.max(0, Math.min(5000, Number(b.payload_mass_g))) : curr.payload_mass_g,
    motor_id: b.motor_id !== undefined ? Number(b.motor_id) : curr.motor_id,
    propeller_id: b.propeller_id !== undefined ? Number(b.propeller_id) : curr.propeller_id,
    battery_id: b.battery_id !== undefined ? Number(b.battery_id) : curr.battery_id,
    esc_id: b.esc_id !== undefined ? Number(b.esc_id) : curr.esc_id,
    sensor_ids: Array.isArray(b.sensor_ids) ? b.sensor_ids.map(Number) : curr.sensor_ids,
    sensor_placement: b.sensor_placement ? { ...curr.sensor_placement, ...b.sensor_placement } : curr.sensor_placement,
  };

  db.prepare(
    `UPDATE drone_designs SET
      name = ?, description = ?, frame_type = ?, wheelbase_mm = ?, arm_diameter_mm = ?,
      frame_mass_g = ?, avionics_mass_g = ?, payload_mass_g = ?,
      motor_id = ?, propeller_id = ?, battery_id = ?, esc_id = ?,
      sensor_ids_json = ?, sensor_placement_json = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    next.name,
    next.description,
    next.frame_type,
    next.wheelbase_mm,
    next.arm_diameter_mm,
    next.frame_mass_g,
    next.avionics_mass_g,
    next.payload_mass_g,
    next.motor_id,
    next.propeller_id,
    next.battery_id,
    next.esc_id,
    JSON.stringify(next.sensor_ids),
    JSON.stringify(next.sensor_placement),
    id
  );

  // Keep simulation engine synced if active design changed
  if (simulationEngine.getSnapshot().design_id === id) {
    simulationEngine.loadDesignFromDb(id);
  }

  const bundle = loadBundle(id)!;
  res.json({
    design: bundle.design,
    calculation: calculateEngineeringPerformance(bundle),
  });
});

apiRouter.delete('/drones/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const total = (db.prepare('SELECT COUNT(*) as cnt FROM drone_designs').get() as { cnt: number }).cnt;
  if (total <= 1) {
    res.status(400).json({ error: 'Cannot delete the last remaining drone design.' });
    return;
  }
  db.prepare('DELETE FROM drone_designs WHERE id = ?').run(id);
  res.json({ deleted: true, id });
});

// 4. ENGINEERING CALCULATIONS
apiRouter.post('/calculations/evaluate', (req: Request, res: Response) => {
  const b = req.body ?? {};
  const designId = Number(b.design_id ?? 1);
  const bundle = loadBundle(designId);
  if (!bundle) {
    res.status(404).json({ error: 'Design not found.' });
    return;
  }
  // Optional transient overrides for what-if engineering analysis
  const design: DroneDesignRecord = {
    ...bundle.design,
    frame_type: b.frame_type === 'PLUS' ? 'PLUS' : b.frame_type === 'X' ? 'X' : bundle.design.frame_type,
    wheelbase_mm: b.wheelbase_mm !== undefined ? Number(b.wheelbase_mm) : bundle.design.wheelbase_mm,
    frame_mass_g: b.frame_mass_g !== undefined ? Number(b.frame_mass_g) : bundle.design.frame_mass_g,
    payload_mass_g: b.payload_mass_g !== undefined ? Number(b.payload_mass_g) : bundle.design.payload_mass_g,
  };
  const getComp = (cid: number, fallback: DroneComponentRecord) => {
    const r = db.prepare('SELECT * FROM drone_components WHERE id = ?').get(cid) as Record<string, unknown> | undefined;
    return r ? mapComponentRow(r) : fallback;
  };
  const effectiveBundle: DesignComponentsBundle = {
    design,
    motor: b.motor_id ? getComp(Number(b.motor_id), bundle.motor) : bundle.motor,
    propeller: b.propeller_id ? getComp(Number(b.propeller_id), bundle.propeller) : bundle.propeller,
    battery: b.battery_id ? getComp(Number(b.battery_id), bundle.battery) : bundle.battery,
    esc: b.esc_id ? getComp(Number(b.esc_id), bundle.esc) : bundle.esc,
    sensors: bundle.sensors,
  };
  const calc = calculateEngineeringPerformance(effectiveBundle);
  res.json(calc);
});

// 5. FLIGHT DYNAMICS LAB (RK4 OPEN-LOOP EXPERIMENT)
apiRouter.post('/dynamics/simulate', (req: Request, res: Response) => {
  const b = req.body ?? {};
  const designId = Number(b.design_id ?? 1);
  const rb = buildRigidBodyFromDesign(designId);
  if (!rb) {
    res.status(404).json({ error: 'Design not found.' });
    return;
  }
  if (b.frame_type === 'X' || b.frame_type === 'PLUS') rb.frame_type = b.frame_type;
  const result = runOpenLoopDynamicsExperiment({
    rigidBody: rb,
    duration_s: Math.max(1, Math.min(12, Number(b.duration_s ?? 5))),
    dt_s: Math.max(0.005, Math.min(0.05, Number(b.dt_s ?? 0.02))),
    throttle_hover_ratio: Math.max(0.5, Math.min(1.6, Number(b.throttle_hover_ratio ?? 1.05))),
    roll_torque_nm: Math.max(-0.6, Math.min(0.6, Number(b.roll_torque_nm ?? 0.08))),
    pitch_torque_nm: Math.max(-0.6, Math.min(0.6, Number(b.pitch_torque_nm ?? 0.06))),
    yaw_torque_nm: Math.max(-0.3, Math.min(0.3, Number(b.yaw_torque_nm ?? 0.03))),
    wind_x: Math.max(-12, Math.min(12, Number(b.wind_x ?? 1.5))),
    wind_z: Math.max(-12, Math.min(12, Number(b.wind_z ?? 0.5))),
  });
  res.json(result);
});

// 6. DIGITAL TWIN SIMULATION CONTROLS
apiRouter.get('/simulation/state', (_req: Request, res: Response) => {
  res.json(simulationEngine.getSnapshot());
});

apiRouter.post('/simulation/command', (req: Request, res: Response) => {
  const { command, payload } = req.body ?? {};
  if (!command || typeof command !== 'string') {
    res.status(400).json({ error: 'Missing simulation command.' });
    return;
  }
  const snap = simulationEngine.handleCommand(command, payload ?? {});
  res.json(snap);
});

// 7. PID CONTROL LAB
apiRouter.get('/pid/configs', (_req: Request, res: Response) => {
  const rows = db.prepare('SELECT * FROM pid_configurations ORDER BY id ASC').all() as Array<Record<string, unknown>>;
  res.json(rows.map(mapPidRow));
});

apiRouter.post('/pid/configs', (req: Request, res: Response) => {
  const {
    name,
    description = '',
    roll,
    pitch,
    yaw,
    altitude,
    position,
    vertical_velocity,
    angular_rate,
    derivative_filter_alpha,
  } = req.body ?? {};
  if (!name || !roll || !pitch || !yaw || !altitude || !position) {
    res.status(400).json({ error: 'Missing PID configuration name or axis gains.' });
    return;
  }
  const normalized = normalizeFullGains({
    roll,
    pitch,
    yaw,
    altitude,
    position,
    vertical_velocity,
    angular_rate,
    derivative_filter_alpha,
  });
  const info = db
    .prepare('INSERT INTO pid_configurations (name, description, gains_json) VALUES (?, ?, ?)')
    .run(
      String(name).slice(0, 100),
      String(description).slice(0, 300),
      JSON.stringify(normalized)
    );
  const row = db.prepare('SELECT * FROM pid_configurations WHERE id = ?').get(Number(info.lastInsertRowid)) as Record<
    string,
    unknown
  >;
  res.status(201).json(mapPidRow(row));
});

apiRouter.post('/pid/benchmark', (req: Request, res: Response) => {
  const b = req.body ?? {};
  const designId = Number(b.design_id ?? 1);
  const rb = buildRigidBodyFromDesign(designId);
  if (!rb) {
    res.status(404).json({ error: 'Design not found.' });
    return;
  }
  const gains: FullPIDGains = b.gains ?? {
    roll: { kp: 5.2, ki: 0.45, kd: 1.55 },
    pitch: { kp: 5.2, ki: 0.45, kd: 1.55 },
    yaw: { kp: 3.4, ki: 0.25, kd: 0.85 },
    altitude: { kp: 4.8, ki: 1.1, kd: 2.9 },
    position: { kp: 1.25, ki: 0.08, kd: 1.15 },
  };
  const result = runPIDStepResponseBenchmark({
    configName: String(b.config_name || 'Custom PID Gains'),
    gains,
    rigidBody: rb,
    duration_s: Math.max(3, Math.min(15, Number(b.duration_s ?? 8))),
    step_altitude_m: Number(b.step_altitude_m ?? 5.0),
    step_roll_deg: Number(b.step_roll_deg ?? 12.0),
    step_pitch_deg: Number(b.step_pitch_deg ?? 10.0),
    step_yaw_deg: Number(b.step_yaw_deg ?? 30.0),
  });
  res.json(result);
});

// 8. AI FLIGHT INTELLIGENCE (ISOLATION FOREST + REGRESSION)
apiRouter.get('/ai/analyses', (_req: Request, res: Response) => {
  const rows = db
    .prepare('SELECT id, dataset_seed, sample_count, contamination, n_estimators, detected_anomalies, result_json, created_at FROM ai_analyses ORDER BY id DESC LIMIT 10')
    .all() as Array<Record<string, unknown>>;
  res.json(
    rows.map((r) => ({
      ...JSON.parse(String(r.result_json)),
      id: Number(r.id),
      created_at: String(r.created_at),
    }))
  );
});

apiRouter.post('/ai/analyze', (req: Request, res: Response) => {
  const b = req.body ?? {};
  const designId = Number(b.design_id ?? 1);
  const bundle = loadBundle(designId);
  const calc = bundle ? calculateEngineeringPerformance(bundle) : null;

  const result = runAITelemetryAnalysis({
    seed: Number(b.seed ?? 42),
    sampleCount: Number(b.sample_count ?? 240),
    contamination: Number(b.contamination ?? 0.08),
    nEstimators: Number(b.n_estimators ?? 100),
    nominalVoltageV: calc?.nominal_voltage_v ?? 14.8,
    nominalCurrentA: calc?.estimated_hover_current_a ?? 15.2,
  });

  const info = db
    .prepare(
      `INSERT INTO ai_analyses (dataset_seed, sample_count, contamination, n_estimators, detected_anomalies, result_json)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      result.dataset_seed,
      result.sample_count,
      result.contamination,
      result.n_estimators,
      result.detected_anomalies,
      JSON.stringify(result)
    );

  const id = Number(info.lastInsertRowid);
  const row = db.prepare('SELECT created_at FROM ai_analyses WHERE id = ?').get(id) as { created_at: string };
  res.status(201).json({ ...result, id, created_at: row.created_at });
});

// 9. AUTONOMOUS MISSION PLANNER
apiRouter.get('/missions', (_req: Request, res: Response) => {
  const ids = db.prepare('SELECT id FROM missions ORDER BY id DESC').all() as Array<{ id: number }>;
  res.json(ids.map((r) => getMissionWithWaypoints(r.id)).filter(Boolean));
});

apiRouter.post('/missions', (req: Request, res: Response) => {
  const b = req.body ?? {};
  const designId = Number(b.design_id ?? 1);
  const maxAlt = Math.max(5, Math.min(200, Number(b.max_altitude_m ?? 50)));
  const geoRad = Math.max(15, Math.min(500, Number(b.geofence_radius_m ?? 120)));
  const waypoints: WaypointItem[] = Array.isArray(b.waypoints) ? b.waypoints : [];
  const obstacles: ObstacleItem[] = Array.isArray(b.obstacles) ? b.obstacles : [];
  const bundle = loadBundle(designId);
  const calc = bundle ? calculateEngineeringPerformance(bundle) : null;
  const val = validateAndAnalyzeMission(waypoints, obstacles, maxAlt, geoRad, calc?.estimated_flight_time_cruise_min);

  const info = db
    .prepare(
      `INSERT INTO missions (
        name, description, design_id, max_altitude_m, geofence_radius_m,
        obstacles_json, total_distance_m, estimated_duration_s, validation_status, validation_messages_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      String(b.name || 'Untitled Research Mission').slice(0, 120),
      String(b.description || '').slice(0, 400),
      designId,
      maxAlt,
      geoRad,
      JSON.stringify(obstacles),
      val.total_distance_m,
      val.estimated_duration_s,
      val.validation_status,
      JSON.stringify(val.validation_messages)
    );
  const missionId = Number(info.lastInsertRowid);
  const insertWp = db.prepare(
    'INSERT INTO waypoints (mission_id, seq, x, z, altitude_m, speed_m_s, hold_time_s) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  waypoints.forEach((wp, idx) => {
    insertWp.run(missionId, idx + 1, Number(wp.x), Number(wp.z), Number(wp.altitude_m), Number(wp.speed_m_s ?? 4), Number(wp.hold_time_s ?? 1.5));
  });
  res.status(201).json(getMissionWithWaypoints(missionId));
});

apiRouter.put('/missions/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const existing = getMissionWithWaypoints(id);
  if (!existing) {
    res.status(404).json({ error: 'Mission not found.' });
    return;
  }
  const b = req.body ?? {};
  const designId = Number(b.design_id ?? existing.design_id);
  const maxAlt = Math.max(5, Math.min(200, Number(b.max_altitude_m ?? existing.max_altitude_m)));
  const geoRad = Math.max(15, Math.min(500, Number(b.geofence_radius_m ?? existing.geofence_radius_m)));
  const waypoints: WaypointItem[] = Array.isArray(b.waypoints) ? b.waypoints : existing.waypoints;
  const obstacles: ObstacleItem[] = Array.isArray(b.obstacles) ? b.obstacles : existing.obstacles;
  const bundle = loadBundle(designId);
  const calc = bundle ? calculateEngineeringPerformance(bundle) : null;
  const val = validateAndAnalyzeMission(waypoints, obstacles, maxAlt, geoRad, calc?.estimated_flight_time_cruise_min);

  db.prepare(
    `UPDATE missions SET
      name = ?, description = ?, design_id = ?, max_altitude_m = ?, geofence_radius_m = ?,
      obstacles_json = ?, total_distance_m = ?, estimated_duration_s = ?,
      validation_status = ?, validation_messages_json = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    String(b.name ?? existing.name).slice(0, 120),
    String(b.description ?? existing.description).slice(0, 400),
    designId,
    maxAlt,
    geoRad,
    JSON.stringify(obstacles),
    val.total_distance_m,
    val.estimated_duration_s,
    val.validation_status,
    JSON.stringify(val.validation_messages),
    id
  );
  db.prepare('DELETE FROM waypoints WHERE mission_id = ?').run(id);
  const insertWp = db.prepare(
    'INSERT INTO waypoints (mission_id, seq, x, z, altitude_m, speed_m_s, hold_time_s) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  waypoints.forEach((wp, idx) => {
    insertWp.run(id, idx + 1, Number(wp.x), Number(wp.z), Number(wp.altitude_m), Number(wp.speed_m_s ?? 4), Number(wp.hold_time_s ?? 1.5));
  });
  res.json(getMissionWithWaypoints(id));
});

apiRouter.post('/missions/auto-route', (req: Request, res: Response) => {
  const { waypoints = [], obstacles = [] } = req.body ?? {};
  const routed = generateObstacleFreeWaypoints(waypoints, obstacles);
  res.json({ waypoints: routed });
});

apiRouter.delete('/missions/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM missions WHERE id = ?').run(id);
  res.json({ deleted: true, id });
});

// 10. TELEMETRY HISTORY & ANALYTICS
apiRouter.get('/telemetry/history', (req: Request, res: Response) => {
  const limit = Math.min(300, Math.max(10, Number(req.query.limit ?? 120)));
  const rows = db
    .prepare('SELECT * FROM telemetry_records ORDER BY id DESC LIMIT ?')
    .all(limit) as Array<Record<string, unknown>>;
  res.json(
    rows.reverse().map((r) => ({
      ...r,
      motor_rpm: JSON.parse(String(r.motor_rpm_json ?? '[0,0,0,0]')),
      is_simulated: Boolean(r.is_simulated),
    }))
  );
});

apiRouter.get('/analytics/sweeps', (req: Request, res: Response) => {
  const designId = Number(req.query.design_id ?? 1);
  const bundle = loadBundle(designId) || loadBundle(1);
  if (!bundle) {
    res.status(404).json({ error: 'Design not found.' });
    return;
  }

  // 1. Payload vs Endurance & Hover Power Sweep (0g to 1200g)
  const payloadSweep = [];
  for (let p = 0; p <= 1200; p += 100) {
    const c = calculateEngineeringPerformance({
      ...bundle,
      design: { ...bundle.design, payload_mass_g: p },
    });
    payloadSweep.push({
      payload_g: p,
      total_mass_g: c.mass_breakdown_g.total_takeoff_mass_g,
      endurance_hover_min: c.estimated_flight_time_hover_min,
      endurance_cruise_min: c.estimated_flight_time_cruise_min,
      hover_power_w: c.estimated_hover_power_w,
      twr_peak: c.thrust_to_weight_ratio_peak,
      twr_continuous: c.thrust_to_weight_ratio_continuous,
    });
  }

  // 2. Battery Discharge & Voltage Sag Curve (100% -> 20% SoC)
  const baseCalc = calculateEngineeringPerformance(bundle);
  const fullV = Number(bundle.battery.specs.full_voltage_v ?? baseCalc.nominal_voltage_v * 1.13);
  const cutoffV = Number(bundle.battery.specs.cutoff_voltage_v ?? baseCalc.nominal_voltage_v * 0.89);
  const ir = Number(bundle.battery.specs.internal_resistance_mohm ?? 18) / 1000;
  const batteryDischarge = [];
  for (let i = 0; i <= 20; i++) {
    const frac = i / 20;
    const soc = Number((100 - frac * 80).toFixed(0));
    const timeMin = Number((frac * baseCalc.estimated_flight_time_cruise_min).toFixed(2));
    const ocv = cutoffV + ((soc - 10) / 90) * (fullV - cutoffV);
    const currentA = baseCalc.estimated_cruise_power_w / Math.max(9, ocv);
    const loadedV = Number((ocv - currentA * ir).toFixed(2));
    batteryDischarge.push({
      time_min: timeMin,
      soc_pct: soc,
      open_circuit_v: Number(ocv.toFixed(2)),
      loaded_voltage_v: loadedV,
      current_a: Number(currentA.toFixed(2)),
      power_w: Number((loadedV * currentA).toFixed(1)),
    });
  }

  // 3. Motor Thrust Comparison across all motors in DB
  const motors = (
    db.prepare("SELECT * FROM drone_components WHERE category = 'motor' ORDER BY id ASC").all() as Array<
      Record<string, unknown>
    >
  ).map(mapComponentRow);
  const motorComparison = motors.map((m) => {
    const c = calculateEngineeringPerformance({ ...bundle, motor: m });
    return {
      motor_name: m.name.split(' ').slice(0, 2).join(' '),
      full_name: m.name,
      max_thrust_n: c.max_thrust_total_n,
      continuous_thrust_n: c.continuous_thrust_total_n,
      twr_peak: c.thrust_to_weight_ratio_peak,
      endurance_hover_min: c.estimated_flight_time_hover_min,
      hover_power_w: c.estimated_hover_power_w,
    };
  });

  // 4. Wind Disturbance Drift Response (0 to 10 m/s wind speed)
  const rb = buildRigidBodyFromDesign(bundle.design.id)!;
  const windResponse = [];
  for (let w = 0; w <= 10; w += 2) {
    const exp = runOpenLoopDynamicsExperiment({
      rigidBody: rb,
      duration_s: 3.0,
      dt_s: 0.02,
      throttle_hover_ratio: 1.0,
      roll_torque_nm: 0,
      pitch_torque_nm: 0,
      yaw_torque_nm: 0,
      wind_x: w,
      wind_z: 0,
    });
    const last = exp.series[exp.series.length - 1];
    windResponse.push({
      wind_m_s: w,
      drift_x_m: last.x_m,
      terminal_vx_m_s: last.vx_m_s,
      power_penalty_pct: Number((w * w * 0.42).toFixed(1)),
    });
  }

  res.json({
    design_id: bundle.design.id,
    design_name: bundle.design.name,
    payload_sweep: payloadSweep,
    battery_discharge: batteryDischarge,
    motor_comparison: motorComparison,
    wind_response: windResponse,
  });
});

apiRouter.get('/analytics/export.csv', (req: Request, res: Response) => {
  const dataset = String(req.query.dataset ?? 'payload_sweep');
  const designId = Number(req.query.design_id ?? 1);
  const bundle = loadBundle(designId) || loadBundle(1);
  if (!bundle) {
    res.status(404).json({ error: 'Design not found.' });
    return;
  }

  let csv = '';
  if (dataset === 'telemetry') {
    const rows = db
      .prepare('SELECT sim_time_s, latitude, longitude, altitude_m, velocity_m_s, battery_voltage_v, battery_percentage, current_a, roll_deg, pitch_deg, yaw_deg, flight_mode FROM telemetry_records ORDER BY id DESC LIMIT 300')
      .all() as Array<Record<string, unknown>>;
    csv = 'sim_time_s,latitude,longitude,altitude_m,velocity_m_s,battery_voltage_v,battery_percentage,current_a,roll_deg,pitch_deg,yaw_deg,flight_mode\n';
    for (const r of rows.reverse()) {
      csv += `${r.sim_time_s},${r.latitude},${r.longitude},${r.altitude_m},${r.velocity_m_s},${r.battery_voltage_v},${r.battery_percentage},${r.current_a},${r.roll_deg},${r.pitch_deg},${r.yaw_deg},${r.flight_mode}\n`;
    }
  } else {
    csv = 'payload_g,total_mass_g,weight_n,hover_power_w,hover_current_a,twr_peak,twr_continuous,est_hover_endurance_min,est_cruise_endurance_min\n';
    for (let p = 0; p <= 1200; p += 100) {
      const c = calculateEngineeringPerformance({
        ...bundle,
        design: { ...bundle.design, payload_mass_g: p },
      });
      csv += `${p},${c.mass_breakdown_g.total_takeoff_mass_g},${c.weight_n},${c.estimated_hover_power_w},${c.estimated_hover_current_a},${c.thrust_to_weight_ratio_peak},${c.thrust_to_weight_ratio_continuous},${c.estimated_flight_time_hover_min},${c.estimated_flight_time_cruise_min}\n`;
    }
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="aeronexus_${dataset}_design_${designId}.csv"`);
  res.send(csv);
});

// 11. PROFESSIONAL ENGINEERING PDF REPORTS
apiRouter.get('/reports', (_req: Request, res: Response) => {
  const rows = db.prepare('SELECT * FROM engineering_reports ORDER BY id DESC').all();
  res.json(rows);
});

apiRouter.post('/reports/generate', async (req: Request, res: Response) => {
  try {
    const b = req.body ?? {};
    const designId = Number(b.design_id ?? 1);
    const bundle = loadBundle(designId);
    if (!bundle) {
      res.status(404).json({ error: 'Drone design not found.' });
      return;
    }
    const calc = calculateEngineeringPerformance(bundle);
    const pidId = Number(b.pid_config_id ?? 1);
    const pidRow = db.prepare('SELECT * FROM pid_configurations WHERE id = ?').get(pidId) as
      | Record<string, unknown>
      | undefined;
    const pidCfg = pidRow ? mapPidRow(pidRow) : null;
    const rb = buildRigidBodyFromDesign(designId)!;
    const pidBenchmark = runPIDStepResponseBenchmark({
      configName: pidCfg?.name ?? 'Baseline PID',
      gains: pidCfg
        ? {
            roll: pidCfg.roll,
            pitch: pidCfg.pitch,
            yaw: pidCfg.yaw,
            altitude: pidCfg.altitude,
            position: pidCfg.position,
          }
        : {
            roll: { kp: 5.2, ki: 0.45, kd: 1.55 },
            pitch: { kp: 5.2, ki: 0.45, kd: 1.55 },
            yaw: { kp: 3.4, ki: 0.25, kd: 0.85 },
            altitude: { kp: 4.8, ki: 1.1, kd: 2.9 },
            position: { kp: 1.25, ki: 0.08, kd: 1.15 },
          },
      rigidBody: rb,
    });

    const aiAnalysis = runAITelemetryAnalysis({
      seed: 42,
      sampleCount: 240,
      contamination: 0.08,
      nEstimators: 100,
      nominalVoltageV: calc.nominal_voltage_v,
      nominalCurrentA: calc.estimated_hover_current_a,
    });

    const missionId = b.mission_id ? Number(b.mission_id) : 1;
    const mission = getMissionWithWaypoints(missionId);

    const title = String(b.title || `AeroNexus Engineering Study — ${bundle.design.name}`).slice(0, 140);
    const { fileName } = await generateEngineeringReportPdf({
      title,
      design: bundle.design,
      components: {
        motor: bundle.motor,
        propeller: bundle.propeller,
        battery: bundle.battery,
        esc: bundle.esc,
        sensors: bundle.sensors,
      },
      calc,
      simSnapshot: simulationEngine.getSnapshot(),
      pidBenchmark,
      aiAnalysis,
      mission,
    });

    const summary = {
      takeoff_mass_g: calc.mass_breakdown_g.total_takeoff_mass_g,
      twr_peak: calc.thrust_to_weight_ratio_peak,
      est_hover_min: calc.estimated_flight_time_hover_min,
      ai_f1: aiAnalysis.evaluation_metrics.f1_score,
      mission_status: mission?.validation_status ?? 'NONE',
    };

    const info = db
      .prepare(
        `INSERT INTO engineering_reports (title, design_id, design_name, mission_id, ai_analysis_id, pid_config_id, file_name, summary_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        title,
        bundle.design.id,
        bundle.design.name,
        mission?.id ?? null,
        null,
        pidCfg?.id ?? null,
        fileName,
        JSON.stringify(summary)
      );

    const saved = db.prepare('SELECT * FROM engineering_reports WHERE id = ?').get(Number(info.lastInsertRowid));
    res.status(201).json(saved);
  } catch (err) {
    res.status(500).json({ error: `Failed to generate engineering report: ${(err as Error).message}` });
  }
});

apiRouter.get('/reports/:id/download', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT file_name FROM engineering_reports WHERE id = ?').get(id) as
    | { file_name: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Report not found.' });
    return;
  }
  // Path traversal confinement check
  const reportsDir = path.resolve(getReportsDir());
  const resolved = path.resolve(reportsDir, path.basename(row.file_name));
  if (!resolved.startsWith(reportsDir + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Report PDF file not available on disk.' });
    return;
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${path.basename(row.file_name)}"`);
  fs.createReadStream(resolved).pipe(res);
});

apiRouter.delete('/reports/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM engineering_reports WHERE id = ?').run(id);
  res.json({ deleted: true, id });
});

// 12. SETTINGS (Hardware interface always locked OFF)
apiRouter.get('/settings', (_req: Request, res: Response) => {
  const row = db.prepare("SELECT value_json FROM app_settings WHERE key = 'platform_settings'").get() as
    | { value_json: string }
    | undefined;
  const parsed = row ? JSON.parse(row.value_json) : {};
  res.json({ ...parsed, hardware_interface_enabled: false });
});

apiRouter.put('/settings', (req: Request, res: Response) => {
  const b = req.body ?? {};
  const row = db.prepare("SELECT value_json FROM app_settings WHERE key = 'platform_settings'").get() as
    | { value_json: string }
    | undefined;
  const current = row ? JSON.parse(row.value_json) : {};
  const next = {
    ...current,
    gravity_m_s2: Math.max(1, Math.min(25, Number(b.gravity_m_s2 ?? current.gravity_m_s2 ?? 9.80665))),
    air_density_kg_m3: Math.max(0.5, Math.min(2.0, Number(b.air_density_kg_m3 ?? current.air_density_kg_m3 ?? 1.225))),
    default_geofence_radius_m: Math.max(
      20,
      Math.min(500, Number(b.default_geofence_radius_m ?? current.default_geofence_radius_m ?? 120))
    ),
    default_max_altitude_m: Math.max(
      10,
      Math.min(200, Number(b.default_max_altitude_m ?? current.default_max_altitude_m ?? 50))
    ),
    // Enforced server-side safety policy: never enable physical hardware actuation
    hardware_interface_enabled: false,
    hardware_lock_reason: 'Simulation & Research Mode Only — physical UAV hardware links are disabled by design.',
  };
  db.prepare(
    `INSERT INTO app_settings (key, value_json, updated_at) VALUES ('platform_settings', ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
  ).run(JSON.stringify(next));
  res.json(next);
});

// 13. ENGINEERING & FLIGHT CONTROL SYSTEMS MODULE
function sanitizeSensorConfigPatch(b: Record<string, unknown>): Partial<SensorNoiseConfig> {
  const patch: Partial<SensorNoiseConfig> = {};
  const clamp = (val: unknown, min: number, max: number) =>
    Math.max(min, Math.min(max, Number(val)));

  if (b.estimator_type === 'ekf' || b.estimator_type === 'complementary') {
    patch.estimator_type = b.estimator_type;
  }
  if (Number.isFinite(Number(b.accel_noise_std))) patch.accel_noise_std = clamp(b.accel_noise_std, 0, 2.5);
  if (Number.isFinite(Number(b.accel_bias))) patch.accel_bias = clamp(b.accel_bias, -1.0, 1.0);
  if (Number.isFinite(Number(b.gyro_noise_std))) patch.gyro_noise_std = clamp(b.gyro_noise_std, 0, 0.25);
  if (Number.isFinite(Number(b.gyro_bias))) patch.gyro_bias = clamp(b.gyro_bias, -0.1, 0.1);
  if (Number.isFinite(Number(b.mag_noise_std))) patch.mag_noise_std = clamp(b.mag_noise_std, 0, 8.0);
  if (Number.isFinite(Number(b.baro_noise_std_m))) patch.baro_noise_std_m = clamp(b.baro_noise_std_m, 0, 3.0);
  if (Number.isFinite(Number(b.baro_bias_m))) patch.baro_bias_m = clamp(b.baro_bias_m, -2.0, 2.0);
  if (Number.isFinite(Number(b.baro_rate_hz))) patch.baro_rate_hz = clamp(b.baro_rate_hz, 5, 50);
  if (Number.isFinite(Number(b.imu_rate_hz))) patch.imu_rate_hz = clamp(b.imu_rate_hz, 25, 100);
  if (Number.isFinite(Number(b.gps_noise_std_m))) patch.gps_noise_std_m = clamp(b.gps_noise_std_m, 0, 8.0);
  if (Number.isFinite(Number(b.gps_rate_hz))) patch.gps_rate_hz = clamp(b.gps_rate_hz, 1, 20);
  if (Number.isFinite(Number(b.gps_delay_ms))) patch.gps_delay_ms = clamp(b.gps_delay_ms, 0, 400);
  if (Number.isFinite(Number(b.seed))) patch.seed = Math.max(1, Math.min(999999, Math.round(Number(b.seed))));
  return patch;
}

function parseMotorOrder(raw: unknown): [number, number, number, number] {
  if (
    Array.isArray(raw) &&
    raw.length === 4 &&
    raw.every((n) => Number.isInteger(Number(n)) && Number(n) >= 1 && Number(n) <= 4)
  ) {
    const nums = raw.map(Number) as [number, number, number, number];
    if (new Set(nums).size === 4) return nums;
  }
  return [1, 2, 3, 4];
}

apiRouter.get('/control/architecture', (req: Request, res: Response) => {
  const designId = Number(req.query.design_id ?? simulationEngine.getSnapshot().design_id ?? 1);
  const bundle = loadBundle(designId) || loadBundle(1);
  if (!bundle) {
    res.status(404).json({ error: 'Drone design not found.' });
    return;
  }
  const calculation = calculateEngineeringPerformance(bundle);
  const simSnap = simulationEngine.getSnapshot();
  const rbBase = buildRigidBodyFromDesign(bundle.design.id)!;
  const simRb = simulationEngine.getRigidBody();
  const rigidBody: RigidBodyParams = {
    ...rbBase,
    air_density_kg_m3: simRb.air_density_kg_m3 ?? 1.225,
    gravity_m_s2: simRb.gravity_m_s2 ?? 9.80665,
    motor_order: simRb.motor_order ?? [1, 2, 3, 4],
  };

  const gains = simulationEngine.getGains();
  const sensorConfig = simulationEngine.getSensorConfig();
  const mixingMatrix = getMotorMixingMatrix(rigidBody);
  const validation = runEngineeringValidationSuite({
    bundle,
    calculation,
    rigidBody,
    gains,
    dt_s: 0.02,
    wind_speed_m_s: Math.hypot(simSnap.wind_vector_m_s.x, simSnap.wind_vector_m_s.z),
    motor_saturation_pct: simSnap.motor_saturation_pct ?? 0,
    motor_order: rigidBody.motor_order,
    sensor_config: sensorConfig,
    estimation: simSnap.state_estimation ?? null,
  });

  res.json({
    design: bundle.design,
    components: {
      motor: bundle.motor,
      propeller: bundle.propeller,
      battery: bundle.battery,
      esc: bundle.esc,
      sensors: bundle.sensors,
    },
    calculation,
    rigid_body: rigidBody,
    mixing_matrix: mixingMatrix,
    pid_gains: gains,
    sensor_config: sensorConfig,
    simulation: simSnap,
    validation,
    safety_policy: {
      simulation_only: true,
      hardware_interface_enabled: false,
      certified_flight_controller: false,
      coordinate_frame: 'World ENU (+X East, +Y Up, +Z North) / Body (+x_b Right, +y_b Up Thrust, +z_b Forward)',
    },
  });
});

apiRouter.post('/control/auto-tune', (req: Request, res: Response) => {
  const b = req.body ?? {};
  const designId = Number(b.design_id ?? simulationEngine.getSnapshot().design_id ?? 1);
  const rb = buildRigidBodyFromDesign(designId) || simulationEngine.getRigidBody();
  const profile: 'conservative' | 'nominal' | 'aggressive' =
    b.profile === 'conservative' || b.profile === 'aggressive' ? b.profile : 'nominal';

  const tuned = autoTunePIDGains(rb, profile);
  if (b.apply_to_sim) {
    simulationEngine.handleCommand('set_pid_gains', { gains: tuned });
  }
  res.json({
    design_id: designId,
    profile,
    gains: tuned,
    applied_to_sim: Boolean(b.apply_to_sim),
  });
});

apiRouter.post('/control/validate', (req: Request, res: Response) => {
  const b = req.body ?? {};
  const designId = Number(b.design_id ?? 1);
  const bundle = loadBundle(designId) || loadBundle(1);
  if (!bundle) {
    res.status(404).json({ error: 'Design not found.' });
    return;
  }

  const effectiveDesign: DroneDesignRecord = {
    ...bundle.design,
    frame_type: b.frame_type === 'PLUS' ? 'PLUS' : b.frame_type === 'X' ? 'X' : bundle.design.frame_type,
    payload_mass_g: b.payload_mass_g !== undefined ? Number(b.payload_mass_g) : bundle.design.payload_mass_g,
    frame_mass_g: b.frame_mass_g !== undefined ? Number(b.frame_mass_g) : bundle.design.frame_mass_g,
  };
  const effectiveBundle: DesignComponentsBundle = { ...bundle, design: effectiveDesign };
  const calculation = calculateEngineeringPerformance(effectiveBundle);
  const rb: RigidBodyParams = {
    mass_kg:
      b.mass_override_kg !== undefined
        ? Number(b.mass_override_kg)
        : calculation.mass_breakdown_g.total_takeoff_mass_kg,
    arm_length_m: effectiveDesign.wheelbase_mm / 2000,
    frame_type: effectiveDesign.frame_type,
    ixx: Math.max(0.004, calculation.moments_of_inertia_kg_m2.ixx),
    iyy: Math.max(0.004, calculation.moments_of_inertia_kg_m2.iyy),
    izz: Math.max(0.008, calculation.moments_of_inertia_kg_m2.izz),
    max_thrust_per_motor_n:
      b.max_thrust_per_motor_n !== undefined
        ? Number(b.max_thrust_per_motor_n)
        : calculation.max_thrust_total_n / 4,
    drag_linear_n_s_m: 0.28,
    drag_quad_n_s2_m2: 0.14,
    angular_damping_n_m_s: 0.02,
    torque_to_thrust_ratio_m: 0.018,
    max_rpm: Number(bundle.propeller.specs.max_rpm ?? 11200),
    motor_order: b.motor_order ? parseMotorOrder(b.motor_order) : simulationEngine.getRigidBody().motor_order,
  };

  const gains = b.gains ? normalizeFullGains(b.gains as FullPIDGains) : simulationEngine.getGains();
  const simSnap = simulationEngine.getSnapshot();
  const report = runEngineeringValidationSuite({
    bundle: effectiveBundle,
    calculation,
    rigidBody: rb,
    gains,
    dt_s: b.dt_s !== undefined ? Number(b.dt_s) : 0.02,
    wind_speed_m_s: b.wind_speed_m_s !== undefined ? Number(b.wind_speed_m_s) : Math.hypot(simSnap.wind_vector_m_s.x, simSnap.wind_vector_m_s.z),
    motor_saturation_pct: b.motor_saturation_pct !== undefined ? Number(b.motor_saturation_pct) : (simSnap.motor_saturation_pct ?? 0),
    motor_order: rb.motor_order,
    sensor_config: simulationEngine.getSensorConfig(),
    estimation: simSnap.state_estimation ?? null,
  });

  res.json(report);
});

apiRouter.get('/control/sensors/config', (_req: Request, res: Response) => {
  res.json(simulationEngine.getSensorConfig());
});

apiRouter.put('/control/sensors/config', (req: Request, res: Response) => {
  const patch = sanitizeSensorConfigPatch((req.body ?? {}) as Record<string, unknown>);
  const updated = simulationEngine.updateSensorConfig(patch);
  res.json(updated);
});

apiRouter.post('/control/experiment', (req: Request, res: Response) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const designId = Number(b.design_id ?? 1);
  const bundle = loadBundle(designId) || loadBundle(1);
  if (!bundle) {
    res.status(404).json({ error: 'Design not found.' });
    return;
  }

  const payloadOverride =
    b.payload_mass_g !== undefined ? Math.max(0, Math.min(5000, Number(b.payload_mass_g))) : bundle.design.payload_mass_g;
  const effectiveDesign: DroneDesignRecord = {
    ...bundle.design,
    frame_type: b.frame_type === 'PLUS' ? 'PLUS' : b.frame_type === 'X' ? 'X' : bundle.design.frame_type,
    payload_mass_g: payloadOverride,
  };
  const calc = calculateEngineeringPerformance({ ...bundle, design: effectiveDesign });

  const massKg =
    b.mass_override_kg !== undefined
      ? Math.max(0.25, Math.min(15, Number(b.mass_override_kg)))
      : calc.mass_breakdown_g.total_takeoff_mass_kg;
  const maxThrustPerMotor =
    b.max_thrust_per_motor_n !== undefined
      ? Math.max(2, Math.min(60, Number(b.max_thrust_per_motor_n)))
      : calc.max_thrust_total_n / 4;
  const battV =
    b.battery_voltage_v !== undefined
      ? Math.max(7.4, Math.min(50.4, Number(b.battery_voltage_v)))
      : calc.nominal_voltage_v;
  const battMah =
    b.battery_capacity_mah !== undefined
      ? Math.max(800, Math.min(30000, Number(b.battery_capacity_mah)))
      : Number(bundle.battery.specs.capacity_mah ?? 5200);

  const rigidBody: RigidBodyParams = {
    mass_kg: massKg,
    arm_length_m: effectiveDesign.wheelbase_mm / 2000,
    frame_type: effectiveDesign.frame_type,
    ixx: Math.max(0.004, calc.moments_of_inertia_kg_m2.ixx * (massKg / Math.max(0.2, calc.mass_breakdown_g.total_takeoff_mass_kg))),
    iyy: Math.max(0.004, calc.moments_of_inertia_kg_m2.iyy * (massKg / Math.max(0.2, calc.mass_breakdown_g.total_takeoff_mass_kg))),
    izz: Math.max(0.008, calc.moments_of_inertia_kg_m2.izz * (massKg / Math.max(0.2, calc.mass_breakdown_g.total_takeoff_mass_kg))),
    max_thrust_per_motor_n: maxThrustPerMotor,
    drag_linear_n_s_m: 0.28,
    drag_quad_n_s2_m2: 0.14,
    angular_damping_n_m_s: 0.02,
    torque_to_thrust_ratio_m: 0.018,
    max_rpm: Number(bundle.propeller.specs.max_rpm ?? 11200),
    air_density_kg_m3: Math.max(0.6, Math.min(1.6, Number(b.air_density_kg_m3 ?? 1.225))),
    gravity_m_s2: Math.max(1.5, Math.min(20, Number(b.gravity_m_s2 ?? 9.80665))),
    motor_order: parseMotorOrder(b.motor_order),
  };

  const gains = b.gains ? normalizeFullGains(b.gains as FullPIDGains) : simulationEngine.getGains();
  const sensorPatch = b.sensor_config && typeof b.sensor_config === 'object'
    ? sanitizeSensorConfigPatch(b.sensor_config as Record<string, unknown>)
    : {};
  const sensorCfg: SensorNoiseConfig = { ...DEFAULT_SENSOR_CONFIG, ...simulationEngine.getSensorConfig(), ...sensorPatch };

  const expName = String(b.name || `Stability Trial (${effectiveDesign.frame_type}, ${massKg.toFixed(2)} kg)`).slice(0, 120);
  const windX = Math.max(-14, Math.min(14, Number(b.wind_x ?? 1.5)));
  const windZ = Math.max(-14, Math.min(14, Number(b.wind_z ?? 0.5)));
  const stepX = Math.max(-15, Math.min(15, Number(b.step_x_m ?? 4.0)));
  const stepY = Math.max(1.5, Math.min(25, Number(b.step_y_m ?? 6.0)));
  const stepZ = Math.max(-15, Math.min(15, Number(b.step_z_m ?? 2.0)));
  const stepYaw = Math.max(-180, Math.min(180, Number(b.step_yaw_deg ?? 30)));
  const durationS = Math.max(3, Math.min(16, Number(b.duration_s ?? 10)));

  const result = runControlResearchExperiment({
    name: expName,
    rigidBody,
    gains,
    dt_s: 0.02,
    duration_s: durationS,
    wind_x: windX,
    wind_z: windZ,
    step_x_m: stepX,
    step_y_m: stepY,
    step_z_m: stepZ,
    step_yaw_deg: stepYaw,
    battery_voltage_v: battV,
    battery_capacity_mah: battMah,
    sensor_config: sensorCfg,
  });

  let savedId: number | null = null;
  if (b.save) {
    const paramsSnapshot = {
      frame_type: rigidBody.frame_type,
      mass_kg: Number(massKg.toFixed(3)),
      payload_mass_g: payloadOverride,
      max_thrust_per_motor_n: Number(maxThrustPerMotor.toFixed(2)),
      battery_voltage_v: battV,
      battery_capacity_mah: battMah,
      wind_x: windX,
      wind_z: windZ,
      step_x_m: stepX,
      step_y_m: stepY,
      step_z_m: stepZ,
      step_yaw_deg: stepYaw,
      gains,
    };
    const info = db
      .prepare(
        `INSERT INTO control_experiments (name, design_id, estimator_type, params_json, summary_json, series_json)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        expName,
        bundle.design.id,
        result.estimator_type,
        JSON.stringify(paramsSnapshot),
        JSON.stringify(result.summary),
        JSON.stringify(result.series)
      );
    savedId = Number(info.lastInsertRowid);
  }

  res.status(b.save ? 201 : 200).json({
    ...result,
    id: savedId,
    design_id: bundle.design.id,
  });
});

apiRouter.get('/control/experiments', (_req: Request, res: Response) => {
  const rows = db
    .prepare('SELECT id, name, design_id, estimator_type, params_json, summary_json, series_json, created_at FROM control_experiments ORDER BY id DESC LIMIT 20')
    .all() as Array<Record<string, unknown>>;
  res.json(
    rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      design_id: Number(r.design_id),
      estimator_type: String(r.estimator_type) === 'complementary' ? 'complementary' : 'ekf',
      params: JSON.parse(String(r.params_json)),
      summary: JSON.parse(String(r.summary_json)),
      series: JSON.parse(String(r.series_json)),
      created_at: String(r.created_at),
    }))
  );
});

apiRouter.delete('/control/experiments/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM control_experiments WHERE id = ?').run(id);
  res.json({ deleted: true, id });
});

