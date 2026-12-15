"""AeroNexus AI — Quadcopter Flight Performance Calculator.

Computes TWR, hover thrust, motor & propeller disk loading, usable payload capacity,
endurance estimates, and explicit engineering interpretations with non-certification notice.
"""
from __future__ import annotations

import math
from typing import Dict
from .battery_model import compute_battery_engineering
from .drone_model import QuadcopterModel


def evaluate_flight_performance(model: QuadcopterModel) -> Dict[str, object]:
    mass_kg = model.total_mass_kg
    weight_n = model.weight_n
    max_thrust_total_n = 4.0 * model.motor.max_thrust_n
    cont_thrust_total_n = 4.0 * model.motor.continuous_thrust_n

    twr_peak = max_thrust_total_n / max(0.01, weight_n)
    twr_continuous = cont_thrust_total_n / max(0.01, weight_n)
    hover_throttle_pct = (weight_n / max(0.01, max_thrust_total_n)) * 100.0

    # Max additional payload keeping peak TWR >= 2.0
    max_safe_mass_kg = (max_thrust_total_n / 2.0) / model.environment.gravity_m_s2
    dry_mass_without_payload_kg = mass_kg - model.payload_mass_kg
    max_recommended_payload_kg = max(0.0, max_safe_mass_kg - dry_mass_without_payload_kg)

    # Disk loading across 4 propeller disks
    single_disk_area_m2 = math.pi * ((model.propeller.diameter_m * 0.5) ** 2)
    total_disk_area_m2 = 4.0 * single_disk_area_m2
    disk_loading_n_m2 = weight_n / max(1e-4, total_disk_area_m2)
    motor_loading_pct = (weight_n / 4.0) / max(0.01, model.motor.continuous_thrust_n) * 100.0

    battery = compute_battery_engineering(model)
    ixx, iyy, izz = model.moments_of_inertia()

    if twr_peak < 1.5:
        interpretation = "FAIL: Peak TWR < 1.5 — insufficient vertical control authority for safe hover."
    elif twr_peak < 2.0:
        interpretation = "MARGINAL: Peak TWR between 1.5 and 2.0 — reduced wind-disturbance recovery headroom."
    elif twr_peak <= 3.5:
        interpretation = "NOMINAL: Peak TWR in research-grade 2.0–3.5 range with balanced hover efficiency and authority."
    else:
        interpretation = "HIGH-THRUST: Peak TWR > 3.5 — high agility; monitor PID gain sensitivity and battery C-rate."

    return {
        "total_mass_kg": round(mass_kg, 4),
        "weight_n": round(weight_n, 3),
        "max_available_thrust_n": round(max_thrust_total_n, 3),
        "continuous_available_thrust_n": round(cont_thrust_total_n, 3),
        "hover_thrust_required_n": round(weight_n, 3),
        "hover_throttle_pct": round(hover_throttle_pct, 1),
        "twr_peak": round(twr_peak, 3),
        "twr_continuous": round(twr_continuous, 3),
        "motor_loading_pct": round(motor_loading_pct, 1),
        "propeller_disk_loading_n_m2": round(disk_loading_n_m2, 2),
        "max_recommended_payload_kg": round(max_recommended_payload_kg, 3),
        "moments_of_inertia_kg_m2": {"ixx": round(ixx, 5), "iyy": round(iyy, 5), "izz": round(izz, 5)},
        "battery": battery,
        "interpretation": interpretation,
        "formulas": {
            "twr": "TWR = Total Available Thrust (4 * T_motor_max) / Total Weight (m * g)",
            "disk_loading": "DL = (m * g) / (4 * pi * (D/2)^2)",
            "hover_throttle": "Throttle_hover = (m * g) / (4 * T_motor_max) * 100%",
            "endurance": "t_flight = (E_usable_Wh / P_total_W) * 60 min",
        },
        "disclaimer": "Analytical simulation estimate only; not a certified aerospace flight-performance datasheet.",
    }
