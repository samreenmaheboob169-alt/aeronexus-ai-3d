import { useEffect, useState } from 'react';
import { Plus, Trash2, GitCompare, Pencil } from 'lucide-react';
import { api } from '../services/api';
import type { ComponentCategory, DroneComponentRecord } from '../types/aeronexus';

const CATEGORIES: Array<{ id: ComponentCategory | 'all'; label: string }> = [
  { id: 'all', label: 'All Subsystems' },
  { id: 'motor', label: 'Motors' },
  { id: 'propeller', label: 'Propellers' },
  { id: 'battery', label: 'Batteries' },
  { id: 'esc', label: 'ESCs' },
  { id: 'sensor', label: 'Sensors' },
];

const DEFAULT_SPEC_TEMPLATES: Record<ComponentCategory, Record<string, number | string>> = {
  motor: {
    kv: 880,
    max_current_a: 30,
    continuous_current_a: 21,
    cells_min: 3,
    cells_max: 4,
    max_thrust_g: 1580,
    continuous_thrust_g: 1120,
    efficiency_g_per_w: 8.8,
  },
  propeller: {
    diameter_in: 11,
    pitch_in: 4.7,
    blade_count: 2,
    material: 'Carbon Fiber Composite',
    max_rpm: 11000,
    recommended_motor_kv_min: 700,
    recommended_motor_kv_max: 980,
  },
  battery: {
    cell_count: 4,
    nominal_voltage_v: 14.8,
    full_voltage_v: 16.8,
    cutoff_voltage_v: 13.2,
    capacity_mah: 5500,
    c_rating: 30,
    usable_dod_pct: 80,
    internal_resistance_mohm: 16,
  },
  esc: {
    continuous_current_a: 45,
    peak_current_a: 60,
    cells_min: 3,
    cells_max: 6,
    efficiency_pct: 94,
    protocol: 'DShot600',
  },
  sensor: {
    sensor_type: 'LiDAR / Optical Rangefinder',
    update_rate_hz: 50,
    power_draw_w: 0.65,
    accuracy_m: 0.05,
  },
};

export function ComponentLibraryPage() {
  const [components, setComponents] = useState<DroneComponentRecord[]>([]);
  const [filter, setFilter] = useState<ComponentCategory | 'all'>('all');
  const [compareIds, setCompareIds] = useState<number[]>([]);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [formState, setFormState] = useState({
    name: '',
    category: 'motor' as ComponentCategory,
    manufacturer: 'Custom Aerospace Lab',
    mass_g: 95,
    notes: '',
    specsText: JSON.stringify(DEFAULT_SPEC_TEMPLATES.motor, null, 2),
  });

  const refresh = () => {
    api.listComponents().then(setComponents).catch(() => {});
  };

  useEffect(() => {
    refresh();
  }, []);

  const visible = filter === 'all' ? components : components.filter((c) => c.category === filter);
  const compared = components.filter((c) => compareIds.includes(c.id));

  const openCreateForm = (cat: ComponentCategory = 'motor') => {
    setEditingId(null);
    setFormState({
      name: '',
      category: cat,
      manufacturer: 'Custom Aerospace Lab',
      mass_g: cat === 'battery' ? 450 : cat === 'motor' ? 95 : 20,
      notes: 'Illustrative user-defined engineering assumption.',
      specsText: JSON.stringify(DEFAULT_SPEC_TEMPLATES[cat], null, 2),
    });
    setShowForm(true);
  };

  const openEditForm = (comp: DroneComponentRecord) => {
    setEditingId(comp.id);
    setFormState({
      name: comp.name,
      category: comp.category,
      manufacturer: comp.manufacturer,
      mass_g: comp.mass_g,
      notes: comp.notes,
      specsText: JSON.stringify(comp.specs, null, 2),
    });
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    let parsedSpecs: Record<string, number | string | boolean> = {};
    try {
      parsedSpecs = JSON.parse(formState.specsText);
    } catch {
      setFeedback('Invalid JSON in component specifications.');
      return;
    }

    try {
      if (editingId) {
        await api.updateComponent(editingId, {
          name: formState.name,
          manufacturer: formState.manufacturer,
          mass_g: Number(formState.mass_g),
          specs: parsedSpecs,
          notes: formState.notes,
        });
        setFeedback(`Updated "${formState.name}".`);
      } else {
        await api.createComponent({
          name: formState.name,
          category: formState.category,
          manufacturer: formState.manufacturer,
          mass_g: Number(formState.mass_g),
          specs: parsedSpecs,
          is_illustrative: true,
          notes: formState.notes,
        });
        setFeedback(`Added "${formState.name}" to SQLite component library.`);
      }
      setShowForm(false);
      refresh();
    } catch (err) {
      setFeedback(`Error: ${(err as Error).message}`);
    }
  };

  const handleDelete = async (comp: DroneComponentRecord) => {
    setFeedback(null);
    try {
      await api.deleteComponent(comp.id);
      setCompareIds((prev) => prev.filter((id) => id !== comp.id));
      setFeedback(`Deleted "${comp.name}".`);
      refresh();
    } catch (err) {
      setFeedback((err as Error).message);
    }
  };

  const toggleCompare = (id: number) => {
    setCompareIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 4 ? [...prev, id] : prev
    );
  };

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1440px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#1C2B45]">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">Drone Component Library</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            SQLite propulsion, energy, and sensor catalog · Seeded entries represent illustrative engineering assumptions
          </p>
        </div>
        <button
          type="button"
          onClick={() => openCreateForm(filter === 'all' ? 'motor' : filter)}
          className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-950 bg-cyan-400 rounded-md hover:bg-cyan-300 transition-colors whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Component
        </button>
      </div>

      {/* Category Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0D1424] border border-[#1C2B45] rounded-lg">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setFilter(c.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                filter === c.id
                  ? 'bg-cyan-500/20 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
        {compareIds.length > 0 && (
          <button
            type="button"
            onClick={() => setCompareIds([])}
            className="text-xs text-slate-400 hover:text-slate-200"
          >
            Clear Comparison ({compareIds.length} selected)
          </button>
        )}
      </div>

      {feedback && (
        <div className="text-xs text-cyan-300 bg-[#0D1424] border border-cyan-500/30 px-3.5 py-2 rounded-md">
          {feedback}
        </div>
      )}

      {/* Create / Edit Component Drawer */}
      {showForm && (
        <form onSubmit={handleSubmit} className="aero-panel rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-100">
              {editingId ? 'Edit Component Specification' : 'Create New Component'}
            </h2>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="text-xs text-slate-400 hover:text-slate-200"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <label className="block md:col-span-2">
              <span className="text-xs text-slate-400">Component Name</span>
              <input
                required
                value={formState.name}
                onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                placeholder="e.g., T-Motor MN3110-780KV"
                className="mt-1 w-full bg-[#070B14] border border-[#1C2B45] rounded px-3 py-1.5 text-xs text-slate-100"
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-400">Category</span>
              <select
                disabled={Boolean(editingId)}
                value={formState.category}
                onChange={(e) => {
                  const cat = e.target.value as ComponentCategory;
                  setFormState({
                    ...formState,
                    category: cat,
                    specsText: JSON.stringify(DEFAULT_SPEC_TEMPLATES[cat], null, 2),
                  });
                }}
                className="mt-1 w-full bg-[#070B14] border border-[#1C2B45] rounded px-2.5 py-1.5 text-xs text-slate-100"
              >
                <option value="motor">Motor</option>
                <option value="propeller">Propeller</option>
                <option value="battery">Battery</option>
                <option value="esc">ESC</option>
                <option value="sensor">Sensor</option>
              </select>
            </label>
            <label className="block">
              <span className="text-xs text-slate-400">Unit Mass (g)</span>
              <input
                type="number"
                required
                min={0}
                step={0.5}
                value={formState.mass_g}
                onChange={(e) => setFormState({ ...formState, mass_g: Number(e.target.value) })}
                className="mt-1 w-full bg-[#070B14] border border-[#1C2B45] rounded px-3 py-1.5 text-xs font-mono text-slate-100"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block">
              <span className="text-xs text-slate-400">Manufacturer / Reference</span>
              <input
                value={formState.manufacturer}
                onChange={(e) => setFormState({ ...formState, manufacturer: e.target.value })}
                className="mt-1 w-full bg-[#070B14] border border-[#1C2B45] rounded px-3 py-1.5 text-xs text-slate-100"
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-400">Engineering Notes</span>
              <input
                value={formState.notes}
                onChange={(e) => setFormState({ ...formState, notes: e.target.value })}
                className="mt-1 w-full bg-[#070B14] border border-[#1C2B45] rounded px-3 py-1.5 text-xs text-slate-100"
              />
            </label>
          </div>
          <label className="block">
            <span className="text-xs text-slate-400">Technical Specifications (JSON)</span>
            <textarea
              rows={5}
              value={formState.specsText}
              onChange={(e) => setFormState({ ...formState, specsText: e.target.value })}
              className="mt-1 w-full bg-[#070B14] border border-[#1C2B45] rounded p-3 text-xs font-mono text-cyan-200"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-3.5 py-1.5 text-xs text-slate-300 border border-[#1C2B45] rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 text-xs font-medium text-slate-950 bg-cyan-400 rounded-md hover:bg-cyan-300"
            >
              {editingId ? 'Save Changes' : 'Create Component'}
            </button>
          </div>
        </form>
      )}

      {/* Side-by-Side Comparison Matrix */}
      {compared.length >= 2 && (
        <div className="aero-panel rounded-lg p-5">
          <div className="flex items-center gap-2 mb-3">
            <GitCompare className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-slate-100">Side-by-Side Specification Comparison</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1C2B45] text-slate-400">
                  <th className="py-2 pr-4 font-medium">Parameter</th>
                  {compared.map((c) => (
                    <th key={c.id} className="py-2 px-3 font-semibold text-slate-100">
                      {c.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#17243B] font-mono tabular-nums">
                <tr>
                  <td className="py-2 pr-4 text-slate-400 font-sans">Category</td>
                  {compared.map((c) => (
                    <td key={c.id} className="py-2 px-3 uppercase text-cyan-300">
                      {c.category}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2 pr-4 text-slate-400 font-sans">Unit Mass</td>
                  {compared.map((c) => (
                    <td key={c.id} className="py-2 px-3 text-slate-200">
                      {c.mass_g} g
                    </td>
                  ))}
                </tr>
                {Array.from(new Set(compared.flatMap((c) => Object.keys(c.specs)))).map((specKey) => (
                  <tr key={specKey}>
                    <td className="py-2 pr-4 text-slate-400 font-sans">{specKey.replace(/_/g, ' ')}</td>
                    {compared.map((c) => (
                      <td key={c.id} className="py-2 px-3 text-slate-200">
                        {c.specs[specKey] !== undefined ? String(c.specs[specKey]) : '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Component Catalog Table */}
      <div className="aero-panel rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1C2B45] bg-[#0A101D] text-slate-400">
                <th className="py-3 px-4 font-medium">Component</th>
                <th className="py-3 px-4 font-medium">Subsystem</th>
                <th className="py-3 px-4 font-medium text-right">Mass</th>
                <th className="py-3 px-4 font-medium">Key Specifications</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#17243B]">
              {visible.map((c) => {
                const isSelected = compareIds.includes(c.id);
                const specPairs = Object.entries(c.specs)
                  .slice(0, 4)
                  .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`)
                  .join(' · ');
                return (
                  <tr key={c.id} className="hover:bg-[#111A2E]/60 transition-colors">
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-100">{c.name}</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {c.manufacturer} · {c.is_illustrative ? 'Illustrative assumption' : 'Verified data'}
                      </p>
                    </td>
                    <td className="py-3 px-4 font-mono uppercase text-cyan-300">{c.category}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-200">
                      {c.mass_g.toFixed(1)} g
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-300 max-w-md truncate">
                      {specPairs}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => toggleCompare(c.id)}
                          className={`px-2 py-1 rounded text-[11px] border transition-colors ${
                            isSelected
                              ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-300'
                              : 'border-[#1C2B45] text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {isSelected ? 'Comparing' : 'Compare'}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditForm(c)}
                          className="p-1.5 text-slate-400 hover:text-cyan-300 transition-colors"
                          title="Edit component"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(c)}
                          className="p-1.5 text-slate-400 hover:text-rose-400 transition-colors"
                          title="Delete component"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
