"""AeroNexus AI — Integrated Python Digital Twin Simulation Engine.

Unites QuadcopterModel, 6-DoF quaternion RK4 flight dynamics, X/Plus motor mixer,
7-loop cascaded PID flight controller (7 modes), simulated sensor suite,
selectable EKF / Complementary Filter state estimator, and dynamic battery discharge.
"""
from __future__ import annotations

import math
from typing import Dict, List, Optional
from .battery_model import compute_battery_engineering, step_battery_discharge
from .drone_model import QuadcopterModel
from .engineering_validation import run_engineering_validation
from .flight_controller import FlightMode, PilotInput, QuadcopterFlightController, Setpoint
from .flight_dynamics import (
    RigidBodyParams,
    SixDofState,
    compute_derivative,
    euler_to_quaternion,
    integrate_rk4,
)
from .motor_mixer import allocate_motors, get_motor_mixing_matrix
from .pid_controller import FullPIDGains, default_pid_gains
from .sensor_simulator import SensorNoiseConfig, SensorSimulator
from .state_estimator import EstimatorType, StateEstimator


class PythonSimulationEngine:
    """Closed-loop research simulation engine (Hardware interfaces strictly disabled)."""

    def __init__(
        self,
        model: Optional[QuadcopterModel] = None,
        gains: Optional[FullPIDGains] = None,
        estimator_type: EstimatorType = "ekf",
        sensor_config: Optional[SensorNoiseConfig] = None,
    ):
        self.model = model or QuadcopterModel()
        self.controller = QuadcopterFlightController(gains or default_pid_gains())
        self.sensor_sim = SensorSimulator(sensor_config or SensorNoiseConfig())
        self.estimator = StateEstimator(estimator_type=estimator_type)
        self.mode: FlightMode = "POSITION_HOLD"
        self.setpoint = Setpoint(x=0.0, y=5.0, z=0.0, yaw_rad=0.0)
        self.pilot = PilotInput()
        self.state = SixDofState(y=1.0)
        self.sim_time_s = 0.0
        batt_eng = compute_battery_engineering(self.model)
        self.total_batt_wh = float(batt_eng["total_energy_wh"])
        self.remaining_batt_wh = self.total_batt_wh
        self.sensor_sim.reset(self.state)
        self.estimator.reset(self.state)

    def rigid_body_params(self) -> RigidBodyParams:
        ixx, iyy, izz = self.model.moments_of_inertia()
        return RigidBodyParams(
            mass_kg=self.model.total_mass_kg,
            arm_length_m=self.model.arm_length_m,
            frame_type=self.model.frame_type,
            ixx=ixx,
            iyy=iyy,
            izz=izz,
            max_thrust_per_motor_n=self.model.motor.max_thrust_n,
            drag_linear_n_s_m=self.model.drag_linear_n_s_m,
            drag_quad_n_s2_m2=self.model.drag_quad_n_s2_m2,
            angular_damping_n_m_s=self.model.angular_damping_n_m_s,
            torque_to_thrust_ratio_m=self.model.propeller.torque_to_thrust_ratio_m,
            max_rpm=self.model.motor.max_rpm,
            air_density_kg_m3=self.model.environment.air_density_kg_m3,
            gravity_m_s2=self.model.environment.gravity_m_s2,
            motor_order=self.model.motor_order,
        )

    def step(self, dt: float = 0.02) -> Dict[str, object]:
        rb = self.rigid_body_params()
        desired_wrench = self.controller.compute_wrench(
            state=self.state,
            mode=self.mode,
            setpoint=self.setpoint,
            pilot=self.pilot,
            params=rb,
            dt=dt,
        )
        alloc = allocate_motors(
            total_thrust_n=desired_wrench[0],
            tau_roll_nm=desired_wrench[1],
            tau_pitch_nm=desired_wrench[2],
            tau_yaw_nm=desired_wrench[3],
            frame_type=rb.frame_type,
            arm_length_m=rb.arm_length_m,
            max_thrust_per_motor_n=rb.max_thrust_per_motor_n,
            torque_to_thrust_ratio_m=rb.torque_to_thrust_ratio_m,
            max_rpm=rb.max_rpm,
            motor_order=rb.motor_order,
        )
        deriv = compute_derivative(self.state, alloc.actual_wrench, self.model.environment.wind_world_m_s, rb)
        self.state = integrate_rk4(self.state, alloc.actual_wrench, self.model.environment.wind_world_m_s, rb, dt)
        self.sim_time_s += dt

        sensors = self.sensor_sim.sample(self.state, (deriv.vx, deriv.vy, deriv.vz), self.sim_time_s)
        estimation = self.estimator.update(sensors, self.state, dt)

        hover_t = max(0.5, self.model.weight_n)
        thrust_ratio = max(0.15, alloc.actual_wrench[0] / hover_t)
        power_w = self.model.total_mass_kg * 122.0 * (thrust_ratio ** 1.45) + 8.5 if self.mode != "EMERGENCY_STOP" else 8.5
        batt_state = step_battery_discharge(self.remaining_batt_wh, self.total_batt_wh, power_w, self.model.battery, dt)
        self.remaining_batt_wh = batt_state.remaining_wh
        quat = euler_to_quaternion(self.state.roll, self.state.pitch, self.state.yaw)

        return {
            "is_simulated": True,
            "certified_flight_controller": False,
            "hardware_interface_enabled": False,
            "sim_time_s": round(self.sim_time_s, 3),
            "flight_mode": self.mode,
            "position": {"x": round(self.state.x, 3), "y": round(self.state.y, 3), "z": round(self.state.z, 3)},
            "velocity": {"x": round(self.state.vx, 3), "y": round(self.state.vy, 3), "z": round(self.state.vz, 3)},
            "attitude_deg": {
                "roll": round(math.degrees(self.state.roll), 2),
                "pitch": round(math.degrees(self.state.pitch), 2),
                "yaw": round(math.degrees(self.state.yaw), 2),
            },
            "quaternion": {"w": round(quat.w, 4), "x": round(quat.x, 4), "y": round(quat.y, 4), "z": round(quat.z, 4)},
            "motor_thrusts_n": [round(t, 3) for t in alloc.motor_thrusts_n],
            "motor_rpms": list(alloc.motor_rpms),
            "motor_commands_norm": list(alloc.motor_commands_norm),
            "motor_saturation_pct": alloc.saturation_pct,
            "battery": {
                "voltage_v": batt_state.loaded_voltage_v,
                "current_a": batt_state.current_a,
                "power_w": batt_state.power_w,
                "soc_pct": batt_state.soc_pct,
                "remaining_wh": batt_state.remaining_wh,
            },
            "sensors": sensors,
            "state_estimation": estimation,
            "mixing_matrix": get_motor_mixing_matrix(rb.frame_type, rb.arm_length_m, rb.torque_to_thrust_ratio_m, rb.motor_order),
        }

    def run_horizon(self, duration_s: float = 5.0, dt: float = 0.02) -> Dict[str, object]:
        steps = max(1, int(round(duration_s / dt)))
        frames: List[Dict[str, object]] = []
        last: Dict[str, object] = {}
        for i in range(steps):
            last = self.step(dt)
            if i % 2 == 0:
                frames.append(last)
        est_rmse = last.get("state_estimation", {}).get("rmse", {})  # type: ignore[union-attr]
        validation = run_engineering_validation(
            model=self.model,
            gains=self.controller.gains,
            dt_s=dt,
            motor_saturation_pct=float(last.get("motor_saturation_pct", 0.0)),
            estimation_rmse_pos_m=float(est_rmse.get("position_m", 0.0)),
            estimation_rmse_att_deg=float(est_rmse.get("attitude_deg", 0.0)),
        )
        return {
            "duration_s": duration_s,
            "dt_s": dt,
            "final_snapshot": last,
            "validation": validation,
            "series_count": len(frames),
            "series": frames,
        }
