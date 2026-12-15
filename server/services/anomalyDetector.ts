import type { AIAnalysisResult, AIAnomalyFinding } from '../../src/types/aeronexus.ts';

/**
 * Deterministic Mulberry32 PRNG for 100% reproducible synthetic datasets and Isolation Forest trees.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussianRandom(rand: () => number): number {
  const u1 = Math.max(1e-9, rand());
  const u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * Harmonic number approximation & average path length of unsuccessful search in BST (Liu et al., 2008).
 */
function cFactor(n: number): number {
  if (n <= 1) return 0;
  if (n === 2) return 1;
  const eulerMascheroni = 0.5772156649;
  const h = Math.log(n - 1) + eulerMascheroni;
  return 2 * h - (2 * (n - 1)) / n;
}

interface IsolationNode {
  isLeaf: boolean;
  size: number;
  splitFeature?: number;
  splitValue?: number;
  left?: IsolationNode;
  right?: IsolationNode;
}

function buildIsolationTree(
  data: number[][],
  height: number,
  maxHeight: number,
  rand: () => number
): IsolationNode {
  if (height >= maxHeight || data.length <= 1) {
    return { isLeaf: true, size: data.length };
  }
  const nFeatures = data[0].length;
  const feature = Math.floor(rand() * nFeatures);
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let i = 0; i < data.length; i++) {
    const v = data[i][feature];
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }
  if (maxVal - minVal < 1e-9) {
    return { isLeaf: true, size: data.length };
  }
  const splitValue = minVal + rand() * (maxVal - minVal);
  const leftData: number[][] = [];
  const rightData: number[][] = [];
  for (let i = 0; i < data.length; i++) {
    if (data[i][feature] < splitValue) leftData.push(data[i]);
    else rightData.push(data[i]);
  }
  return {
    isLeaf: false,
    size: data.length,
    splitFeature: feature,
    splitValue,
    left: buildIsolationTree(leftData, height + 1, maxHeight, rand),
    right: buildIsolationTree(rightData, height + 1, maxHeight, rand),
  };
}

function pathLength(point: number[], node: IsolationNode, currentHeight: number): number {
  if (node.isLeaf || node.splitFeature === undefined || node.splitValue === undefined) {
    return currentHeight + cFactor(node.size);
  }
  if (point[node.splitFeature] < node.splitValue) {
    return pathLength(point, node.left!, currentHeight + 1);
  }
  return pathLength(point, node.right!, currentHeight + 1);
}

/**
 * Genuine Isolation Forest (Liu, Ting & Zhou 2008) over standardized feature vectors.
 */
export function fitScoreIsolationForest(
  matrix: number[][],
  nEstimators = 100,
  contamination = 0.08,
  seed = 42
): { scores: number[]; isAnomaly: boolean[]; threshold: number } {
  const n = matrix.length;
  const d = matrix[0].length;
  const rand = mulberry32(seed + 7919);

  // Z-score normalize each feature so voltage, RPM, and degrees have balanced split geometry
  const means = new Array(d).fill(0);
  const stds = new Array(d).fill(1);
  for (let j = 0; j < d; j++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += matrix[i][j];
    means[j] = sum / n;
    let varSum = 0;
    for (let i = 0; i < n; i++) varSum += (matrix[i][j] - means[j]) ** 2;
    stds[j] = Math.max(1e-6, Math.sqrt(varSum / n));
  }
  const scaled = matrix.map((row) => row.map((v, j) => (v - means[j]) / stds[j]));

  const subSampleSize = Math.min(256, n);
  const maxHeight = Math.ceil(Math.log2(Math.max(2, subSampleSize)));
  const trees: IsolationNode[] = [];

  for (let t = 0; t < nEstimators; t++) {
    // Subsample without replacement via Fisher-Yates partial shuffle
    const indices = Array.from({ length: n }, (_, k) => k);
    for (let k = 0; k < subSampleSize; k++) {
      const swapIdx = k + Math.floor(rand() * (n - k));
      const tmp = indices[k];
      indices[k] = indices[swapIdx];
      indices[swapIdx] = tmp;
    }
    const sample = indices.slice(0, subSampleSize).map((idx) => scaled[idx]);
    trees.push(buildIsolationTree(sample, 0, maxHeight, rand));
  }

  const cn = cFactor(subSampleSize);
  const scores = scaled.map((pt) => {
    let totalPath = 0;
    for (let t = 0; t < trees.length; t++) {
      totalPath += pathLength(pt, trees[t], 0);
    }
    const avgPath = totalPath / trees.length;
    return Number(Math.pow(2, -avgPath / Math.max(cn, 1e-6)).toFixed(4));
  });

  const sorted = [...scores].sort((a, b) => b - a);
  const cutoffIdx = Math.max(1, Math.floor(n * contamination)) - 1;
  const threshold = sorted[cutoffIdx];
  const isAnomaly = scores.map((s) => s >= threshold);

  return { scores, isAnomaly, threshold };
}

/**
 * Simple Ridge Linear Regression (closed-form normal equations via Gaussian elimination)
 * to predict electrical power (W) from [altitude_m, velocity_m_s, motor_rpm_avg, current_a].
 */
function fitRidgePowerRegression(
  X: number[][],
  y: number[],
  lambda = 0.01
): { weights: number[]; r2: number; mae: number; rmse: number; predict: (row: number[]) => number } {
  const n = X.length;
  const p = X[0].length + 1; // + intercept
  const Xa = X.map((row) => [1, ...row]);

  // X^T X + lambda * I
  const A: number[][] = Array.from({ length: p }, () => new Array(p).fill(0));
  const b: number[] = new Array(p).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < p; j++) {
      b[j] += Xa[i][j] * y[i];
      for (let k = 0; k < p; k++) {
        A[j][k] += Xa[i][j] * Xa[i][k];
      }
    }
  }
  for (let j = 1; j < p; j++) A[j][j] += lambda;

  // Solve A * w = b via Gaussian elimination with partial pivoting
  const M = A.map((row, idx) => [...row, b[idx]]);
  for (let col = 0; col < p; col++) {
    let maxRow = col;
    for (let r = col + 1; r < p; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[maxRow][col])) maxRow = r;
    }
    [M[col], M[maxRow]] = [M[maxRow], M[col]];
    const pivot = M[col][col] || 1e-9;
    for (let k = col; k <= p; k++) M[col][k] /= pivot;
    for (let r = 0; r < p; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let k = col; k <= p; k++) M[r][k] -= factor * M[col][k];
    }
  }
  const weights = M.map((row) => row[p]);
  const predict = (row: number[]) => weights[0] + row.reduce((acc, v, idx) => acc + v * weights[idx + 1], 0);

  const yMean = y.reduce((a, c) => a + c, 0) / n;
  let ssRes = 0;
  let ssTot = 0;
  let absErr = 0;
  for (let i = 0; i < n; i++) {
    const pred = predict(X[i]);
    const err = y[i] - pred;
    ssRes += err * err;
    ssTot += (y[i] - yMean) ** 2;
    absErr += Math.abs(err);
  }
  const r2 = ssTot > 1e-9 ? 1 - ssRes / ssTot : 1;
  return {
    weights,
    r2: Number(r2.toFixed(4)),
    mae: Number((absErr / n).toFixed(2)),
    rmse: Number(Math.sqrt(ssRes / n).toFixed(2)),
    predict,
  };
}

function computeRocAuc(scores: number[], labels: boolean[]): number {
  const pairs = scores.map((score, i) => ({ score, label: labels[i] })).sort((a, b) => b.score - a.score);
  const totalPos = labels.filter(Boolean).length;
  const totalNeg = labels.length - totalPos;
  if (totalPos === 0 || totalNeg === 0) return 1.0;

  let tp = 0;
  let fp = 0;
  let prevTpr = 0;
  let prevFpr = 0;
  let auc = 0;
  for (const p of pairs) {
    if (p.label) tp++;
    else fp++;
    const tpr = tp / totalPos;
    const fpr = fp / totalNeg;
    auc += ((fpr - prevFpr) * (tpr + prevTpr)) / 2;
    prevTpr = tpr;
    prevFpr = fpr;
  }
  return Number(auc.toFixed(4));
}

export function runAITelemetryAnalysis(options?: {
  seed?: number;
  sampleCount?: number;
  contamination?: number;
  nEstimators?: number;
  nominalVoltageV?: number;
  nominalCurrentA?: number;
}): Omit<AIAnalysisResult, 'id' | 'created_at'> {
  const seed = options?.seed ?? 42;
  const sampleCount = Math.max(80, Math.min(600, options?.sampleCount ?? 240));
  const contamination = Math.max(0.02, Math.min(0.25, options?.contamination ?? 0.08));
  const nEstimators = Math.max(20, Math.min(200, options?.nEstimators ?? 100));
  const vNom = options?.nominalVoltageV ?? 14.8;
  const iNom = options?.nominalCurrentA ?? 15.2;

  const rand = mulberry32(seed);

  // Reproducible synthetic telemetry dataset with injected aerospace fault windows
  const rawRows: Array<{
    t: number;
    voltage_v: number;
    current_a: number;
    battery_pct: number;
    motor_rpm_avg: number;
    motor_rpm_spread: number;
    altitude_m: number;
    velocity_m_s: number;
    roll_deg: number;
    pitch_deg: number;
    yaw_deg: number;
    temp_c: number;
    ground_truth_fault: string;
  }> = [];

  const faultWindows = [
    { start: Math.floor(sampleCount * 0.18), len: 4, type: 'BATTERY_VOLTAGE_SAG' },
    { start: Math.floor(sampleCount * 0.42), len: 5, type: 'MOTOR_RPM_DEVIATION' },
    { start: Math.floor(sampleCount * 0.65), len: 4, type: 'IMU_ATTITUDE_SPIKE' },
    { start: Math.floor(sampleCount * 0.84), len: 5, type: 'ESC_THERMAL_CURRENT_SURGE' },
  ];

  for (let i = 0; i < sampleCount; i++) {
    const frac = i / sampleCount;
    const t = Number((i * 1.0).toFixed(1));
    const battery_pct = Number(Math.max(18, 98 - frac * 52 + gaussianRandom(rand) * 0.25).toFixed(1));
    let voltage_v = vNom * (1.07 - 0.13 * frac) + gaussianRandom(rand) * 0.06;
    let current_a = iNom + Math.sin(frac * Math.PI * 6) * 1.4 + gaussianRandom(rand) * 0.45;
    let motor_rpm_avg = 6400 + Math.sin(frac * Math.PI * 6) * 280 + gaussianRandom(rand) * 65;
    let motor_rpm_spread = Math.abs(45 + gaussianRandom(rand) * 18);
    let altitude_m = 16 + Math.sin(frac * Math.PI * 3) * 4.5 + gaussianRandom(rand) * 0.18;
    let velocity_m_s = 3.2 + Math.cos(frac * Math.PI * 4) * 1.1 + gaussianRandom(rand) * 0.15;
    let roll_deg = Math.sin(frac * Math.PI * 5) * 4.2 + gaussianRandom(rand) * 0.7;
    let pitch_deg = Math.cos(frac * Math.PI * 4) * 5.0 + gaussianRandom(rand) * 0.7;
    const yaw_deg = ((i * 2.4) % 360) - 180;
    let temp_c = 34 + frac * 11 + gaussianRandom(rand) * 0.5;
    let ground_truth_fault = 'NOMINAL';

    for (const fw of faultWindows) {
      if (i >= fw.start && i < fw.start + fw.len) {
        ground_truth_fault = fw.type;
        if (fw.type === 'BATTERY_VOLTAGE_SAG') {
          voltage_v -= 2.35;
          current_a += 5.8;
        } else if (fw.type === 'MOTOR_RPM_DEVIATION') {
          motor_rpm_spread += 980;
          motor_rpm_avg -= 650;
          roll_deg += 9.5;
        } else if (fw.type === 'IMU_ATTITUDE_SPIKE') {
          roll_deg += 21.0;
          pitch_deg -= 18.5;
          altitude_m -= 2.6;
        } else if (fw.type === 'ESC_THERMAL_CURRENT_SURGE') {
          temp_c += 26.5;
          current_a += 13.5;
          voltage_v -= 1.25;
        }
      }
    }

    rawRows.push({
      t,
      voltage_v: Number(voltage_v.toFixed(2)),
      current_a: Number(current_a.toFixed(2)),
      battery_pct,
      motor_rpm_avg: Math.round(motor_rpm_avg),
      motor_rpm_spread: Math.round(motor_rpm_spread),
      altitude_m: Number(altitude_m.toFixed(2)),
      velocity_m_s: Number(velocity_m_s.toFixed(2)),
      roll_deg: Number(roll_deg.toFixed(2)),
      pitch_deg: Number(pitch_deg.toFixed(2)),
      yaw_deg: Number(yaw_deg.toFixed(1)),
      temp_c: Number(temp_c.toFixed(1)),
      ground_truth_fault,
    });
  }

  const featureMatrix = rawRows.map((r) => [
    r.voltage_v,
    r.current_a,
    r.battery_pct,
    r.motor_rpm_avg,
    r.motor_rpm_spread,
    r.altitude_m,
    r.velocity_m_s,
    Math.abs(r.roll_deg),
    Math.abs(r.pitch_deg),
    r.temp_c,
  ]);

  const { scores, isAnomaly } = fitScoreIsolationForest(featureMatrix, nEstimators, contamination, seed);

  // Evaluation metrics against synthetic ground-truth fault labels
  const gtLabels = rawRows.map((r) => r.ground_truth_fault !== 'NOMINAL');
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (let i = 0; i < rawRows.length; i++) {
    if (isAnomaly[i] && gtLabels[i]) tp++;
    else if (isAnomaly[i] && !gtLabels[i]) fp++;
    else if (!isAnomaly[i] && gtLabels[i]) fn++;
    else tn++;
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const rocAuc = computeRocAuc(scores, gtLabels);

  // Regression model for electrical power estimation on nominal flight samples
  const nominalRows = rawRows.filter((_, idx) => !isAnomaly[idx]);
  const regX = nominalRows.map((r) => [
    r.altitude_m,
    r.velocity_m_s,
    r.motor_rpm_avg / 1000,
    r.current_a,
    r.battery_pct,
  ]);
  const regY = nominalRows.map((r) => r.voltage_v * r.current_a);
  const reg = fitRidgePowerRegression(regX, regY);
  const predictedHoverPowerW = Number(reg.predict([15, 0.2, 6.4, iNom, 80]).toFixed(1));

  // Classify each detected anomaly by dominant Z-score deviation
  const findings: AIAnomalyFinding[] = [];
  rawRows.forEach((r, idx) => {
    if (!isAnomaly[idx]) return;
    let classification = 'Multi-Variable Telemetry Outlier';
    let affected_variable = 'Composite Flight Vector';
    let suggested_inspection = 'Inspect flight log window and verify ESC, power bus, and IMU sensor synchronization.';
    let severity: AIAnomalyFinding['severity'] = scores[idx] > 0.68 ? 'CRITICAL' : scores[idx] > 0.6 ? 'HIGH' : 'MEDIUM';

    if (r.temp_c > 54 && r.current_a > iNom + 7) {
      classification = 'ESC / Propulsion Thermal-Current Surge';
      affected_variable = 'Temperature & Bus Current';
      suggested_inspection = 'Inspect ESC MOSFET heatsink, motor winding resistance, and propeller mechanical binding.';
      severity = 'CRITICAL';
    } else if (r.motor_rpm_spread > 300) {
      classification = 'Motor RPM Asymmetry / Thrust Deviation';
      affected_variable = 'Motor RPM Spread';
      suggested_inspection = 'Perform static thrust-stand balance check; inspect motor bearings and ESC calibration.';
      severity = 'HIGH';
    } else if (Math.abs(r.roll_deg) > 15 || Math.abs(r.pitch_deg) > 15) {
      classification = 'IMU Attitude Estimation Excursion';
      affected_variable = 'Roll / Pitch Attitude';
      suggested_inspection = 'Check IMU vibration isolation mounts, accelerometer calibration, and magnetic interference.';
      severity = 'HIGH';
    } else if (r.voltage_v < vNom * 0.88) {
      classification = 'Abnormal Battery Voltage Sag';
      affected_variable = 'Battery Bus Voltage';
      suggested_inspection = 'Measure LiPo per-cell internal resistance (IR) and verify XT60 connector contact resistance.';
      severity = 'CRITICAL';
    } else if (scores[idx] < 0.56) {
      severity = 'LOW';
    }

    findings.push({
      index: idx,
      timestamp_s: r.t,
      anomaly_score: scores[idx],
      is_anomaly: true,
      classification,
      severity,
      affected_variable,
      measurements: {
        voltage_v: r.voltage_v,
        current_a: r.current_a,
        motor_rpm_spread: r.motor_rpm_spread,
        roll_deg: r.roll_deg,
        pitch_deg: r.pitch_deg,
        temp_c: r.temp_c,
      },
      suggested_inspection,
    });
  });

  const dataset_preview = rawRows.map((r, idx) => ({
    ...r,
    anomaly_score: scores[idx],
    is_anomaly: isAnomaly[idx],
  }));

  return {
    dataset_seed: seed,
    sample_count: sampleCount,
    contamination,
    n_estimators: nEstimators,
    detected_anomalies: findings.length,
    evaluation_metrics: {
      precision: Number(precision.toFixed(3)),
      recall: Number(recall.toFixed(3)),
      f1_score: Number(f1.toFixed(3)),
      roc_auc: rocAuc,
      true_positives: tp,
      false_positives: fp,
      true_negatives: tn,
      false_negatives: fn,
    },
    regression_performance: {
      r2_score: reg.r2,
      mae_w: reg.mae,
      rmse_w: reg.rmse,
      predicted_hover_power_w: predictedHoverPowerW,
    },
    subsystem_summaries: {
      battery_health: `Detected ${findings.filter((f) => f.affected_variable.includes('Voltage')).length} voltage-sag excursion(s) on synthetic ${vNom.toFixed(1)} V bus.`,
      motor_deviation: `Identified ${findings.filter((f) => f.affected_variable.includes('RPM')).length} inter-motor RPM spread anomaly event(s) exceeding 300 RPM.`,
      sensor_integrity: `Flagged ${findings.filter((f) => f.affected_variable.includes('Roll')).length} attitude/IMU spike event(s) for vibration & bias review.`,
      flight_behaviour: `Power regression R^2 = ${reg.r2.toFixed(3)} (MAE ${reg.mae} W); estimated nominal hover power ${predictedHoverPowerW} W.`,
    },
    findings,
    dataset_preview,
    disclaimer:
      'Synthetic telemetry research benchmark (reproducible seed). Unsupervised Isolation Forest flags statistical deviations only and does NOT guarantee flight safety or predict all mechanical/electrical failures.',
  };
}
