import { useEffect, useState } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Legend,
} from 'recharts';
import { Play, Save, Sliders } from 'lucide-react';
import { api } from '../services/api';
import type { PIDConfigurationRecord, PIDSimulationResult } from '../types/aeronexus';

interface Props {
  activeDesignId: number;
  onApplyPidToSim: (gains: Record<string, unknown>) => void;
}

export function PIDControlLabPage({ activeDesignId, onApplyPidToSim }: Props) {
  const [configs, setConfigs] = useState<PIDConfigurationRecord[]>([]);
  const [primaryId, setPrimaryId] = useState<number>(1);
  const [compareId, setCompareId] = useState<number>(2);
  const [customName, setCustomName] = useState('Research Tuned Profile');
  const [gains, setGains] = useState({
    roll: { kp: 5.2, ki: 0.45, kd: 1.55 },
    pitch: { kp: 5.2, ki: 0.45, kd: 1.55 },
    yaw: { kp: 3.4, ki: 0.25, kd: 0.85 },
    altitude: { kp: 4.8, ki: 1.1, kd: 2.9 },
    position: { kp: 1.25, ki: 0.08, kd: 1.15 },
  });

  const [primaryRes, setPrimaryRes] = useState<PIDSimulationResult | null>(null);
  const [compareRes, setCompareRes] = useState<PIDSimulationResult | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const loadConfigs = async () => {
    const list = await api.listPidConfigs();
    setConfigs(list);
    if (list.length > 0) {
      const first = list[0];
      setPrimaryId(first.id);
      setGains({
        roll: first.roll,
        pitch: first.pitch,
        yaw: first.yaw,
        altitude: first.altitude,
        position: first.position,
      });
    }
    if (list.length > 1) setCompareId(list[1].id);
  };

  useEffect(() => {
    loadConfigs().catch(() => {});
  }, []);

  const runBenchmarks = async (overrideGains = gains, cmpId = compareId) => {
    const cmpCfg = configs.find((c) => c.id === cmpId);
    const [p, c] = await Promise.all([
      api.runPidBenchmark({
        design_id: activeDesignId,
        config_name: 'Active Tuner',
        gains: overrideGains,
      }),
      cmpCfg
        ? api.runPidBenchmark({
            design_id: activeDesignId,
            config_name: cmpCfg.name,
            gains: {
              roll: cmpCfg.roll,
              pitch: cmpCfg.pitch,
              yaw: cmpCfg.yaw,
              altitude: cmpCfg.altitude,
              position: cmpCfg.position,
            },
          })
        : Promise.resolve(null),
    ]);
    setPrimaryRes(p);
    setCompareRes(c);
  };

  useEffect(() => {
    if (configs.length > 0) {
      runBenchmarks(gains, compareId).catch(() => {});
    }
  }, [activeDesignId, configs.length]);

  const handleLoadPreset = (id: number) => {
    setPrimaryId(id);
    const found = configs.find((c) => c.id === id);
    if (!found) return;
    const nextGains = {
      roll: { ...found.roll },
      pitch: { ...found.pitch },
      yaw: { ...found.yaw },
      altitude: { ...found.altitude },
      position: { ...found.position },
    };
    setGains(nextGains);
    runBenchmarks(nextGains, compareId);
  };

  const handleSavePreset = async () => {
    const created = await api.createPidConfig({
      name: customName.trim() || 'Custom PID Config',
      description: 'Saved from AeroNexus PID Control Lab',
      ...gains,
    });
    await loadConfigs();
    setPrimaryId(created.id);
    setStatus(`Saved PID profile "${created.name}" to SQLite.`);
  };

  // Merge primary + comparison series for side-by-side overlay charts
  const mergedSeries =
    primaryRes?.series.map((pt, idx) => ({
      ...pt,
      cmp_alt: compareRes?.series[idx]?.actual_alt,
      cmp_roll: compareRes?.series[idx]?.actual_roll,
      cmp_pitch: compareRes?.series[idx]?.actual_pitch,
      cmp_yaw: compareRes?.series[idx]?.actual_yaw,
    })) ?? [];

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1500px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#1C2B45]">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">Cascaded PID Control Laboratory</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Tune altitude, attitude, and position gains · Compare step response overshoot, settling time, and steady-state error
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              onApplyPidToSim(gains);
              setStatus('Applied current PID gains directly to live Digital Twin flight controller.');
            }}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-cyan-300 bg-[#0D1424] border border-cyan-500/40 rounded-md hover:bg-cyan-500/10"
          >
            <Sliders className="w-3.5 h-3.5" />
            Push Gains to Digital Twin
          </button>
          <button
            type="button"
            onClick={() => runBenchmarks()}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-950 bg-cyan-400 rounded-md hover:bg-cyan-300"
          >
            <Play className="w-3.5 h-3.5" />
            Run Step Benchmark
          </button>
        </div>
      </div>

      {status && (
        <div className="text-xs text-cyan-300 bg-[#0D1424] border border-cyan-500/30 px-3.5 py-2 rounded-md">
          {status}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left PID Gain Editor */}
        <div className="xl:col-span-4 aero-panel rounded-lg p-5 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs text-slate-400">Load Baseline Preset</span>
              <select
                value={primaryId}
                onChange={(e) => handleLoadPreset(Number(e.target.value))}
                className="mt-1 w-full bg-[#070B14] border border-[#1C2B45] rounded px-2.5 py-1.5 text-xs text-slate-100"
              >
                {configs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-xs text-slate-400">Compare Against</span>
              <select
                value={compareId}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  setCompareId(id);
                  runBenchmarks(gains, id);
                }}
                className="mt-1 w-full bg-[#070B14] border border-[#1C2B45] rounded px-2.5 py-1.5 text-xs text-slate-100"
              >
                {configs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {(['altitude', 'roll', 'pitch', 'yaw', 'position'] as const).map((axis) => (
            <div key={axis} className="border-t border-[#17243B] pt-3 space-y-2">
              <p className="text-xs font-semibold text-slate-200 capitalize">{axis} Controller</p>
              <div className="grid grid-cols-3 gap-2">
                {(['kp', 'ki', 'kd'] as const).map((k) => (
                  <label key={k} className="block">
                    <span className="text-[11px] font-mono uppercase text-slate-400">{k}</span>
                    <input
                      type="number"
                      step={0.05}
                      min={0}
                      max={25}
                      value={gains[axis][k]}
                      onChange={(e) =>
                        setGains({
                          ...gains,
                          [axis]: { ...gains[axis], [k]: Number(e.target.value) },
                        })
                      }
                      className="mt-0.5 w-full bg-[#070B14] border border-[#1C2B45] rounded px-2 py-1 text-xs font-mono tabular-nums text-cyan-200"
                    />
                  </label>
                ))}
              </div>
            </div>
          ))}

          <div className="border-t border-[#17243B] pt-4 flex gap-2">
            <input
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="New preset name"
              className="flex-1 bg-[#070B14] border border-[#1C2B45] rounded px-2.5 py-1.5 text-xs text-slate-100"
            />
            <button
              type="button"
              onClick={handleSavePreset}
              className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-200 border border-[#1C2B45] rounded hover:border-cyan-500/50 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              Save
            </button>
          </div>
        </div>

        {/* Right Step-Response Plots + Quantitative Metrics */}
        <div className="xl:col-span-8 space-y-5">
          {primaryRes && (
            <>
              {/* Quantitative Step Response Table */}
              <div className="aero-panel rounded-lg overflow-hidden">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#1C2B45] bg-[#0A101D] text-slate-400">
                      <th className="py-2.5 px-4 font-medium">Controlled Axis</th>
                      <th className="py-2.5 px-3 font-medium text-right">Overshoot</th>
                      <th className="py-2.5 px-3 font-medium text-right">Rise Time</th>
                      <th className="py-2.5 px-3 font-medium text-right">Settling (2.5%)</th>
                      <th className="py-2.5 px-3 font-medium text-right">SS Error</th>
                      <th className="py-2.5 px-4 font-medium">Stability Observation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#17243B] font-mono tabular-nums">
                    {primaryRes.metrics.map((m) => (
                      <tr key={m.axis}>
                        <td className="py-2.5 px-4 font-sans font-medium text-slate-100">{m.axis}</td>
                        <td className={`py-2.5 px-3 text-right ${m.overshoot_pct > 18 ? 'text-amber-400' : 'text-cyan-300'}`}>
                          {m.overshoot_pct}%
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-300">
                          {m.rise_time_s !== null ? `${m.rise_time_s} s` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-300">
                          {m.settling_time_s !== null ? `${m.settling_time_s} s` : '>8.0 s'}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-300">{m.steady_state_error}</td>
                        <td className="py-2.5 px-4 font-sans text-slate-400">{m.stability_observation}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Altitude Desired vs Actual + Comparison */}
              <div className="aero-panel rounded-lg p-5">
                <h3 className="text-sm font-semibold text-slate-100 mb-3">
                  Altitude Step Response — Desired vs Active Tuner vs Comparison Preset (m)
                </h3>
                <div className="h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={mergedSeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1C2B45" />
                      <XAxis dataKey="time_s" stroke="#94A3B8" fontSize={11} unit="s" />
                      <YAxis stroke="#94A3B8" fontSize={11} unit=" m" />
                      <Tooltip contentStyle={{ backgroundColor: '#0A101D', border: '1px solid #1C2B45', fontSize: '12px' }} />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      <Line type="stepAfter" dataKey="setpoint_alt" name="Setpoint (m)" stroke="#94A3B8" strokeDasharray="5 5" dot={false} />
                      <Line type="monotone" dataKey="actual_alt" name="Active Tuner (m)" stroke="#06B6D4" strokeWidth={2} dot={false} />
                      {compareRes && (
                        <Line type="monotone" dataKey="cmp_alt" name={compareRes.config_name} stroke="#F59E0B" strokeWidth={1.6} dot={false} />
                      )}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Attitude Roll / Pitch / Yaw Tracking */}
              <div className="aero-panel rounded-lg p-5">
                <h3 className="text-sm font-semibold text-slate-100 mb-3">
                  Attitude Tracking — Roll, Pitch &amp; Yaw Setpoint vs Actual (deg)
                </h3>
                <div className="h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={mergedSeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1C2B45" />
                      <XAxis dataKey="time_s" stroke="#94A3B8" fontSize={11} unit="s" />
                      <YAxis stroke="#94A3B8" fontSize={11} unit="°" />
                      <Tooltip contentStyle={{ backgroundColor: '#0A101D', border: '1px solid #1C2B45', fontSize: '12px' }} />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      <Line type="stepAfter" dataKey="setpoint_roll" name="Roll SP" stroke="#64748B" strokeDasharray="4 4" dot={false} />
                      <Line type="monotone" dataKey="actual_roll" name="Roll Actual" stroke="#06B6D4" strokeWidth={2} dot={false} />
                      <Line type="monotone" dataKey="actual_pitch" name="Pitch Actual" stroke="#10B981" strokeWidth={1.8} dot={false} />
                      <Line type="monotone" dataKey="actual_yaw" name="Yaw Actual" stroke="#3B82F6" strokeWidth={1.8} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                <div className="mt-3 pt-3 border-t border-[#17243B] text-xs text-slate-400 space-y-1">
                  {primaryRes.limitations.map((lim, i) => (
                    <p key={i}>· {lim}</p>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
