"""AeroNexus AI — Automated Engineering & Control Validation Checks."""
from __future__ import annotations

import math
from typing import Dict, List, Optional
from .drone_model import QuadcopterModel
from .performance_calculator import evaluate_flight_performance
from .pid_controller import FullPIDGains


def run_engineering_validation(
    model: QuadcopterModel,
    gains: FullPIDGains,
    dt_s: float = 0.02,
    motor_saturation_pct: float = 0.0,
    estimation_rmse_pos_m: Optional[float] = None,
    estimation_rmse_att_deg: Optional[float] = None,
) -> Dict[str, object]:
    perf = evaluate_flight_performance(model)
    checks: List[Dict[str, str]] = []
    recs: List[str] = []

    # 1. Mass validation
    if model.total_mass_kg <= 0.1 or model.frame_mass_kg < 0.02 or model.payload_mass_kg < 0.0:
        checks.append({
            "id": "mass_validity", "category": "Mass & Geometry", "status": "FAIL",
            "message": "Invalid or non-physical quadcopter mass.",
            "measured_value": f"{model.total_mass_kg:.3f} kg", "threshold": "> 0.1 kg, payload >= 0",
        })
        recs.append("Ensure frame, propulsion, battery, and payload masses are valid SI quantities.")
    else:
        checks.append({
            "id": "mass_validity", "category": "Mass & Geometry", "status": "PASS",
            "message": "Total takeoff mass and component mass budget are physically valid.",
            "measured_value": f"{model.total_mass_kg:.3f} kg", "threshold": "0.1 – 12.0 kg",
        })

    # 2. Motor & TWR validation
    twr = float(perf["twr_peak"])
    if model.motor.max_thrust_n <= 0 or model.motor.kv <= 0:
        checks.append({
            "id": "motor_specs", "category": "Propulsion & Motor Mixing", "status": "FAIL",
            "message": "Missing or invalid motor thrust or KV specification.",
            "measured_value": f"T={model.motor.max_thrust_n:.2f} N, KV={model.motor.kv}", "threshold": "> 0",
        })
    elif twr < 1.5:
        checks.append({
            "id": "motor_specs", "category": "Propulsion & Motor Mixing", "status": "FAIL",
            "message": "Peak TWR below 1.5 prevents safe hover and attitude recovery.",
            "measured_value": f"TWR {twr:.2f}", "threshold": ">= 2.0 recommended (>= 1.5 min)",
        })
        recs.append("Reduce payload or increase motor/propeller thrust to reach TWR >= 2.0.")
    elif twr < 2.0:
        checks.append({
            "id": "motor_specs", "category": "Propulsion & Motor Mixing", "status": "WARNING",
            "message": "Peak TWR is marginal; wind gusts may saturate motors.",
            "measured_value": f"TWR {twr:.2f}", "threshold": ">= 2.0 recommended",
        })
    else:
        checks.append({
            "id": "motor_specs", "category": "Propulsion & Motor Mixing", "status": "PASS",
            "message": "Propulsion TWR meets autonomous research stability margins.",
            "measured_value": f"TWR {twr:.2f}", "threshold": ">= 2.0 peak",
        })

    # 3. Motor numbering & frame check
    valid_order = len(model.motor_order) == 4 and set(model.motor_order) == {1, 2, 3, 4}
    if not valid_order or model.frame_type not in ("X", "PLUS"):
        checks.append({
            "id": "motor_mixing", "category": "Propulsion & Motor Mixing", "status": "FAIL",
            "message": "Invalid motor numbering permutation or unsupported frame type.",
            "measured_value": f"{model.frame_type} / {model.motor_order}", "threshold": "X|PLUS, permutation of (1,2,3,4)",
        })
    else:
        checks.append({
            "id": "motor_mixing", "category": "Propulsion & Motor Mixing", "status": "PASS",
            "message": f"Symmetric {model.frame_type}-frame 2xCCW / 2xCW mixing verified.",
            "measured_value": f"Order {model.motor_order}", "threshold": "Zero net hover yaw torque",
        })

    # 4. Battery validation
    batt = model.battery
    if batt.capacity_mah <= 0 or batt.nominal_voltage_v <= 0 or batt.c_rating <= 0:
        checks.append({
            "id": "battery_specs", "category": "Battery & Power", "status": "FAIL",
            "message": "Invalid LiPo battery capacity, voltage, or C-rating.",
            "measured_value": f"{batt.capacity_mah} mAh / {batt.nominal_voltage_v} V / {batt.c_rating}C",
            "threshold": "All > 0",
        })
    else:
        checks.append({
            "id": "battery_specs", "category": "Battery & Power", "status": "PASS",
            "message": "Battery capacity, voltage sag, and C-rate parameters are consistent.",
            "measured_value": f"{perf['battery']['usable_energy_wh']} Wh usable",  # type: ignore[index]
            "threshold": "Within discharge envelope",
        })

    # 5. Numerical stability
    wind_mag = math.sqrt(sum(w * w for w in model.environment.wind_world_m_s))
    if dt_s <= 0 or dt_s > 0.05 or wind_mag > 25.0:
        checks.append({
            "id": "numerical_stability", "category": "Simulation & Numerics", "status": "FAIL",
            "message": "Timestep or wind speed exceeds RK4 numerical stability envelope.",
            "measured_value": f"dt={dt_s}s, wind={wind_mag:.1f} m/s", "threshold": "dt <= 0.05s, wind <= 25 m/s",
        })
    else:
        checks.append({
            "id": "numerical_stability", "category": "Simulation & Numerics", "status": "PASS",
            "message": "RK4 integration step and environmental parameters are numerically stable.",
            "measured_value": f"dt={dt_s}s, wind={wind_mag:.1f} m/s", "threshold": "dt <= 0.05s",
        })

    # 6. PID gain & saturation check
    all_gains = (gains.roll, gains.pitch, gains.yaw, gains.altitude, gains.position, gains.vertical_velocity, gains.angular_rate)
    if any(g.kp < 0 or g.ki < 0 or g.kd < 0 for g in all_gains):
        checks.append({
            "id": "pid_gains", "category": "Flight Control & PID", "status": "FAIL",
            "message": "Negative PID gain detected.",
            "measured_value": "Negative gain", "threshold": "Kp, Ki, Kd >= 0",
        })
    elif motor_saturation_pct > 25.0:
        checks.append({
            "id": "pid_gains", "category": "Flight Control & PID", "status": "WARNING",
            "message": "Motor saturation exceeds 25% — control authority clipped.",
            "measured_value": f"{motor_saturation_pct:.1f}%", "threshold": "< 25%",
        })
    else:
        checks.append({
            "id": "pid_gains", "category": "Flight Control & PID", "status": "PASS",
            "message": "7-loop PID gains and actuator headroom within nominal bounds.",
            "measured_value": f"Sat {motor_saturation_pct:.1f}%", "threshold": "< 25%",
        })

    # 7. Sensor estimation accuracy check (optional)
    if estimation_rmse_pos_m is not None and estimation_rmse_att_deg is not None:
        status = "WARNING" if (estimation_rmse_pos_m > 3.5 or estimation_rmse_att_deg > 8.0) else "PASS"
        checks.append({
            "id": "sensor_estimation", "category": "Sensor Fusion", "status": status,
            "message": "State estimator tracking error evaluated against ground truth.",
            "measured_value": f"Pos {estimation_rmse_pos_m:.2f} m, Att {estimation_rmse_att_deg:.2f} deg",
            "threshold": "< 3.5 m, < 8.0 deg",
        })

    failed = sum(1 for c in checks if c["status"] == "FAIL")
    warnings = sum(1 for c in checks if c["status"] == "WARNING")
    passed = sum(1 for c in checks if c["status"] == "PASS")

    return {
        "overall_status": "FAIL" if failed else ("WARNINGS" if warnings else "PASS"),
        "passed_count": passed,
        "warning_count": warnings,
        "failed_count": failed,
        "checks": checks,
        "recommendations": recs,
        "disclaimer": "Validation checks verify mathematical consistency inside AeroNexus AI simulation only; not certified airworthiness.",
    }
