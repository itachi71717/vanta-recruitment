"use client";
import { useState, useCallback, useRef } from "react";
import {
  Search, ExternalLink, Building2, DollarSign, Globe, Loader2,
  Plus, Download, Zap, CheckCircle, AlertCircle, Rocket, StopCircle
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

// Keywords defined in lib/keywords.ts — duplicated here for client-side use
const ALL_KEYWORDS = [
  "appointment setter","appointment setting","cold caller","cold calling",
  "SDR","BDR","sales development representative","inside sales",
  "outbound sales","telemarketer","lead generation","business development",
  "sales representative","account executive","outbound calling",
  "phone sales","remote sales","solar sales","real estate cold caller",
  "insurance sales","mortgage sales","SaaS sales","tech sales",
  "virtual assistant sales","customer success",
  "outbound caller","sales caller","appointment scheduler","b2b sales",
  "real estate cold calling","solar appointment setter",
  "insurance appointment setter","mortgage caller","tech sales SDR",
  "SaaS sales development","outbound prospecting","remote sales rep",
  "account executive remote","phone closer","high ticket sales",
  "commission sales remote","b2b cold email",
];

const SOURCE_COLORS: Record<string, string> = {
  Jobicy: "bg-blue-100 text-blue-700",
  "Remote OK": "bg-green-100 text-green-700",
  Himalayas: "bg-purple-100 text-purple-700",
  Arbeitnow: "bg-orange-100 text-orange-700",
  Remotive: "bg-pink-100 text-pink-700",
  "We Work Remotely": "bg-teal-100 text-teal-700",
};

export default function DiscoveryPage() {
  const [keyword, setKeyword] = useState("appointment setter");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [searched, setSearched] = useState(false);
  const [minSalary, setMinSalary] = useState("");

  // Auto-run state
  const [autoRunning, setAutoRunning] = useState(false);
  const [autoPhase, setAutoPhase] = useState<"idle" | "importing" | "enriching" | "decision-makers" | "done">("idle");
  const [currentKeyword, setCurrentKeyword] = useState("");
  const [importProgress, setImportProgress] = useState({ done: 0, total: 0, imported: 0, companyTotal: 0 });
  const [enrichProgress, setEnrichProgress] = useState({ enriched: 0, remaining: 0 });
  const [dmProgress, setDmProgress] = useState({ found: 0, remaining: 0 });
  const stopRef = useRef(false);

  // Bulk import state (manual)
  const [bulkRunning, setBulkRunning] = useState(false);
  const [bulkKeywordCount, setBulkKeywordCount] = useState(10);
  const [bulkResult, setBulkResult] = useState<{ imported: number; message: string } | null>(null);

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
          name: job.company, domain: job.companyDomain || "",
          website: job.companyUrl || "", country: job.country || "US",
          source: job.source, sourceUrl: job.applyUrl || "",
          status: "new", tags: job.tags || [],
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

  // AUTO-RUN: loop through every keyword one by one, then enrich in batches
  const autoRun = async () => {
    setAutoRunning(true);
    stopRef.current = false;
    setAutoPhase("importing");
    setImportProgress({ done: 0, total: ALL_KEYWORDS.length, imported: 0, companyTotal: 0 });

    let totalImported = 0;

    // Phase 1: import one keyword at a time
    for (let i = 0; i < ALL_KEYWORDS.length; i++) {
      if (stopRef.current) break;
      const kw = ALL_KEYWORDS[i];
      setCurrentKeyword(kw);
      try {
        const r = await fetch("/api/bulk-import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ keyword: kw }),
        });
        const data = await r.json();
        totalImported += data.imported || 0;
        setImportProgress({ done: i + 1, total: ALL_KEYWORDS.length, imported: totalImported, companyTotal: data.total || 0 });
      } catch {
        // skip failed keyword, continue
      }
    }

    if (stopRef.current) { setAutoRunning(false); setAutoPhase("idle"); return; }

    // Phase 2: enrich contacts in batches of 5
    setAutoPhase("enriching");
    setCurrentKeyword("");
    let offset = 0;
    let totalEnriched = 0;

    for (let attempt = 0; attempt < 200; attempt++) {
      if (stopRef.current) break;
      try {
        const r = await fetch(`/api/enrich?offset=${offset}`);
        const data = await r.json();
        totalEnriched += data.enriched || 0;
        setEnrichProgress({ enriched: totalEnriched, remaining: data.remaining || 0 });
        if (data.done || data.remaining === 0) break;
        offset = data.nextOffset || offset + 5;
      } catch {
        break;
      }
    }

    // Phase 3: find decision makers (HR, talent, CEO) at every company
    setAutoPhase("decision-makers");
    let dmOffset = 0;
    let totalDm = 0;

    for (let attempt = 0; attempt < 500; attempt++) {
      if (stopRef.current) break;
      try {
        const r = await fetch(`/api/find-decision-makers?offset=${dmOffset}`);
        const data = await r.json();
        totalDm += data.withDm || 0;
        setDmProgress({ found: totalDm, remaining: data.remaining || 0 });
        if (data.done || data.remaining === 0) break;
        dmOffset = data.nextOffset || dmOffset + 4;
      } catch {
        break;
      }
    }

    setAutoPhase("done");
    setAutoRunning(false);
  };

  const stopAutoRun = () => { stopRef.current = true; };

  // Manual bulk import (1 keyword at a time)
  const bulkImport = async () => {
    setBulkRunning(true);
    setBulkResult(null);
    const keywords = ALL_KEYWORDS.slice(0, bulkKeywordCount);
    let totalImported = 0;
    for (const kw of keywords) {
      try {
        const r = await fetch("/api/bulk-import", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ keyword: kw }),
        });
        const data = await r.json();
        totalImported += data.imported || 0;
      } catch { /* continue */ }
    }
    setBulkResult({ imported: totalImported, message: `Imported ${totalImported} new companies across ${keywords.length} keywords.` });
    setBulkRunning(false);
  };

  return (
    <div className="max-w-6xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Job Discovery</h1>
        <p className="text-slate-500 mt-1">Pull thousands of actively-hiring remote companies with verified contact details.</p>
      </div>

      {/* AUTO-RUN EVERYTHING */}
      <div className="card p-5 mb-5 border-2 border-green-300 bg-gradient-to-r from-green-50 to-white">
        <div className="flex items-start gap-4">
          <div className="w-10 h-10 rounded-lg bg-green-600 flex items-center justify-center flex-shrink-0">
            <Rocket size={20} className="text-white" />
          </div>
          <div className="flex-1">
            <h3 className="font-semibold text-slate-900 mb-0.5">🚀 Auto-Run Everything</h3>
            <p className="text-sm text-slate-500 mb-3">
              Runs all {ALL_KEYWORDS.length} keywords across 6 job boards (US, UK, Australia),
              saves every actively-hiring remote company with salary ranges, then
              automatically scrapes each company website for real email addresses and phone numbers.
              No API keys needed. Runs in the background — watch the progress below.
            </p>

            {autoPhase === "idle" && (
              <button onClick={autoRun} className="btn bg-green-600 hover:bg-green-700 text-white font-semibold px-5 py-2 rounded-lg flex items-center gap-2">
                <Rocket size={15} /> Auto-Run Everything
              </button>
            )}

            {autoRunning && (
              <div className="flex items-center gap-3">
                <button onClick={stopAutoRun} className="btn btn-secondary flex items-center gap-2">
                  <StopCircle size={15} /> Stop
                </button>
                <span className="text-sm text-slate-500">
                  {autoPhase === "importing" ? `Keyword ${importProgress.done}/${importProgress.total}` : "Enriching contacts…"}
                </span>
              </div>
            )}

            {/* Import progress */}
            {(autoPhase === "importing" || autoPhase === "enriching" || autoPhase === "decision-makers" || autoPhase === "done") && importProgress.total > 0 && (
              <div className="mt-4 space-y-3">
                <div>
                  <div className="flex items-center justify-between text-sm mb-1">
                    <span className="font-medium text-slate-700">
                      {autoPhase === "importing" ? (
                        <span className="flex items-center gap-1"><Loader2 size={13} className="animate-spin text-green-500" /> Importing: <em className="not-italic text-green-700">{currentKeyword}</em></span>
                      ) : (
                        <span className="flex items-center gap-1"><CheckCircle size={13} className="text-green-500" /> Import complete</span>
                      )}
                    </span>
                    <span className="text-slate-500">{importProgress.done}/{importProgress.total} keywords · {importProgress.imported} new · {importProgress.companyTotal} total</span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-green-500 rounded-full transition-all duration-300"
                      style={{ width: `${importProgress.total ? (importProgress.done / importProgress.total) * 100 : 0}%` }}
                    />
                  </div>
                </div>

                {(autoPhase === "decision-makers" || autoPhase === "done") && enrichProgress.enriched >= 0 && (
                  <div>
                    <div className="flex items-center justify-between text-sm mb-1">
                      <span className="font-medium text-slate-700 flex items-center gap-1">
                        {autoPhase === "decision-makers"
                          ? <><Loader2 size={13} className="animate-spin text-orange-500" /> Finding decision makers (HR, talent, CEOs)…</>
                          : <><CheckCircle size={13} className="text-orange-500" /> Decision makers found</>
                        }
                      </span>
                      <span className="text-slate-500">{dmProgress.found} companies with contacts · {dmProgress.remaining} remaining</span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-orange-400 rounded-full transition-all duration-300"
                        style={{ width: dmProgress.remaining > 0 ? `${Math.min(100, (dmProgress.found / (dmProgress.found + dmProgress.remaining)) * 100)}%` : "100%" }}
                      />
                    </div>
                  </div>
                )}

                {(autoPhase === "enriching" || autoPhase === "done") && (
                  <div>
                    <div className="flex items-center justify-between text-sm mb-1">
                      <span className="font-medium text-slate-700 flex items-center gap-1">
                        {autoPhase === "enriching"
                          ? <><Loader2 size={13} className="animate-spin text-blue-500" /> Scraping websites for emails &amp; phones…</>
                          : <><CheckCircle size={13} className="text-blue-500" /> Contact enrichment complete</>
                        }
                      </span>
                      <span className="text-slate-500">{enrichProgress.enriched} enriched · {enrichProgress.remaining} remaining</span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-blue-500 rounded-full transition-all duration-300"
                        style={{ width: enrichProgress.remaining > 0 ? `${Math.min(100, (enrichProgress.enriched / (enrichProgress.enriched + enrichProgress.remaining)) * 100)}%` : "100%" }}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {autoPhase === "done" && (
              <div className="mt-3 p-3 rounded-lg bg-green-50 text-green-800 text-sm flex items-start gap-2">
                <CheckCircle size={16} className="flex-shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">Done! {importProgress.companyTotal} companies loaded, {enrichProgress.enriched} contacts enriched, {dmProgress.found} decision makers identified.</div>
                  <div className="text-xs mt-0.5 opacity-80">Go to <a href="/companies" className="underline">Companies</a> to see them all, send outreach, or run again to find more.</div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Quick Bulk Import */}
      <div className="card p-5 mb-5 border-violet-200 bg-gradient-to-r from-violet-50 to-white">
        <div className="flex items-start gap-4">
          <div className="w-10 h-10 rounded-lg bg-violet-600 flex items-center justify-center flex-shrink-0">
            <Zap size={20} className="text-white" />
          </div>
          <div className="flex-1">
            <h3 className="font-semibold text-slate-900 mb-0.5">Quick Bulk Import</h3>
            <p className="text-sm text-slate-500 mb-3">
              Scan a subset of keywords across 6 job boards and save companies. Faster than Auto-Run — no enrichment.
            </p>
            <div className="flex items-center gap-3 flex-wrap">
              <select value={bulkKeywordCount} onChange={e => setBulkKeywordCount(Number(e.target.value))} className="w-36 py-1.5 text-sm" disabled={bulkRunning}>
                <option value={5}>5 keywords</option>
                <option value={10}>10 keywords</option>
                <option value={20}>20 keywords</option>
                <option value={ALL_KEYWORDS.length}>All {ALL_KEYWORDS.length} keywords</option>
              </select>
              <button onClick={bulkImport} disabled={bulkRunning} className="btn btn-primary">
                {bulkRunning ? <><Loader2 size={15} className="animate-spin" /> Importing…</> : <><Download size={15} /> Run Bulk Import</>}
              </button>
            </div>
            {bulkResult && (
              <div className="mt-3 p-3 rounded-lg bg-green-50 text-green-800 text-sm flex items-center gap-2">
                <CheckCircle size={15} /> {bulkResult.message} → <a href="/companies" className="underline">View Companies</a>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Manual Search */}
      <div className="card p-5 mb-6">
        <h3 className="font-medium text-slate-900 mb-3">Manual Search</h3>
        <div className="flex gap-3 flex-wrap">
          <div className="relative flex-1 min-w-56">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input type="search" value={keyword} onChange={(e) => setKeyword(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && search()} placeholder="Search keyword…" className="pl-9" />
          </div>
          <div className="relative min-w-40">
            <DollarSign size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input type="number" value={minSalary} onChange={(e) => setMinSalary(e.target.value)}
              placeholder="Min salary $USD/yr" className="pl-9" />
          </div>
          <button onClick={() => search()} disabled={loading} className="btn btn-primary">
            {loading ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />} Search
          </button>
        </div>
        <div className="flex gap-2 mt-3 flex-wrap">
          {ALL_KEYWORDS.slice(0, 12).map(k => (
            <button key={k} onClick={() => { setKeyword(k); search(k); }}
              className={`text-xs px-2.5 py-1 rounded-full border transition-colors ${keyword === k ? "bg-violet-100 border-violet-300 text-violet-700" : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"}`}>
              {k}
            </button>
          ))}
        </div>
      </div>

      {/* Results */}
      {searched && (
        <div>
          <div className="flex items-center justify-between mb-3">
            <div className="text-sm text-slate-600">{loading ? "Searching 6 job boards…" : `${jobs.length} results`}</div>
            {jobs.length > 0 && !loading && (
              <button onClick={saveAll} className="btn btn-secondary btn-sm">
                <Download size={13} /> Save All to Companies
              </button>
            )}
          </div>
          {loading ? (
            <div className="card p-10 text-center">
              <Loader2 size={28} className="animate-spin text-violet-500 mx-auto mb-3" />
              <p className="text-slate-500">Searching 6 job boards…</p>
            </div>
          ) : jobs.length === 0 ? (
            <div className="card p-10 text-center">
              <AlertCircle size={32} className="text-slate-300 mx-auto mb-3" />
              <p className="text-slate-500">No results. Try a different keyword.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {jobs.map((job) => (
                <div key={job.id} className="card p-4 hover:shadow-md transition-shadow">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-slate-900">{job.company}</span>
                        {job.country && <span className="text-xs text-slate-400">{job.country}</span>}
                        <span className={`text-xs px-2 py-0.5 rounded-full ${SOURCE_COLORS[job.source] || "bg-slate-100 text-slate-600"}`}>{job.source}</span>
                      </div>
                      <div className="text-sm text-violet-700 font-medium mt-0.5">{job.title}</div>
                      {job.salary && (
                        <div className="text-sm text-green-700 mt-0.5 flex items-center gap-1">
                          <DollarSign size={12} /> {job.salary}
                        </div>
                      )}
                      {job.companyDomain && (
                        <div className="text-xs text-slate-400 mt-0.5 flex items-center gap-1">
                          <Globe size={11} /> {job.companyDomain}
                        </div>
                      )}
                      {job.description && <p className="text-xs text-slate-500 mt-1 line-clamp-2">{job.description}</p>}
                      {job.tags && job.tags.length > 0 && (
                        <div className="flex gap-1 mt-1 flex-wrap">
                          {job.tags.slice(0, 4).map(t => (
                            <span key={t} className="text-xs px-1.5 py-0.5 bg-slate-100 text-slate-500 rounded">{t}</span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-col gap-2 flex-shrink-0">
                      {job.applyUrl && (
                        <a href={job.applyUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
                          <ExternalLink size={12} /> View Job
                        </a>
                      )}
                      <button onClick={() => saveCompany(job)} disabled={saving === job.id || saved.has(job.id)}
                        className={`btn btn-sm ${saved.has(job.id) ? "bg-green-100 text-green-700 border-green-200" : "btn-primary"}`}>
                        {saving === job.id ? <Loader2 size={12} className="animate-spin" /> :
                          saved.has(job.id) ? <><CheckCircle size={12} /> Saved</> : <><Plus size={12} /> Save</>}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {!searched && autoPhase === "idle" && (
        <div className="card p-10 text-center">
          <Building2 size={40} className="text-slate-200 mx-auto mb-4" />
          <h3 className="font-semibold text-slate-700 mb-2">Ready to find thousands of companies</h3>
          <p className="text-slate-400 text-sm max-w-md mx-auto">
            Click <strong>Auto-Run Everything</strong> above to pull all actively-hiring remote companies
            (US, UK, Australia) with salary ranges and contact info — fully automated.
          </p>
        </div>
      )}
    </div>
  );
}
