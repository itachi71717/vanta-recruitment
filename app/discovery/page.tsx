"use client";
import { useState, useCallback } from "react";
import {
  Search, ExternalLink, Building2, DollarSign, Globe, Loader2,
  Plus, RefreshCw, Download, Zap, CheckCircle, AlertCircle
} from "lucide-react";

interface Job {
  id: string;
  title: string;
  company: string;
  companyDomain?: string;
  companyUrl?: string;
  salary?: string;
  salaryMin?: number;
  country: string;
  description?: string;
  applyUrl?: string;
  source: string;
  tags?: string[];
}

const KEYWORDS = [
  "appointment setter",
  "cold caller",
  "SDR",
  "BDR",
  "sales development representative",
  "inside sales",
  "outbound sales",
  "lead generation",
  "telemarketer",
  "business development",
  "outbound caller",
  "phone sales",
  "solar appointment setter",
  "real estate caller",
  "insurance appointment setter",
];

const SOURCE_COLORS: Record<string, string> = {
  Jobicy: "bg-blue-100 text-blue-700",
  "Remote OK": "bg-green-100 text-green-700",
  Himalayas: "bg-purple-100 text-purple-700",
  Arbeitnow: "bg-orange-100 text-orange-700",
};

interface BulkResult {
  imported: number;
  skipped: number;
  keywords: number;
  message: string;
  errors?: string[];
}

export default function DiscoveryPage() {
  const [keyword, setKeyword] = useState("appointment setter");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [searched, setSearched] = useState(false);
  const [minSalary, setMinSalary] = useState("");
  const [bulkRunning, setBulkRunning] = useState(false);
  const [bulkResult, setBulkResult] = useState<BulkResult | null>(null);
  const [bulkKeywordCount, setBulkKeywordCount] = useState(10);

  const search = useCallback(async (kw?: string) => {
    setLoading(true);
    setSearched(true);
    setBulkResult(null);
    try {
      const r = await fetch(`/api/jobs/search?q=${encodeURIComponent(kw || keyword)}`);
      const data = await r.json();
      let results: Job[] = data.jobs || [];
      if (minSalary) {
        const min = parseInt(minSalary);
        results = results.filter((j) => !j.salaryMin || j.salaryMin >= min);
      }
      setJobs(results);
    } finally {
      setLoading(false);
    }
  }, [keyword, minSalary]);

  const saveCompany = async (job: Job) => {
    setSaving(job.id);
    try {
      await fetch("/api/companies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: job.company,
          domain: job.companyDomain || "",
          website: job.companyUrl || "",
          country: job.country || "US",
          source: job.source,
          sourceUrl: job.applyUrl || "",
          status: "new",
          tags: job.tags || [],
        }),
      });
      setSaved((p) => new Set([...p, job.id]));
    } finally {
      setSaving(null);
    }
  };

  const saveAll = async () => {
    const savedArr = Array.from(saved);
    const unsaved = jobs.filter(j => !savedArr.includes(j.id) && j.company);
    for (const job of unsaved) await saveCompany(job);
  };

  const bulkImport = async () => {
    setBulkRunning(true);
    setBulkResult(null);
    setSearched(false);
    setJobs([]);
    try {
      const r = await fetch("/api/bulk-import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit: bulkKeywordCount }),
      });
      const data = await r.json();
      setBulkResult(data);
    } catch {
      setBulkResult({ imported: 0, skipped: 0, keywords: 0, message: "Bulk import failed. Check your connection." });
    } finally {
      setBulkRunning(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Job Discovery</h1>
        <p className="text-slate-500 mt-1">
          Search live job boards or run a bulk import to load thousands of actively-hiring companies.
        </p>
      </div>

      {/* Bulk Import Banner */}
      <div className="card p-5 mb-5 border-violet-200 bg-gradient-to-r from-violet-50 to-white">
        <div className="flex items-start gap-4">
          <div className="w-10 h-10 rounded-lg bg-violet-600 flex items-center justify-center flex-shrink-0">
            <Zap size={20} className="text-white" />
          </div>
          <div className="flex-1">
            <h3 className="font-semibold text-slate-900 mb-0.5">Bulk Import — Thousands of Companies at Once</h3>
            <p className="text-sm text-slate-500 mb-3">
              Automatically searches across {KEYWORDS.length}+ job keywords on 4 real job boards, extracts every actively-hiring company
              and what they're paying — and saves them all to your Companies pipeline. No manual work.
            </p>
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <label className="text-sm text-slate-600">Keywords to scan:</label>
                <select
                  value={bulkKeywordCount}
                  onChange={e => setBulkKeywordCount(Number(e.target.value))}
                  className="w-32 py-1.5 text-sm"
                  disabled={bulkRunning}
                >
                  <option value={5}>5 keywords (~150 jobs)</option>
                  <option value={10}>10 keywords (~400 jobs)</option>
                  <option value={15}>15 keywords (~700 jobs)</option>
                  <option value={20}>All 20 keywords (~1,000+ jobs)</option>
                </select>
              </div>
              <button
                onClick={bulkImport}
                disabled={bulkRunning}
                className="btn btn-primary"
              >
                {bulkRunning
                  ? <><Loader2 size={15} className="animate-spin" /> Running bulk import…</>
                  : <><Download size={15} /> Run Bulk Import</>
                }
              </button>
            </div>
            {bulkRunning && (
              <div className="mt-3 text-sm text-violet-700 flex items-center gap-2">
                <Loader2 size={14} className="animate-spin" />
                Fetching from Jobicy, Remote OK, Himalayas & Arbeitnow across {bulkKeywordCount} keywords… this takes 30–60 seconds.
              </div>
            )}
            {bulkResult && (
              <div className={`mt-3 p-3 rounded-lg flex items-start gap-2 text-sm ${bulkResult.imported > 0 ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-800"}`}>
                {bulkResult.imported > 0 ? <CheckCircle size={16} className="flex-shrink-0 mt-0.5" /> : <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />}
                <div>
                  <div className="font-medium">{bulkResult.message}</div>
                  <div className="text-xs mt-0.5 opacity-75">
                    {bulkResult.keywords} keyword searches completed. Go to Companies to view, enrich & contact them.
                  </div>
                  {bulkResult.errors && bulkResult.errors.length > 0 && (
                    <div className="text-xs mt-1 opacity-60">{bulkResult.errors.join(" · ")}</div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Manual search */}
      <div className="card p-5 mb-6">
        <h3 className="font-medium text-slate-900 mb-3">Manual Search</h3>
        <div className="flex gap-3 flex-wrap">
          <div className="relative flex-1 min-w-56">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && search()}
              placeholder="Search keyword…"
              className="pl-9"
            />
          </div>
          <input
            type="number"
            value={minSalary}
            onChange={(e) => setMinSalary(e.target.value)}
            placeholder="Min salary $USD/yr"
            className="w-44"
          />
          <button onClick={() => search()} disabled={loading} className="btn btn-primary">
            {loading ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
            {loading ? "Searching…" : "Search"}
          </button>
        </div>
        <div className="flex gap-2 flex-wrap mt-3">
          <span className="text-xs text-slate-400 self-center">Quick pick:</span>
          {KEYWORDS.slice(0, 10).map((kw) => (
            <button
              key={kw}
              onClick={() => { setKeyword(kw); search(kw); }}
              className={`text-xs px-2.5 py-1 rounded-full border transition-colors ${
                keyword === kw
                  ? "bg-violet-600 text-white border-violet-600"
                  : "border-slate-200 text-slate-600 hover:border-violet-400 hover:text-violet-700"
              }`}
            >
              {kw}
            </button>
          ))}
        </div>
      </div>

      {/* Results */}
      {loading && (
        <div className="text-center py-16 text-slate-400">
          <Loader2 size={32} className="animate-spin mx-auto mb-3" />
          <div>Searching Jobicy, Remote OK, Himalayas & Arbeitnow simultaneously…</div>
        </div>
      )}

      {!loading && searched && jobs.length === 0 && (
        <div className="text-center py-16 text-slate-400">
          <Search size={32} className="mx-auto mb-3 opacity-30" />
          <div>No jobs found. Try a different keyword.</div>
        </div>
      )}

      {!loading && jobs.length > 0 && (
        <>
          <div className="flex items-center justify-between mb-3">
            <div className="text-sm text-slate-500">
              <span className="font-semibold text-slate-900">{jobs.length}</span> jobs across all boards
            </div>
            <div className="flex gap-2">
              <button onClick={saveAll} className="btn btn-secondary btn-sm">
                <Plus size={13} /> Save All to Companies
              </button>
              <button onClick={() => search()} className="btn btn-secondary btn-sm">
                <RefreshCw size={13} /> Refresh
              </button>
            </div>
          </div>

          <div className="card overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-3 text-slate-600 font-medium">Company & Role</th>
                  <th className="text-left px-4 py-3 text-slate-600 font-medium">Salary</th>
                  <th className="text-left px-4 py-3 text-slate-600 font-medium">Source</th>
                  <th className="text-left px-4 py-3 text-slate-600 font-medium">Tags</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {jobs.map((job) => (
                  <tr key={job.id} className="table-row-hover">
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900 leading-tight">{job.title}</div>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <Building2 size={12} className="text-slate-400" />
                        <span className="text-slate-600 font-medium">{job.company}</span>
                        {job.companyDomain && (
                          <>
                            <span className="text-slate-300">·</span>
                            <span className="text-slate-400 text-xs">{job.companyDomain}</span>
                          </>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {job.salary ? (
                        <div className="flex items-center gap-1 text-green-700 font-medium">
                          <DollarSign size={13} />
                          {job.salary}
                        </div>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`badge ${SOURCE_COLORS[job.source] || "bg-slate-100 text-slate-600"}`}>
                        {job.source}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex gap-1 flex-wrap max-w-32">
                        {(job.tags || []).slice(0, 2).map((t) => (
                          <span key={t} className="badge bg-slate-100 text-slate-500">{t}</span>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2 justify-end">
                        {job.applyUrl && (
                          <a href={job.applyUrl} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
                            <ExternalLink size={12} /> View Job
                          </a>
                        )}
                        <button
                          onClick={() => saveCompany(job)}
                          disabled={saving === job.id || saved.has(job.id)}
                          className={`btn btn-sm ${Array.from(saved).includes(job.id) ? "bg-green-50 text-green-700 border border-green-200" : "btn-primary"}`}
                        >
                          {saving === job.id ? <Loader2 size={12} className="animate-spin" /> : Array.from(saved).includes(job.id) ? "✓ Saved" : <><Plus size={12} /> Save</>}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {!searched && !bulkResult && !bulkRunning && (
        <div className="text-center py-20 text-slate-400">
          <Globe size={48} className="mx-auto mb-4 opacity-20" />
          <div className="text-lg font-medium text-slate-500 mb-1">Two ways to find companies</div>
          <div className="text-sm max-w-md mx-auto">
            Use <strong>Bulk Import</strong> above to automatically pull thousands of actively-hiring companies,
            or use <strong>Manual Search</strong> to browse specific keywords.
          </div>
        </div>
      )}
    </div>
  );
}
