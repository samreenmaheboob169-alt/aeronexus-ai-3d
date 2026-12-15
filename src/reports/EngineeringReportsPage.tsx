import { useEffect, useState } from 'react';
import { FileText, Download, Trash2 } from 'lucide-react';
import { api } from '../services/api';
import type {
  DroneDesignRecord,
  EngineeringReportMeta,
  MissionRecord,
  PIDConfigurationRecord,
} from '../types/aeronexus';

interface Props {
  activeDesignId: number;
}

export function EngineeringReportsPage({ activeDesignId }: Props) {
  const [reports, setReports] = useState<EngineeringReportMeta[]>([]);
  const [designs, setDesigns] = useState<DroneDesignRecord[]>([]);
  const [missions, setMissions] = useState<MissionRecord[]>([]);
  const [pids, setPids] = useState<PIDConfigurationRecord[]>([]);

  const [title, setTitle] = useState('AeroNexus Comprehensive Quadcopter Engineering Report');
  const [designId, setDesignId] = useState(activeDesignId);
  const [missionId, setMissionId] = useState<number>(1);
  const [pidId, setPidId] = useState<number>(1);
  const [generating, setGenerating] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadAll = async () => {
    const [rList, dList, mList, pList] = await Promise.all([
      api.listReports(),
      api.listDrones(),
      api.listMissions(),
      api.listPidConfigs(),
    ]);
    setReports(rList);
    setDesigns(dList);
    setMissions(mList);
    setPids(pList);
    if (mList.length > 0) setMissionId(mList[0].id);
    if (pList.length > 0) setPidId(pList[0].id);
  };

  useEffect(() => {
    setDesignId(activeDesignId);
    loadAll().catch(() => {});
  }, [activeDesignId]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    setFeedback(null);
    try {
      const created = await api.generateReport({
        title,
        design_id: designId,
        mission_id: missionId,
        pid_config_id: pidId,
      });
      setReports((prev) => [created, ...prev]);
      setFeedback(`Generated 14-section aerospace PDF report "${created.file_name}".`);
    } catch (err) {
      setFeedback(`Generation error: ${(err as Error).message}`);
    } finally {
      setGenerating(false);
    }
  };

  const handleDelete = async (id: number) => {
    await api.deleteReport(id);
    setReports((prev) => prev.filter((r) => r.id !== id));
  };

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1440px] mx-auto">
      <div className="pb-4 border-b border-[#1C2B45]">
        <h1 className="text-xl font-semibold text-slate-100">Professional Engineering PDF Reports</h1>
        <p className="text-xs text-slate-400 mt-0.5">
          Compile timestamped 14-section aerospace engineering documents directly from live SQLite &amp; solver state
        </p>
      </div>

      {/* Report Builder Form */}
      <form onSubmit={handleGenerate} className="aero-panel rounded-lg p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-100">Compile New 14-Section Engineering Report</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <label className="block lg:col-span-2">
            <span className="text-slate-400">Report Title</span>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 w-full bg-[#070B14] border border-[#1C2B45] rounded px-3 py-2 text-slate-100"
            />
          </label>
          <label className="block">
            <span className="text-slate-400">Drone Configuration</span>
            <select
              value={designId}
              onChange={(e) => setDesignId(Number(e.target.value))}
              className="mt-1 w-full bg-[#070B14] border border-[#1C2B45] rounded px-2.5 py-2 text-slate-100"
            >
              {designs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-slate-400">PID Profile &amp; Mission</span>
            <div className="grid grid-cols-2 gap-1.5 mt-1">
              <select
                value={pidId}
                onChange={(e) => setPidId(Number(e.target.value))}
                className="bg-[#070B14] border border-[#1C2B45] rounded px-2 py-2 text-slate-100"
              >
                {pids.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name.slice(0, 16)}
                  </option>
                ))}
              </select>
              <select
                value={missionId}
                onChange={(e) => setMissionId(Number(e.target.value))}
                className="bg-[#070B14] border border-[#1C2B45] rounded px-2 py-2 text-slate-100"
              >
                {missions.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name.slice(0, 16)}
                  </option>
                ))}
              </select>
            </div>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-[#17243B]">
          <p className="text-[11px] text-slate-400">
            Includes: Overview · Architecture · Components · Weight · Thrust · Battery · Endurance · 6-DoF Dynamics · Simulation · PID · AI Anomaly · Mission · Limitations · Future Scope
          </p>
          <button
            type="submit"
            disabled={generating}
            className="flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-950 bg-cyan-400 rounded-md hover:bg-cyan-300 transition-colors whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            {generating ? 'Compiling PDF...' : 'Generate PDF Report'}
          </button>
        </div>
      </form>

      {feedback && (
        <div className="text-xs text-cyan-300 bg-[#0D1424] border border-cyan-500/30 px-3.5 py-2 rounded-md">
          {feedback}
        </div>
      )}

      {/* Saved Reports Archive */}
      <div className="aero-panel rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#1C2B45]">
          <h2 className="text-sm font-semibold text-slate-100">Generated Report Archive (SQLite)</h2>
        </div>
        {reports.length === 0 ? (
          <p className="p-6 text-xs text-slate-400">
            No engineering PDF reports generated yet. Use the form above to compile and download your first report.
          </p>
        ) : (
          <div className="divide-y divide-[#17243B]">
            {reports.map((rep) => {
              let sum: Record<string, unknown> = {};
              try {
                sum = JSON.parse(rep.summary_json || '{}');
              } catch {
                // ignore
              }
              return (
                <div
                  key={rep.id}
                  className="px-5 py-4 flex flex-wrap items-center justify-between gap-4 hover:bg-[#111A2E]/60 transition-colors"
                >
                  <div>
                    <p className="text-sm font-medium text-slate-100">{rep.title}</p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-1 font-mono tabular-nums">
                      <span className="font-sans text-cyan-300">{rep.design_name}</span>
                      <span>·</span>
                      <span>AUW {String(sum.takeoff_mass_g ?? '—')} g</span>
                      <span>·</span>
                      <span>TWR {String(sum.twr_peak ?? '—')}:1</span>
                      <span>·</span>
                      <span>Est {String(sum.est_hover_min ?? '—')} min</span>
                      <span>·</span>
                      <span>{rep.created_at}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      href={`/api/reports/${rep.id}/download`}
                      download
                      className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-950 bg-cyan-400 rounded hover:bg-cyan-300 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download PDF
                    </a>
                    <button
                      type="button"
                      onClick={() => handleDelete(rep.id)}
                      className="p-1.5 text-slate-500 hover:text-rose-400 transition-colors"
                      title="Delete report"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
