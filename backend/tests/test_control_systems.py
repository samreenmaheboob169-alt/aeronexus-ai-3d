"""AeroNexus AI — Python Unit Tests for Modular Engineering & Flight Control Services."""
import math
from app.services.drone_model import QuadcopterModel
from app.services.motor_mixer import allocate_motors, get_motor_mixing_matrix
from app.services.flight_dynamics import (
    RigidBodyParams,
    SixDofState,
    euler_to_quaternion,
    quaternion_to_euler,
    integrate_rk4,
    GRAVITY_M_S2,
)
from app.services.pid_controller import PIDGains, ScalarPID, auto_tune_pid_gains, default_pid_gains
from app.services.battery_model import compute_battery_engineering
from app.services.performance_calculator import evaluate_flight_performance
from app.services.sensor_simulator import SensorSimulator
from app.services.state_estimator import StateEstimator
from app.services.engineering_validation import run_engineering_validation
from app.services.simulation_engine import PythonSimulationEngine


def test_quaternion_roundtrip():
    q = euler_to_quaternion(0.25, -0.18, 0.9)
    assert math.isclose(math.sqrt(q.w**2 + q.x**2 + q.y**2 + q.z**2), 1.0, abs_tol=1e-6)
    r, p, y = quaternion_to_euler(q)
    assert math.isclose(r, 0.25, abs_tol=1e-5)
    assert math.isclose(p, -0.18, abs_tol=1e-5)
    assert math.isclose(y, 0.9, abs_tol=1e-5)


def test_motor_mixer_x_and_plus_desaturation():
    for ft in ("X", "PLUS"):
        mat = get_motor_mixing_matrix(ft, 0.225, 0.018, (1, 3, 2, 4))
        assert [row["motor_label"] for row in mat] == ["M1", "M3", "M2", "M4"]
        alloc = allocate_motors(20.0, 0.2, -0.15, 0.04, ft, 0.225, 16.0)
        assert not alloc.saturated
        assert math.isclose(alloc.actual_wrench[0], 20.0, abs_tol=1e-3)
        assert math.isclose(alloc.actual_wrench[1], 0.2, abs_tol=1e-3)


def test_pid_anti_windup_and_autotune():
    pid = ScalarPID(integral_limit=0.5, output_limit=2.0)
    out = 0.0
    for _ in range(40):
        out = pid.step(4.0, PIDGains(1.5, 2.0, 0.1), 0.02)
    assert out <= 2.0
    assert pid.saturated
    rb = RigidBodyParams(mass_kg=3.0, ixx=0.04, iyy=0.04, izz=0.07)
    tuned = auto_tune_pid_gains(rb, "nominal")
    assert tuned.roll.kp > default_pid_gains().roll.kp


def test_battery_performance_and_validation():
    model = QuadcopterModel()
    batt = compute_battery_engineering(model)
    assert batt["total_energy_wh"] > 70.0
    assert batt["estimated_flight_time_hover_min"] > 8.0
    perf = evaluate_flight_performance(model)
    assert perf["twr_peak"] > 2.5
    report = run_engineering_validation(model, default_pid_gains())
    assert report["failed_count"] == 0


def test_sensor_fusion_and_simulation_engine():
    sim = PythonSimulationEngine(estimator_type="ekf")
    res = sim.run_horizon(duration_s=2.0, dt=0.02)
    assert res["final_snapshot"]["is_simulated"] is True
    assert res["final_snapshot"]["certified_flight_controller"] is False
    assert res["final_snapshot"]["hardware_interface_enabled"] is False
    assert res["final_snapshot"]["state_estimation"]["rmse"]["position_m"] < 2.5
