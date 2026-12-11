/**
 * Scrapes company websites (from domain field) for hiring emails.
 * Checks /careers, /jobs, /contact, /about, /team pages.
 * Only saves real hiring-specific emails.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HIRING_KEYWORDS = ["recruit", "talent", "hiring", "hr@", "people@", "careers@", "jobs@", "hr.", "talent.", "join@", "work@"];
const BAD_KEYWORDS = ["support", "info", "hello", "hi@", "contact@", "sales@", "press", "legal", "admin", "privacy", "security", "help", "noreply", "no-reply", "marketing", "partner"];

function isGoodEmail(email: string): boolean {
  const l = email.toLowerCase();
  if (BAD_KEYWORDS.some(k => l.includes(k))) return false;
  if (HIRING_KEYWORDS.some(k => l.includes(k))) return true;
  const local = l.split("@")[0];
  // firstname.lastname@company.com pattern
  if (local.includes(".") && local.length > 4 && !/\d{3,}/.test(local)) return true;
  return false;
}

function extractEmails(text: string): string[] {
  const matches = text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || [];
  return [...new Set(matches)].filter(e =>
    !e.includes("example.") && !e.includes("sentry.") && !e.includes("wixpress") &&
    !e.includes(".png") && !e.includes(".jpg") && e.includes(".") &&
    !e.endsWith(".com.") && e.length < 80
  );
}

async function fetchPage(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Accept: "text/html",
      },
      signal: AbortSignal.timeout(10000),
      redirect: "follow",
    });
    if (!res.ok) return null;
    const html = await res.text();
    // Strip scripts/styles, extract text
    return html.replace(/<script[\s\S]*?<\/script>/gi, " ")
               .replace(/<style[\s\S]*?<\/style>/gi, " ")
               .replace(/<[^>]+>/g, " ")
               .replace(/\s+/g, " ");
  } catch { return null; }
}

async function main() {
  console.log("============================================================");
  console.log("  Domain Email Scraper — Company Websites");
  console.log("============================================================\n");

  const companies = await prisma.company.findMany({
    where: { email: null, domain: { not: null } },
    select: { id: true, name: true, domain: true },
  });

  console.log(`Found ${companies.length} companies with domains but no email\n`);

  const paths = ["/careers", "/jobs", "/hiring", "/join", "/contact", "/about", "/team", "/people", ""];
  let saved = 0;

  for (const c of companies) {
    const domain = c.domain!.replace(/^https?:\/\//, "").replace(/\/$/, "");
    let found = false;

    for (const path of paths) {
      if (found) break;
      const url = `https://${domain}${path}`;
      const text = await fetchPage(url);
      if (!text) continue;

      const emails = extractEmails(text);
      const good = emails.filter(isGoodEmail);
      if (!good.length) continue;

      good.sort((a, b) => {
        const scoreA = HIRING_KEYWORDS.filter(k => a.toLowerCase().includes(k)).length;
        const scoreB = HIRING_KEYWORDS.filter(k => b.toLowerCase().includes(k)).length;
        return scoreB - scoreA;
      });

      const email = good[0];
      try {
        await prisma.company.update({
          where: { id: c.id },
          data: { email },
        });
        saved++;
        console.log(`  ✅ ${c.name}: ${email} (from ${path || "/"})`);
        found = true;
      } catch (e: any) {
        console.log(`  DB error for ${c.name}: ${e.message}`);
      }
    }

    if (!found) {
      process.stdout.write(`  - ${c.name}: no email found\r`);
    }

    await new Promise(r => setTimeout(r, 300));
  }

  const total = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n\nDone! Saved ${saved} new emails from company websites.`);
  console.log(`Total companies with email: ${total}`);
  await prisma.$disconnect();
}

main().catch(console.error);
