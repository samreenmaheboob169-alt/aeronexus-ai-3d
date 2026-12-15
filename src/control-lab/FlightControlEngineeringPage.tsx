import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  BookOpen,
  CheckCircle2,
  Compass,
  Cpu,
  ExternalLink,
  FlaskConical,
  Gauge,
  OctagonAlert,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Sliders,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../services/api';
import type {
  FlightMode,
  PageId,
  SimulationStateSnapshot,
} from '../types/aeronexus';

interface Props {
  activeDesignId: number;
  snapshot: SimulationStateSnapshot | null;
  telemetryHistory: SimulationStateSnapshot[];
  onSendCommand: (cmd: string, payload?: Record<string, unknown>) => Promise<void>;
  onNavigate: (page: PageId) => void;
}

type TabId = 'modes-mixer' | 'pid-autotune' | 'sensors-ekf' | 'stability-lab' | 'performance-math';

const FLIGHT_MODES: Array<{ id: FlightMode; label: string; desc: string }> = [
  { id: 'MANUAL', label: 'Manual', desc: 'Direct throttle + body angular rate loops (p, q, r)' },
  { id: 'STABILIZE', label: 'Stabilize', desc: 'Self-leveling roll/pitch attitude with manual throttle' },
  { id: 'ALTITUDE_HOLD', label: 'Altitude Hold', desc: 'Barometer/EKF vertical PID hold + stabilized tilt' },
  { id: 'POSITION_HOLD', label: 'Position Hold', desc: 'Full 3D ENU position & altitude lock against wind' },
  { id: 'WAYPOINT_NAV', label: 'Waypoint Nav', desc: 'Closed-loop point-to-point ENU setpoint navigation' },
  { id: 'MISSION_AUTO', label: 'Mission Auto', desc: 'Autonomous multi-waypoint route execution' },
  { id: 'EMERGENCY_STOP', label: 'Emergency Stop', desc: 'Immediate motor cut-off & disarmed safe state' },
];

const MOTOR_ORDER_PRESETS: Array<{ label: string; order: [number, number, number, number] }> = [
  { label: 'Standard [M1, M2, M3, M4]', order: [1, 2, 3, 4] },
  { label: 'PX4 Quad [M1, M3, M2, M4]', order: [1, 3, 2, 4] },
  { label: 'Betaflight [M4, M2, M3, M1]', order: [4, 2, 3, 1] },
  { label: 'ArduCopter [M3, M1, M4, M2]', order: [3, 1, 4, 2] },
];

type ArchData = Awaited<ReturnType<typeof api.getControlArchitecture>>;
type ExperimentResult = Awaited<ReturnType<typeof api.runControlExperiment>>;
type SavedExperiment = Awaited<ReturnType<typeof api.listControlExperiments>>[number];

export function FlightControlEngineeringPage({
  activeDesignId,
  snapshot,
  telemetryHistory,
  onSendCommand,
  onNavigate,
}: Props) {
  const [activeTab, setActiveTab] = useState<TabId>('modes-mixer');
  const [arch, setArch] = useState<ArchData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Manual & Setpoint controls
  const [manualThrottle, setManualThrottle] = useState(0.42);
  const [manualRoll, setManualRoll] = useState(0);
  const [manualPitch, setManualPitch] = useState(0);
  const [manualYawRate, setManualYawRate] = useState(0);
  const [spX, setSpX] = useState(0);
  const [spY, setSpY] = useState(8);
  const [spZ, setSpZ] = useState(0);
  const [spYaw, setSpYaw] = useState(0);
  const [airDensity, setAirDensity] = useState(1.225);
  const [gravity, setGravity] = useState(9.80665);

  // 7-Loop PID local editor
  const [pidDraft, setPidDraft] = useState<ArchData['pid_gains'] | null>(null);

  // Sensor config draft
  const [sensorDraft, setSensorDraft] = useState<ArchData['sensor_config'] | null>(null);

  // Stability Research Lab experiment controls
  const [expName, setExpName] = useState('Baseline EKF Wind Rejection');
  const [expMassKg, setExpMassKg] = useState(1.85);
  const [expPayloadG, setExpPayloadG] = useState(250);
  const [expMaxThrustN, setExpMaxThrustN] = useState(16.2);
  const [expBattV, setExpBattV] = useState(14.8);
  const [expBattMah, setExpBattMah] = useState(5200);
  const [expWindX, setExpWindX] = useState(2.5);
  const [expWindZ, setExpWindZ] = useState(1.0);
  const [expStepX, setExpStepX] = useState(4.0);
  const [expStepY, setExpStepY] = useState(6.0);
  const [expStepYaw, setExpStepYaw] = useState(30);
  const [expEstimator, setExpEstimator] = useState<'ekf' | 'complementary'>('ekf');
  const [expRollKp, setExpRollKp] = useState(5.2);
  const [expAltKp, setExpAltKp] = useState(4.8);
  const [expResult, setExpResult] = useState<ExperimentResult | null>(null);
  const [savedExperiments, setSavedExperiments] = useState<SavedExperiment[]>([]);
  const [compareIds, setCompareIds] = useState<number[]>([]);

  const loadArchitecture = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [archRes, exps] = await Promise.all([
        api.getControlArchitecture(activeDesignId),
        api.listControlExperiments(),
      ]);
      setArch(archRes);
      setPidDraft(archRes.pid_gains);
      setSensorDraft(archRes.sensor_config);
      setAirDensity(archRes.rigid_body.air_density_kg_m3);
      setGravity(archRes.rigid_body.gravity_m_s2);
      setExpMassKg(Number(archRes.rigid_body.mass_kg.toFixed(2)));
      setExpPayloadG(archRes.design.payload_mass_g);
      setExpMaxThrustN(Number(archRes.rigid_body.max_thrust_per_motor_n.toFixed(2)));
      setExpBattV(archRes.calculation.nominal_voltage_v);
      setExpBattMah(Number(archRes.components.battery.specs.capacity_mah ?? 5200));
      setExpRollKp(archRes.pid_gains.roll.kp);
      setExpAltKp(archRes.pid_gains.altitude.kp);
      setSavedExperiments(exps);
      setCompareIds(exps.slice(0, 2).map((e) => e.id));
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [activeDesignId]);

  useEffect(() => {
    loadArchitecture();
  }, [loadArchitecture]);

  const handleSelectMode = async (mode: FlightMode) => {
    setBusyMsg(`Switching flight controller to ${mode}...`);
    try {
      if (mode === 'EMERGENCY_STOP') {
        await onSendCommand('emergency_stop');
      } else {
        await onSendCommand('set_flight_mode', { mode });
      }
      await loadArchitecture();
    } finally {
      setBusyMsg(null);
    }
  };

  const handleApplyManual = async (next: {
    throttle_norm?: number;
    roll_cmd_deg?: number;
    pitch_cmd_deg?: number;
    yaw_rate_deg_s?: number;
  }) => {
    const t = next.throttle_norm ?? manualThrottle;
    const r = next.roll_cmd_deg ?? manualRoll;
    const p = next.pitch_cmd_deg ?? manualPitch;
    const yr = next.yaw_rate_deg_s ?? manualYawRate;
    setManualThrottle(t);
    setManualRoll(r);
    setManualPitch(p);
    setManualYawRate(yr);
    await onSendCommand('set_manual_input', {
      throttle_norm: t,
      roll_cmd_deg: r,
      pitch_cmd_deg: p,
      yaw_rate_deg_s: yr,
    });
  };

  const handleApplySetpoint = async () => {
    await onSendCommand('set_setpoint', { x: spX, y: spY, z: spZ, yaw_deg: spYaw });
  };

  const handleMotorOrderChange = async (order: [number, number, number, number]) => {
    await onSendCommand('set_motor_order', { motor_order: order });
    await loadArchitecture();
  };

  const handleApplyEnvironment = async () => {
    await onSendCommand('set_environment', { air_density_kg_m3: airDensity, gravity_m_s2: gravity });
    await loadArchitecture();
  };

  const handleAutoTune = async (profile: 'conservative' | 'nominal' | 'aggressive') => {
    setBusyMsg(`Computing ${profile} inertia-scaled PID gains...`);
    try {
      const res = await api.autoTunePid({ design_id: activeDesignId, profile, apply_to_sim: true });
      setPidDraft(res.gains);
      setExpRollKp(res.gains.roll.kp);
      setExpAltKp(res.gains.altitude.kp);
      await loadArchitecture();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusyMsg(null);
    }
  };

  const handleApplyPidLive = async () => {
    if (!pidDraft) return;
    setBusyMsg('Applying 7-loop PID gains to live 3D Digital Twin...');
    try {
      await onSendCommand('set_pid_gains', { gains: pidDraft });
      await loadArchitecture();
    } finally {
      setBusyMsg(null);
    }
  };

  const handleApplySensorConfig = async (patch?: Partial<ArchData['sensor_config']>) => {
    const next = { ...(sensorDraft ?? {}), ...(patch ?? {}) } as ArchData['sensor_config'];
    setSensorDraft(next);
    try {
      await api.updateSensorConfig(next);
      await loadArchitecture();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleRunExperiment = async (save: boolean) => {
    setBusyMsg(save ? 'Running & saving closed-loop stability experiment...' : 'Running 6-DoF stability experiment...');
    setErrorMsg(null);
    try {
      const gainsToUse = pidDraft
        ? {
            ...pidDraft,
            roll: { ...pidDraft.roll, kp: expRollKp },
            pitch: { ...pidDraft.pitch, kp: expRollKp },
            altitude: { ...pidDraft.altitude, kp: expAltKp },
          }
        : undefined;
      const res = await api.runControlExperiment({
        name: expName,
        design_id: activeDesignId,
        mass_override_kg: expMassKg,
        payload_mass_g: expPayloadG,
        max_thrust_per_motor_n: expMaxThrustN,
        battery_voltage_v: expBattV,
        battery_capacity_mah: expBattMah,
        wind_x: expWindX,
        wind_z: expWindZ,
        step_x_m: expStepX,
        step_y_m: expStepY,
        step_z_m: 1.5,
        step_yaw_deg: expStepYaw,
        duration_s: 10,
        gains: gainsToUse,
        sensor_config: { ...(sensorDraft ?? {}), estimator_type: expEstimator },
        save,
      });
      setExpResult(res);
      if (save) {
        const list = await api.listControlExperiments();
        setSavedExperiments(list);
        if (res.id) {
          setCompareIds((prev) => Array.from(new Set([res.id!, ...prev])).slice(0, 3));
        }
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusyMsg(null);
    }
  };

  const handleDeleteExperiment = async (id: number) => {
    await api.deleteControlExperiment(id);
    setSavedExperiments((prev) => prev.filter((e) => e.id !== id));
    setCompareIds((prev) => prev.filter((cid) => cid !== id));
  };

  // Live sensor comparison series from streaming telemetry history
  const liveSensorChartData = useMemo(
    () =>
      telemetryHistory.slice(-80).map((s) => ({
        t: Number(s.sim_time_s.toFixed(1)),
        truth_alt: s.position.y,
        est_alt: s.state_estimation?.estimated_position.y ?? s.position.y,
        baro_alt: s.simulated_sensors?.barometer.altitude_m ?? s.position.y,
        truth_roll: s.attitude_deg.roll,
        est_roll: s.state_estimation?.estimated_attitude_deg.roll ?? s.attitude_deg.roll,
      })),
    [telemetryHistory]
  );

  // Overlaid comparison series for saved experiments
  const compareChartData = useMemo(() => {
    const selected = savedExperiments.filter((e) => compareIds.includes(e.id));
    if (selected.length === 0) return [];
    const baseSeries = selected[0].series;
    return baseSeries.map((pt, idx) => {
      const row: Record<string, number> = {
        time_s: Number(pt.time_s ?? idx * 0.04),
        setpoint: Number(pt.sp_alt_m ?? 6),
      };
      selected.forEach((exp) => {
        const match = exp.series[idx];
        if (match) row[`exp_${exp.id}`] = Number(match.actual_alt_m ?? 0);
      });
      return row;
    });
  }, [savedExperiments, compareIds]);

  const liveSnap = snapshot ?? arch?.simulation ?? null;
  const calc = arch?.calculation ?? null;
  const validation = arch?.validation ?? null;
  const simSensors = liveSnap?.simulated_sensors ?? null;
  const simEst = liveSnap?.state_estimation ?? null;

  const statusText = (s: 'PASS' | 'WARNING' | 'FAIL') =>
    s === 'PASS' ? (
      <span className="text-emerald-400 font-mono text-[11px] flex items-center gap-1 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> PASS
      </span>
    ) : s === 'WARNING' ? (
      <span className="text-amber-400 font-mono text-[11px] flex items-center gap-1 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> WARN
      </span>
    ) : (
      <span className="text-rose-400 font-mono text-[11px] flex items-center gap-1 whitespace-nowrap">
        <XCircle className="w-3.5 h-3.5 shrink-0" /> FAIL
      </span>
    );

  return (
    <div className="p-4 lg:p-6 space-y-5 max-w-[1720px] mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#168BFF]/25">
        <div>
          <h1 className="text-xl font-semibold text-white tracking-tight">
            Engineering &amp; Flight Control Systems Lab
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            6-DoF Newton-Euler Quaternion Dynamics · X/Plus Motor Mixer · 7-Loop Cascaded PID · Simulated EKF/Complementary Sensor Fusion
            <span className="text-amber-400/90 ml-2">
              · Research Simulation Only (Not a Certified Flight Controller · Hardware Interfaces Locked OFF)
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('simulator')}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#00E5FF] bg-[#0D1526] border border-[#00E5FF]/40 rounded-md hover:bg-[#168BFF]/15 transition-colors whitespace-nowrap"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Open 3D Simulator
          </button>
          <button
            type="button"
            onClick={loadArchitecture}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#0D1526] border border-[#1C2E4A] rounded-md hover:border-[#00E5FF]/50 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh State
          </button>
          <button
            type="button"
            onClick={() => handleSelectMode('EMERGENCY_STOP')}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 rounded-md hover:bg-rose-500 transition-colors whitespace-nowrap"
          >
            <OctagonAlert className="w-3.5 h-3.5" />
            Emergency Stop
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="bg-rose-950/50 border border-rose-500/40 rounded-lg px-4 py-2.5 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}
      {busyMsg && (
        <div className="bg-[#0D1526] border border-[#00E5FF]/40 rounded-lg px-4 py-2 text-xs text-[#00E5FF] font-mono">
          {busyMsg}
        </div>
      )}

      {/* LIVE ENGINEERING & CONTROL DASHBOARD STRIP (Section 11) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <div className="aero-panel rounded-lg p-3">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 block">
            Mass &amp; Peak TWR (Sim)
          </span>
          <div className="font-mono tabular-nums text-sm font-semibold text-white mt-1">
            {calc ? `${calc.mass_breakdown_g.total_takeoff_mass_kg.toFixed(2)} kg` : '—'}
            <span className="text-[#00E5FF] ml-2">
              {calc ? `TWR ${calc.thrust_to_weight_ratio_peak.toFixed(2)}` : ''}
            </span>
          </div>
          <span className="text-[11px] font-mono text-slate-400">
            {calc ? `${calc.max_thrust_total_n.toFixed(1)} N max · ${arch?.design.frame_type}-Frame` : ''}
          </span>
        </div>

        <div className="aero-panel rounded-lg p-3">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 block">
            Battery &amp; Est. Endurance
          </span>
          <div className="font-mono tabular-nums text-sm font-semibold text-white mt-1">
            {liveSnap ? `${liveSnap.battery_voltage_v.toFixed(2)} V` : '—'}
            <span className="text-emerald-400 ml-2">
              {liveSnap ? `${liveSnap.battery_percentage.toFixed(0)}%` : ''}
            </span>
          </div>
          <span className="text-[11px] font-mono text-slate-400">
            {calc ? `~${calc.estimated_flight_time_hover_min.toFixed(1)} min hover` : ''}
          </span>
        </div>

        <div className="aero-panel rounded-lg p-3">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 block">
            Altitude &amp; Attitude (Sim)
          </span>
          <div className="font-mono tabular-nums text-sm font-semibold text-white mt-1">
            {liveSnap ? `${liveSnap.position.y.toFixed(2)} m` : '—'}
          </div>
          <span className="text-[11px] font-mono tabular-nums text-slate-400">
            {liveSnap
              ? `R ${liveSnap.attitude_deg.roll.toFixed(1)}° · P ${liveSnap.attitude_deg.pitch.toFixed(1)}° · Y ${liveSnap.attitude_deg.yaw.toFixed(0)}°`
              : ''}
          </span>
        </div>

        <div className="aero-panel rounded-lg p-3">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 block">
            Flight Mode &amp; Sim Status
          </span>
          <div className="font-mono text-sm font-semibold text-[#00E5FF] mt-1 truncate">
            {liveSnap?.flight_mode ?? 'DISARMED'}
          </div>
          <span className="text-[11px] font-mono text-slate-400">
            {liveSnap?.armed ? '● Armed · 50 Hz RK4' : '○ Disarmed · Standby'}
          </span>
        </div>

        <div className="aero-panel rounded-lg p-3">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 block">
            PID &amp; Motor Saturation
          </span>
          <div className="font-mono tabular-nums text-sm font-semibold text-white mt-1">
            Sat {(liveSnap?.motor_saturation_pct ?? 0).toFixed(1)}%
          </div>
          <span className="text-[11px] font-mono text-slate-400">
            {liveSnap?.pid_status?.anti_windup_active
              ? `▲ Clamp: ${liveSnap.pid_status.saturated_axes.join(',')}`
              : '● 7 Loops Nominal'}
          </span>
        </div>

        <div className="aero-panel rounded-lg p-3">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 block">
            Simulated Sensor Fusion
          </span>
          <div className="font-mono tabular-nums text-sm font-semibold text-white mt-1">
            {simEst ? `${simEst.estimator_type.toUpperCase()} · ${simEst.rmse.position_m.toFixed(2)} m` : 'EKF Ready'}
          </div>
          <span className="text-[11px] font-mono text-slate-400">
            {simEst ? `Att RMSE ${simEst.rmse.attitude_deg.toFixed(2)}° · SIM` : 'Simulated IMU/GPS'}
          </span>
        </div>
      </div>

      {/* SECTION NAVIGATION TABS */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[#1C2E4A] pb-2">
        {[
          { id: 'modes-mixer' as TabId, label: 'Flight Modes, Mixer & Validation', icon: Compass },
          { id: 'pid-autotune' as TabId, label: '7-Loop PID & Auto-Tune', icon: Sliders },
          { id: 'sensors-ekf' as TabId, label: 'Simulated Sensors & EKF', icon: Radio },
          { id: 'stability-lab' as TabId, label: 'Stability Lab & Compare', icon: FlaskConical },
          { id: 'performance-math' as TabId, label: 'Battery, Performance & Math', icon: BookOpen },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/45'
                  : 'text-slate-300 bg-[#0D1526]/70 border border-[#1C2E4A] hover:text-white hover:border-[#168BFF]/40'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: FLIGHT MODES, 6-DoF QUATERNIONS, MOTOR MIXER & VALIDATION */}
      {activeTab === 'modes-mixer' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Left 7 Cols: 7 Flight Control Modes + Setpoints/Manual + Live Motor Mixing */}
          <div className="xl:col-span-7 space-y-5">
            {/* 7 Flight Control Modes */}
            <div className="aero-panel rounded-xl p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-white">Simulated Flight Control Modes (7 Modes)</h2>
                  <p className="text-xs text-slate-400">
                    Directly controls the live 50 Hz 6-DoF physics &amp; 3D Digital Twin state
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSendCommand('takeoff', { altitude_m: Math.max(4, spY) })}
                    className="px-2.5 py-1 text-xs font-semibold text-slate-950 bg-gradient-to-r from-[#00E5FF] to-[#168BFF] rounded hover:brightness-110 whitespace-nowrap"
                  >
                    Takeoff ({Math.max(4, spY)} m)
                  </button>
                  <button
                    type="button"
                    onClick={() => onSendCommand('land')}
                    className="px-2.5 py-1 text-xs text-amber-300 bg-[#070B16] border border-amber-500/40 rounded hover:bg-amber-500/10 whitespace-nowrap"
                  >
                    Land
                  </button>
                  <button
                    type="button"
                    onClick={() => onSendCommand('reset')}
                    className="px-2.5 py-1 text-xs text-slate-300 bg-[#070B16] border border-[#1C2E4A] rounded hover:border-[#00E5FF]/50 whitespace-nowrap"
                  >
                    Reset
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {FLIGHT_MODES.map((m) => {
                  const active = liveSnap?.flight_mode === m.id;
                  const isEmg = m.id === 'EMERGENCY_STOP';
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleSelectMode(m.id)}
                      className={`text-left p-2.5 rounded-lg border transition-all ${
                        active
                          ? isEmg
                            ? 'bg-rose-600/25 border-rose-400 text-rose-200'
                            : 'bg-[#168BFF]/20 border-[#00E5FF]/60 text-white'
                          : 'bg-[#070B16] border-[#1C2E4A] text-slate-300 hover:border-[#168BFF]/50'
                      }`}
                    >
                      <div className="text-xs font-semibold flex items-center justify-between">
                        <span>{m.label}</span>
                        {active && <span className="text-[10px] font-mono text-[#00E5FF]">ACTIVE</span>}
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1 leading-snug">{m.desc}</p>
                    </button>
                  );
                })}
              </div>

              {/* Setpoint vs Manual Pilot Controls */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[#1C2E4A]">
                {/* Autonomous ENU Setpoint */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-200">
                      ENU Setpoint (Alt / Pos / Waypoint Modes)
                    </span>
                    <button
                      type="button"
                      onClick={handleApplySetpoint}
                      className="px-2.5 py-1 text-[11px] font-semibold bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/40 rounded hover:bg-[#168BFF]/30 whitespace-nowrap"
                    >
                      Command Setpoint
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {[
                      { label: 'East X (m)', val: spX, set: setSpX, min: -40, max: 40, step: 1 },
                      { label: 'Altitude Y (m)', val: spY, set: setSpY, min: 1, max: 45, step: 1 },
                      { label: 'North Z (m)', val: spZ, set: setSpZ, min: -40, max: 40, step: 1 },
                      { label: 'Yaw (deg)', val: spYaw, set: setSpYaw, min: -180, max: 180, step: 5 },
                    ].map((c) => (
                      <label key={c.label} className="bg-[#070B16] border border-[#1C2E4A] rounded p-2">
                        <div className="flex justify-between text-[11px] text-slate-400">
                          <span>{c.label}</span>
                          <span className="font-mono tabular-nums text-[#00E5FF]">{c.val}</span>
                        </div>
                        <input
                          type="range"
                          min={c.min}
                          max={c.max}
                          step={c.step}
                          value={c.val}
                          onChange={(e) => c.set(Number(e.target.value))}
                          className="w-full mt-1"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                {/* Manual / Stabilize Stick Input */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-200">
                      Pilot Stick Inputs (Manual / Stabilize / Alt Hold)
                    </span>
                    <button
                      type="button"
                      onClick={() => handleApplyManual({ roll_cmd_deg: 0, pitch_cmd_deg: 0, yaw_rate_deg_s: 0 })}
                      className="px-2 py-1 text-[11px] text-slate-300 bg-[#070B16] border border-[#1C2E4A] rounded hover:border-[#00E5FF]/50 whitespace-nowrap"
                    >
                      Center Sticks
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <label className="bg-[#070B16] border border-[#1C2E4A] rounded p-2">
                      <div className="flex justify-between text-[11px] text-slate-400">
                        <span>Throttle</span>
                        <span className="font-mono tabular-nums text-[#00E5FF]">{Math.round(manualThrottle * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.02}
                        value={manualThrottle}
                        onChange={(e) => handleApplyManual({ throttle_norm: Number(e.target.value) })}
                        className="w-full mt-1"
                      />
                    </label>
                    <label className="bg-[#070B16] border border-[#1C2E4A] rounded p-2">
                      <div className="flex justify-between text-[11px] text-slate-400">
                        <span>Roll Cmd</span>
                        <span className="font-mono tabular-nums text-[#00E5FF]">{manualRoll}°</span>
                      </div>
                      <input
                        type="range"
                        min={-20}
                        max={20}
                        step={1}
                        value={manualRoll}
                        onChange={(e) => handleApplyManual({ roll_cmd_deg: Number(e.target.value) })}
                        className="w-full mt-1"
                      />
                    </label>
                    <label className="bg-[#070B16] border border-[#1C2E4A] rounded p-2">
                      <div className="flex justify-between text-[11px] text-slate-400">
                        <span>Pitch Cmd</span>
                        <span className="font-mono tabular-nums text-[#00E5FF]">{manualPitch}°</span>
                      </div>
                      <input
                        type="range"
                        min={-20}
                        max={20}
                        step={1}
                        value={manualPitch}
                        onChange={(e) => handleApplyManual({ pitch_cmd_deg: Number(e.target.value) })}
                        className="w-full mt-1"
                      />
                    </label>
                    <label className="bg-[#070B16] border border-[#1C2E4A] rounded p-2">
                      <div className="flex justify-between text-[11px] text-slate-400">
                        <span>Yaw Rate</span>
                        <span className="font-mono tabular-nums text-[#00E5FF]">{manualYawRate}°/s</span>
                      </div>
                      <input
                        type="range"
                        min={-60}
                        max={60}
                        step={5}
                        value={manualYawRate}
                        onChange={(e) => handleApplyManual({ yaw_rate_deg_s: Number(e.target.value) })}
                        className="w-full mt-1"
                      />
                    </label>
                  </div>
                </div>
              </div>
            </div>

            {/* Motor Mixing & Control Allocation Matrix */}
            <div className="aero-panel rounded-xl p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    Motor Mixing &amp; Control Allocation ({arch?.rigid_body.frame_type ?? 'X'}-Frame)
                  </h2>
                  <p className="text-xs text-slate-400">
                    Attitude-preserving thrust desaturation · L = {((arch?.rigid_body.arm_length_m ?? 0.225) * 1000).toFixed(0)} mm · k<sub>m</sub> = {arch?.rigid_body.torque_to_thrust_ratio_m ?? 0.018} m
                  </p>
                </div>
                <select
                  value={JSON.stringify(arch?.rigid_body.motor_order ?? [1, 2, 3, 4])}
                  onChange={(e) => handleMotorOrderChange(JSON.parse(e.target.value))}
                  aria-label="Motor numbering configuration"
                  className="bg-[#070B16] border border-[#1C2E4A] rounded px-2.5 py-1.5 text-xs font-mono text-slate-200"
                >
                  {MOTOR_ORDER_PRESETS.map((p) => (
                    <option key={p.label} value={JSON.stringify(p.order)}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs font-mono tabular-nums">
                  <thead>
                    <tr className="text-[10px] uppercase tracking-wider text-slate-400 border-b border-[#1C2E4A]">
                      <th className="py-2 text-left">Motor</th>
                      <th className="py-2 text-left">Body [x, z] m</th>
                      <th className="py-2 text-left">Spin</th>
                      <th className="py-2 text-right">Thrust</th>
                      <th className="py-2 text-right">Roll</th>
                      <th className="py-2 text-right">Pitch</th>
                      <th className="py-2 text-right">Yaw</th>
                      <th className="py-2 text-right">Live Output</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#17243B]">
                    {(arch?.mixing_matrix ?? []).map((row, idx) => {
                      const thrustN = liveSnap?.motor_thrust_n[idx] ?? 0;
                      const rpm = liveSnap?.motor_rpm[idx] ?? 0;
                      const norm = (liveSnap?.motor_commands_norm?.[idx] ?? 0) * 100;
                      return (
                        <tr key={row.physical_slot} className="hover:bg-[#101C34]/40">
                          <td className="py-2 font-semibold text-[#00E5FF]">{row.motor_label}</td>
                          <td className="py-2 text-slate-300">
                            [{row.position_body_m[0].toFixed(3)}, {row.position_body_m[1].toFixed(3)}]
                          </td>
                          <td className="py-2">
                            <span className={row.spin_dir === 'CCW' ? 'text-cyan-300' : 'text-amber-300'}>
                              {row.spin_dir}
                            </span>
                          </td>
                          <td className="py-2 text-right text-slate-200">{row.thrust_coeff.toFixed(2)}</td>
                          <td className="py-2 text-right text-slate-200">{row.roll_coeff.toFixed(2)}</td>
                          <td className="py-2 text-right text-slate-200">{row.pitch_coeff.toFixed(2)}</td>
                          <td className="py-2 text-right text-slate-200">{row.yaw_coeff.toFixed(2)}</td>
                          <td className="py-2 text-right">
                            <div className="flex items-center justify-end gap-2">
                              <div className="w-16 h-1.5 bg-[#070B16] rounded overflow-hidden border border-[#1C2E4A]">
                                <div
                                  className={`h-full ${norm > 92 ? 'bg-amber-400' : 'bg-[#00E5FF]'}`}
                                  style={{ width: `${Math.min(100, norm)}%` }}
                                />
                              </div>
                              <span className="text-slate-100 w-24 text-right">
                                {thrustN.toFixed(1)}N · {rpm}
                              </span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Environmental Air Density & Gravity Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[#1C2E4A] items-end text-xs">
                <label className="block">
                  <div className="flex justify-between text-slate-400 mb-1">
                    <span>Air Density ρ (kg/m³)</span>
                    <span className="font-mono text-[#00E5FF]">{airDensity.toFixed(3)}</span>
                  </div>
                  <input
                    type="range"
                    min={0.7}
                    max={1.5}
                    step={0.025}
                    value={airDensity}
                    onChange={(e) => setAirDensity(Number(e.target.value))}
                    className="w-full"
                  />
                </label>
                <label className="block">
                  <div className="flex justify-between text-slate-400 mb-1">
                    <span>Gravity g (m/s²)</span>
                    <span className="font-mono text-[#00E5FF]">{gravity.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min={3.71}
                    max={12.0}
                    step={0.1}
                    value={gravity}
                    onChange={(e) => setGravity(Number(e.target.value))}
                    className="w-full"
                  />
                </label>
                <button
                  type="button"
                  onClick={handleApplyEnvironment}
                  className="px-3 py-2 text-xs font-medium text-slate-100 bg-[#070B16] border border-[#1C2E4A] rounded-md hover:border-[#00E5FF]/50 whitespace-nowrap"
                >
                  Apply Environment to 6-DoF
                </button>
              </div>
            </div>
          </div>

          {/* Right 5 Cols: 6-DoF Quaternion Telemetry + Automated Validation Suite */}
          <div className="xl:col-span-5 space-y-5">
            {/* Live 6-DoF Rigid-Body State (Quaternion + Torques) */}
            <div className="aero-panel rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">Live 6-DoF Rigid-Body Kinematics</h2>
                <span className="text-[11px] font-mono text-[#00E5FF]">ENU / Body Frame</span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
                <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-2.5">
                  <span className="text-[10px] font-sans text-slate-400 block">Unit Quaternion [w, x, y, z]</span>
                  <span className="text-slate-100">
                    {liveSnap?.quaternion
                      ? `${liveSnap.quaternion.w.toFixed(3)}, ${liveSnap.quaternion.x.toFixed(3)}, ${liveSnap.quaternion.y.toFixed(3)}, ${liveSnap.quaternion.z.toFixed(3)}`
                      : '1.000, 0.000, 0.000, 0.000'}
                  </span>
                </div>
                <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-2.5">
                  <span className="text-[10px] font-sans text-slate-400 block">Position ENU [X, Y, Z] m</span>
                  <span className="text-slate-100">
                    {liveSnap
                      ? `${liveSnap.position.x.toFixed(2)}, ${liveSnap.position.y.toFixed(2)}, ${liveSnap.position.z.toFixed(2)}`
                      : '0.00, 0.00, 0.00'}
                  </span>
                </div>
                <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-2.5">
                  <span className="text-[10px] font-sans text-slate-400 block">Angular Vel [p, q, r] °/s</span>
                  <span className="text-slate-100">
                    {liveSnap
                      ? `${liveSnap.angular_velocity_deg_s.p.toFixed(1)}, ${liveSnap.angular_velocity_deg_s.q.toFixed(1)}, ${liveSnap.angular_velocity_deg_s.r.toFixed(1)}`
                      : '0.0, 0.0, 0.0'}
                  </span>
                </div>
                <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-2.5">
                  <span className="text-[10px] font-sans text-slate-400 block">Angular Accel [αp, αq, αr] °/s²</span>
                  <span className="text-slate-100">
                    {liveSnap?.angular_acceleration_deg_s2
                      ? `${liveSnap.angular_acceleration_deg_s2.dp.toFixed(1)}, ${liveSnap.angular_acceleration_deg_s2.dq.toFixed(1)}, ${liveSnap.angular_acceleration_deg_s2.dr.toFixed(1)}`
                      : '0.0, 0.0, 0.0'}
                  </span>
                </div>
                <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-2.5">
                  <span className="text-[10px] font-sans text-slate-400 block">Body Torques [τr, τp, τy] N·m</span>
                  <span className="text-[#00E5FF]">
                    {liveSnap?.body_torques_nm
                      ? `${liveSnap.body_torques_nm.roll.toFixed(3)}, ${liveSnap.body_torques_nm.pitch.toFixed(3)}, ${liveSnap.body_torques_nm.yaw.toFixed(3)}`
                      : '0.000, 0.000, 0.000'}
                  </span>
                </div>
                <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-2.5">
                  <span className="text-[10px] font-sans text-slate-400 block">Inertia [Ixx, Iyy, Izz] kg·m²</span>
                  <span className="text-slate-100">
                    {arch
                      ? `${arch.rigid_body.ixx.toFixed(4)}, ${arch.rigid_body.iyy.toFixed(4)}, ${arch.rigid_body.izz.toFixed(4)}`
                      : '—'}
                  </span>
                </div>
              </div>
            </div>

            {/* Automated Engineering Validation Suite */}
            <div className="aero-panel rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-[#00E5FF]" />
                  <h2 className="text-sm font-semibold text-white">Automated Engineering Validation</h2>
                </div>
                {validation && (
                  <span
                    className={`font-mono text-xs font-semibold ${
                      validation.overall_status === 'PASS'
                        ? 'text-emerald-400'
                        : validation.overall_status === 'WARNINGS'
                        ? 'text-amber-400'
                        : 'text-rose-400'
                    }`}
                  >
                    {validation.passed_count} PASS · {validation.warning_count} WARN · {validation.failed_count} FAIL
                  </span>
                )}
              </div>

              <div className="space-y-2">
                {(validation?.checks ?? []).map((chk) => (
                  <div
                    key={chk.id}
                    className="bg-[#070B16] border border-[#1C2E4A] rounded-lg p-2.5 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-slate-200">{chk.category}</div>
                      <p className="text-[11px] text-slate-400 mt-0.5">{chk.message}</p>
                      <div className="text-[10px] font-mono text-slate-500 mt-1">
                        Measured: <span className="text-slate-300">{chk.measured_value}</span> · Limit: {chk.threshold}
                      </div>
                    </div>
                    {statusText(chk.status)}
                  </div>
                ))}
              </div>
              {validation?.disclaimer && (
                <p className="text-[11px] text-slate-500 pt-1 border-t border-[#1C2E4A]">
                  {validation.disclaimer}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: 7-LOOP PID CONTROLLER & PHYSICS-BASED AUTO-TUNER */}
      {activeTab === 'pid-autotune' && pidDraft && (
        <div className="space-y-5">
          <div className="aero-panel rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  7-Loop Cascaded PID Flight Controller (Derivative LPF + Conditional Anti-Windup)
                </h2>
                <p className="text-xs text-slate-400 mt-0.5 font-mono">
                  u(t) = Kp·e(t) + Ki·∫e(t)dt + Kd·d_LPF(e(t))/dt · Anti-Windup:{' '}
                  <span className={liveSnap?.pid_status?.anti_windup_active ? 'text-amber-400' : 'text-emerald-400'}>
                    {liveSnap?.pid_status?.anti_windup_active
                      ? `Clamping (${liveSnap.pid_status.saturated_axes.join(', ')})`
                      : 'Nominal'}
                  </span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(['conservative', 'nominal', 'aggressive'] as const).map((prof) => (
                  <button
                    key={prof}
                    type="button"
                    onClick={() => handleAutoTune(prof)}
                    className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium capitalize text-slate-200 bg-[#070B16] border border-[#1C2E4A] rounded-md hover:border-[#00E5FF]/50 whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#00E5FF]" />
                    Auto-Tune ({prof})
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => onSendCommand('reset_pid')}
                  className="flex items-center gap-1 px-3 py-1.5 text-xs text-slate-300 bg-[#070B16] border border-[#1C2E4A] rounded-md hover:border-[#00E5FF]/50 whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset Integrators
                </button>
                <button
                  type="button"
                  onClick={handleApplyPidLive}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-950 bg-gradient-to-r from-[#00E5FF] to-[#168BFF] rounded-md hover:brightness-110 whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  Apply Live to 3D Twin
                </button>
              </div>
            </div>

            {/* Derivative Low-Pass Filter Slider */}
            <div className="bg-[#070B16] border border-[#1C2E4A] rounded-lg p-3 flex flex-wrap items-center justify-between gap-4">
              <div>
                <span className="text-xs font-semibold text-slate-200 block">
                  Derivative Low-Pass Filter Smoothing (α)
                </span>
                <span className="text-[11px] text-slate-400">
                  Suppresses IMU differentiation noise: d_f[k] = α·d_raw[k] + (1 − α)·d_f[k−1]
                </span>
              </div>
              <div className="flex items-center gap-3 min-w-[240px]">
                <input
                  type="range"
                  min={0.15}
                  max={0.95}
                  step={0.01}
                  value={pidDraft.derivative_filter_alpha}
                  onChange={(e) =>
                    setPidDraft({ ...pidDraft, derivative_filter_alpha: Number(e.target.value) })
                  }
                  className="flex-1"
                />
                <span className="font-mono tabular-nums text-xs text-[#00E5FF] w-12 text-right">
                  {pidDraft.derivative_filter_alpha.toFixed(2)}
                </span>
              </div>
            </div>

            {/* 7 Independent PID Loop Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
              {(
                [
                  { key: 'roll', title: '1. Roll Angle (φ)', unit: 'rad → N·m' },
                  { key: 'pitch', title: '2. Pitch Angle (θ)', unit: 'rad → N·m' },
                  { key: 'yaw', title: '3. Yaw Angle (ψ)', unit: 'rad → N·m' },
                  { key: 'altitude', title: '4. Altitude (Y)', unit: 'm → m/s²' },
                  { key: 'vertical_velocity', title: '5. Vertical Velocity (Vy)', unit: 'm/s → trim' },
                  { key: 'position', title: '6. Horizontal Position (X, Z)', unit: 'm → tilt rad' },
                  { key: 'angular_rate', title: '7. Angular Rate (p, q, r)', unit: 'rad/s → N·m' },
                ] as const
              ).map((loop) => {
                const g = pidDraft[loop.key];
                const updateAxis = (field: 'kp' | 'ki' | 'kd', val: number) =>
                  setPidDraft({
                    ...pidDraft,
                    [loop.key]: { ...g, [field]: Math.max(0, val) },
                  });

                return (
                  <div key={loop.key} className="bg-[#070B16] border border-[#1C2E4A] rounded-lg p-3 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-white">{loop.title}</span>
                      <span className="text-[10px] font-mono text-slate-500">{loop.unit}</span>
                    </div>
                    {(['kp', 'ki', 'kd'] as const).map((k) => (
                      <label key={k} className="block text-[11px]">
                        <div className="flex justify-between text-slate-400">
                          <span className="uppercase font-mono">{k}</span>
                          <span className="font-mono tabular-nums text-[#00E5FF]">{g[k].toFixed(2)}</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={k === 'ki' ? 4 : 12}
                          step={0.05}
                          value={g[k]}
                          onChange={(e) => updateAxis(k, Number(e.target.value))}
                          className="w-full mt-0.5"
                        />
                      </label>
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: SIMULATED SENSORS & EKF / COMPLEMENTARY STATE ESTIMATION */}
      {activeTab === 'sensors-ekf' && sensorDraft && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Left 5 Cols: Noise/Bias/Delay Config + Live Simulated Sensor Readouts */}
          <div className="xl:col-span-5 space-y-5">
            <div className="aero-panel rounded-xl p-4 space-y-3.5">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-white">State Estimator &amp; Sensor Noise Model</h2>
                  <p className="text-xs text-amber-400/90 mt-0.5">
                    SIMULATED SENSORS — Synthetic Gaussian noise, bias &amp; GPS transport delay
                  </p>
                </div>
              </div>

              {/* Estimator Switcher */}
              <div className="grid grid-cols-2 gap-2">
                {(['ekf', 'complementary'] as const).map((est) => (
                  <button
                    key={est}
                    type="button"
                    onClick={() => handleApplySensorConfig({ estimator_type: est })}
                    className={`py-2 px-3 rounded-lg border text-xs font-semibold transition-colors ${
                      sensorDraft.estimator_type === est
                        ? 'bg-[#168BFF]/20 border-[#00E5FF]/60 text-[#00E5FF]'
                        : 'bg-[#070B16] border-[#1C2E4A] text-slate-300 hover:border-[#168BFF]/50'
                    }`}
                  >
                    {est === 'ekf' ? 'Extended Kalman Filter (EKF)' : 'Complementary Filter'}
                  </button>
                ))}
              </div>

              {/* Configurable Noise, Bias, Rate, Delay Sliders */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                {[
                  { key: 'accel_noise_std', label: 'Accel Noise σ (m/s²)', min: 0, max: 1.0, step: 0.02 },
                  { key: 'accel_bias', label: 'Accel Bias (m/s²)', min: -0.5, max: 0.5, step: 0.02 },
                  { key: 'gyro_noise_std', label: 'Gyro Noise σ (rad/s)', min: 0, max: 0.12, step: 0.004 },
                  { key: 'gyro_bias', label: 'Gyro Bias (rad/s)', min: -0.05, max: 0.05, step: 0.002 },
                  { key: 'baro_noise_std_m', label: 'Baro Noise σ (m)', min: 0, max: 1.2, step: 0.02 },
                  { key: 'gps_noise_std_m', label: 'GPS Noise σ (m)', min: 0, max: 4.0, step: 0.05 },
                  { key: 'gps_rate_hz', label: 'GPS Update Rate (Hz)', min: 1, max: 20, step: 1 },
                  { key: 'gps_delay_ms', label: 'GPS Transport Delay (ms)', min: 0, max: 400, step: 10 },
                ].map((s) => {
                  const val = Number(sensorDraft[s.key as keyof typeof sensorDraft] ?? 0);
                  return (
                    <label key={s.key} className="bg-[#070B16] border border-[#1C2E4A] rounded p-2">
                      <div className="flex justify-between text-[11px] text-slate-400">
                        <span>{s.label}</span>
                        <span className="font-mono tabular-nums text-[#00E5FF]">
                          {s.step < 0.01 ? val.toFixed(3) : s.step >= 1 ? val.toFixed(0) : val.toFixed(2)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={s.min}
                        max={s.max}
                        step={s.step}
                        value={val}
                        onChange={(e) =>
                          setSensorDraft({ ...sensorDraft, [s.key]: Number(e.target.value) })
                        }
                        className="w-full mt-1"
                      />
                    </label>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => handleApplySensorConfig()}
                className="w-full py-2 text-xs font-semibold text-slate-950 bg-gradient-to-r from-[#00E5FF] to-[#168BFF] rounded-md hover:brightness-110"
              >
                Update Live Simulated Sensor Suite
              </button>
            </div>

            {/* Live Simulated Raw Sensor Readouts */}
            <div className="aero-panel rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Live Simulated Sensor Telemetry (SIMULATED)
                </h3>
                <span className="text-[11px] font-mono text-emerald-400">
                  {simSensors?.sensor_health.imu ?? 'NOMINAL'} / GPS {simSensors?.sensor_health.gps ?? 'NOMINAL'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono tabular-nums">
                <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-2.5">
                  <span className="text-[10px] font-sans text-slate-400 block">IMU Accelerometer (m/s²)</span>
                  <span className="text-slate-100">
                    {simSensors
                      ? `${simSensors.accelerometer_m_s2.x.toFixed(2)}, ${simSensors.accelerometer_m_s2.y.toFixed(2)}, ${simSensors.accelerometer_m_s2.z.toFixed(2)}`
                      : '0.00, 9.81, 0.00'}
                  </span>
                </div>
                <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-2.5">
                  <span className="text-[10px] font-sans text-slate-400 block">IMU Gyroscope (rad/s)</span>
                  <span className="text-slate-100">
                    {simSensors
                      ? `${simSensors.gyroscope_rad_s.p.toFixed(3)}, ${simSensors.gyroscope_rad_s.q.toFixed(3)}, ${simSensors.gyroscope_rad_s.r.toFixed(3)}`
                      : '0.000, 0.000, 0.000'}
                  </span>
                </div>
                <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-2.5">
                  <span className="text-[10px] font-sans text-slate-400 block">Barometer &amp; Magnetometer (µT)</span>
                  <span className="text-[#00E5FF]">
                    {simSensors
                      ? `${simSensors.barometer.altitude_m.toFixed(2)} m · ${simSensors.barometer.pressure_hpa.toFixed(1)} hPa · Bz ${simSensors.magnetometer_ut.z.toFixed(1)}`
                      : '—'}
                  </span>
                </div>
                <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-2.5">
                  <span className="text-[10px] font-sans text-slate-400 block">
                    Delayed GPS ({simSensors?.gps_enu_m.rate_hz ?? 10} Hz · {simSensors?.gps_enu_m.delay_ms ?? 80} ms)
                  </span>
                  <span className="text-slate-100">
                    {simSensors
                      ? `X ${simSensors.gps_enu_m.x.toFixed(2)} · Y ${simSensors.gps_enu_m.y.toFixed(2)} · Z ${simSensors.gps_enu_m.z.toFixed(2)}`
                      : '—'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Right 7 Cols: Live Ground Truth vs Estimated Charts & RMSE Comparison */}
          <div className="xl:col-span-7 space-y-5">
            <div className="aero-panel rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    Ground Truth vs {simEst?.estimator_type.toUpperCase() ?? 'EKF'} State Estimation (Live Stream)
                  </h2>
                  <p className="text-xs text-slate-400">
                    Takeoff or maneuver in the 3D Simulator to observe real-time sensor fusion tracking &amp; lag
                  </p>
                </div>
                {simEst && (
                  <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
                    <span className="text-[#00E5FF]">Pos RMSE: {simEst.rmse.position_m.toFixed(3)} m</span>
                    <span className="text-amber-300">Att RMSE: {simEst.rmse.attitude_deg.toFixed(2)}°</span>
                    <span className="text-slate-400">Tr(P): {simEst.ekf_covariance_trace.toFixed(3)}</span>
                  </div>
                )}
              </div>

              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={liveSensorChartData}>
                    <CartesianGrid stroke="#17243B" strokeDasharray="3 3" />
                    <XAxis dataKey="t" stroke="#64748b" tick={{ fontSize: 10 }} />
                    <YAxis stroke="#64748b" tick={{ fontSize: 10 }} unit=" m" />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#0A1326', borderColor: '#1C2E4A', fontSize: 11 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line type="monotone" dataKey="truth_alt" name="Ground Truth Alt (m)" stroke="#00E5FF" dot={false} strokeWidth={2} isAnimationActive={false} />
                    <Line type="monotone" dataKey="est_alt" name="Estimated Alt (m)" stroke="#10b981" dot={false} strokeWidth={2} isAnimationActive={false} />
                    <Line type="monotone" dataKey="baro_alt" name="Simulated Baro (m)" stroke="#f59e0b" dot={false} strokeWidth={1} strokeDasharray="3 3" isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>

              <div className="h-48 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={liveSensorChartData}>
                    <CartesianGrid stroke="#17243B" strokeDasharray="3 3" />
                    <XAxis dataKey="t" stroke="#64748b" tick={{ fontSize: 10 }} />
                    <YAxis stroke="#64748b" tick={{ fontSize: 10 }} unit="°" />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#0A1326', borderColor: '#1C2E4A', fontSize: 11 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line type="monotone" dataKey="truth_roll" name="Ground Truth Roll (°)" stroke="#168BFF" dot={false} strokeWidth={2} isAnimationActive={false} />
                    <Line type="monotone" dataKey="est_roll" name="Estimated Roll (°)" stroke="#f43f5e" dot={false} strokeWidth={1.8} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>

              {/* Instantaneous Ground Truth vs Estimated Table */}
              {liveSnap && simEst && (
                <div className="overflow-x-auto pt-2 border-t border-[#1C2E4A]">
                  <table className="w-full text-xs font-mono tabular-nums">
                    <thead>
                      <tr className="text-[10px] uppercase text-slate-400 border-b border-[#1C2E4A]">
                        <th className="py-1.5 text-left">State Variable</th>
                        <th className="py-1.5 text-right">Ground Truth (Sim)</th>
                        <th className="py-1.5 text-right">Estimated ({simEst.estimator_type.toUpperCase()})</th>
                        <th className="py-1.5 text-right">Instant Error</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#17243B]">
                      <tr>
                        <td className="py-1.5 text-slate-300">Altitude Y (m)</td>
                        <td className="py-1.5 text-right text-white">{liveSnap.position.y.toFixed(3)}</td>
                        <td className="py-1.5 text-right text-emerald-300">{simEst.estimated_position.y.toFixed(3)}</td>
                        <td className="py-1.5 text-right text-amber-300">
                          {Math.abs(liveSnap.position.y - simEst.estimated_position.y).toFixed(3)} m
                        </td>
                      </tr>
                      <tr>
                        <td className="py-1.5 text-slate-300">East Position X (m)</td>
                        <td className="py-1.5 text-right text-white">{liveSnap.position.x.toFixed(3)}</td>
                        <td className="py-1.5 text-right text-emerald-300">{simEst.estimated_position.x.toFixed(3)}</td>
                        <td className="py-1.5 text-right text-amber-300">
                          {Math.abs(liveSnap.position.x - simEst.estimated_position.x).toFixed(3)} m
                        </td>
                      </tr>
                      <tr>
                        <td className="py-1.5 text-slate-300">Roll Angle φ (°)</td>
                        <td className="py-1.5 text-right text-white">{liveSnap.attitude_deg.roll.toFixed(2)}°</td>
                        <td className="py-1.5 text-right text-emerald-300">{simEst.estimated_attitude_deg.roll.toFixed(2)}°</td>
                        <td className="py-1.5 text-right text-amber-300">
                          {Math.abs(liveSnap.attitude_deg.roll - simEst.estimated_attitude_deg.roll).toFixed(2)}°
                        </td>
                      </tr>
                      <tr>
                        <td className="py-1.5 text-slate-300">Pitch Angle θ (°)</td>
                        <td className="py-1.5 text-right text-white">{liveSnap.attitude_deg.pitch.toFixed(2)}°</td>
                        <td className="py-1.5 text-right text-emerald-300">{simEst.estimated_attitude_deg.pitch.toFixed(2)}°</td>
                        <td className="py-1.5 text-right text-amber-300">
                          {Math.abs(liveSnap.attitude_deg.pitch - simEst.estimated_attitude_deg.pitch).toFixed(2)}°
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: FLIGHT STABILITY & CONTROL RESEARCH LAB + SAVED EXPERIMENT COMPARISON */}
      {activeTab === 'stability-lab' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            {/* Experiment Parameter Bench */}
            <div className="xl:col-span-4 aero-panel rounded-xl p-4 space-y-3">
              <h2 className="text-sm font-semibold text-white">Stability Experiment Configuration</h2>
              <label className="block text-xs">
                <span className="text-slate-400">Experiment Label</span>
                <input
                  type="text"
                  value={expName}
                  onChange={(e) => setExpName(e.target.value)}
                  className="w-full mt-1 bg-[#070B16] border border-[#1C2E4A] rounded px-2.5 py-1.5 text-xs text-white"
                />
              </label>

              <div className="grid grid-cols-2 gap-2 text-xs">
                {[
                  { label: 'Total Mass (kg)', val: expMassKg, set: setExpMassKg, min: 0.6, max: 6.0, step: 0.05 },
                  { label: 'Payload (g)', val: expPayloadG, set: setExpPayloadG, min: 0, max: 2000, step: 50 },
                  { label: 'Max Thrust/Motor (N)', val: expMaxThrustN, set: setExpMaxThrustN, min: 6, max: 35, step: 0.5 },
                  { label: 'Battery Voltage (V)', val: expBattV, set: setExpBattV, min: 11.1, max: 22.2, step: 3.7 },
                  { label: 'Wind Wx (m/s)', val: expWindX, set: setExpWindX, min: -10, max: 10, step: 0.5 },
                  { label: 'Wind Wz (m/s)', val: expWindZ, set: setExpWindZ, min: -10, max: 10, step: 0.5 },
                  { label: 'Roll/Pitch Kp', val: expRollKp, set: setExpRollKp, min: 1.0, max: 11.0, step: 0.2 },
                  { label: 'Altitude Kp', val: expAltKp, set: setExpAltKp, min: 1.0, max: 11.0, step: 0.2 },
                  { label: 'Step Target Alt (m)', val: expStepY, set: setExpStepY, min: 2, max: 20, step: 1 },
                  { label: 'Step Target X (m)', val: expStepX, set: setExpStepX, min: -10, max: 10, step: 1 },
                ].map((item) => (
                  <label key={item.label} className="bg-[#070B16] border border-[#1C2E4A] rounded p-2">
                    <div className="flex justify-between text-[11px] text-slate-400">
                      <span className="truncate">{item.label}</span>
                      <span className="font-mono tabular-nums text-[#00E5FF]">{item.val}</span>
                    </div>
                    <input
                      type="range"
                      min={item.min}
                      max={item.max}
                      step={item.step}
                      value={item.val}
                      onChange={(e) => item.set(Number(e.target.value))}
                      className="w-full mt-1"
                    />
                  </label>
                ))}
              </div>

              <div className="flex items-center justify-between gap-2 text-xs pt-1">
                <span className="text-slate-400">Estimator</span>
                <div className="flex gap-1.5">
                  {(['ekf', 'complementary'] as const).map((est) => (
                    <button
                      key={est}
                      type="button"
                      onClick={() => setExpEstimator(est)}
                      className={`px-2.5 py-1 rounded text-[11px] font-mono uppercase border ${
                        expEstimator === est
                          ? 'bg-[#168BFF]/20 border-[#00E5FF]/60 text-[#00E5FF]'
                          : 'bg-[#070B16] border-[#1C2E4A] text-slate-400'
                      }`}
                    >
                      {est}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => handleRunExperiment(false)}
                  className="flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-slate-100 bg-[#070B16] border border-[#00E5FF]/50 rounded-md hover:bg-[#168BFF]/20"
                >
                  <Play className="w-3.5 h-3.5" />
                  Run Trial
                </button>
                <button
                  type="button"
                  onClick={() => handleRunExperiment(true)}
                  className="flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-slate-950 bg-gradient-to-r from-[#00E5FF] to-[#168BFF] rounded-md hover:brightness-110"
                >
                  <Save className="w-3.5 h-3.5" />
                  Run &amp; Save
                </button>
              </div>
            </div>

            {/* Experiment Charts & Quantitative Step Metrics */}
            <div className="xl:col-span-8 aero-panel rounded-xl p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    {expResult ? `Closed-Loop Response: ${expResult.name}` : 'Run a Closed-Loop Stability Experiment'}
                  </h2>
                  <p className="text-xs text-slate-400">
                    Evaluates Rise Time, Settling Time, Overshoot, Steady-State Error, Control Effort &amp; Estimator RMSE
                  </p>
                </div>
                {expResult && (
                  <span className="font-mono text-xs text-[#00E5FF]">
                    TWR {expResult.summary.twr_peak.toFixed(2)} · {expResult.estimator_type.toUpperCase()} · SIMULATED
                  </span>
                )}
              </div>

              {expResult ? (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2 text-xs font-mono tabular-nums">
                    {[
                      { k: 'Rise Time (Alt)', v: expResult.summary.rise_time_alt_s !== null ? `${expResult.summary.rise_time_alt_s} s` : '—' },
                      { k: 'Settling Time', v: expResult.summary.settling_time_alt_s !== null ? `${expResult.summary.settling_time_alt_s} s` : 'Unsettled' },
                      { k: 'Overshoot', v: `${expResult.summary.overshoot_alt_pct}%` },
                      { k: 'Steady-State Err', v: `${expResult.summary.steady_state_error_alt_m} m` },
                      { k: 'Pos / Att RMSE', v: `${expResult.summary.position_rmse_m} m / ${expResult.summary.attitude_rmse_deg}°` },
                      { k: 'RMS Effort', v: `${expResult.summary.rms_control_effort_n} N` },
                      { k: 'Peak Saturation', v: `${expResult.summary.peak_saturation_pct}%` },
                      { k: 'Est. Pos RMSE', v: `${expResult.summary.estimation_pos_rmse_m} m` },
                      { k: 'Est. Att RMSE', v: `${expResult.summary.estimation_att_rmse_deg}°` },
                      { k: 'Energy Used', v: `${expResult.summary.energy_used_wh} Wh` },
                    ].map((m) => (
                      <div key={m.k} className="bg-[#070B16] border border-[#1C2E4A] rounded p-2">
                        <span className="text-[10px] font-sans text-slate-400 block">{m.k}</span>
                        <span className="text-slate-100 font-semibold">{m.v}</span>
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="h-56">
                      <p className="text-[11px] font-mono text-slate-400 mb-1">Setpoint vs Actual vs Estimated Altitude (m)</p>
                      <ResponsiveContainer width="100%" height="90%">
                        <LineChart data={expResult.series}>
                          <CartesianGrid stroke="#17243B" strokeDasharray="3 3" />
                          <XAxis dataKey="time_s" stroke="#64748b" tick={{ fontSize: 10 }} unit="s" />
                          <YAxis stroke="#64748b" tick={{ fontSize: 10 }} />
                          <Tooltip contentStyle={{ backgroundColor: '#0A1326', borderColor: '#1C2E4A', fontSize: 11 }} />
                          <Legend wrapperStyle={{ fontSize: 10 }} />
                          <Line type="stepAfter" dataKey="sp_alt_m" name="Setpoint" stroke="#94a3b8" strokeDasharray="4 4" dot={false} isAnimationActive={false} />
                          <Line type="monotone" dataKey="actual_alt_m" name="Actual Truth" stroke="#00E5FF" strokeWidth={2} dot={false} isAnimationActive={false} />
                          <Line type="monotone" dataKey="est_alt_m" name="Estimated" stroke="#10b981" strokeWidth={1.6} dot={false} isAnimationActive={false} />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="h-56">
                      <p className="text-[11px] font-mono text-slate-400 mb-1">Position Error (m), Effort (N) &amp; Saturation (%)</p>
                      <ResponsiveContainer width="100%" height="90%">
                        <LineChart data={expResult.series}>
                          <CartesianGrid stroke="#17243B" strokeDasharray="3 3" />
                          <XAxis dataKey="time_s" stroke="#64748b" tick={{ fontSize: 10 }} unit="s" />
                          <YAxis stroke="#64748b" tick={{ fontSize: 10 }} />
                          <Tooltip contentStyle={{ backgroundColor: '#0A1326', borderColor: '#1C2E4A', fontSize: 11 }} />
                          <Legend wrapperStyle={{ fontSize: 10 }} />
                          <Line type="monotone" dataKey="pos_error_m" name="Pos Err (m)" stroke="#f59e0b" strokeWidth={1.8} dot={false} isAnimationActive={false} />
                          <Line type="monotone" dataKey="control_effort_n" name="Thrust (N)" stroke="#168BFF" strokeWidth={1.6} dot={false} isAnimationActive={false} />
                          <Line type="monotone" dataKey="saturation_pct" name="Sat (%)" stroke="#f43f5e" strokeWidth={1.4} dot={false} isAnimationActive={false} />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </>
              ) : (
                <div className="h-64 flex flex-col items-center justify-center text-center border border-dashed border-[#1C2E4A] rounded-lg p-6">
                  <FlaskConical className="w-8 h-8 text-[#168BFF] mb-2" />
                  <p className="text-sm text-slate-200 font-medium">Ready to Benchmark Stability &amp; Disturbance Rejection</p>
                  <p className="text-xs text-slate-400 mt-1 max-w-md">
                    Adjust mass, payload, wind, motor thrust, or PID gains on the left, then click Run Trial or Run &amp; Save to compare runs in SQLite.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Saved Experiments Side-by-Side Comparison */}
          <div className="aero-panel rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-white">Saved Experiments &amp; Side-by-Side Comparison</h2>
                <p className="text-xs text-slate-400">
                  Select up to 3 saved runs to overlay altitude step tracking and compare stability metrics
                </p>
              </div>
              <span className="font-mono text-xs text-slate-400">{savedExperiments.length} saved in SQLite</span>
            </div>

            {savedExperiments.length > 0 ? (
              <>
                {compareChartData.length > 0 && (
                  <div className="h-52 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={compareChartData}>
                        <CartesianGrid stroke="#17243B" strokeDasharray="3 3" />
                        <XAxis dataKey="time_s" stroke="#64748b" tick={{ fontSize: 10 }} unit="s" />
                        <YAxis stroke="#64748b" tick={{ fontSize: 10 }} unit="m" />
                        <Tooltip contentStyle={{ backgroundColor: '#0A1326', borderColor: '#1C2E4A', fontSize: 11 }} />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <Line type="stepAfter" dataKey="setpoint" name="Setpoint" stroke="#64748b" strokeDasharray="4 4" dot={false} isAnimationActive={false} />
                        {savedExperiments
                          .filter((e) => compareIds.includes(e.id))
                          .map((exp, idx) => (
                            <Line
                              key={exp.id}
                              type="monotone"
                              dataKey={`exp_${exp.id}`}
                              name={exp.name}
                              stroke={['#00E5FF', '#f59e0b', '#10b981'][idx % 3]}
                              strokeWidth={2}
                              dot={false}
                              isAnimationActive={false}
                            />
                          ))}
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full text-xs font-mono tabular-nums">
                    <thead>
                      <tr className="text-[10px] uppercase text-slate-400 border-b border-[#1C2E4A]">
                        <th className="py-2 text-left">Cmp</th>
                        <th className="py-2 text-left">Experiment</th>
                        <th className="py-2 text-left">Est.</th>
                        <th className="py-2 text-right">TWR</th>
                        <th className="py-2 text-right">Rise (s)</th>
                        <th className="py-2 text-right">Settle (s)</th>
                        <th className="py-2 text-right">Overshoot</th>
                        <th className="py-2 text-right">Pos RMSE</th>
                        <th className="py-2 text-right">Effort (N)</th>
                        <th className="py-2 text-right">Sat %</th>
                        <th className="py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#17243B]">
                      {savedExperiments.map((exp) => {
                        const checked = compareIds.includes(exp.id);
                        return (
                          <tr key={exp.id} className="hover:bg-[#101C34]/40">
                            <td className="py-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setCompareIds((prev) =>
                                    checked
                                      ? prev.filter((id) => id !== exp.id)
                                      : [...prev, exp.id].slice(-3)
                                  )
                                }
                              />
                            </td>
                            <td className="py-2 font-sans text-slate-100">{exp.name}</td>
                            <td className="py-2 uppercase text-[#00E5FF]">{exp.estimator_type}</td>
                            <td className="py-2 text-right">{exp.summary.twr_peak.toFixed(2)}</td>
                            <td className="py-2 text-right">{exp.summary.rise_time_alt_s ?? '—'}</td>
                            <td className="py-2 text-right">{exp.summary.settling_time_alt_s ?? '—'}</td>
                            <td className="py-2 text-right">{exp.summary.overshoot_alt_pct}%</td>
                            <td className="py-2 text-right">{exp.summary.position_rmse_m} m</td>
                            <td className="py-2 text-right">{exp.summary.rms_control_effort_n}</td>
                            <td className="py-2 text-right">{exp.summary.peak_saturation_pct}%</td>
                            <td className="py-2 text-right">
                              <button
                                type="button"
                                onClick={() => handleDeleteExperiment(exp.id)}
                                className="p-1 text-slate-400 hover:text-rose-400"
                                aria-label="Delete experiment"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <p className="text-xs text-slate-400">
                No saved stability experiments yet. Click &ldquo;Run &amp; Save&rdquo; above to persist trials for comparison.
              </p>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: BATTERY, FLIGHT PERFORMANCE CALCULATOR & MATHEMATICAL REFERENCE */}
      {activeTab === 'performance-math' && calc && arch && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Performance & Battery Engineering */}
          <div className="xl:col-span-6 space-y-5">
            <div className="aero-panel rounded-xl p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Gauge className="w-4 h-4 text-[#00E5FF]" />
                <h2 className="text-sm font-semibold text-white">Flight Performance Engineering Analysis</h2>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs font-mono tabular-nums">
                {[
                  { k: 'Takeoff Mass', v: `${calc.mass_breakdown_g.total_takeoff_mass_kg.toFixed(3)} kg` },
                  { k: 'Weight (m·g)', v: `${calc.weight_n.toFixed(2)} N` },
                  { k: 'Peak Avail. Thrust', v: `${calc.max_thrust_total_n.toFixed(2)} N` },
                  { k: 'Peak TWR', v: `${calc.thrust_to_weight_ratio_peak.toFixed(2)}:1` },
                  { k: 'Continuous TWR', v: `${calc.thrust_to_weight_ratio_continuous.toFixed(2)}:1` },
                  { k: 'Hover Throttle', v: `${calc.hover_throttle_pct.toFixed(1)}%` },
                  { k: 'Motor Loading', v: `${calc.motor_loading_hover_pct.toFixed(1)}%` },
                  {
                    k: 'Prop Disk Loading',
                    v: `${(
                      calc.weight_n /
                      Math.max(
                        0.01,
                        4 * Math.PI * Math.pow((Number(arch.components.propeller.specs.diameter_in ?? 10) * 0.0254) / 2, 2)
                      )
                    ).toFixed(1)} N/m²`,
                  },
                  { k: 'Max Payload (TWR≥2)', v: `${calc.payload_capacity_estimate_g.toFixed(0)} g` },
                ].map((c) => (
                  <div key={c.k} className="bg-[#070B16] border border-[#1C2E4A] rounded p-2.5">
                    <span className="text-[10px] font-sans text-slate-400 block">{c.k}</span>
                    <span className="text-slate-100 font-semibold">{c.v}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="aero-panel rounded-xl p-4 space-y-3">
              <div className="flex items-center gap-2">
                <BatteryCharging className="w-4 h-4 text-emerald-400" />
                <h2 className="text-sm font-semibold text-white">Battery &amp; Power Engineering</h2>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs font-mono tabular-nums">
                {[
                  { k: 'Nominal Voltage', v: `${calc.nominal_voltage_v.toFixed(1)} V` },
                  { k: 'Loaded Sag Voltage', v: `${calc.loaded_voltage_under_sag_v.toFixed(2)} V` },
                  { k: 'Total / Usable Energy', v: `${calc.battery_energy_total_wh} / ${calc.battery_energy_usable_wh} Wh` },
                  { k: 'Hover Power', v: `${calc.estimated_hover_power_w.toFixed(1)} W` },
                  { k: 'Hover Current', v: `${calc.estimated_hover_current_a.toFixed(2)} A` },
                  { k: 'Est. Hover / Cruise', v: `${calc.estimated_flight_time_hover_min.toFixed(1)} / ${calc.estimated_flight_time_cruise_min.toFixed(1)} min` },
                ].map((c) => (
                  <div key={c.k} className="bg-[#070B16] border border-[#1C2E4A] rounded p-2.5">
                    <span className="text-[10px] font-sans text-slate-400 block">{c.k}</span>
                    <span className="text-slate-100 font-semibold">{c.v}</span>
                  </div>
                ))}
              </div>
              <div className="text-[11px] text-slate-400 space-y-1 pt-2 border-t border-[#1C2E4A]">
                <p className="font-semibold text-slate-300">Engineering Assumptions &amp; Non-Certification Notice:</p>
                {calc.assumptions.map((a, i) => (
                  <p key={i}>• {a}</p>
                ))}
              </div>
            </div>
          </div>

          {/* Mathematical Equations & Coordinate Conventions */}
          <div className="xl:col-span-6 aero-panel rounded-xl p-4 space-y-3.5 text-xs">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#00E5FF]" />
              <h2 className="text-sm font-semibold text-white">Mathematical Model &amp; Coordinate Conventions</h2>
            </div>

            <div className="space-y-2.5 font-mono text-[11px]">
              <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-3">
                <div className="text-[#00E5FF] font-semibold mb-1">1. Coordinate Frames (SI Units)</div>
                <p className="text-slate-300">World Inertial (ENU): +X East, +Y Up, +Z North · Gravity = [0, −g, 0]ᵀ</p>
                <p className="text-slate-300">Body Frame: +x_b Right, +y_b Up (Thrust axis), +z_b Forward</p>
              </div>
              <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-3">
                <div className="text-[#00E5FF] font-semibold mb-1">2. Translational &amp; Rotational Newton-Euler Dynamics</div>
                <p className="text-slate-200">m·v̇ = R(q)·[0, T, 0]ᵀ − [0, m·g, 0]ᵀ − (k_d1 + k_d2·‖v_rel‖)·(ρ/ρ₀)·v_rel</p>
                <p className="text-slate-200 mt-1">J·ω̇ = τ_body − ω × (J·ω) − c_ω·ω</p>
                <p className="text-slate-400 mt-1">Integrated via 4th-order Runge-Kutta (RK4) at Δt = 0.02 s (50 Hz) with unit-norm quaternion attitude.</p>
              </div>
              <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-3">
                <div className="text-[#00E5FF] font-semibold mb-1">3. Control Allocation &amp; Motor Desaturation</div>
                <p className="text-slate-200">[T, τ_φ, τ_θ, τ_ψ]ᵀ = M_frame · [T₁, T₂, T₃, T₄]ᵀ,  0 ≤ Tᵢ ≤ T_max</p>
                <p className="text-slate-400 mt-1">When any Tᵢ exceeds [0, T_max], collective thrust is shifted first to preserve differential roll/pitch attitude torque.</p>
              </div>
              <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-3">
                <div className="text-[#00E5FF] font-semibold mb-1">4. 7-Loop Cascaded PID + EKF / Complementary Fusion</div>
                <p className="text-slate-200">u(t) = Kp·e + Ki·∫e dt + Kd·d_LPF(e)/dt  (conditional anti-windup)</p>
                <p className="text-slate-400 mt-1">EKF fuses simulated 50 Hz IMU gyro/accel, barometer, magnetometer, and rate-limited delayed GPS to estimate 6-DoF pose against ground truth.</p>
              </div>
              <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-3">
                <div className="text-[#00E5FF] font-semibold mb-1">5. Propulsion Performance &amp; Limitations</div>
                <p className="text-slate-200">TWR = (4·T_max) / (m·g) · DL = (m·g) / (4·π·R²) · t_flight = (E_usable / P_total)·60</p>
                <p className="text-amber-400/90 mt-1">
                  Limitations: Rigid-body lumped aerodynamics omit blade-flapping, ground effect, vortex-ring state, and ESC electrical transients. Not certified for real-world UAV flight control.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
