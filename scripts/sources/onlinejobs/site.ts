// Second hop for OnlineJobs.ph posts whose contact details are masked for logged-out visitors:
// the post names the hiring business -> find its official domain (Clearbit autocomplete, exact-name match only)
// -> confirm the homepage names the same business -> look for a hiring contact on the company's own site
// (pickContacts fromJobPost:false, requireCompanyDomain:true). The OnlineJobs post stays the proof of hiring.
import {
  fetchPage, fetchJson, htmlToText, pickContacts, guessCountry, saveLead, printStats, checkpoint, sleep, prisma, sameSite,
} from "../../lib/leads";

const T0 = Date.now();
const BUDGET_MS = Number(process.env.BUDGET_MS || 500000);
const DRY = process.env.DRY === "1";
const timeLeft = () => BUDGET_MS - (Date.now() - T0);

type Named = { company: string; title: string; url: string; country: string };
const src = checkpoint("scripts/sources/onlinejobs/state.json", { named: [] as Named[] });
const ck = checkpoint(DRY ? "scripts/sources/onlinejobs/state-site-dry.json" : "scripts/sources/onlinejobs/state-site.json", {
  done: [] as string[],
  log: {} as Record<string, number>,
  domains: {} as Record<string, string>,
});
const done = new Set(ck.state.done);
const bump = (k: string) => (ck.state.log[k] = (ck.state.log[k] || 0) + 1);

const norm = (s: string) =>
  (s || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(inc|llc|l\.l\.c|ltd|limited|pty|plc|co|corp|corporation|company|group|the|llp|pllc|lp)\b\.?/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const BAD_DOMAIN = /(onlinejobs|virtualstaff|facebook|linkedin|instagram|youtube|wikipedia|indeed|glassdoor|crunchbase|yelp|bbb\.org|zoominfo)/i;

async function findDomain(name: string): Promise<string | null> {
  const r = await fetchJson<any[]>(`https://autocomplete.clearbit.com/v1/companies/suggest?query=${encodeURIComponent(name)}`, { timeoutMs: 15000 });
  if (!r.ok || !Array.isArray(r.data)) return null;
  const n = norm(name);
  if (n.length < 4) return null;
  const hit = r.data.find(s => norm(s.name) === n && s.domain && !BAD_DOMAIN.test(s.domain));
  return hit ? String(hit.domain).toLowerCase() : null;
}

const LINK_HINT = /(career|jobs?\b|join|hiring|work-with-us|workwithus|opportunit|employment|vacanc|contact|about|team)/i;

function sameHostLinks(html: string, base: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/href=["']([^"'#]+)["']/gi)) {
    let u = m[1].trim();
    if (/^(mailto|tel|javascript|whatsapp):/i.test(u)) continue;
    try {
      const abs = new URL(u, base);
      if (!/^https?:$/.test(abs.protocol)) continue;
      if (!sameSite(abs.hostname, new URL(base).hostname)) continue;
      if (!LINK_HINT.test(abs.pathname)) continue;
      if (/\.(pdf|jpg|png|gif|svg|webp|zip|docx?)$/i.test(abs.pathname)) continue;
      out.add(abs.toString().replace(/[?#].*$/, ""));
    } catch {}
  }
  const arr = [...out];
  // careers-type pages first, then contact/about
  arr.sort((a, b) => Number(/career|job|join|hiring|work-with|opportunit|employment|vacanc/i.test(b)) - Number(/career|job|join|hiring|work-with|opportunit|employment|vacanc/i.test(a)));
  return arr.slice(0, 5);
}

async function handle(n: Named) {
  const key = norm(n.company);
  if (!key || done.has(key)) return;
  done.add(key);
  ck.state.done.push(key);
  const domain = await findDomain(n.company);
  await sleep(400);
  if (!domain) return bump("no-domain");
  ck.state.domains[n.company] = domain;
  const home = await fetchPage(`https://${domain}/`, { timeoutMs: 20000 });
  if (!home.ok || home.text.length < 500) return bump("home-fail");
  const homeText = htmlToText(home.text);
  // Identity check: every token of the business name must appear on the homepage.
  const toks = key.split(" ").filter(t => t.length > 1);
  const ht = norm(homeText + " " + (home.text.match(/<title[^>]*>([^<]*)/i) || [])[1]);
  if (!toks.every(t => ` ${ht} `.includes(` ${t} `))) return bump("name-not-on-site");
  const hint0 = n.country !== "International" ? n.country : guessCountry(homeText, "US");
  const hint = ["US", "CA", "UK", "AU", "NZ", "IE"].includes(hint0) ? hint0 : "US";
  const pages: { url: string; html: string }[] = [{ url: home.url, html: home.text }];
  for (const l of sameHostLinks(home.text, home.url)) {
    if (timeLeft() < 20000) break;
    const p = await fetchPage(l, { timeoutMs: 15000 });
    await sleep(300);
    if (p.ok) pages.push({ url: p.url, html: p.text });
  }
  for (const pg of pages) {
    const c = pickContacts(pg.html, { fromJobPost: false, requireCompanyDomain: true, companyDomain: domain, countryHint: hint });
    if (!c.email && !c.whatsapp) continue;
    let country = n.country;
    if (country === "International") country = guessCountry(homeText, "International");
    const evidence = [c.emailEvidence, c.whatsappEvidence].filter(Boolean).join(" || ");
    if (DRY) {
      console.log(`  [dry] ${n.company} (${domain}) [${country}] ${c.email || ""} ${c.whatsapp || ""} @ ${pg.url} | ${n.title.slice(0, 40)}\n        ev: ${evidence.slice(0, 180)}`);
      return bump("dry-contact");
    }
    const r = await saveLead({
      company: n.company,
      domain,
      website: `https://${domain}`,
      country,
      email: c.email,
      whatsapp: c.whatsapp,
      jobTitle: n.title,
      jobUrl: n.url,
      contactUrl: pg.url,
      evidence,
      source: "onlinejobs.ph+site",
      description: `OnlineJobs.ph post "${n.title}" (${n.url}); hiring contact found on the company's own site ${pg.url}`,
      externalId: `oj:${(n.url.match(/-(\d+)$/) || [])[1] || n.url}`,
    });
    bump(r);
    return;
  }
  bump("no-site-contact");
}

async function main() {
  const list = [...src.state.named, ...JSON.parse(process.env.EXTRA_NAMED || "[]")] as Named[];
  console.log(`[site] named=${list.length} done=${done.size}`);
  let i = 0;
  for (const n of list) {
    if (timeLeft() < 25000) break;
    await handle(n);
    if (++i % 10 === 0) {
      ck.save();
      console.log(`[site] ${i}/${list.length} log=${JSON.stringify(ck.state.log)}`);
    }
  }
  ck.save();
  console.log(`[site] log=${JSON.stringify(ck.state.log)}`);
  printStats("onlinejobs/site");
  await prisma.$disconnect();
}
main();
