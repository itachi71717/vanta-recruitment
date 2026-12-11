/**
 * Scrapes ALL 121K Himalayas remote jobs for hiring emails.
 * Uses cursor pagination correctly (data.nextCursor, offset= param).
 * Max 20 jobs per request (API cap), so ~6000 pages for all 121K.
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

async function dbSave(company: string, email: string, country: string, url: string | null) {
  for (let i = 0; i < 4; i++) {
    try {
      await prisma.company.upsert({
        where: { name: company },
        update: { email, source: "himalayas" },
        create: { name: company, email, country, source: "himalayas", sourceUrl: url, status: "new" },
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

async function wakeDB() {
  for (let i = 0; i < 10; i++) {
    try { await prisma.$queryRaw`SELECT 1`; return; } catch {
      console.log(`  Waiting for DB (${i + 1}/10)...`);
      await new Promise(r => setTimeout(r, 15000));
      try { await prisma.$connect(); } catch {}
    }
  }
}

async function main() {
  console.log("============================================================");
  console.log("  Himalayas Email Scraper — 121K Remote Jobs");
  console.log("============================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  let saved = 0;
  let checked = 0;
  let consecutiveFails = 0;
  let cursor: string | null = null;

  for (let page = 0; page < 10000; page++) {
    const apiUrl = cursor
      ? `https://himalayas.app/jobs/api?offset=${cursor}`
      : `https://himalayas.app/jobs/api`;

    let data: any = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(apiUrl, {
          headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36" },
          signal: AbortSignal.timeout(20000),
        });
        if (res.ok) {
          data = await res.json();
          break;
        }
        if (res.status === 429) {
          console.log("  Rate limited, waiting 30s...");
          await new Promise(r => setTimeout(r, 30000));
        } else {
          console.log(`  HTTP ${res.status}`);
        }
      } catch (e: any) {
        if (attempt === 2) console.log(`  Fetch error: ${e.message}`);
        await new Promise(r => setTimeout(r, 5000));
      }
    }

    if (!data) { consecutiveFails++; if (consecutiveFails > 5) break; continue; }
    consecutiveFails = 0;

    const jobs: any[] = data.jobs || [];
    if (!jobs.length) { console.log("  No jobs returned — done."); break; }

    for (const job of jobs) {
      checked++;
      const company = job.companyName?.trim();
      if (!company) continue;

      let email: string | null = null;

      // applicationLink as mailto:
      const appLink = (job.applicationLink || "").trim();
      if (appLink.startsWith("mailto:")) {
        const raw = appLink.replace("mailto:", "").split("?")[0].trim().toLowerCase();
        if (isGoodEmail(raw)) email = raw;
      }

      // description scan
      if (!email) email = bestEmail(extractEmails(job.description || ""));

      if (!email) continue;

      const country = Array.isArray(job.locationRestrictions) && job.locationRestrictions.length
        ? job.locationRestrictions[0] : "REMOTE";
      const jobUrl = `https://himalayas.app/companies/${job.companySlug || ""}`;

      const ok = await dbSave(company, email, country, jobUrl);
      if (ok) {
        saved++;
        console.log(`  ✅ ${company}: ${email}`);
      }
    }

    // Advance cursor
    const nextCursor: string | null = data.nextCursor || null;

    if (page % 100 === 0) {
      const dbCount = await prisma.company.count({ where: { email: { not: null } } });
      console.log(`  [page ${page + 1}] checked ${checked} | saved ${saved} | DB total: ${dbCount} | cursor: ${nextCursor?.substring(0, 20) || "null"}`);
    }

    if (!nextCursor) { console.log("  No nextCursor returned, done."); break; }
    if (nextCursor === cursor) { console.log("  Cursor unchanged, done."); break; }
    cursor = nextCursor;

    // Small delay to be respectful
    await new Promise(r => setTimeout(r, 180));
  }

  const dbCount = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Checked ${checked} jobs, saved ${saved} new companies.`);
  console.log(`Total in DB with email: ${dbCount}`);
  await prisma.$disconnect();
}

main().catch(console.error);
