"""AeroNexus AI — 7-Loop Cascaded Flight Controller & 7 Simulated Flight Control Modes.

Supported Modes (Simulation Only — Not Certified Hardware Firmware):
- MANUAL
- STABILIZE
- ALTITUDE_HOLD
- POSITION_HOLD
- WAYPOINT_NAV
- MISSION_AUTO
- EMERGENCY_STOP
"""
from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Dict, Literal, Optional, Tuple
from .flight_dynamics import GRAVITY_M_S2, RigidBodyParams, SixDofState
from .pid_controller import FullPIDGains, ScalarPID, default_pid_gains

FlightMode = Literal[
    "MANUAL",
    "STABILIZE",
    "ALTITUDE_HOLD",
    "POSITION_HOLD",
    "WAYPOINT_NAV",
    "MISSION_AUTO",
    "EMERGENCY_STOP",
]


@dataclass
class Setpoint:
    x: float = 0.0
    y: float = 5.0
    z: float = 0.0
    yaw_rad: float = 0.0


@dataclass
class PilotInput:
    throttle_norm: float = 0.45
    roll_cmd_rad: float = 0.0
    pitch_cmd_rad: float = 0.0
    yaw_rate_rad_s: float = 0.0


def wrap_angle_rad(angle: float) -> float:
    return (angle + math.pi) % (2.0 * math.pi) - math.pi


class QuadcopterFlightController:
    """7-loop cascaded PID controller supporting all 7 simulated flight modes."""

    def __init__(self, gains: Optional[FullPIDGains] = None):
        self.gains = gains or default_pid_gains()
        self.roll_pid = ScalarPID(0.45, 2.5)
        self.pitch_pid = ScalarPID(0.45, 2.5)
        self.yaw_pid = ScalarPID(0.45, 1.8)
        self.alt_pid = ScalarPID(3.5, 16.0)
        self.vz_pid = ScalarPID(2.5, 12.0)
        self.pos_x_pid = ScalarPID(1.5, 0.45)
        self.pos_z_pid = ScalarPID(1.5, 0.45)
        self.rate_p_pid = ScalarPID(0.3, 2.0)
        self.rate_q_pid = ScalarPID(0.3, 2.0)
        self.rate_r_pid = ScalarPID(0.3, 1.5)
        self.last_diagnostics: Dict[str, object] = {}

    def reset(self) -> None:
        for pid in (
            self.roll_pid, self.pitch_pid, self.yaw_pid, self.alt_pid,
            self.vz_pid, self.pos_x_pid, self.pos_z_pid,
            self.rate_p_pid, self.rate_q_pid, self.rate_r_pid,
        ):
            pid.reset()

    def compute_wrench(
        self,
        state: SixDofState,
        mode: FlightMode,
        setpoint: Setpoint,
        pilot: PilotInput,
        params: RigidBodyParams,
        dt: float,
    ) -> Tuple[float, float, float, float]:
        if mode == "EMERGENCY_STOP":
            self.last_diagnostics = {"mode": mode, "anti_windup_active": False, "saturated_axes": []}
            return (0.0, 0.0, 0.0, 0.0)

        g = params.gravity_m_s2 or GRAVITY_M_S2
        hover_thrust = params.mass_kg * g
        max_thrust = params.max_thrust_per_motor_n * 4.0
        alpha = self.gains.derivative_filter_alpha

        if mode == "MANUAL":
            thrust = max(0.0, min(max_thrust, pilot.throttle_norm * max_thrust))
            tr = self.rate_p_pid.step(pilot.roll_cmd_rad * 2.0 - state.p, self.gains.angular_rate, dt, None, alpha) * params.ixx * 16.0
            tp = self.rate_q_pid.step(pilot.pitch_cmd_rad * 2.0 - state.q, self.gains.angular_rate, dt, None, alpha) * params.iyy * 16.0
            ty = self.rate_r_pid.step(pilot.yaw_rate_rad_s - state.r, self.gains.angular_rate, dt, None, alpha) * params.izz * 10.0
            self._record_diag(mode, 0.0, state.roll, state.pitch, state.yaw)
            return (thrust, tr, tp, ty)

        max_tilt = 0.42
        if mode in ("STABILIZE", "ALTITUDE_HOLD"):
            des_roll = max(-max_tilt, min(max_tilt, pilot.roll_cmd_rad))
            des_pitch = max(-max_tilt, min(max_tilt, pilot.pitch_cmd_rad))
        else:
            acc_x = self.pos_x_pid.step(setpoint.x - state.x, self.gains.position, dt, state.vx, alpha)
            acc_z = self.pos_z_pid.step(setpoint.z - state.z, self.gains.position, dt, state.vz, alpha)
            cy, sy = math.cos(state.yaw), math.sin(state.yaw)
            body_right = cy * acc_x - sy * acc_z
            body_fwd = sy * acc_x + cy * acc_z
            des_roll = max(-max_tilt, min(max_tilt, -body_right))
            des_pitch = max(-max_tilt, min(max_tilt, body_fwd))

        tilt_cos = max(0.6, math.cos(state.roll) * math.cos(state.pitch))
        vz_sp = 0.0
        if mode == "STABILIZE":
            thrust = max(0.0, min(max_thrust, pilot.throttle_norm * max_thrust))
        else:
            alt_err = setpoint.y - state.y
            alt_acc = self.alt_pid.step(alt_err, self.gains.altitude, dt, state.vy, alpha)
            vz_sp = max(-4.5, min(4.5, alt_err * 1.15))
            vz_trim = self.vz_pid.step(vz_sp - state.vy, self.gains.vertical_velocity, dt, None, alpha) * 0.22
            thrust = max(0.0, min(max_thrust, (hover_thrust + (alt_acc + vz_trim) * params.mass_kg) / tilt_cos))

        tr = self.roll_pid.step(des_roll - state.roll, self.gains.roll, dt, state.p, alpha) * params.ixx * 16.0
        tp = self.pitch_pid.step(des_pitch - state.pitch, self.gains.pitch, dt, state.q, alpha) * params.iyy * 16.0
        if mode in ("STABILIZE", "ALTITUDE_HOLD"):
            ty = self.rate_r_pid.step(pilot.yaw_rate_rad_s - state.r, self.gains.angular_rate, dt, None, alpha) * params.izz * 10.0
        else:
            ty = self.yaw_pid.step(wrap_angle_rad(setpoint.yaw_rad - state.yaw), self.gains.yaw, dt, state.r, alpha) * params.izz * 10.0

        self._record_diag(mode, vz_sp, des_roll, des_pitch, setpoint.yaw_rad)
        return (thrust, tr, tp, ty)

    def _record_diag(self, mode: FlightMode, vz_sp: float, r: float, p: float, y: float) -> None:
        sat_axes = [
            name
            for name, pid in (
                ("Roll", self.roll_pid),
                ("Pitch", self.pitch_pid),
                ("Yaw", self.yaw_pid),
                ("Altitude", self.alt_pid),
                ("VertVel", self.vz_pid),
                ("Position", self.pos_x_pid),
            )
            if pid.saturated
        ]
        self.last_diagnostics = {
            "mode": mode,
            "anti_windup_active": len(sat_axes) > 0,
            "saturated_axes": sat_axes,
            "vertical_vel_sp_m_s": round(vz_sp, 2),
            "desired_attitude_deg": {
                "roll": round(math.degrees(r), 1),
                "pitch": round(math.degrees(p), 1),
                "yaw": round(math.degrees(y), 1),
            },
        }
