// Web-search long-tail verifier.
// Reads candidate URLs found via web search (candidates.txt: "url | company | title | country" per line),
// fetches each live page, confirms it is a current posting for a target role, extracts a REAL contact
// with pickContacts (never guessed), and saves through saveLead. Resumable via state.json.
import * as fs from "fs";
import {
  fetchPage,
  fetchJson,
  htmlToText,
  decodeEntities,
  pickContacts,
  isTargetRole,
  guessCountry,
  saveLead,
  printStats,
  checkpoint,
  sleep,
  TARGET_ROLE_RE,
  prisma,
} from "../../lib/leads";

const DIR = "scripts/sources/web-search";
const CAND = `${DIR}/candidates.txt`;
const RESULTS = `${DIR}/results.jsonl`;
const DRY = !!process.env.DRY;
const ONLY = process.env.ONLY || ""; // substring filter on URL
const RETRY = !!process.env.RETRY; // re-process URLs already done

const ck = checkpoint(`${DIR}/state.json`, { done: {} as Record<string, string> });
const TODAY = new Date("2026-12-12T00:00:00Z");
const DEADLINE = Date.now() + (Number(process.env.BUDGET_S || 500) * 1000);

type Cand = { url: string; company: string; title: string; country: string; source: string };

function loadCands(): Cand[] {
  const out: Cand[] = [];
  const seen = new Set<string>();
  for (const line of fs.readFileSync(CAND, "utf8").split(/\r?\n/)) {
    const l = line.trim();
    if (!l || l.startsWith("#")) continue;
    const [url, company = "", title = "", country = "", source = ""] = l.split(/\s*\|\s*/).map(s => s.trim());
    if (!/^https?:\/\//.test(url) || seen.has(url)) continue;
    seen.add(url);
    out.push({ url, company, title, country, source });
  }
  return out;
}

const lastHit = new Map<string, number>();
async function politeFetch(url: string, asJson = false): Promise<{ status: number; text: string; finalUrl: string; json?: any }> {
  const host = new URL(url).host;
  for (;;) {
    const last = lastHit.get(host) || 0;
    const wait = last + 800 - Date.now();
    if (wait <= 0) break;
    await sleep(wait);
  }
  lastHit.set(host, Date.now());
  if (asJson) {
    const r = await fetchJson(url, { timeoutMs: 20000 });
    return { status: r.status, text: r.data ? JSON.stringify(r.data) : "", finalUrl: url, json: r.data };
  }
  let p = await fetchPage(url, { timeoutMs: 20000 });
  if (p.status === 429) {
    await sleep(8000);
    p = await fetchPage(url, { timeoutMs: 20000 });
  }
  return { status: p.status, text: p.text, finalUrl: p.url };
}

function jsonLdPostings(html: string): any[] {
  const out: any[] = [];
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const j = JSON.parse(m[1].trim().replace(/^<!\[CDATA\[|\]\]>$/g, ""));
      const stack: any[] = Array.isArray(j) ? [...j] : [j];
      while (stack.length) {
        const x = stack.shift();
        if (!x || typeof x !== "object") continue;
        if (Array.isArray(x["@graph"])) stack.push(...x["@graph"]);
        const t = x["@type"];
        if (t === "JobPosting" || (Array.isArray(t) && t.includes("JobPosting"))) out.push(x);
      }
    } catch {}
  }
  return out;
}

const CC: Record<string, string> = {
  us: "US", usa: "US", "united states": "US", "united states of america": "US",
  gb: "UK", uk: "UK", "united kingdom": "UK", england: "UK", scotland: "UK", wales: "UK", "great britain": "UK",
  au: "AU", aus: "AU", australia: "AU", ca: "CA", can: "CA", canada: "CA", nz: "NZ", "new zealand": "NZ",
  ie: "IE", ireland: "IE", ph: "PH", philippines: "PH", za: "ZA", "south africa": "ZA", in: "IN", india: "IN",
};
function ldCountry(jp: any): string {
  const locs = ([] as any[]).concat(jp?.jobLocation || [], jp?.applicantLocationRequirements || []);
  for (const l of locs) {
    const a = l?.address || l;
    let c = a?.addressCountry ?? a?.name;
    if (c && typeof c === "object") c = c.name || c.identifier;
    if (typeof c === "string") {
      const k = CC[c.trim().toLowerCase()];
      if (k) return k;
    }
  }
  return "";
}

function stripChrome(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<header[\s\S]*?<\/header>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ");
}

const HIRING_EVIDENCE =
  /(resume|résumé|\bcv\b|cover letter|apply|applicat|candidate|position|role|hiring|interview|job|vacanc|opening|recruit|careers?|join (?:our|the) team|send (?:your|us)|email (?:your|us)|text|whatsapp|dm\b)/i;
const CLOSED =
  /(no longer accepting applications|this (?:job|position|posting|role) (?:is|has been) (?:closed|filled|expired|removed)|position has been filled|job (?:posting )?(?:has )?expired|this position is no longer (?:available|open)|no longer available|job is no longer|vacancy (?:has )?(?:closed|expired)|applications? (?:are |is )?(?:now )?closed)/i;
const AGENCY_FOR_CLIENT =
  /(on behalf of (?:our|a|one of our) (?:valued )?clients?|our client,? (?:a|an|is|based)|our client is|we are recruiting for (?:a|an|our) client|working with (?:a|an) (?:leading|growing|well[- ]established)?\s*client)/i;

function titleFromHtml(html: string): string {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i)?.[1];
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  return decodeEntities(htmlToText(og || h1 || t || "")).replace(/\s+/g, " ").trim().slice(0, 200);
}

function log(rec: any) {
  fs.appendFileSync(RESULTS, JSON.stringify({ t: new Date().toISOString(), ...rec }) + "\n");
}

async function process1(c: Cand): Promise<string> {
  let url = c.url;
  let html = "";
  let status = 0;
  let finalUrl = url;
  let jp: any = null;
  let apiJson: any = null;

  // ATS pages that render client-side: read the posting's own public JSON endpoint.
  const wk = url.match(/apply\.workable\.com\/([^/]+)\/(?:j|jobs\/view)\/([A-Z0-9]+)/i);
  const wj = url.match(/jobs\.workable\.com\/(?:jobs|view)\/([0-9a-f-]{36})/i);
  if (wk) c = { ...c, url: `https://apply.workable.com/${wk[1]}/j/${wk[2]}/` };
  if (wj) c = { ...c, url: `https://jobs.workable.com/view/${wj[1]}` };
  const bb = url.match(/https?:\/\/([^.]+)\.bamboohr\.com\/(?:careers|jobs)\/(?:view\.php\?id=)?(\d+)/i);
  const ash = url.match(/jobs\.ashbyhq\.com\/([^/]+)\/([0-9a-f-]{36})/i);
  if (wk) {
    const r = await politeFetch(`https://apply.workable.com/api/v2/accounts/${wk[1]}/jobs/${wk[2]}`, true);
    status = r.status;
    apiJson = r.json;
    if (apiJson) {
      html = [apiJson.description, apiJson.requirements, apiJson.benefits].filter(Boolean).join("\n");
      jp = {
        title: apiJson.title,
        hiringOrganization: { name: c.company },
        jobLocation: [{ address: { addressCountry: apiJson.location?.countryCode || apiJson.location?.country } }],
        datePosted: apiJson.published,
      };
      if (apiJson.state && apiJson.state !== "published") jp.closed = true;
      if (!c.company) {
        const acct = await politeFetch(`https://apply.workable.com/api/v1/accounts/${wk[1]}`, true);
        if (acct.json?.name) jp.hiringOrganization = { name: acct.json.name, url: acct.json.url };
      }
    }
  } else if (wj) {
    const r = await politeFetch(`https://jobs.workable.com/api/v1/jobs/${wj[1]}`, true);
    status = r.status;
    const j = r.json;
    if (j) {
      html = [j.description, j.requirementsSection, j.requirements, j.benefitsSection, j.benefits].filter(x => typeof x === "string").join("\n");
      const comp = j.company || {};
      const loc = j.location || (Array.isArray(j.locations) ? j.locations[0] : {}) || {};
      jp = {
        title: j.title,
        hiringOrganization: { name: comp.title || comp.name || c.company, url: comp.website || comp.url },
        jobLocation: [{ address: { addressCountry: loc.countryCode || loc.countryName || loc.country || "" } }],
        datePosted: j.created || j.publishedAt || j.published,
      };
    }
  } else if (bb) {
    const r = await politeFetch(`https://${bb[1]}.bamboohr.com/careers/${bb[2]}/detail`, true);
    status = r.status;
    const jo = r.json?.result?.jobOpening;
    if (jo) {
      html = jo.description || "";
      jp = {
        title: jo.jobOpeningName,
        hiringOrganization: { name: c.company },
        jobLocation: [{ address: { addressCountry: jo.location?.addressCountry || jo.atsLocation?.country || "" } }],
        datePosted: jo.datePosted,
      };
    }
  } else if (url.match(/greenhouse\.io\/([^/]+)\/jobs\/(\d+)/i)) {
    const g = url.match(/greenhouse\.io\/([^/]+)\/jobs\/(\d+)/i)!;
    const r = await politeFetch(`https://boards-api.greenhouse.io/v1/boards/${g[1]}/jobs/${g[2]}`, true);
    status = r.status;
    const j = r.json;
    if (j) {
      html = decodeEntities(j.content || "");
      let compName = c.company;
      if (!compName) {
        const b = await politeFetch(`https://boards-api.greenhouse.io/v1/boards/${g[1]}`, true);
        compName = b.json?.name || "";
      }
      jp = { title: j.title, hiringOrganization: { name: compName }, jobLocation: [{ address: { addressCountry: "" } }], datePosted: j.first_published || j.updated_at };
      if (j.location?.name) html = `Location: ${j.location.name}\n` + html;
    }
  } else if (ash) {
    const r = await politeFetch(`https://api.ashbyhq.com/posting-api/job-board/${ash[1]}`, true);
    status = r.status;
    const job = (r.json?.jobs || []).find((j: any) => j.id === ash[2]);
    if (job) {
      html = job.descriptionHtml || "";
      jp = { title: job.title, hiringOrganization: { name: c.company }, jobLocation: [{ address: { addressCountry: job.address?.postalAddress?.addressCountry || "" } }], datePosted: job.publishedAt };
    } else if (r.json) status = 404;
  } else {
    const r = await politeFetch(url);
    status = r.status;
    html = r.text;
    finalUrl = r.finalUrl;
    jp = jsonLdPostings(html)[0] || null;
  }

  const base = { url: c.url, status };
  if (status === 403 || status === 503 || /cf-chl|challenge-platform|Just a moment\.\.\./i.test(html.slice(0, 5000))) {
    log({ ...base, outcome: "blocked" });
    return "blocked";
  }
  if (status < 200 || status >= 300 || !html) {
    log({ ...base, outcome: "http-fail" });
    return `http-${status}`;
  }

  const pageText = htmlToText(html);
  const pageTitle = titleFromHtml(html);
  if (jp?.closed || CLOSED.test(pageText.slice(0, 6000)) || /\b(404|not found)\b/i.test(pageTitle)) {
    log({ ...base, outcome: "closed", pageTitle });
    return "closed";
  }

  // Dates from JSON-LD.
  const posted = jp?.datePosted ? new Date(jp.datePosted) : null;
  const valid = jp?.validThrough ? new Date(jp.validThrough) : null;
  if (posted && !isNaN(+posted) && posted < new Date("2025-01-01")) {
    log({ ...base, outcome: "stale", posted: jp.datePosted });
    return "stale";
  }
  if (valid && !isNaN(+valid) && valid < TODAY) {
    log({ ...base, outcome: "expired", validThrough: jp.validThrough });
    return "expired";
  }

  const ldTitle = jp?.title ? decodeEntities(htmlToText(String(jp.title))) : "";
  const ldDescHtml = jp?.description ? String(jp.description) : "";
  let title = ldTitle || pageTitle || c.title;
  const descText = ldDescHtml ? htmlToText(ldDescHtml) : pageText;
  // Role check: page title / LD title, or the candidate's role title actually appears on the page.
  let roleOk = isTargetRole(title, descText);
  if (!roleOk && c.title && isTargetRole(c.title, descText) && pageText.toLowerCase().includes(c.title.toLowerCase())) {
    title = c.title;
    roleOk = true;
  }
  if (!roleOk) {
    log({ ...base, outcome: "not-target-role", title, pageTitle });
    return "not-target-role";
  }
  if (title.length > 120 || / [|–-] /.test(title)) {
    // Page titles like "Appointment Setter | Acme Solar" -> keep the role part.
    const parts = title.split(/\s+[|–-]\s+/).filter(Boolean);
    const rolePart = parts.find(p => TARGET_ROLE_RE.test(p));
    if (rolePart) title = rolePart.trim();
  }

  let company = (jp?.hiringOrganization?.name && String(jp.hiringOrganization.name)) || c.company || "";
  if (!company) {
    const rawTitle = decodeEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").replace(/\s+/g, " ").trim();
    if (/jobs\.lever\.co/.test(c.url)) company = rawTitle.split(/\s+[-–]\s+/)[0] || "";
    else if (/greenhouse\.io/.test(c.url)) company = rawTitle.match(/ at (.+)$/)?.[1] || "";
    else company = decodeEntities(html.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)/i)?.[1] || "");
  }
  company = decodeEntities(company).trim();
  if (!company) {
    log({ ...base, outcome: "no-company", title });
    return "no-company";
  }
  if (AGENCY_FOR_CLIENT.test(descText) && !/own|internal/i.test(c.source)) {
    log({ ...base, outcome: "agency-for-client", company, title });
    return "agency-for-client";
  }

  let country = ldCountry(jp) || c.country || guessCountry(`${title} ${descText.slice(0, 3000)}`, "US");
  if (country === "GB") country = "UK";
  if (!["US", "UK", "AU", "CA", "NZ", "IE"].includes(country)) {
    log({ ...base, outcome: "off-market", country, company, title });
    return "off-market";
  }
  const hint = country === "CA" ? "US" : country;

  // Contacts: prefer the posting body; fall back to the page minus header/footer/nav chrome.
  let ct = ldDescHtml ? pickContacts(ldDescHtml, { fromJobPost: true, countryHint: hint }) : null;
  if (!ct || (!ct.email && !ct.whatsapp && !ct.phone)) {
    ct = pickContacts(stripChrome(html), { fromJobPost: true, countryHint: hint });
  }
  let email = ct.email;
  let emailEv = ct.emailEvidence;
  // Generic inboxes (info@ etc) only count when the snippet is explicitly about applying/hiring.
  if (email && ct.emailKind === "job-post-inbox" && !HIRING_EVIDENCE.test(emailEv)) {
    email = null;
    emailEv = "";
  }
  let phone = ct.phone;
  let phoneEv = ct.phoneEvidence;
  if (phone && !HIRING_EVIDENCE.test(phoneEv)) {
    phone = null;
    phoneEv = "";
  }
  const whatsapp = ct.whatsapp;
  const waEv = ct.whatsappEvidence;
  if (!email && !whatsapp && !phone) {
    log({ ...base, outcome: "no-contact", company, title, country, rejected: ct.rejected.slice(0, 5) });
    return "no-contact";
  }

  let host = "";
  try {
    host = new URL(finalUrl).host.replace(/^www\./, "");
  } catch {}
  const ats = /(lever\.co|workable\.com|breezy\.hr|applytojob\.com|bamboohr\.com|recruitee\.com|greenhouse\.io|ashbyhq\.com|jazzhr|paylocity|myworkday|icims|indeed|ziprecruiter|glassdoor|linkedin|smartrecruiters|teamtailor|pinpointhq|rippling|jobvite|workforceaustralia|seek|gov\.uk|craigslist|hireology|isolvedhire|applicantpro|paycor|ukg|dayforce|careerplug|jobdiva|bullhorn|zohorecruit)/i.test(host);
  const orgUrl = jp?.hiringOrganization?.sameAs || jp?.hiringOrganization?.url || "";
  let domain: string | null = null;
  if (!ats && host) domain = host;
  else if (orgUrl) {
    try {
      domain = new URL(String(orgUrl)).host.replace(/^www\./, "");
    } catch {}
  }

  const evidence = [email ? emailEv : "", whatsapp ? waEv : "", phone ? phoneEv : ""].filter(Boolean).join(" || ");
  const rec = { ...base, company, title, country, email, whatsapp, phone, emailKind: ct.emailKind, evidence: evidence.slice(0, 300) };
  if (DRY) {
    log({ ...rec, outcome: "dry" });
    console.log(`  [dry] ${company} [${country}] ${email || ""} ${whatsapp || ""} ${phone || ""} | ${title}`);
    return "dry";
  }
  const res = await saveLead({
    company,
    domain,
    website: domain ? `https://${domain}` : null,
    country,
    email,
    whatsapp,
    phone,
    jobTitle: title,
    jobUrl: c.url,
    contactUrl: c.url,
    evidence,
    source: c.source ? `web-search:${c.source}` : "web-search",
    description: descText.slice(0, 4000),
  });
  log({ ...rec, outcome: res });
  return res;
}

async function main() {
  const cands = loadCands().filter(c => (RETRY || !ck.state.done[c.url]) && (!ONLY || c.url.includes(ONLY)));
  console.log(`candidates to process: ${cands.length}`);
  const tally: Record<string, number> = {};
  let i = 0;
  const worker = async () => {
    while (i < cands.length && Date.now() < DEADLINE) {
      const c = cands[i++];
      let r = "error";
      try {
        r = await process1(c);
      } catch (e: any) {
        r = "exception";
        log({ url: c.url, outcome: "exception", err: String(e?.message || e).slice(0, 200) });
      }
      tally[r] = (tally[r] || 0) + 1;
      if (!DRY && r !== "exception") {
        ck.state.done[c.url] = r;
        ck.save();
      }
      console.log(`${r.padEnd(18)} ${c.url}`);
    }
  };
  await Promise.all(Array.from({ length: Number(process.env.CONC || 6) }, worker));
  console.log("tally:", JSON.stringify(tally));
  printStats();
  await prisma.$disconnect();
}

main().catch(async e => {
  console.error(e);
  printStats();
  await prisma.$disconnect();
  process.exit(1);
});
