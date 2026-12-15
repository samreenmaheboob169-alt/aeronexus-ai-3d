import { useEffect, useState } from 'react';
import { Save, ShieldAlert } from 'lucide-react';
import { api } from '../services/api';

export function SettingsPage() {
  const [settings, setSettings] = useState({
    gravity_m_s2: 9.80665,
    air_density_kg_m3: 1.225,
    default_geofence_radius_m: 120,
    default_max_altitude_m: 50,
    hardware_interface_enabled: false,
    hardware_lock_reason:
      'Simulation & Research Mode Only — physical UAV hardware links are disabled by design.',
  });
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    api
      .getSettings()
      .then((res) => setSettings((prev) => ({ ...prev, ...(res as typeof prev) })))
      .catch(() => {});
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const updated = await api.updateSettings(settings);
    setSettings((prev) => ({ ...prev, ...(updated as typeof prev) }));
    setSavedMsg('Environment parameters saved to SQLite. Hardware interfaces remain locked OFF.');
  };

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1200px] mx-auto">
      <div className="pb-4 border-b border-[#1C2B45]">
        <h1 className="text-xl font-semibold text-slate-100">Platform Settings &amp; Engineering Validation</h1>
        <p className="text-xs text-slate-400 mt-0.5">
          Environmental constants, safety boundaries, and research validation disclosure
        </p>
      </div>

      {/* Mandatory Safety & Hardware Interface Lock */}
      <div className="aero-panel rounded-lg p-5 flex items-start gap-4">
        <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
        <div className="space-y-1.5 text-xs">
          <p className="font-semibold text-amber-300">
            Hardware Interface Lock: DISABLED BY DEFAULT (Research &amp; Simulation Mode)
          </p>
          <p className="text-slate-300 leading-relaxed">
            AeroNexus AI is strictly an analytical design, 6-DoF numerical simulation, and machine-learning research platform. It is NOT a certified flight-control system and does not open serial/MAVLink links or issue actuation commands to physical aircraft.
          </p>
        </div>
      </div>

      {/* Physical Constants & Geofence Defaults */}
      <form onSubmit={handleSave} className="aero-panel rounded-lg p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-100">Physical Environment &amp; Mission Defaults</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <label className="block">
            <span className="text-slate-400">Gravitational Acceleration g (m/s²)</span>
            <input
              type="number"
              step={0.00005}
              value={settings.gravity_m_s2}
              onChange={(e) => setSettings({ ...settings, gravity_m_s2: Number(e.target.value) })}
              className="mt-1 w-full bg-[#070B14] border border-[#1C2B45] rounded px-3 py-2 font-mono text-slate-100"
            />
          </label>
          <label className="block">
            <span className="text-slate-400">Air Density ρ (kg/m³)</span>
            <input
              type="number"
              step={0.005}
              value={settings.air_density_kg_m3}
              onChange={(e) => setSettings({ ...settings, air_density_kg_m3: Number(e.target.value) })}
              className="mt-1 w-full bg-[#070B14] border border-[#1C2B45] rounded px-3 py-2 font-mono text-slate-100"
            />
          </label>
          <label className="block">
            <span className="text-slate-400">Default Geofence Radius (m)</span>
            <input
              type="number"
              value={settings.default_geofence_radius_m}
              onChange={(e) =>
                setSettings({ ...settings, default_geofence_radius_m: Number(e.target.value) })
              }
              className="mt-1 w-full bg-[#070B14] border border-[#1C2B45] rounded px-3 py-2 font-mono text-slate-100"
            />
          </label>
          <label className="block">
            <span className="text-slate-400">Default Max Altitude Ceiling (m)</span>
            <input
              type="number"
              value={settings.default_max_altitude_m}
              onChange={(e) =>
                setSettings({ ...settings, default_max_altitude_m: Number(e.target.value) })
              }
              className="mt-1 w-full bg-[#070B14] border border-[#1C2B45] rounded px-3 py-2 font-mono text-slate-100"
            />
          </label>
        </div>

        <div className="flex items-center justify-between pt-2">
          <span className="text-xs text-cyan-300">{savedMsg}</span>
          <button
            type="submit"
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-950 bg-cyan-400 rounded-md hover:bg-cyan-300"
          >
            <Save className="w-3.5 h-3.5" />
            Save Settings
          </button>
        </div>
      </form>

      {/* Engineering Validation & Verification Matrix */}
      <div className="aero-panel rounded-lg p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-100">
          Engineering Validation Matrix (Analytical vs Simulated vs Experimental)
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="aero-panel-subtle rounded p-4 space-y-1.5">
            <p className="font-semibold text-cyan-300">Analytical Estimates</p>
            <p className="text-slate-400 leading-relaxed">
              Take-off mass, gravitational weight, hover thrust per motor, peak vs continuous TWR, battery Wh &amp; 80% DoD usable energy, lumped IR voltage sag, rigid-body moments of inertia (Ixx, Iyy, Izz), and conservative flight endurance ranges.
            </p>
          </div>
          <div className="aero-panel-subtle rounded p-4 space-y-1.5">
            <p className="font-semibold text-cyan-300">Numerically Simulated Behaviours</p>
            <p className="text-slate-400 leading-relaxed">
              6-DoF rigid-body kinematics integrated via RK4 (Δt = 0.02 s), X/Plus motor mixing, quadratic aerodynamic drag, 3D wind drift, cascaded PID step responses, autonomous waypoint tracking, and WebSocket telemetry.
            </p>
          </div>
          <div className="aero-panel-subtle rounded p-4 space-y-1.5">
            <p className="font-semibold text-amber-300">Parameters Requiring Experimental Calibration</p>
            <p className="text-slate-400 leading-relaxed">
              Propeller thrust/torque coefficients (Ct, Cq), ESC thermal derating, battery Peukert capacity decay under cold weather, motor winding resistance vs temperature, and airframe structural vibration modes.
            </p>
          </div>
          <div className="aero-panel-subtle rounded p-4 space-y-1.5">
            <p className="font-semibold text-rose-300">Unverified Physical Safety Requirements</p>
            <p className="text-slate-400 leading-relaxed">
              Tethered thrust-stand load verification, RF link failsafe latency, GNSS multipath rejection, battery fire containment, propeller fatigue inspection, and civil aviation regulatory airworthiness approvals remain outside software scope.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
