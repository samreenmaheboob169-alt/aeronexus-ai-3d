"""AeroNexus AI — Quadcopter Motor Mixing & Control Allocation (X-frame & Plus-frame).

Converts desired collective thrust and body-frame roll/pitch/yaw torques
[T, tau_roll, tau_pitch, tau_yaw]^T into bounded individual motor thrust commands
[T1, T2, T3, T4] with attitude-preserving thrust desaturation and configurable motor numbering.
"""
from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Dict, List, Literal, Tuple

FrameType = Literal["X", "PLUS"]


@dataclass
class MotorMixAllocation:
    motor_thrusts_n: Tuple[float, float, float, float]
    motor_rpms: Tuple[float, float, float, float]
    motor_commands_norm: Tuple[float, float, float, float]
    actual_wrench: Tuple[float, float, float, float]
    saturated: bool
    saturation_pct: float
    motor_order: Tuple[int, int, int, int]


def get_motor_mixing_matrix(
    frame_type: FrameType,
    arm_length_m: float,
    torque_to_thrust_ratio_m: float = 0.018,
    motor_order: Tuple[int, int, int, int] = (1, 2, 3, 4),
) -> List[Dict[str, object]]:
    """Return explicit 4-motor allocation matrix rows matching frame geometry & spin directions."""
    L = max(0.08, arm_length_m)
    km = max(0.008, torque_to_thrust_ratio_m)

    if frame_type == "X":
        le = L / math.sqrt(2.0)
        base = [
            ((le, le), "CCW", 0.25, -1.0 / (4 * le), +1.0 / (4 * le), +1.0 / (4 * km)),
            ((-le, -le), "CCW", 0.25, +1.0 / (4 * le), -1.0 / (4 * le), +1.0 / (4 * km)),
            ((-le, le), "CW", 0.25, +1.0 / (4 * le), +1.0 / (4 * le), -1.0 / (4 * km)),
            ((le, -le), "CW", 0.25, -1.0 / (4 * le), -1.0 / (4 * le), -1.0 / (4 * km)),
        ]
    else:
        base = [
            ((0.0, L), "CCW", 0.25, 0.0, +1.0 / (2 * L), +1.0 / (4 * km)),
            ((0.0, -L), "CCW", 0.25, 0.0, -1.0 / (2 * L), +1.0 / (4 * km)),
            ((-L, 0.0), "CW", 0.25, +1.0 / (2 * L), 0.0, -1.0 / (4 * km)),
            ((L, 0.0), "CW", 0.25, -1.0 / (2 * L), 0.0, -1.0 / (4 * km)),
        ]

    rows: List[Dict[str, object]] = []
    for idx, (pos, spin, ct, cr, cp, cy) in enumerate(base):
        rows.append(
            {
                "motor_label": f"M{motor_order[idx]}",
                "physical_slot": idx + 1,
                "position_body_m": [round(pos[0], 4), round(pos[1], 4)],
                "spin_dir": spin,
                "thrust_coeff": round(ct, 4),
                "roll_coeff": round(cr, 4),
                "pitch_coeff": round(cp, 4),
                "yaw_coeff": round(cy, 4),
            }
        )
    return rows


def motors_to_wrench(
    thrusts: Tuple[float, float, float, float],
    frame_type: FrameType,
    arm_length_m: float,
    torque_to_thrust_ratio_m: float = 0.018,
) -> Tuple[float, float, float, float]:
    t1, t2, t3, t4 = thrusts
    L = max(0.08, arm_length_m)
    km = max(0.008, torque_to_thrust_ratio_m)
    total = t1 + t2 + t3 + t4
    if frame_type == "X":
        le = L / math.sqrt(2.0)
        return (
            total,
            le * (t2 + t3 - t1 - t4),
            le * (t1 + t3 - t2 - t4),
            km * (t1 + t2 - t3 - t4),
        )
    return (
        total,
        L * (t3 - t4),
        L * (t1 - t2),
        km * (t1 + t2 - t3 - t4),
    )


def allocate_motors(
    total_thrust_n: float,
    tau_roll_nm: float,
    tau_pitch_nm: float,
    tau_yaw_nm: float,
    frame_type: FrameType,
    arm_length_m: float,
    max_thrust_per_motor_n: float,
    torque_to_thrust_ratio_m: float = 0.018,
    max_rpm: float = 11200.0,
    motor_order: Tuple[int, int, int, int] = (1, 2, 3, 4),
) -> MotorMixAllocation:
    """Compute bounded motor thrusts using attitude-preserving thrust desaturation shift."""
    L = max(0.08, arm_length_m)
    km = max(0.008, torque_to_thrust_ratio_m)
    t_max = max(0.5, max_thrust_per_motor_n)

    if frame_type == "X":
        le = L / math.sqrt(2.0)
        raw = [
            0.25 * total_thrust_n - tau_roll_nm / (4 * le) + tau_pitch_nm / (4 * le) + tau_yaw_nm / (4 * km),
            0.25 * total_thrust_n + tau_roll_nm / (4 * le) - tau_pitch_nm / (4 * le) + tau_yaw_nm / (4 * km),
            0.25 * total_thrust_n + tau_roll_nm / (4 * le) + tau_pitch_nm / (4 * le) - tau_yaw_nm / (4 * km),
            0.25 * total_thrust_n - tau_roll_nm / (4 * le) - tau_pitch_nm / (4 * le) - tau_yaw_nm / (4 * km),
        ]
    else:
        raw = [
            0.25 * total_thrust_n + tau_pitch_nm / (2 * L) + tau_yaw_nm / (4 * km),
            0.25 * total_thrust_n - tau_pitch_nm / (2 * L) + tau_yaw_nm / (4 * km),
            0.25 * total_thrust_n + tau_roll_nm / (2 * L) - tau_yaw_nm / (4 * km),
            0.25 * total_thrust_n - tau_roll_nm / (2 * L) - tau_yaw_nm / (4 * km),
        ]

    # Desaturation shift: preserve differential roll/pitch authority first
    max_raw = max(raw)
    min_raw = min(raw)
    shifted = list(raw)
    if max_raw > t_max and min_raw >= 0.0:
        shift = min(max_raw - t_max, min_raw)
        shifted = [v - shift for v in raw]
    elif min_raw < 0.0 and max_raw <= t_max:
        shift = min(-min_raw, t_max - max_raw)
        shifted = [v + shift for v in raw]

    clamped = tuple(max(0.0, min(t_max, v)) for v in shifted)
    saturated = any(v < 0.0 or v > t_max for v in raw)
    max_excess = max(max(0.0, v - t_max, -v) for v in raw)
    sat_pct = round(min(100.0, (max_excess / t_max) * 100.0), 1)

    rpms = tuple(round(max_rpm * math.sqrt(t / t_max), 1) for t in clamped)
    norm = tuple(round(t / t_max, 4) for t in clamped)
    actual_wrench = motors_to_wrench(clamped, frame_type, L, km)  # type: ignore[arg-type]

    return MotorMixAllocation(
        motor_thrusts_n=clamped,  # type: ignore[arg-type]
        motor_rpms=rpms,  # type: ignore[arg-type]
        motor_commands_norm=norm,  # type: ignore[arg-type]
        actual_wrench=actual_wrench,
        saturated=saturated,
        saturation_pct=sat_pct,
        motor_order=motor_order,
    )
