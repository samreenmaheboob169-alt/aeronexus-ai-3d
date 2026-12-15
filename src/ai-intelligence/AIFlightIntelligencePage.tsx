import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  BatteryCharging,
  Cpu,
  Gauge,
  Radio,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { api } from '../services/api';
import type { AIAnalysisResult } from '../types/aeronexus';

interface Props {
  activeDesignId: number;
}

type SeverityFilter = 'ALL' | 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export function AIFlightIntelligencePage({ activeDesignId }: Props) {
  const [seed, setSeed] = useState(42);
  const [sampleCount, setSampleCount] = useState(240);
  const [contamination, setContamination] = useState(0.08);
  const [nEstimators, setNEstimators] = useState(100);
  const [analysis, setAnalysis] = useState<AIAnalysisResult | null>(null);
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('ALL');
  const [running, setRunning] = useState(false);

  const runModel = async () => {
    setRunning(true);
    try {
      const res = await api.runAiAnalysis({
        design_id: activeDesignId,
        seed,
        sample_count: sampleCount,
        contamination,
        n_estimators: nEstimators,
      });
      setAnalysis(res);
    } finally {
      setRunning(false);
    }
  };

  useEffect(() => {
    api
      .listAiAnalyses()
      .then((list) => {
        if (list.length > 0) setAnalysis(list[0]);
        else runModel();
      })
      .catch(() => runModel());
  }, [activeDesignId]);

  const chartSeries = useMemo(
    () =>
      analysis?.dataset_preview.map((row) => ({
        ...row,
        power_est_w: Number((row.voltage_v * row.current_a).toFixed(1)),
        anomaly_marker: row.is_anomaly ? row.anomaly_score : null,
      })) ?? [],
    [analysis]
  );

  const severityCounts = useMemo(() => {
    const counts = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
    if (!analysis) return counts;
    for (const f of analysis.findings) {
      counts[f.severity] += 1;
    }
    return counts;
  }, [analysis]);

  const filteredFindings = useMemo(() => {
    if (!analysis) return [];
    if (severityFilter === 'ALL') return analysis.findings;
    return analysis.findings.filter((f) => f.severity === severityFilter);
  }, [analysis, severityFilter]);

  const uniqueRecommendations = useMemo(() => {
    if (!analysis) return [];
    const seen = new Set<string>();
    const list: Array<{ classification: string; severity: string; recommendation: string }> = [];
    for (const f of analysis.findings) {
      const key = `${f.classification}|${f.suggested_inspection}`;
      if (!seen.has(key)) {
        seen.add(key);
        list.push({
          classification: f.classification,
          severity: f.severity,
          recommendation: f.suggested_inspection,
        });
      }
      if (list.length >= 4) break;
    }
    return list;
  }, [analysis]);

  return (
    <div className="p-4 lg:p-6 space-y-5 max-w-[1600px] mx-auto">
      {/* Header & Pipeline Execution */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-[#168BFF]/25">
        <div>
          <h1 className="text-xl font-semibold text-white">AI Flight Intelligence &amp; Diagnostics</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Unsupervised Isolation Forest anomaly detection + Ridge electrical power regression on reproducible UAV telemetry
          </p>
        </div>
        <button
          type="button"
          onClick={runModel}
          disabled={running}
          className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-gradient-to-r from-[#00E5FF] to-[#168BFF] rounded-md hover:brightness-110 transition-all disabled:opacity-60"
        >
          <Cpu className="w-3.5 h-3.5" />
          {running ? 'Fitting Isolation Forest...' : 'Train & Evaluate ML Pipeline'}
        </button>
      </div>

      {/* AI System Status & Hyperparameter Bar */}
      <div className="aero-panel rounded-xl p-4 grid grid-cols-2 md:grid-cols-6 gap-4 items-end text-xs">
        <div className="col-span-2 flex items-center gap-3 bg-[#070B16] border border-[#1C2E4A] rounded-lg px-3.5 py-2.5">
          <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
          <div>
            <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 block">
              AI Pipeline Status
            </span>
            <span className="font-mono text-xs text-emerald-400 font-semibold">
              {running ? 'TRAINING ENSEMBLE...' : 'ONLINE · ISOLATION FOREST + RIDGE'}
            </span>
          </div>
        </div>

        <label className="block">
          <span className="text-[11px] text-slate-400">Dataset Seed</span>
          <input
            type="number"
            value={seed}
            onChange={(e) => setSeed(Number(e.target.value))}
            className="mt-1 w-full bg-[#070B16] border border-[#1C2E4A] rounded px-2.5 py-1.5 font-mono text-slate-100"
          />
        </label>
        <label className="block">
          <span className="text-[11px] text-slate-400">Samples (N)</span>
          <input
            type="number"
            min={100}
            max={500}
            step={20}
            value={sampleCount}
            onChange={(e) => setSampleCount(Number(e.target.value))}
            className="mt-1 w-full bg-[#070B16] border border-[#1C2E4A] rounded px-2.5 py-1.5 font-mono text-slate-100"
          />
        </label>
        <label className="block">
          <span className="text-[11px] text-slate-400">Contamination</span>
          <input
            type="number"
            min={0.03}
            max={0.2}
            step={0.01}
            value={contamination}
            onChange={(e) => setContamination(Number(e.target.value))}
            className="mt-1 w-full bg-[#070B16] border border-[#1C2E4A] rounded px-2.5 py-1.5 font-mono text-slate-100"
          />
        </label>
        <label className="block">
          <span className="text-[11px] text-slate-400">Trees (Estimators)</span>
          <input
            type="number"
            min={30}
            max={200}
            step={10}
            value={nEstimators}
            onChange={(e) => setNEstimators(Number(e.target.value))}
            className="mt-1 w-full bg-[#070B16] border border-[#1C2E4A] rounded px-2.5 py-1.5 font-mono text-slate-100"
          />
        </label>
      </div>

      {analysis && (
        <>
          {/* Evaluation KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 font-mono tabular-nums">
            <div className="aero-panel rounded-xl p-4">
              <span className="text-[10px] font-sans uppercase tracking-wider text-slate-400 block">
                Precision / Recall
              </span>
              <span className="text-xl font-semibold text-[#00E5FF] mt-1 block">
                {(analysis.evaluation_metrics.precision * 100).toFixed(1)}% /{' '}
                {(analysis.evaluation_metrics.recall * 100).toFixed(1)}%
              </span>
              <span className="text-[10px] text-slate-400">
                TP {analysis.evaluation_metrics.true_positives} · FP {analysis.evaluation_metrics.false_positives} · FN {analysis.evaluation_metrics.false_negatives}
              </span>
            </div>
            <div className="aero-panel rounded-xl p-4">
              <span className="text-[10px] font-sans uppercase tracking-wider text-slate-400 block">
                F1 Score
              </span>
              <span className="text-xl font-semibold text-white mt-1 block">
                {analysis.evaluation_metrics.f1_score.toFixed(3)}
              </span>
              <span className="text-[10px] text-slate-400">Harmonic benchmark accuracy</span>
            </div>
            <div className="aero-panel rounded-xl p-4">
              <span className="text-[10px] font-sans uppercase tracking-wider text-slate-400 block">
                ROC-AUC
              </span>
              <span className="text-xl font-semibold text-emerald-400 mt-1 block">
                {analysis.evaluation_metrics.roc_auc.toFixed(3)}
              </span>
              <span className="text-[10px] text-slate-400">Anomaly ranking separability</span>
            </div>
            <div className="aero-panel rounded-xl p-4">
              <span className="text-[10px] font-sans uppercase tracking-wider text-slate-400 block">
                Power Regression R²
              </span>
              <span className="text-xl font-semibold text-[#168BFF] mt-1 block">
                {analysis.regression_performance.r2_score.toFixed(3)}
              </span>
              <span className="text-[10px] text-slate-400">
                MAE {analysis.regression_performance.mae_w} W · RMSE {analysis.regression_performance.rmse_w} W
              </span>
            </div>
            <div className="aero-panel rounded-xl p-4">
              <span className="text-[10px] font-sans uppercase tracking-wider text-slate-400 block">
                Severity Breakdown
              </span>
              <div className="flex items-center gap-2 mt-1.5 text-xs">
                <span className="text-rose-400 font-semibold">{severityCounts.CRITICAL} CRIT</span>
                <span className="text-amber-400 font-semibold">{severityCounts.HIGH} HIGH</span>
                <span className="text-cyan-300">{severityCounts.MEDIUM + severityCounts.LOW} OTHER</span>
              </div>
              <span className="text-[10px] text-slate-400 mt-1 block">
                {analysis.detected_anomalies} / {analysis.sample_count} flagged frames
              </span>
            </div>
          </div>

          {/* 4 Subsystem Health Analysis Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            {[
              {
                title: 'Battery Health Analysis',
                body: analysis.subsystem_summaries.battery_health,
                icon: BatteryCharging,
                accent: 'text-emerald-400',
              },
              {
                title: 'Motor Performance Analysis',
                body: analysis.subsystem_summaries.motor_deviation,
                icon: Gauge,
                accent: 'text-[#00E5FF]',
              },
              {
                title: 'Sensor & IMU Integrity',
                body: analysis.subsystem_summaries.sensor_integrity,
                icon: Radio,
                accent: 'text-[#168BFF]',
              },
              {
                title: 'Flight Stability Observations',
                body: analysis.subsystem_summaries.flight_behaviour,
                icon: Activity,
                accent: 'text-amber-400',
              },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <div key={card.title} className="aero-panel rounded-xl p-4 space-y-2">
                  <div className="flex items-center gap-2">
                    <Icon className={`w-4 h-4 ${card.accent}`} />
                    <p className="font-semibold text-slate-100">{card.title}</p>
                  </div>
                  <p className="text-slate-400 leading-relaxed">{card.body}</p>
                </div>
              );
            })}
          </div>

          {/* Dual Interactive Visualizations */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 aero-panel rounded-xl p-5">
              <h2 className="text-sm font-semibold text-white mb-1">
                Isolation Forest Anomaly Score Timeline
              </h2>
              <p className="text-xs text-slate-400 mb-3">
                Continuous outlier score (0.0 nominal → 1.0 severe fault) with flagged frames highlighted
              </p>
              <div className="h-[250px]">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={chartSeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#182742" />
                    <XAxis dataKey="t" stroke="#7E95B5" fontSize={11} unit="s" />
                    <YAxis domain={[0.3, 0.9]} stroke="#7E95B5" fontSize={11} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0A1121',
                        border: '1px solid rgba(22,139,255,0.4)',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Line
                      type="monotone"
                      dataKey="anomaly_score"
                      name="Isolation Score"
                      stroke="#00E5FF"
                      dot={false}
                      strokeWidth={2}
                    />
                    <Scatter dataKey="anomaly_marker" name="Detected Anomaly" fill="#F43F5E" />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-5 aero-panel rounded-xl p-5">
              <h2 className="text-sm font-semibold text-white mb-1">
                Bus Power &amp; Motor RPM Spread Telemetry
              </h2>
              <p className="text-xs text-slate-400 mb-3">
                Electrical load (W) vs rotor imbalance spread (RPM) across analyzed telemetry stream
              </p>
              <div className="h-[250px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartSeries}>
                    <defs>
                      <linearGradient id="aiPowerGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#168BFF" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#168BFF" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#182742" />
                    <XAxis dataKey="t" stroke="#7E95B5" fontSize={11} unit="s" />
                    <YAxis yAxisId="left" stroke="#168BFF" fontSize={11} unit="W" />
                    <YAxis yAxisId="right" orientation="right" stroke="#F59E0B" fontSize={11} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0A1121',
                        border: '1px solid rgba(22,139,255,0.4)',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Area
                      yAxisId="left"
                      type="monotone"
                      dataKey="power_est_w"
                      name="Bus Power (W)"
                      stroke="#168BFF"
                      fill="url(#aiPowerGrad)"
                      strokeWidth={1.8}
                      dot={false}
                    />
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="motor_rpm_spread"
                      name="RPM Spread"
                      stroke="#F59E0B"
                      strokeWidth={1.6}
                      dot={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* AI Engineering Recommendations */}
          {uniqueRecommendations.length > 0 && (
            <div className="aero-panel rounded-xl p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Wrench className="w-4 h-4 text-[#00E5FF]" />
                <h2 className="text-sm font-semibold text-white">AI Engineering Recommendations</h2>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {uniqueRecommendations.map((rec, idx) => (
                  <div
                    key={idx}
                    className="bg-[#070B16] border border-[#1C2E4A] rounded-lg p-3.5 flex items-start gap-3"
                  >
                    <AlertTriangle
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        rec.severity === 'CRITICAL'
                          ? 'text-rose-400'
                          : rec.severity === 'HIGH'
                          ? 'text-amber-400'
                          : 'text-[#00E5FF]'
                      }`}
                    />
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-100">{rec.classification}</span>
                        <span className="font-mono text-[10px] text-slate-400">({rec.severity})</span>
                      </div>
                      <p className="text-slate-400 mt-1 leading-relaxed">{rec.recommendation}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Filterable Anomaly Findings Table */}
          <div className="aero-panel rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#168BFF]/25 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-white">Detected Anomalies &amp; Inspection Log</h2>
                <span className="text-[11px] font-mono text-slate-400">
                  Seed #{analysis.dataset_seed} · {filteredFindings.length} displayed
                </span>
              </div>
              <div className="flex items-center gap-1">
                {(['ALL', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((sev) => (
                  <button
                    key={sev}
                    type="button"
                    onClick={() => setSeverityFilter(sev)}
                    className={`px-2.5 py-1 rounded text-[11px] font-mono transition-colors ${
                      severityFilter === sev
                        ? 'bg-[#168BFF]/25 text-[#00E5FF] border border-[#00E5FF]/40'
                        : 'text-slate-400 hover:text-slate-200 border border-[#1C2E4A]'
                    }`}
                  >
                    {sev}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto max-h-[340px]">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1C2E4A] bg-[#0A1121] text-slate-400">
                    <th className="py-2.5 px-4 font-medium">Time</th>
                    <th className="py-2.5 px-3 font-medium">Score</th>
                    <th className="py-2.5 px-3 font-medium">Severity</th>
                    <th className="py-2.5 px-3 font-medium">Classification</th>
                    <th className="py-2.5 px-3 font-medium">Variable</th>
                    <th className="py-2.5 px-4 font-medium">Suggested Engineering Inspection</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#17243B]">
                  {filteredFindings.map((f) => (
                    <tr key={f.index} className="hover:bg-[#101C34]/70">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-200">T+{f.timestamp_s}s</td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-[#00E5FF]">{f.anomaly_score.toFixed(3)}</td>
                      <td
                        className={`py-2.5 px-3 font-mono font-semibold ${
                          f.severity === 'CRITICAL'
                            ? 'text-rose-400'
                            : f.severity === 'HIGH'
                            ? 'text-amber-400'
                            : 'text-slate-300'
                        }`}
                      >
                        {f.severity}
                      </td>
                      <td className="py-2.5 px-3 text-slate-100 font-medium">{f.classification}</td>
                      <td className="py-2.5 px-3 text-slate-300">{f.affected_variable}</td>
                      <td className="py-2.5 px-4 text-slate-400">{f.suggested_inspection}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <p className="text-xs text-amber-400/90 aero-panel-subtle rounded-lg px-4 py-3">
            Research Disclaimer: {analysis.disclaimer}
          </p>
        </>
      )}
    </div>
  );
}
