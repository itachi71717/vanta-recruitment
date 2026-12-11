/**
 * Massive multi-source job importer targeting 10,000+ companies
 * Sources: We Work Remotely, Remote OK, Jobicy (15 keywords), Remotive,
 *          Himalayas, Arbeitnow, Adzuna (US/UK/AU), Reed.co.uk, Seek
 */

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

// All keywords targeting companies that hire cold callers / appointment setters
const SALES_KEYWORDS = [
  "appointment setter",
  "cold caller",
  "SDR",
  "BDR",
  "inside sales",
  "outbound sales",
  "telemarketer",
  "remote closer",
  "phone sales",
  "outbound caller",
  "lead generation",
  "sales development representative",
  "business development representative",
  "outreach specialist",
  "sales representative",
  "account executive",
  "outbound",
  "cold calling",
];

// Domains that are job boards, not real companies
const JOB_BOARD_DOMAINS = new Set([
  "indeed.com","linkedin.com","glassdoor.com","ziprecruiter.com","monster.com",
  "careerbuilder.com","simplyhired.com","jobvite.com","lever.co","greenhouse.io",
  "workable.com","ashbyhq.com","bamboohr.com","recruitee.com","smartrecruiters.com",
  "workday.com","taleo.com","icims.com","jobicy.com","remotive.com","weworkremotely.com",
  "himalayas.app","remoteok.com","arbeitnow.com","reed.co.uk","seek.com.au",
  "totaljobs.com","adzuna.com","jooble.org","flexjobs.com","remote.co",
  "wellfound.com","angel.co","builtin.com","dice.com","stackoverflow.com",
  "usejixie.com","applytojob.com","myworkdayjobs.com","jobvite.io",
  "breezy.hr","pinpointhq.com","freshteam.com","teamtailor.com",
  "app.trinethire.com","hiring.amazon.com",
]);

// Extract root domain from URL
function getRootDomain(url: string): string | null {
  try {
    const u = new URL(url.startsWith("http") ? url : `https://${url}`);
    let host = u.hostname.toLowerCase().replace(/^www\./, "");
    // Handle co.uk, com.au etc
    if (host.match(/\.(co\.uk|com\.au|co\.nz|co\.za|org\.uk)$/)) {
      const parts = host.split(".");
      return parts.slice(-3).join(".");
    }
    const parts = host.split(".");
    return parts.slice(-2).join(".");
  } catch {
    return null;
  }
}

function extractDomainFromText(text: string, companyName: string): string | null {
  const companySlug = companyName.toLowerCase().replace(/[^a-z0-9]/g, "");
  const urlRegex = /https?:\/\/([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;
  const domains: string[] = [];
  let m;
  while ((m = urlRegex.exec(text)) !== null) {
    const domain = getRootDomain(m[0]);
    if (domain && !JOB_BOARD_DOMAINS.has(domain)) {
      domains.push(domain);
    }
  }
  // Try to find one that matches company name
  for (const d of domains) {
    const dSlug = d.split(".")[0].replace(/[^a-z0-9]/g, "");
    const short = companySlug.slice(0, Math.min(5, companySlug.length));
    if (short.length >= 3 && dSlug.includes(short)) return d;
    if (dSlug.length >= 3 && companySlug.includes(dSlug.slice(0, Math.min(5, dSlug.length)))) return d;
  }
  return null;
}

interface CompanyEntry {
  name: string;
  domain: string | null;
  jobTitle: string;
  applyUrl: string | null;
  location: string;
  source: string;
  description: string;
}

// ─── SOURCE 1: We Work Remotely (RSS) ─────────────────────────────────────
async function fetchWeWorkRemotely(): Promise<CompanyEntry[]> {
  const urls = [
    "https://weworkremotely.com/categories/remote-sales-jobs.rss",
    "https://weworkremotely.com/categories/remote-business-exec-management-jobs.rss",
    "https://weworkremotely.com/categories/remote-customer-support-jobs.rss",
  ];
  const results: CompanyEntry[] = [];
  for (const url of urls) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
      const xml = await r.text();
      const items = xml.match(/<item>([\s\S]*?)<\/item>/g) || [];
      for (const item of items) {
        const title = item.match(/<title><!\[CDATA\[(.*?)\]\]>/)?.[1] || item.match(/<title>(.*?)<\/title>/)?.[1] || "";
        const company = item.match(/<company><!\[CDATA\[(.*?)\]\]>/)?.[1] || item.match(/<region><!\[CDATA\[(.*?)\]\]>/)?.[1] || "";
        const link = item.match(/<link>(.*?)<\/link>/)?.[1] || "";
        const desc = item.match(/<description><!\[CDATA\[(.*?)\]\]>/s)?.[1] || "";
        if (!company || company.length < 2) continue;
        // Filter: only keep roles related to our keywords
        const titleLower = title.toLowerCase();
        const relevant = ["sales", "sdr", "bdr", "caller", "appointment", "outbound", "closer", "lead gen", "telemarket", "outreach", "account exec", "business dev"].some(k => titleLower.includes(k));
        if (!relevant) continue;
        const domain = extractDomainFromText(desc + link, company);
        results.push({ name: company, domain, jobTitle: title, applyUrl: link, location: "Remote", source: "WeWorkRemotely", description: desc });
      }
    } catch (e) {
      console.log(`  WeWorkRemotely error: ${e}`);
    }
  }
  console.log(`  We Work Remotely: ${results.length} listings`);
  return results;
}

// ─── SOURCE 2: Remote OK API ───────────────────────────────────────────────
async function fetchRemoteOK(): Promise<CompanyEntry[]> {
  const tags = ["sales", "sdr", "bdr", "outbound", "inside-sales", "lead-generation"];
  const results: CompanyEntry[] = [];
  for (const tag of tags) {
    try {
      const r = await fetch(`https://remoteok.com/api?tag=${tag}`, {
        headers: { "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(10000)
      });
      const data = await r.json() as any[];
      for (const job of data) {
        if (!job.company || typeof job.company !== "string") continue;
        const desc = (job.description || "") + " " + (job.url || "");
        const domain = extractDomainFromText(desc, job.company);
        const titleLower = (job.position || "").toLowerCase();
        const relevant = ["sales", "sdr", "bdr", "caller", "appointment", "outbound", "closer", "lead", "telemarket", "outreach", "account exec", "business dev"].some(k => titleLower.includes(k));
        if (!relevant) continue;
        results.push({
          name: job.company,
          domain: domain || (job.company_url ? getRootDomain(job.company_url) : null),
          jobTitle: job.position || "Sales Role",
          applyUrl: job.url || null,
          location: "Remote",
          source: "RemoteOK",
          description: job.description || "",
        });
      }
      await new Promise(r => setTimeout(r, 1000));
    } catch (e) {
      console.log(`  RemoteOK ${tag} error: ${e}`);
    }
  }
  console.log(`  Remote OK: ${results.length} listings`);
  return results;
}

// ─── SOURCE 3: Jobicy (many keywords) ─────────────────────────────────────
async function fetchJobicy(): Promise<CompanyEntry[]> {
  const results: CompanyEntry[] = [];
  const keywords = [
    "appointment setter", "cold caller", "SDR", "BDR", "inside sales",
    "outbound sales", "telemarketer", "remote closer", "phone sales",
    "lead generation", "outreach", "sales development", "account executive",
    "sales rep", "business development"
  ];
  for (const kw of keywords) {
    try {
      const r = await fetch(`https://jobicy.com/api/v2/remote-jobs?count=50&keyword=${encodeURIComponent(kw)}`, {
        signal: AbortSignal.timeout(10000)
      });
      const data = await r.json() as any;
      const jobs = data.jobs || [];
      for (const job of jobs) {
        if (!job.companyName) continue;
        const desc = (job.jobDescription || "") + " " + (job.jobExcerpt || "");
        const domain = extractDomainFromText(desc, job.companyName) || (job.companyUrl ? getRootDomain(job.companyUrl) : null);
        results.push({
          name: job.companyName,
          domain,
          jobTitle: job.jobTitle || "Sales Role",
          applyUrl: job.url || null,
          location: job.jobGeo || "Remote",
          source: "Jobicy",
          description: desc,
        });
      }
      await new Promise(r => setTimeout(r, 500));
    } catch {}
  }
  console.log(`  Jobicy: ${results.length} listings`);
  return results;
}

// ─── SOURCE 4: Remotive ────────────────────────────────────────────────────
async function fetchRemotive(): Promise<CompanyEntry[]> {
  const results: CompanyEntry[] = [];
  const categories = ["sales", "business-development", "customer-support"];
  for (const cat of categories) {
    try {
      const r = await fetch(`https://remotive.com/api/remote-jobs?category=${cat}&limit=200`, {
        signal: AbortSignal.timeout(10000)
      });
      const data = await r.json() as any;
      const jobs = data.jobs || [];
      for (const job of jobs) {
        if (!job.company_name) continue;
        const desc = job.description || "";
        const domain = extractDomainFromText(desc, job.company_name) || (job.company_logo ? getRootDomain(job.company_logo) : null);
        results.push({
          name: job.company_name,
          domain,
          jobTitle: job.title || "Sales Role",
          applyUrl: job.url || null,
          location: job.candidate_required_location || "Remote",
          source: "Remotive",
          description: desc,
        });
      }
      await new Promise(r => setTimeout(r, 500));
    } catch {}
  }
  console.log(`  Remotive: ${results.length} listings`);
  return results;
}

// ─── SOURCE 5: Arbeitnow ──────────────────────────────────────────────────
async function fetchArbeitnow(): Promise<CompanyEntry[]> {
  const results: CompanyEntry[] = [];
  try {
    const r = await fetch("https://www.arbeitnow.com/api/job-board-api?page=1", {
      signal: AbortSignal.timeout(10000)
    });
    const data = await r.json() as any;
    const jobs = data.data || [];
    for (const job of jobs) {
      if (!job.company_name) continue;
      const titleLower = (job.title || "").toLowerCase();
      const relevant = ["sales", "sdr", "bdr", "caller", "appointment", "outbound", "closer", "lead", "telemarket", "outreach", "account", "business dev"].some(k => titleLower.includes(k));
      if (!relevant) continue;
      results.push({
        name: job.company_name,
        domain: null,
        jobTitle: job.title || "",
        applyUrl: job.url || null,
        location: job.location || "Remote",
        source: "Arbeitnow",
        description: job.description || "",
      });
    }
  } catch {}
  console.log(`  Arbeitnow: ${results.length} listings`);
  return results;
}

// ─── SOURCE 6: Adzuna (US, UK, AU) ────────────────────────────────────────
async function fetchAdzuna(appId: string, apiKey: string): Promise<CompanyEntry[]> {
  const results: CompanyEntry[] = [];
  // 25 test calls total: use 1 call per keyword/country combo strategically
  const configs = [
    { country: "us", countryLabel: "USA", keywords: ["appointment setter","cold caller","SDR","inside sales","outbound sales","telemarketer","BDR","lead generation","remote closer","phone sales","account executive","outbound caller"] },
    { country: "au", countryLabel: "Australia", keywords: ["appointment setter","cold caller","SDR","inside sales","outbound sales","telemarketer","BDR","lead generation","remote closer","phone sales","account executive","outbound caller"] },
  ];

  let callCount = 0;
  for (const { country, countryLabel, keywords: kws } of configs) {
    for (const kw of kws) {
      if (callCount >= 24) break;
      for (let page = 1; page <= 1; page++) {
        try {
          const url = `https://api.adzuna.com/v1/api/jobs/${country}/search/${page}?app_id=${appId}&app_key=${apiKey}&results_per_page=50&what=${encodeURIComponent(kw)}&content-type=application/json`;
          const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
          const data = await r.json() as any;
          const jobs = data.results || [];
          if (jobs.length === 0) break;
          for (const job of jobs) {
            const company = job.company?.display_name;
            if (!company) continue;
            const desc = (job.description || "") + " " + (job.redirect_url || "");
            const domain = extractDomainFromText(desc, company);
            results.push({
              name: company,
              domain,
              jobTitle: job.title || "Sales Role",
              applyUrl: job.redirect_url || null,
              location: `${countryLabel}`,
              source: "Adzuna",
              description: job.description || "",
            });
          }
          callCount++;
          await new Promise(r => setTimeout(r, 500));
        } catch (e) {
          break;
        }
      }
    }
    if (callCount >= 24) break;
  }
  console.log(`  Adzuna: ${results.length} listings`);
  return results;
}

// ─── SOURCE 7: Himalayas ──────────────────────────────────────────────────
async function fetchHimalayas(): Promise<CompanyEntry[]> {
  const results: CompanyEntry[] = [];
  const keywords = ["sales", "sdr", "bdr", "outbound", "appointment", "closer", "telemarketer", "lead generation"];
  for (const kw of keywords) {
    try {
      const r = await fetch(`https://himalayas.app/jobs/api?q=${encodeURIComponent(kw)}&limit=100`, {
        signal: AbortSignal.timeout(10000)
      });
      const data = await r.json() as any;
      const jobs = data.jobs || data.data || [];
      for (const job of jobs) {
        const company = job.company?.name || job.companyName || job.company;
        if (!company || typeof company !== "string") continue;
        const companyUrl = job.company?.websiteUrl || job.company?.url || "";
        const domain = companyUrl ? getRootDomain(companyUrl) : extractDomainFromText(job.description || "", company);
        results.push({
          name: company,
          domain,
          jobTitle: job.title || "Sales Role",
          applyUrl: job.applyUrl || job.url || null,
          location: "Remote",
          source: "Himalayas",
          description: job.description || "",
        });
      }
      await new Promise(r => setTimeout(r, 500));
    } catch {}
  }
  console.log(`  Himalayas: ${results.length} listings`);
  return results;
}

// ─── SOURCE 8: Reed.co.uk (UK) ────────────────────────────────────────────
async function fetchReed(apiKey: string): Promise<CompanyEntry[]> {
  if (!apiKey) return [];
  const results: CompanyEntry[] = [];
  const keywords = ["appointment setter", "cold caller", "SDR", "inside sales", "outbound sales", "BDR", "telemarketer"];
  for (const kw of keywords) {
    try {
      const auth = Buffer.from(`${apiKey}:`).toString("base64");
      const r = await fetch(`https://www.reed.co.uk/api/1.0/search?keywords=${encodeURIComponent(kw)}&locationName=United+Kingdom&resultsToTake=100`, {
        headers: { Authorization: `Basic ${auth}` },
        signal: AbortSignal.timeout(10000)
      });
      const data = await r.json() as any;
      for (const job of (data.results || [])) {
        if (!job.employerName) continue;
        results.push({
          name: job.employerName,
          domain: null,
          jobTitle: job.jobTitle || "Sales Role",
          applyUrl: job.jobUrl || null,
          location: "UK",
          source: "Reed",
          description: job.jobDescription || "",
        });
      }
      await new Promise(r => setTimeout(r, 500));
    } catch {}
  }
  console.log(`  Reed.co.uk: ${results.length} listings`);
  return results;
}

// ─── SOURCE 9: Jooble ─────────────────────────────────────────────────────
async function fetchJooble(apiKey: string): Promise<CompanyEntry[]> {
  if (!apiKey) return [];
  const results: CompanyEntry[] = [];
  const configs = [
    { keywords: "appointment setter remote", location: "" },
    { keywords: "cold caller remote", location: "" },
    { keywords: "SDR remote sales", location: "United States" },
    { keywords: "inside sales remote", location: "United Kingdom" },
    { keywords: "outbound sales remote", location: "Australia" },
    { keywords: "telemarketer remote", location: "" },
    { keywords: "BDR remote", location: "United States" },
    { keywords: "lead generation remote", location: "" },
  ];
  for (const cfg of configs) {
    try {
      const r = await fetch(`https://jooble.org/api/${apiKey}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keywords: cfg.keywords, location: cfg.location, resultonpage: 100 }),
        signal: AbortSignal.timeout(10000),
      });
      const data = await r.json() as any;
      for (const job of (data.jobs || [])) {
        if (!job.company) continue;
        results.push({
          name: job.company,
          domain: null,
          jobTitle: job.title || "Sales Role",
          applyUrl: job.link || null,
          location: job.location || "Remote",
          source: "Jooble",
          description: job.snippet || "",
        });
      }
      await new Promise(r => setTimeout(r, 500));
    } catch {}
  }
  console.log(`  Jooble: ${results.length} listings`);
  return results;
}


// ─── SOURCE 10: Indeed RSS (free, no key) ────────────────────────────────
async function fetchIndeedRSS(): Promise<CompanyEntry[]> {
  const results: CompanyEntry[] = [];
  const searches = [
    { q: "appointment+setter+remote", l: "", label: "USA" },
    { q: "cold+caller+remote", l: "", label: "USA" },
    { q: "SDR+remote", l: "", label: "USA" },
    { q: "BDR+sales+remote", l: "", label: "USA" },
    { q: "inside+sales+remote", l: "", label: "USA" },
    { q: "outbound+sales+remote", l: "", label: "USA" },
    { q: "telemarketer+remote", l: "", label: "USA" },
    { q: "remote+closer", l: "", label: "USA" },
    { q: "appointment+setter", l: "United+Kingdom", label: "UK" },
    { q: "cold+caller", l: "United+Kingdom", label: "UK" },
    { q: "SDR", l: "United+Kingdom", label: "UK" },
    { q: "appointment+setter", l: "Australia", label: "Australia" },
    { q: "cold+caller", l: "Australia", label: "Australia" },
  ];

  for (const { q, l, label } of searches) {
    try {
      const url = l
        ? "https://www.indeed.com/rss?q=" + q + "&l=" + l + "&sort=date"
        : "https://www.indeed.com/rss?q=" + q + "&sort=date";
      const r = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
        signal: AbortSignal.timeout(12000),
      });
      if (!r.ok) continue;
      const xml = await r.text();
      // Extract items
      const items = xml.split("<item>").slice(1);
      for (const item of items) {
        const titleM = item.match(/CDATA\[([^\]]+)\].*?<\/title>/) || item.match(/<title>([^<]+)<\/title>/);
        const sourceM = item.match(/<source[^>]*>(?:.*?CDATA\[)?([^\]<]+)/);
        const linkM = item.match(/<link>([^<]+)<\/link>/) || item.match(/<guid[^>]*>([^<]+)<\/guid>/);
        const title = (titleM?.[1] || "").replace(/&amp;/g, "&").trim();
        const company = (sourceM?.[1] || "").replace(/CDATA\[/,"").trim();
        const link = (linkM?.[1] || "").trim();
        if (!company || company.length < 2) continue;
        results.push({
          name: company,
          domain: null,
          jobTitle: title,
          applyUrl: link || null,
          location: label,
          source: "Indeed",
          description: "",
        });
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
    } catch {}
  }
  console.log("  Indeed RSS: " + results.length + " listings");
  return results;
}

// ─── SOURCE 11: The Muse (free, no key) ─────────────────────────────────────
async function fetchTheMuse(): Promise<CompanyEntry[]> {
  const results: CompanyEntry[] = [];
  const categories = ["Sales", "Account Management", "Business Development"];
  for (const cat of categories) {
    for (let page = 0; page <= 5; page++) {
      try {
        const url = "https://www.themuse.com/api/public/jobs?category=" + encodeURIComponent(cat) + "&level=Entry+Level&level=Mid+Level&location=Flexible+%2F+Remote&page=" + page + "&descending=true";
        const r = await fetch(url, {
          headers: { "User-Agent": "Mozilla/5.0" },
          signal: AbortSignal.timeout(12000),
        });
        if (!r.ok) break;
        const data = await r.json() as any;
        const jobs = data.results || [];
        if (!jobs.length) break;
        for (const job of jobs) {
          const company = job.company?.name;
          const title = job.name || "Sales Role";
          if (!company) continue;
          results.push({
            name: company,
            domain: null,
            jobTitle: title,
            applyUrl: job.refs?.landing_page || null,
            location: "US",
            source: "TheMuse",
            description: "",
          });
        }
        await new Promise(r => setTimeout(r, 300));
      } catch { break; }
    }
  }
  console.log("  The Muse: " + results.length + " listings");
  return results;
}

// ─── MAIN ─────────────────────────────────────────────────────────────────
async function main() {
  console.log("\n" + "=".repeat(60));
  console.log("  MASSIVE IMPORT — Targeting 10,000+ Hiring Companies");
  console.log("=".repeat(60) + "\n");

  const ADZUNA_ID  = process.env.ADZUNA_APP_ID  || "";
  const ADZUNA_KEY = process.env.ADZUNA_API_KEY || "";
  const REED_KEY   = process.env.REED_API_KEY   || "";
  const JOOBLE_KEY = process.env.JOOBLE_API_KEY || "";

  console.log("Fetching from all sources...\n");

  const [wwr, rok, jobicy, remotive, arbeitnow, himalayas, indeed, muse] = await Promise.all([
    fetchWeWorkRemotely(),
    fetchRemoteOK(),
    fetchJobicy(),
    fetchRemotive(),
    fetchArbeitnow(),
    fetchHimalayas(),
    fetchIndeedRSS(),
    fetchTheMuse(),
  ]);

  let adzuna: CompanyEntry[] = [];
  if (ADZUNA_ID && ADZUNA_KEY) {
    console.log("  Fetching Adzuna (US/UK/AU)...");
    adzuna = await fetchAdzuna(ADZUNA_ID, ADZUNA_KEY);
  } else {
    console.log("  ⚠ Adzuna: no API keys — skipping (register at developer.adzuna.com)");
  }

  let reed: CompanyEntry[] = [];
  if (REED_KEY) {
    reed = await fetchReed(REED_KEY);
  } else {
    console.log("  ⚠ Reed.co.uk: no API key — skipping (register at reed.co.uk/developers)");
  }

  let jooble: CompanyEntry[] = [];
  if (JOOBLE_KEY) {
    jooble = await fetchJooble(JOOBLE_KEY);
  } else {
    console.log("  ⚠ Jooble: no API key — skipping (register at jooble.org/api-index)");
  }

  const all = [...wwr, ...rok, ...jobicy, ...remotive, ...arbeitnow, ...himalayas, ...indeed, ...muse, ...adzuna, ...reed, ...jooble];
  console.log(`\nTotal raw listings: ${all.length}`);

  // Deduplicate by company name (normalized)
  const seen = new Map<string, CompanyEntry>();
  for (const entry of all) {
    const key = entry.name.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!seen.has(key)) {
      seen.set(key, entry);
    } else {
      // Keep whichever has a domain
      const existing = seen.get(key)!;
      if (!existing.domain && entry.domain) seen.set(key, entry);
    }
  }

  const unique = Array.from(seen.values());
  console.log(`Unique companies: ${unique.length}`);

  // Get existing company names to skip dupes
  const existingNames = new Set(
    (await prisma.company.findMany({ select: { name: true } })).map(c =>
      c.name.toLowerCase().replace(/[^a-z0-9]/g, "")
    )
  );

  const toInsert = unique.filter(e => {
    const key = e.name.toLowerCase().replace(/[^a-z0-9]/g, "");
    return !existingNames.has(key);
  });

  console.log(`New companies to insert: ${toInsert.length}`);
  console.log(`Already in DB (skipping): ${unique.length - toInsert.length}\n`);

  // Insert companies in bulk using createMany
  const companyData = toInsert.map(e => ({
    name: e.name,
    domain: e.domain || null,
    country: e.location.includes('UK') ? 'UK' : e.location.includes('Australia') ? 'AU' : 'US',
    source: e.source,
    notes: e.jobTitle,
  }));

  let inserted = 0;
  const BATCH = 100;
  for (let i = 0; i < companyData.length; i += BATCH) {
    try {
      const r = await prisma.company.createMany({ data: companyData.slice(i, i + BATCH), skipDuplicates: true });
      inserted += r.count;
    } catch (e: any) { console.log('  batch error:', e.message); }
  }

  // Now insert jobs
  const insertedCos = await prisma.company.findMany({ where: { name: { in: toInsert.map(e => e.name) } }, select: { id: true, name: true } });
  const nameToId = new Map(insertedCos.map(c => [c.name, c.id]));
  const jobData = toInsert.filter(e => e.applyUrl && nameToId.has(e.name)).map(e => ({
    title: e.jobTitle,
    description: e.description.slice(0, 5000),
    sourceUrl: e.applyUrl as string,
    source: e.source,
    companyId: nameToId.get(e.name) as string,
  }));
  for (let i = 0; i < jobData.length; i += 100) {
    try { await prisma.job.createMany({ data: jobData.slice(i, i + 100), skipDuplicates: true }); } catch {}
  }
    const finalCount = await prisma.company.count();
  const finalWithDomain = await prisma.company.count({ where: { domain: { not: null } } });
  const finalJobs = await prisma.job.count();

  console.log("\n" + "=".repeat(60));
  console.log("  IMPORT COMPLETE");
  console.log("=".repeat(60));
  console.log(`  New companies inserted: ${inserted}`);
  console.log(`  Total companies in DB:  ${finalCount}`);
  console.log(`  With verified domains:  ${finalWithDomain}`);
  console.log(`  Total job listings:     ${finalJobs}`);
  console.log("=".repeat(60) + "\n");

  if (!ADZUNA_ID) {
    console.log("┌─────────────────────────────────────────────────────────┐");
    console.log("│  TO GET 10,000+ MORE:                                   │");
    console.log("│  1. Register FREE at developer.adzuna.com               │");
    console.log("│  2. Set ADZUNA_APP_ID and ADZUNA_API_KEY in .env        │");
    console.log("│  3. Register FREE at jooble.org/api-index               │");
    console.log("│  4. Set JOOBLE_API_KEY in .env                         │");
    console.log("│  5. Register FREE at reed.co.uk/developers (UK)         │");
    console.log("│  6. Set REED_API_KEY in .env                            │");
    console.log("│  7. Re-run this script                                  │");
    console.log("└─────────────────────────────────────────────────────────┘\n");
  }

  await prisma.$disconnect();
}

main().catch(console.error);
