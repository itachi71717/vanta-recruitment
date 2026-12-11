/**
 * Scrape real recruiter contacts from actual job posting pages.
 * Visits Lever, Greenhouse, Workable, Himalayas, Remotive, Jobicy job pages.
 * Only saves real named-person emails or verified hiring contact emails.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.5",
};

// Email prefixes that indicate a real hiring contact
const HIRING_KEYWORDS = [
  "recruit", "talent", "hr@", "hr.", "hiring", "people@",
  "career", "job@", "jobs@", "humanresource", "staffing", "workforce",
  "ta@", "talent.", "people.", "recruitment"
];

// Email prefixes to always skip
const SKIP_PREFIXES = [
  "support@", "help@", "admin@", "info@", "marketing@", "sales@",
  "press@", "media@", "legal@", "privacy@", "noreply@", "no-reply@",
  "notifications@", "hello@", "contact@", "team@", "hi@",
  "partners@", "success@", "ir@", "investor@"
];

function isHiringEmail(email: string): boolean {
  const lower = email.toLowerCase();
  if (SKIP_PREFIXES.some(p => lower.startsWith(p))) return false;
  // If it has a hiring keyword, it's definitely good
  if (HIRING_KEYWORDS.some(k => lower.includes(k))) return true;
  // If it looks like firstname.lastname@company.com (named person) - could be recruiter
  // We'll skip named people unless from a trusted source
  return false;
}

function extractEmails(html: string): string[] {
  const emails: Set<string> = new Set();
  const patterns = [
    /mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/g,
    /["'\s>]([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})["'\s<,]/g,
  ];
  for (const p of patterns) {
    let m;
    while ((m = p.exec(html)) !== null) {
      const e = m[1].toLowerCase().trim();
      if (e.length > 80 || e.length < 5) continue;
      if (e.includes("example") || e.includes("placeholder") || e.includes("user@")) continue;
      if (e.includes("wix") || e.includes("squarespace") || e.includes("gmail.com") || e.includes("yahoo.com")) continue;
      emails.add(e);
    }
  }
  return Array.from(emails);
}

// Detect if URL is an ATS (Applicant Tracking System) job page
function getATSType(url: string): string | null {
  if (url.includes("jobs.lever.co")) return "lever";
  if (url.includes("greenhouse.io") || url.includes("boards.greenhouse.io")) return "greenhouse";
  if (url.includes("workable.com") || url.includes("apply.workable.com")) return "workable";
  if (url.includes("himalayas.app")) return "himalayas";
  if (url.includes("jobicy.com")) return "jobicy";
  if (url.includes("remotive.com")) return "remotive";
  if (url.includes("wellfound.com") || url.includes("angel.co")) return "wellfound";
  if (url.includes("ashbyhq.com")) return "ashby";
  if (url.includes("smartrecruiters.com")) return "smartrecruiters";
  if (url.includes("recruitee.com")) return "recruitee";
  return null;
}

async function fetchPage(url: string): Promise<string> {
  try {
    const r = await fetch(url, {
      headers: HEADERS,
      signal: AbortSignal.timeout(12000),
      redirect: "follow"
    });
    if (!r.ok) return "";
    return await r.text();
  } catch { return ""; }
}

// Extract recruiter email from Lever job page
async function scrapeLever(url: string): Promise<string | null> {
  const html = await fetchPage(url);
  if (!html) return null;
  // Lever pages sometimes have an apply email in the posting
  const emails = extractEmails(html).filter(isHiringEmail);
  return emails[0] || null;
}

// Extract recruiter email from Greenhouse page
async function scrapeGreenhouse(url: string): Promise<string | null> {
  const html = await fetchPage(url);
  if (!html) return null;
  const emails = extractEmails(html).filter(isHiringEmail);
  return emails[0] || null;
}

// Extract from Himalayas - they sometimes show apply email directly
async function scrapeHimalayas(url: string): Promise<string | null> {
  const html = await fetchPage(url);
  if (!html) return null;
  // Look for "apply via email" pattern
  const emailMatch = html.match(/apply[^"]*email[^"]*["']([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/i);
  if (emailMatch && isHiringEmail(emailMatch[1])) return emailMatch[1].toLowerCase();
  const emails = extractEmails(html).filter(isHiringEmail);
  return emails[0] || null;
}

// Extract from Jobicy - job pages sometimes have direct apply email
async function scrapeJobicy(url: string): Promise<{ email?: string; name?: string }> {
  const html = await fetchPage(url);
  if (!html) return {};
  const emails = extractEmails(html).filter(isHiringEmail);
  return { email: emails[0] };
}

// Extract from Remotive - same
async function scrapeRemotive(url: string): Promise<string | null> {
  const html = await fetchPage(url);
  if (!html) return null;
  const emails = extractEmails(html).filter(isHiringEmail);
  return emails[0] || null;
}

// Generic ATS scraper
async function scrapeGeneric(url: string): Promise<string | null> {
  const html = await fetchPage(url);
  if (!html) return null;
  const emails = extractEmails(html).filter(isHiringEmail);
  return emails[0] || null;
}

async function scrapeJobUrl(url: string): Promise<string | null> {
  const atsType = getATSType(url);
  switch (atsType) {
    case "lever": return scrapeLever(url);
    case "greenhouse": return scrapeGreenhouse(url);
    case "himalayas": return scrapeHimalayas(url);
    case "jobicy": return (await scrapeJobicy(url)).email || null;
    case "remotive": return scrapeRemotive(url);
    default: return scrapeGeneric(url);
  }
}

async function main() {
  console.log("\n" + "=".repeat(60));
  console.log("  Real Job Page Recruiter Contact Scraper");
  console.log("=".repeat(60) + "\n");

  // Get companies without email that have jobs with sourceUrls
  const companies = await prisma.company.findMany({
    where: {
      email: null,
      jobs: { some: { sourceUrl: { not: null } } }
    },
    select: {
      id: true,
      name: true,
      jobs: {
        where: { sourceUrl: { not: null } },
        select: { sourceUrl: true },
        take: 5
      }
    },
    take: 2000
  });

  console.log(`Companies to scan (no email, have job URLs): ${companies.length}\n`);

  let found = 0;
  for (let i = 0; i < companies.length; i++) {
    const co = companies[i];
    let contactEmail: string | null = null;

    for (const job of co.jobs) {
      if (!job.sourceUrl) continue;
      const email = await scrapeJobUrl(job.sourceUrl);
      if (email) {
        contactEmail = email;
        break;
      }
      await new Promise(r => setTimeout(r, 300));
    }

    if (contactEmail) {
      await prisma.company.update({
        where: { id: co.id },
        data: { email: contactEmail }
      });
      found++;
      console.log(`  ✓ [${i+1}/${companies.length}] ${co.name.slice(0,35).padEnd(35)} → ${contactEmail}`);
    } else if ((i + 1) % 100 === 0) {
      console.log(`  · [${i+1}/${companies.length}] processed, ${found} contacts found so far`);
    }
  }

  console.log(`\n${"=".repeat(60)}`);
  console.log(`Done. Found ${found} real recruiter contacts from ${companies.length} company job pages.`);
  await prisma.$disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });
