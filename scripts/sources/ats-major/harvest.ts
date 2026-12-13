// Harvest Greenhouse / Lever / Ashby public job APIs for target sales roles with a real contact in the posting.
// Usage: LEAD_AGENT=ats-major npx tsx scripts/sources/ats-major/harvest.ts [platforms] ; resumable via state.json
import * as fs from "fs";
import { fetchPage, htmlToText, decodeEntities, isTargetRole, saveLead, printStats, checkpoint, sleep, wakeDB, prisma, stats } from "../../lib/leads";
import { jobCountry, pickStrict, hostOf, isNonJobTitle, looksLikeStaffing } from "./common";

const DIR = "scripts/sources/ats-major";
const RUN_MS = Number(process.env.RUN_MS || 470_000);
const DEADLINE = Date.now() + RUN_MS;
const PLATFORMS = (process.argv[2] || "greenhouse,ashby,lever,greenhouse_eu,lever_eu").split(",");
const CONC: Record<string, number> = { greenhouse: 6, greenhouse_eu: 2, lever: 4, lever_eu: 2, ashby: 4 };

type Cand = { p: string; slug: string; company?: string; website?: string | null; jobUrl: string; jobTitle: string; country: string; desc: string };
const slugStore = JSON.parse(fs.readFileSync(`${DIR}/slugs.json`, "utf8"));
const ck = checkpoint(`${DIR}/${process.env.STATE || "state.json"}`, {
  done: {} as Record<string, Record<string, string>>,
  cands: {} as Record<string, Cand>,
  counts: {} as Record<string, number>,
});
const S = ck.state;
const bump = (k: string, n = 1) => (S.counts[k] = (S.counts[k] || 0) + n);

type Job = { title: string; html: string; locs: string[]; iso: string[]; url: string; id: string; company?: string; abs?: string };

const GENERIC_TITLE = /(assistant|agent|representative|specialist|associate|caller|\bva\b)/i;
const NOT_TARGET_TITLE =
  /(sales\s*(?:&|and)?\s*(?:engineer|engineering|operations|ops\b|enablement|analyst|analytics|planning|strategy|compensation|systems|tools|technology|data|finance|training|trainer|recruit)|solutions? (?:engineer|architect|consultant)|pre-?sales|engineer\b|engineering|developer|scientist|designer|counsel|attorney|lawyer|accountant|payroll|\banalyst\b|product (?:owner|manager|marketing)|program manager|project manager|\bstore\b|retail|boutique|showroom|warehouse|technician|nurse|physician|clinical|driver|mechanic|electrician|\bvp\b|vice president|\bchief\b|head of|director|president|\bcro\b|\bsvp\b|\bevp\b|recruiter|talent acquisition|marketing manager|intern\b|internship|deputy|coordinator)/i;

class RateLimited extends Error {}

async function getJson(url: string, timeoutMs = 60000): Promise<{ status: number; data: any }> {
  const r = await fetchPage(url, { timeoutMs, headers: { Accept: "application/json" } });
  if (r.status === 429) throw new RateLimited(url);
  if (!r.ok) return { status: r.status, data: null };
  try {
    return { status: r.status, data: JSON.parse(r.text) };
  } catch {
    return { status: -1, data: null };
  }
}

async function loadJobs(p: string, slug: string): Promise<{ status: string; jobs: Job[] }> {
  const enc = encodeURIComponent(slug);
  if (p === "greenhouse" || p === "greenhouse_eu") {
    const eu = p === "greenhouse_eu" ? ".eu" : "";
    const r = await getJson(`https://boards-api${eu}.greenhouse.io/v1/boards/${enc}/jobs?content=true`);
    if (!r.data) return { status: String(r.status), jobs: [] };
    const jobs = (r.data.jobs || []).map((j: any) => ({
      title: j.title || "",
      html: decodeEntities(j.content || ""),
      locs: [j.location?.name, ...(j.offices || []).map((o: any) => o.name)].filter(Boolean),
      iso: [],
      url: `https://job-boards${eu}.greenhouse.io/${slug}/jobs/${j.id}`,
      id: `gh:${j.id}`,
      company: j.company_name,
      abs: j.absolute_url,
    }));
    return { status: "ok", jobs };
  }
  if (p === "lever" || p === "lever_eu") {
    const eu = p === "lever_eu" ? ".eu" : "";
    const r = await getJson(`https://api${eu}.lever.co/v0/postings/${enc}?mode=json`);
    if (!Array.isArray(r.data)) return { status: String(r.status), jobs: [] };
    const jobs = r.data.map((x: any) => ({
      title: x.text || "",
      html: [x.opening, x.description, ...(x.lists || []).map((l: any) => `<h3>${l.text}</h3><ul>${l.content}</ul>`), x.additional]
        .filter(Boolean)
        .join("\n"),
      locs: [x.categories?.location, ...(x.categories?.allLocations || []), x.workplaceType === "remote" ? "Remote" : ""].filter(Boolean),
      iso: [x.country].filter(Boolean),
      url: x.hostedUrl,
      id: `lever:${x.id}`,
    }));
    return { status: "ok", jobs };
  }
  if (p === "ashby") {
    const r = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${enc}`);
    if (!r.data) return { status: String(r.status), jobs: [] };
    const jobs = (r.data.jobs || [])
      .filter((j: any) => j.isListed !== false)
      .map((j: any) => ({
        title: j.title || "",
        html: j.descriptionHtml || j.descriptionPlain || "",
        locs: [
          j.location,
          j.address?.postalAddress?.addressCountry,
          ...(j.secondaryLocations || []).flatMap((s: any) => [s.location, s.address?.postalAddress?.addressCountry]),
          j.isRemote && !j.location ? "Remote" : "",
        ].filter(Boolean),
        iso: [],
        url: j.jobUrl,
        id: `ashby:${j.id}`,
      }));
    return { status: "ok", jobs };
  }
  return { status: "bad-platform", jobs: [] };
}

const companyCache = new Map<string, { name: string | null; website: string | null }>();
async function companyInfo(p: string, slug: string, job: Job): Promise<{ name: string | null; website: string | null }> {
  const key = `${p}|${slug}`;
  if (companyCache.has(key)) return companyCache.get(key)!;
  let name: string | null = null;
  let website: string | null = null;
  if (p.startsWith("greenhouse")) {
    name = job.company || null;
    const h = job.abs ? hostOf(job.abs) : null;
    if (h && !/greenhouse\.io$/.test(h)) website = `https://${h}`;
    if (!name) {
      const r = await getJson(`https://boards-api${p === "greenhouse_eu" ? ".eu" : ""}.greenhouse.io/v1/boards/${encodeURIComponent(slug)}`).catch(() => ({ data: null }));
      name = r.data?.name || null;
    }
  } else if (p.startsWith("lever")) {
    const pg = await fetchPage(`https://jobs${p === "lever_eu" ? ".eu" : ""}.lever.co/${encodeURIComponent(slug)}`, { timeoutMs: 30000 });
    const t = pg.text.match(/<title>([^<]{1,120})<\/title>/i);
    name = t ? decodeEntities(t[1]).replace(/\s*(?:-|–|\|)?\s*jobs?$/i, "").trim() : null;
    const w = pg.text.match(/class="main-header-logo"\s+href="(https?:\/\/[^"]+)"/i) || pg.text.match(/<a[^>]+href="(https?:\/\/[^"]+)"[^>]*class="main-header-logo"/i);
    if (w && !/lever\.co/i.test(w[1])) website = w[1];
  } else if (p === "ashby") {
    const pg = await fetchPage(`https://jobs.ashbyhq.com/${encodeURIComponent(slug)}`, { timeoutMs: 30000 });
    const n = pg.text.match(/"organization":\{[^{}]*?"name":"([^"]{1,120})"/);
    const t = pg.text.match(/<title>([^<]{1,120})<\/title>/i);
    name = n ? n[1] : t ? decodeEntities(t[1]).replace(/\s*jobs?$/i, "").trim() : null;
    const w = pg.text.match(/"publicWebsite":"(https?:[^"]+)"/);
    if (w) website = w[1].replace(/\\\//g, "/");
  }
  if (!name || /^(jobs|careers|lever|ashby|greenhouse)$/i.test(name)) name = null;
  const info = { name, website };
  companyCache.set(key, info);
  return info;
}

const SRC: Record<string, string> = { greenhouse: "greenhouse-api", greenhouse_eu: "greenhouse-eu-api", lever: "lever-api", lever_eu: "lever-eu-api", ashby: "ashby-api" };

async function processBoard(p: string, slug: string): Promise<string> {
  const { status, jobs } = await loadJobs(p, slug);
  if (status !== "ok") return status;
  bump(`${p}:boards-ok`);
  bump(`${p}:jobs`, jobs.length);
  const targets = jobs.filter(j => {
    if (!j.title || isNonJobTitle(j.title) || NOT_TARGET_TITLE.test(j.title)) return false;
    if (isTargetRole(j.title, "")) return true;
    return GENERIC_TITLE.test(j.title) && isTargetRole(j.title, htmlToText(j.html));
  });
  if (!targets.length) return `j${jobs.length}`;
  bump(`${p}:boards-with-target`);
  let saved = 0;
  let attempts = 0;
  let inMarket = 0;
  let firstCand: Cand | null = null;
  for (const j of targets.slice(0, 60)) {
    const text = htmlToText(j.html);
    const country = jobCountry(j.locs, j.iso, text);
    if (!country) {
      bump("skip:non-target-country");
      continue;
    }
    inMarket++;
    const picked = pickStrict(j.html, { fromJobPost: true, countryHint: country });
    if (!picked) {
      if (!firstCand) firstCand = { p, slug, company: j.company, website: j.abs && !/greenhouse\.io/.test(hostOf(j.abs) || "") ? `https://${hostOf(j.abs)}` : null, jobUrl: j.url, jobTitle: j.title, country, desc: text.slice(0, 1500) };
      continue;
    }
    const info = await companyInfo(p, slug, j);
    if (!info.name) {
      bump("skip:no-company-name");
      continue;
    }
    if (looksLikeStaffing(info.name, text)) {
      bump("skip:staffing");
      continue;
    }
    if (process.env.DRY) {
      console.log(`DRY ${p}/${slug} | ${info.name} [${country}] ${j.title} | ${picked.email || ""} ${picked.whatsapp || ""} ${picked.phone || ""} | ${j.url}\n     ev: ${picked.evidence.slice(0, 300)}`);
      saved++;
      continue;
    }
    const res = await saveLead({
      company: info.name,
      website: info.website,
      domain: info.website ? hostOf(info.website) : null,
      country,
      email: picked.email,
      whatsapp: picked.whatsapp,
      phone: picked.phone,
      jobTitle: j.title.slice(0, 200),
      jobUrl: j.url,
      contactUrl: j.url,
      evidence: picked.evidence,
      source: SRC[p],
      description: text.slice(0, 4000),
      externalId: j.id,
    });
    bump(`save:${res}`);
    attempts++;
    if (res === "created" || res === "updated") saved++;
    if (attempts >= 4) break;
  }
  if (inMarket) bump(`${p}:boards-in-market`);
  if (!saved && firstCand && !S.cands[`${p}|${slug}`]) S.cands[`${p}|${slug}`] = firstCand;
  return saved ? `lead${saved}` : inMarket ? `t${inMarket}` : "t0";
}

function shuffle<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const k = Math.floor(Math.random() * (i + 1));
    [a[i], a[k]] = [a[k], a[i]];
  }
  return a;
}

async function runPlatform(p: string) {
  const all = Object.keys(slugStore.slugs[p] || {});
  S.done[p] ||= {};
  const todo = process.env.ONLY_SLUGS ? process.env.ONLY_SLUGS.split(",") : shuffle(all.filter(s => !S.done[p][s]));
  console.log(`[${p}] ${all.length} slugs, ${todo.length} to do`);
  let i = 0;
  let pauseUntil = 0;
  const worker = async () => {
    while (Date.now() < DEADLINE) {
      const slug = todo[i++];
      if (slug === undefined) return;
      if (Date.now() < pauseUntil) await sleep(pauseUntil - Date.now());
      try {
        const r = await processBoard(p, slug);
        if (!process.env.DRY) S.done[p][slug] = r;
        else console.log(`  ${p}/${slug}: ${r}`);
      } catch (e: any) {
        if (e instanceof RateLimited) {
          bump(`${p}:429`);
          pauseUntil = Date.now() + 45000;
          console.log(`[${p}] 429 -> pausing 45s`);
          todo.push(slug);
        } else {
          S.done[p][slug] = "err";
          bump(`${p}:error`);
        }
      }
    }
  };
  await Promise.all(Array.from({ length: CONC[p] || 3 }, worker));
}

async function main() {
  await wakeDB();
  const t0 = Date.now();
  const timer = setInterval(() => {
    if (!process.env.DRY) ck.save();
    const done = PLATFORMS.map(p => `${p}=${Object.keys(S.done[p] || {}).length}`).join(" ");
    console.log(`[progress ${Math.round((Date.now() - t0) / 1000)}s] ${done} | created=${stats.created} updated=${stats.updated} dup=${stats.duplicate} cands=${Object.keys(S.cands).length}`);
  }, 30000);
  await Promise.all(PLATFORMS.map(runPlatform));
  clearInterval(timer);
  if (!process.env.DRY) ck.save();
  console.log("counts", JSON.stringify(S.counts));
  printStats();
  await prisma.$disconnect();
}
main();
