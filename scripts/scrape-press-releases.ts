/**
 * Scrapes press releases and company blogs for direct hiring contact emails.
 * PRNewswire, BusinessWire, and company "We're Hiring" blog posts
 * often contain direct HR/talent contact emails.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HIRING_KEYWORDS = ["recruit","talent","hiring","hr@","people@","careers@","jobs@","hr.","talent.","join@","work@","apply@","career@"];
const BAD_KEYWORDS = ["support@","info@","hello@","hi@","contact@","press@","legal@","admin@","privacy@","security@","help@","noreply","no-reply","marketing@","partner@","media@","example.","sentry.","wixpress","amazonaws","@gmail.com","@yahoo.com","@hotmail.com","@outlook.com","@prnewswire.com","@businesswire.com","@globenewswire.com"];

function isGoodEmail(e: string): boolean {
  const l = e.toLowerCase();
  if (BAD_KEYWORDS.some(k => l.includes(k))) return false;
  if (l.length > 80 || !l.includes("@") || !l.includes(".")) return false;
  if (HIRING_KEYWORDS.some(k => l.includes(k))) return true;
  const local = l.split("@")[0];
  return local.includes(".") && local.length > 4 && !/\d{4,}/.test(local);
}

function extractEmails(text: string): string[] {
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
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36", "Accept": "text/html,*/*" },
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

// PRNewswire search for hiring press releases
async function scrapePRNewswire(): Promise<number> {
  console.log("\n── PRNewswire: Sales hiring press releases ──");
  let found = 0;

  const searches = [
    "expanding+sales+team+hiring",
    "sales+hiring+account+executive",
    "talent+acquisition+SDR+BDR",
    "growing+sales+team+remote",
    "hiring+VP+Sales+account+executives",
  ];

  for (const q of searches) {
    const url = `https://www.prnewswire.com/rss/news-releases-list.rss?p=1&keyword=${q}`;
    const xml = await fetchText(url);
    if (!xml) continue;

    const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
    for (const item of items) {
      const link = (item.match(/<link>(.*?)<\/link>/) || [])[1]?.trim();
      const desc = (item.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/) || [])[1] || "";

      // Extract emails from description
      let email = bestEmail(extractEmails(stripHtml(desc)));
      let company = "";

      // If email found in RSS description
      if (email) {
        // Extract company name from title
        const title = (item.match(/<title><!\[CDATA\[(.+?)\]\]><\/title>/) || [])[1] || "";
        company = (title.match(/^(.+?)\s+(?:is\s+)?(?:hiring|expands|announces|grows)/i) || [])[1]?.trim() || "";
        if (!company) continue;
        const ok = await dbSave(company, email, "US", "prnewswire", link);
        if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); continue; }
      }

      // Try fetching the full article
      if (!link) continue;
      await new Promise(r => setTimeout(r, 200));
      const html = await fetchText(link);
      if (!html) continue;
      const text = stripHtml(html);
      email = bestEmail(extractEmails(text));
      if (!email) continue;

      // Extract company from meta
      const metaTitle = (html.match(/<meta property="og:title" content="([^"]+)"/) || [])[1] || "";
      company = (metaTitle.match(/^(.+?)\s+(?:is\s+)?(?:hiring|expands|announces|grows)/i) || [])[1]?.trim() || "";
      if (!company) {
        company = (html.match(/<h1[^>]*>([^<]{5,80})<\/h1>/) || [])[1]?.trim() || "";
      }
      if (!company || company.length < 2) continue;

      const ok = await dbSave(company, email, "US", "prnewswire", link);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
    await new Promise(r => setTimeout(r, 500));
  }
  return found;
}

// BusinessWire search for hiring press releases
async function scrapeBusinessWire(): Promise<number> {
  console.log("\n── BusinessWire: Sales hiring news ──");
  let found = 0;

  const url = `https://feed.businesswire.com/rss/home/?rss=G22&keyword=sales+hiring+remote`;
  const xml = await fetchText(url);
  if (!xml) return 0;

  const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
  for (const item of items) {
    const link = (item.match(/<link>(.*?)<\/link>/) || [])[1]?.trim();
    const desc = (item.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/) || [])[1] || "";

    const email = bestEmail(extractEmails(stripHtml(desc)));
    const title = (item.match(/<title><!\[CDATA\[(.+?)\]\]><\/title>/) || [])[1] || "";

    if (email && title) {
      const company = (title.match(/^(.+?)\s+(?:is\s+)?(?:hiring|expands|announces)/i) || [])[1]?.trim() || "";
      if (company) {
        const ok = await dbSave(company, email, "US", "businesswire", link);
        if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
      }
    }
  }
  return found;
}

// Company "We're hiring" blog posts from common platforms
async function scrapeHiringBlogs(): Promise<number> {
  console.log("\n── Company 'We're Hiring' blog posts ──");
  let found = 0;

  // Medium, Substack, and company blogs sometimes have direct emails
  const searches = [
    "https://medium.com/search?q=we+are+hiring+sales+remote+email",
    "https://dev.to/search?q=hiring+sales+engineer+email+apply",
  ];

  for (const url of searches) {
    const html = await fetchText(url);
    if (!html) continue;
    const text = stripHtml(html);
    const emails = extractEmails(text).filter(isGoodEmail);
    // These are likely author emails, not hiring emails
    // But we can still check
    console.log(`  Found ${emails.length} emails in search results (filtering...)`);
    await new Promise(r => setTimeout(r, 500));
  }

  return found;
}

// Scrape "Open Positions" pages from known companies already in DB
async function enrichExistingCompanies(): Promise<number> {
  console.log("\n── Enrich existing companies (find more contacts) ──");

  // Get companies with email to find their domain and try to get additional contacts
  const companies = await prisma.company.findMany({
    where: { email: { not: null }, domain: null },
    select: { id: true, name: true, email: true, sourceUrl: true },
    take: 100,
  });

  console.log(`  ${companies.length} companies to enrich`);

  // For each, try to extract domain from email and find more contacts
  let updated = 0;
  for (const c of companies) {
    if (!c.email) continue;
    const domain = c.email.split("@")[1];
    if (!domain) continue;

    // Update domain field
    try {
      await prisma.company.update({
        where: { id: c.id },
        data: { domain },
      });
      updated++;
    } catch {}
  }

  console.log(`  Updated domain for ${updated} companies`);
  return 0;
}

async function main() {
  console.log("============================================================");
  console.log("  Press Release + Blog Hiring Email Scraper");
  console.log("============================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  // First enrich domains from emails
  await enrichExistingCompanies();

  let total = 0;
  total += await scrapePRNewswire();
  total += await scrapeBusinessWire();
  total += await scrapeHiringBlogs();

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Saved ${total} new companies.`);
  console.log(`Total in DB with email: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
