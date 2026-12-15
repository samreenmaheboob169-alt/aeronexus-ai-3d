import type {
  CompatibilityIssue,
  DroneComponentRecord,
  DroneDesignRecord,
  EngineeringCalculationResult,
} from '../../src/types/aeronexus.ts';

export const GRAVITY_M_S2 = 9.80665;
export const AIR_DENSITY_SEA_LEVEL = 1.225; // kg/m^3

export interface DesignComponentsBundle {
  design: DroneDesignRecord;
  motor: DroneComponentRecord;
  propeller: DroneComponentRecord;
  battery: DroneComponentRecord;
  esc: DroneComponentRecord;
  sensors: DroneComponentRecord[];
}

function numSpec(comp: DroneComponentRecord, key: string, fallback: number): number {
  const val = comp.specs[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

export function validateComponentCompatibility(bundle: DesignComponentsBundle): CompatibilityIssue[] {
  const issues: CompatibilityIssue[] = [];
  const { design, motor, propeller, battery, esc } = bundle;

  const cells = numSpec(battery, 'cell_count', 4);
  const battNomV = numSpec(battery, 'nominal_voltage_v', cells * 3.7);
  const battCapAh = numSpec(battery, 'capacity_mah', 5000) / 1000;
  const battCRating = numSpec(battery, 'c_rating', 25);
  const battMaxDischargeA = battCapAh * battCRating;

  const motorCellsMin = numSpec(motor, 'cells_min', 3);
  const motorCellsMax = numSpec(motor, 'cells_max', 4);
  const motorMaxA = numSpec(motor, 'max_current_a', 28);
  const motorContA = numSpec(motor, 'continuous_current_a', motorMaxA * 0.7);
  const motorKv = numSpec(motor, 'kv', 900);

  const escCellsMin = numSpec(esc, 'cells_min', 3);
  const escCellsMax = numSpec(esc, 'cells_max', 6);
  const escContA = numSpec(esc, 'continuous_current_a', 40);
  const escPeakA = numSpec(esc, 'peak_current_a', 50);

  const propDiaIn = numSpec(propeller, 'diameter_in', 10);
  const propKvMin = numSpec(propeller, 'recommended_motor_kv_min', 600);
  const propKvMax = numSpec(propeller, 'recommended_motor_kv_max', 1200);

  // 1. Battery vs Motor Voltage / Cell Count
  if (cells < motorCellsMin || cells > motorCellsMax) {
    issues.push({
      severity: 'error',
      subsystem: 'Motor / Battery Voltage',
      message: `Battery is ${cells}S (${battNomV.toFixed(1)} V), outside motor rated range (${motorCellsMin}S–${motorCellsMax}S).`,
    });
  } else {
    issues.push({
      severity: 'ok',
      subsystem: 'Motor / Battery Voltage',
      message: `${cells}S LiPo (${battNomV.toFixed(1)} V nominal) is within motor specification (${motorCellsMin}S–${motorCellsMax}S).`,
    });
  }

  // 2. Battery vs ESC Voltage
  if (cells < escCellsMin || cells > escCellsMax) {
    issues.push({
      severity: 'error',
      subsystem: 'ESC / Battery Voltage',
      message: `Battery ${cells}S exceeds ESC voltage compatibility (${escCellsMin}S–${escCellsMax}S).`,
    });
  } else {
    issues.push({
      severity: 'ok',
      subsystem: 'ESC / Battery Voltage',
      message: `ESC supports ${escCellsMin}S–${escCellsMax}S; compatible with ${cells}S battery.`,
    });
  }

  // 3. ESC Current Headroom vs Motor Current
  if (escContA < motorContA) {
    issues.push({
      severity: 'error',
      subsystem: 'ESC / Motor Current',
      message: `ESC continuous rating (${escContA} A) is below motor continuous current (${motorContA} A).`,
    });
  } else if (escContA < motorMaxA * 1.15) {
    issues.push({
      severity: 'warning',
      subsystem: 'ESC / Motor Current',
      message: `ESC continuous rating (${escContA} A) has narrow thermal margin against motor peak (${motorMaxA} A; recommended >= ${(motorMaxA * 1.15).toFixed(0)} A).`,
    });
  } else {
    issues.push({
      severity: 'ok',
      subsystem: 'ESC / Motor Current',
      message: `ESC (${escContA} A cont / ${escPeakA} A peak) provides adequate margin for motor (${motorContA} A cont / ${motorMaxA} A peak).`,
    });
  }

  // 4. Battery Discharge Rating vs 4x Motor Peak Draw
  const totalPeakMotorA = motorMaxA * 4;
  if (battMaxDischargeA < totalPeakMotorA) {
    issues.push({
      severity: 'error',
      subsystem: 'Battery Discharge (C-Rate)',
      message: `Battery max discharge (${battMaxDischargeA.toFixed(0)} A) is below 4x peak motor demand (${totalPeakMotorA.toFixed(0)} A).`,
    });
  } else if (battMaxDischargeA < totalPeakMotorA * 1.25) {
    issues.push({
      severity: 'warning',
      subsystem: 'Battery Discharge (C-Rate)',
      message: `Battery discharge headroom (${battMaxDischargeA.toFixed(0)} A) leaves <25% margin at full-throttle burst (${totalPeakMotorA.toFixed(0)} A).`,
    });
  } else {
    issues.push({
      severity: 'ok',
      subsystem: 'Battery Discharge (C-Rate)',
      message: `Battery discharge capacity (${battMaxDischargeA.toFixed(0)} A) supports 4-motor peak current (${totalPeakMotorA.toFixed(0)} A).`,
    });
  }

  // 5. Propeller Geometric Clearance on Frame Wheelbase
  // Adjacent motor spacing for symmetric quadcopter = wheelbase / sqrt(2)
  const adjacentMotorDistMm = design.wheelbase_mm / Math.SQRT2;
  const propDiaMm = propDiaIn * 25.4;
  const tipClearanceMm = adjacentMotorDistMm - propDiaMm;
  if (tipClearanceMm <= 5) {
    issues.push({
      severity: 'error',
      subsystem: 'Propeller / Frame Clearance',
      message: `${propDiaIn}" propellers (${propDiaMm.toFixed(0)} mm) collide or lack clearance on ${design.wheelbase_mm} mm wheelbase (adjacent spacing ${adjacentMotorDistMm.toFixed(0)} mm).`,
    });
  } else if (tipClearanceMm < 25) {
    issues.push({
      severity: 'warning',
      subsystem: 'Propeller / Frame Clearance',
      message: `Tight rotor tip-to-tip clearance (${tipClearanceMm.toFixed(1)} mm); acoustic wake interference may increase power draw.`,
    });
  } else {
    issues.push({
      severity: 'ok',
      subsystem: 'Propeller / Frame Clearance',
      message: `Propeller tip clearance is ${tipClearanceMm.toFixed(1)} mm on ${design.wheelbase_mm} mm ${design.frame_type}-frame.`,
    });
  }

  // 6. Propeller Diameter vs Motor KV Match
  if (motorKv < propKvMin || motorKv > propKvMax) {
    issues.push({
      severity: 'warning',
      subsystem: 'Propeller / Motor KV',
      message: `Motor ${motorKv} KV is outside illustrative recommended band (${propKvMin}–${propKvMax} KV) for ${propDiaIn}" propeller.`,
    });
  } else {
    issues.push({
      severity: 'ok',
      subsystem: 'Propeller / Motor KV',
      message: `Motor ${motorKv} KV matches ${propDiaIn}" rotor pitch/diameter operating band.`,
    });
  }

  return issues;
}

export function calculateEngineeringPerformance(
  bundle: DesignComponentsBundle,
  gravity = GRAVITY_M_S2
): EngineeringCalculationResult {
  const { design, motor, propeller, battery, esc, sensors } = bundle;

  // 1. Mass Breakdown (g & kg)
  const frame_g = design.frame_mass_g;
  const motors_4x_g = motor.mass_g * 4;
  const propellers_4x_g = propeller.mass_g * 4;
  const escs_4x_g = esc.mass_g * 4;
  const battery_g = battery.mass_g;
  const sensorsMassG = sensors.reduce((acc, s) => acc + s.mass_g, 0);
  const avionics_and_sensors_g = design.avionics_mass_g + sensorsMassG;
  const payload_g = design.payload_mass_g;

  const total_takeoff_mass_g =
    frame_g + motors_4x_g + propellers_4x_g + escs_4x_g + battery_g + avionics_and_sensors_g + payload_g;
  const total_takeoff_mass_kg = total_takeoff_mass_g / 1000;

  // 2. Weight (N) = mass (kg) * g
  const weight_n = total_takeoff_mass_kg * gravity;

  // 3. Required Hover Thrust
  const hover_thrust_total_n = weight_n;
  const hover_thrust_per_motor_n = hover_thrust_total_n / 4;
  const hover_thrust_per_motor_g = total_takeoff_mass_g / 4;

  // 4. Thrust Characteristics — explicitly distinguish PEAK vs CONTINUOUS thrust
  const propDiaIn = numSpec(propeller, 'diameter_in', 10);
  const propScaleFactor = Math.min(1.25, Math.max(0.75, Math.pow(propDiaIn / 10, 0.35)));
  const motorMaxThrustG = numSpec(motor, 'max_thrust_g', 1500) * propScaleFactor;
  const motorContThrustG = numSpec(motor, 'continuous_thrust_g', motorMaxThrustG * 0.72) * propScaleFactor;

  const max_thrust_total_n = ((motorMaxThrustG * 4) / 1000) * gravity;
  const continuous_thrust_total_n = ((motorContThrustG * 4) / 1000) * gravity;

  // 5. Thrust-to-Weight Ratios
  const thrust_to_weight_ratio_peak = max_thrust_total_n / Math.max(weight_n, 0.001);
  const thrust_to_weight_ratio_continuous = continuous_thrust_total_n / Math.max(weight_n, 0.001);

  // 6. Motor Loading & Hover Throttle
  const hover_throttle_pct = Math.min(100, (hover_thrust_total_n / Math.max(max_thrust_total_n, 0.001)) * 100);
  const motor_loading_hover_pct = Math.min(150, (hover_thrust_total_n / Math.max(continuous_thrust_total_n, 0.001)) * 100);

  // 7. Battery Energy (Wh) & Usable Energy (accounting for safe Depth of Discharge)
  const nominal_voltage_v = numSpec(battery, 'nominal_voltage_v', 14.8);
  const capacity_ah = numSpec(battery, 'capacity_mah', 5200) / 1000;
  const usable_dod_pct = numSpec(battery, 'usable_dod_pct', 80);
  const battIrOhm = numSpec(battery, 'internal_resistance_mohm', 18) / 1000;

  const battery_energy_total_wh = nominal_voltage_v * capacity_ah;
  const battery_energy_usable_wh = battery_energy_total_wh * (usable_dod_pct / 100);

  // 8. Electrical Power Estimation (including ESC efficiency, drivetrain losses, avionics draw, voltage sag)
  const motorEffGPerW = numSpec(motor, 'efficiency_g_per_w', 8.5) * Math.pow(propDiaIn / 10, 0.2);
  const escEfficiency = numSpec(esc, 'efficiency_pct', 94) / 100;
  const avionicsBasePowerW =
    5.5 +
    sensors.reduce((acc, s) => acc + numSpec(s, 'power_draw_w', 0.3), 0);

  // Nonlinear loading penalty: higher disk loading slightly reduces g/W efficiency
  const loadingPenalty = 1 + 0.28 * Math.pow(Math.max(0, hover_throttle_pct / 100 - 0.35), 1.4);
  const rawPropulsionHoverPowerW = (total_takeoff_mass_g / Math.max(motorEffGPerW, 1.0)) * loadingPenalty;
  const propulsionHoverWithEscLossW = rawPropulsionHoverPowerW / Math.max(escEfficiency, 0.7);

  // Iterative voltage sag calculation: V_loaded = V_nom - I * R_internal
  let estHoverCurrentA = (propulsionHoverWithEscLossW + avionicsBasePowerW) / nominal_voltage_v;
  let loaded_voltage_under_sag_v = Math.max(nominal_voltage_v * 0.85, nominal_voltage_v - estHoverCurrentA * battIrOhm);
  // I^2*R internal battery thermal loss
  const battInternalLossW = estHoverCurrentA * estHoverCurrentA * battIrOhm;
  const estimated_hover_power_w = propulsionHoverWithEscLossW + avionicsBasePowerW + battInternalLossW;
  estHoverCurrentA = estimated_hover_power_w / loaded_voltage_under_sag_v;
  loaded_voltage_under_sag_v = Math.max(nominal_voltage_v * 0.84, nominal_voltage_v - estHoverCurrentA * battIrOhm);

  // Cruise power (~12% higher than still-air hover for 6 m/s forward flight + attitude corrections)
  const estimated_cruise_power_w = estimated_hover_power_w * 1.12;
  const estimated_peak_current_a = numSpec(motor, 'max_current_a', 28) * 4 + avionicsBasePowerW / nominal_voltage_v;
  const estimated_peak_power_w =
    Math.max(nominal_voltage_v * 0.82, nominal_voltage_v - estimated_peak_current_a * battIrOhm) *
    estimated_peak_current_a;

  // 9. Estimated Flight Endurance: 60 * usable_Wh / avg_power_W
  // Effective usable energy also reflects slight Peukert / voltage-sag derating (~0.95)
  const effectiveUsableWh = battery_energy_usable_wh * (loaded_voltage_under_sag_v / nominal_voltage_v);
  const estimated_flight_time_hover_min =
    (60 * effectiveUsableWh) / Math.max(estimated_hover_power_w, 1);
  const estimated_flight_time_cruise_min =
    (60 * effectiveUsableWh) / Math.max(estimated_cruise_power_w, 1);

  // Conservative ±18% engineering estimation uncertainty range
  const endurance_uncertainty_range_min: [number, number] = [
    Number((estimated_flight_time_cruise_min * 0.82).toFixed(1)),
    Number((estimated_flight_time_hover_min * 1.12).toFixed(1)),
  ];

  // 10. Payload Capacity Estimate targeting safe continuous TWR >= 1.6 (peak TWR >= 2.0)
  const maxSafeTotalMassByPeakG = ((max_thrust_total_n / 2.0) / gravity) * 1000;
  const maxSafeTotalMassByContG = ((continuous_thrust_total_n / 1.5) / gravity) * 1000;
  const maxSafeAllUpMassG = Math.min(maxSafeTotalMassByPeakG, maxSafeTotalMassByContG);
  const dryMassWithoutPayloadG = total_takeoff_mass_g - payload_g;
  const payload_capacity_estimate_g = Math.max(0, maxSafeAllUpMassG - dryMassWithoutPayloadG);

  // 11. Analytical Rigid-Body Moments of Inertia (kg*m^2)
  // Central hub modeled as solid cylinder (radius r_c = 0.08m, height h_c = 0.06m) + 4 point-mass motors at arm length L
  const armLengthM = (design.wheelbase_mm / 1000) / 2;
  const centerMassKg = (frame_g * 0.55 + battery_g + avionics_and_sensors_g + payload_g) / 1000;
  const armMassEachKg = (frame_g * 0.45 / 4) / 1000;
  const motorUnitMassKg = (motor.mass_g + propeller.mass_g + esc.mass_g) / 1000;
  const rc = Math.min(0.12, armLengthM * 0.35);
  const hc = 0.065;

  const hubIxx = (1 / 12) * centerMassKg * (3 * rc * rc + hc * hc);
  const hubIzz = 0.5 * centerMassKg * rc * rc;
  const armContributionXY =
    design.frame_type === 'X'
      ? 4 * motorUnitMassKg * Math.pow(armLengthM * Math.SQRT1_2, 2) + 4 * (1 / 3) * armMassEachKg * Math.pow(armLengthM * Math.SQRT1_2, 2)
      : 2 * motorUnitMassKg * (armLengthM * armLengthM) + 2 * (1 / 3) * armMassEachKg * (armLengthM * armLengthM);
  const armContributionZ =
    4 * motorUnitMassKg * (armLengthM * armLengthM) + 4 * (1 / 3) * armMassEachKg * (armLengthM * armLengthM);

  const ixx = Number((hubIxx + armContributionXY).toFixed(5));
  const iyy = ixx;
  const izz = Number((hubIzz + armContributionZ).toFixed(5));

  const compatibility = validateComponentCompatibility(bundle);
  if (thrust_to_weight_ratio_peak < 1.8) {
    compatibility.push({
      severity: thrust_to_weight_ratio_peak < 1.3 ? 'error' : 'warning',
      subsystem: 'Thrust-to-Weight Ratio',
      message: `Peak TWR (${thrust_to_weight_ratio_peak.toFixed(2)}) is below the 2.0 research control-authority guideline.`,
    });
  } else {
    compatibility.push({
      severity: 'ok',
      subsystem: 'Thrust-to-Weight Ratio',
      message: `Peak TWR ${thrust_to_weight_ratio_peak.toFixed(2)} (Continuous TWR ${thrust_to_weight_ratio_continuous.toFixed(2)}) meets autonomous maneuver headroom.`,
    });
  }

  return {
    design_id: design.id,
    design_name: design.name,
    frame_type: design.frame_type,
    is_illustrative_assumption:
      design.is_illustrative || motor.is_illustrative || propeller.is_illustrative || battery.is_illustrative,
    mass_breakdown_g: {
      frame_g: Number(frame_g.toFixed(1)),
      motors_4x_g: Number(motors_4x_g.toFixed(1)),
      propellers_4x_g: Number(propellers_4x_g.toFixed(1)),
      escs_4x_g: Number(escs_4x_g.toFixed(1)),
      battery_g: Number(battery_g.toFixed(1)),
      avionics_and_sensors_g: Number(avionics_and_sensors_g.toFixed(1)),
      payload_g: Number(payload_g.toFixed(1)),
      total_takeoff_mass_g: Number(total_takeoff_mass_g.toFixed(1)),
      total_takeoff_mass_kg: Number(total_takeoff_mass_kg.toFixed(4)),
    },
    weight_n: Number(weight_n.toFixed(3)),
    hover_thrust_total_n: Number(hover_thrust_total_n.toFixed(3)),
    hover_thrust_per_motor_n: Number(hover_thrust_per_motor_n.toFixed(3)),
    hover_thrust_per_motor_g: Number(hover_thrust_per_motor_g.toFixed(1)),
    max_thrust_total_n: Number(max_thrust_total_n.toFixed(3)),
    continuous_thrust_total_n: Number(continuous_thrust_total_n.toFixed(3)),
    thrust_to_weight_ratio_peak: Number(thrust_to_weight_ratio_peak.toFixed(2)),
    thrust_to_weight_ratio_continuous: Number(thrust_to_weight_ratio_continuous.toFixed(2)),
    hover_throttle_pct: Number(hover_throttle_pct.toFixed(1)),
    motor_loading_hover_pct: Number(motor_loading_hover_pct.toFixed(1)),
    battery_energy_total_wh: Number(battery_energy_total_wh.toFixed(2)),
    battery_energy_usable_wh: Number(battery_energy_usable_wh.toFixed(2)),
    usable_depth_of_discharge_pct: usable_dod_pct,
    nominal_voltage_v: Number(nominal_voltage_v.toFixed(2)),
    loaded_voltage_under_sag_v: Number(loaded_voltage_under_sag_v.toFixed(2)),
    estimated_hover_power_w: Number(estimated_hover_power_w.toFixed(1)),
    estimated_cruise_power_w: Number(estimated_cruise_power_w.toFixed(1)),
    estimated_peak_power_w: Number(estimated_peak_power_w.toFixed(1)),
    estimated_hover_current_a: Number(estHoverCurrentA.toFixed(2)),
    estimated_peak_current_a: Number(estimated_peak_current_a.toFixed(2)),
    estimated_flight_time_hover_min: Number(estimated_flight_time_hover_min.toFixed(1)),
    estimated_flight_time_cruise_min: Number(estimated_flight_time_cruise_min.toFixed(1)),
    endurance_uncertainty_range_min,
    payload_capacity_estimate_g: Number(payload_capacity_estimate_g.toFixed(0)),
    moments_of_inertia_kg_m2: { ixx, iyy, izz },
    compatibility,
    assumptions: [
      `Sea-level ISA air density (${AIR_DENSITY_SEA_LEVEL} kg/m^3) and standard gravity (${gravity} m/s^2).`,
      `Battery usable depth of discharge capped at ${usable_dod_pct}% to preserve LiPo cycle life and reserve landing margin.`,
      `Continuous thrust (~${((continuous_thrust_total_n / Math.max(max_thrust_total_n, 0.01)) * 100).toFixed(0)}% of peak) separated from short-duration peak burst thrust.`,
      `Voltage sag modeled via lumped internal resistance (${(battIrOhm * 1000).toFixed(0)} mOhm) and ESC conversion efficiency (${(escEfficiency * 100).toFixed(0)}%).`,
      'Component figures marked as illustrative engineering assumptions require static thrust-stand characterization before physical flight.',
    ],
    limitations: [
      'Analytical endurance estimates are NOT guaranteed real-world flight times; ambient wind, temperature, battery age, and climb profiles materially reduce actual endurance.',
      'Blade-element aerodynamic interaction (ground effect, coaxial/frame downwash blockage, vortex ring state) is approximated via lumped efficiency factors.',
      'Payload capacity assumes rigid CG alignment near the geometric frame origin.',
    ],
  };
}
