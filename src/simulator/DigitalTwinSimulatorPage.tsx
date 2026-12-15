import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  OctagonAlert,
  Pause,
  Play,
  Power,
  RotateCcw,
  SlidersHorizontal,
  Wind,
} from 'lucide-react';
import { api } from '../services/api';
import type {
  DroneDesignRecord,
  FlightMode,
  MissionRecord,
  SimulationStateSnapshot,
} from '../types/aeronexus';
import { buildQuadcopterVisualConfig } from '../components/three/QuadcopterBuilder';
import { DigitalTwinViewport } from '../components/three/DigitalTwinViewport';
import { VirtualFlightJoystick } from '../components/simulator/VirtualFlightJoystick';

interface Props {
  activeDesignId: number;
  snapshot: SimulationStateSnapshot | null;
  connected: boolean;
  onSendCommand: (cmd: string, payload?: Record<string, unknown>) => Promise<void>;
}

export function DigitalTwinSimulatorPage({
  activeDesignId,
  snapshot,
  connected,
  onSendCommand,
}: Props) {
  const [design, setDesign] = useState<DroneDesignRecord | null>(null);
  const [propSpecs, setPropSpecs] = useState<{ dia: number; blades: number }>({ dia: 10, blades: 2 });
  const [missions, setMissions] = useState<MissionRecord[]>([]);
  const [selectedMissionId, setSelectedMissionId] = useState<number>(1);
  const [windX, setWindX] = useState(0.6);
  const [windZ, setWindZ] = useState(-0.3);
  const [takeoffAlt, setTakeoffAlt] = useState(12);
  const [envDrawerOpen, setEnvDrawerOpen] = useState(false);

  useEffect(() => {
    api
      .getDroneDetail(activeDesignId)
      .then((res) => {
        setDesign(res.design);
        setPropSpecs({
          dia: Number(res.components.propeller.specs.diameter_in ?? 10),
          blades: Number(res.components.propeller.specs.blade_count ?? 2),
        });
      })
      .catch(() => {});
    api
      .listMissions()
      .then((list) => {
        setMissions(list);
        if (list.length > 0) setSelectedMissionId(list[0].id);
      })
      .catch(() => {});
  }, [activeDesignId]);

  const visualConfig = useMemo(() => {
    if (!design) {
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
    return buildQuadcopterVisualConfig(design, propSpecs.dia, propSpecs.blades);
  }, [design, propSpecs]);

  const activeMission = useMemo(
    () => missions.find((m) => m.id === (snapshot?.active_mission_id ?? selectedMissionId)) ?? null,
    [missions, snapshot?.active_mission_id, selectedMissionId]
  );

  const applyWind = (wx: number, wz: number) => {
    setWindX(wx);
    setWindZ(wz);
    onSendCommand('set_wind', { x: wx, y: 0, z: wz });
  };

  return (
    <div className="p-4 lg:p-5 space-y-4 max-w-[1720px] mx-auto">
      {/* Compact Aerospace Command Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#168BFF]/25">
        <div>
          <h1 className="text-xl font-semibold text-white">3D Digital Twin Flight Simulator</h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-0.5">
            <span>Server-Authoritative 6-DoF RK4 (50 Hz)</span>
            <span>·</span>
            <span className="text-amber-400/90">
              Research Simulation Environment — Not a Certified Flight Controller
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setEnvDrawerOpen((o) => !o)}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
              envDrawerOpen
                ? 'bg-[#168BFF]/20 text-[#00E5FF] border-[#00E5FF]/40'
                : 'bg-[#0D1526] text-slate-200 border-[#1C2E4A] hover:border-[#00E5FF]/50'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Wind &amp; Missions
          </button>
          <button
            type="button"
            onClick={() => onSendCommand('reset')}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#0D1526] border border-[#1C2E4A] rounded-md hover:border-[#00E5FF]/50 transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
          <button
            type="button"
            onClick={() => onSendCommand('emergency_stop')}
            className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-rose-600 rounded-md hover:bg-rose-500 transition-colors whitespace-nowrap"
          >
            <OctagonAlert className="w-3.5 h-3.5" />
            Emergency Stop
          </button>
        </div>
      </div>

      {/* 7-Mode Flight Controller Switcher Strip */}
      <div className="aero-panel rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400 mr-1 whitespace-nowrap">
            Flight Mode:
          </span>
          {(
            [
              { id: 'MANUAL', label: 'Manual' },
              { id: 'STABILIZE', label: 'Stabilize' },
              { id: 'ALTITUDE_HOLD', label: 'Alt Hold' },
              { id: 'POSITION_HOLD', label: 'Pos Hold' },
              { id: 'WAYPOINT_NAV', label: 'Waypoint' },
              { id: 'MISSION_AUTO', label: 'Auto Mission' },
            ] as Array<{ id: FlightMode; label: string }>
          ).map((m) => {
            const active = snapshot?.flight_mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onSendCommand('set_flight_mode', { mode: m.id })}
                className={`px-2.5 py-1 rounded text-xs font-medium border transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#168BFF]/25 text-[#00E5FF] border-[#00E5FF]/55'
                    : 'bg-[#070B16] text-slate-300 border-[#1C2E4A] hover:border-[#168BFF]/50'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
        {snapshot && (
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums text-slate-300">
            <span>
              Est ({snapshot.state_estimation?.estimator_type.toUpperCase() ?? 'EKF'} SIM):{' '}
              <span className="text-[#00E5FF]">
                {snapshot.state_estimation ? `${snapshot.state_estimation.rmse.position_m.toFixed(2)} m` : '—'}
              </span>
            </span>
            <span>
              Motor Sat:{' '}
              <span className={(snapshot.motor_saturation_pct ?? 0) > 20 ? 'text-amber-400' : 'text-emerald-400'}>
                {(snapshot.motor_saturation_pct ?? 0).toFixed(0)}%
              </span>
            </span>
          </div>
        )}
      </div>

      {/* Collapsible Mission & Wind Disturbance Drawer */}
      {envDrawerOpen && (
        <div className="aero-panel rounded-xl p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400 flex items-center gap-1">
                  <Wind className="w-3 h-3 text-amber-400" /> Crosswind (Wx)
                </span>
                <span className="font-mono tabular-nums text-amber-300">{windX.toFixed(1)} m/s</span>
              </div>
              <input
                type="range"
                min={-10}
                max={10}
                step={0.5}
                value={windX}
                onChange={(e) => applyWind(Number(e.target.value), windZ)}
                className="w-full mt-1"
              />
            </label>
            <label className="block">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400 flex items-center gap-1">
                  <Wind className="w-3 h-3 text-amber-400" /> Headwind (Wz)
                </span>
                <span className="font-mono tabular-nums text-amber-300">{windZ.toFixed(1)} m/s</span>
              </div>
              <input
                type="range"
                min={-10}
                max={10}
                step={0.5}
                value={windZ}
                onChange={(e) => applyWind(windX, Number(e.target.value))}
                className="w-full mt-1"
              />
            </label>
          </div>

          <div className="lg:col-span-6 flex flex-wrap items-center gap-2.5 lg:justify-end">
            <select
              value={selectedMissionId}
              onChange={(e) => setSelectedMissionId(Number(e.target.value))}
              className="bg-[#070B16] border border-[#1C2E4A] rounded-md px-3 py-1.5 text-xs text-slate-100 min-w-[220px]"
            >
              {missions.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.waypoints.length} WPs · {m.validation_status})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onSendCommand('start_mission', { mission_id: selectedMissionId })}
              className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-950 bg-gradient-to-r from-[#00E5FF] to-[#168BFF] rounded-md hover:brightness-110"
            >
              <Play className="w-3.5 h-3.5" />
              Run Mission
            </button>
          </div>
        </div>
      )}

      {/* FULL-WIDTH CINEMATIC 3D FLIGHT ARENA */}
      <div className="h-[520px] xl:h-[580px] w-full">
        <DigitalTwinViewport
          snapshot={snapshot}
          connected={connected}
          visualConfig={visualConfig}
          activeMission={activeMission}
        />
      </div>

      {/* BOTTOM FLIGHT CONTROL CONSOLE: Virtual Joystick + Flight Actions + Live 4-Rotor State */}
      <div className="aero-panel rounded-xl p-4 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
        {/* Left: Virtual Joystick + Throttle/Yaw Controls */}
        <div className="lg:col-span-4 flex items-center justify-center sm:justify-start gap-4">
          <VirtualFlightJoystick
            onCommand={(direction, stepM) => onSendCommand('move', { direction, step_m: stepM })}
          />
          <div className="grid grid-cols-2 gap-1.5 text-xs flex-1 max-w-[210px]">
            <button
              type="button"
              onClick={() => onSendCommand('move', { direction: 'ascend', step_m: 3 })}
              className="flex items-center justify-center gap-1 py-2 rounded-md bg-[#070B16] border border-[#1C2E4A] text-[#00E5FF] hover:border-[#00E5FF]/60 transition-colors"
            >
              <ArrowUp className="w-3.5 h-3.5" /> +3m
            </button>
            <button
              type="button"
              onClick={() => onSendCommand('move', { direction: 'descend', step_m: 3 })}
              className="flex items-center justify-center gap-1 py-2 rounded-md bg-[#070B16] border border-[#1C2E4A] text-slate-300 hover:border-[#00E5FF]/60 transition-colors"
            >
              <ArrowDown className="w-3.5 h-3.5" /> −3m
            </button>
            <button
              type="button"
              onClick={() => onSendCommand('move', { direction: 'yaw_left', yaw_deg: 25 })}
              className="py-2 rounded-md font-mono text-[11px] bg-[#070B16] border border-[#1C2E4A] text-slate-300 hover:border-[#00E5FF]/60 transition-colors"
            >
              YAW −25°
            </button>
            <button
              type="button"
              onClick={() => onSendCommand('move', { direction: 'yaw_right', yaw_deg: 25 })}
              className="py-2 rounded-md font-mono text-[11px] bg-[#070B16] border border-[#1C2E4A] text-slate-300 hover:border-[#00E5FF]/60 transition-colors"
            >
              YAW +25°
            </button>
          </div>
        </div>

        {/* Center: Primary Flight Action Buttons + Takeoff Target Slider */}
        <div className="lg:col-span-5 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onSendCommand(snapshot?.armed ? 'disarm' : 'arm')}
              className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border transition-colors ${
                snapshot?.armed
                  ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                  : 'bg-[#070B16] border-[#1C2E4A] text-slate-200 hover:border-[#00E5FF]/50'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              {snapshot?.armed ? 'Disarm' : 'Arm'}
            </button>
            <button
              type="button"
              onClick={() => onSendCommand('takeoff', { altitude_m: takeoffAlt })}
              className="px-3.5 py-2 text-xs font-semibold text-slate-950 bg-gradient-to-r from-[#00E5FF] to-[#168BFF] rounded-md hover:brightness-110 transition-all"
            >
              Takeoff ({takeoffAlt} m)
            </button>
            <button
              type="button"
              onClick={() => onSendCommand('hover')}
              className="px-3 py-2 text-xs font-medium text-slate-200 bg-[#070B16] border border-[#1C2E4A] rounded-md hover:border-[#00E5FF]/50 transition-colors"
            >
              Hold Hover
            </button>
            <button
              type="button"
              onClick={() => onSendCommand('land')}
              className="px-3 py-2 text-xs font-medium text-amber-300 bg-[#070B16] border border-amber-500/40 rounded-md hover:bg-amber-500/10 transition-colors"
            >
              Land
            </button>
            <button
              type="button"
              onClick={() =>
                onSendCommand(snapshot?.mission_paused ? 'resume_mission' : 'pause_mission')
              }
              disabled={!snapshot?.active_mission_id}
              className="flex items-center gap-1 px-3 py-2 text-xs font-medium text-slate-200 bg-[#070B16] border border-[#1C2E4A] rounded-md disabled:opacity-40"
            >
              <Pause className="w-3.5 h-3.5" />
              {snapshot?.mission_paused ? 'Resume' : 'Pause'}
            </button>
          </div>
          <label className="flex items-center gap-3 text-xs">
            <span className="text-slate-400 whitespace-nowrap">Takeoff Target</span>
            <input
              type="range"
              min={3}
              max={35}
              step={1}
              value={takeoffAlt}
              onChange={(e) => setTakeoffAlt(Number(e.target.value))}
              className="flex-1"
            />
            <span className="font-mono tabular-nums text-[#00E5FF] w-10 text-right">{takeoffAlt} m</span>
          </label>
        </div>

        {/* Right: Live Attitude & 4-Motor Telemetry */}
        {snapshot && (
          <div className="lg:col-span-3 grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
            <div className="bg-[#070B16] border border-[#1C2E4A] rounded-md p-2.5">
              <span className="text-[10px] font-sans text-slate-400 block">Attitude R/P/Y</span>
              <span className="text-slate-100">
                {snapshot.attitude_deg.roll.toFixed(0)}° / {snapshot.attitude_deg.pitch.toFixed(0)}° /{' '}
                {snapshot.attitude_deg.yaw.toFixed(0)}°
              </span>
            </div>
            <div className="bg-[#070B16] border border-[#1C2E4A] rounded-md p-2.5">
              <span className="text-[10px] font-sans text-slate-400 block">Power Bus</span>
              <span className="text-[#00E5FF]">
                {snapshot.power_w.toFixed(0)}W · {snapshot.battery_current_a.toFixed(1)}A
              </span>
            </div>
            <div className="col-span-2 bg-[#070B16] border border-[#1C2E4A] rounded-md p-2.5">
              <span className="text-[10px] font-sans text-slate-400 block">4-Rotor RPM [M1 · M2 · M3 · M4]</span>
              <span className="text-slate-100">{snapshot.motor_rpm.join(' · ')} RPM</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
