import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { Trash2 } from 'lucide-react';
import type { SimulationStateSnapshot } from '../types/aeronexus';

interface Props {
  snapshot: SimulationStateSnapshot | null;
  history: SimulationStateSnapshot[];
  connected: boolean;
  onClearHistory: () => void;
}

export function LiveTelemetryPage({ snapshot, history, connected, onClearHistory }: Props) {
  const chartData = history.map((h) => ({
    t: h.sim_time_s,
    alt: h.position.y,
    vel: Number(Math.hypot(h.velocity.x, h.velocity.y, h.velocity.z).toFixed(2)),
    volt: h.battery_voltage_v,
    curr: h.battery_current_a,
    roll: h.attitude_deg.roll,
    pitch: h.attitude_deg.pitch,
  }));

  const roll = snapshot?.attitude_deg.roll ?? 0;
  const pitch = snapshot?.attitude_deg.pitch ?? 0;

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1500px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#1C2B45]">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">Real-Time WebSocket Telemetry Stream</h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-0.5">
            <span className={connected ? 'text-emerald-400 font-mono' : 'text-amber-400 font-mono'}>
              {connected ? '● Stream Connected (/ws/telemetry)' : '▲ Stream Disconnected'}
            </span>
            <span>·</span>
            <span className="text-amber-400">Simulated / Synthetic Telemetry Measurements</span>
            <span>·</span>
            <span className="font-mono tabular-nums">Buffer: {history.length} frames</span>
          </div>
        </div>
        <button
          type="button"
          onClick={onClearHistory}
          className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs text-slate-300 bg-[#0D1424] border border-[#1C2B45] rounded-md hover:border-cyan-500/50"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Clear Trace Buffer
        </button>
      </div>

      {snapshot && (
        <>
          {/* Full Telemetry Matrix + SVG Artificial Horizon */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Artificial Horizon Attitude Indicator */}
            <div className="lg:col-span-4 aero-panel rounded-lg p-5 flex flex-col items-center justify-between">
              <div className="w-full flex justify-between text-xs">
                <span className="font-semibold text-slate-200">Attitude Indicator (Simulated IMU)</span>
                <span className="font-mono text-cyan-300">{snapshot.flight_mode}</span>
              </div>

              <svg viewBox="0 0 220 220" className="w-48 h-48 my-3">
                <defs>
                  <clipPath id="horizon-clip">
                    <circle cx="110" cy="110" r="92" />
                  </clipPath>
                </defs>
                <g clipPath="url(#horizon-clip)">
                  <g transform={`translate(110, 110) rotate(${-roll}) translate(0, ${pitch * 2.2})`}>
                    <rect x="-180" y="-180" width="360" height="180" fill="#0E2A47" />
                    <rect x="-180" y="0" width="360" height="180" fill="#1F2937" />
                    <line x1="-180" y1="0" x2="180" y2="0" stroke="#38BDF8" strokeWidth="2" />
                    {[-20, -10, 10, 20].map((deg) => (
                      <line
                        key={deg}
                        x1="-28"
                        y1={deg * 2.2}
                        x2="28"
                        y2={deg * 2.2}
                        stroke="#94A3B8"
                        strokeWidth="1"
                      />
                    ))}
                  </g>
                </g>
                <circle cx="110" cy="110" r="92" fill="none" stroke="#1C2B45" strokeWidth="3" />
                {/* Fixed Aircraft Reticle */}
                <line x1="70" y1="110" x2="98" y2="110" stroke="#F59E0B" strokeWidth="2.5" />
                <line x1="122" y1="110" x2="150" y2="110" stroke="#F59E0B" strokeWidth="2.5" />
                <circle cx="110" cy="110" r="3" fill="#F59E0B" />
              </svg>

              <div className="w-full grid grid-cols-3 text-center text-xs font-mono tabular-nums pt-2 border-t border-[#17243B]">
                <div>
                  <span className="text-slate-500 block">Roll</span>
                  <span className="text-slate-100">{snapshot.attitude_deg.roll.toFixed(1)}°</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Pitch</span>
                  <span className="text-slate-100">{snapshot.attitude_deg.pitch.toFixed(1)}°</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Yaw</span>
                  <span className="text-slate-100">{snapshot.attitude_deg.yaw.toFixed(1)}°</span>
                </div>
              </div>
            </div>

            {/* Complete Telemetry Fields + Motor RPM Bars */}
            <div className="lg:col-span-8 aero-panel rounded-lg p-5 space-y-5">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs font-mono tabular-nums">
                <div>
                  <span className="font-sans text-slate-400 block">GPS Latitude (Sim)</span>
                  <span className="text-sm text-slate-100">{snapshot.gps.latitude.toFixed(6)}°</span>
                </div>
                <div>
                  <span className="font-sans text-slate-400 block">GPS Longitude (Sim)</span>
                  <span className="text-sm text-slate-100">{snapshot.gps.longitude.toFixed(6)}°</span>
                </div>
                <div>
                  <span className="font-sans text-slate-400 block">GPS Fix / Sats</span>
                  <span className="text-sm text-emerald-400">
                    {snapshot.gps.fix_type} ({snapshot.gps.satellites})
                  </span>
                </div>
                <div>
                  <span className="font-sans text-slate-400 block">Altitude AGL</span>
                  <span className="text-sm text-cyan-300">{snapshot.position.y.toFixed(2)} m</span>
                </div>

                <div>
                  <span className="font-sans text-slate-400 block">Ground Speed</span>
                  <span className="text-sm text-slate-100">
                    {Math.hypot(snapshot.velocity.x, snapshot.velocity.y, snapshot.velocity.z).toFixed(2)} m/s
                  </span>
                </div>
                <div>
                  <span className="font-sans text-slate-400 block">Battery Voltage</span>
                  <span className="text-sm text-slate-100">{snapshot.battery_voltage_v.toFixed(2)} V</span>
                </div>
                <div>
                  <span className="font-sans text-slate-400 block">Battery Remaining</span>
                  <span className="text-sm text-amber-300">{snapshot.battery_percentage.toFixed(1)}%</span>
                </div>
                <div>
                  <span className="font-sans text-slate-400 block">Bus Current / Power</span>
                  <span className="text-sm text-slate-100">
                    {snapshot.battery_current_a.toFixed(2)} A · {snapshot.power_w.toFixed(0)} W
                  </span>
                </div>
              </div>

              {/* 4-Motor Individual RPM & Thrust Readout */}
              <div className="border-t border-[#17243B] pt-4 space-y-2.5">
                <p className="text-xs font-semibold text-slate-200">
                  Individual Propulsion Actuators (Simulated RPM &amp; Thrust)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {snapshot.motor_rpm.map((rpm, i) => {
                    const pct = Math.min(100, (rpm / 12000) * 100);
                    return (
                      <div key={i} className="bg-[#070B14] border border-[#17243B] rounded p-3">
                        <div className="flex justify-between text-xs font-mono tabular-nums">
                          <span className="text-slate-300">
                            Motor M{i + 1} ({i < 2 ? 'CCW' : 'CW'})
                          </span>
                          <span className="text-cyan-300">
                            {rpm} RPM · {snapshot.motor_thrust_n[i].toFixed(2)} N
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-[#111D32] rounded mt-2 overflow-hidden">
                          <div
                            className="h-full bg-cyan-400 transition-all duration-150"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Rolling Real-Time Telemetry Plots */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="aero-panel rounded-lg p-5">
              <h2 className="text-sm font-semibold text-slate-100 mb-3">
                Live Altitude (m) &amp; Velocity (m/s)
              </h2>
              <div className="h-[220px]">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1C2B45" />
                    <XAxis dataKey="t" stroke="#94A3B8" fontSize={11} unit="s" />
                    <YAxis stroke="#94A3B8" fontSize={11} />
                    <Tooltip contentStyle={{ backgroundColor: '#0A101D', border: '1px solid #1C2B45', fontSize: '12px' }} />
                    <Line type="monotone" dataKey="alt" name="Altitude (m)" stroke="#06B6D4" dot={false} strokeWidth={2} isAnimationActive={false} />
                    <Line type="monotone" dataKey="vel" name="Speed (m/s)" stroke="#F59E0B" dot={false} strokeWidth={1.6} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="aero-panel rounded-lg p-5">
              <h2 className="text-sm font-semibold text-slate-100 mb-3">
                Live Bus Voltage (V) &amp; Current Draw (A)
              </h2>
              <div className="h-[220px]">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1C2B45" />
                    <XAxis dataKey="t" stroke="#94A3B8" fontSize={11} unit="s" />
                    <YAxis stroke="#94A3B8" fontSize={11} />
                    <Tooltip contentStyle={{ backgroundColor: '#0A101D', border: '1px solid #1C2B45', fontSize: '12px' }} />
                    <Line type="monotone" dataKey="volt" name="Voltage (V)" stroke="#10B981" dot={false} strokeWidth={2} isAnimationActive={false} />
                    <Line type="monotone" dataKey="curr" name="Current (A)" stroke="#3B82F6" dot={false} strokeWidth={1.8} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
