# AeroNexus AI — Engineering Methodology, Validation & Research Limitations

## 1. Coordinate Conventions & Flight Dynamics Equations

- **World Frame (ENU, Right-Handed):** `+X` East (m), `+Y` Up / Altitude (m), `+Z` North (m). Gravity vector `g_world = [0, -9.80665, 0]^T m/s^2`.
- **Body Frame (Right-Handed):** `+x_b` Right (starboard), `+y_b` Up (rotor thrust axis), `+z_b` Forward (nose).
- **Motor Indexing & Yaw Torque Balance:**
  - **X-Frame:** M1 `(+x, +z, CCW)`, M2 `(-x, -z, CCW)`, M3 `(-x, +z, CW)`, M4 `(+x, -z, CW)`.
  - **Plus-Frame:** M1 `(+z, CCW)`, M2 `(-z, CCW)`, M3 `(-x, CW)`, M4 `(+x, CW)`.
- **Translational Equations:** `m * v_dot = R(phi, theta, psi) * [0, sum(T_i), 0]^T - m*g*e_y - (c_lin + c_quad * |v_rel|) * v_rel`, where `v_rel = v_world - v_wind`.
- **Rotational Equations:** `I * omega_dot = tau_body - omega x (I * omega) - c_omega * omega`.
- **Numerical Integration:** Fixed-step 4th-order Runge-Kutta (RK4) at `dt = 0.02 s` (50 Hz).

## 2. Classification of Outputs

| Category | Modules / Metrics | Interpretation |
| --- | --- | --- |
| **Analytical Estimates** | Take-off mass, weight (N), hover thrust, peak vs continuous TWR, battery Wh & 80% DoD usable energy, lumped internal-resistance voltage sag, rigid-body moments of inertia, endurance uncertainty range | Derived from physics equations and illustrative component assumptions. Never treat calculated endurance as a guaranteed real-world flight time. |
| **Simulated Behaviours** | 6-DoF Digital Twin trajectory, motor RPMs, wind drift, cascaded PID step responses, autonomous waypoint flight, WebSocket telemetry stream | Produced by deterministic RK4 numerical integration; clearly marked `is_simulated: true`. |
| **Machine Learning (Synthetic Benchmark)** | Isolation Forest anomaly scores, Precision/Recall/F1/ROC-AUC, Ridge power regression | Trained on reproducible seeded synthetic telemetry (`seed=42`). Flags statistical outliers only; does **not** guarantee flight safety or predict all physical failures. |

## 3. Parameters Requiring Experimental Calibration

1. Static thrust-stand characterization of propeller thrust (`C_T`) and torque (`C_Q`) coefficients vs RPM and voltage.
2. ESC thermal derating and switching efficiency under partial-throttle PWM/DShot operation.
3. LiPo cell internal resistance growth with temperature, cycle count, and Peukert discharge rate.
4. Bifilar pendulum measurement of actual airframe moments of inertia (`Ixx`, `Iyy`, `Izz`) and exact center-of-gravity offset.
5. Structural resonance / IMU vibration spectrum analysis prior to PID derivative (`Kd`) gain deployment.

## 4. Unverified Physical Safety Requirements

- Tethered bench testing, hardware emergency kill-switch latency, RF telemetry failsafe, GNSS multipath/jamming resilience, LiPo thermal runaway containment, and civil aviation airworthiness regulations (FAA Part 107 / EASA / DGCA) are **not** verified by software simulation.
- Physical hardware links are intentionally locked **OFF** (`hardware_interface_enabled: false`) in AeroNexus AI.
