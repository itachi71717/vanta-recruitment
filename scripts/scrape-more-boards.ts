/**
 * Scrapes additional job boards for verified hiring emails:
 * - Remote.co RSS
 * - Working Nomads API
 * - Dice.com RSS (tech sales)
 * - SaaStr sponsor/jobs page
 * - Remoteok extended
 * - EuroJobs RSS
 * - Jobgether API
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HIRING_KEYWORDS = [
  "recruit", "talent", "hiring", "hr@", "people@", "careers@", "jobs@",
  "hr.", "talent.", "join@", "work@", "apply@", "career@", "job@",
];
const BAD_KEYWORDS = [
  "support@", "info@", "hello@", "hi@", "contact@", "press@", "legal@",
  "admin@", "privacy@", "security@", "help@", "noreply", "no-reply",
  "marketing@", "partner@", "media@", "example.", "sentry.", "wixpress", "amazonaws",
];

function isGoodEmail(email: string): boolean {
  const l = email.toLowerCase();
  if (BAD_KEYWORDS.some(k => l.includes(k))) return false;
  if (l.length > 80) return false;
  if (HIRING_KEYWORDS.some(k => l.includes(k))) return true;
  const local = l.split("@")[0];
  if (local.includes(".") && local.length > 4 && !/\d{4,}/.test(local)) return true;
  return false;
}

function extractEmails(text: string): string[] {
  if (!text) return [];
  return [...new Set(text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || [])];
}

function bestEmail(emails: string[]): string | null {
  const good = emails.filter(isGoodEmail);
  if (!good.length) return null;
  good.sort((a, b) => {
    const sa = HIRING_KEYWORDS.filter(k => a.toLowerCase().includes(k)).length;
    const sb = HIRING_KEYWORDS.filter(k => b.toLowerCase().includes(k)).length;
    return sb - sa;
  });
  return good[0];
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36", Accept: "text/html,application/json,text/xml,*/*" },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch { return null; }
}

async function fetchJson(url: string): Promise<any> {
  const text = await fetchText(url);
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
}

async function save(company: string, email: string, country: string, source: string, url?: string | null) {
  for (let i = 0; i < 4; i++) {
    try {
      await prisma.company.upsert({
        where: { name: company },
        update: { email, source, sourceUrl: url || null },
        create: { name: company, email, country, source, sourceUrl: url || null, status: "new" },
      });
      return true;
    } catch {
      if (i === 3) return false;
      await new Promise(r => setTimeout(r, 10000 * (i + 1)));
      try { await prisma.$connect(); } catch {}
    }
  }
  return false;
}

// ─── Sources ───────────────────────────────────────────────────────────────

async function scrapeRemoteCo(): Promise<number> {
  console.log("\n── Remote.co ──");
  let found = 0;
  const keywords = ["sales", "account-executive", "account-manager", "business-development", "sdr", "customer-success"];
  for (const kw of keywords) {
    const xml = await fetchText(`https://remote.co/remote-jobs/sales/?search=${kw}`);
    if (!xml) continue;
    const text = stripHtml(xml);
    const emails = extractEmails(text);
    const email = bestEmail(emails);
    if (email) {
      // Extract company names from RSS-like structure
      const companies = [...(text.match(/at\s+([A-Z][a-zA-Z\s]+(?:Inc|LLC|Ltd|Corp|GmbH|SaaS)?)/g) || [])];
      for (const c of companies.slice(0, 5)) {
        const company = c.replace(/^at\s+/, "").trim();
        if (company.length > 2 && company.length < 60) {
          const ok = await save(company, email, "US", "remoteco", `https://remote.co/remote-jobs/sales/`);
          if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
        }
      }
    }
  }
  // Also try their JSON feed
  for (let page = 1; page <= 20; page++) {
    const data = await fetchJson(`https://remote.co/wp-json/wp/v2/job_listing?per_page=50&page=${page}&_fields=title,meta,link,date`);
    if (!Array.isArray(data) || !data.length) break;
    for (const job of data) {
      const company = job.meta?.company_name || "";
      if (!company) continue;
      const desc = job.meta?.job_description || "";
      const email = bestEmail(extractEmails(desc));
      if (!email) continue;
      const ok = await save(company, email, "US", "remoteco", job.link);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
    await new Promise(r => setTimeout(r, 300));
  }
  return found;
}

async function scrapeWorkingNomads(): Promise<number> {
  console.log("\n── Working Nomads ──");
  let found = 0;
  const categories = ["sales", "business-development", "marketing"];
  for (const cat of categories) {
    for (let page = 1; page <= 10; page++) {
      const data = await fetchJson(`https://www.workingnomads.com/api/exposed_jobs/?category=${cat}&page=${page}`);
      if (!data?.results?.length) break;
      for (const job of data.results) {
        const company = job.company_name?.trim();
        if (!company) continue;
        const text = [job.description || "", job.how_to_apply || ""].join(" ");
        const email = bestEmail(extractEmails(text));
        if (!email) continue;
        const ok = await save(company, email, job.region || "US", "workingnomads", job.url);
        if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
      }
      await new Promise(r => setTimeout(r, 400));
    }
  }
  return found;
}

async function scrapeDice(): Promise<number> {
  console.log("\n── Dice.com RSS ──");
  let found = 0;
  const feeds = [
    "https://www.dice.com/jobs/q-sales+engineer-rss",
    "https://www.dice.com/jobs/q-account+executive-rss",
    "https://www.dice.com/jobs/q-SDR+BDR-rss",
  ];
  for (const feed of feeds) {
    const xml = await fetchText(feed);
    if (!xml) continue;
    const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
    for (const item of items) {
      const company = (item.match(/<source[^>]*>([^<]+)<\/source>/) || [])[1]?.trim();
      const desc = (item.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/) || [])[1] || "";
      if (!company) continue;
      const email = bestEmail(extractEmails(stripHtml(desc)));
      if (!email) continue;
      const link = (item.match(/<link>(.*?)<\/link>/) || [])[1]?.trim();
      const ok = await save(company, email, "US", "dice", link);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
  }
  return found;
}

async function scrapeJobgether(): Promise<number> {
  console.log("\n── Jobgether ──");
  let found = 0;
  for (let page = 1; page <= 50; page++) {
    const data = await fetchJson(`https://jobgether.com/api/offers?page=${page}&limit=50&remote=true&category=sales`);
    if (!data?.offers?.length) break;
    for (const job of data.offers) {
      const company = job.company?.name?.trim() || job.companyName?.trim();
      if (!company) continue;
      const text = [job.description || "", job.applicationInfo || ""].join(" ");
      // Also check if applicationEmail is a field
      const appEmail = job.applicationEmail || job.applyEmail || "";
      let email = appEmail && isGoodEmail(appEmail) ? appEmail : bestEmail(extractEmails(text));
      if (!email) continue;
      const ok = await save(company, email, job.country || "US", "jobgether", job.url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
    await new Promise(r => setTimeout(r, 300));
  }
  return found;
}

async function scrapeRemoteOKFull(): Promise<number> {
  console.log("\n── RemoteOK (full rescan) ──");
  let found = 0;
  const data = await fetchJson("https://remoteok.com/api");
  if (!Array.isArray(data)) return 0;
  for (const job of data) {
    if (!job?.company) continue;
    const text = stripHtml(job.description || "");
    const appEmail = job.apply_url?.startsWith("mailto:") ? job.apply_url.replace("mailto:", "").split("?")[0] : "";
    const email = (appEmail && isGoodEmail(appEmail)) ? appEmail : bestEmail(extractEmails(text));
    if (!email) continue;
    const ok = await save(job.company, email, "US", "remoteok", job.url);
    if (ok) { found++; console.log(`  ✅ ${job.company}: ${email}`); }
  }
  return found;
}

async function scrapeGitHubJobFiles(): Promise<number> {
  console.log("\n── GitHub: job files with email in repos ──");
  let found = 0;
  // GitHub Code Search API (unauthenticated: 10 req/min, 30 results)
  const queries = [
    "apply+to+hiring+SDR+OR+sales+filename:README.md",
    "send+resume+OR+cv+talent@+OR+hiring@+filename:JOBS.md",
    "open+positions+apply+email+sales+engineer+filename:jobs.md",
  ];
  for (const q of queries) {
    const data = await fetchJson(`https://api.github.com/search/code?q=${q}&per_page=30`);
    if (!data?.items?.length) continue;
    for (const item of data.items) {
      // Fetch raw file
      const raw = await fetchText(item.download_url);
      if (!raw) continue;
      const emails = extractEmails(raw);
      const email = bestEmail(emails);
      if (!email) continue;
      // Company name from repo owner
      const company = item.repository?.owner?.login?.replace(/-/g, " ").replace(/_/g, " ") || "";
      if (!company || company.length < 2) continue;
      const ok = await save(company, email, "US", "github-jobs", item.html_url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
    await new Promise(r => setTimeout(r, 8000)); // respect rate limit
  }
  return found;
}

async function scrapeSaaStrSponsors(): Promise<number> {
  console.log("\n── SaaStr conference sponsor pages ──");
  let found = 0;
  const pages = [
    "https://www.saastrannual2024.com/sponsors",
    "https://www.saastreuropa2024.com/sponsors",
    "https://saastr.com/sponsors",
  ];
  for (const url of pages) {
    const html = await fetchText(url);
    if (!html) continue;
    const text = stripHtml(html);
    const emails = extractEmails(text).filter(isGoodEmail);
    // These will be generic sponsor emails but let's grab any company names near emails
    for (const email of emails.slice(0, 20)) {
      const domain = email.split("@")[1];
      if (!domain) continue;
      const company = domain.split(".")[0];
      if (company.length < 3) continue;
      const ok = await save(company, email, "US", "saastr-sponsors", url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
  }
  return found;
}

async function scrapeIndeedRSS(): Promise<number> {
  console.log("\n── Indeed RSS (sales jobs with email in description) ──");
  let found = 0;
  const queries = [
    "sales+representative+email+apply",
    "account+executive+send+CV+email",
    "SDR+BDR+email+applications",
    "inside+sales+apply+email",
    "appointment+setter+email",
  ];
  for (const q of queries) {
    // Indeed RSS
    const feeds = [
      `https://www.indeed.com/rss?q=${q}&l=remote&sort=date`,
      `https://www.indeed.co.uk/rss?q=${q}&l=remote&sort=date`,
      `https://au.indeed.com/rss?q=${q}&l=remote&sort=date`,
    ];
    for (const feed of feeds) {
      const xml = await fetchText(feed);
      if (!xml) continue;
      const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
      for (const item of items) {
        const companyTag = (item.match(/<source[^>]*>([^<]+)<\/source>/) || [])[1]?.trim()
          || (item.match(/<author>([^<]+)<\/author>/) || [])[1]?.trim();
        const desc = (item.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/) || [])[1] || "";
        if (!companyTag) continue;
        const email = bestEmail(extractEmails(stripHtml(desc)));
        if (!email) continue;
        const link = (item.match(/<link>(.*?)<\/link>/) || [])[1]?.trim();
        const ok = await save(companyTag, email, "US", "indeed-rss", link);
        if (ok) { found++; console.log(`  ✅ ${companyTag}: ${email}`); }
      }
      await new Promise(r => setTimeout(r, 1000));
    }
  }
  return found;
}

async function scrapePublicRSSBoards(): Promise<number> {
  console.log("\n── Public RSS job feeds ──");
  let found = 0;
  const feeds = [
    // Authentic Jobs (design/dev, sometimes sales)
    "https://authenticjobs.com/feed/",
    // Angel.co (Wellfound) company jobs RSS
    "https://angel.co/job_listings.rss",
    // No Desk (remote jobs)
    "https://nodesk.co/remote-jobs/sales/feed/",
    // SkipTheDrive
    "https://www.skipthedrive.com/feed/",
    // PowerToFly
    "https://powertofly.com/jobs/feeds/sales",
    // Jobspresso
    "https://jobspresso.co/remote-jobs/sales/feed/",
    // Outsourcely
    "https://www.outsourcely.com/remote-jobs/sales.rss",
    // Remotive (XML version)
    "https://remotive.com/jobs/remote-jobs.rss",
    // Landing Jobs
    "https://landing.jobs/jobs.rss",
    // JustRemote
    "https://justremote.co/remote-sales-jobs.rss",
  ];
  for (const feed of feeds) {
    const xml = await fetchText(feed);
    if (!xml) continue;
    const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
    for (const item of items) {
      const desc = (item.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/) || item.match(/<description>([\s\S]*?)<\/description>/) || [])[1] || "";
      const title = (item.match(/<title><!\[CDATA\[(.+?)\]\]><\/title>/) || item.match(/<title>([^<]+)<\/title>/) || [])[1] || "";
      const link = (item.match(/<link>([^<]+)<\/link>/) || [])[1]?.trim();

      // Extract company from "Job Title at Company"
      const company = (title.match(/\bat\s+([A-Z][^\[]+?)(?:\s*[-–|]|$)/) || [])[1]?.trim()
        || (title.match(/^(.+?)\s*[-–|]/) || [])[1]?.trim();

      if (!company || company.length < 2 || company.length > 80) continue;

      const text = stripHtml(desc);
      const email = bestEmail(extractEmails(text));
      if (!email) continue;

      const ok = await save(company, email, "US", "rss-boards", link);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email} (${feed.split("/")[2]})`); }
    }
    await new Promise(r => setTimeout(r, 500));
  }
  return found;
}

// ─── Main ──────────────────────────────────────────────────────────────────

async function main() {
  console.log("============================================================");
  console.log("  Multi-Board Email Scraper");
  console.log("============================================================");

  // Wake DB
  for (let i = 0; i < 10; i++) {
    try { await prisma.$queryRaw`SELECT 1`; console.log("  DB ready\n"); break; } catch {
      console.log(`  Waiting for DB (${i + 1}/10)...`);
      await new Promise(r => setTimeout(r, 15000));
      try { await prisma.$connect(); } catch {}
    }
  }

  let total = 0;
  total += await scrapePublicRSSBoards();
  total += await scrapeIndeedRSS();
  total += await scrapeWorkingNomads();
  total += await scrapeDice();
  total += await scrapeRemoteCo();
  total += await scrapeRemoteOKFull();
  total += await scrapeJobgether();
  total += await scrapeGitHubJobFiles();
  total += await scrapeSaaStrSponsors();

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ All done! Found ${total} new companies this run.`);
  console.log(`Total companies with email in DB: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
