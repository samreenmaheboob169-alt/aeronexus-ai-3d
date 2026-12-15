# AeroNexus AI — Engineering & Flight Control Systems Documentation

> **Safety & Simulation Notice**: AeroNexus AI is an aerospace research and digital-twin simulation platform. All flight dynamics, sensor readings, state estimators, and performance metrics are **simulated / analytical** estimates. This software is **not** a certified flight controller, and physical UAV hardware interfaces are permanently disabled (`hardware_interface_enabled = false`, `certified_flight_controller = false`).

---

## 1. System Engineering Architecture

AeroNexus AI models a complete four-motor autonomous quadcopter in SI units across both the live Node.js/TypeScript digital-twin server (`server/services/`) and the modular Python aerospace service suite (`backend/app/services/`):

| Subsystem | Components Modeled | Key Parameters (SI Units) |
| :--- | :--- | :--- |
| **Propulsion** | 4× BLDC Motors (`M1`–`M4`), 4× Propellers, 4× ESCs | `KV`, max/continuous thrust (`N`), max/continuous current (`A`), efficiency (`g/W`), prop diameter (`m`), `k_m` (`m`), max RPM |
| **Energy** | LiPo Battery Pack | Series cell count, nominal/full/cutoff voltage (`V`), capacity (`mAh`), C-rating, internal resistance (`Ω`), usable SoC (`80%`) |
| **Structure** | X-Frame or Plus-Frame | Wheelbase (`m`), arm length $L = \text{wheelbase}/2$, frame/avionics/payload masses (`kg`), diagonal inertia tensor $\mathbf{J} = \text{diag}(I_{xx}, I_{yy}, I_{zz})$ (`kg·m²`) |
| **Avionics & Sensors** | Flight Controller, IMU (3-axis Accel + Gyro), GPS, Barometer, Magnetometer, Optional Camera/Payload | Noise $\sigma$, deterministic bias, GPS update rate (`Hz`), GPS transport delay (`s`) |
| **Environment** | Gravity, Atmosphere, Wind | Gravity $g$ (`9.80665 m/s²`), air density $\rho$ (`1.225 kg/m³`), 3D wind vector $\mathbf{v}_{\text{wind}}$ (`m/s`) |

---

## 2. Coordinate Frame Conventions

```
        World Inertial Frame (ENU)                 Body Frame (Quadcopter)
               +Y (Up)                                   +y_b (Collective Thrust)
                |                                           |
                |   +Z (North)                              |   +z_b (Forward / Nose)
                |  /                                        |  /
                | /                                         | /
                +-------- +X (East)                         +-------- +x_b (Right)
```

- **World Inertial Frame (ENU)**: $+X$ East, $+Y$ Up (altitude), $+Z$ North. Gravity acts along $[0, -g, 0]^T$.
- **Body Frame**: $+x_b$ Right, $+y_b$ Up along the collective rotor thrust vector, $+z_b$ Forward.
- **Orientation**: Intrinsic `Y–X–Z` Euler angles $(\psi\text{ yaw}, \theta\text{ pitch}, \phi\text{ roll})$ paired with a unit-norm quaternion $\mathbf{q} = [w, x, y, z]^T$, $\|\mathbf{q}\| = 1$.

---

## 3. Six-Degree-of-Freedom (6-DoF) Flight Dynamics

### Translational Dynamics (World ENU Frame)
$$m \dot{\mathbf{v}} = \mathbf{R}(\mathbf{q}) \begin{bmatrix} 0 \\ T \\ 0 \end{bmatrix} - \begin{bmatrix} 0 \\ m g \\ 0 \end{bmatrix} - \left(k_{d1} + k_{d2} \|\mathbf{v}_{\text{rel}}\|\right)\frac{\rho}{\rho_0}\,\mathbf{v}_{\text{rel}}$$

where $\mathbf{v}_{\text{rel}} = \mathbf{v} - \mathbf{v}_{\text{wind}}$ is the air-relative velocity vector, $T = \sum_{i=1}^4 T_i$ is total rotor thrust, and $\mathbf{R}(\mathbf{q})[0,1,0]^T$ is computed directly from the unit quaternion:
$$\hat{\mathbf{u}}_{\text{thrust}} = \begin{bmatrix} 2(q_x q_y - q_w q_z) \\ 1 - 2(q_x^2 + q_z^2) \\ 2(q_y q_z + q_w q_x) \end{bmatrix}$$

### Rotational Dynamics (Body Frame, Newton–Euler)
$$\mathbf{J}\dot{\boldsymbol{\omega}} = \boldsymbol{\tau}_{\text{body}} - \boldsymbol{\omega} \times (\mathbf{J}\boldsymbol{\omega}) - c_\omega \boldsymbol{\omega}$$

Expanded component-wise for principal inertia tensor $\mathbf{J} = \text{diag}(I_{xx}, I_{yy}, I_{zz})$ and body rates $\boldsymbol{\omega} = [p, q, r]^T$:
$$\dot{p} = \frac{\tau_\phi - (I_{zz} - I_{yy})qr - c_\omega p}{I_{xx}}, \quad \dot{q} = \frac{\tau_\theta - (I_{xx} - I_{zz})pr - c_\omega q}{I_{yy}}, \quad \dot{r} = \frac{\tau_\psi - (I_{yy} - I_{xx})pq - c_\omega r}{I_{zz}}$$

### Numerical Integration
State propagation uses **4th-order Runge–Kutta (RK4)** at fixed $\Delta t = 0.02\text{ s}$ ($50\text{ Hz}$) with ground contact clamping at $y \ge 0$ and quaternion normalization after every step.

---

## 4. Motor Mixing & Control Allocation

Both **X-Frame** and **Plus-Frame** geometries use symmetric counter-rotating pairs (2× CCW, 2× CW) so steady hover produces zero net yaw torque. Motor numbering is configurable via any permutation of `[1, 2, 3, 4]`.

### X-Frame Geometry ($L_{\text{eff}} = L / \sqrt{2}$)
| Slot | Body Pos $[x_b, z_b]$ | Spin | Thrust | Roll ($\tau_\phi$) | Pitch ($\tau_\theta$) | Yaw ($\tau_\psi$) |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| 1 (Front-Right) | $[+L_{\text{eff}}, +L_{\text{eff}}]$ | CCW | $+1/4$ | $-1/(4L_{\text{eff}})$ | $+1/(4L_{\text{eff}})$ | $+1/(4k_m)$ |
| 2 (Rear-Left) | $[-L_{\text{eff}}, -L_{\text{eff}}]$ | CCW | $+1/4$ | $+1/(4L_{\text{eff}})$ | $-1/(4L_{\text{eff}})$ | $+1/(4k_m)$ |
| 3 (Front-Left) | $[-L_{\text{eff}}, +L_{\text{eff}}]$ | CW | $+1/4$ | $+1/(4L_{\text{eff}})$ | $+1/(4L_{\text{eff}})$ | $-1/(4k_m)$ |
| 4 (Rear-Right) | $[+L_{\text{eff}}, -L_{\text{eff}}]$ | CW | $+1/4$ | $-1/(4L_{\text{eff}})$ | $-1/(4L_{\text{eff}})$ | $-1/(4k_m)$ |

### Plus-Frame Geometry
| Slot | Body Pos $[x_b, z_b]$ | Spin | Thrust | Roll ($\tau_\phi$) | Pitch ($\tau_\theta$) | Yaw ($\tau_\psi$) |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| 1 (Front) | $[0, +L]$ | CCW | $+1/4$ | $0$ | $+1/(2L)$ | $+1/(4k_m)$ |
| 2 (Rear) | $[0, -L]$ | CCW | $+1/4$ | $0$ | $-1/(2L)$ | $+1/(4k_m)$ |
| 3 (Left) | $[-L, 0]$ | CW | $+1/4$ | $+1/(2L)$ | $0$ | $-1/(4k_m)$ |
| 4 (Right) | $[+L, 0]$ | CW | $+1/4$ | $-1/(2L)$ | $0$ | $-1/(4k_m)$ |

### Attitude-Preserving Thrust Desaturation
Before clamping each motor thrust to $[0, T_{\max}]$, if $\max(T_i) > T_{\max}$ while $\min(T_i) \ge 0$, collective thrust is shifted downward by $\min(\max(T_i) - T_{\max}, \min(T_i))$ so differential roll/pitch stabilizing torques remain unclipped whenever headroom exists.

---

## 5. 7-Loop Cascaded PID Controller & Flight Modes

```
  ENU Position SP ──▶ [6. Horiz Pos PID] ──▶ Des Roll/Pitch ──▶ [1–3. Attitude PID] ──┐
                                                                                       ├──▶ Motor Mixer ──▶ 6-DoF RK4
  Altitude SP ──────▶ [4. Altitude PID] ──▶ [5. Vert Vel PID] ──▶ Collective Thrust ──┘         ▲
                                                                                                │
  Manual Rate Cmd ───────────────────────▶ [7. Angular Rate PID (p,q,r)] ───────────────────────┘
```

Each scalar PID loop implements:
$$u(t) = K_p\,e(t) + K_i \int_0^t e(\tau)\,d\tau + K_d\,d_{\text{LPF}}(t)$$
- **Derivative Low-Pass Filter**: $d_{\text{LPF}}[k] = \alpha\,d_{\text{raw}}[k] + (1 - \alpha)\,d_{\text{LPF}}[k-1]$ ($\alpha \in [0.10, 0.95]$) to suppress sensor differentiation noise.
- **Conditional Anti-Windup**: Integrator accumulation freezes whenever the output saturates in the same sign as the error.
- **Physics-Based Auto-Tuning**: Scales gains analytically by $\sqrt{m / m_0}$, $\sqrt{I_{xx} / I_{xx,0}}$, and $\sqrt{I_{zz} / I_{zz,0}}$ across `conservative`, `nominal`, and `aggressive` damping profiles.

### Supported Simulated Flight Modes
1. `MANUAL` — Direct pilot throttle + body angular-rate loops (`p, q, r`).
2. `STABILIZE` — Self-leveling roll/pitch attitude hold with manual pilot throttle.
3. `ALTITUDE_HOLD` — Closed-loop vertical altitude + vertical velocity hold with stabilized tilt.
4. `POSITION_HOLD` — Full 3D ENU position & altitude lock with wind disturbance rejection.
5. `WAYPOINT_NAV` — Closed-loop tracking toward commanded ENU coordinates & heading.
6. `MISSION_AUTO` — Autonomous multi-waypoint mission sequencing with arrival hold timers.
7. `EMERGENCY_STOP` — Immediate motor cut-off and safe disarmed state.

---

## 6. Simulated Sensors & State Estimation (EKF & Complementary Filter)

All sensor streams are explicitly marked `is_simulated: true`:
- **Accelerometer**: Specific force in body frame + Gaussian noise + configurable bias.
- **Gyroscope**: Angular rates $(p, q, r)$ in `°/s` + Gaussian noise + configurable drift bias.
- **Magnetometer**: Heading angle + Gaussian noise.
- **Barometer**: ISA static pressure $P = 1013.25\,(1 - 2.25577\times 10^{-5} h)^{5.25588}\text{ hPa}$ + bias + noise.
- **GPS**: Configurable update rate (`1–20 Hz`), noise $\sigma$, and FIFO transport delay buffer (`0–0.6 s`).

Two selectable estimators fuse these simulated measurements and track live errors & running RMSE against 6-DoF ground truth:
- **Extended Kalman Filter (EKF)**: Predict-update cycle propagating diagonal error covariance $\mathbf{P}$ with Kalman gains for accelerometer tilt, magnetometer heading, barometer altitude, and delayed GPS position fixes.
- **Complementary Filter**: High-pass gyro integration blended with low-pass accelerometer/magnetometer tilt ($\alpha \in [0.50, 0.995]$) plus damped barometer/GPS position blending.

---

## 7. Battery & Flight Performance Equations

| Metric | Formula | Units |
| :--- | :--- | :--- |
| **Thrust-to-Weight Ratio (TWR)** | $\text{TWR} = \frac{4\,T_{\text{motor,max}}}{m\,g}$ | dimensionless |
| **Propeller Disk Loading** | $\text{DL} = \frac{m\,g}{4\pi (D/2)^2}$ | $\text{N/m}^2$ |
| **Battery Energy (Total / Usable)** | $E_{\text{Wh}} = \frac{V_{\text{nom}}\cdot C_{\text{mAh}}}{1000}, \quad E_{\text{usable}} = 0.80\,E_{\text{Wh}}$ | $\text{Wh}$ |
| **Loaded Terminal Voltage (Sag)** | $V_{\text{load}} = V_{\text{ocv}} - I \cdot R_{\text{int}}$ | $\text{V}$ |
| **Estimated Flight Time** | $t_{\text{flight}} = \frac{E_{\text{usable}}}{P_{\text{total}}}\times 60$ | $\text{min}$ |

---

## 8. Modular Software Architecture

### Live Node.js / TypeScript Runtime (`server/services/`)
- `engineeringCalculator.ts` — Mass budget, inertia, TWR, battery power & endurance.
- `flightDynamics.ts` — 6-DoF quaternion Newton–Euler dynamics, X/Plus motor mixer with desaturation, RK4 integrator.
- `pidController.ts` — 7-loop cascaded PID, derivative LPF, anti-windup, physics auto-tuner, and stability research experiment runner.
- `sensorSimulation.ts` — Simulated IMU/Mag/Baro/delayed GPS + selectable EKF & Complementary Filter.
- `engineeringValidation.ts` — Automated checks across mass, motors, mixing, battery, RK4 stability, saturation, and sensor RMSE.
- `simulationEngine.ts` — Live 50 Hz digital twin loop connected directly to the 3D viewport and Flight Control Engineering Lab UI.

### Modular Python Aerospace Suite (`backend/app/services/`)
- `drone_model.py`, `flight_dynamics.py`, `motor_mixer.py`, `pid_controller.py`, `flight_controller.py`, `sensor_simulator.py`, `state_estimator.py`, `battery_model.py`, `performance_calculator.py`, `simulation_engine.py`, `engineering_validation.py`, wired into `backend/app/main.py`.

---

## 9. Assumptions, Limitations & Automated Validation

- **Aerodynamic Simplifications**: Lumped linear + quadratic drag and constant thrust-to-torque ratio $k_m$; blade-flapping, rotor-to-rotor wake interference, ground effect, and vortex-ring state are omitted.
- **Electrical Simplifications**: Linear LiPo internal resistance sag and constant avionics load; thermal runaway and non-linear ESC commutation transients are not modeled.
- **Verification Coverage**: Automated Vitest (`tests/aeronexus.test.ts`) and Python module checks verify quaternion round-trips, X/Plus motor mixing & desaturation, 7-loop PID filtering/anti-windup/auto-tuning, EKF vs Complementary tracking accuracy, closed-loop stability experiments, engineering validation failure detection, and all 7 simulated flight modes.
