"use client";
import { useEffect, useState, useCallback } from "react";
import { Plus, Search, Video, FileText, Star, Loader2, Trash2, X, ChevronDown } from "lucide-react";
import StatusBadge from "@/components/StatusBadge";

interface Candidate {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  whatsapp?: string;
  cvUrl?: string;
  videoUrl?: string;
  skills: string[];
  languages: string[];
  experience?: string;
  rating: number;
  status: string;
  notes?: string;
  createdAt: string;
  _count: { applications: number };
}

const STATUSES = ["available", "in_process", "placed", "unavailable"];

function Stars({ value, onChange }: { value: number; onChange?: (v: number) => void }) {
  return (
    <div className="flex gap-0.5">
      {[1, 2, 3, 4, 5].map((i) => (
        <button
          key={i}
          onClick={() => onChange?.(i)}
          className={`text-lg leading-none transition-colors ${i <= value ? "text-amber-400" : "text-slate-200"} ${onChange ? "hover:text-amber-300 cursor-pointer" : "cursor-default"}`}
        >
          ★
        </button>
      ))}
    </div>
  );
}

function AddCandidateModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    name: "", email: "", phone: "", whatsapp: "",
    cvUrl: "", videoUrl: "", experience: "", notes: "",
    skills: "", languages: "English", rating: 3, status: "available",
  });
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!form.name.trim()) return;
    setSaving(true);
    await fetch("/api/candidates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...form,
        skills: form.skills.split(",").map(s => s.trim()).filter(Boolean),
        languages: form.languages.split(",").map(s => s.trim()).filter(Boolean),
      }),
    });
    setSaving(false);
    onSaved();
    onClose();
  };

  const f = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm(p => ({ ...p, [k]: e.target.value }));

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-5 border-b border-slate-200 sticky top-0 bg-white">
          <h3 className="font-semibold text-slate-900">Add Candidate</h3>
          <button onClick={onClose}><X size={18} className="text-slate-400" /></button>
        </div>
        <div className="p-5 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1 block">Full Name *</label>
              <input value={form.name} onChange={f("name")} placeholder="Thabo Molefe" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1 block">Status</label>
              <select value={form.status} onChange={f("status")}>
                {STATUSES.map(s => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1 block">Email</label>
              <input type="email" value={form.email} onChange={f("email")} placeholder="thabo@email.com" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1 block">Phone / WhatsApp</label>
              <input value={form.phone} onChange={f("phone")} placeholder="+27 82 000 0000" />
            </div>
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 mb-1 block">CV Link (Google Drive, Dropbox, etc.)</label>
            <input value={form.cvUrl} onChange={f("cvUrl")} placeholder="https://drive.google.com/..." />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 mb-1 block">Video Interview Link (YouTube, Loom, etc.)</label>
            <input value={form.videoUrl} onChange={f("videoUrl")} placeholder="https://loom.com/share/..." />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 mb-1 block">Skills (comma-separated)</label>
            <input value={form.skills} onChange={f("skills")} placeholder="Cold calling, Appointment setting, CRM, Dialpad" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1 block">Languages</label>
              <input value={form.languages} onChange={f("languages")} placeholder="English, Afrikaans" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1 block">Experience</label>
              <input value={form.experience} onChange={f("experience")} placeholder="2 years cold calling" />
            </div>
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 mb-2 block">Rating</label>
            <Stars value={form.rating} onChange={v => setForm(p => ({ ...p, rating: v }))} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 mb-1 block">Notes</label>
            <textarea value={form.notes} onChange={f("notes")} rows={2} placeholder="Any notes…" />
          </div>
        </div>
        <div className="p-5 border-t border-slate-200 flex justify-end gap-2 sticky bottom-0 bg-white">
          <button onClick={onClose} className="btn btn-secondary">Cancel</button>
          <button onClick={save} disabled={saving || !form.name.trim()} className="btn btn-primary">
            {saving && <Loader2 size={14} className="animate-spin" />}
            Save Candidate
          </button>
        </div>
      </div>
    </div>
  );
}

export default function CandidatesPage() {
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [showAdd, setShowAdd] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (statusFilter) params.set("status", statusFilter);
    const r = await fetch(`/api/candidates?${params}`);
    setCandidates(await r.json());
    setLoading(false);
  }, [q, statusFilter]);

  useEffect(() => { load(); }, [load]);

  const updateStatus = async (id: string, status: string) => {
    await fetch(`/api/candidates/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    setCandidates(cs => cs.map(c => c.id === id ? { ...c, status } : c));
  };

  const del = async (id: string) => {
    if (!confirm("Delete this candidate?")) return;
    await fetch(`/api/candidates/${id}`, { method: "DELETE" });
    setCandidates(cs => cs.filter(c => c.id !== id));
  };

  const available = candidates.filter(c => c.status === "available").length;
  const placed = candidates.filter(c => c.status === "placed").length;

  return (
    <div className="max-w-7xl mx-auto">
      {showAdd && <AddCandidateModal onClose={() => setShowAdd(false)} onSaved={load} />}

      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Candidates</h1>
          <p className="text-slate-500 mt-0.5 text-sm">
            {candidates.length} total · <span className="text-green-600">{available} available</span> · {placed} placed
          </p>
        </div>
        <button onClick={() => setShowAdd(true)} className="btn btn-primary">
          <Plus size={16} /> Add Candidate
        </button>
      </div>

      {/* Filters */}
      <div className="card p-4 mb-5 flex gap-3 flex-wrap">
        <div className="relative flex-1 min-w-48">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search candidates…" className="pl-9" />
        </div>
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="w-44">
          <option value="">All statuses</option>
          {STATUSES.map(s => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
        </select>
      </div>

      {loading ? (
        <div className="text-center py-16"><Loader2 size={28} className="animate-spin mx-auto text-slate-300" /></div>
      ) : candidates.length === 0 ? (
        <div className="text-center py-16 text-slate-400">
          <Star size={36} className="mx-auto mb-3 opacity-30" />
          <div>No candidates yet. Add your first one above.</div>
        </div>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="text-left px-4 py-3 font-medium text-slate-600">Candidate</th>
                <th className="text-left px-4 py-3 font-medium text-slate-600">Skills</th>
                <th className="text-left px-4 py-3 font-medium text-slate-600">Rating</th>
                <th className="text-left px-4 py-3 font-medium text-slate-600">Status</th>
                <th className="text-left px-4 py-3 font-medium text-slate-600">Applied</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {candidates.map((c) => (
                <tr key={c.id} className="table-row-hover">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900">{c.name}</div>
                    <div className="text-xs text-slate-400 mt-0.5">{c.email}</div>
                    {c.phone && <div className="text-xs text-slate-400">{c.phone}</div>}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-1 flex-wrap max-w-48">
                      {(c.skills || []).slice(0, 3).map((s) => (
                        <span key={s} className="badge bg-violet-50 text-violet-700">{s}</span>
                      ))}
                      {(c.skills || []).length > 3 && (
                        <span className="badge bg-slate-100 text-slate-500">+{c.skills.length - 3}</span>
                      )}
                    </div>
                    {(c.languages || []).length > 0 && (
                      <div className="text-xs text-slate-400 mt-1">{c.languages.join(", ")}</div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <Stars value={c.rating} />
                  </td>
                  <td className="px-4 py-3">
                    <select
                      value={c.status}
                      onChange={e => updateStatus(c.id, e.target.value)}
                      className="w-32 text-xs py-1"
                    >
                      {STATUSES.map(s => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
                    </select>
                  </td>
                  <td className="px-4 py-3 text-slate-500 text-xs">{c._count.applications} roles</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5 justify-end">
                      {c.cvUrl && (
                        <a href={c.cvUrl} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
                          <FileText size={12} /> CV
                        </a>
                      )}
                      {c.videoUrl && (
                        <a href={c.videoUrl} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
                          <Video size={12} /> Video
                        </a>
                      )}
                      <button onClick={() => del(c.id)} className="text-slate-200 hover:text-red-500 transition-colors ml-1">
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
