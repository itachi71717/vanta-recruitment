/**
 * Scrapes Himalayas API — 120K+ remote jobs.
 * Himalayas includes applicationEmail field directly on jobs.
 * Only saves companies where we get a real hiring email.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HIRING_KEYWORDS = ["recruit", "talent", "hiring", "hr@", "people@", "careers@", "jobs@", "hr.", "talent.", "join@"];
const BAD_KEYWORDS = ["support", "info", "hello", "hi@", "contact@", "sales@", "press", "legal", "admin", "privacy", "security", "help", "noreply", "no-reply", "marketing", "partner", "media"];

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
    !e.includes("example.") && !e.includes("sentry.") &&
    !e.includes(".png") && !e.includes(".jpg") && e.includes(".")
  );
}

async function dbSave(company: string, email: string, country: string, url: string | null) {
  for (let i = 0; i < 5; i++) {
    try {
      await prisma.company.upsert({
        where: { name: company },
        update: { email, source: "himalayas", sourceUrl: url },
        create: { name: company, email, country, source: "himalayas", sourceUrl: url, status: "new" },
      });
      return true;
    } catch {
      if (i === 4) return false;
      await new Promise(r => setTimeout(r, 15000 * (i + 1)));
      try { await prisma.$connect(); } catch {}
    }
  }
  return false;
}

async function main() {
  console.log("============================================================");
  console.log("  Himalayas Email Scraper — 120K Remote Jobs");
  console.log("============================================================\n");

  let saved = 0;
  let checked = 0;
  let cursor: string | undefined;

  for (let page = 0; page < 500; page++) {
    const url = cursor
      ? `https://himalayas.app/jobs/api?limit=100&after=${cursor}`
      : `https://himalayas.app/jobs/api?limit=100`;

    let data: any;
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) { console.log(`  HTTP ${res.status}, stopping`); break; }
      data = await res.json();
    } catch (e: any) {
      console.log(`  Fetch error: ${e.message}`);
      await new Promise(r => setTimeout(r, 5000));
      continue;
    }

    const jobs = data?.jobs || [];
    if (!jobs.length) { console.log("  No more jobs."); break; }

    for (const job of jobs) {
      checked++;
      const company = job.companyName?.trim() || job.company?.name?.trim();
      if (!company) continue;

      let email: string | null = null;
      if (job.applicationEmail && job.applicationEmail.includes("@")) {
        const e = job.applicationEmail.trim().toLowerCase();
        if (!BAD_KEYWORDS.some(k => e.includes(k))) email = e;
      }

      if (!email && job.description) {
        const emails = extractEmails(job.description);
        const good = emails.filter(isGoodEmail);
        if (good.length) email = good[0];
      }

      if (!email) continue;

      const country = job.locationRestrictions?.[0] || "US";
      const jobUrl = job.url || `https://himalayas.app/jobs/${job.slug}`;

      const ok = await dbSave(company, email, country, jobUrl);
      if (ok) { saved++; console.log(`  ✅ ${company}: ${email}`); }
    }

    cursor = data.metadata?.nextCursor;
    if (!cursor) { console.log("  No next cursor, done."); break; }

    if (page % 10 === 0) {
      console.log(`  [page ${page + 1}] checked ${checked} jobs | found ${saved} emails so far`);
    }
    await new Promise(r => setTimeout(r, 200));
  }

  const total = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\nDone! Saved ${saved} new companies with emails. Total in DB: ${total}`);
  await prisma.$disconnect();
}

main().catch(console.error);
