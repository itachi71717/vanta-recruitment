// OnlineJobs.ph public job posts -> leads.
// Public (logged-out) job pages mask contact details with <ojfilter certainty="3"> ---------- </ojfilter>,
// so we only save a lead when pickContacts still finds a real contact in the visible post text.
import {
  fetchPage, htmlToText, decodeEntities, pickContacts, isTargetRole, guessCountry, saveLead, printStats, checkpoint, sleep, prisma,
} from "../../lib/leads";
import { extractCompany, pickCountry, countryFromPhone } from "./common";

const BASE = "https://www.onlinejobs.ph";
const DRY = process.env.DRY === "1";
const T0 = Date.now();
const BUDGET_MS = Number(process.env.BUDGET_MS || 500000);
const CUTOFF = process.env.OJ_CUTOFF || "2026-10-01"; // posted on/after (search results are newest first)
const MAX_PAGES_PER_KW = Number(process.env.OJ_MAX_PAGES || 12);
const DELAY = Number(process.env.OJ_DELAY || 900);

const KEYWORDS = [
  "cold caller", "cold calling", "appointment setter", "telemarketer", "telemarketing", "sales representative",
  "SDR", "sales development", "lead generation", "inside sales", "closer", "outbound sales", "call center",
  "customer service representative", "sales VA", "real estate cold caller", "solar appointment setter",
  "insurance sales", "mortgage", "med spa", "setter", "sales agent", "phone sales", "B2B sales", "dialer",
  "sales associate", "business development", "whatsapp", "high ticket",
];

const ck = checkpoint(DRY ? "scripts/sources/onlinejobs/state-dry.json" : "scripts/sources/onlinejobs/state.json", {
  kwDone: {} as Record<string, number>, // keyword -> pages fetched (-1 = finished)
  queue: [] as string[],
  seen: [] as string[],
  done: [] as string[],
  log: {} as Record<string, number>,
  leaks: [] as string[],
  named: [] as { company: string; title: string; url: string; country: string }[],
});
const seen = new Set(ck.state.seen);
const done = new Set(ck.state.done);
const bump = (k: string) => (ck.state.log[k] = (ck.state.log[k] || 0) + 1);
const timeLeft = () => BUDGET_MS - (Date.now() - T0);

async function get(url: string) {
  for (let i = 0; i < 4; i++) {
    const p = await fetchPage(url, { timeoutMs: 30000 });
    if (p.status === 429 || p.status === 503 || p.status === 0) {
      console.log(`  ${p.status} on ${url} -> backoff`);
      await sleep(15000 * (i + 1));
      continue;
    }
    return p;
  }
  return { ok: false, status: 429, text: "", url };
}

async function crawlSearch(kw: string) {
  let page = ck.state.kwDone[kw] || 0;
  if (page < 0) return;
  while (page < MAX_PAGES_PER_KW && timeLeft() > 60000) {
    const q = encodeURIComponent(kw).replace(/%20/g, "+");
    const url = page === 0 ? `${BASE}/jobseekers/jobsearch?jobkeyword=${q}` : `${BASE}/jobseekers/jobsearch/${page * 30}?jobkeyword=${q}`;
    const p = await get(url);
    await sleep(DELAY);
    if (!p.ok) {
      console.log(`  search ${kw} p${page} -> ${p.status}`);
      break;
    }
    const cards = [...p.text.matchAll(/href="(\/jobseekers\/job\/[a-z0-9-]+-\d+)"[\s\S]{0,900}?Posted on (\d{4}-\d{2}-\d{2})/gi)];
    let added = 0, old = 0;
    for (const m of cards) {
      if (m[2] < CUTOFF) { old++; continue; }
      if (!seen.has(m[1])) { seen.add(m[1]); ck.state.seen.push(m[1]); ck.state.queue.push(m[1]); added++; }
    }
    console.log(`[oj] "${kw}" p${page}: cards=${cards.length} new=${added} old=${old} queue=${ck.state.queue.length}`);
    page++;
    ck.state.kwDone[kw] = page;
    if (!cards.length || old >= cards.length * 0.8) { ck.state.kwDone[kw] = -1; break; }
  }
  if (page >= MAX_PAGES_PER_KW) ck.state.kwDone[kw] = -1;
  ck.save();
}

const AGENCY_FOR_CLIENT = /\b(our client|on behalf of (?:our|a|an) (?:client|partner)|for (?:a|our) (?:us-based |u\.s\.\s*|australian |uk )?client\b|client of ours)/i;

async function processJob(path: string) {
  const url = BASE + path;
  const p = await get(url);
  await sleep(DELAY);
  if (!p.ok) return bump(`http-${p.status}`);
  const h = p.text;
  const title = htmlToText((h.match(/<h1[^>]*job__title[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || "");
  let descHtml = (h.match(/id="job-description"[^>]*>([\s\S]*?)<\/p>\s*<\/div>/i) || [])[1] || "";
  // Record what the filter leaves visible (certainty < 3), to see whether contacts ever leak through.
  for (const m of descHtml.matchAll(/<ojfilter certainty="([12])">([^<]*)<\/ojfilter>/gi)) {
    const v = m[2].trim();
    if (v && /[@\d]|dot|gmail|whats/i.test(v) && ck.state.leaks.length < 200) ck.state.leaks.push(`${m[1]}:${v.slice(0, 60)} @ ${path}`);
  }
  const masked = (descHtml.match(/<ojfilter certainty="3">/gi) || []).length;
  descHtml = descHtml.replace(/<ojfilter[^>]*>\s*-{3,}\s*<\/ojfilter>/gi, " [hidden] ");
  const text = htmlToText(descHtml);
  if (!title) return bump("no-title");
  if (!isTargetRole(title, text)) return bump("not-target");
  bump("target");
  if (masked) bump("target-with-masked-content");
  const hint0 = guessCountry(`${title}\n${text}`, "US");
  const hint = ["US", "CA", "UK", "AU", "NZ", "IE"].includes(hint0) ? hint0 : "US";
  const c = pickContacts(descHtml, { fromJobPost: true, countryHint: hint });
  if (!c.email && !c.whatsapp && !c.phone) {
    if (c.rejected.length) console.log(`   rejected in ${path}: ${JSON.stringify(c.rejected.slice(0, 3))}`);
    const nm = extractCompany(text);
    if (nm && !AGENCY_FOR_CLIENT.test(text)) ck.state.named.push({ company: nm, title: decodeEntities(title), url, country: pickCountry(`${title}\n${text}`) });
    return bump("no-contact");
  }
  if (AGENCY_FOR_CLIENT.test(text)) return bump("agency-for-client");
  const company = extractCompany(text) || "";
  const country = pickCountry(`${title}\n${text}`, c.whatsapp || c.phone);
  const onlyPH = [c.whatsapp, c.phone].filter(Boolean).every(x => countryFromPhone(x) === "PH") && !c.email;
  if (onlyPH && !["US", "UK", "AU", "CA", "NZ", "IE"].includes(country)) return bump("ph-only-contact");
  const evidence = [c.emailEvidence, c.whatsappEvidence, c.phoneEvidence].filter(Boolean).join(" || ");
  const posted = (h.match(/DATE UPDATED<\/h3>\s*<p[^>]*>\s*([^<]+?)\s*<\/p>/i) || [])[1] || "";
  const lead = {
    company,
    country,
    email: c.email,
    whatsapp: c.whatsapp,
    phone: c.phone,
    jobTitle: decodeEntities(title),
    jobUrl: url,
    evidence,
    source: "onlinejobs.ph",
    description: `${text.slice(0, 3000)}\n[OnlineJobs.ph post, date updated ${posted}]`,
    externalId: `oj:${(path.match(/-(\d+)$/) || [])[1] || path}`,
  };
  if (DRY) {
    console.log(`  [dry] ${company || "(no name)"} [${country}] ${c.email || ""} ${c.whatsapp || ""} ${c.phone || ""} | ${title.slice(0, 50)} | ${url}\n        ev: ${evidence.slice(0, 200)}`);
    return bump("dry-contact");
  }
  const r = await saveLead(lead);
  bump(r);
  if (r.startsWith("skipped")) console.log(`  - ${r} ${company || "(no name)"} | ${c.email || c.whatsapp || c.phone} | ${title.slice(0, 50)}`);
}

async function main() {
  const mode = process.argv[2] || "all"; // all | search | jobs
  if (mode !== "jobs") {
    for (const kw of KEYWORDS) {
      if (timeLeft() < 90000) break;
      await crawlSearch(kw);
    }
  }
  if (mode !== "search") {
    let n = 0;
    while (ck.state.queue.length && timeLeft() > 30000) {
      const path = ck.state.queue.shift()!;
      if (done.has(path)) continue;
      await processJob(path);
      done.add(path);
      ck.state.done.push(path);
      if (++n % 20 === 0) {
        ck.save();
        console.log(`[oj] processed=${n} queue=${ck.state.queue.length} log=${JSON.stringify(ck.state.log)}`);
      }
    }
  }
  ck.save();
  console.log(`[oj] queue=${ck.state.queue.length} done=${ck.state.done.length} log=${JSON.stringify(ck.state.log)}`);
  console.log(`[oj] filter leaks sample: ${JSON.stringify(ck.state.leaks.slice(0, 10))}`);
  printStats("onlinejobs/oj");
  await prisma.$disconnect();
}
main();
