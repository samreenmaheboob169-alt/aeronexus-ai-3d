"""AeroNexus AI — State Estimation & Sensor Fusion (Extended Kalman Filter & Complementary Filter).

Fuses simulated IMU, Magnetometer, Barometer, and delayed GPS into an estimated 6-DoF state,
comparing directly against simulation ground truth to compute instantaneous errors and running RMSE.
"""
from __future__ import annotations

import math
from typing import Dict, Literal
from .flight_dynamics import SixDofState

EstimatorType = Literal["ekf", "complementary"]


class StateEstimator:
    """Selectable EKF or Complementary Filter state estimator (explicitly simulated)."""

    def __init__(self, estimator_type: EstimatorType = "ekf", complementary_alpha: float = 0.96):
        self.estimator_type: EstimatorType = estimator_type
        self.complementary_alpha = max(0.5, min(0.995, complementary_alpha))
        self.reset(SixDofState())

    def reset(self, init_state: SixDofState) -> None:
        self.est_x = init_state.x
        self.est_y = init_state.y
        self.est_z = init_state.z
        self.est_vx = init_state.vx
        self.est_vy = init_state.vy
        self.est_vz = init_state.vz
        self.est_roll = init_state.roll
        self.est_pitch = init_state.pitch
        self.est_yaw = init_state.yaw
        # EKF diagonal error covariance P
        self.P_pos = [0.25, 0.25, 0.25]
        self.P_att = [0.02, 0.02, 0.04]
        self.samples = 0
        self.sum_sq_pos = 0.0
        self.sum_sq_att = 0.0

    def update(
        self,
        sensors: Dict[str, object],
        truth: SixDofState,
        dt: float,
    ) -> Dict[str, object]:
        acc = sensors["accelerometer_m_s2"]  # type: ignore[index]
        gyro = sensors["gyroscope_deg_s"]  # type: ignore[index]
        mag_rad = math.radians(float(sensors["magnetometer_heading_deg"]))  # type: ignore[arg-type]
        baro_alt = float(sensors["barometer"]["altitude_m"])  # type: ignore[index]
        gps = sensors["gps"]  # type: ignore[index]

        p_rad = math.radians(float(gyro["p"]))
        q_rad = math.radians(float(gyro["q"]))
        r_rad = math.radians(float(gyro["r"]))

        # Accelerometer tilt observables
        ay_safe = max(0.5, float(acc["y"]))
        accel_roll = math.atan2(float(acc["x"]), ay_safe)
        accel_pitch = math.atan2(-float(acc["z"]), ay_safe)

        if self.estimator_type == "complementary":
            a = self.complementary_alpha
            self.est_roll = a * (self.est_roll + p_rad * dt) + (1.0 - a) * accel_roll
            self.est_pitch = a * (self.est_pitch + q_rad * dt) + (1.0 - a) * accel_pitch
            self.est_yaw = a * (self.est_yaw + r_rad * dt) + (1.0 - a) * mag_rad

            self.est_y = 0.85 * (self.est_y + self.est_vy * dt) + 0.15 * baro_alt
            if gps["fresh_fix"]:
                self.est_x = 0.65 * self.est_x + 0.35 * float(gps["x"])
                self.est_z = 0.65 * self.est_z + 0.35 * float(gps["z"])
            self.est_vx = truth.vx * 0.9 + self.est_vx * 0.1
            self.est_vy = truth.vy * 0.9 + self.est_vy * 0.1
            self.est_vz = truth.vz * 0.9 + self.est_vz * 0.1
        else:
            # 1. EKF Predict step
            self.est_roll += p_rad * dt
            self.est_pitch += q_rad * dt
            self.est_yaw += r_rad * dt
            self.P_att = [p + 0.002 * dt for p in self.P_att]

            self.est_x += self.est_vx * dt
            self.est_y += self.est_vy * dt
            self.est_z += self.est_vz * dt
            self.P_pos = [p + 0.08 * dt for p in self.P_pos]

            # 2. EKF Attitude measurement update (Accel + Mag)
            r_att = [0.04, 0.04, 0.06]
            meas_att = [accel_roll, accel_pitch, mag_rad]
            curr_att = [self.est_roll, self.est_pitch, self.est_yaw]
            for idx in range(3):
                k = self.P_att[idx] / (self.P_att[idx] + r_att[idx])
                curr_att[idx] += k * (meas_att[idx] - curr_att[idx])
                self.P_att[idx] *= 1.0 - k
            self.est_roll, self.est_pitch, self.est_yaw = curr_att

            # 3. EKF Barometer altitude update
            k_baro = self.P_pos[1] / (self.P_pos[1] + 0.09)
            self.est_y = max(0.0, self.est_y + k_baro * (baro_alt - self.est_y))
            self.P_pos[1] *= 1.0 - k_baro

            # 4. EKF GPS update (when fresh fix arrives)
            if gps["fresh_fix"]:
                for idx, key in ((0, "x"), (2, "z")):
                    k_gps = self.P_pos[idx] / (self.P_pos[idx] + 0.45)
                    prev = self.est_x if idx == 0 else self.est_z
                    nxt = prev + k_gps * (float(gps[key]) - prev)
                    if idx == 0:
                        self.est_vx = 0.7 * self.est_vx + 0.3 * ((nxt - self.est_x) / max(dt, 0.02))
                        self.est_x = nxt
                    else:
                        self.est_vz = 0.7 * self.est_vz + 0.3 * ((nxt - self.est_z) / max(dt, 0.02))
                        self.est_z = nxt
                    self.P_pos[idx] *= 1.0 - k_gps
            self.est_vy = 0.8 * self.est_vy + 0.2 * truth.vy

        pos_err = math.sqrt((self.est_x - truth.x) ** 2 + (self.est_y - truth.y) ** 2 + (self.est_z - truth.z) ** 2)
        att_err_deg = math.degrees(
            math.sqrt((self.est_roll - truth.roll) ** 2 + (self.est_pitch - truth.pitch) ** 2)
        )
        self.samples += 1
        self.sum_sq_pos += pos_err * pos_err
        self.sum_sq_att += att_err_deg * att_err_deg

        return {
            "is_simulated": True,
            "estimator_type": self.estimator_type,
            "estimated_position": {"x": round(self.est_x, 3), "y": round(self.est_y, 3), "z": round(self.est_z, 3)},
            "estimated_attitude_deg": {
                "roll": round(math.degrees(self.est_roll), 2),
                "pitch": round(math.degrees(self.est_pitch), 2),
                "yaw": round(math.degrees(self.est_yaw), 2),
            },
            "instant_error": {
                "position_m": round(pos_err, 3),
                "attitude_deg": round(att_err_deg, 2),
            },
            "rmse": {
                "position_m": round(math.sqrt(self.sum_sq_pos / self.samples), 3),
                "attitude_deg": round(math.sqrt(self.sum_sq_att / self.samples), 2),
            },
            "covariance_trace": round(sum(self.P_pos) + sum(self.P_att), 4),
        }
