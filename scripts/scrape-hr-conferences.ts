/**
 * Scrapes HR/talent acquisition conference speaker pages.
 * HR managers and talent acquisition directors list their direct emails
 * in speaker bios for networking purposes.
 *
 * Target conferences: RecFest, SHRM, HR Tech, ERE, Talent42, LinkedIn Talent Connect
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HIRING_KEYWORDS = ["recruit","talent","hiring","hr@","people@","careers@","jobs@","hr.","talent.","join@","work@","apply@","career@","talentacquisition","ta@"];
const BAD_KEYWORDS = ["support@","info@","hello@","hi@","contact@","press@","legal@","admin@","privacy@","security@","help@","noreply","no-reply","marketing@","partner@","media@","example.","sentry.","wixpress","amazonaws","@gmail.com","@yahoo.com","@hotmail.com","@outlook.com","@conference","@shrm.org","@ere.net","@linkedin.com"];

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
  return html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36", "Accept": "text/html,*/*" },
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

function extractCompanyFromBio(text: string): string | null {
  const patterns = [
    /(?:head of|director of|vp of|manager of|lead at|recruiter at|talent at)\s+(?:talent|recruitment|hr|people|hiring)?\s+at\s+([A-Z][A-Za-z0-9\s&,\-\.]{3,60}?)(?:\s*[,\.;]|$)/i,
    /(?:head|director|vp|manager|lead|recruiter|talent acquisition)\s+(?:of|@|at)\s+([A-Z][A-Za-z0-9\s&,\-\.]{3,60}?)(?:\s*[,\.;]|$)/i,
    /([A-Z][A-Za-z0-9\s&,\-\.]{3,60}?)\s*[,\|]\s*(?:head|director|vp|manager|lead|recruiter|talent|hr)/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) return m[1].trim().substring(0, 60);
  }
  return null;
}

// Conference speaker pages to scrape
const CONFERENCE_PAGES = [
  // ERE Recruiting Conference
  "https://www.ere.net/speakers/",
  "https://www.ere.net/talent-connect-summit/",

  // SHRM (Society of Human Resource Management)
  "https://annual.shrm.org/speakers",
  "https://shrm.org/speakers",

  // HR Tech Conference
  "https://www.hrtechconference.com/speakers",
  "https://hrtechconference.com/speakers/",

  // RecFest USA
  "https://recfest.com/usa/speakers/",
  "https://recfest.com/speakers/",

  // LinkedIn Talent Connect (cached/archive)
  "https://business.linkedin.com/talent-solutions/talent-connect",

  // Talent42
  "https://talent42.com/speakers/",

  // HR Open Source (HROS) Conference
  "https://hros.co/speakers",

  // SourceCon
  "https://www.sourcecon.com/events/speakers",

  // RecruitingDaily conference
  "https://recruitingdaily.com/speakers/",

  // SmashFly Transform
  "https://smrtr.io/speakers",

  // People Matters HR conference
  "https://peoplematters.in/events/talenttech",

  // TA Week
  "https://taweek.com/speakers/",

  // Hire Tech Live
  "https://hiretechlive.com/speakers/",
];

async function scrapeConferencePage(url: string): Promise<number> {
  const html = await fetchText(url);
  if (!html) return 0;
  const text = stripHtml(html);

  const emails = extractEmails(text).filter(isGoodEmail);
  let found = 0;

  for (const email of emails) {
    // Find company from surrounding text context
    const emailIdx = text.indexOf(email);
    const context = text.substring(Math.max(0, emailIdx - 300), Math.min(text.length, emailIdx + 100));
    const company = extractCompanyFromBio(context) || email.split("@")[1].split(".")[0];
    if (!company || company.length < 2) continue;

    const country = url.includes(".co.uk") || url.includes("uk/") ? "UK" :
                   url.includes("australia") || url.includes("au/") ? "AU" : "US";

    const ok = await dbSave(company, email, country, "hr-conference", url);
    if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
  }

  return found;
}

// Also scrape speaker profile sub-pages
async function scrapeConferenceSpeakers(baseUrl: string): Promise<number> {
  const html = await fetchText(baseUrl);
  if (!html) return 0;

  let found = 0;

  // First check the main page
  found += await scrapeConferencePage(baseUrl);

  // Find speaker profile links
  const speakerLinks = [...new Set(
    (html.match(/href="([^"]*(?:speaker|profile|bio|team|people)[^"]*?)"/gi) || [])
      .map(h => h.match(/href="([^"]+)"/)?.[1] || "")
      .filter(l => l && !l.includes("javascript:") && !l.startsWith("#"))
      .map(l => l.startsWith("http") ? l : new URL(l, baseUrl).href)
  )].slice(0, 50); // limit to 50 speaker pages

  for (const link of speakerLinks) {
    const pageFound = await scrapeConferencePage(link);
    found += pageFound;
    await new Promise(r => setTimeout(r, 300));
  }

  return found;
}

// Scrape HR blog and newsletter pages (Recruiting Daily, HR Bartender, etc.)
async function scrapeHRBlogs(): Promise<number> {
  console.log("\n── HR Blogs and Newsletters ──");
  let found = 0;

  const pages = [
    "https://recruitingdaily.com/jobs/",
    "https://www.hrbartender.com/resources/",
    "https://thediscoverer.com/jobs",
    "https://getonbrd.com/jobs/sales",
    "https://www.hiretrue.com/jobs/sales",
    "https://www.joinhand.com/jobs",
    "https://otta.com/jobs/sales",
    "https://www.builtin.com/jobs/sales",
    "https://builtinnyc.com/jobs/sales",
    "https://builtinchicago.org/jobs/sales",
    "https://builtinsf.com/jobs/sales",
    "https://builtinboston.com/jobs/sales",
    "https://builtinaustin.com/jobs/sales",
    "https://builtinseattle.com/jobs/sales",
    "https://builtinla.com/jobs/sales",
    "https://builtincolorado.com/jobs/sales",
    "https://builtinatlanta.com/jobs/sales",
    "https://builtinmichigan.com/jobs/sales",
    "https://builtinnyc.com/jobs/account-executive",
    "https://builtinchicago.org/jobs/account-executive",
  ];

  for (const url of pages) {
    const html = await fetchText(url);
    if (!html) continue;
    const text = stripHtml(html);
    const emails = extractEmails(text).filter(isGoodEmail);
    for (const email of emails) {
      const emailIdx = text.indexOf(email);
      const context = text.substring(Math.max(0, emailIdx - 200), emailIdx + 100);
      const company = extractCompanyFromBio(context) || email.split("@")[1].split(".")[0];
      if (!company || company.length < 2) continue;
      const ok = await dbSave(company, email, "US", "hr-blog", url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
    await new Promise(r => setTimeout(r, 400));
  }

  return found;
}

// Scrape tech startup hiring pages (GitHub/ProductHunt/YC)
async function scrapeStartupPages(): Promise<number> {
  console.log("\n── Startup hiring pages ──");
  let found = 0;

  // ProductHunt has company listings with websites where we can find hiring emails
  const urls = [
    "https://www.producthunt.com/jobs?category=Sales&remote=true",
    "https://jobs.producthunt.com/?category=Sales&remote=true",
    // YC company directory
    "https://www.ycombinator.com/companies?batch=W24&industry=&regions=&tags=&isHiring=true",
    "https://www.ycombinator.com/companies?batch=S24&industry=&regions=&tags=&isHiring=true",
    "https://www.ycombinator.com/companies?batch=W23&industry=&regions=&tags=&isHiring=true",
  ];

  for (const url of urls) {
    const html = await fetchText(url);
    if (!html) continue;
    const text = stripHtml(html);
    const emails = extractEmails(text).filter(isGoodEmail);
    for (const email of emails) {
      const emailIdx = text.indexOf(email);
      const context = text.substring(Math.max(0, emailIdx - 200), emailIdx + 100);
      const company = extractCompanyFromBio(context) || email.split("@")[1].split(".")[0];
      if (!company || company.length < 2) continue;
      const ok = await dbSave(company, email, "US", "yc-ph-startup", url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
    await new Promise(r => setTimeout(r, 500));
  }

  return found;
}

async function main() {
  console.log("============================================================");
  console.log("  HR Conference Speaker + Startup Hiring Pages Scraper");
  console.log("============================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  let total = 0;

  console.log("── HR Conference Speaker Pages ──");
  for (const url of CONFERENCE_PAGES) {
    console.log(`  Scraping: ${url.split("/")[2]}...`);
    const found = await scrapeConferenceSpeakers(url);
    total += found;
    await new Promise(r => setTimeout(r, 300));
  }

  total += await scrapeHRBlogs();
  total += await scrapeStartupPages();

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Saved ${total} new companies.`);
  console.log(`Total in DB with email: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
