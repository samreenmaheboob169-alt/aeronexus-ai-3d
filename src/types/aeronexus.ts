export type FrameType = 'X' | 'PLUS';

export type ComponentCategory = 'motor' | 'propeller' | 'battery' | 'esc' | 'sensor';

export interface DroneComponentRecord {
  id: number;
  name: string;
  category: ComponentCategory;
  manufacturer: string;
  mass_g: number;
  specs: Record<string, number | string | boolean>;
  is_illustrative: boolean;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface SensorPlacement {
  gps_offset_m: [number, number, number];
  imu_offset_m: [number, number, number];
  camera_offset_m: [number, number, number];
  payload_offset_m: [number, number, number];
  barometer_integrated: boolean;
  magnetometer_integrated: boolean;
  camera_enabled: boolean;
}

export interface DroneDesignRecord {
  id: number;
  name: string;
  description: string;
  frame_type: FrameType;
  wheelbase_mm: number; // Motor-to-motor diagonal distance (mm)
  arm_diameter_mm: number;
  frame_mass_g: number;
  avionics_mass_g: number;
  payload_mass_g: number;
  motor_id: number;
  propeller_id: number;
  battery_id: number;
  esc_id: number;
  sensor_ids: number[];
  sensor_placement: SensorPlacement;
  is_illustrative: boolean;
  created_at: string;
  updated_at: string;
}

export interface CompatibilityIssue {
  severity: 'ok' | 'warning' | 'error';
  subsystem: string;
  message: string;
}

export interface EngineeringCalculationResult {
  design_id: number;
  design_name: string;
  frame_type: FrameType;
  is_illustrative_assumption: boolean;
  mass_breakdown_g: {
    frame_g: number;
    motors_4x_g: number;
    propellers_4x_g: number;
    escs_4x_g: number;
    battery_g: number;
    avionics_and_sensors_g: number;
    payload_g: number;
    total_takeoff_mass_g: number;
    total_takeoff_mass_kg: number;
  };
  weight_n: number;
  hover_thrust_total_n: number;
  hover_thrust_per_motor_n: number;
  hover_thrust_per_motor_g: number;
  max_thrust_total_n: number;
  continuous_thrust_total_n: number;
  thrust_to_weight_ratio_peak: number;
  thrust_to_weight_ratio_continuous: number;
  hover_throttle_pct: number;
  motor_loading_hover_pct: number;
  battery_energy_total_wh: number;
  battery_energy_usable_wh: number;
  usable_depth_of_discharge_pct: number;
  nominal_voltage_v: number;
  loaded_voltage_under_sag_v: number;
  estimated_hover_power_w: number;
  estimated_cruise_power_w: number;
  estimated_peak_power_w: number;
  estimated_hover_current_a: number;
  estimated_peak_current_a: number;
  estimated_flight_time_hover_min: number;
  estimated_flight_time_cruise_min: number;
  endurance_uncertainty_range_min: [number, number];
  payload_capacity_estimate_g: number;
  moments_of_inertia_kg_m2: {
    ixx: number;
    iyy: number;
    izz: number;
  };
  compatibility: CompatibilityIssue[];
  assumptions: string[];
  limitations: string[];
}

export type FlightMode =
  | 'DISARMED'
  | 'ARMED_IDLE'
  | 'MANUAL'
  | 'STABILIZE'
  | 'ALTITUDE_HOLD'
  | 'POSITION_HOLD'
  | 'WAYPOINT_NAV'
  | 'TAKEOFF'
  | 'HOVER'
  | 'MANUAL_ASSIST'
  | 'MISSION_AUTO'
  | 'LANDING'
  | 'EMERGENCY_STOP';

export interface Vector3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface QuaternionTuple {
  w: number;
  x: number;
  y: number;
  z: number;
}

export interface SimulatedSensorsTelemetry {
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

export interface StateEstimationTelemetry {
  is_simulated: true;
  estimator_type: 'ekf' | 'complementary';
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

export interface SimulationStateSnapshot {
  session_id: number | null;
  design_id: number;
  frame_type: FrameType;
  sim_time_s: number;
  dt_s: number;
  armed: boolean;
  flight_mode: FlightMode;
  position: Vector3Tuple; // World ENU (x: East m, y: Up/Altitude m, z: North m)
  velocity: Vector3Tuple; // m/s
  acceleration: Vector3Tuple; // m/s^2
  attitude_deg: { roll: number; pitch: number; yaw: number };
  quaternion?: QuaternionTuple;
  angular_velocity_deg_s: { p: number; q: number; r: number };
  angular_acceleration_deg_s2?: { dp: number; dq: number; dr: number };
  motor_rpm: [number, number, number, number];
  motor_thrust_n: [number, number, number, number];
  motor_commands_norm?: [number, number, number, number];
  motor_order?: [number, number, number, number];
  motor_saturation_pct?: number;
  total_thrust_n: number;
  body_torques_nm?: { roll: number; pitch: number; yaw: number };
  battery_voltage_v: number;
  battery_current_a: number;
  battery_percentage: number;
  power_w: number;
  temperature_c: number;
  wind_vector_m_s: Vector3Tuple;
  setpoint: {
    x: number;
    y: number;
    z: number;
    yaw_deg: number;
  };
  gps: {
    latitude: number;
    longitude: number;
    altitude_m: number;
    satellites: number;
    fix_type: string;
  };
  pid_status?: {
    anti_windup_active: boolean;
    saturated_axes: string[];
    vertical_vel_sp_m_s: number;
    desired_attitude_deg: { roll: number; pitch: number; yaw: number };
  };
  simulated_sensors?: SimulatedSensorsTelemetry;
  state_estimation?: StateEstimationTelemetry;
  active_mission_id: number | null;
  active_waypoint_index: number;
  mission_paused: boolean;
  is_simulated: true;
  certified_flight_controller: false;
}

export interface PIDAxisGains {
  kp: number;
  ki: number;
  kd: number;
}

export interface PIDConfigurationRecord {
  id: number;
  name: string;
  description: string;
  roll: PIDAxisGains;
  pitch: PIDAxisGains;
  yaw: PIDAxisGains;
  altitude: PIDAxisGains;
  position: PIDAxisGains;
  vertical_velocity?: PIDAxisGains;
  angular_rate?: PIDAxisGains;
  derivative_filter_alpha?: number;
  created_at: string;
}

export interface PIDStepResponsePoint {
  time_s: number;
  setpoint_roll: number;
  actual_roll: number;
  setpoint_pitch: number;
  actual_pitch: number;
  setpoint_yaw: number;
  actual_yaw: number;
  setpoint_alt: number;
  actual_alt: number;
  error_alt: number;
  controller_output_n: number;
}

export interface PIDAxisMetrics {
  axis: string;
  overshoot_pct: number;
  settling_time_s: number | null;
  rise_time_s: number | null;
  steady_state_error: number;
  stability_observation: string;
}

export interface PIDSimulationResult {
  config_name: string;
  dt_s: number;
  duration_s: number;
  series: PIDStepResponsePoint[];
  metrics: PIDAxisMetrics[];
  limitations: string[];
}

export interface WaypointItem {
  id?: number;
  seq: number;
  x: number; // East (m)
  z: number; // North (m)
  altitude_m: number; // Up (m)
  speed_m_s: number;
  hold_time_s: number;
}

export interface ObstacleItem {
  id: string;
  label: string;
  x: number;
  z: number;
  radius_m: number;
  height_m: number;
}

export interface MissionRecord {
  id: number;
  name: string;
  description: string;
  design_id: number;
  max_altitude_m: number;
  geofence_radius_m: number;
  waypoints: WaypointItem[];
  obstacles: ObstacleItem[];
  total_distance_m: number;
  estimated_duration_s: number;
  validation_status: 'VALID' | 'WARNINGS' | 'INVALID';
  validation_messages: string[];
  created_at: string;
  updated_at: string;
}

export interface AIAnomalyFinding {
  index: number;
  timestamp_s: number;
  anomaly_score: number;
  is_anomaly: boolean;
  classification: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  affected_variable: string;
  measurements: Record<string, number>;
  suggested_inspection: string;
}

export interface AIAnalysisResult {
  id: number;
  dataset_seed: number;
  sample_count: number;
  contamination: number;
  n_estimators: number;
  detected_anomalies: number;
  evaluation_metrics: {
    precision: number;
    recall: number;
    f1_score: number;
    roc_auc: number;
    true_positives: number;
    false_positives: number;
    true_negatives: number;
    false_negatives: number;
  };
  regression_performance: {
    r2_score: number;
    mae_w: number;
    rmse_w: number;
    predicted_hover_power_w: number;
  };
  subsystem_summaries: {
    battery_health: string;
    motor_deviation: string;
    sensor_integrity: string;
    flight_behaviour: string;
  };
  findings: AIAnomalyFinding[];
  dataset_preview: Array<{
    t: number;
    voltage_v: number;
    current_a: number;
    battery_pct: number;
    motor_rpm_avg: number;
    motor_rpm_spread: number;
    altitude_m: number;
    velocity_m_s: number;
    roll_deg: number;
    pitch_deg: number;
    yaw_deg: number;
    temp_c: number;
    anomaly_score: number;
    is_anomaly: boolean;
    ground_truth_fault: string;
  }>;
  disclaimer: string;
  created_at: string;
}

export interface EngineeringReportMeta {
  id: number;
  title: string;
  design_id: number;
  design_name: string;
  mission_id: number | null;
  ai_analysis_id: number | null;
  pid_config_id: number | null;
  file_name: string;
  summary_json: string;
  created_at: string;
}

export interface DashboardSummary {
  active_design: DroneDesignRecord;
  calculation: EngineeringCalculationResult;
  counts: {
    designs: number;
    components: number;
    missions: number;
    sessions: number;
    reports: number;
    ai_analyses: number;
  };
  latest_simulation: SimulationStateSnapshot;
  recent_reports: EngineeringReportMeta[];
  recent_missions: MissionRecord[];
}

export interface SavedControlExperimentRecord {
  id: number;
  name: string;
  design_id: number;
  estimator_type: 'ekf' | 'complementary';
  params: Record<string, unknown>;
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
  series: Array<Record<string, number>>;
  created_at: string;
}

export type PageId =
  | 'dashboard'
  | 'design-studio'
  | 'component-library'
  | 'calculator'
  | 'flight-dynamics'
  | 'simulator'
  | 'pid-lab'
  | 'control-lab'
  | 'ai-intelligence'
  | 'mission-planner'
  | 'telemetry'
  | 'analytics'
  | 'reports'
  | 'settings';
