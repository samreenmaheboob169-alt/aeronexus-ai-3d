"""AeroNexus AI — Battery & Electrical Power Engineering Model.

Calculates nominal/loaded pack voltage, voltage sag under load, current draw,
hover & cruise power, energy capacity (Wh), remaining capacity, and estimated flight time.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List
from .drone_model import BatterySpec, QuadcopterModel


@dataclass
class BatteryDynamicState:
    remaining_wh: float
    soc_pct: float
    open_circuit_v: float
    loaded_voltage_v: float
    voltage_sag_v: float
    current_a: float
    power_w: float


def compute_battery_engineering(model: QuadcopterModel, avionics_power_w: float = 8.5) -> Dict[str, object]:
    """Static battery sizing, hover/cruise power, voltage sag, and endurance estimation."""
    batt: BatterySpec = model.battery
    total_wh = (batt.nominal_voltage_v * batt.capacity_mah) / 1000.0
    usable_wh = total_wh * batt.usable_soc_fraction

    hover_thrust_n = model.weight_n
    hover_thrust_g = (hover_thrust_n / model.environment.gravity_m_s2) * 1000.0
    eff = max(2.5, model.motor.efficiency_g_per_w)
    motor_hover_power_w = hover_thrust_g / eff
    total_hover_power_w = motor_hover_power_w + avionics_power_w
    cruise_power_w = total_hover_power_w * 1.18

    hover_current_a = total_hover_power_w / max(6.0, batt.nominal_voltage_v)
    cruise_current_a = cruise_power_w / max(6.0, batt.nominal_voltage_v)
    peak_current_a = 4.0 * model.motor.max_current_a
    max_battery_current_a = (batt.capacity_mah / 1000.0) * batt.c_rating

    voltage_sag_hover_v = hover_current_a * batt.internal_resistance_ohm
    loaded_hover_v = max(batt.cutoff_voltage_v, batt.nominal_voltage_v - voltage_sag_hover_v)

    flight_time_hover_min = (usable_wh / max(1.0, total_hover_power_w)) * 60.0
    flight_time_cruise_min = (usable_wh / max(1.0, cruise_power_w)) * 60.0

    warnings: List[str] = []
    if peak_current_a > max_battery_current_a:
        warnings.append(
            f"Peak motor current ({peak_current_a:.1f} A) exceeds battery continuous C-rate ({max_battery_current_a:.1f} A)."
        )
    if voltage_sag_hover_v > 0.08 * batt.nominal_voltage_v:
        warnings.append(
            f"Hover voltage sag ({voltage_sag_hover_v:.2f} V) exceeds 8% of nominal pack voltage."
        )
    if flight_time_hover_min < 8.0:
        warnings.append("Estimated hover endurance is below 8 minutes; consider higher capacity or lower payload.")

    return {
        "nominal_voltage_v": round(batt.nominal_voltage_v, 2),
        "full_voltage_v": round(batt.full_voltage_v, 2),
        "cutoff_voltage_v": round(batt.cutoff_voltage_v, 2),
        "capacity_mah": round(batt.capacity_mah, 1),
        "total_energy_wh": round(total_wh, 2),
        "usable_energy_wh": round(usable_wh, 2),
        "motor_hover_power_w": round(motor_hover_power_w, 1),
        "total_hover_power_w": round(total_hover_power_w, 1),
        "cruise_power_w": round(cruise_power_w, 1),
        "hover_current_a": round(hover_current_a, 2),
        "cruise_current_a": round(cruise_current_a, 2),
        "voltage_sag_hover_v": round(voltage_sag_hover_v, 3),
        "loaded_hover_voltage_v": round(loaded_hover_v, 2),
        "max_battery_current_a": round(max_battery_current_a, 1),
        "estimated_flight_time_hover_min": round(flight_time_hover_min, 2),
        "estimated_flight_time_cruise_min": round(flight_time_cruise_min, 2),
        "warnings": warnings,
        "assumptions": [
            f"Usable LiPo discharge capped at {int(batt.usable_soc_fraction * 100)}% to preserve cell health.",
            f"Internal pack resistance modeled linearly at {batt.internal_resistance_ohm * 1000:.1f} mOhm.",
            f"Avionics & telemetry overhead fixed at {avionics_power_w:.1f} W.",
            "Analytical estimation only; not a substitute for physical flight-test endurance qualification.",
        ],
    }


def step_battery_discharge(
    remaining_wh: float,
    total_wh: float,
    power_w: float,
    batt: BatterySpec,
    dt_s: float,
) -> BatteryDynamicState:
    """Advance dynamic battery energy, SoC, and loaded terminal voltage by dt_s."""
    next_wh = max(0.0, remaining_wh - (max(0.0, power_w) * dt_s) / 3600.0)
    soc = max(0.0, min(1.0, next_wh / max(0.1, total_wh)))
    ocv = batt.cutoff_voltage_v + soc * (batt.full_voltage_v - batt.cutoff_voltage_v)
    current_a = max(0.0, power_w) / max(6.0, ocv)
    sag_v = current_a * batt.internal_resistance_ohm
    loaded_v = max(batt.cutoff_voltage_v * 0.9, ocv - sag_v)
    return BatteryDynamicState(
        remaining_wh=round(next_wh, 4),
        soc_pct=round(soc * 100.0, 2),
        open_circuit_v=round(ocv, 3),
        loaded_voltage_v=round(loaded_v, 3),
        voltage_sag_v=round(sag_v, 3),
        current_a=round(current_a, 2),
        power_w=round(power_w, 2),
    )
