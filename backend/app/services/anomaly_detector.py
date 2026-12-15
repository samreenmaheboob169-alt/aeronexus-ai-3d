"""AeroNexus AI — Python Scikit-Learn Isolation Forest & Ridge Regression Telemetry Analyzer."""
import math
import random
from typing import Dict, List


def generate_synthetic_telemetry(seed: int = 42, sample_count: int = 240) -> List[Dict]:
    rng = random.Random(seed)
    rows: List[Dict] = []
    fault_windows = [
        (int(sample_count * 0.18), 4, "BATTERY_VOLTAGE_SAG"),
        (int(sample_count * 0.42), 5, "MOTOR_RPM_DEVIATION"),
        (int(sample_count * 0.65), 4, "IMU_ATTITUDE_SPIKE"),
        (int(sample_count * 0.84), 5, "ESC_THERMAL_CURRENT_SURGE"),
    ]
    for i in range(sample_count):
        frac = i / sample_count
        voltage = 14.8 * (1.07 - 0.13 * frac) + rng.gauss(0, 0.06)
        current = 15.2 + math.sin(frac * math.pi * 6) * 1.4 + rng.gauss(0, 0.45)
        rpm_avg = 6400 + math.sin(frac * math.pi * 6) * 280 + rng.gauss(0, 65)
        rpm_spread = abs(45 + rng.gauss(0, 18))
        alt = 16.0 + math.sin(frac * math.pi * 3) * 4.5 + rng.gauss(0, 0.18)
        vel = 3.2 + math.cos(frac * math.pi * 4) * 1.1 + rng.gauss(0, 0.15)
        roll = math.sin(frac * math.pi * 5) * 4.2 + rng.gauss(0, 0.7)
        pitch = math.cos(frac * math.pi * 4) * 5.0 + rng.gauss(0, 0.7)
        temp = 34.0 + frac * 11.0 + rng.gauss(0, 0.5)
        fault = "NOMINAL"
        for start, length, ftype in fault_windows:
            if start <= i < start + length:
                fault = ftype
                if ftype == "BATTERY_VOLTAGE_SAG":
                    voltage -= 2.35
                    current += 5.8
                elif ftype == "MOTOR_RPM_DEVIATION":
                    rpm_spread += 980
                    rpm_avg -= 650
                elif ftype == "IMU_ATTITUDE_SPIKE":
                    roll += 21.0
                    pitch -= 18.5
                elif ftype == "ESC_THERMAL_CURRENT_SURGE":
                    temp += 26.5
                    current += 13.5
        rows.append(
            {
                "t": float(i),
                "voltage_v": round(voltage, 2),
                "current_a": round(current, 2),
                "motor_rpm_avg": round(rpm_avg),
                "motor_rpm_spread": round(rpm_spread),
                "altitude_m": round(alt, 2),
                "velocity_m_s": round(vel, 2),
                "roll_deg": round(roll, 2),
                "pitch_deg": round(pitch, 2),
                "temp_c": round(temp, 1),
                "ground_truth_fault": fault,
            }
        )
    return rows


def run_isolation_forest_pipeline(seed: int = 42, sample_count: int = 240, contamination: float = 0.08) -> Dict:
    """Runs scikit-learn IsolationForest & Ridge regression when sklearn/numpy are installed."""
    import numpy as np
    from sklearn.ensemble import IsolationForest
    from sklearn.linear_model import Ridge
    from sklearn.metrics import f1_score, precision_score, recall_score, roc_auc_score
    from sklearn.preprocessing import StandardScaler

    rows = generate_synthetic_telemetry(seed=seed, sample_count=sample_count)
    features = np.array(
        [
            [
                r["voltage_v"],
                r["current_a"],
                r["motor_rpm_avg"],
                r["motor_rpm_spread"],
                r["altitude_m"],
                r["velocity_m_s"],
                abs(r["roll_deg"]),
                abs(r["pitch_deg"]),
                r["temp_c"],
            ]
            for r in rows
        ]
    )
    scaled = StandardScaler().fit_transform(features)
    model = IsolationForest(n_estimators=100, contamination=contamination, random_state=seed)
    preds = model.fit_predict(scaled)
    raw_scores = -model.score_samples(scaled)
    y_true = np.array([1 if r["ground_truth_fault"] != "NOMINAL" else 0 for r in rows])
    y_pred = np.array([1 if p == -1 else 0 for p in preds])

    # Ridge Regression for nominal electrical power estimation
    nom_mask = y_pred == 0
    X_reg = features[nom_mask][:, [4, 5, 2, 1]]
    y_reg = np.array([r["voltage_v"] * r["current_a"] for r, keep in zip(rows, nom_mask) if keep])
    reg = Ridge(alpha=0.1).fit(X_reg, y_reg)

    return {
        "dataset_seed": seed,
        "sample_count": sample_count,
        "detected_anomalies": int(y_pred.sum()),
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 3),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 3),
        "f1_score": round(float(f1_score(y_true, y_pred, zero_division=0)), 3),
        "roc_auc": round(float(roc_auc_score(y_true, raw_scores)), 3),
        "power_regression_r2": round(float(reg.score(X_reg, y_reg)), 4),
    }
