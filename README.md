# AeroNexus AI

**Advanced Autonomous Quadcopter Design, Aerospace Research, 6-DoF Flight Dynamics, and Digital Twin Simulation Platform**

AeroNexus AI is an integrated aerospace engineering research environment for parametric four-motor quadcopter design, analytical propulsion & endurance calculation, Runge-Kutta 4 (RK4) six-degree-of-freedom flight dynamics, interactive Three.js 3D CAD & Digital Twin simulation, cascaded PID control research, Isolation Forest AI anomaly detection, autonomous waypoint mission planning, real-time WebSocket telemetry, and 14-section downloadable PDF engineering reports.

> **Safety & Certification Notice:** AeroNexus AI is an academic research and simulation platform—**not a certified aircraft or flight controller**. Physical hardware interfaces are disabled by default and no commands are issued to real UAV hardware.

---

## Core Modules (13 Research Views)

1. **Research Dashboard** — Live aircraft configuration metrics, subsystem mass distribution, propulsion compatibility checks, and Digital Twin state summary.
2. **3D Quadcopter Design Studio** — Parametric X-Frame / Plus-Frame 3D CAD built in Three.js with PBR carbon weave, interactive raycast component inspector, camera presets, and exploded view.
3. **Component Library** — SQLite-backed CRUD catalog for Motors, Propellers, Batteries, ESCs, and Sensors with side-by-side specification comparison.
4. **Engineering Calculator** — Analytical solver for take-off mass, weight (N), hover thrust, peak vs continuous TWR, usable battery energy (80% DoD), voltage sag, power, current, moments of inertia, payload capacity, and endurance uncertainty bands.
5. **Flight Dynamics Lab** — Documented ENU/Body coordinate frames, Newton-Euler equations, X/Plus motor mixers, and RK4 open-loop impulse/wind experiments.
6. **Digital Twin Simulator** — Real-time 3D flight arena driven over WebSockets (`/ws/telemetry`) by the 50 Hz RK4 physics engine with Arm/Disarm, Take-off, Hover, 6-axis manual commands, Land, Emergency Stop, Wind disturbance, and autonomous mission playback.
7. **PID Control Lab** — Cascaded Altitude/Roll/Pitch/Yaw/Position PID tuner with preset saving, multi-profile comparison plots, overshoot/settling metrics, and direct push to the live Digital Twin.
8. **AI Flight Intelligence** — Unsupervised Isolation Forest anomaly detection + Ridge power regression over reproducible seeded telemetry with Precision, Recall, F1, ROC-AUC, and suggested engineering inspections.
9. **Autonomous Mission Planner** — Interactive top-down ENU grid editor, 3D waypoints, geofence ceiling & radius validation, cylindrical obstacle clearance, auto-detour routing, and direct simulator execution.
10. **Live Telemetry** — Synchronized WebSocket telemetry console with SVG Artificial Horizon, simulated GNSS coordinates, power bus, 4-motor RPM bars, and rolling real-time charts.
11. **Research Analytics** — Parametric Payload vs Endurance sweeps, Battery Discharge & Voltage Sag curves, Motor Thrust comparison, Crosswind Drift curves, AI run history, and CSV dataset export.
12. **Engineering Reports** — Compiles timestamped 14-section PDF engineering reports archived in SQLite.
13. **Settings & Validation** — Physical constants, geofence defaults, hardware lock verification, and analytical vs simulated validation matrix.

---

## Windows PowerShell Installation & Execution Commands

### Option A: Integrated Full-Stack Web App (Node.js + Express + WebSockets + SQLite + React + Three.js)

```powershell
# 1. Verify Node.js v22+ is installed
node -v
npm -v

# 2. Install frontend & server dependencies
npm install

# 3. Run the automated aerospace engineering test suite (Vitest)
npm test

# 4. Launch the AeroNexus AI full-stack platform on http://localhost:3000
npm run dev
```

### Option B: Python FastAPI Research Backend (Optional Standalone / Research Mode)

```powershell
# 1. Create and activate a Python 3.11+ virtual environment
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 2. Install pinned Python aerospace & ML dependencies
pip install -r backend\requirements.txt

# 3. Run Python unit tests (Pytest / Unittest)
python -m pytest backend\tests\test_aerospace_engine.py -v

# 4. Start the FastAPI server with WebSocket telemetry on port 8000
uvicorn backend.app.main:app --reload --host 0.0.0.0 --port 8000
```

---

## Architecture Overview

- **Frontend (`src/`)**: React 19, TypeScript, Vite, Tailwind CSS v4, Three.js PBR WebGL, Recharts, Lucide React.
- **Full-Stack Live Server (`server.ts`, `server/`)**: Express REST API, `ws` WebSocket telemetry at `/ws/telemetry`, SQLite (`data/aeronexus.db`), PDFKit 14-section report generator.
- **Python FastAPI Reference Backend (`backend/`)**: FastAPI, SQLAlchemy ORM, Pydantic, NumPy/SciPy, Scikit-Learn `IsolationForest`, Pytest.
- **Validation Documentation**: See `docs/VALIDATION_AND_LIMITATIONS.md` for coordinate conventions, equations of motion, assumptions, and physical testing prerequisites.
