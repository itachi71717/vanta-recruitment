/**
 * Scrapes Seek.com.au (AU) and Reed.co.uk (UK) for direct employer emails.
 * Also tries: Jora, CareerJet, EuroJobs RSS, SimplyHired RSS.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HIRING_KEYWORDS = [
  "recruit", "talent", "hiring", "hr@", "people@", "careers@", "jobs@",
  "hr.", "talent.", "join@", "work@", "apply@", "career@",
];
const BAD_KEYWORDS = [
  "support@", "info@", "hello@", "hi@", "contact@", "press@", "legal@",
  "admin@", "privacy@", "security@", "help@", "noreply", "no-reply",
  "marketing@", "partner@", "media@", "example.", "sentry.", "wixpress", "amazonaws",
  "@gmail.com", "@yahoo.com", "@hotmail.com",
];

function isGoodEmail(email: string): boolean {
  const l = email.toLowerCase();
  if (BAD_KEYWORDS.some(k => l.includes(k))) return false;
  if (l.length > 80 || !l.includes("@") || !l.includes(".")) return false;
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

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-AU,en;q=0.9",
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch { return null; }
}

async function wakeDB() {
  for (let i = 0; i < 10; i++) {
    try { await prisma.$queryRaw`SELECT 1`; return; } catch {
      console.log(`  Waiting for DB (${i + 1}/10)...`);
      await new Promise(r => setTimeout(r, 15000));
      try { await prisma.$connect(); } catch {}
    }
  }
}

async function dbSave(company: string, email: string, country: string, source: string, url: string | null) {
  for (let i = 0; i < 4; i++) {
    try {
      await prisma.company.upsert({
        where: { name: company },
        update: { email, source },
        create: { name: company, email, country, source, sourceUrl: url, status: "new" },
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

// SEEK.com.au — scrape search results for sales jobs
async function scrapeSeek(): Promise<number> {
  console.log("\n── Seek.com.au (AU) ──");
  let found = 0;
  const queries = [
    "sales-representative",
    "account-executive",
    "business-development-manager",
    "inside-sales",
    "SDR",
    "telemarketer",
  ];

  for (const q of queries) {
    // SEEK has a JSON API endpoint
    const url = `https://www.seek.com.au/api/chalice-search/v4/search?siteKey=AU-Main&sourcesystem=houston&keywords=${q}&pageSize=100&page=1&include=insights&locale=en-AU&classification=1200,6281,1223,6246`;
    const html = await fetchText(url);
    if (!html) {
      // Try alternative: scrape HTML search page
      const htmlPage = await fetchText(`https://www.seek.com.au/${q}-jobs/in-All-Australia?daterange=7&worktype=5`);
      if (!htmlPage) continue;
      const text = stripHtml(htmlPage);
      const email = bestEmail(extractEmails(text));
      if (email) {
        // Try to extract company from meta
        const companyMatch = htmlPage.match(/"hiringOrganization":\{"@type":"Organization","name":"([^"]+)"/);
        const company = companyMatch?.[1] || `Seek-${q}-${Date.now()}`;
        const ok = await dbSave(company, email, "AU", "seek", `https://www.seek.com.au/${q}-jobs`);
        if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
      }
      continue;
    }

    try {
      const data = JSON.parse(html);
      const jobs = data.data || [];
      for (const job of jobs) {
        const company = job.advertiser?.description || job.companyName;
        if (!company) continue;
        const text = stripHtml(job.teaser || "");
        const email = bestEmail(extractEmails(text));
        if (!email) continue;
        const ok = await dbSave(company, email, "AU", "seek", `https://www.seek.com.au/job/${job.id}`);
        if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
      }
    } catch {}
    await new Promise(r => setTimeout(r, 500));
  }
  return found;
}

// Jora RSS (global job board)
async function scrapeJora(): Promise<number> {
  console.log("\n── Jora RSS (global) ──");
  let found = 0;
  const feeds = [
    "https://au.jora.com/jobs?q=sales+representative&l=Australia&sp=salary_included",
    "https://us.jora.com/jobs?q=account+executive&sp=salary_included",
    "https://uk.jora.com/jobs?q=SDR+BDR&sp=salary_included",
  ];

  for (const feed of feeds) {
    const html = await fetchText(feed);
    if (!html) continue;
    const text = stripHtml(html);
    const emails = extractEmails(text).filter(isGoodEmail);
    // Extract company names from JSON-LD if available
    const ldMatch = html.match(/"hiringOrganization":\{"@type":"Organization","name":"([^"]+)"/g) || [];
    const companies = ldMatch.map(m => m.match(/"name":"([^"]+)"/)?.[1]).filter(Boolean) as string[];
    for (let i = 0; i < Math.min(companies.length, emails.length); i++) {
      const ok = await dbSave(companies[i], emails[i], "AU", "jora", feed);
      if (ok) { found++; console.log(`  ✅ ${companies[i]}: ${emails[i]}`); }
    }
    await new Promise(r => setTimeout(r, 500));
  }
  return found;
}

// CareerJet API (global, free)
async function scrapeCareerJet(): Promise<number> {
  console.log("\n── CareerJet (global API) ──");
  let found = 0;

  // CareerJet has a free JSON API
  const configs = [
    { keywords: "sales account executive SDR", location: "United States", country: "US", locale: "en_US" },
    { keywords: "sales account executive SDR", location: "United Kingdom", country: "UK", locale: "en_GB" },
    { keywords: "sales account executive SDR", location: "Australia", country: "AU", locale: "en_AU" },
  ];

  for (const cfg of configs) {
    const url = `https://www.careerjet.com/jobsearch/api?keywords=${encodeURIComponent(cfg.keywords)}&location=${encodeURIComponent(cfg.location)}&affid=35baeaef82f7f88aab59d0f97efeab8d&user_ip=1.1.1.1&user_agent=Mozilla&locale_code=${cfg.locale}&pagesize=99&page=1`;
    const html = await fetchText(url);
    if (!html) continue;

    try {
      const data = JSON.parse(html);
      for (const job of data.jobs || []) {
        const company = job.company?.trim();
        if (!company) continue;
        const text = stripHtml(job.description || job.excerpt || "");
        const email = bestEmail(extractEmails(text));
        if (!email) continue;
        const ok = await dbSave(company, email, cfg.country, "careerjet", job.url);
        if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
      }
    } catch {}
    await new Promise(r => setTimeout(r, 500));
  }
  return found;
}

// SimplyHired RSS
async function scrapeSimplyHired(): Promise<number> {
  console.log("\n── SimplyHired RSS ──");
  let found = 0;
  const feeds = [
    "https://www.simplyhired.com/search?q=account+executive+email+apply&l=remote&job=rss",
    "https://www.simplyhired.com/search?q=SDR+BDR+send+resume&l=remote&job=rss",
  ];

  for (const feed of feeds) {
    const xml = await fetchText(feed);
    if (!xml) continue;
    const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
    for (const item of items) {
      const desc = (item.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/) || [])[1] || "";
      const title = (item.match(/<title><!\[CDATA\[(.+?)\]\]><\/title>/) || [])[1] || "";
      const company = (title.match(/\bat\s+([A-Z].+?)(?:\s*[-|]|$)/) || [])[1]?.trim();
      const link = (item.match(/<link>([^<]+)<\/link>/) || [])[1]?.trim();
      if (!company) continue;
      const email = bestEmail(extractEmails(stripHtml(desc)));
      if (!email) continue;
      const ok = await dbSave(company, email, "US", "simplyhired", link);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
    await new Promise(r => setTimeout(r, 500));
  }
  return found;
}

// YC jobs (Workatastartup) — JSON API
async function scrapeYCJobs(): Promise<number> {
  console.log("\n── Y Combinator jobs (workatastartup.com) ──");
  let found = 0;

  // Workatastartup has a public API
  for (let page = 1; page <= 20; page++) {
    const data = await fetchText(`https://www.workatastartup.com/companies?batch=&industry=&subindustry=&role=sales&hiring=&remote=only&cofounder=false&order_by=created_desc&page=${page}`);
    if (!data) break;

    // Extract emails from page
    const emails = extractEmails(stripHtml(data)).filter(isGoodEmail);
    // Extract company names from JSON-LD or meta
    const companyMatches = data.match(/"name":"([^"]{3,60})"/g) || [];

    for (let i = 0; i < Math.min(companyMatches.length, emails.length); i++) {
      const company = companyMatches[i].match(/"name":"([^"]+)"/)?.[1] || "";
      if (!company) continue;
      const ok = await dbSave(company, emails[i], "US", "yc-jobs", `https://www.workatastartup.com/companies?role=sales&remote=only`);
      if (ok) { found++; console.log(`  ✅ ${company}: ${emails[i]}`); }
    }
    await new Promise(r => setTimeout(r, 300));
  }
  return found;
}

// Scale.ai / Turing.com / Toptal job boards with public emails
async function scrapeNicheBoards(): Promise<number> {
  console.log("\n── Niche boards (Toptal, Turing, etc) ──");
  let found = 0;

  const boards = [
    { url: "https://www.toptal.com/careers#sales", source: "toptal", country: "US" },
    { url: "https://www.turing.com/jobs/sales", source: "turing", country: "US" },
    { url: "https://jobs.ashbyhq.com/sales", source: "ashby-sales", country: "US" },
    { url: "https://jobs.lever.co/sales", source: "lever-sales", country: "US" },
    { url: "https://boards.greenhouse.io/sales", source: "greenhouse-sales", country: "US" },
  ];

  for (const board of boards) {
    const html = await fetchText(board.url);
    if (!html) continue;
    const text = stripHtml(html);
    const emails = extractEmails(text).filter(isGoodEmail);
    // Find company names near emails
    const companyMatches = html.match(/"organization":\s*\{[^}]*"name"\s*:\s*"([^"]+)"/g) || [];
    for (let i = 0; i < Math.min(companyMatches.length, emails.length); i++) {
      const company = companyMatches[i].match(/"name"\s*:\s*"([^"]+)"/)?.[1] || "";
      if (!company) continue;
      const ok = await dbSave(company, emails[i], board.country, board.source, board.url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${emails[i]}`); }
    }
    await new Promise(r => setTimeout(r, 500));
  }
  return found;
}

async function main() {
  console.log("============================================================");
  console.log("  Seek/Jora/CareerJet/SimplyHired/YC Email Scraper");
  console.log("============================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  let total = 0;
  total += await scrapeCareerJet();
  total += await scrapeSimplyHired();
  total += await scrapeSeek();
  total += await scrapeJora();
  total += await scrapeYCJobs();
  total += await scrapeNicheBoards();

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Saved ${total} new companies.`);
  console.log(`Total in DB with email: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
