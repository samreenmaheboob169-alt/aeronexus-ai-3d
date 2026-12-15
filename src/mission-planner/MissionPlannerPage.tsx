import { useEffect, useState } from 'react';
import { Box, Map, Pause, Play, Plus, Route, Save, Trash2 } from 'lucide-react';
import { api } from '../services/api';
import type {
  MissionRecord,
  ObstacleItem,
  PageId,
  SimulationStateSnapshot,
  WaypointItem,
} from '../types/aeronexus';
import { MissionPlanner3DViewport } from '../components/three/MissionPlanner3DViewport';

interface Props {
  activeDesignId: number;
  snapshot: SimulationStateSnapshot | null;
  onSendCommand: (cmd: string, payload?: Record<string, unknown>) => Promise<void>;
  onNavigate: (page: PageId) => void;
}

export function MissionPlannerPage({
  activeDesignId,
  snapshot,
  onSendCommand,
  onNavigate,
}: Props) {
  const [missions, setMissions] = useState<MissionRecord[]>([]);
  const [active, setActive] = useState<MissionRecord | null>(null);
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadMissions = async (selectId?: number) => {
    const list = await api.listMissions();
    setMissions(list);
    if (list.length > 0) {
      const target = selectId ? list.find((m) => m.id === selectId) ?? list[0] : list[0];
      setActive(target);
    }
  };

  useEffect(() => {
    loadMissions().catch(() => {});
  }, []);

  if (!active) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center gap-3 text-slate-300">
        <div className="w-9 h-9 rounded-full border-2 border-[#168BFF]/30 border-t-[#00E5FF] animate-spin" />
        <p className="text-xs font-mono text-cyan-300">Loading 3D Autonomous Mission Planner...</p>
      </div>
    );
  }

  const addWaypointAt = (x: number, z: number) => {
    const nextWps: WaypointItem[] = [
      ...active.waypoints,
      {
        seq: active.waypoints.length + 1,
        x,
        z,
        altitude_m: Math.min(active.max_altitude_m - 5, 16),
        speed_m_s: 4.5,
        hold_time_s: 1.5,
      },
    ];
    setActive({ ...active, waypoints: nextWps });
  };

  const SVG_SIZE = 480;
  const WORLD_RANGE = Math.max(110, active.geofence_radius_m * 1.15);
  const toSvg = (val: number) => ((val + WORLD_RANGE) / (2 * WORLD_RANGE)) * SVG_SIZE;
  const toSvgZ = (z: number) => SVG_SIZE - ((z + WORLD_RANGE) / (2 * WORLD_RANGE)) * SVG_SIZE;

  const handleMapClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / rect.width) * SVG_SIZE;
    const sy = ((e.clientY - rect.top) / rect.height) * SVG_SIZE;
    const x = Number((((sx / SVG_SIZE) * 2 - 1) * WORLD_RANGE).toFixed(1));
    const z = Number(((((SVG_SIZE - sy) / SVG_SIZE) * 2 - 1) * WORLD_RANGE).toFixed(1));
    addWaypointAt(x, z);
  };

  const handleSaveMission = async () => {
    setStatusMsg(null);
    const updated = await api.updateMission(active.id, {
      name: active.name,
      description: active.description,
      design_id: activeDesignId,
      max_altitude_m: active.max_altitude_m,
      geofence_radius_m: active.geofence_radius_m,
      waypoints: active.waypoints,
      obstacles: active.obstacles,
    });
    setActive(updated);
    setMissions((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    setStatusMsg(`Saved & validated mission (${updated.validation_status}).`);
  };

  const handleCreateMission = async () => {
    const created = await api.createMission({
      name: `Research Mission #${missions.length + 1}`,
      description: 'Simulated autonomous corridor test',
      design_id: activeDesignId,
      max_altitude_m: 45,
      geofence_radius_m: 100,
      waypoints: [
        { seq: 1, x: 0, z: 0, altitude_m: 10, speed_m_s: 4, hold_time_s: 1.5 },
        { seq: 2, x: 25, z: 20, altitude_m: 14, speed_m_s: 4.5, hold_time_s: 1.5 },
        { seq: 3, x: -20, z: 25, altitude_m: 14, speed_m_s: 4.5, hold_time_s: 1.5 },
      ],
      obstacles: active.obstacles,
    });
    await loadMissions(created.id);
    setStatusMsg(`Created "${created.name}".`);
  };

  const handleAutoRoute = async () => {
    const res = await api.autoRouteMission({
      waypoints: active.waypoints,
      obstacles: active.obstacles,
    });
    setActive({ ...active, waypoints: res.waypoints });
    setStatusMsg('Inserted obstacle-avoidance detour waypoints. Click Save & Validate to persist.');
  };

  const handleRunInSim = async () => {
    await handleSaveMission();
    await onSendCommand('start_mission', { mission_id: active.id });
    onNavigate('simulator');
  };

  const updateWp = (idx: number, key: keyof WaypointItem, value: number) => {
    const next = active.waypoints.map((w, i) => (i === idx ? { ...w, [key]: value } : w));
    setActive({ ...active, waypoints: next });
  };

  const addObstacle = () => {
    const nextObs: ObstacleItem = {
      id: `obs-${Date.now()}`,
      label: `Obstacle ${active.obstacles.length + 1}`,
      x: 10,
      z: -15,
      radius_m: 6,
      height_m: 25,
    };
    setActive({ ...active, obstacles: [...active.obstacles, nextObs] });
  };

  return (
    <div className="p-4 lg:p-6 space-y-5 max-w-[1680px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-[#168BFF]/25">
        <div>
          <h1 className="text-xl font-semibold text-white">3D Autonomous Mission Planner</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Interactive 3D terrain corridor · Geofence &amp; obstacle validation · Direct Digital Twin execution
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={active.id}
            onChange={(e) => {
              const found = missions.find((m) => m.id === Number(e.target.value));
              if (found) setActive(found);
            }}
            className="bg-[#0D1526] border border-[#1C2E4A] rounded-md px-3 py-1.5 text-xs text-slate-100"
          >
            {missions.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleCreateMission}
            className="flex items-center gap-1 px-3 py-1.5 text-xs text-slate-200 bg-[#0D1526] border border-[#1C2E4A] rounded-md hover:border-[#00E5FF]/50"
          >
            <Plus className="w-3.5 h-3.5" /> New
          </button>
          <button
            type="button"
            onClick={handleAutoRoute}
            className="flex items-center gap-1 px-3 py-1.5 text-xs text-[#00E5FF] bg-[#0D1526] border border-[#00E5FF]/40 rounded-md hover:bg-[#168BFF]/15"
          >
            <Route className="w-3.5 h-3.5" /> Auto-Avoid Obstacles
          </button>
          <button
            type="button"
            onClick={handleSaveMission}
            className="flex items-center gap-1 px-3.5 py-1.5 text-xs text-slate-200 bg-[#0D1526] border border-[#1C2E4A] rounded-md hover:border-[#00E5FF]/50"
          >
            <Save className="w-3.5 h-3.5" /> Save &amp; Validate
          </button>
          <button
            type="button"
            onClick={handleRunInSim}
            className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-slate-950 bg-gradient-to-r from-[#00E5FF] to-[#168BFF] rounded-md hover:brightness-110"
          >
            <Play className="w-3.5 h-3.5" /> Run in Simulator
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="text-xs text-[#00E5FF] aero-panel px-3.5 py-2 rounded-md">{statusMsg}</div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left Interactive 3D Terrain / 2D Tactical Map Stage */}
        <div className="xl:col-span-7 aero-panel rounded-xl p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setViewMode('3d')}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                  viewMode === '3d'
                    ? 'bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/40'
                    : 'text-slate-400 hover:text-slate-200 border border-[#1C2E4A]'
                }`}
              >
                <Box className="w-3.5 h-3.5" /> 3D Terrain &amp; Airspace
              </button>
              <button
                type="button"
                onClick={() => setViewMode('2d')}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                  viewMode === '2d'
                    ? 'bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/40'
                    : 'text-slate-400 hover:text-slate-200 border border-[#1C2E4A]'
                }`}
              >
                <Map className="w-3.5 h-3.5" /> 2D ENU Tactical Grid
              </button>
            </div>

            <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
              <span className="text-slate-300">Dist {active.total_distance_m} m</span>
              <span className="text-slate-600">|</span>
              <span className="text-[#00E5FF]">Est {active.estimated_duration_s} s</span>
              <span className="text-slate-600">|</span>
              <span
                className={`font-semibold ${
                  active.validation_status === 'INVALID'
                    ? 'text-rose-400'
                    : active.validation_status === 'WARNINGS'
                    ? 'text-amber-400'
                    : 'text-emerald-400'
                }`}
              >
                {active.validation_status}
              </span>
            </div>
          </div>

          {viewMode === '3d' ? (
            <div className="h-[510px] w-full">
              <MissionPlanner3DViewport
                mission={active}
                snapshot={snapshot}
                onAddWaypoint={addWaypointAt}
              />
            </div>
          ) : (
            <div className="flex justify-center py-2">
              <svg
                viewBox={`0 0 ${SVG_SIZE} ${SVG_SIZE}`}
                onClick={handleMapClick}
                className="w-full max-w-[490px] aspect-square bg-[#070B16] border border-[#1C2E4A] rounded-lg cursor-crosshair"
              >
                {Array.from({ length: 11 }, (_, i) => (i * SVG_SIZE) / 10).map((pos) => (
                  <g key={pos}>
                    <line x1={pos} y1={0} x2={pos} y2={SVG_SIZE} stroke="#111F38" strokeWidth={1} />
                    <line x1={0} y1={pos} x2={SVG_SIZE} y2={pos} stroke="#111F38" strokeWidth={1} />
                  </g>
                ))}
                <line x1={SVG_SIZE / 2} y1={0} x2={SVG_SIZE / 2} y2={SVG_SIZE} stroke="#1E3A5F" strokeWidth={1} />
                <line x1={0} y1={SVG_SIZE / 2} x2={SVG_SIZE} y2={SVG_SIZE / 2} stroke="#1E3A5F" strokeWidth={1} />
                <circle
                  cx={SVG_SIZE / 2}
                  cy={SVG_SIZE / 2}
                  r={(active.geofence_radius_m / WORLD_RANGE) * (SVG_SIZE / 2)}
                  fill="none"
                  stroke="#F59E0B"
                  strokeDasharray="6 4"
                  strokeWidth={1.5}
                />
                {active.obstacles.map((obs) => (
                  <g key={obs.id}>
                    <circle
                      cx={toSvg(obs.x)}
                      cy={toSvgZ(obs.z)}
                      r={(obs.radius_m / WORLD_RANGE) * (SVG_SIZE / 2)}
                      fill="rgba(239,68,68,0.22)"
                      stroke="#EF4444"
                      strokeWidth={1.5}
                    />
                    <text
                      x={toSvg(obs.x)}
                      y={toSvgZ(obs.z) - 8}
                      textAnchor="middle"
                      fill="#FCA5A5"
                      fontSize={9}
                    >
                      {obs.label}
                    </text>
                  </g>
                ))}
                {active.waypoints.length >= 2 && (
                  <polyline
                    fill="none"
                    stroke="#00E5FF"
                    strokeWidth={2}
                    points={active.waypoints.map((w) => `${toSvg(w.x)},${toSvgZ(w.z)}`).join(' ')}
                  />
                )}
                {active.waypoints.map((w, idx) => (
                  <g key={idx}>
                    <circle cx={toSvg(w.x)} cy={toSvgZ(w.z)} r={6} fill="#0D1526" stroke="#00E5FF" strokeWidth={2} />
                    <text
                      x={toSvg(w.x) + 9}
                      y={toSvgZ(w.z) - 6}
                      fill="#E6EEF8"
                      fontSize={10}
                      fontFamily="IBM Plex Mono"
                    >
                      WP{idx + 1} ({w.altitude_m}m)
                    </text>
                  </g>
                ))}
                {snapshot && (
                  <circle
                    cx={toSvg(snapshot.position.x)}
                    cy={toSvgZ(snapshot.position.z)}
                    r={5}
                    fill="#10B981"
                    stroke="#FFFFFF"
                    strokeWidth={1.5}
                  />
                )}
              </svg>
            </div>
          )}

          {/* Validation Summary */}
          <div className="border-t border-[#17243B] pt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="space-y-0.5">
              {active.validation_messages.map((msg, i) => (
                <p key={i} className="text-slate-400">
                  · {msg}
                </p>
              ))}
            </div>
          </div>
        </div>

        {/* Right Mission Configuration Panel */}
        <div className="xl:col-span-5 space-y-4">
          <div className="aero-panel rounded-xl p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <label className="block">
                <span className="text-slate-400">Mission Name</span>
                <input
                  value={active.name}
                  onChange={(e) => setActive({ ...active, name: e.target.value })}
                  className="mt-1 w-full bg-[#070B16] border border-[#1C2E4A] rounded px-2.5 py-1.5 text-slate-100"
                />
              </label>
              <label className="block">
                <span className="text-slate-400">Geofence Radius (m)</span>
                <input
                  type="number"
                  min={20}
                  max={400}
                  value={active.geofence_radius_m}
                  onChange={(e) => setActive({ ...active, geofence_radius_m: Number(e.target.value) })}
                  className="mt-1 w-full bg-[#070B16] border border-[#1C2E4A] rounded px-2.5 py-1.5 font-mono text-slate-100"
                />
              </label>
              <label className="block">
                <span className="text-slate-400">Max Altitude (m)</span>
                <input
                  type="number"
                  min={10}
                  max={180}
                  value={active.max_altitude_m}
                  onChange={(e) => setActive({ ...active, max_altitude_m: Number(e.target.value) })}
                  className="mt-1 w-full bg-[#070B16] border border-[#1C2E4A] rounded px-2.5 py-1.5 font-mono text-slate-100"
                />
              </label>
            </div>

            {snapshot?.active_mission_id === active.id && (
              <div className="flex items-center justify-between bg-[#070B16] border border-[#00E5FF]/40 rounded px-3.5 py-2 text-xs">
                <span className="font-mono text-[#00E5FF]">
                  Executing WP {snapshot.active_waypoint_index + 1} / {active.waypoints.length}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onSendCommand(snapshot.mission_paused ? 'resume_mission' : 'pause_mission')
                  }
                  className="flex items-center gap-1 text-slate-200 hover:text-white"
                >
                  <Pause className="w-3.5 h-3.5" />
                  {snapshot.mission_paused ? 'Resume' : 'Pause'}
                </button>
              </div>
            )}

            <div className="overflow-x-auto max-h-[290px]">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1C2E4A] text-slate-400">
                    <th className="py-2 pr-2">#</th>
                    <th className="py-2 px-1">East X (m)</th>
                    <th className="py-2 px-1">North Z (m)</th>
                    <th className="py-2 px-1">Alt (m)</th>
                    <th className="py-2 px-1">Speed</th>
                    <th className="py-2 pl-1 text-right">Del</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#17243B] font-mono tabular-nums">
                  {active.waypoints.map((wp, idx) => (
                    <tr key={idx}>
                      <td className="py-1.5 pr-2 text-[#00E5FF]">WP{idx + 1}</td>
                      <td className="py-1.5 px-1">
                        <input
                          type="number"
                          step={1}
                          value={wp.x}
                          onChange={(e) => updateWp(idx, 'x', Number(e.target.value))}
                          className="w-16 bg-[#070B16] border border-[#1C2E4A] rounded px-1.5 py-1 text-slate-100"
                        />
                      </td>
                      <td className="py-1.5 px-1">
                        <input
                          type="number"
                          step={1}
                          value={wp.z}
                          onChange={(e) => updateWp(idx, 'z', Number(e.target.value))}
                          className="w-16 bg-[#070B16] border border-[#1C2E4A] rounded px-1.5 py-1 text-slate-100"
                        />
                      </td>
                      <td className="py-1.5 px-1">
                        <input
                          type="number"
                          step={1}
                          value={wp.altitude_m}
                          onChange={(e) => updateWp(idx, 'altitude_m', Number(e.target.value))}
                          className="w-16 bg-[#070B16] border border-[#1C2E4A] rounded px-1.5 py-1 text-slate-100"
                        />
                      </td>
                      <td className="py-1.5 px-1">
                        <input
                          type="number"
                          step={0.5}
                          value={wp.speed_m_s}
                          onChange={(e) => updateWp(idx, 'speed_m_s', Number(e.target.value))}
                          className="w-14 bg-[#070B16] border border-[#1C2E4A] rounded px-1.5 py-1 text-slate-100"
                        />
                      </td>
                      <td className="py-1.5 pl-1 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setActive({
                              ...active,
                              waypoints: active.waypoints.filter((_, i) => i !== idx),
                            })
                          }
                          className="p-1 text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="aero-panel rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-200">3D Airspace Obstacles</h2>
              <button
                type="button"
                onClick={addObstacle}
                className="flex items-center gap-1 text-xs text-[#00E5FF] hover:underline"
              >
                <Plus className="w-3.5 h-3.5" /> Add Obstacle
              </button>
            </div>
            <div className="space-y-2 text-xs font-mono tabular-nums">
              {active.obstacles.map((obs, idx) => (
                <div
                  key={obs.id}
                  className="flex items-center justify-between gap-2 bg-[#070B16] border border-[#1C2E4A] rounded px-3 py-2"
                >
                  <span className="font-sans text-slate-200">{obs.label}</span>
                  <span className="text-slate-400">
                    ({obs.x}m, {obs.z}m) · R={obs.radius_m}m · H={obs.height_m}m
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setActive({
                        ...active,
                        obstacles: active.obstacles.filter((_, i) => i !== idx),
                      })
                    }
                    className="text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
