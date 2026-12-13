/**
 * Indeed + Monster + ZipRecruiter RSS feeds.
 * Small employers post directly with emails in descriptions.
 * Search with "email" keyword to filter for posts containing email addresses.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const MUST_HAVE_KEYWORDS = ["recruit","talent","hiring@","hr@","people@","careers@","jobs@","talent@","join@","apply@","career@","ta@"];
const BAD_KEYWORDS = ["support@","info@","press@","legal@","admin@","privacy@","security@","help@","noreply","no-reply","accommodations@","marketing@","unsubscribe@","bounces@","@example.com","@indeed.com","@monster.com","@ziprecruiter.com","@careerbuilder.com","@simply","@jobsearch."];
const SALES_KEYWORDS = ["account executive","account manager","business development","bdr","sdr","inside sales","telemarket","cold call","outbound","closer","sales rep","sales manager","sales development","revenue","commission","appointment setter","b2b sales","saas sales","commercial","new business","enterprise sales","regional sales","telesales","telephone sales","field sales","territory manager"];

function isSalesRole(text: string): boolean {
  const l = text.toLowerCase();
  return SALES_KEYWORDS.some(k => l.includes(k));
}

function isHiringEmail(e: string): boolean {
  const l = e.toLowerCase();
  if (BAD_KEYWORDS.some(k => l.includes(k))) return false;
  if (l.length > 80 || !l.includes("@") || !l.includes(".")) return false;
  return MUST_HAVE_KEYWORDS.some(k => l.includes(k));
}

function isBroadGoodEmail(e: string): boolean {
  const l = e.toLowerCase();
  if (BAD_KEYWORDS.some(k => l.includes(k))) return false;
  if (l.length > 80 || !l.includes("@") || !l.includes(".")) return false;
  const freeProviders = ["gmail.com","yahoo.com","hotmail.com","outlook.com","live.com","aol.com","icloud.com"];
  return !freeProviders.some(p => l.endsWith("@" + p));
}

function extractEmails(text: string): string[] {
  return [...new Set((text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || []))];
}

function bestEmail(emails: string[]): string | null {
  const strict = emails.filter(isHiringEmail);
  if (strict.length) {
    strict.sort((a, b) => {
      const sa = MUST_HAVE_KEYWORDS.filter(k => a.toLowerCase().includes(k)).length;
      const sb = MUST_HAVE_KEYWORDS.filter(k => b.toLowerCase().includes(k)).length;
      return sb - sa;
    });
    return strict[0];
  }
  const broad = emails.filter(isBroadGoodEmail);
  return broad.length ? broad[0] : null;
}

function stripHtml(html: string): string {
  return html.replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ").replace(/<[^>]+>/g," ").replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&#\d+;/g," ").replace(/\s+/g," ");
}

async function fetchText(url: string, headers?: Record<string,string>): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36", "Accept": "text/html,application/rss+xml,*/*", ...headers },
      signal: AbortSignal.timeout(25000),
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

function parseRssItems(xml: string): Array<{title: string, desc: string, link: string, company: string}> {
  const items = [...(xml.match(/<item>[\s\S]*?<\/item>/g) || [])];
  return items.map(item => ({
    title: item.match(/<title><!\[CDATA\[(.*?)\]\]>/)?.[1] || item.match(/<title>(.*?)<\/title>/)?.[1] || "",
    desc: stripHtml(item.match(/<description><!\[CDATA\[(.*?)\]\]>/s)?.[1] || item.match(/<description>(.*?)<\/description>/s)?.[1] || ""),
    link: item.match(/<link>(.*?)<\/link>/)?.[1] || "",
    company: item.match(/<source[^>]*>(.*?)<\/source>/)?.[1] || item.match(/<company>(.*?)<\/company>/)?.[1] || "",
  }));
}

// Indeed RSS - search for sales roles
async function scrapeIndeed(): Promise<number> {
  console.log("\n── Indeed RSS (US, UK, AU) ──");
  let found = 0;

  const searches = [
    // US
    { url: "https://www.indeed.com/rss?q=account+executive&l=remote&sort=date&fromage=30", country: "US" },
    { url: "https://www.indeed.com/rss?q=inside+sales&l=remote&sort=date&fromage=30", country: "US" },
    { url: "https://www.indeed.com/rss?q=SDR+remote&l=remote&sort=date&fromage=30", country: "US" },
    { url: "https://www.indeed.com/rss?q=BDR+remote&l=remote&sort=date&fromage=30", country: "US" },
    { url: "https://www.indeed.com/rss?q=business+development+manager&l=remote&sort=date&fromage=30", country: "US" },
    { url: "https://www.indeed.com/rss?q=account+manager+remote&l=remote&sort=date&fromage=30", country: "US" },
    { url: "https://www.indeed.com/rss?q=telemarketer+remote&sort=date&fromage=30", country: "US" },
    { url: "https://www.indeed.com/rss?q=cold+calling+remote&sort=date&fromage=30", country: "US" },
    { url: "https://www.indeed.com/rss?q=appointment+setter+remote&sort=date&fromage=30", country: "US" },
    // UK
    { url: "https://www.indeed.co.uk/rss?q=account+executive&l=remote&sort=date&fromage=30", country: "UK" },
    { url: "https://www.indeed.co.uk/rss?q=inside+sales&l=remote&sort=date&fromage=30", country: "UK" },
    { url: "https://www.indeed.co.uk/rss?q=telesales+remote&sort=date&fromage=30", country: "UK" },
    { url: "https://www.indeed.co.uk/rss?q=business+development&l=remote&sort=date&fromage=30", country: "UK" },
    // AU
    { url: "https://au.indeed.com/rss?q=account+executive&l=remote&sort=date&fromage=30", country: "AU" },
    { url: "https://au.indeed.com/rss?q=inside+sales&l=remote&sort=date&fromage=30", country: "AU" },
    { url: "https://au.indeed.com/rss?q=business+development&l=remote&sort=date&fromage=30", country: "AU" },
  ];

  for (const { url, country } of searches) {
    const xml = await fetchText(url);
    if (!xml || !xml.includes("<item>")) { await new Promise(r => setTimeout(r, 300)); continue; }

    const items = parseRssItems(xml);
    console.log(`  Indeed ${country} "${url.match(/q=([^&]+)/)?.[1]?.replace(/\+/g," ")}": ${items.length} items`);

    for (const item of items) {
      if (!isSalesRole(item.title + " " + item.desc)) continue;

      // Extract emails from description
      const rawDesc = xml.match(new RegExp(`<item>[\\s\\S]*?${item.title.substring(0,30).replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}[\\s\\S]*?</item>`))?.[0] || "";
      const mailtoEmails = (rawDesc.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
        .map((m: string) => m.replace(/mailto:/i, ""));
      const email = bestEmail([...mailtoEmails, ...extractEmails(item.desc)]);
      if (!email) continue;

      const company = item.company || email.split("@")[1].split(".")[0];
      const ok = await dbSave(company, email, country, `indeed-${country.toLowerCase()}`, item.link);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email} (${country})`); }
    }

    await new Promise(r => setTimeout(r, 500));
  }

  return found;
}

// Monster RSS
async function scrapeMonster(): Promise<number> {
  console.log("\n── Monster.com RSS ──");
  let found = 0;

  const searches = [
    "https://www.monster.com/jobs/search?q=Account-Executive&where=remote&tm=100&sort=date_desc&intcid=skr_navigation_nhpso_searchMain&rss=1",
    "https://www.monster.com/jobs/search?q=Inside-Sales-Representative&where=remote&rss=1",
    "https://www.monster.com/jobs/search?q=Business-Development-Manager&where=remote&rss=1",
    "https://www.monster.com/jobs/search?q=SDR-Sales-Development-Representative&rss=1",
    "https://www.monster.com/jobs/search?q=Telemarketer&rss=1",
    "https://www.monster.com/jobs/search?q=Account-Manager&where=remote&rss=1",
    "https://www.monster.co.uk/jobs/search?q=Account-Executive&where=remote&rss=1",
    "https://www.monster.com.au/jobs/search?q=Account-Executive&where=remote&rss=1",
  ];

  for (const url of searches) {
    const xml = await fetchText(url);
    if (!xml || !xml.includes("<item>")) { await new Promise(r => setTimeout(r, 300)); continue; }

    const items = parseRssItems(xml);
    if (!items.length) continue;
    console.log(`  Monster "${url.match(/q=([^&]+)/)?.[1]?.replace(/-/g," ")}": ${items.length} items`);

    const country = url.includes(".co.uk") ? "UK" : url.includes(".com.au") ? "AU" : "US";

    for (const item of items) {
      if (!isSalesRole(item.title + " " + item.desc)) continue;
      const email = bestEmail(extractEmails(item.desc));
      if (!email) continue;

      const company = item.company || email.split("@")[1].split(".")[0];
      const ok = await dbSave(company, email, country, `monster-${country.toLowerCase()}`, item.link);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email} (${country})`); }
    }
    await new Promise(r => setTimeout(r, 500));
  }

  return found;
}

// ZipRecruiter RSS
async function scrapeZipRecruiter(): Promise<number> {
  console.log("\n── ZipRecruiter RSS ──");
  let found = 0;

  const searches = [
    "https://www.ziprecruiter.com/candidate/search?search=Account+Executive&location=Remote&days=30&radius=25&rss=1",
    "https://www.ziprecruiter.com/candidate/search?search=Inside+Sales&location=Remote&rss=1",
    "https://www.ziprecruiter.com/candidate/search?search=SDR+Sales&location=Remote&rss=1",
    "https://www.ziprecruiter.com/candidate/search?search=Business+Development&location=Remote&days=30&rss=1",
    "https://www.ziprecruiter.com/candidate/search?search=Telemarketer+Remote&rss=1",
  ];

  for (const url of searches) {
    const xml = await fetchText(url);
    if (!xml || !xml.includes("<item>")) { await new Promise(r => setTimeout(r, 300)); continue; }

    const items = parseRssItems(xml);
    if (!items.length) continue;
    console.log(`  ZipRecruiter "${url.match(/search=([^&]+)/)?.[1]?.replace(/\+/g," ")}": ${items.length} items`);

    for (const item of items) {
      if (!isSalesRole(item.title + " " + item.desc)) continue;
      const email = bestEmail(extractEmails(item.desc));
      if (!email) continue;

      const company = item.company || email.split("@")[1].split(".")[0];
      const ok = await dbSave(company, email, "US", "ziprecruiter", item.link);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
    await new Promise(r => setTimeout(r, 500));
  }

  return found;
}

// CareerBuilder RSS
async function scrapeCareerBuilder(): Promise<number> {
  console.log("\n── CareerBuilder ──");
  let found = 0;

  const searches = [
    "https://www.careerbuilder.com/jobs?keywords=account+executive&location=remote&date_posted=30&rss=1",
    "https://www.careerbuilder.com/jobs?keywords=inside+sales&location=remote&rss=1",
    "https://www.careerbuilder.com/jobs?keywords=business+development&location=remote&rss=1",
  ];

  for (const url of searches) {
    const html = await fetchText(url);
    if (!html) continue;

    // Try to extract from HTML if not RSS
    const emails = extractEmails(stripHtml(html)).filter(e => !BAD_KEYWORDS.some(k => e.toLowerCase().includes(k)));
    for (const email of emails.slice(0, 5)) {
      if (!isBroadGoodEmail(email)) continue;
      const company = email.split("@")[1].split(".")[0];
      const ok = await dbSave(company, email, "US", "careerbuilder", url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
    await new Promise(r => setTimeout(r, 500));
  }

  return found;
}

// SimplyHired (different from before - try AU/UK specific)
async function scrapeSimplyHired(): Promise<number> {
  console.log("\n── SimplyHired RSS (all countries) ──");
  let found = 0;

  const searches = [
    { url: "https://www.simplyhired.com/search?q=account+executive&l=remote&job-type=fulltime&sb=dd&rss=1", country: "US" },
    { url: "https://www.simplyhired.com/search?q=inside+sales+remote&sb=dd&rss=1", country: "US" },
    { url: "https://www.simplyhired.com/search?q=SDR+BDR+remote&sb=dd&rss=1", country: "US" },
    { url: "https://www.simplyhired.co.uk/search?q=account+executive&l=remote&rss=1", country: "UK" },
    { url: "https://www.simplyhired.com.au/search?q=account+executive&l=remote&rss=1", country: "AU" },
  ];

  for (const { url, country } of searches) {
    const xml = await fetchText(url);
    if (!xml || !xml.includes("<item>")) { await new Promise(r => setTimeout(r, 300)); continue; }

    const items = parseRssItems(xml);
    if (!items.length) continue;
    console.log(`  SimplyHired ${country}: ${items.length} items`);

    for (const item of items) {
      if (!isSalesRole(item.title + " " + item.desc)) continue;
      const email = bestEmail(extractEmails(item.desc));
      if (!email) continue;

      const company = item.company || email.split("@")[1].split(".")[0];
      const ok = await dbSave(company, email, country, `simplyhired-${country.toLowerCase()}`, item.link);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email} (${country})`); }
    }
    await new Promise(r => setTimeout(r, 500));
  }

  return found;
}

async function main() {
  console.log("====================================================");
  console.log("  Indeed + Monster + ZipRecruiter + CareerBuilder");
  console.log("====================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  let total = 0;
  total += await scrapeIndeed();
  total += await scrapeMonster();
  total += await scrapeZipRecruiter();
  total += await scrapeCareerBuilder();
  total += await scrapeSimplyHired();

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Saved ${total} new companies.`);
  console.log(`Total in DB with email: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
