"""AeroNexus AI — Python 6-DoF Quadcopter Flight Dynamics (Newton-Euler + Unit Quaternions + RK4).

Coordinate Conventions (SI Units):
- World Frame (ENU): +X East, +Y Up, +Z North. Gravity = [0, -g, 0]^T.
- Body Frame: +x_b Right, +y_b Up (collective thrust axis), +z_b Forward.
"""
from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Literal, Tuple
from .motor_mixer import allocate_motors, motors_to_wrench as _motors_to_wrench

GRAVITY_M_S2 = 9.80665
STANDARD_AIR_DENSITY_KG_M3 = 1.225


@dataclass
class RigidBodyParams:
    mass_kg: float = 1.85
    arm_length_m: float = 0.225
    frame_type: Literal["X", "PLUS"] = "X"
    ixx: float = 0.0195
    iyy: float = 0.0195
    izz: float = 0.0365
    max_thrust_per_motor_n: float = 16.18
    drag_linear_n_s_m: float = 0.28
    drag_quad_n_s2_m2: float = 0.14
    angular_damping_n_m_s: float = 0.02
    torque_to_thrust_ratio_m: float = 0.018
    max_rpm: float = 11200.0
    air_density_kg_m3: float = STANDARD_AIR_DENSITY_KG_M3
    gravity_m_s2: float = GRAVITY_M_S2
    motor_order: Tuple[int, int, int, int] = (1, 2, 3, 4)


@dataclass
class SixDofState:
    x: float = 0.0
    y: float = 0.0
    z: float = 0.0
    vx: float = 0.0
    vy: float = 0.0
    vz: float = 0.0
    roll: float = 0.0
    pitch: float = 0.0
    yaw: float = 0.0
    p: float = 0.0
    q: float = 0.0
    r: float = 0.0


@dataclass
class Quaternion:
    w: float = 1.0
    x: float = 0.0
    y: float = 0.0
    z: float = 0.0


def euler_to_quaternion(roll: float, pitch: float, yaw: float) -> Quaternion:
    """Intrinsic Y-X-Z Euler (yaw, pitch, roll) to unit quaternion [w, x, y, z]."""
    cy, sy = math.cos(yaw * 0.5), math.sin(yaw * 0.5)
    cp, sp = math.cos(pitch * 0.5), math.sin(pitch * 0.5)
    cr, sr = math.cos(roll * 0.5), math.sin(roll * 0.5)
    w = cy * cp * cr + sy * sp * sr
    x = cy * sp * cr + sy * cp * sr
    y = sy * cp * cr - cy * sp * sr
    z = cy * cp * sr - sy * sp * cr
    norm = math.sqrt(w * w + x * x + y * y + z * z) or 1.0
    return Quaternion(w / norm, x / norm, y / norm, z / norm)


def quaternion_to_euler(q: Quaternion) -> Tuple[float, float, float]:
    """Unit quaternion to intrinsic Y-X-Z Euler angles (roll, pitch, yaw) in rad."""
    norm = math.sqrt(q.w * q.w + q.x * q.x + q.y * q.y + q.z * q.z) or 1.0
    w, x, y, z = q.w / norm, q.x / norm, q.y / norm, q.z / norm
    sin_p = max(-1.0, min(1.0, 2.0 * (w * x - y * z)))
    pitch = math.asin(sin_p)
    roll = math.atan2(2.0 * (w * z + x * y), 1.0 - 2.0 * (x * x + z * z))
    yaw = math.atan2(2.0 * (w * y + x * z), 1.0 - 2.0 * (x * x + y * y))
    return (roll, pitch, yaw)


def body_up_from_quaternion(q: Quaternion) -> Tuple[float, float, float]:
    """Rotate body +y_b thrust vector into world ENU frame."""
    return (
        2.0 * (q.x * q.y - q.w * q.z),
        1.0 - 2.0 * (q.x * q.x + q.z * q.z),
        2.0 * (q.y * q.z + q.w * q.x),
    )


def mix_wrench_to_motors(
    total_thrust_n: float,
    tau_roll_nm: float,
    tau_pitch_nm: float,
    tau_yaw_nm: float,
    params: RigidBodyParams,
) -> Tuple[float, float, float, float]:
    alloc = allocate_motors(
        total_thrust_n=total_thrust_n,
        tau_roll_nm=tau_roll_nm,
        tau_pitch_nm=tau_pitch_nm,
        tau_yaw_nm=tau_yaw_nm,
        frame_type=params.frame_type,
        arm_length_m=params.arm_length_m,
        max_thrust_per_motor_n=params.max_thrust_per_motor_n,
        torque_to_thrust_ratio_m=params.torque_to_thrust_ratio_m,
        max_rpm=params.max_rpm,
        motor_order=params.motor_order,
    )
    return alloc.motor_thrusts_n


def motors_to_wrench(
    thrusts: Tuple[float, float, float, float], params: RigidBodyParams
) -> Tuple[float, float, float, float]:
    return _motors_to_wrench(
        thrusts=thrusts,
        frame_type=params.frame_type,
        arm_length_m=params.arm_length_m,
        torque_to_thrust_ratio_m=params.torque_to_thrust_ratio_m,
    )


def body_up_to_world(roll: float, pitch: float, yaw: float) -> Tuple[float, float, float]:
    return body_up_from_quaternion(euler_to_quaternion(roll, pitch, yaw))


def compute_derivative(
    s: SixDofState,
    wrench: Tuple[float, float, float, float],
    wind: Tuple[float, float, float],
    params: RigidBodyParams,
) -> SixDofState:
    T, tr, tp, ty = wrench
    tx, ty_dir, tz = body_up_to_world(s.roll, s.pitch, s.yaw)
    rho_scale = max(0.4, params.air_density_kg_m3 / STANDARD_AIR_DENSITY_KG_M3)
    g = params.gravity_m_s2

    vrx, vry, vrz = s.vx - wind[0], s.vy - wind[1], s.vz - wind[2]
    vmag = math.sqrt(vrx * vrx + vry * vry + vrz * vrz)
    drag_c = (params.drag_linear_n_s_m + params.drag_quad_n_s2_m2 * vmag) * rho_scale

    ax = (T * tx - drag_c * vrx) / params.mass_kg
    ay = (T * ty_dir - drag_c * vry) / params.mass_kg - g
    az = (T * tz - drag_c * vrz) / params.mass_kg

    dp = (tr - (params.izz - params.iyy) * s.q * s.r - params.angular_damping_n_m_s * s.p) / params.ixx
    dq = (tp - (params.ixx - params.izz) * s.p * s.r - params.angular_damping_n_m_s * s.q) / params.iyy
    dr = (ty - (params.iyy - params.ixx) * s.p * s.q - params.angular_damping_n_m_s * s.r) / params.izz

    d_roll = s.p + math.sin(s.roll) * math.tan(max(-1.1, min(1.1, s.pitch))) * s.q
    d_pitch = math.cos(s.roll) * s.q
    d_yaw = (math.cos(s.roll) / max(0.25, math.cos(s.pitch))) * s.r

    return SixDofState(s.vx, s.vy, s.vz, ax, ay, az, d_roll, d_pitch, d_yaw, dp, dq, dr)


def _add(a: SixDofState, b: SixDofState, scale: float) -> SixDofState:
    return SixDofState(
        a.x + b.x * scale, a.y + b.y * scale, a.z + b.z * scale,
        a.vx + b.vx * scale, a.vy + b.vy * scale, a.vz + b.vz * scale,
        a.roll + b.roll * scale, a.pitch + b.pitch * scale, a.yaw + b.yaw * scale,
        a.p + b.p * scale, a.q + b.q * scale, a.r + b.r * scale,
    )


def integrate_rk4(
    state: SixDofState,
    wrench: Tuple[float, float, float, float],
    wind: Tuple[float, float, float],
    params: RigidBodyParams,
    dt: float = 0.02,
) -> SixDofState:
    k1 = compute_derivative(state, wrench, wind, params)
    k2 = compute_derivative(_add(state, k1, dt * 0.5), wrench, wind, params)
    k3 = compute_derivative(_add(state, k2, dt * 0.5), wrench, wind, params)
    k4 = compute_derivative(_add(state, k3, dt), wrench, wind, params)

    def comb(attr: str) -> float:
        return getattr(state, attr) + (dt / 6.0) * (
            getattr(k1, attr) + 2.0 * getattr(k2, attr) + 2.0 * getattr(k3, attr) + getattr(k4, attr)
        )

    nxt = SixDofState(*(comb(f) for f in ("x", "y", "z", "vx", "vy", "vz", "roll", "pitch", "yaw", "p", "q", "r")))
    if nxt.y <= 0.0:
        nxt.y = 0.0
        nxt.vy = max(0.0, nxt.vy)
    return nxt
