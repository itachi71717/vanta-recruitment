/**
 * Scrapes Arbeitnow job pages for company contact emails.
 * Arbeitnow is a European job board that sometimes lists direct email contacts.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HIRING_KEYWORDS = ["recruit", "talent", "hiring", "hr@", "people@", "careers@", "jobs@", "hr.", "bewerbung", "bewerbungen", "job@", "career@", "join@", "work@", "apply@"];
const BAD_KEYWORDS = ["support", "press", "legal", "privacy", "security", "help", "noreply", "no-reply", "partner", "dsgvo", "datenschutz", "impressum"];

function isGoodEmail(email: string): boolean {
  const l = email.toLowerCase();
  if (BAD_KEYWORDS.some(k => l.includes(k))) return false;
  if (HIRING_KEYWORDS.some(k => l.includes(k))) return true;
  const local = l.split("@")[0];
  if (local.includes(".") && local.length > 4) return true;
  return false;
}

function extractEmails(text: string): string[] {
  const matches = text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || [];
  return [...new Set(matches)].filter(e =>
    !e.includes("example.") && !e.includes("sentry.") && !e.includes("wixpress") &&
    !e.includes(".png") && !e.includes(".jpg") && e.includes(".") && e.length < 80
  );
}

async function fetchPage(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36", Accept: "text/html,application/xhtml+xml" },
      signal: AbortSignal.timeout(12000),
      redirect: "follow",
    });
    if (!res.ok) return null;
    const html = await res.text();
    return html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");
  } catch { return null; }
}

async function wakeDB(retries = 10) {
  for (let i = 0; i < retries; i++) {
    try { await prisma.$queryRaw`SELECT 1`; return; } catch {
      console.log(`  Waiting for DB... (${i + 1}/${retries})`);
      await new Promise(r => setTimeout(r, 15000));
      try { await prisma.$connect(); } catch {}
    }
  }
}

async function main() {
  console.log("============================================================");
  console.log("  Arbeitnow Email Scraper");
  console.log("============================================================\n");

  await wakeDB();

  let saved = 0;
  let checked = 0;

  // Fetch Arbeitnow API
  for (let page = 1; page <= 50; page++) {
    const url = `https://www.arbeitnow.com/api/job-board-api?page=${page}`;
    let data: any;
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) { console.log(`  HTTP ${res.status} on page ${page}`); break; }
      data = await res.json();
    } catch (e: any) {
      console.log(`  Error: ${e.message}`); break;
    }

    const jobs = data?.data || [];
    if (!jobs.length) { console.log("  No more jobs."); break; }

    for (const job of jobs) {
      checked++;
      const company = job.company_name?.trim();
      if (!company) continue;

      // Check description for email
      const desc = job.description || "";
      let email: string | null = null;
      const emails = extractEmails(desc);
      const good = emails.filter(isGoodEmail);
      if (good.length) email = good[0];

      // If no email in desc, check the job posting page
      if (!email && job.url) {
        const pageText = await fetchPage(job.url);
        if (pageText) {
          const pageEmails = extractEmails(pageText).filter(isGoodEmail);
          if (pageEmails.length) email = pageEmails[0];
        }
        await new Promise(r => setTimeout(r, 300));
      }

      if (!email) continue;

      const country = job.remote ? "DE" : (job.location?.includes("UK") ? "GB" : "DE");

      try {
        await prisma.company.upsert({
          where: { name: company },
          update: { email, source: "arbeitnow", sourceUrl: job.url || null },
          create: { name: company, email, country, source: "arbeitnow", sourceUrl: job.url || null, status: "new" },
        });
        saved++;
        console.log(`  âœ… ${company}: ${email}`);
      } catch {}
    }

    console.log(`  [page ${page}] checked ${checked} | found ${saved}`);
    await new Promise(r => setTimeout(r, 500));
  }

  const total = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\nDone! Saved ${saved} companies. Total with email: ${total}`);
  await prisma.$disconnect();
}

main().catch(console.error);

