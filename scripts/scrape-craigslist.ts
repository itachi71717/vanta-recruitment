/**
 * Scrapes Craigslist job listings in US/AU/UK cities.
 * Sales/telemarketing jobs on Craigslist often have DIRECT emails.
 * Uses RSS feed for free, no scraping needed.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HIRING_KEYWORDS = ["recruit","talent","hiring","hr@","people@","careers@","jobs@","hr.","talent.","join@","work@","apply@","career@"];
const BAD_KEYWORDS = ["support@","info@","hello@","hi@","contact@","press@","legal@","admin@","privacy@","security@","help@","noreply","no-reply","marketing@","partner@","media@","example.","sentry.","wixpress","amazonaws","@gmail.com","@yahoo.com","@hotmail.com","@outlook.com","@craigslist.org"];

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
  return html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#\d+;/g, " ").replace(/\s+/g, " ");
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36" },
      signal: AbortSignal.timeout(12000),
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

function extractCompanyFromText(text: string): string | null {
  const patterns = [
    /(?:company|employer|organization|firm):\s*([A-Z][A-Za-z0-9\s&,\-\.]{2,50})/i,
    /(?:about us|about)\s*[-:]?\s*([A-Z][A-Za-z0-9\s&,\-\.]{5,60}?)(?:\s+is\b|\s+a\b|\s+an\b)/i,
    /^([A-Z][A-Za-z0-9\s&,\-\.]{3,50}?)\s+is\s+(?:hiring|looking|seeking)/m,
    /(?:join\s+(?:the\s+)?)?([A-Z][A-Za-z0-9\s&,\-\.]{3,50}?)\s+team/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) return m[1].trim().substring(0, 60);
  }
  return null;
}

interface CityConfig { city: string; country: string; subdomain: string; }

const CITIES: CityConfig[] = [
  { city: "New York", country: "US", subdomain: "newyork" },
  { city: "Los Angeles", country: "US", subdomain: "losangeles" },
  { city: "San Francisco", country: "US", subdomain: "sfbay" },
  { city: "Chicago", country: "US", subdomain: "chicago" },
  { city: "Austin", country: "US", subdomain: "austin" },
  { city: "Seattle", country: "US", subdomain: "seattle" },
  { city: "Denver", country: "US", subdomain: "denver" },
  { city: "Atlanta", country: "US", subdomain: "atlanta" },
  { city: "Boston", country: "US", subdomain: "boston" },
  { city: "Dallas", country: "US", subdomain: "dallas" },
  { city: "Phoenix", country: "US", subdomain: "phoenix" },
  { city: "Miami", country: "US", subdomain: "miami" },
  { city: "London", country: "UK", subdomain: "london" },
  { city: "Sydney", country: "AU", subdomain: "sydney" },
  { city: "Melbourne", country: "AU", subdomain: "melbourne" },
];

// Job categories with high email frequency
const JOB_CATEGORIES = ["sls", "mar", "ofc"]; // sales, marketing, office/admin

async function scrapeCityCategory(city: CityConfig, category: string): Promise<number> {
  let found = 0;

  // Craigslist RSS URL format
  const rssUrl = `https://${city.subdomain}.craigslist.org/search/${category}#search=1~list~0~0`;

  // Try JSON API first
  const jsonUrl = `https://${city.subdomain}.craigslist.org/search/${category}?format=json&sort=newest&searchNearby=1&s=0`;
  const jsonText = await fetchText(jsonUrl);

  if (jsonText) {
    try {
      const data = JSON.parse(jsonText);
      const listings = data.items || data.data?.items || [];

      for (const listing of listings) {
        const bodyUrl = `https://${city.subdomain}.craigslist.org${listing.url || ""}`;
        const html = await fetchText(bodyUrl);
        if (!html) continue;
        const text = stripHtml(html);

        // Check for direct email mentions ("email us at", "send resume to", etc.)
        const emailContexts = text.match(/(?:email|send.{0,20}to|contact|apply.{0,20}at)\s+[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/gi) || [];
        const rawEmails = extractEmails(emailContexts.join(" "));
        const email = bestEmail(rawEmails);
        if (!email) continue;

        const title = listing.title || listing.titleText || "";
        let company = extractCompanyFromText(text) || (title.match(/at\s+([A-Z][A-Za-z0-9\s&]+)/)?.[1]) || "";
        if (!company || company.length < 2) {
          company = email.split("@")[1].split(".")[0];
        }

        const ok = await dbSave(company, email, city.country, "craigslist", bodyUrl);
        if (ok) { found++; console.log(`  ✅ ${company}: ${email} (${city.city})`); }
        await new Promise(r => setTimeout(r, 200));
      }
      return found;
    } catch {}
  }

  // Fall back to RSS
  const rssText = await fetchText(`https://${city.subdomain}.craigslist.org/search/${category}?format=rss`);
  if (!rssText) return 0;

  const items = rssText.match(/<item>[\s\S]*?<\/item>/g) || [];
  for (const item of items) {
    const link = (item.match(/<link>(.*?)<\/link>/) || [])[1]?.trim();
    const desc = (item.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/) || [])[1] || "";
    const title = (item.match(/<title><!\[CDATA\[(.+?)\]\]><\/title>/) || [])[1] || "";

    // Check if description has email (Craigslist sometimes shows partial content)
    let email = bestEmail(extractEmails(stripHtml(desc)));

    if (!email && link) {
      // Fetch full listing
      const html = await fetchText(link);
      if (!html) continue;
      const text = stripHtml(html);
      // Look for explicit "email us at" or "send resume to" patterns
      const emailContexts = text.match(/(?:email|send.{0,30}?to|contact.{0,20}?at)\s+[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/gi) || [];
      email = bestEmail(extractEmails(emailContexts.join(" ") + " " + text));
      await new Promise(r => setTimeout(r, 300));
    }

    if (!email) continue;

    let company = extractCompanyFromText(title + " " + desc) || "";
    if (!company) company = email.split("@")[1].split(".")[0];
    if (!company || company.length < 2) continue;

    const ok = await dbSave(company, email, city.country, "craigslist", link);
    if (ok) { found++; console.log(`  ✅ ${company}: ${email} (${city.city})`); }
  }

  return found;
}

async function main() {
  console.log("============================================================");
  console.log("  Craigslist Sales Job Email Scraper");
  console.log("  (Job postings often have direct company emails)");
  console.log("============================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  let total = 0;
  for (const city of CITIES) {
    for (const cat of JOB_CATEGORIES) {
      const found = await scrapeCityCategory(city, cat);
      total += found;
      await new Promise(r => setTimeout(r, 300));
    }
    console.log(`  [${city.city}] done`);
  }

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Saved ${total} new companies from Craigslist.`);
  console.log(`Total in DB with email: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
