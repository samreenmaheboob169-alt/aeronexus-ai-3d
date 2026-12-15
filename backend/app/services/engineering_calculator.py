"""AeroNexus AI — Python Engineering Calculation Engine (Pure Stdlib + Analytical Aerospace Equations)."""
from dataclasses import dataclass
import math
from typing import Dict, List, Tuple

GRAVITY_M_S2 = 9.80665


@dataclass
class PropulsionDesignInput:
    frame_type: str  # 'X' or 'PLUS'
    wheelbase_mm: float
    frame_mass_g: float
    avionics_mass_g: float
    payload_mass_g: float
    motor_mass_g: float
    motor_kv: float
    motor_max_current_a: float
    motor_cont_current_a: float
    motor_max_thrust_g: float
    motor_cont_thrust_g: float
    motor_efficiency_g_per_w: float
    motor_cells_min: int
    motor_cells_max: int
    prop_mass_g: float
    prop_diameter_in: float
    battery_mass_g: float
    battery_cells: int
    battery_nominal_v: float
    battery_capacity_mah: float
    battery_c_rating: float
    battery_usable_dod_pct: float = 80.0
    battery_ir_mohm: float = 18.0
    esc_mass_g: float = 18.0
    esc_cont_current_a: float = 40.0
    esc_cells_min: int = 3
    esc_cells_max: int = 6
    esc_efficiency_pct: float = 94.0
    sensors_mass_g: float = 157.0
    sensors_power_w: float = 4.36


def evaluate_quadcopter_engineering(inp: PropulsionDesignInput, gravity: float = GRAVITY_M_S2) -> Dict:
    total_mass_g = (
        inp.frame_mass_g
        + inp.motor_mass_g * 4
        + inp.prop_mass_g * 4
        + inp.esc_mass_g * 4
        + inp.battery_mass_g
        + inp.avionics_mass_g
        + inp.sensors_mass_g
        + inp.payload_mass_g
    )
    total_mass_kg = total_mass_g / 1000.0
    weight_n = total_mass_kg * gravity
    hover_thrust_per_motor_n = weight_n / 4.0

    prop_scale = min(1.25, max(0.75, (inp.prop_diameter_in / 10.0) ** 0.35))
    max_thrust_total_n = ((inp.motor_max_thrust_g * prop_scale * 4.0) / 1000.0) * gravity
    cont_thrust_total_n = ((inp.motor_cont_thrust_g * prop_scale * 4.0) / 1000.0) * gravity

    twr_peak = max_thrust_total_n / max(weight_n, 1e-6)
    twr_cont = cont_thrust_total_n / max(weight_n, 1e-6)
    hover_throttle_pct = min(100.0, (weight_n / max(max_thrust_total_n, 1e-6)) * 100.0)
    motor_loading_pct = min(150.0, (weight_n / max(cont_thrust_total_n, 1e-6)) * 100.0)

    cap_ah = inp.battery_capacity_mah / 1000.0
    total_wh = inp.battery_nominal_v * cap_ah
    usable_wh = total_wh * (inp.battery_usable_dod_pct / 100.0)
    ir_ohm = inp.battery_ir_mohm / 1000.0

    eff_g_w = inp.motor_efficiency_g_per_w * ((inp.prop_diameter_in / 10.0) ** 0.2)
    loading_penalty = 1.0 + 0.28 * (max(0.0, hover_throttle_pct / 100.0 - 0.35) ** 1.4)
    prop_power_w = (total_mass_g / max(eff_g_w, 1.0)) * loading_penalty / max(inp.esc_efficiency_pct / 100.0, 0.7)
    avionics_w = 5.5 + inp.sensors_power_w

    est_current_a = (prop_power_w + avionics_w) / inp.battery_nominal_v
    loaded_v = max(inp.battery_nominal_v * 0.85, inp.battery_nominal_v - est_current_a * ir_ohm)
    batt_loss_w = (est_current_a ** 2) * ir_ohm
    hover_power_w = prop_power_w + avionics_w + batt_loss_w
    est_current_a = hover_power_w / loaded_v
    loaded_v = max(inp.battery_nominal_v * 0.84, inp.battery_nominal_v - est_current_a * ir_ohm)

    effective_usable_wh = usable_wh * (loaded_v / inp.battery_nominal_v)
    hover_endurance_min = (60.0 * effective_usable_wh) / max(hover_power_w, 1.0)
    cruise_endurance_min = (60.0 * effective_usable_wh) / max(hover_power_w * 1.12, 1.0)

    max_safe_mass_g = min((max_thrust_total_n / 2.0) / gravity * 1000.0, (cont_thrust_total_n / 1.5) / gravity * 1000.0)
    payload_capacity_g = max(0.0, max_safe_mass_g - (total_mass_g - inp.payload_mass_g))

    # Compatibility checks
    issues: List[Tuple[str, str]] = []
    if not (inp.motor_cells_min <= inp.battery_cells <= inp.motor_cells_max):
        issues.append(("error", "Battery cell count outside motor voltage range."))
    if not (inp.esc_cells_min <= inp.battery_cells <= inp.esc_cells_max):
        issues.append(("error", "Battery cell count outside ESC voltage range."))
    if inp.esc_cont_current_a < inp.motor_cont_current_a:
        issues.append(("error", "ESC continuous current below motor continuous rating."))
    if cap_ah * inp.battery_c_rating < inp.motor_max_current_a * 4.0:
        issues.append(("error", "Battery discharge C-rating insufficient for 4x peak motor current."))
    adj_dist_mm = inp.wheelbase_mm / math.sqrt(2.0)
    if adj_dist_mm - inp.prop_diameter_in * 25.4 <= 5.0:
        issues.append(("error", "Propeller diameter collides with adjacent rotor disk on frame wheelbase."))

    return {
        "total_takeoff_mass_g": round(total_mass_g, 1),
        "total_takeoff_mass_kg": round(total_mass_kg, 4),
        "weight_n": round(weight_n, 3),
        "hover_thrust_per_motor_n": round(hover_thrust_per_motor_n, 3),
        "max_thrust_total_n": round(max_thrust_total_n, 3),
        "continuous_thrust_total_n": round(cont_thrust_total_n, 3),
        "twr_peak": round(twr_peak, 2),
        "twr_continuous": round(twr_cont, 2),
        "hover_throttle_pct": round(hover_throttle_pct, 1),
        "motor_loading_hover_pct": round(motor_loading_pct, 1),
        "battery_energy_total_wh": round(total_wh, 2),
        "battery_energy_usable_wh": round(usable_wh, 2),
        "loaded_voltage_under_sag_v": round(loaded_v, 2),
        "estimated_hover_power_w": round(hover_power_w, 1),
        "estimated_hover_current_a": round(est_current_a, 2),
        "estimated_flight_time_hover_min": round(hover_endurance_min, 1),
        "estimated_flight_time_cruise_min": round(cruise_endurance_min, 1),
        "payload_capacity_estimate_g": round(payload_capacity_g, 0),
        "compatibility_issues": issues,
    }
