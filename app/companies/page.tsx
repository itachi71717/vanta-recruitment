"use client";
import { useEffect, useState, useCallback } from "react";
import {
  Search, Plus, ExternalLink, Mail, Phone, Globe,
  Loader2, Trash2, X, Sparkles, AlertCircle, CheckCircle, MessageSquare
} from "lucide-react";
import StatusBadge from "@/components/StatusBadge";
import Link from "next/link";

interface Company {
  id: string;
  name: string;
  domain?: string;
  website?: string;
  country: string;
  email?: string;
  phone?: string;
  whatsapp?: string;
  status: string;
  source?: string;
  sourceUrl?: string;
  notes?: string;
  createdAt: string;
  _count: { jobs: number; outreaches: number };
}

const STATUSES = ["new", "contacted", "replied", "meeting", "deal", "no_response"];
const COUNTRIES = ["US", "UK", "AU", "CA", "International"];

function AddCompanyModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    name: "", domain: "", website: "", email: "", phone: "", whatsapp: "",
    country: "US", status: "new", notes: "",
  });
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!form.name.trim()) return;
    setSaving(true);
    await fetch("/api/companies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    setSaving(false);
    onSaved();
    onClose();
  };

  const f = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm(p => ({ ...p, [k]: e.target.value }));

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg">
        <div className="flex items-center justify-between p-5 border-b border-slate-200">
          <h3 className="font-semibold text-slate-900">Add Company</h3>
          <button onClick={onClose}><X size={18} className="text-slate-400" /></button>
        </div>
        <div className="p-5 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1 block">Company Name *</label>
              <input value={form.name} onChange={f("name")} placeholder="Acme Corp" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1 block">Country</label>
              <select value={form.country} onChange={f("country")}>
                {COUNTRIES.map(c => <option key={c}>{c}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1 block">Domain</label>
              <input value={form.domain} onChange={f("domain")} placeholder="acme.com" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1 block">Website</label>
              <input value={form.website} onChange={f("website")} placeholder="https://acme.com" />
            </div>
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 mb-1 block">Email</label>
            <input type="email" value={form.email} onChange={f("email")} placeholder="hiring@acme.com" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1 block">Phone / WhatsApp</label>
              <input value={form.phone} onChange={f("phone")} placeholder="+1 555 000 0000" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1 block">WhatsApp (if different)</label>
              <input value={form.whatsapp} onChange={f("whatsapp")} placeholder="+1 555 000 0000" />
            </div>
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 mb-1 block">What they do / Notes</label>
            <textarea value={form.notes} onChange={f("notes")} rows={2} placeholder="SaaS company selling CRM software…" />
          </div>
        </div>
        <div className="p-5 border-t border-slate-200 flex justify-end gap-2">
          <button onClick={onClose} className="btn btn-secondary">Cancel</button>
          <button onClick={save} disabled={saving || !form.name.trim()} className="btn btn-primary">
            {saving && <Loader2 size={14} className="animate-spin" />}
            Save Company
          </button>
        </div>
      </div>
    </div>
  );
}

export default function CompaniesPage() {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [findingEmail, setFindingEmail] = useState<string | null>(null);
  const [enrichingId, setEnrichingId] = useState<string | null>(null);
  const [enrichingAll, setEnrichingAll] = useState(false);
  const [enrichAllResult, setEnrichAllResult] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (statusFilter) params.set("status", statusFilter);
    const r = await fetch(`/api/companies?${params}`);
    setCompanies(await r.json());
    setLoading(false);
  }, [q, statusFilter]);

  useEffect(() => { load(); }, [load]);

  const updateStatus = async (id: string, status: string) => {
    await fetch(`/api/companies/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    setCompanies(cs => cs.map(c => c.id === id ? { ...c, status } : c));
  };

  const findEmail = async (company: Company) => {
    if (!company.domain) {
      return alert("No domain available. Please add a domain for this company first (e.g. acme.com).");
    }
    setFindingEmail(company.id);
    const r = await fetch("/api/find-contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId: company.id, domain: company.domain }),
    });
    const data = await r.json();
    if (data.email) {
      setCompanies(cs => cs.map(c => c.id === company.id ? { ...c, email: data.email } : c));
    } else {
      alert(data.error || "No email found. Try adding a Hunter.io API key in Settings.");
    }
    setFindingEmail(null);
  };

  const enrich = async (company: Company) => {
    setEnrichingId(company.id);
    const r = await fetch("/api/enrich", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId: company.id }),
    });
    const data = await r.json();
    if (data.enriched) {
      await load();
    } else {
      alert(data.error || "Could not enrich. Add Apollo/Clearbit/Hunter keys in Settings.");
    }
    setEnrichingId(null);
  };

  const enrichAll = async () => {
    setEnrichingAll(true);
    setEnrichAllResult(null);
    const r = await fetch("/api/enrich");
    const data = await r.json();
    if (data.error) {
      setEnrichAllResult(`⚠ ${data.error}`);
    } else {
      setEnrichAllResult(`✓ Enriched ${data.enriched} companies with emails, phones & descriptions.`);
      await load();
    }
    setEnrichingAll(false);
  };

  const del = async (id: string) => {
    if (!confirm("Delete this company?")) return;
    await fetch(`/api/companies/${id}`, { method: "DELETE" });
    setCompanies(cs => cs.filter(c => c.id !== id));
  };

  const noEmail = companies.filter(c => !c.email).length;
  const noPhone = companies.filter(c => !c.phone).length;

  return (
    <div className="max-w-7xl mx-auto">
      {showAdd && <AddCompanyModal onClose={() => setShowAdd(false)} onSaved={load} />}

      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Companies</h1>
          <p className="text-slate-500 mt-0.5 text-sm">
            {companies.length} total ·{" "}
            <span className={noEmail > 0 ? "text-amber-600" : "text-green-600"}>
              {noEmail} missing email
            </span> ·{" "}
            <span className={noPhone > 0 ? "text-amber-600" : "text-green-600"}>
              {noPhone} missing phone
            </span>
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={enrichAll}
            disabled={enrichingAll || companies.length === 0}
            className="btn btn-secondary"
            title="Auto-find emails, phones & company descriptions for all companies missing data"
          >
            {enrichingAll ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} className="text-violet-500" />}
            {enrichingAll ? "Enriching…" : "Enrich All"}
          </button>
          <button onClick={() => setShowAdd(true)} className="btn btn-primary">
            <Plus size={16} /> Add Company
          </button>
        </div>
      </div>

      {enrichAllResult && (
        <div className={`mb-4 p-3 rounded-lg text-sm flex items-center gap-2 ${enrichAllResult.startsWith("✓") ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-800"}`}>
          {enrichAllResult.startsWith("✓") ? <CheckCircle size={15} /> : <AlertCircle size={15} />}
          {enrichAllResult}
        </div>
      )}

      {/* Filters */}
      <div className="card p-4 mb-5 flex gap-3 flex-wrap">
        <div className="relative flex-1 min-w-48">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search companies…" className="pl-9" />
        </div>
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="w-44">
          <option value="">All statuses</option>
          {STATUSES.map(s => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
        </select>
      </div>

      {loading ? (
        <div className="text-center py-16"><Loader2 size={28} className="animate-spin mx-auto text-slate-300" /></div>
      ) : companies.length === 0 ? (
        <div className="text-center py-16 text-slate-400">
          <Globe size={36} className="mx-auto mb-3 opacity-30" />
          <div className="mb-2">No companies yet.</div>
          <div className="text-sm">Go to <strong>Job Discovery → Bulk Import</strong> to load thousands at once.</div>
        </div>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="text-left px-4 py-3 font-medium text-slate-600">Company</th>
                <th className="text-left px-4 py-3 font-medium text-slate-600">What They Do</th>
                <th className="text-left px-4 py-3 font-medium text-slate-600">Contact</th>
                <th className="text-left px-4 py-3 font-medium text-slate-600">Status</th>
                <th className="text-left px-4 py-3 font-medium text-slate-600">Outreach</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {companies.map((c) => (
                <tr key={c.id} className="table-row-hover">
                  <td className="px-4 py-3 max-w-[180px]">
                    <div className="font-medium text-slate-900 truncate">{c.name}</div>
                    <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                      <span className="badge bg-slate-100 text-slate-500 text-xs">{c.country}</span>
                      {c.domain && (
                        <a href={`https://${c.domain}`} target="_blank" rel="noreferrer" className="text-slate-400 hover:text-slate-600 flex items-center gap-1 text-xs">
                          <Globe size={11} />{c.domain}
                        </a>
                      )}
                    </div>
                    {c.sourceUrl && (
                      <a href={c.sourceUrl} target="_blank" rel="noreferrer" className="text-xs text-violet-500 hover:text-violet-700 flex items-center gap-0.5 mt-0.5">
                        <ExternalLink size={10} /> View job posting
                      </a>
                    )}
                  </td>
                  <td className="px-4 py-3 max-w-[220px]">
                    {c.notes ? (
                      <div className="text-xs text-slate-500 line-clamp-2">{c.notes}</div>
                    ) : (
                      <span className="text-slate-300 text-xs italic">Not enriched yet</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {c.email ? (
                      <div className="flex items-center gap-1.5 text-slate-700">
                        <Mail size={13} className="text-green-500 flex-shrink-0" />
                        <span className="text-xs truncate max-w-[140px]">{c.email}</span>
                      </div>
                    ) : (
                      <button
                        onClick={() => findEmail(c)}
                        disabled={findingEmail === c.id}
                        className="text-xs text-violet-600 hover:text-violet-800 flex items-center gap-1 group"
                      >
                        {findingEmail === c.id ? <Loader2 size={12} className="animate-spin" /> : <Mail size={12} className="group-hover:scale-110 transition-transform" />}
                        {findingEmail === c.id ? "Finding…" : "Find email"}
                      </button>
                    )}
                    {(c.phone || c.whatsapp) && (
                      <div className="flex items-center gap-1 mt-1 text-xs text-slate-500">
                        <Phone size={11} className="text-green-500" />
                        {c.phone || c.whatsapp}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <select
                      value={c.status}
                      onChange={e => updateStatus(c.id, e.target.value)}
                      className="w-36 text-xs py-1"
                    >
                      {STATUSES.map(s => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
                    </select>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500">{c._count.outreaches} sent</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5 justify-end flex-wrap">
                      <button
                        onClick={() => enrich(c)}
                        disabled={enrichingId === c.id}
                        className="btn btn-secondary btn-sm"
                        title="Auto-find email, phone & description for this company"
                      >
                        {enrichingId === c.id ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} className="text-violet-500" />}
                        Enrich
                      </button>
                      <Link
                        href={`/outreach?companyId=${c.id}&company=${encodeURIComponent(c.name)}&email=${encodeURIComponent(c.email || "")}`}
                        className="btn btn-secondary btn-sm"
                      >
                        <Mail size={11} /> Outreach
                      </Link>
                      <button onClick={() => del(c.id)} className="text-slate-200 hover:text-red-500 transition-colors">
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
