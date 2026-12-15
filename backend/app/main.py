"""AeroNexus AI — FastAPI Application Entry Point with REST API & WebSocket Telemetry."""
import asyncio
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from .config import HARDWARE_INTERFACE_ENABLED
from .database import Base, engine
from .services.anomaly_detector import run_isolation_forest_pipeline
from .services.drone_model import QuadcopterModel
from .services.engineering_calculator import PropulsionDesignInput, evaluate_quadcopter_engineering
from .services.engineering_validation import run_engineering_validation
from .services.flight_dynamics import RigidBodyParams, SixDofState, integrate_rk4, mix_wrench_to_motors, motors_to_wrench
from .services.mission_planner import validate_mission
from .services.motor_mixer import get_motor_mixing_matrix
from .services.performance_calculator import evaluate_flight_performance
from .services.pid_controller import auto_tune_pid_gains, default_pid_gains
from .services.simulation_engine import PythonSimulationEngine

Base.metadata.create_all(bind=engine)

app = FastAPI(
    title="AeroNexus AI Aerospace Research Backend",
    version="1.1.0",
    description="Quadcopter engineering calculation, 6-DoF RK4 quaternion flight dynamics, 7-loop PID lab, sensor fusion (EKF/Complementary), and Isolation Forest telemetry API.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class CalculationRequest(BaseModel):
    frame_type: str = "X"
    wheelbase_mm: float = 450.0
    frame_mass_g: float = 360.0
    avionics_mass_g: float = 92.0
    payload_mass_g: float = 250.0
    motor_mass_g: float = 108.0
    motor_kv: float = 900.0
    motor_max_current_a: float = 32.0
    motor_cont_current_a: float = 22.0
    motor_max_thrust_g: float = 1650.0
    motor_cont_thrust_g: float = 1180.0
    motor_efficiency_g_per_w: float = 8.6
    motor_cells_min: int = 3
    motor_cells_max: int = 4
    prop_mass_g: float = 14.0
    prop_diameter_in: float = 10.0
    battery_mass_g: float = 485.0
    battery_cells: int = 4
    battery_nominal_v: float = 14.8
    battery_capacity_mah: float = 5200.0
    battery_c_rating: float = 30.0


@app.get("/api/health")
def health_check():
    return {
        "status": "ok",
        "service": "AeroNexus AI FastAPI Backend",
        "simulation_mode": True,
        "hardware_interface_enabled": HARDWARE_INTERFACE_ENABLED,
        "certified_flight_controller": False,
    }


@app.post("/api/calculations/evaluate")
def api_evaluate_engineering(req: CalculationRequest):
    return evaluate_quadcopter_engineering(PropulsionDesignInput(**req.model_dump()))


@app.get("/api/control/architecture")
def api_control_architecture(frame_type: str = "X", estimator_type: str = "ekf"):
    ft = "PLUS" if frame_type.upper() == "PLUS" else "X"
    est = "complementary" if estimator_type == "complementary" else "ekf"
    model = QuadcopterModel(frame_type=ft)  # type: ignore[arg-type]
    gains = default_pid_gains()
    perf = evaluate_flight_performance(model)
    mixer = get_motor_mixing_matrix(ft, model.arm_length_m, model.propeller.torque_to_thrust_ratio_m, model.motor_order)  # type: ignore[arg-type]
    validation = run_engineering_validation(model, gains)
    return {
        "frame_type": ft,
        "estimator_type": est,
        "performance": perf,
        "mixing_matrix": mixer,
        "validation": validation,
        "hardware_interface_enabled": HARDWARE_INTERFACE_ENABLED,
        "certified_flight_controller": False,
    }


@app.post("/api/control/auto-tune")
def api_control_auto_tune(profile: str = "nominal", frame_type: str = "X"):
    ft = "PLUS" if frame_type.upper() == "PLUS" else "X"
    prof = profile if profile in ("conservative", "nominal", "aggressive") else "nominal"
    model = QuadcopterModel(frame_type=ft)  # type: ignore[arg-type]
    ixx, iyy, izz = model.moments_of_inertia()
    rb = RigidBodyParams(mass_kg=model.total_mass_kg, arm_length_m=model.arm_length_m, frame_type=ft, ixx=ixx, iyy=iyy, izz=izz)  # type: ignore[arg-type]
    tuned = auto_tune_pid_gains(rb, prof)  # type: ignore[arg-type]
    return {"profile": prof, "gains": tuned}


@app.post("/api/control/experiment")
def api_control_experiment(duration_s: float = 5.0, estimator_type: str = "ekf", frame_type: str = "X"):
    ft = "PLUS" if frame_type.upper() == "PLUS" else "X"
    est = "complementary" if estimator_type == "complementary" else "ekf"
    eng = PythonSimulationEngine(model=QuadcopterModel(frame_type=ft), estimator_type=est)  # type: ignore[arg-type]
    return eng.run_horizon(duration_s=max(1.0, min(15.0, duration_s)))


@app.post("/api/ai/analyze")
def api_run_ai(seed: int = 42, sample_count: int = 240, contamination: float = 0.08):
    return run_isolation_forest_pipeline(seed=seed, sample_count=sample_count, contamination=contamination)


@app.post("/api/missions/validate")
def api_validate_mission(payload: dict):
    return validate_mission(
        waypoints=payload.get("waypoints", []),
        obstacles=payload.get("obstacles", []),
        max_altitude_m=float(payload.get("max_altitude_m", 50.0)),
        geofence_radius_m=float(payload.get("geofence_radius_m", 120.0)),
    )


@app.websocket("/ws/telemetry")
async def websocket_telemetry(ws: WebSocket):
    await ws.accept()
    engine_sim = PythonSimulationEngine()
    try:
        while True:
            snap = engine_sim.step(dt=0.05)
            await ws.send_json({"type": "telemetry", "data": snap})
            await asyncio.sleep(0.05)
    except WebSocketDisconnect:
        return
