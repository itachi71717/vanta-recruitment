// VirtualStaff.ph public job posts -> leads.
// Uses the same public JSON endpoint the /en-ph/find-jobs page calls (POST /api/external/job-list).
// Contacts come ONLY from the publicly displayed job text (job_desc / bonus_structure) via pickContacts.
// The API also returns the employer's account email (employer_email) — that is NOT published for applicants,
// so it is deliberately removed before any extraction and never used.
import {
  fetchJson, htmlToText, decodeEntities, pickContacts, isTargetRole, guessCountry, saveLead, printStats, checkpoint,
  sleep, prisma, stats,
} from "../../lib/leads";
import { extractCompany, pickCountry, slugify, countryFromPhone } from "./common";

const API = "https://www.virtualstaff.ph/api/external/job-list";
const CUTOFF = new Date(process.env.VS_CUTOFF || "2026-03-01T00:00:00Z"); // last updated within ~9 months and still open
const DRY = process.env.DRY === "1";
const T0 = Date.now();
const BUDGET_MS = Number(process.env.BUDGET_MS || 480000);

const ck = checkpoint(DRY ? "scripts/sources/onlinejobs/state-vs-dry.json" : "scripts/sources/onlinejobs/state-vs.json", {
  done: [] as string[],
  skip: 0,
  finished: false,
  log: {} as Record<string, number>,
});
const done = new Set(ck.state.done);
const bump = (k: string) => (ck.state.log[k] = (ck.state.log[k] || 0) + 1);

function jobUrl(j: any) {
  let r = [j._id, slugify(j.job_title || j.job_name || "job")].join("/");
  r = r.replace(/--/g, "");
  r = r.split("-").slice(0, 10).join("-").slice(0, 80);
  return `https://www.virtualstaff.ph/jobs-in-philippines/${r}`;
}

const AGENCY_FOR_CLIENT = /\b(our client|on behalf of (?:our|a|an) (?:client|partner)|for (?:a|our) (?:us-based |u\.s\.\s*|australian |uk )?client\b|client of ours)/i;

async function handle(j: any) {
  const id = j._id;
  if (done.has(id)) return;
  done.add(id);
  ck.state.done.push(id);
  if (j.is_deleted || !j.is_active || j.is_expired || !j.job_verified || j.job_status === "rejected") return bump("not-live");
  const updated = new Date(j.updated_time || j.created_time);
  if (updated < CUTOFF) return bump("too-old");
  const title = decodeEntities(j.job_title || j.job_name || "").trim();
  // Only fields shown publicly on the job page. employer_email is intentionally excluded.
  const descHtml = decodeEntities(j.job_desc || "");
  const extra = [j.bonus_structure || ""].join("\n");
  const raw = `${descHtml}\n${extra}`;
  const text = htmlToText(raw);
  if (!isTargetRole(title, text)) return bump("not-target");
  const hint0 = guessCountry(`${title}\n${text}`, "US");
  const hint = /(\+63|\b09\d{2}[\s-]?\d{3}[\s-]?\d{4}\b)/.test(text) ? "PH" : ["US", "CA", "UK", "AU", "NZ", "IE"].includes(hint0) ? hint0 : "US";
  const c = pickContacts(raw, { fromJobPost: true, countryHint: hint });
  if (!c.email && !c.whatsapp && !c.phone) {
    if (c.rejected.length) console.log(`   (rejected contacts in "${title.slice(0, 40)}": ${JSON.stringify(c.rejected.slice(0, 3))})`);
    return bump("no-contact");
  }
  if (AGENCY_FOR_CLIENT.test(text)) return bump("agency-for-client");
  const website = (j.website || "").trim() || null;
  const domain = website ? website.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "") : null;
  let company = (j.company_name || "").trim() || extractCompany(text) || "";
  if (!company && domain && /\./.test(domain)) company = domain;
  const country = pickCountry(`${title}\n${text}`, c.whatsapp || c.phone);
  const onlyPH = [c.whatsapp, c.phone].filter(Boolean).every(p => countryFromPhone(p) === "PH") && !c.email;
  if (onlyPH && !["US", "UK", "AU", "CA", "NZ", "IE"].includes(country)) return bump("ph-only-contact");
  const createdBy = (j.created_by || "").trim();
  const contactName = createdBy && createdBy.split(/\s+/).length >= 2 && text.toLowerCase().includes(createdBy.toLowerCase()) ? createdBy : null;
  const evidence = [c.emailEvidence, c.whatsappEvidence, c.phoneEvidence].filter(Boolean).join(" || ");
  const url = jobUrl(j);
  const lead = {
    company,
    domain,
    website,
    country,
    email: c.email,
    whatsapp: c.whatsapp,
    phone: c.phone,
    contactName,
    jobTitle: title,
    jobUrl: url,
    evidence,
    source: "virtualstaff.ph",
    description: `${text.slice(0, 3000)}\n[VirtualStaff.ph post created ${String(j.created_time).slice(0, 10)}, last updated ${updated.toISOString().slice(0, 10)}, open]`,
    externalId: `vs:${id}`,
  };
  if (DRY) {
    console.log(`  [dry] ${company || "(no name)"} [${country}] ${c.email || ""} ${c.whatsapp ? "WA " + c.whatsapp : ""} ${c.phone ? "tel " + c.phone : ""} | ${title.slice(0, 50)} | ${url}`);
    console.log(`        ev: ${evidence.slice(0, 200)}`);
    return bump("dry");
  }
  const r = await saveLead(lead);
  bump(r);
  if (r.startsWith("skipped")) console.log(`  - ${r} ${company || "(no name)"} | ${c.email || c.whatsapp || c.phone} | ${title.slice(0, 50)}`);
}

async function main() {
  if (ck.state.finished) {
    console.log("VS already finished; delete state-vs.json skip/finished to rerun");
  }
  while (!ck.state.finished && Date.now() - T0 < BUDGET_MS) {
    const body = JSON.stringify({ limit: 100, skip: ck.state.skip, query: { search_text: "" } });
    let r = await fetchJson<any>(API, { method: "POST", body, headers: { "Content-Type": "application/json" }, timeoutMs: 90000 });
    if (!r.ok) {
      console.log(`  job-list skip=${ck.state.skip} -> ${r.status} ${r.error?.slice(0, 100)}; retrying in 10s`);
      await sleep(10000);
      r = await fetchJson<any>(API, { method: "POST", body, headers: { "Content-Type": "application/json" }, timeoutMs: 90000 });
      if (!r.ok) break;
    }
    const data: any[] = r.data?.result?.data || [];
    const total = r.data?.result?.recordsTotal || 0;
    const last = data[data.length - 1];
    console.log(`[vs] skip=${ck.state.skip} got=${data.length} total=${total} lastUpdated=${last?.updated_time?.slice(0, 10)}`);
    for (const j of data) await handle(j);
    ck.state.skip += data.length;
    const allOld = data.length && data.every(j => new Date(j.updated_time || j.created_time) < CUTOFF);
    if (!data.length || ck.state.skip >= total || allOld) ck.state.finished = true;
    ck.save();
    await sleep(1500);
  }
  ck.save();
  console.log(`[vs] log=${JSON.stringify(ck.state.log)}`);
  printStats("onlinejobs/vs");
  await prisma.$disconnect();
}
main();
