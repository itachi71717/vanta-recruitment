// Phase 2: companies with live target-role postings (US/UK/AU/CA/NZ/IE) but no contact inside the postings.
// Check the company's OWN website (careers / jobs / contact pages) for a hiring inbox on the company's domain.
// pickContacts(fromJobPost:false, requireCompanyDomain:true). Resumable via state-site.json.
import * as fs from "fs";
import { fetchPage, decodeEntities, saveLead, printStats, checkpoint, sleep, wakeDB, prisma, stats, isPlatformDomain, isFreeMail } from "../../lib/leads";
import { pickStrict, hostOf, looksLikeStaffing } from "./common";

const DIR = "scripts/sources/ats-major";
const DEADLINE = Date.now() + Number(process.env.RUN_MS || 470_000);
const CONC = Number(process.env.CONC || 8);

type Cand = { p: string; slug: string; company?: string; website?: string | null; jobUrl: string; jobTitle: string; country: string; desc: string };
const cands: Record<string, Cand> = {};
for (const f of fs.readdirSync(DIR).filter(f => /^state.*\.json$/.test(f) && f !== "state-site.json")) {
  try {
    Object.assign(cands, JSON.parse(fs.readFileSync(`${DIR}/${f}`, "utf8")).cands || {});
  } catch {}
}
const ck = checkpoint(`${DIR}/state-site.json`, { done: {} as Record<string, string>, counts: {} as Record<string, number> });
const S = ck.state;
const bump = (k: string) => (S.counts[k] = (S.counts[k] || 0) + 1);

const SRC: Record<string, string> = { greenhouse: "greenhouse-api", greenhouse_eu: "greenhouse-eu-api", lever: "lever-api", lever_eu: "lever-eu-api", ashby: "ashby-api" };

const norm = (s: string) => (s || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
const STOP = /(inc|llc|ltd|limited|corp|corporation|co|company|group|holdings|technologies|technology|labs|hq|plc|pty|gmbh)$/;
function nameMatchesDomain(name: string, slug: string, domain: string): boolean {
  const label = norm(domain.split(".").slice(0, -1).join("").replace(/^(www|careers|jobs|join|go|get|try|app)/, ""));
  const n = norm(name).replace(STOP, "");
  const s = norm(slug);
  if (!label || label.length < 3) return false;
  for (const x of [n, s]) {
    if (!x) continue;
    if (x.includes(label) || label.includes(x)) return true;
    if (x.length >= 5 && label.length >= 5 && x.slice(0, 5) === label.slice(0, 5)) return true;
  }
  return false;
}

function linksIn(html: string, base: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)) {
    try {
      out.push(new URL(decodeEntities(m[1]), base).toString());
    } catch {}
  }
  return out;
}

async function resolveCompany(c: Cand): Promise<{ name: string | null; website: string | null }> {
  const enc = encodeURIComponent(c.slug);
  if (c.p.startsWith("greenhouse")) {
    const eu = c.p === "greenhouse_eu" ? ".eu" : "";
    let name = c.company || null;
    if (c.website) return { name, website: c.website };
    // Board intro + the posting itself: links to the company's own site (must match the company name).
    const pages = [`https://boards-api${eu}.greenhouse.io/v1/boards/${enc}`];
    const jid = c.jobUrl.match(/jobs\/(\d+)/)?.[1];
    if (jid) pages.push(`https://boards-api${eu}.greenhouse.io/v1/boards/${enc}/jobs/${jid}`);
    const hosts = new Map<string, number>();
    for (const u of pages) {
      const r = await fetchPage(u, { timeoutMs: 20000, headers: { Accept: "application/json" } });
      if (!r.ok) continue;
      let j: any = {};
      try { j = JSON.parse(r.text); } catch {}
      if (!name && j.name) name = j.name;
      const html = decodeEntities(j.content || "");
      for (const l of linksIn(html, "https://example.org/")) {
        const h = hostOf(l);
        if (!h || isPlatformDomain(h) || /example\.org$/.test(h)) continue;
        hosts.set(h, (hosts.get(h) || 0) + 1);
      }
      for (const m of html.matchAll(/\b(?:www\.)([a-z0-9-]+\.[a-z.]{2,10})\b/gi)) {
        const h = m[1].toLowerCase();
        if (!isPlatformDomain(h)) hosts.set(h, (hosts.get(h) || 0) + 1);
      }
    }
    const best = [...hosts.entries()].filter(([h]) => nameMatchesDomain(name || "", c.slug, h)).sort((a, b) => b[1] - a[1])[0];
    return { name, website: best ? `https://${best[0]}` : null };
  }
  if (c.p.startsWith("lever")) {
    const pg = await fetchPage(`https://jobs${c.p === "lever_eu" ? ".eu" : ""}.lever.co/${enc}`, { timeoutMs: 20000 });
    const t = pg.text.match(/<title>([^<]{1,120})<\/title>/i);
    const name = t ? decodeEntities(t[1]).replace(/\s*(?:-|–|\|)?\s*jobs?$/i, "").trim() : null;
    const w = pg.text.match(/<a[^>]+href="(https?:\/\/[^"]+)"[^>]*class="main-header-logo"/i) || pg.text.match(/class="main-header-logo"[^>]*href="(https?:\/\/[^"]+)"/i);
    const website = w && !/lever\.co/i.test(w[1]) ? w[1] : null;
    return { name, website };
  }
  if (c.p === "ashby") {
    const pg = await fetchPage(`https://jobs.ashbyhq.com/${enc}`, { timeoutMs: 20000 });
    const n = pg.text.match(/"organization":\{[^{}]*?"name":"([^"]{1,120})"/);
    const w = pg.text.match(/"publicWebsite":"(https?:[^"]+)"/);
    return { name: n ? n[1] : null, website: w ? w[1].replace(/\\\//g, "/") : null };
  }
  return { name: null, website: null };
}

const CAREER_LINK = /(career|jobs?\b|join|work-with-us|workwithus|hiring|vacanc|opportunit|recruit|talent|team)/i;
const CONTACT_LINK = /(contact|about)/i;

async function checkSite(c: Cand, name: string, website: string): Promise<string> {
  const domain = hostOf(website);
  if (!domain || isPlatformDomain(domain) || isFreeMail(domain)) return "bad-domain";
  const root = `https://${domain}/`;
  const home = await fetchPage(root, { timeoutMs: 15000 });
  if (!home.ok || !home.text) return `home-${home.status}`;
  const finalHost = hostOf(home.url) || domain;
  const tried = new Set<string>();
  const queue: string[] = [];
  const links = linksIn(home.text, home.url).filter(l => {
    const h = hostOf(l);
    return h && (h === finalHost || h === domain || h.endsWith("." + domain) || domain.endsWith("." + h));
  });
  const careers = [...new Set(links.filter(l => CAREER_LINK.test(new URL(l).pathname)))].slice(0, 3);
  const contact = [...new Set(links.filter(l => CONTACT_LINK.test(new URL(l).pathname)))].slice(0, 2);
  queue.push(...careers, ...contact);
  if (!careers.length) queue.push(`https://${finalHost}/careers`);
  if (!contact.length) queue.push(`https://${finalHost}/contact`);
  const pages: { url: string; html: string }[] = [{ url: home.url, html: home.text }];
  for (const u of queue) {
    if (pages.length >= 5) break;
    const key = u.replace(/\/$/, "").toLowerCase();
    if (tried.has(key)) continue;
    tried.add(key);
    const r = await fetchPage(u, { timeoutMs: 15000 });
    if (r.ok && r.text) pages.push({ url: r.url, html: r.text });
  }
  // careers pages first, then contact, then home
  pages.sort((a, b) => (CAREER_LINK.test(b.url) ? 1 : 0) - (CAREER_LINK.test(a.url) ? 1 : 0));
  for (const pg of pages) {
    const isCareer = CAREER_LINK.test(new URL(pg.url).pathname);
    const picked = pickStrict(pg.html, { fromJobPost: false, countryHint: c.country, companyDomain: domain, requireCompanyDomain: true });
    if (!picked) continue;
    const email = picked.email;
    const whatsapp = isCareer ? picked.whatsapp : null;
    if (!email && !whatsapp) continue;
    if (email && !email.endsWith("@" + domain) && !email.split("@")[1].endsWith("." + domain) && !domain.endsWith("." + email.split("@")[1])) continue;
    if (process.env.DRY) {
      console.log(`DRY ${c.p}/${c.slug} | ${name} [${c.country}] ${c.jobTitle} | ${email || ""} ${whatsapp || ""} | ${pg.url}\n     ev: ${picked.evidence.slice(0, 250)}`);
      return "lead";
    }
    const res = await saveLead({
      company: name,
      website: `https://${domain}`,
      domain,
      country: c.country,
      email,
      whatsapp,
      jobTitle: c.jobTitle.slice(0, 200),
      jobUrl: c.jobUrl,
      contactUrl: pg.url,
      evidence: picked.evidence,
      source: `${SRC[c.p] || c.p}+site`,
      description: c.desc,
    });
    bump(`save:${res}`);
    return res;
  }
  return `none(${pages.length})`;
}

async function main() {
  await wakeDB();
  const keys = Object.keys(cands).filter(k => !S.done[k]);
  console.log(`[site] ${Object.keys(cands).length} candidates, ${keys.length} to do`);
  let i = 0;
  const t0 = Date.now();
  const timer = setInterval(() => {
    if (!process.env.DRY) ck.save();
    console.log(`[progress ${Math.round((Date.now() - t0) / 1000)}s] ${i}/${keys.length} created=${stats.created} updated=${stats.updated} dup=${stats.duplicate} ${JSON.stringify(S.counts)}`);
  }, 30000);
  const worker = async () => {
    while (Date.now() < DEADLINE) {
      const k = keys[i++];
      if (!k) return;
      const c = cands[k];
      let r = "err";
      try {
        const info = await resolveCompany(c);
        if (!info.name) r = "no-name";
        else if (!info.website) r = "no-website";
        else if (looksLikeStaffing(info.name, c.desc)) r = "staffing";
        else r = await checkSite(c, info.name, info.website);
      } catch (e: any) {
        r = "err";
      }
      bump(r.replace(/\(.*$/, ""));
      if (!process.env.DRY) S.done[k] = r;
      else console.log(`  ${k}: ${r}`);
    }
  };
  await Promise.all(Array.from({ length: CONC }, worker));
  clearInterval(timer);
  if (!process.env.DRY) ck.save();
  console.log("counts", JSON.stringify(S.counts));
  printStats();
  await prisma.$disconnect();
}
main();
