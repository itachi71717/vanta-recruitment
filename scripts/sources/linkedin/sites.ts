// Second pass for LinkedIn postings whose description had no contact: crawl the hiring company's OWN website
// (domain taken from its LinkedIn description or its off-site apply URL, never guessed) for a hiring contact.
// Uses pickContacts(fromJobPost:false, requireCompanyDomain:true). The LinkedIn posting URL stays the proof of hiring.
// Run: LEAD_AGENT=linkedin timeout 540 npx tsx scripts/sources/linkedin/sites.ts
import { fetchPage, htmlToText, pickContacts, saveLead, printStats, checkpoint, sleep, prisma, isPlatformDomain } from "../../lib/leads";
import * as fs from "fs";

const MAIN_STATE = "scripts/sources/linkedin/state.json";
const T0 = Date.now();
const BUDGET = Number(process.env.SITES_BUDGET_MS || 500_000);
const CONC = 5;

type NoContact = { id: string; company: string; companyUrl: string; country: string; title: string; url: string; site: string[]; applyUrl: string; extraSites?: string[] };

const ck = checkpoint("scripts/sources/linkedin/sites-state.json", {
  done: {} as Record<string, string>, // jobId -> outcome
  domainDone: {} as Record<string, string>, // domain -> outcome
  saved: {} as Record<string, number>,
});
const S = ck.state;

const ATS = /(greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|recruitee\.com|breezy\.hr|bamboohr\.com|applytojob\.com|jazzhr\.com|myworkday(?:jobs)?\.com|icims\.com|jobvite\.com|teamtailor\.com|personio\.|pinpointhq\.com|rippling\.com|paylocity\.com|paycom\.com|adp\.com|ultipro\.com|ukg\.|successfactors|taleo\.net|oraclecloud\.com|dayforcehcm\.com|workforcenow|indeed\.com|ziprecruiter|hire\.withgoogle|jobs\.gusto|gusto\.com|trinethire|hrmdirect|isolvedhire|applicantpro|clearcompany|paycor|hirebridge|hiringthing|recruiterbox|zohorecruit|zoho\.com|manatal|catsone|crelate|bullhorn|jobdiva|ceipal|avature|phenom|eightfold|gem\.com|dover\.com|wellfound|ycombinator|notion\.site|typeform|google\.com|forms\.gle|jotform|calendly|linkedin\.com|lnkd\.in|bit\.ly|tinyurl|hubspot|hs-sites|wix\.com|squarespace|careerplug|careerpuck|freshteam|keka|darwinbox|apploi|fountain\.com|harri\.com|snagajob|workstream|homebase|joinhomebase|7shifts|jobscore|comeet|jobs\.ashby|polymer\.co|workatastartup|join\.com|homerun\.co|recooty|vincere|jobadder|livehire|pageuppeople|scout\.talent|elmotalent|seek\.com)/i;
const STOP = new Set(["the", "and", "inc", "llc", "ltd", "group", "company", "co", "corp", "services", "solutions", "global", "international", "consulting", "partners", "agency", "media", "marketing", "digital", "sales", "health", "care", "home", "team", "usa", "america", "american", "national", "united", "limited", "pty", "plc", "holdings"]);

function tokens(name: string): string[] {
  return name.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(t => t.length >= 4 && !STOP.has(t));
}
function nameMatchesDomain(company: string, domain: string): boolean {
  const label = domain.toLowerCase().replace(/^www\./, "").split(".")[0].replace(/-/g, "");
  const squashed = company.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (label.length >= 4 && (squashed.includes(label) || label.includes(squashed))) return true;
  return tokens(company).some(t => label.includes(t));
}
function baseDomain(host: string): string {
  const h = host.toLowerCase().replace(/^www\./, "");
  const parts = h.split(".");
  if (parts.length > 2 && /^(co|com|org|net|gov|ac)\.[a-z]{2}$/.test(parts.slice(-2).join("."))) return parts.slice(-3).join(".");
  return parts.slice(-2).join(".");
}

function candidateDomains(n: NoContact): { domain: string; why: string }[] {
  const out = new Map<string, string>();
  if (n.applyUrl) {
    try {
      const host = new URL(n.applyUrl).hostname;
      if (!ATS.test(host) && !isPlatformDomain(host)) out.set(baseDomain(host), "apply-url");
    } catch {}
  }
  for (const s of [...(n.site || []), ...(n.extraSites || [])]) {
    const d = baseDomain(s);
    if (ATS.test(d) || isPlatformDomain(d)) continue;
    if (!out.has(d) && nameMatchesDomain(n.company, d)) out.set(d, "desc-url");
  }
  return [...out].map(([domain, why]) => ({ domain, why })).slice(0, 2);
}

const lastHit = new Map<string, number>();
async function get(url: string) {
  const host = (() => { try { return new URL(url).hostname; } catch { return url; } })();
  const wait = (lastHit.get(host) || 0) + 900 - Date.now();
  if (wait > 0) await sleep(wait);
  lastHit.set(host, Date.now());
  return fetchPage(url, { timeoutMs: 15000 });
}

const PATHS = ["/careers", "/jobs", "/join-us", "/join-our-team", "/work-with-us", "/careers/", "/contact", "/contact-us", "/about"];
const HIRING_PAGE = /(career|job|join|hiring|work-?with|employment|vacanc|opportunit|recruit|team)/i;

async function crawl(domain: string, country: string) {
  const pages: string[] = [];
  const home = await get(`https://${domain}/`);
  if (!home.ok && home.status === 0) {
    const h2 = await get(`https://www.${domain}/`);
    if (!h2.ok) return { found: null as any, tried: 1, err: home.error || String(home.status) };
    pages.push(h2.url);
    return scan(domain, country, h2.text, h2.url);
  }
  return scan(domain, country, home.ok ? home.text : "", home.url || `https://${domain}/`);
}

async function scan(domain: string, country: string, homeHtml: string, homeUrl: string) {
  const seen = new Set<string>();
  const queue: string[] = [];
  let origin = `https://${domain}`;
  try { origin = new URL(homeUrl).origin; } catch {}
  const actualHost = (() => { try { return new URL(homeUrl).hostname.replace(/^www\./, ""); } catch { return domain; } })();
  if (baseDomain(actualHost) !== baseDomain(domain)) return { found: null as any, tried: 1, err: `redirected to ${actualHost}` };
  const check = (html: string, url: string) => {
    const c = pickContacts(html, { fromJobPost: false, requireCompanyDomain: true, companyDomain: domain, countryHint: country });
    const hiringPage = HIRING_PAGE.test(url.replace(/^https?:\/\/[^/]+/, ""));
    const waOk = c.whatsapp && (hiringPage || /(career|job|hiring|recruit|apply|resume|\bcv\b|vacanc)/i.test(c.whatsappEvidence));
    if (c.email || waOk) return { email: c.email, whatsapp: waOk ? c.whatsapp : null, evidence: [c.email ? c.emailEvidence : "", waOk ? c.whatsappEvidence : ""].filter(Boolean).join(" || "), url };
    return null;
  };
  if (homeHtml) {
    const r = check(homeHtml, homeUrl);
    if (r) return { found: r, tried: 1 };
    for (const m of homeHtml.matchAll(/href="([^"#]+)"/gi)) {
      let u = m[1];
      try { u = new URL(u, origin).toString(); } catch { continue; }
      try { if (baseDomain(new URL(u).hostname) !== baseDomain(domain)) continue; } catch { continue; }
      if (/\.(pdf|jpg|png|gif|svg|css|js|zip|mp4)(\?|$)/i.test(u)) continue;
      const path = u.replace(/^https?:\/\/[^/]+/, "");
      if (/(career|jobs?\b|join|hiring|work-?with-?us|employment|vacanc|opportunit|contact)/i.test(path) && !seen.has(u)) {
        seen.add(u);
        queue.push(u);
      }
    }
  }
  for (const p of PATHS) {
    const u = origin + p;
    if (!seen.has(u) && !seen.has(u + "/")) { seen.add(u); queue.push(u); }
  }
  // careers-ish links first, contact last
  queue.sort((a, b) => Number(/contact|about/i.test(a)) - Number(/contact|about/i.test(b)));
  let tried = 1;
  for (const u of queue.slice(0, 7)) {
    if (Date.now() - T0 > BUDGET) break;
    const p = await get(u);
    tried++;
    if (!p.ok || !p.text) continue;
    try { if (baseDomain(new URL(p.url).hostname) !== baseDomain(domain)) continue; } catch {}
    const r = check(p.text, p.url);
    if (r) return { found: r, tried };
  }
  return { found: null as any, tried };
}

async function handle(n: NoContact) {
  const cands = candidateDomains(n);
  if (!cands.length) {
    S.done[n.id] = "no-domain";
    return;
  }
  for (const { domain, why } of cands) {
    if (S.domainDone[domain] && !S.domainDone[domain].startsWith("found")) continue;
    const res = await crawl(domain, n.country);
    if (!res.found) {
      S.domainDone[domain] = "none:" + (res.err || res.tried);
      continue;
    }
    const f = res.found;
    const out = await saveLead({
      company: n.company,
      domain,
      website: `https://${domain}`,
      country: n.country,
      email: f.email,
      whatsapp: f.whatsapp,
      jobTitle: n.title,
      jobUrl: n.url,
      contactUrl: f.url,
      evidence: f.evidence,
      source: "linkedin-guest+site",
      externalId: `linkedin:${n.id}`,
    });
    S.domainDone[domain] = "found:" + out;
    S.done[n.id] = "save:" + out;
    S.saved[out] = (S.saved[out] || 0) + 1;
    console.log(`  => ${out} | ${n.company} [${n.country}] ${f.email || ""} ${f.whatsapp ? "WA " + f.whatsapp : ""} @ ${f.url} (${why})`);
    return;
  }
  S.done[n.id] = S.done[n.id] || "no-contact-on-site";
}

async function main() {
  const loop = process.env.SITES_LOOP === "1";
  for (;;) {
    let main: any = {};
    try { main = JSON.parse(fs.readFileSync(MAIN_STATE, "utf8")); } catch {}
    const list: NoContact[] = (main.noContact || []).filter((n: NoContact) => !S.done[n.id]);
    const seenCo = new Set<string>();
    const work = list.filter(n => {
      const k = n.company.toLowerCase();
      if (seenCo.has(k)) { S.done[n.id] = "dup-company"; return false; }
      seenCo.add(k);
      return true;
    });
    console.log(`[sites] queue=${work.length} (t=${Math.round((Date.now() - T0) / 1000)}s)`);
    let i = 0;
    await Promise.all(Array.from({ length: CONC }, async () => {
      while (i < work.length && Date.now() - T0 < BUDGET) {
        const n = work[i++];
        try { await handle(n); } catch (e: any) { S.done[n.id] = "error"; console.log("  ! " + n.company + " " + (e?.message || e)); }
        ck.save();
      }
    }));
    ck.save();
    if (!loop || Date.now() - T0 > BUDGET - 30_000) break;
    await sleep(25_000);
  }
  const outcomes: Record<string, number> = {};
  for (const v of Object.values(S.done)) outcomes[v.split(":")[0]] = (outcomes[v.split(":")[0]] || 0) + 1;
  console.log("sites outcomes:", JSON.stringify(outcomes), "saved:", JSON.stringify(S.saved));
  printStats("linkedin-sites");
  await prisma.$disconnect();
}

main().catch(async e => { console.error("fatal", e); ck.save(); await prisma.$disconnect(); process.exit(1); });
