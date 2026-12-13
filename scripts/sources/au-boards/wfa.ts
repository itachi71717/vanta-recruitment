// Workforce Australia (Australian Government job board): public vacancies API.
// Direct-employer vacancies expose contactName/contactNumber/contactEmail, which the site renders as
// "Please phone <name> at <employer> on <number>" / "Please submit a written application to <email>".
import {
  fetchJson, htmlToText, isTargetRole, saveLead, printStats, checkpoint, sleep, wakeDB,
} from "../../lib/leads";
import { isAgency, pickContacts, hasContact, deadline, isPhoneSalesRole } from "./common";

const BASE = "https://www.workforceaustralia.gov.au/api/v1/global/vacancies";
// ANZSCO/OSCA occupation codes as used by the WFA API (verified): telemarketers, sales reps, technical/ICT sales,
// call-centre operators/team leaders, information officers.
const OCCUPATIONS = ["6393", "6113", "2254", "2252", "541112", "541111", "5412", "639211", "611211", "621111"];
const KEYWORDS_UNUSED = [
  "telesales", "telemarketing", "telemarketer", "cold calling", "appointment setter", "inside sales", "outbound sales",
  "business development", "sales development", "lead generation", "call centre", "contact centre", "phone sales",
  "sales consultant", "sales representative", "sales agent", "customer service representative", "customer service officer",
  "inbound sales", "sales executive", "account manager", "fundraiser", "door to door sales", "retail sales", "sales assistant",
  "customer service", "sales",
];
const MAX_PAGES = Number(process.env.WFA_MAX_PAGES || 200);
const RUN_SECONDS = Number(process.env.RUN_SECONDS || 500);
const timeUp = deadline(RUN_SECONDS);

const ck = checkpoint("scripts/sources/au-boards/state-wfa.json", {
  page: {} as Record<string, number>,
  queue: [] as { id: number; title: string }[],
  done: {} as Record<string, 1>,
  seen: {} as Record<string, 1>,
  counts: { results: 0, direct: 0, target: 0, fetched: 0, withContact: 0, saved: 0, agency: 0 },
});
const S = ck.state;
function save() {
  for (let i = 0; i < 5; i++) {
    try { ck.save(); return; } catch { const t = Date.now() + 200; while (Date.now() < t) {} }
  }
}

function instruction(v: any): string {
  const who = v.contactName && v.employerName && v.contactName !== v.employerName ? `${v.contactName} at ${v.employerName}` : v.contactName || v.employerName || "";
  const num = v.contactNumber || "";
  const email = v.contactEmail || "";
  switch (v.howToApplyCode) {
    case "ATR": case "RBR": return num ? `Please phone ${who} on ${num}` : "";
    case "CRIT": return `Please obtain a copy of the selection criteria from ${who} by phoning ${num}${email ? ` or email ${email}` : ""}`;
    case "SPCL": return num ? `Please phone ${who} by phoning ${num}` : "";
    case "FORM": return `Please obtain the employer's application form by contacting ${who} by phoning ${num}${email ? ` or email ${email}` : ""}`;
    case "WAPP": return email ? `Please submit a written application to ${who} at ${email}` : "";
    case "EMAI": return email ? `Please submit a written application to ${email}` : "";
  }
  return "";
}

let searching = true;
async function searchPhase() {
  for (const kw of OCCUPATIONS.map(o => "occ:" + o)) {
    let page = S.page[kw] || 0;
    if (page < 0) continue;
    while (page < MAX_PAGES && !timeUp()) {
      page++;
      const r = await fetchJson<any>(`${BASE}/?occupationCodes=${kw.slice(4)}&pageNumber=${page}&pageSize=20`);
      if (!r.ok) {
        console.log(`search ${kw} p${page} -> ${r.status}`);
        if (r.status === 429 || r.status >= 500 || r.status === 0) { await sleep(15000); page--; continue; }
        break;
      }
      const res: any[] = r.data?.results || [];
      let added = 0;
      for (const { result: x } of res) {
        const id = String(x.vacancyId);
        if (S.seen[id]) continue;
        S.seen[id] = 1;
        S.counts.results++;
        if (x.isExternalJob) continue;
        S.counts.direct++;
        const desc = htmlToText(x.description || "");
        if (!isPhoneSalesRole(x.title || "", desc)) continue;
        S.counts.target++;
        S.queue.push({ id: x.vacancyId, title: x.title });
        added++;
      }
      S.page[kw] = res.length < 20 ? -1 : page;
      if (page % 5 === 0 || res.length < 20) console.log(`search "${kw}" p${page}: ${res.length} res, +${added} (total ${r.data?.totalCount}) queue=${S.queue.length}`);
      save();
      if (res.length < 20) break;
      await sleep(500);
    }
    if (timeUp()) break;
  }
}

async function detailWorker() {
  while (!timeUp()) {
    const it = S.queue.shift();
    if (!it) { if (!searching) return; await sleep(1500); continue; }
    if (S.done[it.id]) continue;
    const r = await fetchJson<any>(`${BASE}/${it.id}`);
    if (!r.ok) {
      if (r.status === 429 || r.status >= 500 || r.status === 0) { S.queue.push(it); await sleep(10000); }
      else S.done[it.id] = 1;
      continue;
    }
    S.done[it.id] = 1;
    S.counts.fetched++;
    const v = r.data;
    const company = (v.employerName || "").trim();
    const descHtml = v.description || "";
    const text = htmlToText(descHtml);
    if (isAgency(company, text)) { S.counts.agency++; continue; }
    const instr = instruction(v);
    const raw = `${descHtml}<p>How to apply: ${instr}</p>`;
    const c = pickContacts(raw, { fromJobPost: true, countryHint: "AU" });
    if (!hasContact(c)) continue;
    S.counts.withContact++;
    const contactName = v.contactName && /^[A-Z][a-z'-]+(?:\s+[A-Z][a-z'-]+){0,2}$/.test(v.contactName.trim()) && !/(manager|recruit|hr|team|office|admin)/i.test(v.contactName) ? v.contactName.trim() : null;
    const res = await saveLead({
      company,
      website: v.websiteUrl || null,
      country: "AU",
      email: c.email,
      whatsapp: c.whatsapp,
      phone: c.phone,
      contactName,
      jobTitle: v.title || it.title,
      jobUrl: `https://www.workforceaustralia.gov.au/individuals/jobs/details/${it.id}`,
      evidence: [c.emailEvidence, c.phoneEvidence, c.whatsappEvidence].filter(Boolean).join(" || "),
      source: "workforce-australia",
      description: text.slice(0, 4000),
      externalId: `wfa-${it.id}`,
    });
    if (res === "created" || res === "updated") S.counts.saved++;
    if (S.counts.fetched % 20 === 0) { save(); console.log(`  fetched=${S.counts.fetched} contact=${S.counts.withContact} saved=${S.counts.saved} queue=${S.queue.length}`); }
    await sleep(600);
  }
}

(async () => {
  await wakeDB();
  const s = searchPhase().finally(() => { searching = false; });
  await Promise.all([s, detailWorker(), detailWorker()]);
  save();
  console.log(`[wfa] counts=${JSON.stringify(S.counts)} queue=${S.queue.length}`);
  printStats();
  process.exit(0);
})();
