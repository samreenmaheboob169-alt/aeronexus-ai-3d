import { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { Calculator } from 'lucide-react';
import { api } from '../services/api';
import type { DroneDesignRecord, EngineeringCalculationResult } from '../types/aeronexus';

interface Props {
  activeDesignId: number;
}

export function EngineeringCalculatorPage({ activeDesignId }: Props) {
  const [designs, setDesigns] = useState<DroneDesignRecord[]>([]);
  const [selectedId, setSelectedId] = useState(activeDesignId);
  const [payloadOverride, setPayloadOverride] = useState<number | null>(null);
  const [frameMassOverride, setFrameMassOverride] = useState<number | null>(null);
  const [result, setResult] = useState<EngineeringCalculationResult | null>(null);

  useEffect(() => {
    setSelectedId(activeDesignId);
  }, [activeDesignId]);

  useEffect(() => {
    api.listDrones().then(setDesigns).catch(() => {});
  }, []);

  useEffect(() => {
    const payload: Record<string, unknown> = { design_id: selectedId };
    if (payloadOverride !== null) payload.payload_mass_g = payloadOverride;
    if (frameMassOverride !== null) payload.frame_mass_g = frameMassOverride;
    api.evaluateCalculation(payload).then(setResult).catch(() => {});
  }, [selectedId, payloadOverride, frameMassOverride]);

  if (!result) {
    return <div className="p-8 text-sm text-slate-400 font-mono">Running aerospace propulsion solver...</div>;
  }

  const thrustComparisonData = [
    { metric: 'Required Hover', newtons: result.hover_thrust_total_n },
    { metric: 'Continuous Thrust', newtons: result.continuous_thrust_total_n },
    { metric: 'Peak Burst Thrust', newtons: result.max_thrust_total_n },
  ];

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1440px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#1C2B45]">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">Aerospace Engineering Calculation Engine</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Backend analytical propulsion, energy, voltage sag, continuous vs peak thrust, and inertia solver
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Calculator className="w-4 h-4 text-cyan-400" />
          <select
            value={selectedId}
            onChange={(e) => {
              setSelectedId(Number(e.target.value));
              setPayloadOverride(null);
              setFrameMassOverride(null);
            }}
            className="bg-[#0D1424] border border-[#1C2B45] rounded-md px-3 py-1.5 text-xs text-slate-100"
          >
            {designs.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Interactive What-If Sensitivity Bar */}
      <div className="aero-panel rounded-lg p-5 grid grid-cols-1 md:grid-cols-3 gap-6">
        <label className="block">
          <div className="flex justify-between text-xs">
            <span className="text-slate-400">What-If Payload Mass</span>
            <span className="font-mono tabular-nums text-cyan-300">
              {payloadOverride ?? result.mass_breakdown_g.payload_g} g
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={1600}
            step={25}
            value={payloadOverride ?? result.mass_breakdown_g.payload_g}
            onChange={(e) => setPayloadOverride(Number(e.target.value))}
            className="w-full mt-2"
          />
        </label>

        <label className="block">
          <div className="flex justify-between text-xs">
            <span className="text-slate-400">What-If Frame Mass</span>
            <span className="font-mono tabular-nums text-slate-200">
              {frameMassOverride ?? result.mass_breakdown_g.frame_g} g
            </span>
          </div>
          <input
            type="range"
            min={150}
            max={1200}
            step={15}
            value={frameMassOverride ?? result.mass_breakdown_g.frame_g}
            onChange={(e) => setFrameMassOverride(Number(e.target.value))}
            className="w-full mt-2"
          />
        </label>

        <div className="flex items-end justify-end">
          <button
            type="button"
            onClick={() => {
              setPayloadOverride(null);
              setFrameMassOverride(null);
            }}
            className="px-3.5 py-2 text-xs text-slate-300 border border-[#1C2B45] rounded-md hover:border-cyan-500/50 transition-colors"
          >
            Reset to Saved Design
          </button>
        </div>
      </div>

      {/* 12 Core Engineering Outputs Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 font-mono tabular-nums">
        {[
          { label: '1. Total Take-Off Mass', value: `${result.mass_breakdown_g.total_takeoff_mass_g} g`, sub: `${result.mass_breakdown_g.total_takeoff_mass_kg} kg` },
          { label: '2. Weight Force (W = m·g)', value: `${result.weight_n} N`, sub: 'g = 9.80665 m/s²' },
          { label: '3. Required Hover Thrust', value: `${result.hover_thrust_total_n} N`, sub: 'Total static hover lift' },
          { label: '4. Per-Motor Hover Thrust', value: `${result.hover_thrust_per_motor_n} N`, sub: `${result.hover_thrust_per_motor_g} g-force / motor` },
          { label: '5. Max vs Continuous Thrust', value: `${result.max_thrust_total_n} N`, sub: `Continuous: ${result.continuous_thrust_total_n} N` },
          { label: '6. Thrust-to-Weight Ratio', value: `${result.thrust_to_weight_ratio_peak}:1`, sub: `Continuous TWR: ${result.thrust_to_weight_ratio_continuous}:1` },
          { label: '7. Battery Energy (Total / Usable)', value: `${result.battery_energy_total_wh} Wh`, sub: `Usable (${result.usable_depth_of_discharge_pct}% DoD): ${result.battery_energy_usable_wh} Wh` },
          { label: '8. Est. Hover Electrical Power', value: `${result.estimated_hover_power_w} W`, sub: `Cruise: ${result.estimated_cruise_power_w} W · Peak: ${result.estimated_peak_power_w} W` },
          { label: '9. Est. Flight Endurance', value: `${result.estimated_flight_time_hover_min} min`, sub: `Cruise ${result.estimated_flight_time_cruise_min} min (Band ${result.endurance_uncertainty_range_min[0]}–${result.endurance_uncertainty_range_min[1]})` },
          { label: '10. Safe Payload Capacity Est.', value: `${result.payload_capacity_estimate_g} g`, sub: 'Maintaining TWR ≥ 2.0 peak / 1.5 cont' },
          { label: '11. Motor Loading at Hover', value: `${result.motor_loading_hover_pct}%`, sub: `Peak throttle fraction: ${result.hover_throttle_pct}%` },
          { label: '12. Hover Current & Sag Voltage', value: `${result.estimated_hover_current_a} A`, sub: `${result.nominal_voltage_v} V nom → ${result.loaded_voltage_under_sag_v} V sag` },
        ].map((item) => (
          <div key={item.label} className="aero-panel rounded-lg p-4">
            <p className="text-[11px] font-sans text-slate-400">{item.label}</p>
            <p className="text-xl font-semibold text-slate-100 mt-1.5">{item.value}</p>
            <p className="text-[11px] text-slate-400 mt-1">{item.sub}</p>
          </div>
        ))}
      </div>

      {/* Thrust Envelope Chart + Inertia & Compatibility */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 aero-panel rounded-lg p-5">
          <h2 className="text-sm font-semibold text-slate-100">Continuous vs Peak Thrust Envelope (N)</h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Peak burst thrust is short-duration only; sustained climbs must remain inside the continuous thrust ceiling
          </p>
          <div className="h-[240px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={thrustComparisonData} layout="vertical" margin={{ left: 20, right: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1C2B45" />
                <XAxis type="number" stroke="#94A3B8" fontSize={11} unit=" N" />
                <YAxis type="category" dataKey="metric" stroke="#94A3B8" fontSize={11} width={120} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#0A101D', border: '1px solid #1C2B45', fontSize: '12px' }}
                />
                <Bar dataKey="newtons" fill="#3B82F6" radius={[0, 3, 3, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-4 pt-4 border-t border-[#17243B] grid grid-cols-3 gap-3 text-xs font-mono tabular-nums">
            <div>
              <span className="text-slate-500 block">Ixx (Roll)</span>
              <span className="text-slate-200">{result.moments_of_inertia_kg_m2.ixx} kg·m²</span>
            </div>
            <div>
              <span className="text-slate-500 block">Iyy (Pitch)</span>
              <span className="text-slate-200">{result.moments_of_inertia_kg_m2.iyy} kg·m²</span>
            </div>
            <div>
              <span className="text-slate-500 block">Izz (Yaw)</span>
              <span className="text-slate-200">{result.moments_of_inertia_kg_m2.izz} kg·m²</span>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6 aero-panel rounded-lg p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-100">Engineering Assumptions &amp; Model Limitations</h2>
          <div className="space-y-2">
            <p className="text-xs font-medium text-cyan-300">Analytical Modeling Assumptions</p>
            <ul className="space-y-1.5 text-xs text-slate-300 list-disc pl-4">
              {result.assumptions.map((a, i) => (
                <li key={i}>{a}</li>
              ))}
            </ul>
          </div>
          <div className="space-y-2 pt-3 border-t border-[#17243B]">
            <p className="text-xs font-medium text-amber-400">Validation Limits (Not Guaranteed Flight Time)</p>
            <ul className="space-y-1.5 text-xs text-slate-400 list-disc pl-4">
              {result.limitations.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
