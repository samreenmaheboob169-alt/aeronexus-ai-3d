"""Automated Python unit tests for AeroNexus AI aerospace engines."""
import math
import unittest
from backend.app.services.engineering_calculator import PropulsionDesignInput, evaluate_quadcopter_engineering
from backend.app.services.flight_dynamics import (
    RigidBodyParams,
    SixDofState,
    body_up_to_world,
    integrate_rk4,
    mix_wrench_to_motors,
    motors_to_wrench,
)
from backend.app.services.mission_planner import validate_mission
from backend.app.services.pid_controller import PIDGains, ScalarPID


class TestAeroNexusPythonEngines(unittest.TestCase):
    def test_engineering_mass_weight_twr_and_endurance(self):
        inp = PropulsionDesignInput(
            frame_type="X",
            wheelbase_mm=450,
            frame_mass_g=360,
            avionics_mass_g=92,
            payload_mass_g=250,
            motor_mass_g=108,
            motor_kv=900,
            motor_max_current_a=32,
            motor_cont_current_a=22,
            motor_max_thrust_g=1650,
            motor_cont_thrust_g=1180,
            motor_efficiency_g_per_w=8.6,
            motor_cells_min=3,
            motor_cells_max=4,
            prop_mass_g=14,
            prop_diameter_in=10.0,
            battery_mass_g=485,
            battery_cells=4,
            battery_nominal_v=14.8,
            battery_capacity_mah=5200,
            battery_c_rating=30,
        )
        res = evaluate_quadcopter_engineering(inp)
        # 360 + 432 + 56 + 72 + 485 + 92 + 157 + 250 = 1904 g
        self.assertAlmostEqual(res["total_takeoff_mass_g"], 1904.0, places=1)
        self.assertAlmostEqual(res["weight_n"], 1.904 * 9.80665, places=2)
        self.assertGreater(res["twr_peak"], res["twr_continuous"])
        self.assertAlmostEqual(res["battery_energy_total_wh"], 14.8 * 5.2, places=2)
        self.assertAlmostEqual(res["battery_energy_usable_wh"], 14.8 * 5.2 * 0.8, places=2)
        self.assertGreater(res["estimated_flight_time_hover_min"], 10.0)
        self.assertEqual(res["compatibility_issues"], [])

    def test_motor_mixing_roundtrip_x_and_plus(self):
        for frame in ("X", "PLUS"):
            params = RigidBodyParams(frame_type=frame)
            wrench = (18.0, 0.22, -0.18, 0.04)
            thrusts = mix_wrench_to_motors(*wrench, params)
            recovered = motors_to_wrench(thrusts, params)
            for expected, actual in zip(wrench, recovered):
                self.assertAlmostEqual(expected, actual, places=5)

    def test_coordinate_transform_unit_norm(self):
        vx, vy, vz = body_up_to_world(0.25, -0.18, 0.9)
        self.assertAlmostEqual(math.sqrt(vx * vx + vy * vy + vz * vz), 1.0, places=6)

    def test_rk4_hover_equilibrium(self):
        params = RigidBodyParams(mass_kg=2.0)
        state = SixDofState(y=10.0)
        hover_thrust = 2.0 * 9.80665
        for _ in range(50):
            state = integrate_rk4(state, (hover_thrust, 0.0, 0.0, 0.0), (0.0, 0.0, 0.0), params, dt=0.02)
        self.assertAlmostEqual(state.y, 10.0, places=4)
        self.assertAlmostEqual(state.vy, 0.0, places=4)

    def test_pid_convergence_and_geofence_validation(self):
        pid = ScalarPID()
        out = pid.step(error=2.0, gains=PIDGains(4.0, 0.5, 1.0), dt=0.02, measured_rate=0.0)
        self.assertGreater(out, 7.5)

        val = validate_mission(
            waypoints=[{"x": 150, "z": 0, "altitude_m": 60, "speed_m_s": 4}],
            obstacles=[],
            max_altitude_m=50,
            geofence_radius_m=120,
        )
        self.assertEqual(val["validation_status"], "INVALID")
        self.assertEqual(len(val["validation_messages"]), 2)


if __name__ == "__main__":
    unittest.main()
