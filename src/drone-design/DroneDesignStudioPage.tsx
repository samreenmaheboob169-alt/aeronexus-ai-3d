import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Plus,
  Save,
} from 'lucide-react';
import { api } from '../services/api';
import type {
  DroneComponentRecord,
  DroneDesignRecord,
  EngineeringCalculationResult,
} from '../types/aeronexus';
import {
  buildQuadcopterVisualConfig,
  type QuadcopterMaterialPreset,
  type QuadcopterSubsystemKey,
} from '../components/three/QuadcopterBuilder';
import { QuadcopterStudioViewport } from '../components/three/QuadcopterStudioViewport';

interface Props {
  activeDesignId: number;
  onSelectActiveDesign: (id: number) => void;
}

const SUBSYSTEM_TREE: Array<{ key: QuadcopterSubsystemKey; label: string; group: string }> = [
  { key: 'frame', label: 'Center Frame & Skids', group: 'Structure' },
  { key: 'arms', label: '4× Carbon Arms', group: 'Structure' },
  { key: 'motors', label: '4× Brushless Motors', group: 'Propulsion' },
  { key: 'propellers', label: '4× Airfoil Propellers', group: 'Propulsion' },
  { key: 'escs', label: '4× Speed Controllers', group: 'Propulsion' },
  { key: 'battery', label: 'LiPo Battery Pack', group: 'Energy' },
  { key: 'flight_controller', label: 'Flight Controller PCB', group: 'Avionics' },
  { key: 'sensors', label: 'IMU / Baro / Mag Suite', group: 'Avionics' },
  { key: 'gps', label: 'GNSS + Compass Mast', group: 'Avionics' },
  { key: 'camera', label: 'Optical Research Camera', group: 'Payload' },
  { key: 'payload', label: 'Underslung Payload Pod', group: 'Payload' },
];

const INITIAL_VISIBILITY: Record<QuadcopterSubsystemKey, boolean> = {
  frame: true,
  arms: true,
  motors: true,
  propellers: true,
  escs: true,
  battery: true,
  flight_controller: true,
  sensors: true,
  gps: true,
  camera: true,
  payload: true,
};

export function DroneDesignStudioPage({ activeDesignId, onSelectActiveDesign }: Props) {
  const [designs, setDesigns] = useState<DroneDesignRecord[]>([]);
  const [components, setComponents] = useState<DroneComponentRecord[]>([]);
  const [draft, setDraft] = useState<DroneDesignRecord | null>(null);
  const [calc, setCalc] = useState<EngineeringCalculationResult | null>(null);
  const [selectedPart, setSelectedPart] = useState<{ key: string; label: string } | null>(null);
  const [partVisibility, setPartVisibility] =
    useState<Record<QuadcopterSubsystemKey, boolean>>(INITIAL_VISIBILITY);
  const [materialPreset, setMaterialPreset] = useState<QuadcopterMaterialPreset>('carbon');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadAll = async (targetId: number) => {
    const [dList, cList, detail] = await Promise.all([
      api.listDrones(),
      api.listComponents(),
      api.getDroneDetail(targetId),
    ]);
    setDesigns(dList);
    setComponents(cList);
    setDraft(detail.design);
    setCalc(detail.calculation);
  };

  useEffect(() => {
    loadAll(activeDesignId).catch(() => {});
  }, [activeDesignId]);

  useEffect(() => {
    if (!draft) return;
    const timer = window.setTimeout(() => {
      api
        .evaluateCalculation({
          design_id: draft.id,
          frame_type: draft.frame_type,
          wheelbase_mm: draft.wheelbase_mm,
          frame_mass_g: draft.frame_mass_g,
          payload_mass_g: draft.payload_mass_g,
          motor_id: draft.motor_id,
          propeller_id: draft.propeller_id,
          battery_id: draft.battery_id,
          esc_id: draft.esc_id,
        })
        .then(setCalc)
        .catch(() => {});
    }, 120);
    return () => window.clearTimeout(timer);
  }, [
    draft?.id,
    draft?.frame_type,
    draft?.wheelbase_mm,
    draft?.frame_mass_g,
    draft?.payload_mass_g,
    draft?.motor_id,
    draft?.propeller_id,
    draft?.battery_id,
    draft?.esc_id,
  ]);

  const byCat = useMemo(
    () => ({
      motor: components.filter((c) => c.category === 'motor'),
      propeller: components.filter((c) => c.category === 'propeller'),
      battery: components.filter((c) => c.category === 'battery'),
      esc: components.filter((c) => c.category === 'esc'),
    }),
    [components]
  );

  const activeProp = components.find((c) => c.id === draft?.propeller_id);
  const activeMotor = components.find((c) => c.id === draft?.motor_id);
  const activeBattery = components.find((c) => c.id === draft?.battery_id);
  const activeEsc = components.find((c) => c.id === draft?.esc_id);

  const visualConfig = useMemo(() => {
    if (!draft) return null;
    return buildQuadcopterVisualConfig(
      draft,
      Number(activeProp?.specs.diameter_in ?? 10),
      Number(activeProp?.specs.blade_count ?? 2),
      materialPreset
    );
  }, [draft, activeProp, materialPreset]);

  const togglePartVisibility = (key: QuadcopterSubsystemKey) => {
    setPartVisibility((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSave = async () => {
    if (!draft) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await api.updateDrone(draft.id, draft);
      setDraft(res.design);
      setCalc(res.calculation);
      setDesigns((prev) => prev.map((d) => (d.id === res.design.id ? res.design : d)));
      setStatusMsg('Configuration saved to SQLite and synced to Digital Twin.');
    } catch (e) {
      setStatusMsg(`Save failed: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const created = await api.createDrone({
        ...draft,
        name: `${draft.name} (Copy)`,
      });
      onSelectActiveDesign(created.id);
      setStatusMsg(`Created new design "${created.name}".`);
    } catch (e) {
      setStatusMsg(`Create failed: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  if (!draft || !visualConfig) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center gap-3 text-slate-300">
        <div className="w-9 h-9 rounded-full border-2 border-[#168BFF]/30 border-t-[#00E5FF] animate-spin" />
        <p className="text-xs font-mono text-cyan-300">Loading 3D Quadcopter CAD Studio...</p>
      </div>
    );
  }

  return (
    <div className="p-4 lg:p-5 space-y-4 max-w-[1720px] mx-auto">
      {/* Studio Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-[#168BFF]/25">
        <div>
          <h1 className="text-xl font-semibold text-white">3D Quadcopter CAD Design Studio</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Interactive 11-subsystem parametric airframe · Exploded assembly, PBR finishes, wireframe &amp; CAD dimensions
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={draft.id}
            onChange={(e) => onSelectActiveDesign(Number(e.target.value))}
            className="bg-[#0D1526] border border-[#1C2E4A] rounded-md px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-[#00E5FF]"
          >
            {designs.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleDuplicate}
            disabled={saving}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#0D1526] border border-[#1C2E4A] rounded-md hover:border-[#00E5FF]/50 transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Save As New
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-slate-950 bg-gradient-to-r from-[#00E5FF] to-[#168BFF] rounded-md hover:brightness-110 transition-all whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : 'Save Configuration'}
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="flex items-center gap-2 text-xs text-[#00E5FF] aero-panel px-3.5 py-2 rounded-md">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* 3-Column Professional CAD Layout: Left Component Library | Center 3D Viewport | Right Properties Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        {/* LEFT PANEL: Component Library & Subsystem Visibility Tree */}
        <div className="xl:col-span-3 aero-panel rounded-xl p-4 space-y-4 max-h-[680px] overflow-y-auto">
          <div>
            <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#00E5FF] block mb-2">
              Frame Topology
            </span>
            <div className="grid grid-cols-2 gap-2">
              {(['X', 'PLUS'] as const).map((ft) => (
                <button
                  key={ft}
                  type="button"
                  onClick={() => setDraft({ ...draft, frame_type: ft })}
                  className={`py-2 text-xs font-medium rounded-md border transition-colors ${
                    draft.frame_type === ft
                      ? 'bg-[#168BFF]/20 border-[#00E5FF]/60 text-[#00E5FF]'
                      : 'bg-[#070B16] border-[#1C2E4A] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {ft === 'X' ? 'X-Frame' : 'Plus-Frame (+)'}
                </button>
              ))}
            </div>
          </div>

          {/* 3D Subsystem Hierarchy & Visibility Toggles */}
          <div className="border-t border-[#17243B] pt-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#00E5FF]">
                Assembly Hierarchy (11)
              </span>
              <button
                type="button"
                onClick={() => setPartVisibility(INITIAL_VISIBILITY)}
                className="text-[10px] text-slate-400 hover:text-[#00E5FF] transition-colors"
              >
                Show All
              </button>
            </div>
            <div className="space-y-1">
              {SUBSYSTEM_TREE.map((item) => {
                const isSelected = selectedPart?.key === item.key;
                const isVisible = partVisibility[item.key];
                return (
                  <div
                    key={item.key}
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border text-xs transition-colors ${
                      isSelected
                        ? 'bg-[#168BFF]/20 border-[#00E5FF]/50 text-[#00E5FF]'
                        : 'bg-[#070B16]/75 border-[#17243B] text-slate-300 hover:border-[#1C2E4A]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedPart(
                          isSelected ? null : { key: item.key, label: item.label }
                        )
                      }
                      className="flex-1 text-left truncate"
                    >
                      {item.label}
                    </button>
                    <button
                      type="button"
                      onClick={() => togglePartVisibility(item.key)}
                      aria-label={`Toggle ${item.label} visibility`}
                      className={`p-1 rounded transition-colors ${
                        isVisible ? 'text-slate-400 hover:text-white' : 'text-rose-400/80'
                      }`}
                    >
                      {isVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Database Component Library Selectors */}
          <div className="border-t border-[#17243B] pt-3.5 space-y-2.5">
            <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#00E5FF] block">
              Component Library
            </span>

            <label className="block">
              <span className="text-[11px] text-slate-400">Brushless Motors (4×)</span>
              <select
                value={draft.motor_id}
                onChange={(e) => setDraft({ ...draft, motor_id: Number(e.target.value) })}
                className="mt-1 w-full bg-[#070B16] border border-[#1C2E4A] rounded px-2.5 py-1.5 text-xs text-slate-100"
              >
                {byCat.motor.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.specs.kv} KV · {m.mass_g}g)
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="text-[11px] text-slate-400">Propellers (4×)</span>
              <select
                value={draft.propeller_id}
                onChange={(e) => setDraft({ ...draft, propeller_id: Number(e.target.value) })}
                className="mt-1 w-full bg-[#070B16] border border-[#1C2E4A] rounded px-2.5 py-1.5 text-xs text-slate-100"
              >
                {byCat.propeller.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.specs.diameter_in}&quot;×{p.specs.pitch_in}&quot;)
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="text-[11px] text-slate-400">LiPo Battery Pack</span>
              <select
                value={draft.battery_id}
                onChange={(e) => setDraft({ ...draft, battery_id: Number(e.target.value) })}
                className="mt-1 w-full bg-[#070B16] border border-[#1C2E4A] rounded px-2.5 py-1.5 text-xs text-slate-100"
              >
                {byCat.battery.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.specs.cell_count}S {b.specs.capacity_mah}mAh)
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="text-[11px] text-slate-400">ESCs (4×)</span>
              <select
                value={draft.esc_id}
                onChange={(e) => setDraft({ ...draft, esc_id: Number(e.target.value) })}
                className="mt-1 w-full bg-[#070B16] border border-[#1C2E4A] rounded px-2.5 py-1.5 text-xs text-slate-100"
              >
                {byCat.esc.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name} ({e.specs.continuous_current_a}A cont)
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* CENTER PANEL: Large Interactive 3D CAD Viewport */}
        <div className="xl:col-span-6 h-[580px] xl:h-[680px]">
          <QuadcopterStudioViewport
            visualConfig={visualConfig}
            selectedComponentKey={selectedPart?.key ?? null}
            selectedComponentLabel={selectedPart?.label ?? null}
            partVisibility={partVisibility}
            materialPreset={materialPreset}
            onChangeMaterialPreset={setMaterialPreset}
            onSelectComponent={(key, label) =>
              setSelectedPart(key && label ? { key, label } : null)
            }
          />
        </div>

        {/* RIGHT PANEL: Properties Inspector & Live Engineering Analysis */}
        <div className="xl:col-span-3 aero-panel rounded-xl p-4 space-y-4 max-h-[680px] overflow-y-auto">
          <div className="space-y-3">
            <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#00E5FF] block">
              Properties Inspector
            </span>
            <label className="block">
              <span className="text-[11px] text-slate-400">Airframe Name</span>
              <input
                type="text"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className="mt-1 w-full bg-[#070B16] border border-[#1C2E4A] rounded px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-[#00E5FF]"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Wheelbase</span>
                <span className="font-mono tabular-nums text-[#00E5FF]">{draft.wheelbase_mm} mm</span>
              </div>
              <input
                type="range"
                min={250}
                max={900}
                step={10}
                value={draft.wheelbase_mm}
                onChange={(e) => setDraft({ ...draft, wheelbase_mm: Number(e.target.value) })}
                className="w-full mt-1"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Arm Tube Diameter</span>
                <span className="font-mono tabular-nums text-slate-200">{draft.arm_diameter_mm} mm</span>
              </div>
              <input
                type="range"
                min={10}
                max={34}
                step={1}
                value={draft.arm_diameter_mm}
                onChange={(e) => setDraft({ ...draft, arm_diameter_mm: Number(e.target.value) })}
                className="w-full mt-1"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Frame Mass</span>
                <span className="font-mono tabular-nums text-slate-200">{draft.frame_mass_g} g</span>
              </div>
              <input
                type="range"
                min={150}
                max={1200}
                step={10}
                value={draft.frame_mass_g}
                onChange={(e) => setDraft({ ...draft, frame_mass_g: Number(e.target.value) })}
                className="w-full mt-1"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Payload Mass</span>
                <span className="font-mono tabular-nums text-amber-300">{draft.payload_mass_g} g</span>
              </div>
              <input
                type="range"
                min={0}
                max={1500}
                step={25}
                value={draft.payload_mass_g}
                onChange={(e) => setDraft({ ...draft, payload_mass_g: Number(e.target.value) })}
                className="w-full mt-1"
              />
            </label>

            <label className="flex items-center justify-between text-xs text-slate-300 pt-1">
              <span>Optical Camera Gimbal</span>
              <input
                type="checkbox"
                checked={draft.sensor_placement.camera_enabled}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    sensor_placement: { ...draft.sensor_placement, camera_enabled: e.target.checked },
                  })
                }
                className="accent-[#00E5FF]"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">GPS Mast Elevation</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {(draft.sensor_placement.gps_offset_m[1] * 1000).toFixed(0)} mm
                </span>
              </div>
              <input
                type="range"
                min={0.075}
                max={0.18}
                step={0.005}
                value={draft.sensor_placement.gps_offset_m[1]}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    sensor_placement: {
                      ...draft.sensor_placement,
                      gps_offset_m: [
                        draft.sensor_placement.gps_offset_m[0],
                        Number(e.target.value),
                        draft.sensor_placement.gps_offset_m[2],
                      ],
                    },
                  })
                }
                className="w-full mt-1"
              />
            </label>
          </div>

          {/* Selected Component Inspector */}
          <div className="border-t border-[#17243B] pt-3.5 space-y-2">
            <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#00E5FF] block">
              Selected Subsystem
            </span>
            {selectedPart ? (
              <div className="bg-[#070B16] border border-[#168BFF]/40 rounded-lg p-3 space-y-1.5 text-xs">
                <p className="font-semibold text-[#00E5FF]">{selectedPart.label}</p>
                {(selectedPart.key === 'motors' || selectedPart.key === 'motor') && activeMotor && (
                  <p className="text-slate-300 font-mono text-[11px] leading-relaxed">
                    {activeMotor.name} · {activeMotor.specs.kv} KV · Peak {activeMotor.specs.max_thrust_g}g · Cont {activeMotor.specs.continuous_thrust_g}g · {activeMotor.mass_g}g
                  </p>
                )}
                {(selectedPart.key === 'propellers' || selectedPart.key === 'propeller') && activeProp && (
                  <p className="text-slate-300 font-mono text-[11px] leading-relaxed">
                    {activeProp.name} · {activeProp.specs.diameter_in}&quot;×{activeProp.specs.pitch_in}&quot; · {activeProp.specs.material}
                  </p>
                )}
                {selectedPart.key === 'battery' && activeBattery && (
                  <p className="text-slate-300 font-mono text-[11px] leading-relaxed">
                    {activeBattery.name} · {activeBattery.specs.cell_count}S {activeBattery.specs.nominal_voltage_v}V · {activeBattery.specs.capacity_mah} mAh · {activeBattery.mass_g}g
                  </p>
                )}
                {(selectedPart.key === 'escs' || selectedPart.key === 'esc') && activeEsc && (
                  <p className="text-slate-300 font-mono text-[11px] leading-relaxed">
                    {activeEsc.name} · {activeEsc.specs.continuous_current_a}A cont / {activeEsc.specs.peak_current_a}A peak · {activeEsc.mass_g}g
                  </p>
                )}
                {(selectedPart.key === 'frame' || selectedPart.key === 'arms') && (
                  <p className="text-slate-300 font-mono text-[11px] leading-relaxed">
                    {draft.frame_type}-Frame · WB {draft.wheelbase_mm} mm · Arm Ø {draft.arm_diameter_mm} mm · {draft.frame_mass_g} g
                  </p>
                )}
                {selectedPart.key === 'gps' && (
                  <p className="text-slate-300 font-mono text-[11px] leading-relaxed">
                    Dual-Band GNSS + Magnetometer Mast · Offset ({draft.sensor_placement.gps_offset_m.map((v) => `${(v * 1000).toFixed(0)}mm`).join(', ')})
                  </p>
                )}
                {(selectedPart.key === 'flight_controller' || selectedPart.key === 'sensors') && (
                  <p className="text-slate-300 font-mono text-[11px] leading-relaxed">
                    Avionics Stack: Flight Controller + 6-Axis IMU + Barometer + Mag · {draft.avionics_mass_g} g
                  </p>
                )}
                {selectedPart.key === 'camera' && (
                  <p className="text-slate-300 font-mono text-[11px] leading-relaxed">
                    2-Axis Stabilized Optical Research Camera · Offset ({draft.sensor_placement.camera_offset_m.map((v) => `${(v * 1000).toFixed(0)}mm`).join(', ')})
                  </p>
                )}
                {selectedPart.key === 'payload' && (
                  <p className="text-slate-300 font-mono text-[11px] leading-relaxed">
                    Underslung Research Payload Pod · Configured mass {draft.payload_mass_g} g
                  </p>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-slate-400 bg-[#070B16]/70 border border-[#17243B] rounded-lg p-3 leading-relaxed">
                Click any 3D subsystem in the viewport or select an entry in the left assembly tree to highlight and inspect its specifications.
              </p>
            )}
          </div>

          {/* Live Analytical Evaluation Summary */}
          {calc && (
            <div className="border-t border-[#17243B] pt-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#00E5FF]">
                  Live Performance
                </span>
                {calc.compatibility.some((c) => c.severity === 'error') ? (
                  <span className="flex items-center gap-1 text-[10px] text-rose-400 font-mono">
                    <AlertTriangle className="w-3 h-3" /> Conflict
                  </span>
                ) : (
                  <span className="text-[10px] text-emerald-400 font-mono">● Nominal</span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 font-mono tabular-nums text-xs">
                <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-2">
                  <span className="text-[10px] font-sans text-slate-400 block">AUW Mass</span>
                  <span className="text-white font-semibold">{calc.mass_breakdown_g.total_takeoff_mass_g} g</span>
                </div>
                <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-2">
                  <span className="text-[10px] font-sans text-slate-400 block">Peak / Cont TWR</span>
                  <span className="text-[#00E5FF] font-semibold">
                    {calc.thrust_to_weight_ratio_peak} / {calc.thrust_to_weight_ratio_continuous}
                  </span>
                </div>
                <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-2">
                  <span className="text-[10px] font-sans text-slate-400 block">Est. Hover</span>
                  <span className="text-emerald-400 font-semibold">{calc.estimated_flight_time_hover_min} min</span>
                </div>
                <div className="bg-[#070B16] border border-[#1C2E4A] rounded p-2">
                  <span className="text-[10px] font-sans text-slate-400 block">Hover Power</span>
                  <span className="text-slate-100 font-semibold">{calc.estimated_hover_power_w.toFixed(0)} W</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
