import type {
  AIAnalysisResult,
  DashboardSummary,
  DroneComponentRecord,
  DroneDesignRecord,
  EngineeringCalculationResult,
  EngineeringReportMeta,
  MissionRecord,
  PIDConfigurationRecord,
  PIDSimulationResult,
  SimulationStateSnapshot,
} from '../types/aeronexus';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) msg = body.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  // Dashboard
  getDashboardSummary: (designId = 1) =>
    request<DashboardSummary>(`/api/dashboard/summary?design_id=${designId}`),

  // Components
  listComponents: (category?: string) =>
    request<DroneComponentRecord[]>(
      category ? `/api/components?category=${encodeURIComponent(category)}` : '/api/components'
    ),
  createComponent: (payload: Omit<DroneComponentRecord, 'id' | 'created_at' | 'updated_at'>) =>
    request<DroneComponentRecord>('/api/components', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateComponent: (id: number, payload: Partial<DroneComponentRecord>) =>
    request<DroneComponentRecord>(`/api/components/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteComponent: (id: number) =>
    request<{ deleted: boolean; id: number }>(`/api/components/${id}`, { method: 'DELETE' }),

  // Drone Designs
  listDrones: () => request<DroneDesignRecord[]>('/api/drones'),
  getDroneDetail: (id: number) =>
    request<{
      design: DroneDesignRecord;
      components: {
        motor: DroneComponentRecord;
        propeller: DroneComponentRecord;
        battery: DroneComponentRecord;
        esc: DroneComponentRecord;
        sensors: DroneComponentRecord[];
      };
      calculation: EngineeringCalculationResult;
    }>(`/api/drones/${id}`),
  createDrone: (payload: Partial<DroneDesignRecord>) =>
    request<DroneDesignRecord>('/api/drones', { method: 'POST', body: JSON.stringify(payload) }),
  updateDrone: (id: number, payload: Partial<DroneDesignRecord>) =>
    request<{ design: DroneDesignRecord; calculation: EngineeringCalculationResult }>(`/api/drones/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteDrone: (id: number) =>
    request<{ deleted: boolean; id: number }>(`/api/drones/${id}`, { method: 'DELETE' }),

  // Engineering Calculator
  evaluateCalculation: (payload: Record<string, unknown>) =>
    request<EngineeringCalculationResult>('/api/calculations/evaluate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Flight Dynamics Lab
  simulateDynamics: (payload: Record<string, unknown>) =>
    request<{
      integrator: string;
      dt_s: number;
      duration_s: number;
      coordinate_convention: string;
      frame_type: string;
      series: Array<Record<string, number>>;
    }>('/api/dynamics/simulate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Digital Twin Simulation
  getSimulationState: () => request<SimulationStateSnapshot>('/api/simulation/state'),
  sendSimulationCommand: (command: string, payload: Record<string, unknown> = {}) =>
    request<SimulationStateSnapshot>('/api/simulation/command', {
      method: 'POST',
      body: JSON.stringify({ command, payload }),
    }),

  // PID Lab
  listPidConfigs: () => request<PIDConfigurationRecord[]>('/api/pid/configs'),
  createPidConfig: (payload: Omit<PIDConfigurationRecord, 'id' | 'created_at'>) =>
    request<PIDConfigurationRecord>('/api/pid/configs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  runPidBenchmark: (payload: Record<string, unknown>) =>
    request<PIDSimulationResult>('/api/pid/benchmark', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // AI Flight Intelligence
  listAiAnalyses: () => request<AIAnalysisResult[]>('/api/ai/analyses'),
  runAiAnalysis: (payload: Record<string, unknown>) =>
    request<AIAnalysisResult>('/api/ai/analyze', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Autonomous Mission Planner
  listMissions: () => request<MissionRecord[]>('/api/missions'),
  createMission: (payload: Record<string, unknown>) =>
    request<MissionRecord>('/api/missions', { method: 'POST', body: JSON.stringify(payload) }),
  updateMission: (id: number, payload: Record<string, unknown>) =>
    request<MissionRecord>(`/api/missions/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  autoRouteMission: (payload: Record<string, unknown>) =>
    request<{ waypoints: MissionRecord['waypoints'] }>('/api/missions/auto-route', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteMission: (id: number) =>
    request<{ deleted: boolean }>(`/api/missions/${id}`, { method: 'DELETE' }),

  // Telemetry & Analytics
  getTelemetryHistory: (limit = 120) =>
    request<Array<Record<string, unknown>>>(`/api/telemetry/history?limit=${limit}`),
  getAnalyticsSweeps: (designId = 1) =>
    request<{
      design_id: number;
      design_name: string;
      payload_sweep: Array<Record<string, number>>;
      battery_discharge: Array<Record<string, number>>;
      motor_comparison: Array<Record<string, number | string>>;
      wind_response: Array<Record<string, number>>;
    }>(`/api/analytics/sweeps?design_id=${designId}`),

  // Reports
  listReports: () => request<EngineeringReportMeta[]>('/api/reports'),
  generateReport: (payload: Record<string, unknown>) =>
    request<EngineeringReportMeta>('/api/reports/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteReport: (id: number) =>
    request<{ deleted: boolean }>(`/api/reports/${id}`, { method: 'DELETE' }),

  // Settings
  getSettings: () => request<Record<string, unknown>>('/api/settings'),
  updateSettings: (payload: Record<string, unknown>) =>
    request<Record<string, unknown>>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  // Flight Control & Engineering Systems Module
  getControlArchitecture: (designId = 1) =>
    request<{
      design: DroneDesignRecord;
      components: {
        motor: DroneComponentRecord;
        propeller: DroneComponentRecord;
        battery: DroneComponentRecord;
        esc: DroneComponentRecord;
        sensors: DroneComponentRecord[];
      };
      calculation: EngineeringCalculationResult;
      rigid_body: {
        mass_kg: number;
        arm_length_m: number;
        frame_type: 'X' | 'PLUS';
        ixx: number;
        iyy: number;
        izz: number;
        max_thrust_per_motor_n: number;
        drag_linear_n_s_m: number;
        drag_quad_n_s2_m2: number;
        angular_damping_n_m_s: number;
        torque_to_thrust_ratio_m: number;
        max_rpm: number;
        air_density_kg_m3: number;
        gravity_m_s2: number;
        motor_order: [number, number, number, number];
      };
      mixing_matrix: Array<{
        motor_label: string;
        physical_slot: number;
        position_body_m: [number, number];
        spin_dir: 'CCW' | 'CW';
        thrust_coeff: number;
        roll_coeff: number;
        pitch_coeff: number;
        yaw_coeff: number;
      }>;
      pid_gains: {
        roll: { kp: number; ki: number; kd: number };
        pitch: { kp: number; ki: number; kd: number };
        yaw: { kp: number; ki: number; kd: number };
        altitude: { kp: number; ki: number; kd: number };
        position: { kp: number; ki: number; kd: number };
        vertical_velocity: { kp: number; ki: number; kd: number };
        angular_rate: { kp: number; ki: number; kd: number };
        derivative_filter_alpha: number;
      };
      sensor_config: {
        estimator_type: 'ekf' | 'complementary';
        accel_noise_std: number;
        accel_bias: number;
        gyro_noise_std: number;
        gyro_bias: number;
        mag_noise_std: number;
        baro_noise_std_m: number;
        baro_bias_m: number;
        baro_rate_hz: number;
        imu_rate_hz: number;
        gps_noise_std_m: number;
        gps_rate_hz: number;
        gps_delay_ms: number;
        seed: number;
      };
      simulation: SimulationStateSnapshot;
      validation: {
        overall_status: 'PASS' | 'WARNINGS' | 'FAIL';
        passed_count: number;
        warning_count: number;
        failed_count: number;
        checks: Array<{
          id: string;
          category: string;
          status: 'PASS' | 'WARNING' | 'FAIL';
          message: string;
          measured_value: string;
          threshold: string;
        }>;
        recommendations: string[];
        disclaimer: string;
      };
      safety_policy: {
        simulation_only: boolean;
        hardware_interface_enabled: boolean;
        certified_flight_controller: boolean;
        coordinate_frame: string;
      };
    }>(`/api/control/architecture?design_id=${designId}`),

  autoTunePid: (payload: {
    design_id: number;
    profile: 'conservative' | 'nominal' | 'aggressive';
    apply_to_sim?: boolean;
  }) =>
    request<{
      design_id: number;
      profile: string;
      gains: {
        roll: { kp: number; ki: number; kd: number };
        pitch: { kp: number; ki: number; kd: number };
        yaw: { kp: number; ki: number; kd: number };
        altitude: { kp: number; ki: number; kd: number };
        position: { kp: number; ki: number; kd: number };
        vertical_velocity: { kp: number; ki: number; kd: number };
        angular_rate: { kp: number; ki: number; kd: number };
        derivative_filter_alpha: number;
      };
      applied_to_sim: boolean;
    }>('/api/control/auto-tune', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  validateEngineering: (payload: Record<string, unknown>) =>
    request<{
      overall_status: 'PASS' | 'WARNINGS' | 'FAIL';
      passed_count: number;
      warning_count: number;
      failed_count: number;
      checks: Array<{
        id: string;
        category: string;
        status: 'PASS' | 'WARNING' | 'FAIL';
        message: string;
        measured_value: string;
        threshold: string;
      }>;
      recommendations: string[];
      disclaimer: string;
    }>('/api/control/validate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSensorConfig: (payload: Record<string, unknown>) =>
    request<Record<string, unknown>>('/api/control/sensors/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  runControlExperiment: (payload: Record<string, unknown>) =>
    request<{
      id: number | null;
      design_id: number;
      name: string;
      dt_s: number;
      duration_s: number;
      estimator_type: 'ekf' | 'complementary';
      metrics: Array<{
        axis: string;
        overshoot_pct: number;
        settling_time_s: number | null;
        rise_time_s: number | null;
        steady_state_error: number;
        stability_observation: string;
      }>;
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
      is_simulated: true;
    }>('/api/control/experiment', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listControlExperiments: () =>
    request<
      Array<{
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
      }>
    >('/api/control/experiments'),

  deleteControlExperiment: (id: number) =>
    request<{ deleted: boolean; id: number }>(`/api/control/experiments/${id}`, {
      method: 'DELETE',
    }),
};
