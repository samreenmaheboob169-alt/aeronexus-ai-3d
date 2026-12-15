"""AeroNexus AI — Python PID Controller with Derivative Filtering, Anti-Windup & Auto-Tuning.

Implements:
    u(t) = Kp * e(t) + Ki * integral(e(t) dt) + Kd * d_filtered(e(t)) / dt
"""
from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Dict, Literal
from .flight_dynamics import RigidBodyParams


@dataclass
class PIDGains:
    kp: float
    ki: float
    kd: float


@dataclass
class FullPIDGains:
    roll: PIDGains
    pitch: PIDGains
    yaw: PIDGains
    altitude: PIDGains
    position: PIDGains
    vertical_velocity: PIDGains
    angular_rate: PIDGains
    derivative_filter_alpha: float = 0.72


def default_pid_gains() -> FullPIDGains:
    return FullPIDGains(
        roll=PIDGains(5.2, 0.45, 1.55),
        pitch=PIDGains(5.2, 0.45, 1.55),
        yaw=PIDGains(3.4, 0.25, 0.85),
        altitude=PIDGains(4.8, 1.1, 2.9),
        position=PIDGains(1.25, 0.08, 1.15),
        vertical_velocity=PIDGains(2.2, 0.35, 0.18),
        angular_rate=PIDGains(1.35, 0.08, 0.04),
        derivative_filter_alpha=0.72,
    )


def auto_tune_pid_gains(
    params: RigidBodyParams,
    profile: Literal["conservative", "nominal", "aggressive"] = "nominal",
) -> FullPIDGains:
    """Physics-based PID auto-tuner scaled to rigid-body mass and principal moments of inertia."""
    mass_scale = math.sqrt(max(0.4, params.mass_kg / 1.85))
    inertia_scale = math.sqrt(max(0.4, params.ixx / 0.0195))
    yaw_scale = math.sqrt(max(0.4, params.izz / 0.0365))

    if profile == "aggressive":
        mkp, mki, mkd, alpha = 1.48, 1.55, 0.82, 0.80
    elif profile == "conservative":
        mkp, mki, mkd, alpha = 0.68, 0.55, 1.32, 0.60
    else:
        mkp, mki, mkd, alpha = 1.0, 1.0, 1.0, 0.72

    def r(v: float) -> float:
        return round(max(0.01, v), 2)

    return FullPIDGains(
        roll=PIDGains(r(5.2 * inertia_scale * mkp), r(0.45 * inertia_scale * mki), r(1.55 * inertia_scale * mkd)),
        pitch=PIDGains(r(5.2 * inertia_scale * mkp), r(0.45 * inertia_scale * mki), r(1.55 * inertia_scale * mkd)),
        yaw=PIDGains(r(3.4 * yaw_scale * mkp), r(0.25 * yaw_scale * mki), r(0.85 * yaw_scale * mkd)),
        altitude=PIDGains(r(4.8 * mass_scale * mkp), r(1.1 * mass_scale * mki), r(2.9 * mass_scale * mkd)),
        position=PIDGains(r(1.25 * mkp), r(0.08 * mki), r(1.15 * mkd)),
        vertical_velocity=PIDGains(r(2.2 * mass_scale * mkp), r(0.35 * mass_scale * mki), r(0.18 * mkd)),
        angular_rate=PIDGains(r(1.35 * inertia_scale * mkp), r(0.08 * mki), r(0.04 * mkd)),
        derivative_filter_alpha=alpha,
    )


class ScalarPID:
    """Scalar PID with low-pass derivative filter and conditional-integration anti-windup."""

    def __init__(self, integral_limit: float = 10.0, output_limit: float = 50.0):
        self.integral = 0.0
        self.prev_error = 0.0
        self.filtered_derivative = 0.0
        self.initialized = False
        self.saturated = False
        self.integral_limit = integral_limit
        self.output_limit = output_limit

    def reset(self) -> None:
        self.integral = 0.0
        self.prev_error = 0.0
        self.filtered_derivative = 0.0
        self.initialized = False
        self.saturated = False

    def step(
        self,
        error: float,
        gains: PIDGains,
        dt: float,
        measured_rate: float | None = None,
        d_filter_alpha: float = 0.72,
    ) -> float:
        safe_dt = max(dt, 1e-4)
        alpha = max(0.05, min(0.98, d_filter_alpha))

        if measured_rate is not None:
            raw_d = -measured_rate
        elif not self.initialized:
            raw_d = 0.0
            self.initialized = True
        else:
            raw_d = (error - self.prev_error) / safe_dt

        self.filtered_derivative = alpha * raw_d + (1.0 - alpha) * self.filtered_derivative
        self.prev_error = error

        candidate_i = max(-self.integral_limit, min(self.integral_limit, self.integral + error * safe_dt))
        unsat = gains.kp * error + gains.ki * candidate_i + gains.kd * self.filtered_derivative

        # Conditional integration anti-windup
        if abs(unsat) <= self.output_limit or (unsat * error < 0.0):
            self.integral = candidate_i
            self.saturated = False
        else:
            self.saturated = True

        out = gains.kp * error + gains.ki * self.integral + gains.kd * self.filtered_derivative
        return max(-self.output_limit, min(self.output_limit, out))

    def diagnostics(self) -> Dict[str, object]:
        return {
            "integral": round(self.integral, 4),
            "filtered_derivative": round(self.filtered_derivative, 4),
            "saturated": self.saturated,
        }
