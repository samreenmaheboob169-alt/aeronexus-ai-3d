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
import { Play } from 'lucide-react';
import { api } from '../services/api';

interface Props {
  activeDesignId: number;
}

export function FlightDynamicsLabPage({ activeDesignId }: Props) {
  const [params, setParams] = useState({
    frame_type: 'X' as 'X' | 'PLUS',
    duration_s: 5.0,
    dt_s: 0.02,
    throttle_hover_ratio: 1.08,
    roll_torque_nm: 0.08,
    pitch_torque_nm: 0.06,
    yaw_torque_nm: 0.03,
    wind_x: 2.0,
    wind_z: 0.5,
  });

  const [result, setResult] = useState<{
    integrator: string;
    dt_s: number;
    duration_s: number;
    coordinate_convention: string;
    frame_type: string;
    series: Array<Record<string, number>>;
  } | null>(null);
  const [running, setRunning] = useState(false);

  const runExperiment = async () => {
    setRunning(true);
    try {
      const res = await api.simulateDynamics({ design_id: activeDesignId, ...params });
      setResult(res);
    } finally {
      setRunning(false);
    }
  };

  useEffect(() => {
    runExperiment();
  }, [activeDesignId]);

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1440px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#1C2B45]">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">6-DoF Flight Dynamics Laboratory</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Open-loop rigid-body Newton-Euler equations integrated with Runge-Kutta 4 (RK4)
          </p>
        </div>
        <button
          type="button"
          onClick={runExperiment}
          disabled={running}
          className="flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-950 bg-cyan-400 rounded-md hover:bg-cyan-300 transition-colors"
        >
          <Play className="w-3.5 h-3.5" />
          {running ? 'Integrating RK4...' : 'Run RK4 Open-Loop Simulation'}
        </button>
      </div>

      {/* Mathematical Documentation Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
        <div className="aero-panel rounded-lg p-4 space-y-1.5">
          <h2 className="font-semibold text-cyan-300">Coordinate Conventions</h2>
          <p className="text-slate-300 leading-relaxed">
            World Frame ENU: +X East, +Y Up (Altitude), +Z North; Gravity = [0, −g, 0]ᵀ. Body Frame: +x Right, +y Up (Thrust axis), +z Forward (Nose).
          </p>
        </div>
        <div className="aero-panel rounded-lg p-4 space-y-1.5">
          <h2 className="font-semibold text-cyan-300">Newton-Euler Equations</h2>
          <p className="font-mono text-[11px] text-slate-300 leading-relaxed">
            m·v̇ = R(φ,θ,ψ)[0, ΣTᵢ, 0]ᵀ − m·g·ê_y − D(v − v_wind)
            <br />
            I·ω̇ = τ_body − ω × (I·ω) − c_ω·ω
          </p>
        </div>
        <div className="aero-panel rounded-lg p-4 space-y-1.5">
          <h2 className="font-semibold text-cyan-300">Motor Indexing &amp; Integration</h2>
          <p className="text-slate-300 leading-relaxed">
            X-Frame: M1(+x,+z CCW), M2(−x,−z CCW), M3(−x,+z CW), M4(+x,−z CW). Numerical Solver: 4th-order Runge-Kutta (RK4) at fixed Δt = {params.dt_s} s.
          </p>
        </div>
      </div>

      {/* Excitation Controls + Plots */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 aero-panel rounded-lg p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-100">Excitation &amp; Wind Parameters</h2>
          <div className="grid grid-cols-2 gap-2">
            {(['X', 'PLUS'] as const).map((ft) => (
              <button
                key={ft}
                type="button"
                onClick={() => setParams({ ...params, frame_type: ft })}
                className={`py-1.5 text-xs font-medium rounded border ${
                  params.frame_type === ft
                    ? 'bg-cyan-500/15 border-cyan-500/60 text-cyan-300'
                    : 'bg-[#070B14] border-[#1C2B45] text-slate-400'
                }`}
              >
                {ft}-Frame Mixer
              </button>
            ))}
          </div>

          {[
            { key: 'throttle_hover_ratio', label: 'Thrust / Hover Weight Ratio', min: 0.7, max: 1.4, step: 0.02, unit: 'x' },
            { key: 'roll_torque_nm', label: 'Roll Torque Pulse (0.5–1.2 s)', min: -0.3, max: 0.3, step: 0.01, unit: ' N·m' },
            { key: 'pitch_torque_nm', label: 'Pitch Torque Pulse (0.5–1.2 s)', min: -0.3, max: 0.3, step: 0.01, unit: ' N·m' },
            { key: 'yaw_torque_nm', label: 'Yaw Torque Pulse (0.5–1.2 s)', min: -0.2, max: 0.2, step: 0.01, unit: ' N·m' },
            { key: 'wind_x', label: 'Crosswind East (+X)', min: -10, max: 10, step: 0.5, unit: ' m/s' },
            { key: 'wind_z', label: 'Headwind North (+Z)', min: -10, max: 10, step: 0.5, unit: ' m/s' },
            { key: 'dt_s', label: 'RK4 Time Step Δt', min: 0.005, max: 0.05, step: 0.005, unit: ' s' },
          ].map((ctrl) => (
            <label key={ctrl.key} className="block">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">{ctrl.label}</span>
                <span className="font-mono tabular-nums text-cyan-300">
                  {Number(params[ctrl.key as keyof typeof params]).toFixed(ctrl.step < 0.01 ? 3 : 2)}
                  {ctrl.unit}
                </span>
              </div>
              <input
                type="range"
                min={ctrl.min}
                max={ctrl.max}
                step={ctrl.step}
                value={Number(params[ctrl.key as keyof typeof params])}
                onChange={(e) => setParams({ ...params, [ctrl.key]: Number(e.target.value) })}
                className="w-full mt-1"
              />
            </label>
          ))}
        </div>

        <div className="lg:col-span-8 space-y-5">
          {result && (
            <>
              <div className="aero-panel rounded-lg p-5">
                <h3 className="text-sm font-semibold text-slate-100 mb-3">
                  Translational Trajectory — Altitude &amp; Horizontal Drift (m)
                </h3>
                <div className="h-[240px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={result.series}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1C2B45" />
                      <XAxis dataKey="time_s" stroke="#94A3B8" fontSize={11} unit="s" />
                      <YAxis stroke="#94A3B8" fontSize={11} unit=" m" />
                      <Tooltip contentStyle={{ backgroundColor: '#0A101D', border: '1px solid #1C2B45', fontSize: '12px' }} />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      <Line type="monotone" dataKey="altitude_m" name="Altitude Y (m)" stroke="#06B6D4" dot={false} strokeWidth={2} />
                      <Line type="monotone" dataKey="x_m" name="East X (m)" stroke="#3B82F6" dot={false} strokeWidth={1.7} />
                      <Line type="monotone" dataKey="z_m" name="North Z (m)" stroke="#F59E0B" dot={false} strokeWidth={1.7} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="aero-panel rounded-lg p-5">
                <h3 className="text-sm font-semibold text-slate-100 mb-3">
                  Euler Attitude Evolution — Roll, Pitch, Yaw (deg)
                </h3>
                <div className="h-[240px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={result.series}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1C2B45" />
                      <XAxis dataKey="time_s" stroke="#94A3B8" fontSize={11} unit="s" />
                      <YAxis stroke="#94A3B8" fontSize={11} unit="°" />
                      <Tooltip contentStyle={{ backgroundColor: '#0A101D', border: '1px solid #1C2B45', fontSize: '12px' }} />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      <Line type="monotone" dataKey="roll_deg" name="Roll φ (°)" stroke="#06B6D4" dot={false} strokeWidth={2} />
                      <Line type="monotone" dataKey="pitch_deg" name="Pitch θ (°)" stroke="#10B981" dot={false} strokeWidth={2} />
                      <Line type="monotone" dataKey="yaw_deg" name="Yaw ψ (°)" stroke="#F59E0B" dot={false} strokeWidth={1.7} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
