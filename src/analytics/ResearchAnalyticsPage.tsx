import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download } from 'lucide-react';
import { api } from '../services/api';
import type { AIAnalysisResult, PIDSimulationResult } from '../types/aeronexus';

interface Props {
  activeDesignId: number;
}

export function ResearchAnalyticsPage({ activeDesignId }: Props) {
  const [sweeps, setSweeps] = useState<{
    design_id: number;
    design_name: string;
    payload_sweep: Array<Record<string, number>>;
    battery_discharge: Array<Record<string, number>>;
    motor_comparison: Array<Record<string, number | string>>;
    wind_response: Array<Record<string, number>>;
  } | null>(null);
  const [pidResult, setPidResult] = useState<PIDSimulationResult | null>(null);
  const [telemetryRows, setTelemetryRows] = useState<Array<Record<string, unknown>>>([]);
  const [aiHistory, setAiHistory] = useState<AIAnalysisResult[]>([]);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.getAnalyticsSweeps(activeDesignId),
      api.listAiAnalyses(),
      api.getTelemetryHistory(80),
      api.listPidConfigs().then((cfgs) => {
        const first = cfgs[0];
        return api.runPidBenchmark({
          design_id: activeDesignId,
          config_name: first?.name ?? 'Default Aerospace PID',
          gains: first
            ? {
                roll: first.roll,
                pitch: first.pitch,
                yaw: first.yaw,
                altitude: first.altitude,
                position: first.position,
              }
            : undefined,
        });
      }),
    ])
      .then(([sw, ai, hist, pid]) => {
        if (!active) return;
        setSweeps(sw);
        setAiHistory(ai);
        setTelemetryRows(hist);
        setPidResult(pid);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeDesignId]);

  const altitudeTrackSeries = useMemo(
    () =>
      telemetryRows.slice(-80).map((row, idx) => ({
        t: Number(row.sim_time_s ?? idx * 0.2),
        altitude_m: Number(row.altitude_m ?? row.pos_y ?? 0),
        pos_x: Number(row.pos_x ?? 0),
        pos_z: Number(row.pos_z ?? 0),
      })),
    [telemetryRows]
  );

  if (!sweeps) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center gap-3 text-slate-300">
        <div className="w-9 h-9 rounded-full border-2 border-[#168BFF]/30 border-t-[#00E5FF] animate-spin" />
        <p className="text-xs font-mono text-cyan-300">Computing aerospace parametric sweeps &amp; PID benchmarks...</p>
      </div>
    );
  }

  return (
    <div className="p-4 lg:p-6 space-y-5 max-w-[1600px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-[#168BFF]/25">
        <div>
          <h1 className="text-xl font-semibold text-white">Aerospace Research Analytics</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Parametric propulsion trade-offs, PID dynamics, altitude tracking &amp; AI anomaly benchmarks for{' '}
            <span className="text-[#00E5FF]">{sweeps.design_name}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`/api/analytics/export.csv?dataset=payload_sweep&design_id=${activeDesignId}`}
            download
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0D1526] border border-[#1C2E4A] rounded-md hover:border-[#00E5FF]/50 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#00E5FF]" />
            Export Payload Sweep CSV
          </a>
          <a
            href={`/api/analytics/export.csv?dataset=telemetry&design_id=${activeDesignId}`}
            download
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-gradient-to-r from-[#00E5FF] to-[#168BFF] rounded-md hover:brightness-110 transition-all whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export Telemetry Log CSV
          </a>
        </div>
      </div>

      {/* 3x2 Interactive Aerospace Research Chart Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* 1. Battery Discharge & Loaded Voltage Sag */}
        <div className="aero-panel rounded-xl p-5">
          <h2 className="text-sm font-semibold text-white">Battery Discharge &amp; Voltage Sag</h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Open-circuit vs loaded bus voltage across 80% usable Depth of Discharge
          </p>
          <div className="h-[245px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={sweeps.battery_discharge}>
                <CartesianGrid strokeDasharray="3 3" stroke="#182742" />
                <XAxis dataKey="time_min" stroke="#7E95B5" fontSize={11} unit="m" />
                <YAxis stroke="#7E95B5" fontSize={11} unit="V" domain={['auto', 'auto']} />
                <Tooltip contentStyle={{ backgroundColor: '#0A1121', border: '1px solid rgba(22,139,255,0.4)', fontSize: '12px' }} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Line type="monotone" dataKey="open_circuit_v" name="Open Circuit (V)" stroke="#94A3B8" strokeDasharray="4 4" dot={false} />
                <Line type="monotone" dataKey="loaded_voltage_v" name="Loaded Bus Voltage (V)" stroke="#10B981" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 2. Motor Thrust & Performance Analysis */}
        <div className="aero-panel rounded-xl p-5">
          <h2 className="text-sm font-semibold text-white">Motor Thrust Analysis (4-Motor Total)</h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Peak vs continuous total thrust across catalog motors on active airframe
          </p>
          <div className="h-[245px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={sweeps.motor_comparison}>
                <CartesianGrid strokeDasharray="3 3" stroke="#182742" />
                <XAxis dataKey="motor_name" stroke="#7E95B5" fontSize={10} />
                <YAxis stroke="#7E95B5" fontSize={11} unit=" N" />
                <Tooltip contentStyle={{ backgroundColor: '#0A1121', border: '1px solid rgba(22,139,255,0.4)', fontSize: '12px' }} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="max_thrust_n" name="Peak Thrust (N)" fill="#168BFF" radius={[3, 3, 0, 0]} />
                <Bar dataKey="continuous_thrust_n" name="Continuous Thrust (N)" fill="#00E5FF" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 3. Flight Endurance & Payload Trade-Off */}
        <div className="aero-panel rounded-xl p-5">
          <h2 className="text-sm font-semibold text-white">Flight Endurance &amp; Payload Capacity Sweep</h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Analytical still-air hover &amp; cruise endurance vs payload mass (0–1200 g)
          </p>
          <div className="h-[245px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={sweeps.payload_sweep}>
                <CartesianGrid strokeDasharray="3 3" stroke="#182742" />
                <XAxis dataKey="payload_g" stroke="#7E95B5" fontSize={11} unit="g" />
                <YAxis yAxisId="left" stroke="#7E95B5" fontSize={11} unit=" min" />
                <YAxis yAxisId="right" orientation="right" stroke="#7E95B5" fontSize={11} />
                <Tooltip contentStyle={{ backgroundColor: '#0A1121', border: '1px solid rgba(22,139,255,0.4)', fontSize: '12px' }} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Line yAxisId="left" type="monotone" dataKey="endurance_hover_min" name="Hover Endurance (min)" stroke="#00E5FF" strokeWidth={2} dot={false} />
                <Line yAxisId="left" type="monotone" dataKey="endurance_cruise_min" name="Cruise Endurance (min)" stroke="#168BFF" strokeWidth={1.8} dot={false} />
                <Line yAxisId="right" type="monotone" dataKey="twr_peak" name="Peak TWR" stroke="#F59E0B" strokeWidth={1.8} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 4. PID Closed-Loop Step Response */}
        <div className="aero-panel rounded-xl p-5">
          <h2 className="text-sm font-semibold text-white">PID Closed-Loop Altitude &amp; Roll Response</h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Step-response tracking benchmark ({pidResult?.config_name ?? 'PID Controller'})
          </p>
          <div className="h-[245px]">
            {pidResult && pidResult.series.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={pidResult.series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#182742" />
                  <XAxis dataKey="time_s" stroke="#7E95B5" fontSize={11} unit="s" />
                  <YAxis stroke="#7E95B5" fontSize={11} />
                  <Tooltip contentStyle={{ backgroundColor: '#0A1121', border: '1px solid rgba(22,139,255,0.4)', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Line type="monotone" dataKey="setpoint_alt" name="Alt Setpoint (m)" stroke="#64748B" strokeDasharray="4 4" dot={false} />
                  <Line type="monotone" dataKey="actual_alt" name="Actual Altitude (m)" stroke="#00E5FF" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="actual_roll" name="Roll Angle (°)" stroke="#F59E0B" strokeWidth={1.6} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-400 font-mono">
                Loading PID benchmark series...
              </div>
            )}
          </div>
        </div>

        {/* 5. Altitude Tracking & Flight Path History */}
        <div className="aero-panel rounded-xl p-5">
          <h2 className="text-sm font-semibold text-white">Persisted Altitude Tracking History</h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Recorded telemetry altitude profile from Digital Twin SQLite sessions
          </p>
          <div className="h-[245px]">
            {altitudeTrackSeries.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={altitudeTrackSeries}>
                  <defs>
                    <linearGradient id="anaAltGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#00E5FF" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#00E5FF" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#182742" />
                  <XAxis dataKey="t" stroke="#7E95B5" fontSize={11} unit="s" />
                  <YAxis stroke="#7E95B5" fontSize={11} unit=" m" />
                  <Tooltip contentStyle={{ backgroundColor: '#0A1121', border: '1px solid rgba(22,139,255,0.4)', fontSize: '12px' }} />
                  <Area type="monotone" dataKey="altitude_m" name="Altitude (m)" stroke="#00E5FF" fill="url(#anaAltGrad)" strokeWidth={2} dot={false} />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-400 font-mono border border-dashed border-[#1C2E4A] rounded-lg">
                Fly a mission or takeoff in the Flight Simulator to record altitude history.
              </div>
            )}
          </div>
        </div>

        {/* 6. Wind Disturbance Drift Response */}
        <div className="aero-panel rounded-xl p-5">
          <h2 className="text-sm font-semibold text-white">Crosswind Disturbance Drift Response (3.0 s)</h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            RK4-integrated uncompensated drift (m) vs steady crosswind speed (m/s)
          </p>
          <div className="h-[245px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={sweeps.wind_response}>
                <CartesianGrid strokeDasharray="3 3" stroke="#182742" />
                <XAxis dataKey="wind_m_s" stroke="#7E95B5" fontSize={11} unit=" m/s" />
                <YAxis stroke="#7E95B5" fontSize={11} />
                <Tooltip contentStyle={{ backgroundColor: '#0A1121', border: '1px solid rgba(22,139,255,0.4)', fontSize: '12px' }} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Line type="monotone" dataKey="drift_x_m" name="3s Drift Distance (m)" stroke="#F59E0B" strokeWidth={2} />
                <Line type="monotone" dataKey="power_penalty_pct" name="Power Penalty (%)" stroke="#F43F5E" strokeWidth={1.8} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Persisted AI Anomaly History */}
      <div className="aero-panel rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#168BFF]/25">
          <h2 className="text-sm font-semibold text-white">Persisted AI Anomaly History</h2>
        </div>
        {aiHistory.length === 0 ? (
          <p className="p-5 text-xs text-slate-400">
            No AI anomaly runs recorded yet. Visit AI Intelligence to run an Isolation Forest benchmark.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1C2E4A] bg-[#0A1121] text-slate-400">
                  <th className="py-2.5 px-4 font-medium">Run ID</th>
                  <th className="py-2.5 px-3 font-medium">Seed / Samples</th>
                  <th className="py-2.5 px-3 font-medium">Detected</th>
                  <th className="py-2.5 px-3 font-medium">Precision / Recall</th>
                  <th className="py-2.5 px-3 font-medium">F1 / ROC-AUC</th>
                  <th className="py-2.5 px-4 font-medium">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#17243B] font-mono tabular-nums">
                {aiHistory.map((run) => (
                  <tr key={run.id} className="hover:bg-[#101C34]/60">
                    <td className="py-2.5 px-4 text-[#00E5FF]">#{run.id}</td>
                    <td className="py-2.5 px-3 text-slate-200">
                      seed {run.dataset_seed} · N={run.sample_count}
                    </td>
                    <td className="py-2.5 px-3 text-amber-300">{run.detected_anomalies}</td>
                    <td className="py-2.5 px-3 text-slate-200">
                      {(run.evaluation_metrics.precision * 100).toFixed(1)}% /{' '}
                      {(run.evaluation_metrics.recall * 100).toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-3 text-emerald-400">
                      {run.evaluation_metrics.f1_score.toFixed(3)} / {run.evaluation_metrics.roc_auc.toFixed(3)}
                    </td>
                    <td className="py-2.5 px-4 text-slate-400">{run.created_at}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
