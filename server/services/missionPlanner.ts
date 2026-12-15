import type { ObstacleItem, WaypointItem } from '../../src/types/aeronexus.ts';

export interface MissionValidationResult {
  total_distance_m: number;
  estimated_duration_s: number;
  validation_status: 'VALID' | 'WARNINGS' | 'INVALID';
  validation_messages: string[];
}

function pointToSegmentDist2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-9) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

export function validateAndAnalyzeMission(
  waypoints: WaypointItem[],
  obstacles: ObstacleItem[],
  maxAltitudeM: number,
  geofenceRadiusM: number,
  estimatedEnduranceMin?: number
): MissionValidationResult {
  const messages: string[] = [];
  let hasError = false;
  let hasWarning = false;

  if (waypoints.length === 0) {
    return {
      total_distance_m: 0,
      estimated_duration_s: 0,
      validation_status: 'INVALID',
      validation_messages: ['Mission requires at least one waypoint.'],
    };
  }

  let totalDistance = 0;
  let totalDuration = 0;

  // Include vertical takeoff from origin (0, 0, 0) to WP1
  const first = waypoints[0];
  totalDistance += Math.hypot(first.x, first.z, first.altitude_m);
  totalDuration += Math.hypot(first.x, first.z, first.altitude_m) / Math.max(0.5, first.speed_m_s) + first.hold_time_s;

  for (let i = 0; i < waypoints.length; i++) {
    const wp = waypoints[i];
    const radialDist = Math.hypot(wp.x, wp.z);

    if (wp.altitude_m > maxAltitudeM) {
      hasError = true;
      messages.push(`WP${i + 1} altitude (${wp.altitude_m} m) exceeds geofence ceiling (${maxAltitudeM} m).`);
    }
    if (wp.altitude_m < 1.5) {
      hasWarning = true;
      messages.push(`WP${i + 1} altitude (${wp.altitude_m} m) is close to ground plane; verify terrain clearance.`);
    }
    if (radialDist > geofenceRadiusM) {
      hasError = true;
      messages.push(
        `WP${i + 1} radial distance (${radialDist.toFixed(1)} m) exceeds simulated geofence radius (${geofenceRadiusM} m).`
      );
    }
    if (wp.speed_m_s > 12) {
      hasWarning = true;
      messages.push(`WP${i + 1} speed (${wp.speed_m_s} m/s) exceeds conservative autonomous research cruise (12 m/s).`);
    }

    if (i > 0) {
      const prev = waypoints[i - 1];
      const segDist = Math.hypot(wp.x - prev.x, wp.z - prev.z, wp.altitude_m - prev.altitude_m);
      totalDistance += segDist;
      totalDuration += segDist / Math.max(0.5, wp.speed_m_s) + wp.hold_time_s;

      // Check segment against 3D cylindrical obstacles (+ 2.5m safety buffer)
      for (const obs of obstacles) {
        const minAlt = Math.min(prev.altitude_m, wp.altitude_m);
        if (minAlt <= obs.height_m + 2.0) {
          const d2 = pointToSegmentDist2D(obs.x, obs.z, prev.x, prev.z, wp.x, wp.z);
          if (d2 < obs.radius_m + 2.5) {
            hasError = true;
            messages.push(
              `Leg WP${i}->WP${i + 1} intersects safety buffer around obstacle "${obs.label}" (clearance ${(d2 - obs.radius_m).toFixed(1)} m).`
            );
          }
        }
      }
    }
  }

  // Check mission duration against estimated battery endurance
  if (estimatedEnduranceMin !== undefined && totalDuration / 60 > estimatedEnduranceMin * 0.8) {
    hasWarning = true;
    messages.push(
      `Estimated mission time (${(totalDuration / 60).toFixed(1)} min) exceeds 80% of estimated drone endurance (${estimatedEnduranceMin.toFixed(1)} min).`
    );
  }

  if (messages.length === 0) {
    messages.push(
      `Mission validated: ${waypoints.length} waypoints within ${geofenceRadiusM} m geofence, ${maxAltitudeM} m ceiling, and obstacle clearance.`
    );
  }

  return {
    total_distance_m: Number(totalDistance.toFixed(2)),
    estimated_duration_s: Number(totalDuration.toFixed(1)),
    validation_status: hasError ? 'INVALID' : hasWarning ? 'WARNINGS' : 'VALID',
    validation_messages: messages,
  };
}

/**
 * Automatic obstacle-avoidance path planner: inserts lateral tangent detour waypoints around intersecting cylinders.
 */
export function generateObstacleFreeWaypoints(
  waypoints: WaypointItem[],
  obstacles: ObstacleItem[]
): WaypointItem[] {
  if (waypoints.length < 2 || obstacles.length === 0) return waypoints;
  const output: WaypointItem[] = [waypoints[0]];

  for (let i = 1; i < waypoints.length; i++) {
    const prev = output[output.length - 1];
    const curr = waypoints[i];

    for (const obs of obstacles) {
      const minAlt = Math.min(prev.altitude_m, curr.altitude_m);
      if (minAlt > obs.height_m + 2.5) continue;
      const dist = pointToSegmentDist2D(obs.x, obs.z, prev.x, prev.z, curr.x, curr.z);
      if (dist < obs.radius_m + 3.0) {
        // Compute perpendicular normal to segment and offset outside obstacle radius + 6m margin
        const dx = curr.x - prev.x;
        const dz = curr.z - prev.z;
        const len = Math.max(1e-6, Math.hypot(dx, dz));
        const nx = -dz / len;
        const nz = dx / len;
        // Pick side further from obstacle center
        const side = (prev.x - obs.x) * nx + (prev.z - obs.z) * nz >= 0 ? 1 : -1;
        const margin = obs.radius_m + 6.0;
        output.push({
          seq: output.length + 1,
          x: Number((obs.x + side * nx * margin).toFixed(1)),
          z: Number((obs.z + side * nz * margin).toFixed(1)),
          altitude_m: Number(Math.max(prev.altitude_m, curr.altitude_m).toFixed(1)),
          speed_m_s: curr.speed_m_s,
          hold_time_s: 0.5,
        });
      }
    }
    output.push({ ...curr, seq: output.length + 1 });
  }

  return output.map((w, idx) => ({ ...w, seq: idx + 1 }));
}
