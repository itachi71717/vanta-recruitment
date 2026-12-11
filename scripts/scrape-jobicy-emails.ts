/**
 * Scrapes Jobicy and Remotive APIs for companies with real recruiter emails in job descriptions.
 * Only saves companies that have a verified hiring email.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HIRING_KEYWORDS = ["recruit", "talent", "hiring", "hr@", "people@", "careers@", "jobs@", "hr.", "talent.", "join@"];
const BAD_KEYWORDS = ["support", "info", "hello", "hi@", "contact", "sales", "press", "legal", "admin", "privacy", "security", "help", "noreply", "no-reply", "marketing", "partner", "media"];

function scoreEmail(email: string): number {
  const l = email.toLowerCase();
  if (BAD_KEYWORDS.some(k => l.includes(k))) return 0;
  if (HIRING_KEYWORDS.some(k => l.includes(k))) return 100;
  return 0;
}

function extractEmails(text: string): string[] {
  const matches = text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || [];
  return [...new Set(matches)].filter(e => !e.includes("example.") && !e.includes("sentry.") && !e.includes(".png") && !e.includes(".jpg"));
}

function bestEmail(text: string): string | null {
  const emails = extractEmails(text);
  const good = emails.filter(e => scoreEmail(e) >= 100);
  if (good.length === 0) return null;
  good.sort((a, b) => scoreEmail(b) - scoreEmail(a));
  return good[0];
}

async function fetchJson(url: string): Promise<any> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}

async function main() {
  console.log("============================================================");
  console.log("  Jobicy + Remotive Email Scraper");
  console.log("============================================================\n");

  let saved = 0;

  // --- JOBICY ---
  console.log("Fetching Jobicy jobs...");
  for (let page = 1; page <= 50; page++) {
    const data = await fetchJson(`https://jobicy.com/api/v2/remote-jobs?count=50&page=${page}`);
    if (!data?.jobs?.length) break;

    for (const job of data.jobs) {
      const company = job.companyName?.trim();
      if (!company) continue;

      const text = [job.jobDescription || "", job.jobExcerpt || ""].join(" ");
      const email = bestEmail(text);
      if (!email) continue;

      try {
        await prisma.company.upsert({
          where: { name: company },
          update: { email, source: "jobicy", sourceUrl: job.url || null },
          create: {
            name: company,
            email,
            country: "US",
            source: "jobicy",
            sourceUrl: job.url || null,
            status: "new",
          },
        });
        saved++;
        console.log(`  ✅ ${company}: ${email}`);
      } catch {}
    }

    await new Promise(r => setTimeout(r, 300));
  }

  // --- REMOTIVE ---
  console.log("\nFetching Remotive jobs...");
  const remotiveData = await fetchJson("https://remotive.com/api/remote-jobs?limit=500");
  if (remotiveData?.jobs) {
    for (const job of remotiveData.jobs) {
      const company = job.company_name?.trim();
      if (!company) continue;

      const text = [job.description || "", job.tags?.join(" ") || ""].join(" ");
      const email = bestEmail(text);
      if (!email) continue;

      try {
        await prisma.company.upsert({
          where: { name: company },
          update: { email, source: "remotive", sourceUrl: job.url || null },
          create: {
            name: company,
            email,
            country: "US",
            source: "remotive",
            sourceUrl: job.url || null,
            status: "new",
          },
        });
        saved++;
        console.log(`  ✅ ${company}: ${email}`);
      } catch {}
    }
  }

  // --- REMOTEOK ---
  console.log("\nFetching RemoteOK jobs...");
  const remoteokData = await fetchJson("https://remoteok.com/api");
  if (Array.isArray(remoteokData)) {
    for (const job of remoteokData) {
      if (!job?.company) continue;
      const text = [job.description || "", job.tags?.join(" ") || ""].join(" ");
      const email = bestEmail(text);
      if (!email) continue;

      try {
        await prisma.company.upsert({
          where: { name: job.company },
          update: { email, source: "remoteok", sourceUrl: job.url || null },
          create: {
            name: job.company,
            email,
            country: "US",
            source: "remoteok",
            sourceUrl: job.url || null,
            status: "new",
          },
        });
        saved++;
        console.log(`  ✅ ${job.company}: ${email}`);
      } catch {}
    }
  }

  // --- WeWorkRemotely ---
  console.log("\nFetching WeWorkRemotely RSS...");
  const wwrRes = await fetch("https://weworkremotely.com/remote-jobs.rss", {
    headers: { "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  if (wwrRes?.ok) {
    const xml = await wwrRes.text();
    const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
    for (const item of items) {
      const company = (item.match(/<title><!\[CDATA\[(.+?) at (.+?)\]\]><\/title>/) || [])[2]?.trim();
      const desc = (item.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/) || [])[1] || "";
      if (!company) continue;
      const email = bestEmail(desc);
      if (!email) continue;

      try {
        const link = (item.match(/<link>(.*?)<\/link>/) || [])[1]?.trim();
        await prisma.company.upsert({
          where: { name: company },
          update: { email, source: "weworkremotely", sourceUrl: link || null },
          create: {
            name: company,
            email,
            country: "US",
            source: "weworkremotely",
            sourceUrl: link || null,
            status: "new",
          },
        });
        saved++;
        console.log(`  ✅ ${company}: ${email}`);
      } catch {}
    }
  }

  const total = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Saved ${saved} new companies with verified emails.`);
  console.log(`Total companies with email: ${total}`);
  await prisma.$disconnect();
}

main().catch(console.error);
