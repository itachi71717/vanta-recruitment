// Seek AU / NZ: search API (au.seek.com/api/jobsearch/v5/search) + public GraphQL jobDetails for full ad content.
// Usage: LEAD_AGENT=au-boards npx tsx scripts/sources/au-boards/seek.ts [AU|NZ]
import { randomUUID } from "crypto";
import {
  fetchJson, fetchPage, htmlToText, isTargetRole, guessCountry, saveLead, printStats, checkpoint, sleep, wakeDB, stats,
} from "../../lib/leads";
import { isAgency, pickContacts, hasContact, contactNameFrom, domainOf, deadline } from "./common";

const SITE = (process.argv[2] || "AU").toUpperCase() === "NZ" ? "NZ" : "AU";
const CFG = SITE === "NZ"
  ? { siteKey: "NZ-Main", where: "All New Zealand", locale: "en-NZ", zone: "anz-2", host: "https://nz.seek.com", jobBase: "https://www.seek.co.nz/job/", hint: "NZ", source: "seek-nz" }
  : { siteKey: "AU-Main", where: "All Australia", locale: "en-AU", zone: "anz-1", host: "https://au.seek.com", jobBase: "https://www.seek.com.au/job/", hint: "AU", source: "seek-au" };

const KEYWORDS = [
  "telesales", "telemarketing", "telemarketer", "cold calling", "appointment setter", "inside sales",
  "business development representative", "sales development representative", "outbound sales", "lead generation",
  "call centre sales", "phone sales", "inbound sales", "sales consultant", "sales representative", "call centre",
  "customer service phone", "contact centre", "sales agent", "business development executive", "account executive",
  "solar sales", "closer", "fundraiser call centre", "customer service representative", "sdr", "bdr",
  "telephone sales", "appointment setting", "sales executive", "work from home sales", "remote sales",
];
const MAX_PAGES = Number(process.env.SEEK_MAX_PAGES || 12);
const RUN_SECONDS = Number(process.env.RUN_SECONDS || 500);
const CONC = Number(process.env.SEEK_CONC || 3);

type Item = { id: string; title: string; company: string; loc: string; cc: string; teaser: string };
const ck = checkpoint(`scripts/sources/au-boards/state-seek-${SITE}.json`, {
  searched: {} as Record<string, number>, // keyword -> last page fetched (-1 = exhausted)
  queue: [] as Item[],
  done: {} as Record<string, 1>,
  seen: {} as Record<string, 1>,
  counts: { searched: 0, filtered: 0, fetched: 0, withContact: 0, agency: 0, notTarget: 0, phoneField: 0, saved: 0 },
});
const S = ck.state;
const timeUp = deadline(RUN_SECONDS);
function safeSave() {
  for (let i = 0; i < 5; i++) {
    try { ck.save(); return; } catch (e: any) { const t = Date.now() + 200; while (Date.now() < t) {} }
  }
  console.log("  (checkpoint save failed, will retry later)");
}
const sessionId = randomUUID();

// The search API stops at ~5 pages (500 results) per query, so big keywords are re-run per state/region.
const REGIONS = SITE === "NZ"
  ? ["Auckland", "Wellington", "Canterbury", "Waikato", "Bay of Plenty", "Otago", "Manawatu", "Hawkes Bay", "Northland", "Taranaki", "Nelson", "Southland"]
  : ["New South Wales NSW", "Victoria VIC", "Queensland QLD", "Western Australia WA", "South Australia SA",
     "Australian Capital Territory ACT", "Tasmania TAS", "Northern Territory NT", "All Sydney NSW", "All Melbourne VIC", "All Brisbane QLD"];

async function searchPhase() {
  const tasks: [string, string][] = [];
  for (const kw of KEYWORDS) tasks.push([kw, CFG.where]);
  for (const kw of KEYWORDS) for (const reg of REGIONS) tasks.push([kw, reg]);
  for (const [kw, where] of tasks) {
    const key = `${kw}|${where}`;
    if (where !== CFG.where) {
      // only split keywords whose national search was capped
      const nat = S.searched[`${kw}|${CFG.where}|total`] || 0;
      if (nat <= 500) continue;
    }
    let page = S.searched[key] || 0;
    if (page < 0) continue;
    while (page < MAX_PAGES && !timeUp()) {
      page++;
      const url = `${CFG.host}/api/jobsearch/v5/search?siteKey=${CFG.siteKey}&where=${encodeURIComponent(where)}&keywords=${encodeURIComponent(kw)}&page=${page}&pageSize=100&locale=${CFG.locale}`;
      const r = await fetchJson<any>(url);
      if (!r.ok) {
        console.log(`search ${kw} p${page} -> ${r.status} ${r.error?.slice(0, 80)}`);
        if (r.status === 429 || r.status === 403) { await sleep(20000); page--; continue; }
        break;
      }
      if (page === 1 && where === CFG.where) S.searched[`${kw}|${CFG.where}|total`] = Number(r.data?.totalCount || 0);
      const data: any[] = r.data?.data || [];
      let added = 0;
      for (const x of data) {
        const id = String(x.id);
        if (S.seen[id]) continue;
        S.seen[id] = 1;
        S.counts.searched++;
        const company = (x.companyName || x.advertiser?.description || "").trim();
        const teaser = [x.teaser, ...(x.bulletPoints || [])].filter(Boolean).join(" ");
        if (!isTargetRole(x.title || "", teaser)) { S.counts.notTarget++; continue; }
        if (company && company !== "Private Advertiser" && isAgency(company)) { S.counts.agency++; continue; }
        S.queue.push({ id, title: x.title || "", company, loc: x.locations?.[0]?.label || "", cc: x.locations?.[0]?.countryCode || CFG.hint, teaser: teaser.slice(0, 300) });
        added++;
      }
      console.log(`search [${SITE}] "${kw}" @${where} p${page}: ${data.length} results, +${added} queued (total ${r.data?.totalCount}) queue=${S.queue.length}`);
      S.searched[key] = data.length < 100 ? -1 : page;
      safeSave();
      if (data.length < 100) break;
      await sleep(700);
    }
    if (timeUp()) break;
  }
}

const GQL = `query jobDetails($jobId: ID!, $jobDetailsViewedCorrelationId: String!, $sessionId: String!, $locale: Locale!, $zone: Zone!) { jobDetails(id: $jobId, tracking: {channel: "WEB", jobDetailsViewedCorrelationId: $jobDetailsViewedCorrelationId, sessionId: $sessionId}) { job { id title isExpired phoneNumber content(platform: WEB) shareLink(platform: WEB, zone: $zone, locale: $locale) advertiser { id name(locale: $locale) } location { label(locale: $locale, type: LONG) } } companyProfile(zone: $zone) { id name overview { website { url } } } } }`;

let backoff = 0;
async function detail(it: Item) {
  const body = JSON.stringify({
    operationName: "jobDetails",
    variables: { jobId: it.id, jobDetailsViewedCorrelationId: randomUUID(), sessionId, locale: CFG.locale, zone: CFG.zone },
    query: GQL,
  });
  const p = await fetchPage(`${CFG.host}/graphql`, {
    method: "POST",
    body,
    headers: { "Content-Type": "application/json", Accept: "application/json", "seek-request-brand": "seek", "seek-request-country": SITE },
  });
  if (p.status === 429 || p.status === 403 || p.status === 0 || p.status >= 500) {
    backoff++;
    console.log(`  gql ${it.id} -> ${p.status} ${p.error || ""} (backoff ${backoff})`);
    await sleep(Math.min(60000, 5000 * backoff));
    return false; // retry later
  }
  backoff = 0;
  S.done[it.id] = 1;
  S.counts.fetched++;
  let j: any = null;
  try { j = JSON.parse(p.text); } catch { return true; }
  const job = j?.data?.jobDetails?.job;
  if (!job || job.isExpired) return true;
  const prof = j?.data?.jobDetails?.companyProfile;
  const advertiser = (job.advertiser?.name || it.company || "").trim();
  const company = (prof?.name || advertiser || "").trim();
  const html: string = job.content || "";
  const text = htmlToText(html);
  if (isAgency(advertiser, text) || isAgency(company)) { S.counts.agency++; return true; }
  if (!isTargetRole(job.title || it.title, text) || /recruit(?:er|ment)/i.test(job.title || it.title)) { S.counts.notTarget++; return true; }
  // The ad body, plus the advertiser's own contact phone field on the ad (shown on the job ad), labelled so evidence is explicit.
  let raw = html;
  if (job.phoneNumber) { S.counts.phoneField++; raw += `<p>Seek job ad contact phone (advertiser-supplied): ${job.phoneNumber}</p>`; }
  const c = pickContacts(raw, { fromJobPost: true, countryHint: CFG.hint });
  if (!hasContact(c)) return true;
  S.counts.withContact++;
  const website = prof?.overview?.website?.url || null;
  const loc = `${job.location?.label || it.loc} ${it.cc}`;
  const country = it.cc && it.cc !== "AU" && it.cc !== "NZ" ? guessCountry(loc + " " + text, CFG.hint) : (it.cc || CFG.hint);
  const evidence = c.email ? c.emailEvidence : c.whatsapp ? c.whatsappEvidence : c.phoneEvidence;
  const contactName = contactNameFrom(c.phoneEvidence || "") || contactNameFrom(c.emailEvidence || "");
  const jobUrl = (job.shareLink || "").split("?")[0] || CFG.jobBase + it.id;
  const res = await saveLead({
    company: company === "Private Advertiser" ? "" : company,
    domain: domainOf(website),
    website,
    country,
    email: c.email,
    whatsapp: c.whatsapp,
    phone: c.phone,
    contactName,
    jobTitle: job.title || it.title,
    jobUrl,
    evidence: [evidence, c.email && c.phone ? c.phoneEvidence : ""].filter(Boolean).join(" || "),
    source: CFG.source,
    description: text.slice(0, 4000),
    externalId: `seek-${it.id}`,
  });
  if (res === "created" || res === "updated") S.counts.saved++;
  return true;
}

let searching = true;
async function detailPhase() {
  let i = 0;
  const worker = async (w: number) => {
    while (!timeUp()) {
      const it = S.queue.shift();
      if (!it) {
        if (!searching) return;
        await sleep(2000);
        continue;
      }
      if (S.done[it.id]) continue;
      const ok = await detail(it);
      if (!ok) S.queue.push(it);
      if (++i % 25 === 0) { safeSave(); console.log(`  [${SITE}] fetched=${S.counts.fetched} contact=${S.counts.withContact} saved=${S.counts.saved} queue=${S.queue.length}`); }
      await sleep(900 + Math.random() * 300);
    }
  };
  await Promise.all(Array.from({ length: CONC }, (_, w) => worker(w)));
  safeSave();
}

(async () => {
  await wakeDB();
  const s = (process.env.SKIP_SEARCH !== "1" ? searchPhase() : Promise.resolve()).finally(() => { searching = false; });
  await Promise.all([s, detailPhase()]);
  safeSave();
  console.log(`[seek ${SITE}] counts=${JSON.stringify(S.counts)} queue=${S.queue.length}`);
  printStats();
  process.exit(0);
})();
