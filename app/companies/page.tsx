"use client";
import { useEffect, useState, useCallback, useRef } from "react";
import {
  Search, Plus, ExternalLink, Mail, Phone, Globe, Loader2,
  Trash2, X, Sparkles, AlertCircle, CheckCircle, User, Linkedin,
  MessageCircle, StopCircle, Rocket, ChevronDown, ChevronUp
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
  linkedinUrl?: string;
  status: string;
  source?: string;
  sourceUrl?: string;
  notes?: string;
  createdAt: string;
  _count: { jobs: number; outreaches: number };
}

const STATUSES = ["new", "contacted", "replied", "meeting", "deal", "no_response"];
const COUNTRIES = ["US", "UK", "AU", "CA", "International"];

// Parse decision maker info out of notes field
function parseContact(notes: string | undefined): { name: string | null; title: string | null; email: string | null; guesses: string[] } {
  if (!notes) return { name: null, title: null, email: null, guesses: [] };

  // Look for "CONTACT: Name — Title"
  const contactMatch = notes.match(/CONTACT:\s*([^|—\n]+?)(?:\s*—\s*([^|,\n]+))?(?:\s*\||$)/);
  const name = contactMatch ? contactMatch[1].trim() : null;
  const title = contactMatch?.[2]?.trim() || null;

  // Look for decision maker patterns
  const dmMatch = notes.match(/(?:DMs?:|Decision makers?:)\s*([^|]+?)(?:\s*\||$)/i);

  // Look for "try: email1, email2" guesses
  const tryMatch = notes.match(/try:\s*([^\|]+)/i);
  const guesses = tryMatch ? tryMatch[1].split(",").map(e => e.trim()).filter(e => e.includes("@")).slice(0, 4) : [];

  // Look for Apollo/Hunter direct email
  const hunterMatch = notes.match(/Hunter:[^<]*<([^>]+)>/);
  const apolloMatch = notes.match(/Apollo:[^\n]*/);

  let dmName = null, dmTitle = null;
  if (dmMatch) {
    const dmPart = dmMatch[1];
    const dmPersonMatch = dmPart.match(/([A-Z][a-z]+ [A-Z][a-z]+)\s*\[([^\]]+)\]/);
    if (dmPersonMatch) { dmName = dmPersonMatch[1]; dmTitle = dmPersonMatch[2]; }
  }

  return {
    name: name || dmName,
    title: title || dmTitle,
    email: hunterMatch?.[1] || null,
    guesses,
  };
}

function AddCompanyModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ name: "", domain: "", email: "", phone: "", country: "US", notes: "" });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!form.name.trim()) return;
    setSaving(true);
    await fetch("/api/companies", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
    setSaving(false); onSaved(); onClose();
  };
  const f = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm(p => ({ ...p, [k]: e.target.value }));
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg">
        <div className="flex items-center justify-between p-5 border-b">
          <h3 className="font-semibold text-slate-900">Add Company</h3>
          <button onClick={onClose}><X size={18} className="text-slate-400" /></button>
        </div>
        <div className="p-5 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div><label className="text-xs font-medium text-slate-600 mb-1 block">Company Name *</label><input value={form.name} onChange={f("name")} placeholder="Acme Corp" /></div>
            <div><label className="text-xs font-medium text-slate-600 mb-1 block">Country</label><select value={form.country} onChange={f("country")}>{COUNTRIES.map(c => <option key={c}>{c}</option>)}</select></div>
          </div>
          <div><label className="text-xs font-medium text-slate-600 mb-1 block">Domain (e.g. acme.com)</label><input value={form.domain} onChange={f("domain")} placeholder="acme.com" /></div>
          <div><label className="text-xs font-medium text-slate-600 mb-1 block">Email</label><input type="email" value={form.email} onChange={f("email")} placeholder="hiring@acme.com" /></div>
          <div><label className="text-xs font-medium text-slate-600 mb-1 block">Phone / WhatsApp</label><input value={form.phone} onChange={f("phone")} placeholder="+1 555 000 0000" /></div>
          <div><label className="text-xs font-medium text-slate-600 mb-1 block">Notes</label><textarea value={form.notes} onChange={f("notes")} rows={2} /></div>
        </div>
        <div className="p-5 border-t flex justify-end gap-2">
          <button onClick={onClose} className="btn btn-secondary">Cancel</button>
          <button onClick={save} disabled={saving || !form.name.trim()} className="btn btn-primary">{saving && <Loader2 size={14} className="animate-spin" />} Save</button>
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
  const [countryFilter, setCountryFilter] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [enrichingId, setEnrichingId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  // Deep-find running state
  const [finding, setFinding] = useState(false);
  const [findProgress, setFindProgress] = useState({ processed: 0, found: 0, remaining: 0 });
  const stopRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (statusFilter) params.set("status", statusFilter);
    if (countryFilter) params.set("country", countryFilter);
    params.set("limit", "500");
    const r = await fetch(`/api/companies?${params}`);
    setCompanies(await r.json());
    setLoading(false);
  }, [q, statusFilter, countryFilter]);

  useEffect(() => { load(); }, [load]);

  const updateStatus = async (id: string, status: string) => {
    await fetch(`/api/companies/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
    setCompanies(cs => cs.map(c => c.id === id ? { ...c, status } : c));
  };

  const enrichOne = async (company: Company) => {
    setEnrichingId(company.id);
    const r = await fetch("/api/find-contacts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ companyId: company.id }) });
    await r.json();
    await load();
    setEnrichingId(null);
  };

  // Run find-contacts on all companies in a loop
  const findAllContacts = async () => {
    setFinding(true);
    stopRef.current = false;
    setFindProgress({ processed: 0, found: 0, remaining: 0 });
    let offset = 0;
    let totalProcessed = 0;
    let totalFound = 0;

    for (let i = 0; i < 1000; i++) {
      if (stopRef.current) break;
      try {
        const r = await fetch(`/api/find-contacts?offset=${offset}`);
        const data = await r.json();
        totalProcessed += data.processed || 0;
        totalFound += data.found || 0;
        setFindProgress({ processed: totalProcessed, found: totalFound, remaining: data.remaining || 0 });
        if (data.done || data.remaining === 0) break;
        offset = data.nextOffset || offset + 3;
        // Reload every 15 companies to show results
        if (totalProcessed % 15 === 0) await load();
      } catch { break; }
    }
    await load();
    setFinding(false);
  };

  const del = async (id: string) => {
    if (!confirm("Delete this company?")) return;
    await fetch(`/api/companies/${id}`, { method: "DELETE" });
    setCompanies(cs => cs.filter(c => c.id !== id));
  };

  const toggleExpand = (id: string) => setExpanded(e => { const n = new Set(e); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const withContact = companies.filter(c => c.email || c.notes?.includes("CONTACT:")).length;
  const withEmail = companies.filter(c => c.email).length;
  const withPhone = companies.filter(c => c.phone).length;

  return (
    <div className="max-w-7xl mx-auto">
      {showAdd && <AddCompanyModal onClose={() => setShowAdd(false)} onSaved={load} />}

      <div className="flex items-start justify-between mb-5 gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Companies</h1>
          <div className="flex gap-3 mt-1 text-sm flex-wrap">
            <span className="text-slate-500">{companies.length} total</span>
            <span className="text-green-600">{withEmail} with email</span>
            <span className="text-blue-600">{withPhone} with phone</span>
            <span className="text-violet-600">{withContact} with contact found</span>
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          {finding ? (
            <button onClick={() => { stopRef.current = true; }} className="btn btn-secondary flex items-center gap-1.5">
              <StopCircle size={14} /> Stop Finding
            </button>
          ) : (
            <button onClick={findAllContacts} className="btn bg-orange-500 hover:bg-orange-600 text-white flex items-center gap-1.5">
              <Rocket size={14} /> Find ALL Contacts
            </button>
          )}
          <button onClick={() => setShowAdd(true)} className="btn btn-secondary">
            <Plus size={15} /> Add
          </button>
        </div>
      </div>

      {/* Find contacts progress */}
      {finding && (
        <div className="card p-4 mb-4 bg-orange-50 border-orange-200">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-medium text-orange-800 flex items-center gap-1.5">
              <Loader2 size={14} className="animate-spin" /> Finding hiring managers, HR directors, and recruiters…
            </span>
            <span className="text-xs text-orange-600">{findProgress.processed} processed · {findProgress.found} with contacts · {findProgress.remaining} remaining</span>
          </div>
          <div className="h-1.5 bg-orange-100 rounded-full overflow-hidden">
            <div className="h-full bg-orange-400 rounded-full transition-all" style={{ width: `${findProgress.remaining > 0 ? Math.min(99, (findProgress.processed / (findProgress.processed + findProgress.remaining)) * 100) : 100}%` }} />
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="card p-3 mb-4 flex gap-2 flex-wrap">
        <div className="relative flex-1 min-w-48">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search companies or contacts…" className="pl-9 py-1.5 text-sm" />
        </div>
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="w-36 text-sm py-1.5">
          <option value="">All statuses</option>
          {STATUSES.map(s => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
        </select>
        <select value={countryFilter} onChange={e => setCountryFilter(e.target.value)} className="w-28 text-sm py-1.5">
          <option value="">All countries</option>
          {COUNTRIES.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      {loading ? (
        <div className="text-center py-16"><Loader2 size={28} className="animate-spin mx-auto text-slate-300" /></div>
      ) : companies.length === 0 ? (
        <div className="text-center py-16 text-slate-400">
          <Globe size={36} className="mx-auto mb-3 opacity-30" />
          <div className="mb-1">No companies yet.</div>
          <div className="text-sm">Go to <strong>Job Discovery → Auto-Run Everything</strong> to load thousands.</div>
        </div>
      ) : (
        <div className="space-y-2">
          {companies.map((c) => {
            const contact = parseContact(c.notes);
            const isExpanded = expanded.has(c.id);
            const hasRealContact = !!(c.email || contact.name);

            return (
              <div key={c.id} className={`card border ${hasRealContact ? "border-green-200 bg-green-50/30" : "border-slate-200"} overflow-hidden`}>
                <div className="p-4">
                  <div className="flex items-start gap-4 flex-wrap">
                    {/* Company info */}
                    <div className="flex-1 min-w-48">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-slate-900">{c.name}</span>
                        <span className="text-xs bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded">{c.country}</span>
                        {c.source && <span className="text-xs text-slate-400">{c.source}</span>}
                      </div>
                      <div className="flex items-center gap-3 mt-0.5 flex-wrap">
                        {c.domain && (
                          <a href={`https://${c.domain}`} target="_blank" rel="noreferrer" className="text-xs text-slate-400 hover:text-slate-600 flex items-center gap-0.5">
                            <Globe size={10} /> {c.domain}
                          </a>
                        )}
                        {c.sourceUrl && (
                          <a href={c.sourceUrl} target="_blank" rel="noreferrer" className="text-xs text-violet-500 hover:text-violet-700 flex items-center gap-0.5">
                            <ExternalLink size={10} /> Active job posting
                          </a>
                        )}
                        {c.linkedinUrl && (
                          <a href={c.linkedinUrl} target="_blank" rel="noreferrer" className="text-xs text-blue-500 hover:text-blue-700 flex items-center gap-0.5">
                            <Linkedin size={10} /> LinkedIn
                          </a>
                        )}
                      </div>
                    </div>

                    {/* THE CONTACT PERSON — most important column */}
                    <div className="flex-1 min-w-56">
                      {contact.name ? (
                        <div className="flex items-start gap-2">
                          <div className="w-7 h-7 rounded-full bg-violet-100 flex items-center justify-center flex-shrink-0 mt-0.5">
                            <User size={13} className="text-violet-600" />
                          </div>
                          <div>
                            <div className="font-medium text-slate-900 text-sm">{contact.name}</div>
                            {contact.title && <div className="text-xs text-violet-600 font-medium">{contact.title}</div>}
                          </div>
                        </div>
                      ) : c.email ? (
                        <div className="flex items-center gap-1.5">
                          <div className="w-7 h-7 rounded-full bg-green-100 flex items-center justify-center flex-shrink-0">
                            <Mail size={12} className="text-green-600" />
                          </div>
                          <span className="text-xs text-slate-500 italic">Contact found</span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <div className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center flex-shrink-0">
                            <User size={12} className="text-slate-400" />
                          </div>
                          <span className="text-xs text-slate-400 italic">No contact yet</span>
                        </div>
                      )}

                      {/* Email */}
                      <div className="mt-2 space-y-1">
                        {c.email ? (
                          <a href={`mailto:${c.email}`} className="flex items-center gap-1.5 text-xs text-slate-700 hover:text-violet-700 group">
                            <Mail size={11} className="text-green-500 flex-shrink-0" />
                            <span className="font-medium">{c.email}</span>
                          </a>
                        ) : contact.guesses.length > 0 ? (
                          <div className="text-xs text-slate-400">
                            <span className="text-amber-600 font-medium">Try: </span>
                            {contact.guesses.slice(0, 2).join(" · ")}
                          </div>
                        ) : null}
                        {(c.phone || c.whatsapp) && (
                          <div className="flex items-center gap-3">
                            <a href={`tel:${c.phone || c.whatsapp}`} className="flex items-center gap-1 text-xs text-slate-600 hover:text-green-600">
                              <Phone size={10} className="text-green-500" /> {c.phone || c.whatsapp}
                            </a>
                            {(c.whatsapp || c.phone) && (
                              <a href={`https://wa.me/${(c.whatsapp || c.phone || "").replace(/\D/g, "")}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs text-green-600 hover:text-green-800">
                                <MessageCircle size={10} /> WhatsApp
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Status + actions */}
                    <div className="flex flex-col gap-2 items-end flex-shrink-0">
                      <select value={c.status} onChange={e => updateStatus(c.id, e.target.value)} className="w-36 text-xs py-1">
                        {STATUSES.map(s => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
                      </select>
                      <div className="flex items-center gap-1.5">
                        <button onClick={() => enrichOne(c)} disabled={enrichingId === c.id} className="btn btn-secondary btn-sm" title="Deep-search for this company's recruiter">
                          {enrichingId === c.id ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} className="text-orange-500" />}
                          Find Contact
                        </button>
                        <Link href={`/outreach?companyId=${c.id}&company=${encodeURIComponent(c.name)}&email=${encodeURIComponent(c.email || contact.guesses[0] || "")}`} className="btn btn-secondary btn-sm">
                          <Mail size={11} /> Email
                        </Link>
                        <button onClick={() => toggleExpand(c.id)} className="btn btn-secondary btn-sm">
                          {isExpanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                        </button>
                        <button onClick={() => del(c.id)} className="text-slate-200 hover:text-red-400 transition-colors ml-1">
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Expanded notes */}
                  {isExpanded && c.notes && (
                    <div className="mt-3 pt-3 border-t border-slate-100">
                      <div className="text-xs text-slate-500 leading-relaxed whitespace-pre-wrap break-words">{c.notes}</div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
