/**
 * Scrapes Clutch.co (B2B directory) and Built In tech job sites.
 * Also tries SalesGravy, RevGenius, SalesHacker job boards.
 * These niche sales communities often have direct email contacts.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HIRING_KEYWORDS = ["recruit","talent","hiring","hr@","people@","careers@","jobs@","hr.","talent.","join@","work@","apply@","career@"];
const BAD_KEYWORDS = ["support@","info@","hello@","hi@","contact@","press@","legal@","admin@","privacy@","security@","help@","noreply","no-reply","marketing@","partner@","media@","example.","sentry.","wixpress","amazonaws","@gmail.com","@yahoo.com","@hotmail.com","@outlook.com","@clutch.co","@builtin.com"];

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
  return html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/\s+/g, " ");
}

async function fetchText(url: string, headers?: Record<string, string>): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36", "Accept": "text/html,*/*", ...headers },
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

// SalesGravy.com - sales training community with job board
async function scrapeSalesGravy(): Promise<number> {
  console.log("\n── SalesGravy Job Board ──");
  let found = 0;

  for (let page = 1; page <= 20; page++) {
    const html = await fetchText(`https://www.salesgravy.com/jobs/?page=${page}`);
    if (!html || html.includes("No jobs found")) break;
    const text = stripHtml(html);
    const emails = extractEmails(text).filter(isGoodEmail);
    // Find company names from JSON-LD
    const ldNames = html.match(/"hiringOrganization"[^}]+?"name":"([^"]+)"/g) || [];
    for (let i = 0; i < Math.min(ldNames.length, emails.length); i++) {
      const company = ldNames[i].match(/"name":"([^"]+)"/)?.[1] || "";
      if (!company) continue;
      const ok = await dbSave(company, emails[i], "US", "salesgravy", `https://www.salesgravy.com/jobs/`);
      if (ok) { found++; console.log(`  ✅ ${company}: ${emails[i]}`); }
    }
    await new Promise(r => setTimeout(r, 300));
  }
  return found;
}

// RevGenius job board (revenue/sales community)
async function scrapeRevGenius(): Promise<number> {
  console.log("\n── RevGenius Job Board ──");
  let found = 0;

  const pages = [
    "https://jobs.revgenius.com/",
    "https://jobs.revgenius.com/jobs?role=account-executive",
    "https://jobs.revgenius.com/jobs?role=sdr",
    "https://jobs.revgenius.com/jobs?role=account-manager",
    "https://revgenius.com/jobs",
  ];

  for (const url of pages) {
    const html = await fetchText(url);
    if (!html) continue;
    const text = stripHtml(html);
    const emails = extractEmails(text).filter(isGoodEmail);
    // Find company from JSON data embedded in page
    const companyMatches = html.match(/"company(?:_name|Name)":\s*"([^"]{3,60})"/gi) || [];
    for (let i = 0; i < Math.min(companyMatches.length, emails.length); i++) {
      const company = companyMatches[i].match(/"([^"]+)"$/)?.[1] || "";
      if (!company) continue;
      const ok = await dbSave(company, emails[i], "US", "revgenius", url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${emails[i]}`); }
    }
    await new Promise(r => setTimeout(r, 300));
  }
  return found;
}

// SalesHacker Community job board
async function scrapeSalesHacker(): Promise<number> {
  console.log("\n── SalesHacker Job Board ──");
  let found = 0;

  const pages = [
    "https://www.saleshacker.com/jobs/",
    "https://www.saleshacker.com/jobs/account-executive/",
    "https://www.saleshacker.com/jobs/sdr/",
  ];

  for (const url of pages) {
    const html = await fetchText(url);
    if (!html) continue;
    const text = stripHtml(html);
    const emails = extractEmails(text).filter(isGoodEmail);
    const ldNames = html.match(/"hiringOrganization"[^}]+?"name":"([^"]+)"/g) || [];
    for (let i = 0; i < Math.min(ldNames.length, emails.length); i++) {
      const company = ldNames[i].match(/"name":"([^"]+)"/)?.[1] || "";
      if (!company) continue;
      const ok = await dbSave(company, emails[i], "US", "saleshacker", url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${emails[i]}`); }
    }
    await new Promise(r => setTimeout(r, 400));
  }
  return found;
}

// Pavilion (revenue leadership community) job board
async function scrapePavilion(): Promise<number> {
  console.log("\n── Pavilion Community Jobs ──");
  let found = 0;

  const pages = [
    "https://www.joinpavilion.com/job-board",
    "https://jobs.joinpavilion.com/",
    "https://jobs.joinpavilion.com/jobs",
  ];

  for (const url of pages) {
    const html = await fetchText(url);
    if (!html) continue;
    const text = stripHtml(html);
    const emails = extractEmails(text).filter(isGoodEmail);
    const ldNames = html.match(/"company(?:_name|Name)":\s*"([^"]{3,60})"/gi) || [];
    for (let i = 0; i < Math.min(ldNames.length, emails.length); i++) {
      const company = ldNames[i].match(/"([^"]+)"$/)?.[1] || "";
      if (!company) continue;
      const ok = await dbSave(company, emails[i], "US", "pavilion", url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${emails[i]}`); }
    }
    await new Promise(r => setTimeout(r, 300));
  }
  return found;
}

// Alignable (small business network) - businesses list contact info
async function scrapeAlignable(): Promise<number> {
  console.log("\n── Alignable small business network ──");
  let found = 0;

  const searches = [
    "https://www.alignable.com/industry/sales?location=united-states",
    "https://www.alignable.com/industry/staffing?location=united-states",
    "https://www.alignable.com/industry/sales?location=united-kingdom",
    "https://www.alignable.com/industry/sales?location=australia",
  ];

  for (const url of searches) {
    const html = await fetchText(url);
    if (!html) continue;
    const text = stripHtml(html);
    const emails = extractEmails(text).filter(isGoodEmail);
    // Find company names from structured data
    const ldNames = html.match(/"name":\s*"([^"]{3,60})"/gi) || [];
    for (let i = 0; i < Math.min(ldNames.length, emails.length); i++) {
      const company = ldNames[i].match(/"([^"]+)"$/)?.[1] || "";
      if (!company || company.includes("@") || company.length < 3) continue;
      const country = url.includes("australia") ? "AU" : url.includes("united-kingdom") ? "UK" : "US";
      const ok = await dbSave(company, emails[i], country, "alignable", url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${emails[i]}`); }
    }
    await new Promise(r => setTimeout(r, 400));
  }
  return found;
}

// Meetup.com job/hiring groups - companies organizing hiring events
async function scrapeMeetup(): Promise<number> {
  console.log("\n── Meetup.com hiring events ──");
  let found = 0;

  // Meetup has an API for public events
  const searches = [
    "https://www.meetup.com/find/?keywords=sales+hiring+remote&source=EVENTS",
    "https://www.meetup.com/find/?keywords=SDR+BDR+hiring&source=EVENTS",
    "https://www.meetup.com/find/?keywords=sales+jobs+remote&source=EVENTS",
  ];

  for (const url of searches) {
    const html = await fetchText(url);
    if (!html) continue;
    const text = stripHtml(html);
    const emails = extractEmails(text).filter(isGoodEmail);
    const ldNames = html.match(/"organiz(?:er|ation)[^}]*?"name":"([^"]{3,60})"/gi) || [];
    for (let i = 0; i < Math.min(ldNames.length, emails.length); i++) {
      const company = ldNames[i].match(/"name":"([^"]+)"/)?.[1] || "";
      if (!company) continue;
      const ok = await dbSave(company, emails[i], "US", "meetup-hiring", url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${emails[i]}`); }
    }
    await new Promise(r => setTimeout(r, 400));
  }
  return found;
}

// Clutch.co B2B company directory - some list HR emails
async function scrapeClutch(): Promise<number> {
  console.log("\n── Clutch.co B2B Directory ──");
  let found = 0;

  const categories = [
    "https://clutch.co/sales-outsourcing",
    "https://clutch.co/bpo/sales",
    "https://clutch.co/telemarketing",
    "https://clutch.co/inside-sales",
    "https://clutch.co/crm-consulting",
  ];

  for (const url of categories) {
    const html = await fetchText(url);
    if (!html) continue;
    const text = stripHtml(html);
    const emails = extractEmails(text).filter(isGoodEmail);
    // Extract company names from Clutch structured data
    const companyMatches = html.match(/"@type":"LocalBusiness","name":"([^"]{3,60})"/g) || [];
    for (let i = 0; i < Math.min(companyMatches.length, emails.length); i++) {
      const company = companyMatches[i].match(/"name":"([^"]+)"/)?.[1] || "";
      if (!company) continue;
      const ok = await dbSave(company, emails[i], "US", "clutch", url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${emails[i]}`); }
    }
    await new Promise(r => setTimeout(r, 400));
  }
  return found;
}

// Sales-specific job boards: Quota.io, Betts Recruiting, Sales Talent Agency
async function scrapeSalesRecruiters(): Promise<number> {
  console.log("\n── Sales Recruiting Agencies ──");
  let found = 0;

  const pages = [
    // These agencies have public job listings
    "https://www.quota.io/jobs",
    "https://bettsrecruiting.com/job-listings/",
    "https://salestalentagency.com/job-listings/",
    "https://go2.sale/jobs",
    "https://revenue.io/jobs",
    "https://outreach.io/company/jobs",
    "https://salesloft.com/company/jobs",
    "https://gong.io/company/careers",
    "https://www.chorus.ai/careers",
    "https://www.hubspot.com/careers/jobs?page=1&limit=100&department=Sales",
    "https://www.salesforce.com/company/careers/for-you/results/",
    "https://www.zendesk.com/jobs/",
    "https://www.pipedrive.com/en/jobs",
    "https://www.close.com/jobs",
  ];

  for (const url of pages) {
    const html = await fetchText(url);
    if (!html) continue;
    const text = stripHtml(html);
    const emails = extractEmails(text).filter(isGoodEmail);
    if (!emails.length) {
      await new Promise(r => setTimeout(r, 300));
      continue;
    }
    // Try to extract company name from URL or page title
    const domain = new URL(url).hostname.replace("www.", "");
    const company = (html.match(/<title>([^<]+)<\/title>/i) || [])[1]?.split(/[-|]/)[0]?.trim() || domain.split(".")[0];
    for (const email of emails.slice(0, 3)) {
      const ok = await dbSave(company, email, "US", "sales-recruiter", url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
    await new Promise(r => setTimeout(r, 300));
  }
  return found;
}

async function main() {
  console.log("============================================================");
  console.log("  Sales Community + Niche Job Board Scraper");
  console.log("============================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  let total = 0;
  total += await scrapeSalesGravy();
  total += await scrapeRevGenius();
  total += await scrapeSalesHacker();
  total += await scrapePavilion();
  total += await scrapeClutch();
  total += await scrapeAlignable();
  total += await scrapeMeetup();
  total += await scrapeSalesRecruiters();

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Saved ${total} new companies.`);
  console.log(`Total in DB with email: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
