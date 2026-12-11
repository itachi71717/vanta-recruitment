/**
 * Scrapes real recruiter emails from ATS job pages (Lever, Greenhouse, Workable, Ashby)
 * Only saves hiring-specific emails - never generic ones
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient({
  datasources: { db: { url: process.env.DATABASE_URL } },
});

async function dbRetry<T>(fn: () => Promise<T>, retries = 5): Promise<T> {
  for (let i = 0; i < retries; i++) {
    try {
      return await fn();
    } catch (e: any) {
      if (i === retries - 1) throw e;
      const wait = 15000 * (i + 1);
      console.log(`  DB error, retrying in ${wait / 1000}s...`);
      await new Promise((r) => setTimeout(r, wait));
      try { await prisma.$connect(); } catch {}
    }
  }
  throw new Error("unreachable");
}

const HIRING_KEYWORDS = [
  "recruit", "talent", "hiring", "hr@", "people@", "careers@", "jobs@",
  "hr.", "talent.", "people.", "join@", "work@",
];

const BAD_KEYWORDS = [
  "support", "info", "hello", "hi@", "contact", "sales", "press",
  "legal", "admin", "privacy", "security", "help", "noreply", "no-reply",
  "marketing", "partnerships", "partner", "media",
];

function scoreEmail(email: string): number {
  const lower = email.toLowerCase();
  if (BAD_KEYWORDS.some((k) => lower.includes(k))) return 0;
  if (HIRING_KEYWORDS.some((k) => lower.includes(k))) return 100;
  return 0;
}

function extractEmails(html: string): string[] {
  const matches = html.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || [];
  return [...new Set(matches)].filter((e) => !e.includes("example.") && !e.includes("sentry."));
}

async function fetchPage(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Accept: "text/html,application/xhtml+xml",
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

// Extract company domain from ATS URL
function getDomainFromATS(url: string, companyName: string): string | null {
  try {
    const u = new URL(url);
    // Lever: jobs.lever.co/companyslug
    if (u.hostname === "jobs.lever.co") {
      const slug = u.pathname.split("/")[1];
      return slug ? `${slug}.com` : null;
    }
    // Greenhouse: boards.greenhouse.io/companyslug
    if (u.hostname === "boards.greenhouse.io") {
      const slug = u.pathname.split("/")[1];
      return slug ? `${slug}.com` : null;
    }
    // Workable: apply.workable.com/companyslug
    if (u.hostname === "apply.workable.com") {
      const slug = u.pathname.split("/")[1];
      return slug ? `${slug}.com` : null;
    }
    // Ashby: jobs.ashbyhq.com/companyslug
    if (u.hostname === "jobs.ashbyhq.com") {
      const slug = u.pathname.split("/")[1];
      return slug ? `${slug}.com` : null;
    }
    return null;
  } catch {
    return null;
  }
}

// Try to find email on the company's own careers/contact page
async function findEmailOnCareerPage(domain: string): Promise<string | null> {
  const pages = [
    `https://${domain}/careers`,
    `https://${domain}/jobs`,
    `https://${domain}/contact`,
    `https://${domain}/about`,
  ];

  for (const url of pages) {
    const html = await fetchPage(url);
    if (!html) continue;
    const emails = extractEmails(html);
    const good = emails.filter((e) => scoreEmail(e) >= 100);
    if (good.length > 0) {
      good.sort((a, b) => scoreEmail(b) - scoreEmail(a));
      return good[0];
    }
  }
  return null;
}

async function main() {
  console.log("============================================================");
  console.log("  ATS Email Scraper — Lever, Greenhouse, Workable, Ashby");
  console.log("============================================================\n");

  // Get companies with ATS sourceUrls but no email
  const companies = await dbRetry(() => prisma.company.findMany({
    where: {
      email: null,
      sourceUrl: { not: null },
      OR: [
        { sourceUrl: { contains: "lever.co" } },
        { sourceUrl: { contains: "greenhouse.io" } },
        { sourceUrl: { contains: "workable.com" } },
        { sourceUrl: { contains: "ashbyhq.com" } },
        { sourceUrl: { contains: "jobicy.com" } },
        { sourceUrl: { contains: "remotive.com" } },
        { sourceUrl: { contains: "himalayas.app" } },
      ],
    },
    select: { id: true, name: true, sourceUrl: true, domain: true },
    take: 2000,
  }));

  console.log(`Found ${companies.length} companies with ATS URLs to scrape\n`);

  let found = 0;
  let checked = 0;

  for (const company of companies) {
    checked++;
    if (checked % 50 === 0) {
      console.log(`  Checked ${checked}/${companies.length} | Found ${found} emails`);
    }

    const url = company.sourceUrl!;
    let email: string | null = null;

    // First try scraping the job posting page itself
    const html = await fetchPage(url);
    if (html) {
      const emails = extractEmails(html);
      const good = emails.filter((e) => scoreEmail(e) >= 100);
      if (good.length > 0) {
        good.sort((a, b) => scoreEmail(b) - scoreEmail(a));
        email = good[0];
      }
    }

    // If no email found on job page, try the company's careers/contact page
    if (!email) {
      const domain = company.domain || getDomainFromATS(url, company.name);
      if (domain) {
        email = await findEmailOnCareerPage(domain);
        if (!email) {
          // Try www. prefix
          email = await findEmailOnCareerPage(`www.${domain}`);
        }
      }
    }

    if (email) {
      await dbRetry(() => prisma.company.update({
        where: { id: company.id },
        data: { email },
      }));
      found++;
      console.log(`  ✅ ${company.name}: ${email}`);
    }

    await new Promise((r) => setTimeout(r, 300));
  }

  console.log(`\n✅ Done! Found ${found} real hiring emails from ${checked} companies`);
  await prisma.$disconnect();
}

main().catch(console.error);
