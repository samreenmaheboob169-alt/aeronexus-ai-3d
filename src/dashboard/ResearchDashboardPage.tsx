import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  BatteryCharging,
  Box,
  Cpu,
  FileText,
  Gauge,
  MapPin,
  Play,
  Radio,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { api } from '../services/api';
import type {
  DashboardSummary,
  DroneComponentRecord,
  PageId,
  SimulationStateSnapshot,
} from '../types/aeronexus';
import { buildQuadcopterVisualConfig } from '../components/three/QuadcopterBuilder';
import { HeroQuadcopterViewport } from '../components/three/HeroQuadcopterViewport';

interface Props {
  activeDesignId: number;
  telemetry: SimulationStateSnapshot | null;
  telemetryHistory?: SimulationStateSnapshot[];
  onNavigate: (page: PageId) => void;
}

type BottomTab = 'telemetry' | 'battery' | 'motors' | 'history';

export function ResearchDashboardPage({
  activeDesignId,
  telemetry,
  telemetryHistory = [],
  onNavigate,
}: Props) {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [components, setComponents] = useState<{
    motor: DroneComponentRecord;
    propeller: DroneComponentRecord;
    battery: DroneComponentRecord;
    esc: DroneComponentRecord;
  } | null>(null);
  const [sweeps, setSweeps] = useState<{
    battery_discharge: Array<Record<string, number>>;
    motor_comparison: Array<Record<string, number | string>>;
  } | null>(null);
  const [dbTelemetry, setDbTelemetry] = useState<Array<Record<string, unknown>>>([]);
  const [bottomTab, setBottomTab] = useState<BottomTab>('telemetry');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      api.getDashboardSummary(activeDesignId),
      api.getDroneDetail(activeDesignId),
      api.getAnalyticsSweeps(activeDesignId),
      api.getTelemetryHistory(60),
    ])
      .then(([sum, detail, sw, hist]) => {
        if (!active) return;
        setSummary(sum);
        setComponents({
          motor: detail.components.motor,
          propeller: detail.components.propeller,
          battery: detail.components.battery,
          esc: detail.components.esc,
        });
        setSweeps({
          battery_discharge: sw.battery_discharge,
          motor_comparison: sw.motor_comparison,
        });
        setDbTelemetry(hist);
        setError(null);
      })
      .catch((e) => {
        if (active) setError((e as Error).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeDesignId]);

  const visualConfig = useMemo(() => {
    if (!summary) {
      return {
        frame_type: 'X' as const,
        wheelbase_mm: 450,
        arm_diameter_mm: 18,
        propeller_diameter_in: 10,
        propeller_blades: 2,
        payload_mass_g: 250,
        camera_enabled: true,
        gps_offset_m: [0, 0.095, -0.02] as [number, number, number],
        camera_offset_m: [0, -0.035, 0.11] as [number, number, number],
        payload_offset_m: [0, -0.075, 0] as [number, number, number],
      };
    }
    return buildQuadcopterVisualConfig(
      summary.active_design,
      Number(components?.propeller.specs.diameter_in ?? 10),
      Number(components?.propeller.specs.blade_count ?? 2)
    );
  }, [summary, components]);

  const liveTelemetrySeries = useMemo(() => {
    if (telemetryHistory.length >= 2) {
      return telemetryHistory.slice(-60).map((s) => ({
        t: Number(s.sim_time_s.toFixed(1)),
        altitude_m: Number(s.position.y.toFixed(2)),
        speed_m_s: Number(Math.hypot(s.velocity.x, s.velocity.y, s.velocity.z).toFixed(2)),
        power_w: Number(s.power_w.toFixed(1)),
      }));
    }
    return dbTelemetry.slice(-60).map((row, idx) => ({
      t: Number(row.sim_time_s ?? idx * 0.2),
      altitude_m: Number(row.altitude_m ?? row.pos_y ?? 0),
      speed_m_s: Number(row.speed_m_s ?? 0),
      power_w: Number(row.power_w ?? 0),
    }));
  }, [telemetryHistory, dbTelemetry]);

  if (loading && !summary) {
    return (
      <div className="min-h-[75vh] flex flex-col items-center justify-center gap-3 text-slate-300">
        <div className="w-10 h-10 rounded-full border-2 border-[#168BFF]/30 border-t-[#00E5FF] animate-spin" />
        <p className="text-xs font-mono tracking-wider text-cyan-300 uppercase">
          Initializing AeroNexus 3D Digital Twin Command...
        </p>
      </div>
    );
  }

  if (error || !summary) {
    return (
      <div className="p-8 text-sm text-rose-400">
        Unable to load dashboard summary: {error || 'Unknown error'}
      </div>
    );
  }

  const calc = summary.calculation;
  const mb = calc.mass_breakdown_g;
  const live = telemetry ?? summary.latest_simulation;
  const speedMs = Math.hypot(live.velocity.x, live.velocity.y, live.velocity.z);
  const compatErrors = calc.compatibility.filter((c) => c.severity === 'error').length;
  const compatWarnings = calc.compatibility.filter((c) => c.severity === 'warning').length;

  const liveMotorBars = [0, 1, 2, 3].map((idx) => ({
    motor: `M${idx + 1}`,
    rpm: live.motor_rpm[idx] ?? 0,
    thrust_n: Number((live.motor_thrust_n[idx] ?? 0).toFixed(2)),
  }));

  const healthLabel =
    compatErrors > 0 ? 'CONFLICT' : compatWarnings > 0 ? 'ADVISORY' : 'NOMINAL';
  const healthColor =
    compatErrors > 0 ? 'text-rose-400' : compatWarnings > 0 ? 'text-amber-400' : 'text-emerald-400';

  return (
    <div className="flex flex-col gap-4 p-4 lg:p-5 max-w-[1680px] mx-auto">
      {/* FULL-SCREEN AEROSPACE HERO STAGE: Centerpiece 3D Quadcopter + Left/Right Floating HUDs */}
      <section className="relative rounded-xl border border-[#168BFF]/30 bg-[#070B16] overflow-hidden shadow-2xl">
        {/* Background 3D Interactive Quadcopter Canvas */}
        <div className="h-[460px] md:h-[540px] xl:h-[600px] w-full">
          <HeroQuadcopterViewport visualConfig={visualConfig} telemetry={live} />
        </div>

        {/* Top-Center Aircraft Identity Ribbon */}
        <div className="pointer-events-none hidden sm:flex absolute top-4 left-1/2 -translate-x-1/2 z-10 flex-col items-center text-center">
          <div className="px-4 py-1.5 rounded-md aero-hud flex items-center gap-3 text-xs">
            <span className="font-display font-semibold text-white tracking-tight">
              {summary.active_design.name}
            </span>
            <span className="text-[#168BFF]/50">|</span>
            <span className="font-mono text-[#00E5FF]">{summary.active_design.frame_type}-FRAME</span>
            <span className="text-[#168BFF]/50">|</span>
            <span className="font-mono tabular-nums text-slate-300">
              {summary.active_design.wheelbase_mm} mm
            </span>
          </div>
        </div>

        {/* FLOATING LEFT HUD PANEL (Desktop overlay / stacked below on mobile) */}
        <div className="xl:absolute xl:top-5 xl:left-5 xl:bottom-16 xl:w-[295px] z-10 p-4 xl:p-0 flex flex-col">
          <div className="aero-hud rounded-lg p-4 flex-1 flex flex-col justify-between gap-3.5 overflow-y-auto">
            <div>
              <div className="flex items-center justify-between border-b border-[#168BFF]/25 pb-2">
                <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#00E5FF]">
                  Airframe Configuration
                </span>
                <span className="text-[10px] font-mono text-slate-400">
                  ID #{summary.active_design.id}
                </span>
              </div>

              {/* Total Mass & Payload */}
              <div className="grid grid-cols-2 gap-2.5 mt-3">
                <div className="bg-[#070B16]/85 border border-[#1C2E4A] rounded-md p-2.5">
                  <span className="text-[10px] text-slate-400 block">Total Take-Off Mass</span>
                  <span className="text-base font-mono font-semibold tabular-nums text-white">
                    {mb.total_takeoff_mass_g.toFixed(0)} g
                  </span>
                  <span className="text-[10px] font-mono text-slate-400 block">
                    {calc.weight_n.toFixed(2)} N · {calc.thrust_to_weight_ratio_peak.toFixed(2)}:1 TWR
                  </span>
                </div>
                <div className="bg-[#070B16]/85 border border-[#1C2E4A] rounded-md p-2.5">
                  <span className="text-[10px] text-slate-400 block">Research Payload</span>
                  <span className="text-base font-mono font-semibold tabular-nums text-amber-300">
                    {mb.payload_g.toFixed(0)} g
                  </span>
                  <span className="text-[10px] font-mono text-slate-400 block">
                    Cap ~{calc.payload_capacity_estimate_g.toFixed(0)} g
                  </span>
                </div>
              </div>

              {/* Motor Specifications */}
              <div className="mt-3 pt-3 border-t border-[#17243B] space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400 flex items-center gap-1.5">
                    <Zap className="w-3 h-3 text-[#168BFF]" /> Propulsion (4×)
                  </span>
                  <span className="font-mono text-[#00E5FF]">
                    {components?.motor.specs.kv ?? '—'} KV
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-100 truncate">
                  {components?.motor.name ?? 'Brushless Motor'}
                </p>
                <div className="flex justify-between text-[10px] font-mono tabular-nums text-slate-400">
                  <span>Max {components?.motor.specs.max_thrust_g ?? '—'} g/motor</span>
                  <span>
                    {components?.propeller.specs.diameter_in ?? 10}&quot;×{components?.propeller.specs.pitch_in ?? 4.5}&quot;
                  </span>
                </div>
              </div>

              {/* Battery Specifications */}
              <div className="mt-3 pt-3 border-t border-[#17243B] space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400 flex items-center gap-1.5">
                    <BatteryCharging className="w-3 h-3 text-emerald-400" /> Energy Pack
                  </span>
                  <span className="font-mono text-emerald-400">
                    {components?.battery.specs.cell_count ?? 4}S · {calc.nominal_voltage_v}V
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-100 truncate">
                  {components?.battery.name ?? 'LiPo Battery Pack'}
                </p>
                <div className="flex justify-between text-[10px] font-mono tabular-nums text-slate-400">
                  <span>{components?.battery.specs.capacity_mah ?? '—'} mAh ({calc.battery_energy_usable_wh} Wh)</span>
                  <span>~{calc.estimated_flight_time_hover_min.toFixed(1)} min</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('design-studio')}
              className="w-full flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-[#00E5FF] bg-[#168BFF]/15 border border-[#168BFF]/40 rounded-md hover:bg-[#168BFF]/25 transition-colors"
            >
              <Box className="w-3.5 h-3.5" />
              Open 3D CAD Design Studio
            </button>
          </div>
        </div>

        {/* FLOATING RIGHT HUD PANEL (Desktop overlay / stacked below on mobile) */}
        <div className="xl:absolute xl:top-5 xl:right-5 xl:bottom-16 xl:w-[295px] z-10 px-4 pb-4 xl:p-0 flex flex-col">
          <div className="aero-hud rounded-lg p-4 flex-1 flex flex-col justify-between gap-3.5 overflow-y-auto">
            <div>
              <div className="flex items-center justify-between border-b border-[#168BFF]/25 pb-2">
                <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#00E5FF]">
                  Live Digital Twin HUD
                </span>
                <span className="text-[10px] font-mono text-emerald-400">
                  {live.flight_mode}
                </span>
              </div>

              {/* Altitude & Velocity */}
              <div className="grid grid-cols-2 gap-2.5 mt-3">
                <div className="bg-[#070B16]/85 border border-[#1C2E4A] rounded-md p-2.5">
                  <span className="text-[10px] text-slate-400 block">Altitude (AGL)</span>
                  <span className="text-lg font-mono font-semibold tabular-nums text-white">
                    {live.position.y.toFixed(2)}
                    <span className="text-[11px] text-slate-400 ml-1">m</span>
                  </span>
                </div>
                <div className="bg-[#070B16]/85 border border-[#1C2E4A] rounded-md p-2.5">
                  <span className="text-[10px] text-slate-400 block">Airspeed</span>
                  <span className="text-lg font-mono font-semibold tabular-nums text-[#00E5FF]">
                    {speedMs.toFixed(2)}
                    <span className="text-[11px] text-slate-400 ml-1">m/s</span>
                  </span>
                </div>
              </div>

              {/* Battery Charge Bar */}
              <div className="mt-3 pt-3 border-t border-[#17243B] space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">Battery State</span>
                  <span className="font-mono tabular-nums text-amber-300">
                    {live.battery_percentage.toFixed(1)}% · {live.battery_voltage_v.toFixed(2)} V
                  </span>
                </div>
                <div className="h-2 w-full rounded-sm bg-[#070B16] border border-[#1C2E4A] overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      live.battery_percentage > 45
                        ? 'bg-gradient-to-r from-[#168BFF] to-[#00E5FF]'
                        : live.battery_percentage > 25
                        ? 'bg-amber-400'
                        : 'bg-rose-500'
                    }`}
                    style={{ width: `${Math.max(2, Math.min(100, live.battery_percentage))}%` }}
                  />
                </div>
                <div className="flex justify-between text-[10px] font-mono tabular-nums text-slate-400">
                  <span>Draw {live.power_w.toFixed(0)} W ({live.battery_current_a.toFixed(1)} A)</span>
                  <span>{live.temperature_c.toFixed(1)} °C</span>
                </div>
              </div>

              {/* GPS & System Health */}
              <div className="mt-3 pt-3 border-t border-[#17243B] space-y-2 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400 flex items-center gap-1.5">
                    <Radio className="w-3 h-3 text-[#00E5FF]" /> GNSS Lock
                  </span>
                  <span className="font-mono text-slate-200">
                    {live.gps.fix_type} ({live.gps.satellites} SAT)
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400 flex items-center gap-1.5">
                    <ShieldCheck className="w-3 h-3 text-emerald-400" /> System Health
                  </span>
                  <span className={`font-mono font-semibold ${healthColor}`}>{healthLabel}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400 flex items-center gap-1.5">
                    <Gauge className="w-3 h-3 text-[#168BFF]" /> Hover Throttle
                  </span>
                  <span className="font-mono tabular-nums text-slate-200">
                    {calc.hover_throttle_pct}% · {calc.estimated_hover_power_w.toFixed(0)} W
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('simulator')}
              className="w-full flex items-center justify-center gap-2 py-2 text-xs font-semibold text-slate-950 bg-gradient-to-r from-[#00E5FF] to-[#168BFF] rounded-md hover:brightness-110 transition-all"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              Launch 3D Flight Simulator
            </button>
          </div>
        </div>
      </section>

      {/* BOTTOM AEROSPACE TELEMETRY & MISSION CONSOLE */}
      <section className="aero-panel rounded-xl p-4 lg:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#168BFF]/20 pb-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'telemetry', label: 'Flight Telemetry', icon: Activity },
                { id: 'battery', label: 'Battery Profile', icon: BatteryCharging },
                { id: 'motors', label: 'Motor Performance', icon: Zap },
                { id: 'history', label: 'Flight History & Checks', icon: FileText },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = bottomTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setBottomTab(tab.id)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/40'
                      : 'text-slate-400 hover:text-slate-100 border border-transparent'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400">
            <button
              type="button"
              onClick={() => onNavigate('mission-planner')}
              className="flex items-center gap-1 px-2.5 py-1 rounded border border-[#1C2E4A] hover:border-[#00E5FF]/50 text-slate-300 hover:text-[#00E5FF] transition-colors"
            >
              <MapPin className="w-3 h-3" /> {summary.counts.missions} Missions
            </button>
            <button
              type="button"
              onClick={() => onNavigate('ai-intelligence')}
              className="flex items-center gap-1 px-2.5 py-1 rounded border border-[#1C2E4A] hover:border-[#00E5FF]/50 text-slate-300 hover:text-[#00E5FF] transition-colors"
            >
              <Cpu className="w-3 h-3" /> {summary.counts.ai_analyses} AI Runs
            </button>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="flex items-center gap-1 px-2.5 py-1 rounded border border-[#1C2E4A] hover:border-[#00E5FF]/50 text-slate-300 hover:text-[#00E5FF] transition-colors"
            >
              <FileText className="w-3 h-3" /> {summary.counts.reports} Reports
            </button>
          </div>
        </div>

        {/* Tab 1: Live Flight Telemetry Graph */}
        {bottomTab === 'telemetry' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
            <div className="lg:col-span-9 h-[220px]">
              {liveTelemetrySeries.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={liveTelemetrySeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="dashAltGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#00E5FF" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#00E5FF" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#182742" />
                    <XAxis dataKey="t" stroke="#7E95B5" fontSize={11} unit="s" />
                    <YAxis yAxisId="left" stroke="#00E5FF" fontSize={11} unit="m" />
                    <YAxis yAxisId="right" orientation="right" stroke="#168BFF" fontSize={11} unit="W" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0A1121',
                        border: '1px solid rgba(22,139,255,0.4)',
                        fontSize: '12px',
                        color: '#E6EEF8',
                      }}
                    />
                    <Area
                      yAxisId="left"
                      type="monotone"
                      dataKey="altitude_m"
                      name="Altitude (m)"
                      stroke="#00E5FF"
                      fill="url(#dashAltGrad)"
                      strokeWidth={2}
                      dot={false}
                    />
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="power_w"
                      name="Power (W)"
                      stroke="#168BFF"
                      strokeWidth={1.8}
                      dot={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-xs text-slate-400 font-mono border border-dashed border-[#1C2E4A] rounded-lg">
                  Launch the Digital Twin Simulator and take off to stream live flight telemetry frames.
                </div>
              )}
            </div>
            <div className="lg:col-span-3 space-y-2.5 text-xs font-mono tabular-nums">
              <div className="aero-panel-subtle rounded-lg p-3">
                <span className="text-[10px] font-sans text-slate-400 block">Attitude (Roll / Pitch / Yaw)</span>
                <span className="text-slate-100 mt-1 block">
                  {live.attitude_deg.roll.toFixed(1)}° / {live.attitude_deg.pitch.toFixed(1)}° / {live.attitude_deg.yaw.toFixed(1)}°
                </span>
              </div>
              <div className="aero-panel-subtle rounded-lg p-3">
                <span className="text-[10px] font-sans text-slate-400 block">ENU World Position</span>
                <span className="text-[#00E5FF] mt-1 block">
                  E {live.position.x.toFixed(1)}m · N {live.position.z.toFixed(1)}m · U {live.position.y.toFixed(1)}m
                </span>
              </div>
              <div className="aero-panel-subtle rounded-lg p-3">
                <span className="text-[10px] font-sans text-slate-400 block">Analytical Endurance Band</span>
                <span className="text-emerald-400 mt-1 block">
                  {calc.endurance_uncertainty_range_min[0]}–{calc.endurance_uncertainty_range_min[1]} min (still-air)
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Battery Discharge Graph */}
        {bottomTab === 'battery' && sweeps && (
          <div className="h-[220px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={sweeps.battery_discharge} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#182742" />
                <XAxis dataKey="time_min" stroke="#7E95B5" fontSize={11} unit=" min" />
                <YAxis stroke="#7E95B5" fontSize={11} unit=" V" domain={['auto', 'auto']} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0A1121',
                    border: '1px solid rgba(22,139,255,0.4)',
                    fontSize: '12px',
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="open_circuit_v"
                  name="Open-Circuit Voltage (V)"
                  stroke="#94A3B8"
                  strokeDasharray="4 4"
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="loaded_voltage_v"
                  name="Loaded Bus Voltage (V)"
                  stroke="#00E5FF"
                  strokeWidth={2}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}

        {/* Tab 3: Motor Performance */}
        {bottomTab === 'motors' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="h-[220px]">
              <p className="text-[11px] text-slate-400 mb-2">Live 4-Rotor RPM &amp; Thrust Output</p>
              <ResponsiveContainer width="100%" height="88%">
                <BarChart data={liveMotorBars}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#182742" />
                  <XAxis dataKey="motor" stroke="#7E95B5" fontSize={11} />
                  <YAxis stroke="#7E95B5" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0A1121',
                      border: '1px solid rgba(22,139,255,0.4)',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="rpm" name="Motor RPM" fill="#00E5FF" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="h-[220px]">
              <p className="text-[11px] text-slate-400 mb-2">Catalog Motor Thrust Comparison (4-Motor Total N)</p>
              <ResponsiveContainer width="100%" height="88%">
                <BarChart data={sweeps?.motor_comparison ?? []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#182742" />
                  <XAxis dataKey="motor_name" stroke="#7E95B5" fontSize={10} />
                  <YAxis stroke="#7E95B5" fontSize={11} unit="N" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0A1121',
                      border: '1px solid rgba(22,139,255,0.4)',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="max_thrust_n" name="Peak Thrust (N)" fill="#168BFF" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="continuous_thrust_n" name="Continuous Thrust (N)" fill="#00E5FF" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {/* Tab 4: Flight History & Compatibility Validation */}
        {bottomTab === 'history' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
            <div className="space-y-2">
              <p className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                Propulsion &amp; Airframe Integrity Checks
              </p>
              <div className="divide-y divide-[#17243B] border border-[#1C2E4A] rounded-lg bg-[#070B16]/70">
                {calc.compatibility.map((item, idx) => (
                  <div key={idx} className="px-3.5 py-2.5 flex items-start justify-between gap-3">
                    <div>
                      <span className="font-medium text-slate-200">{item.subsystem}</span>
                      <p className="text-[11px] text-slate-400 mt-0.5">{item.message}</p>
                    </div>
                    <span
                      className={`font-mono text-[10px] shrink-0 ${
                        item.severity === 'error'
                          ? 'text-rose-400'
                          : item.severity === 'warning'
                          ? 'text-amber-400'
                          : 'text-emerald-400'
                      }`}
                    >
                      {item.severity === 'error' ? 'FAIL' : item.severity === 'warning' ? 'WARN' : 'PASS'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className="space-y-2">
              <p className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                Saved Autonomous Missions &amp; Reports
              </p>
              <div className="divide-y divide-[#17243B] border border-[#1C2E4A] rounded-lg bg-[#070B16]/70">
                {summary.recent_missions.slice(0, 4).map((m) => (
                  <div key={m.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-medium text-slate-200 block truncate">{m.name}</span>
                      <span className="text-[11px] font-mono text-slate-400">
                        {m.waypoints.length} WPs · {m.total_distance_m} m · ~{m.estimated_duration_s} s
                      </span>
                    </div>
                    <span
                      className={`font-mono text-[10px] ${
                        m.validation_status === 'VALID'
                          ? 'text-emerald-400'
                          : m.validation_status === 'WARNINGS'
                          ? 'text-amber-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {m.validation_status}
                    </span>
                  </div>
                ))}
                {summary.recent_reports.slice(0, 2).map((r) => (
                  <div key={r.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-medium text-cyan-300 block truncate">{r.title}</span>
                      <span className="text-[11px] font-mono text-slate-400">{r.file_name}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate('reports')}
                      className="text-[11px] text-[#00E5FF] hover:underline shrink-0"
                    >
                      Open
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
