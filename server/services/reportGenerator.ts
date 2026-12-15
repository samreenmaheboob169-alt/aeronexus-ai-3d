import PDFDocument from 'pdfkit';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AIAnalysisResult,
  DroneComponentRecord,
  DroneDesignRecord,
  EngineeringCalculationResult,
  MissionRecord,
  PIDSimulationResult,
  SimulationStateSnapshot,
} from '../../src/types/aeronexus.ts';

const REPORTS_DIR = path.resolve(process.cwd(), 'data', 'reports');
if (!fs.existsSync(REPORTS_DIR)) {
  fs.mkdirSync(REPORTS_DIR, { recursive: true });
}

export function getReportsDir(): string {
  return REPORTS_DIR;
}

export interface ReportGenerationPayload {
  title: string;
  design: DroneDesignRecord;
  components: {
    motor: DroneComponentRecord;
    propeller: DroneComponentRecord;
    battery: DroneComponentRecord;
    esc: DroneComponentRecord;
    sensors: DroneComponentRecord[];
  };
  calc: EngineeringCalculationResult;
  simSnapshot: SimulationStateSnapshot;
  pidBenchmark: PIDSimulationResult;
  aiAnalysis: Omit<AIAnalysisResult, 'id' | 'created_at'>;
  mission: MissionRecord | null;
}

export async function generateEngineeringReportPdf(
  payload: ReportGenerationPayload
): Promise<{ fileName: string; filePath: string }> {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeSlug = payload.design.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
  const fileName = `AeroNexus_Report_${safeSlug}_${timestamp}.pdf`;
  const filePath = path.join(REPORTS_DIR, fileName);

  await new Promise<void>((resolve, reject) => {
    const doc = new PDFDocument({ margin: 48, size: 'A4' });
    const stream = fs.createWriteStream(filePath);
    doc.pipe(stream);

    const heading = (num: string, text: string) => {
      doc.moveDown(0.7);
      doc.fontSize(13).fillColor('#0B3C5D').font('Helvetica-Bold').text(`${num}. ${text}`);
      doc.moveTo(48, doc.y + 2).lineTo(547, doc.y + 2).strokeColor('#CBD5E1').lineWidth(0.75).stroke();
      doc.moveDown(0.4);
      doc.fontSize(9.5).fillColor('#1E293B').font('Helvetica');
    };

    const kv = (label: string, value: string) => {
      doc.font('Helvetica-Bold').text(`${label}: `, { continued: true });
      doc.font('Helvetica').text(value);
    };

    // Cover Banner
    doc.rect(0, 0, 595.28, 92).fill('#070B14');
    doc.fillColor('#38BDF8').fontSize(10).font('Helvetica-Bold').text('AERONEXUS AI — AEROSPACE ENGINEERING RESEARCH REPORT', 48, 24);
    doc.fillColor('#FFFFFF').fontSize(18).font('Helvetica-Bold').text(payload.title, 48, 42);
    doc.fillColor('#94A3B8').fontSize(8.5).font('Helvetica').text(`Generated: ${new Date().toUTCString()}   |   Mode: Analytical & Digital Twin Simulation (Not a Certified Aircraft)`, 48, 68);
    doc.y = 108;

    // 1. Project Overview
    heading('1', 'Project Overview');
    doc.text(
      'AeroNexus AI is a multidisciplinary aerospace research and digital twin simulation platform integrating parametric quadcopter engineering design, analytical propulsion estimation, 6-DoF Runge-Kutta 4 (RK4) flight dynamics, cascaded PID control analysis, unsupervised Isolation Forest telemetry anomaly detection, and autonomous waypoint mission validation.'
    );
    kv('Active Aircraft Design', `${payload.design.name} (Design ID #${payload.design.id})`);
    kv('Assumption Flag', payload.calc.is_illustrative_assumption ? 'Illustrative engineering component assumptions (bench calibration required)' : 'User-supplied component specifications');

    // 2. Drone Architecture
    heading('2', 'Drone Architecture');
    kv('Frame Geometry', `${payload.design.frame_type}-Frame symmetric four-motor quadcopter`);
    kv('Motor-to-Motor Wheelbase', `${payload.design.wheelbase_mm} mm (Arm radius ${(payload.design.wheelbase_mm / 2).toFixed(1)} mm)`);
    kv('Arm Tube Diameter', `${payload.design.arm_diameter_mm} mm`);
    kv('Moments of Inertia (Analytical)', `Ixx = ${payload.calc.moments_of_inertia_kg_m2.ixx} kg*m^2, Iyy = ${payload.calc.moments_of_inertia_kg_m2.iyy} kg*m^2, Izz = ${payload.calc.moments_of_inertia_kg_m2.izz} kg*m^2`);

    // 3. Component Specifications
    heading('3', 'Component Specifications');
    kv('Motors (4x)', `${payload.components.motor.name} — ${payload.components.motor.mass_g} g each, ${payload.components.motor.specs.kv} KV, Max ${payload.components.motor.specs.max_current_a} A, Max Thrust ${payload.components.motor.specs.max_thrust_g} g (Cont. ${payload.components.motor.specs.continuous_thrust_g} g)`);
    kv('Propellers (4x)', `${payload.components.propeller.name} — ${payload.components.propeller.specs.diameter_in}" x ${payload.components.propeller.specs.pitch_in}", ${payload.components.propeller.specs.blade_count}-blade ${payload.components.propeller.specs.material}`);
    kv('Battery', `${payload.components.battery.name} — ${payload.components.battery.specs.cell_count}S ${payload.components.battery.specs.nominal_voltage_v} V, ${payload.components.battery.specs.capacity_mah} mAh, ${payload.components.battery.specs.c_rating}C, ${payload.components.battery.mass_g} g`);
    kv('ESCs (4x)', `${payload.components.esc.name} — ${payload.components.esc.specs.continuous_current_a} A continuous / ${payload.components.esc.specs.peak_current_a} A peak`);
    kv('Sensors', payload.components.sensors.map((s) => `${s.name} (${s.mass_g} g)`).join('; ') || 'Standard integrated IMU/Barometer');

    // 4. Weight Distribution
    heading('4', 'Weight Distribution');
    const mb = payload.calc.mass_breakdown_g;
    kv('Frame Structure', `${mb.frame_g} g`);
    kv('Motors (4x) / Propellers (4x) / ESCs (4x)', `${mb.motors_4x_g} g / ${mb.propellers_4x_g} g / ${mb.escs_4x_g} g`);
    kv('Battery Pack', `${mb.battery_g} g`);
    kv('Avionics & Sensors', `${mb.avionics_and_sensors_g} g`);
    kv('Payload', `${mb.payload_g} g`);
    kv('Total Take-Off Mass (AUW)', `${mb.total_takeoff_mass_g} g (${mb.total_takeoff_mass_kg} kg) -> Weight ${payload.calc.weight_n} N`);

    // 5. Thrust Analysis
    heading('5', 'Thrust Analysis');
    kv('Required Hover Thrust', `${payload.calc.hover_thrust_total_n} N total (${payload.calc.hover_thrust_per_motor_n} N / ${payload.calc.hover_thrust_per_motor_g} g per motor)`);
    kv('Peak vs Continuous Total Thrust', `${payload.calc.max_thrust_total_n} N Peak | ${payload.calc.continuous_thrust_total_n} N Continuous`);
    kv('Thrust-to-Weight Ratio (TWR)', `${payload.calc.thrust_to_weight_ratio_peak}:1 Peak | ${payload.calc.thrust_to_weight_ratio_continuous}:1 Continuous`);
    kv('Hover Throttle & Motor Loading', `${payload.calc.hover_throttle_pct}% peak throttle | ${payload.calc.motor_loading_hover_pct}% continuous load`);
    kv('Estimated Safe Payload Capacity', `${payload.calc.payload_capacity_estimate_g} g (maintaining TWR >= 2.0 peak / 1.5 continuous)`);

    // 6. Battery Analysis
    heading('6', 'Battery Analysis');
    kv('Total vs Usable Energy', `${payload.calc.battery_energy_total_wh} Wh Total | ${payload.calc.battery_energy_usable_wh} Wh Usable (${payload.calc.usable_depth_of_discharge_pct}% DoD)`);
    kv('Nominal vs Loaded Voltage (Sag)', `${payload.calc.nominal_voltage_v} V nominal -> ${payload.calc.loaded_voltage_under_sag_v} V under hover current (${payload.calc.estimated_hover_current_a} A)`);
    kv('Power Profile', `${payload.calc.estimated_hover_power_w} W Hover | ${payload.calc.estimated_cruise_power_w} W Cruise | ${payload.calc.estimated_peak_power_w} W Peak`);

    // 7. Flight Endurance Estimation
    heading('7', 'Flight Endurance Estimation');
    kv('Analytical Hover Endurance', `${payload.calc.estimated_flight_time_hover_min} min (still-air analytical estimate)`);
    kv('Analytical Cruise Endurance', `${payload.calc.estimated_flight_time_cruise_min} min`);
    kv('Conservative Uncertainty Band', `${payload.calc.endurance_uncertainty_range_min[0]} – ${payload.calc.endurance_uncertainty_range_min[1]} min (NOT a guaranteed physical flight duration)`);

    // 8. Flight Dynamics Assumptions
    heading('8', 'Flight Dynamics Assumptions');
    doc.text(
      '6-DoF rigid-body equations of motion are integrated using 4th-order Runge-Kutta (RK4) at dt = 0.02 s in a right-handed World ENU frame (+X East, +Y Up, +Z North) coupled to a Body frame (+x Right, +y Up, +z Forward). Motor indexing applies physically consistent CCW/CW yaw reaction torque cancellation. Aerodynamic drag uses linear + quadratic relative air velocity terms against a 3D wind vector.'
    );

    // 9. Simulation Results
    heading('9', 'Digital Twin Simulation Snapshot');
    kv('Simulation Time & Mode', `t = ${payload.simSnapshot.sim_time_s} s | Mode: ${payload.simSnapshot.flight_mode} | Armed: ${payload.simSnapshot.armed}`);
    kv('World Position (ENU)', `X = ${payload.simSnapshot.position.x} m, Altitude Y = ${payload.simSnapshot.position.y} m, Z = ${payload.simSnapshot.position.z} m`);
    kv('Attitude (Roll / Pitch / Yaw)', `${payload.simSnapshot.attitude_deg.roll} deg / ${payload.simSnapshot.attitude_deg.pitch} deg / ${payload.simSnapshot.attitude_deg.yaw} deg`);
    kv('Motor RPMs [M1..M4]', payload.simSnapshot.motor_rpm.join(', '));

    // 10. PID Performance
    heading('10', 'PID Control Benchmark Results');
    kv('Evaluated PID Profile', payload.pidBenchmark.config_name);
    for (const m of payload.pidBenchmark.metrics) {
      kv(
        m.axis,
        `Overshoot ${m.overshoot_pct}%, Rise ${m.rise_time_s ?? 'N/A'} s, Settling ${m.settling_time_s ?? 'N/A'} s, SS Error ${m.steady_state_error} — ${m.stability_observation}`
      );
    }

    // 11. AI Telemetry Analysis
    heading('11', 'AI Telemetry Anomaly Detection (Isolation Forest)');
    const ev = payload.aiAnalysis.evaluation_metrics;
    kv('Model Configuration', `Isolation Forest (${payload.aiAnalysis.n_estimators} trees, contamination=${payload.aiAnalysis.contamination}, seed=${payload.aiAnalysis.dataset_seed}, N=${payload.aiAnalysis.sample_count})`);
    kv('Evaluation Metrics (Synthetic Faults)', `Precision ${ev.precision}, Recall ${ev.recall}, F1 ${ev.f1_score}, ROC-AUC ${ev.roc_auc}`);
    kv('Power Regression Estimator', `R^2 = ${payload.aiAnalysis.regression_performance.r2_score}, MAE = ${payload.aiAnalysis.regression_performance.mae_w} W`);
    kv('Detected Anomalies', `${payload.aiAnalysis.detected_anomalies} flagged samples. ${payload.aiAnalysis.subsystem_summaries.battery_health}`);

    // 12. Mission Planning Results
    heading('12', 'Autonomous Mission Planning Results');
    if (payload.mission) {
      kv('Mission Name', payload.mission.name);
      kv('Waypoints & Route', `${payload.mission.waypoints.length} waypoints | Total Distance ${payload.mission.total_distance_m} m | Est. Duration ${payload.mission.estimated_duration_s} s`);
      kv('Geofence & Validation', `Radius ${payload.mission.geofence_radius_m} m, Ceiling ${payload.mission.max_altitude_m} m -> Status: ${payload.mission.validation_status}`);
    } else {
      doc.text('No mission linked to this report snapshot.');
    }

    // 13. Limitations
    heading('13', 'Engineering Limitations & Safety Notice');
    for (const lim of payload.calc.limitations) {
      doc.text(`• ${lim}`);
    }
    doc.text('• AeroNexus AI is a research and digital twin simulation platform — NOT a certified aircraft or flight controller. Physical hardware links are disabled by default.');

    // 14. Future Research Directions
    heading('14', 'Future Research Directions');
    doc.text('• Static thrust-stand and wind-tunnel empirical calibration of rotor Ct/Cq curves and motor thermal derating.');
    doc.text('• Nonlinear Model Predictive Control (NMPC) and Extended Kalman Filter (EKF) state estimation under GNSS-denied operation.');
    doc.text('• Hardware-in-the-Loop (HIL) validation with Pixhawk/PX4 SITL before any physical tethered bench testing.');

    doc.end();
    stream.on('finish', () => resolve());
    stream.on('error', reject);
  });

  return { fileName, filePath };
}
