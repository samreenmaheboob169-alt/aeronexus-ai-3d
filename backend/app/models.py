"""AeroNexus AI — SQLAlchemy Relational Models (SQLite)."""
from datetime import datetime, timezone
from sqlalchemy import Boolean, Column, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship
from .database import Base


def utcnow():
    return datetime.now(timezone.utc)


class DroneComponent(Base):
    __tablename__ = "drone_components"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False)
    category = Column(String(24), index=True, nullable=False)
    manufacturer = Column(String(80), nullable=False)
    mass_g = Column(Float, nullable=False)
    specs_json = Column(Text, nullable=False)
    is_illustrative = Column(Boolean, default=True, nullable=False)
    notes = Column(Text, default="")
    created_at = Column(DateTime, default=utcnow)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)


class DroneDesign(Base):
    __tablename__ = "drone_designs"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False)
    description = Column(Text, default="")
    frame_type = Column(String(8), default="X", nullable=False)
    wheelbase_mm = Column(Float, nullable=False)
    arm_diameter_mm = Column(Float, default=18.0)
    frame_mass_g = Column(Float, nullable=False)
    avionics_mass_g = Column(Float, default=92.0)
    payload_mass_g = Column(Float, default=0.0)
    motor_id = Column(Integer, ForeignKey("drone_components.id"), nullable=False)
    propeller_id = Column(Integer, ForeignKey("drone_components.id"), nullable=False)
    battery_id = Column(Integer, ForeignKey("drone_components.id"), nullable=False)
    esc_id = Column(Integer, ForeignKey("drone_components.id"), nullable=False)
    sensor_ids_json = Column(Text, default="[]")
    sensor_placement_json = Column(Text, nullable=False)
    is_illustrative = Column(Boolean, default=True)
    created_at = Column(DateTime, default=utcnow)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)


class DroneConfiguration(Base):
    __tablename__ = "drone_configurations"
    id = Column(Integer, primary_key=True, index=True)
    design_id = Column(Integer, ForeignKey("drone_designs.id", ondelete="CASCADE"), index=True)
    label = Column(String(100), nullable=False)
    snapshot_json = Column(Text, nullable=False)
    created_at = Column(DateTime, default=utcnow)


class PIDConfiguration(Base):
    __tablename__ = "pid_configurations"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), nullable=False)
    description = Column(Text, default="")
    gains_json = Column(Text, nullable=False)
    created_at = Column(DateTime, default=utcnow)


class SimulationSession(Base):
    __tablename__ = "simulation_sessions"
    id = Column(Integer, primary_key=True, index=True)
    design_id = Column(Integer, ForeignKey("drone_designs.id", ondelete="CASCADE"), index=True)
    pid_config_id = Column(Integer, ForeignKey("pid_configurations.id"), nullable=True)
    status = Column(String(24), default="ACTIVE")
    started_at = Column(DateTime, default=utcnow)
    ended_at = Column(DateTime, nullable=True)
    summary_json = Column(Text, default="{}")


class SimulationState(Base):
    __tablename__ = "simulation_states"
    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(Integer, ForeignKey("simulation_sessions.id", ondelete="CASCADE"), index=True)
    sim_time_s = Column(Float, nullable=False)
    flight_mode = Column(String(32), nullable=False)
    state_json = Column(Text, nullable=False)
    created_at = Column(DateTime, default=utcnow)


class Mission(Base):
    __tablename__ = "missions"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False)
    description = Column(Text, default="")
    design_id = Column(Integer, ForeignKey("drone_designs.id", ondelete="CASCADE"))
    max_altitude_m = Column(Float, default=50.0)
    geofence_radius_m = Column(Float, default=120.0)
    obstacles_json = Column(Text, default="[]")
    total_distance_m = Column(Float, default=0.0)
    estimated_duration_s = Column(Float, default=0.0)
    validation_status = Column(String(20), default="VALID")
    validation_messages_json = Column(Text, default="[]")
    created_at = Column(DateTime, default=utcnow)
    waypoints = relationship("Waypoint", back_populates="mission", cascade="all, delete-orphan")


class Waypoint(Base):
    __tablename__ = "waypoints"
    id = Column(Integer, primary_key=True, index=True)
    mission_id = Column(Integer, ForeignKey("missions.id", ondelete="CASCADE"), index=True)
    seq = Column(Integer, nullable=False)
    x = Column(Float, nullable=False)
    z = Column(Float, nullable=False)
    altitude_m = Column(Float, nullable=False)
    speed_m_s = Column(Float, default=4.0)
    hold_time_s = Column(Float, default=1.5)
    mission = relationship("Mission", back_populates="waypoints")


class TelemetryRecord(Base):
    __tablename__ = "telemetry_records"
    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(Integer, ForeignKey("simulation_sessions.id", ondelete="CASCADE"), index=True)
    sim_time_s = Column(Float, nullable=False)
    latitude = Column(Float, nullable=False)
    longitude = Column(Float, nullable=False)
    altitude_m = Column(Float, nullable=False)
    velocity_m_s = Column(Float, nullable=False)
    battery_voltage_v = Column(Float, nullable=False)
    battery_percentage = Column(Float, nullable=False)
    current_a = Column(Float, nullable=False)
    motor_rpm_json = Column(Text, nullable=False)
    roll_deg = Column(Float, nullable=False)
    pitch_deg = Column(Float, nullable=False)
    yaw_deg = Column(Float, nullable=False)
    flight_mode = Column(String(32), nullable=False)
    is_simulated = Column(Boolean, default=True)
    created_at = Column(DateTime, default=utcnow)


class AIAnalysis(Base):
    __tablename__ = "ai_analyses"
    id = Column(Integer, primary_key=True, index=True)
    dataset_seed = Column(Integer, nullable=False)
    sample_count = Column(Integer, nullable=False)
    contamination = Column(Float, nullable=False)
    n_estimators = Column(Integer, nullable=False)
    detected_anomalies = Column(Integer, nullable=False)
    result_json = Column(Text, nullable=False)
    created_at = Column(DateTime, default=utcnow)


class EngineeringReport(Base):
    __tablename__ = "engineering_reports"
    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(160), nullable=False)
    design_id = Column(Integer, ForeignKey("drone_designs.id", ondelete="CASCADE"))
    design_name = Column(String(120), nullable=False)
    mission_id = Column(Integer, nullable=True)
    ai_analysis_id = Column(Integer, nullable=True)
    pid_config_id = Column(Integer, nullable=True)
    file_name = Column(String(200), nullable=False)
    summary_json = Column(Text, default="{}")
    created_at = Column(DateTime, default=utcnow)
