"""AeroNexus AI — Python Autonomous Mission Geofence & Obstacle Validator."""
import math
from typing import Dict, List


def point_to_segment_dist_2d(px: float, pz: float, ax: float, az: float, bx: float, bz: float) -> float:
    dx, dz = bx - ax, bz - az
    len_sq = dx * dx + dz * dz
    if len_sq < 1e-9:
        return math.hypot(px - ax, pz - az)
    t = max(0.0, min(1.0, ((px - ax) * dx + (pz - az) * dz) / len_sq))
    return math.hypot(px - (ax + t * dx), pz - (az + t * dz))


def validate_mission(
    waypoints: List[Dict],
    obstacles: List[Dict],
    max_altitude_m: float,
    geofence_radius_m: float,
) -> Dict:
    messages: List[str] = []
    has_error = False
    if not waypoints:
        return {
            "total_distance_m": 0.0,
            "estimated_duration_s": 0.0,
            "validation_status": "INVALID",
            "validation_messages": ["Mission requires at least one waypoint."],
        }

    total_dist = math.hypot(waypoints[0]["x"], waypoints[0]["z"], waypoints[0]["altitude_m"])
    total_dur = total_dist / max(0.5, waypoints[0].get("speed_m_s", 4.0)) + waypoints[0].get("hold_time_s", 1.5)

    for i, wp in enumerate(waypoints):
        rad = math.hypot(wp["x"], wp["z"])
        if wp["altitude_m"] > max_altitude_m:
            has_error = True
            messages.append(f"WP{i + 1} exceeds altitude ceiling ({max_altitude_m} m).")
        if rad > geofence_radius_m:
            has_error = True
            messages.append(f"WP{i + 1} exceeds geofence radius ({geofence_radius_m} m).")
        if i > 0:
            prev = waypoints[i - 1]
            seg = math.hypot(wp["x"] - prev["x"], wp["z"] - prev["z"], wp["altitude_m"] - prev["altitude_m"])
            total_dist += seg
            total_dur += seg / max(0.5, wp.get("speed_m_s", 4.0)) + wp.get("hold_time_s", 1.5)
            for obs in obstacles:
                if min(prev["altitude_m"], wp["altitude_m"]) <= obs["height_m"] + 2.0:
                    d2 = point_to_segment_dist_2d(obs["x"], obs["z"], prev["x"], prev["z"], wp["x"], wp["z"])
                    if d2 < obs["radius_m"] + 2.5:
                        has_error = True
                        messages.append(f"Segment WP{i}->WP{i + 1} violates obstacle {obs['label']} clearance.")

    return {
        "total_distance_m": round(total_dist, 2),
        "estimated_duration_s": round(total_dur, 1),
        "validation_status": "INVALID" if has_error else "VALID",
        "validation_messages": messages or ["Mission geofence and obstacle checks passed."],
    }
