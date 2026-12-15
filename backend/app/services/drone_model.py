"""AeroNexus AI — Parametric Quadcopter Engineering Model (SI Units).

Models a complete four-motor autonomous quadcopter:
- 4 brushless DC motors (M1..M4)
- 4 propellers with thrust/torque coefficients
- 4 ESCs
- LiPo battery pack
- Flight controller, IMU (gyro + accel), GPS, barometer, magnetometer
- Optional camera and payload
- Configurable X-frame and Plus-frame geometry + environmental conditions
"""
from __future__ import annotations

from dataclasses import dataclass, field
import math
from typing import Literal, Tuple

GRAVITY_M_S2 = 9.80665
STANDARD_AIR_DENSITY_KG_M3 = 1.225

FrameType = Literal["X", "PLUS"]


@dataclass
class MotorSpec:
    kv: float = 900.0
    max_thrust_n: float = 16.18
    continuous_thrust_n: float = 11.58
    max_current_a: float = 32.0
    continuous_current_a: float = 22.0
    mass_kg: float = 0.108
    efficiency_g_per_w: float = 8.6
    max_rpm: float = 11200.0


@dataclass
class PropellerSpec:
    diameter_m: float = 0.254  # 10 inch
    pitch_m: float = 0.1143  # 4.5 inch
    mass_kg: float = 0.014
    thrust_coeff_n_s2: float = 1.18e-5
    torque_to_thrust_ratio_m: float = 0.018


@dataclass
class BatterySpec:
    cells: int = 4
    nominal_voltage_v: float = 14.8
    full_voltage_v: float = 16.8
    cutoff_voltage_v: float = 13.2
    capacity_mah: float = 5200.0
    c_rating: float = 30.0
    internal_resistance_ohm: float = 0.018
    usable_soc_fraction: float = 0.80
    mass_kg: float = 0.485


@dataclass
class EnvironmentConditions:
    gravity_m_s2: float = GRAVITY_M_S2
    air_density_kg_m3: float = STANDARD_AIR_DENSITY_KG_M3
    wind_world_m_s: Tuple[float, float, float] = (0.6, 0.0, -0.3)
    ambient_temp_c: float = 22.0


@dataclass
class QuadcopterModel:
    name: str = "AeroNexus X450 Research Quad"
    frame_type: FrameType = "X"
    wheelbase_m: float = 0.45
    frame_mass_kg: float = 0.36
    avionics_mass_kg: float = 0.092
    esc_mass_each_kg: float = 0.028
    sensors_mass_kg: float = 0.068
    camera_mass_kg: float = 0.045
    payload_mass_kg: float = 0.25
    motor_order: Tuple[int, int, int, int] = (1, 2, 3, 4)
    motor: MotorSpec = field(default_factory=MotorSpec)
    propeller: PropellerSpec = field(default_factory=PropellerSpec)
    battery: BatterySpec = field(default_factory=BatterySpec)
    environment: EnvironmentConditions = field(default_factory=EnvironmentConditions)
    drag_linear_n_s_m: float = 0.28
    drag_quad_n_s2_m2: float = 0.14
    angular_damping_n_m_s: float = 0.02

    @property
    def arm_length_m(self) -> float:
        return max(0.08, self.wheelbase_m * 0.5)

    @property
    def total_mass_kg(self) -> float:
        propulsion_mass = 4.0 * (self.motor.mass_kg + self.propeller.mass_kg + self.esc_mass_each_kg)
        return (
            self.frame_mass_kg
            + self.avionics_mass_kg
            + self.sensors_mass_kg
            + self.camera_mass_kg
            + self.payload_mass_kg
            + self.battery.mass_kg
            + propulsion_mass
        )

    @property
    def weight_n(self) -> float:
        return self.total_mass_kg * self.environment.gravity_m_s2

    def moments_of_inertia(self) -> Tuple[float, float, float]:
        """Analytical rigid-body diagonal inertia tensor [Ixx, Iyy, Izz] in kg*m^2."""
        L = self.arm_length_m
        central_mass = (
            self.frame_mass_kg * 0.6
            + self.avionics_mass_kg
            + self.sensors_mass_kg
            + self.camera_mass_kg
            + self.battery.mass_kg
            + self.payload_mass_kg
        )
        arm_tip_mass = self.motor.mass_kg + self.propeller.mass_kg + self.esc_mass_each_kg * 0.5 + self.frame_mass_kg * 0.1
        r_central = max(0.04, L * 0.28)
        ixx_central = 0.4 * central_mass * r_central * r_central

        if self.frame_type == "X":
            l_eff = L / math.sqrt(2.0)
            ixx = ixx_central + 4.0 * arm_tip_mass * (l_eff * l_eff)
            iyy = ixx
        else:
            ixx = ixx_central + 2.0 * arm_tip_mass * (L * L)
            iyy = ixx

        izz = 0.5 * central_mass * r_central * r_central + 4.0 * arm_tip_mass * (L * L)
        return (max(0.004, ixx), max(0.004, iyy), max(0.008, izz))

    def motor_positions_body_m(self) -> Tuple[Tuple[float, float], ...]:
        """Motor (x_b right, z_b forward) positions in body frame (meters)."""
        L = self.arm_length_m
        if self.frame_type == "X":
            le = L / math.sqrt(2.0)
            return ((le, le), (-le, -le), (-le, le), (le, -le))
        return ((0.0, L), (0.0, -L), (-L, 0.0), (L, 0.0))
