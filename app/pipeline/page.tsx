"use client";
import { useEffect, useState, useCallback } from "react";
import { Plus, Loader2, Video, FileText, DollarSign, X } from "lucide-react";
import StatusBadge from "@/components/StatusBadge";

interface Application {
  id: string;
  status: string;
  submittedAt: string;
  placedAt?: string;
  fee?: number;
  candidatePay?: number;
  notes?: string;
  candidate: { id: string; name: string; email?: string; videoUrl?: string; rating: number };
  job: {
    id: string;
    title: string;
    salary?: string;
    company?: { id: string; name: string; country: string };
  };
}

interface Candidate { id: string; name: string; status: string }
interface Job { id: string; title: string; companyId?: string; company?: { name: string } }

const PIPELINE_STATUSES = ["submitted", "screening", "interview", "offer", "placed", "rejected"];

const LANE_LABELS: Record<string, string> = {
  submitted: "Submitted",
  screening: "Screening",
  interview: "Interview",
  offer: "Offer",
  placed: "Placed ✓",
  rejected: "Rejected",
};

function PlaceModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [form, setForm] = useState({ candidateId: "", jobId: "", fee: "", candidatePay: "", notes: "" });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch("/api/candidates?status=available").then(r => r.json()).then(setCandidates);
    // Reuse companies endpoint for jobs (we'll fetch all jobs separately)
    fetch("/api/pipeline").then(r => r.json()).then((apps: Application[]) => {
      // Extract unique jobs from existing applications — in a real app, /api/jobs
    });
  }, []);

  const save = async () => {
    if (!form.candidateId || !form.jobId) return;
    setSaving(true);
    await fetch("/api/pipeline", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        candidateId: form.candidateId,
        jobId: form.jobId,
        fee: form.fee ? parseFloat(form.fee) : null,
        candidatePay: form.candidatePay ? parseFloat(form.candidatePay) : null,
        notes: form.notes,
        status: "submitted",
      }),
    });
    setSaving(false);
    onSaved();
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md">
        <div className="flex items-center justify-between p-5 border-b border-slate-200">
          <h3 className="font-semibold text-slate-900">Submit Candidate to Role</h3>
          <button onClick={onClose}><X size={18} className="text-slate-400" /></button>
        </div>
        <div className="p-5 space-y-3">
          <div>
            <label className="text-xs font-medium text-slate-600 mb-1 block">Candidate *</label>
            <select value={form.candidateId} onChange={e => setForm(p => ({ ...p, candidateId: e.target.value }))}>
              <option value="">Select candidate…</option>
              {candidates.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 mb-1 block">Job ID (from your database)</label>
            <input value={form.jobId} onChange={e => setForm(p => ({ ...p, jobId: e.target.value }))} placeholder="Paste job ID" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1 block">Your fee (USD)</label>
              <input type="number" value={form.fee} onChange={e => setForm(p => ({ ...p, fee: e.target.value }))} placeholder="2500" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1 block">Candidate pay (USD/mo)</label>
              <input type="number" value={form.candidatePay} onChange={e => setForm(p => ({ ...p, candidatePay: e.target.value }))} placeholder="1200" />
            </div>
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 mb-1 block">Notes</label>
            <textarea value={form.notes} onChange={e => setForm(p => ({ ...p, notes: e.target.value }))} rows={2} />
          </div>
        </div>
        <div className="p-5 border-t border-slate-200 flex justify-end gap-2">
          <button onClick={onClose} className="btn btn-secondary">Cancel</button>
          <button onClick={save} disabled={saving || !form.candidateId} className="btn btn-primary">
            {saving && <Loader2 size={14} className="animate-spin" />}
            Submit
          </button>
        </div>
      </div>
    </div>
  );
}

export default function PipelinePage() {
  const [applications, setApplications] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const r = await fetch("/api/pipeline");
    setApplications(await r.json());
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const updateStatus = async (id: string, status: string) => {
    await fetch("/api/pipeline", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, status }),
    });
    setApplications(apps => apps.map(a => a.id === id ? { ...a, status } : a));
  };

  const byStatus = PIPELINE_STATUSES.map(s => ({
    status: s,
    apps: applications.filter(a => a.status === s),
  }));

  const totalRevenue = applications.filter(a => a.status === "placed").reduce((sum, a) => sum + (a.fee || 0), 0);

  return (
    <div className="max-w-full">
      {showAdd && <PlaceModal onClose={() => setShowAdd(false)} onSaved={load} />}

      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Pipeline</h1>
          <p className="text-slate-500 mt-0.5 text-sm">
            {applications.length} submissions · ${totalRevenue.toLocaleString()} revenue
          </p>
        </div>
        <button onClick={() => setShowAdd(true)} className="btn btn-primary">
          <Plus size={16} /> Submit Candidate
        </button>
      </div>

      {loading ? (
        <div className="text-center py-16"><Loader2 size={28} className="animate-spin mx-auto text-slate-300" /></div>
      ) : (
        <div className="overflow-x-auto pb-4">
          <div className="flex gap-4 min-w-max">
            {byStatus.map(({ status, apps }) => (
              <div key={status} className="w-72 flex-shrink-0">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <StatusBadge status={status} />
                    <span className="text-sm text-slate-500">{apps.length}</span>
                  </div>
                  {status === "placed" && apps.length > 0 && (
                    <span className="text-xs text-green-600 font-medium">
                      ${apps.reduce((s, a) => s + (a.fee || 0), 0).toLocaleString()}
                    </span>
                  )}
                </div>
                <div className="space-y-2">
                  {apps.map((app) => (
                    <div key={app.id} className="card p-3">
                      <div className="font-medium text-slate-900 text-sm leading-tight">{app.candidate.name}</div>
                      <div className="text-xs text-slate-500 mt-0.5">{app.job.title}</div>
                      {app.job.company && (
                        <div className="text-xs text-violet-600 mt-0.5">{app.job.company.name}</div>
                      )}
                      {app.fee && (
                        <div className="flex items-center gap-1 text-green-600 text-xs mt-1">
                          <DollarSign size={11} />
                          <span>Fee: ${app.fee.toLocaleString()}</span>
                        </div>
                      )}
                      <div className="flex items-center gap-1.5 mt-2">
                        {app.candidate.videoUrl && (
                          <a href={app.candidate.videoUrl} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm py-1 px-2 text-xs">
                            <Video size={11} /> Video
                          </a>
                        )}
                        <select
                          value={app.status}
                          onChange={e => updateStatus(app.id, e.target.value)}
                          className="text-xs py-1 flex-1"
                        >
                          {PIPELINE_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
                        </select>
                      </div>
                    </div>
                  ))}
                  {apps.length === 0 && (
                    <div className="text-center py-6 text-slate-300 text-xs border border-dashed border-slate-200 rounded-lg">
                      Empty
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
