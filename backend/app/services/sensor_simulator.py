"""AeroNexus AI — Simulated Sensor Suite (IMU Accelerometer, Gyroscope, Magnetometer, Barometer, GPS).

All readings are explicitly tagged is_simulated=True. Models Gaussian measurement noise,
deterministic sensor bias, GPS sample-rate quantization, and configurable GPS transport delay.
"""
from __future__ import annotations

from collections import deque
from dataclasses import dataclass
import math
import random
from typing import Deque, Dict, Tuple
from .flight_dynamics import GRAVITY_M_S2, SixDofState


@dataclass
class SensorNoiseConfig:
    accel_noise_std_m_s2: float = 0.14
    accel_bias_m_s2: float = 0.04
    gyro_noise_std_deg_s: float = 0.45
    gyro_bias_deg_s: float = 0.15
    mag_noise_std_deg: float = 1.1
    baro_noise_std_m: float = 0.18
    baro_bias_m: float = 0.08
    gps_noise_std_m: float = 0.65
    gps_rate_hz: float = 5.0
    gps_delay_s: float = 0.12
    seed: int = 1337


class SensorSimulator:
    """Generates noisy, biased, rate-limited, and delayed simulated UAV sensor measurements."""

    def __init__(self, config: SensorNoiseConfig | None = None):
        self.config = config or SensorNoiseConfig()
        self._rng = random.Random(self.config.seed)
        self._gps_queue: Deque[Tuple[float, float, float, float]] = deque()
        self._last_gps_time = -999.0
        self._last_gps = (0.0, 0.0, 0.0)

    def reset(self, state: SixDofState) -> None:
        self._rng = random.Random(self.config.seed)
        self._gps_queue.clear()
        self._last_gps_time = -999.0
        self._last_gps = (state.x, state.y, state.z)

    def sample(
        self,
        truth: SixDofState,
        accel_world: Tuple[float, float, float],
        sim_time_s: float,
    ) -> Dict[str, object]:
        cfg = self.config
        g = GRAVITY_M_S2

        # 1. Accelerometer (specific force in body frame + gravity reaction + bias + noise)
        ax = accel_world[0] + g * math.sin(truth.roll) + cfg.accel_bias_m_s2 + self._rng.gauss(0.0, cfg.accel_noise_std_m_s2)
        ay = accel_world[1] + g * math.cos(truth.roll) * math.cos(truth.pitch) + cfg.accel_bias_m_s2 + self._rng.gauss(0.0, cfg.accel_noise_std_m_s2)
        az = accel_world[2] - g * math.sin(truth.pitch) + self._rng.gauss(0.0, cfg.accel_noise_std_m_s2)

        # 2. Gyroscope (deg/s)
        gx = math.degrees(truth.p) + cfg.gyro_bias_deg_s + self._rng.gauss(0.0, cfg.gyro_noise_std_deg_s)
        gy = math.degrees(truth.q) + cfg.gyro_bias_deg_s + self._rng.gauss(0.0, cfg.gyro_noise_std_deg_s)
        gz = math.degrees(truth.r) + cfg.gyro_bias_deg_s * 0.5 + self._rng.gauss(0.0, cfg.gyro_noise_std_deg_s)

        # 3. Magnetometer heading (deg)
        mag_deg = math.degrees(truth.yaw) + self._rng.gauss(0.0, cfg.mag_noise_std_deg)

        # 4. Barometer altitude (m) & ISA static pressure (hPa)
        baro_alt_m = max(0.0, truth.y + cfg.baro_bias_m + self._rng.gauss(0.0, cfg.baro_noise_std_m))
        pressure_hpa = 1013.25 * math.pow(max(0.1, 1.0 - 2.25577e-5 * baro_alt_m), 5.25588)

        # 5. GPS with configurable update rate and transport delay queue
        self._gps_queue.append((sim_time_s, truth.x, truth.y, truth.z))
        while len(self._gps_queue) > 1 and (sim_time_s - self._gps_queue[0][0]) >= cfg.gps_delay_s:
            self._gps_queue.popleft()

        gps_period = 1.0 / max(1.0, cfg.gps_rate_hz)
        gps_fresh = False
        if (sim_time_s - self._last_gps_time) >= gps_period - 1e-6:
            _, dx, dy, dz = self._gps_queue[0]
            self._last_gps = (
                dx + self._rng.gauss(0.0, cfg.gps_noise_std_m),
                max(0.0, dy + self._rng.gauss(0.0, cfg.gps_noise_std_m * 1.4)),
                dz + self._rng.gauss(0.0, cfg.gps_noise_std_m),
            )
            self._last_gps_time = sim_time_s
            gps_fresh = True

        return {
            "is_simulated": True,
            "sim_time_s": round(sim_time_s, 3),
            "accelerometer_m_s2": {"x": round(ax, 3), "y": round(ay, 3), "z": round(az, 3)},
            "gyroscope_deg_s": {"p": round(gx, 3), "q": round(gy, 3), "r": round(gz, 3)},
            "magnetometer_heading_deg": round(mag_deg, 2),
            "barometer": {
                "altitude_m": round(baro_alt_m, 3),
                "pressure_hpa": round(pressure_hpa, 2),
            },
            "gps": {
                "x": round(self._last_gps[0], 3),
                "y": round(self._last_gps[1], 3),
                "z": round(self._last_gps[2], 3),
                "fresh_fix": gps_fresh,
                "delay_s": cfg.gps_delay_s,
                "rate_hz": cfg.gps_rate_hz,
            },
        }
