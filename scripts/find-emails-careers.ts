/**
 * Scrape company career/contact pages to find HR email addresses
 * For every company with a domain, visits multiple pages looking for emails
 * Prioritizes recruiting/HR emails, falls back to any company email
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.5",
};

const HR_KEYWORDS = ["recruit", "talent", "hr@", "hiring", "people@", "career", "job@", "jobs@", "hr.", "humanresource"];
const SKIP_EMAILS = new Set([
  "support@", "help@", "admin@", "info@", "marketing@", "sales@",
  "press@", "media@", "legal@", "privacy@", "noreply@", "no-reply@",
  "notifications@", "hello@", "contact@", "team@",
]);

function extractEmails(html: string, domain: string): string[] {
  const emails: Set<string> = new Set();
  const patterns = [
    /mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/g,
    /["'\s]([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})["'\s<]/g,
  ];
  for (const p of patterns) {
    let m;
    while ((m = p.exec(html)) !== null) {
      const e = m[1].toLowerCase();
      if (e.length > 80 || e.length < 5) continue;
      if (e.includes("example") || e.includes("placeholder") || e.includes("user@")) continue;
      if (!e.includes("@")) continue;
      // Only emails from this company's domain
      const emailDomain = e.split("@")[1];
      if (!emailDomain.includes(domain.split(".")[0])) continue;
      emails.add(e);
    }
  }
  return Array.from(emails);
}

function scoreEmail(email: string): number {
  const prefix = email.split("@")[0].toLowerCase();
  if (HR_KEYWORDS.some(k => prefix.includes(k))) return 100;
  for (const skip of SKIP_EMAILS) {
    if (email.startsWith(skip)) return 10;
  }
  return 50;
}

async function fetchPage(url: string): Promise<string> {
  try {
    const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(10000), redirect: "follow" });
    if (!r.ok) return "";
    return await r.text();
  } catch { return ""; }
}

async function findEmailsForDomain(domain: string): Promise<string | null> {
  const pages = [
    "https://" + domain + "/contact",
    "https://" + domain + "/contact-us",
    "https://" + domain + "/about",
    "https://" + domain + "/careers",
    "https://" + domain + "/jobs",
    "https://" + domain + "/hiring",
    "https://" + domain + "/team",
    "https://" + domain,
  ];

  const allEmails: string[] = [];

  for (const pageUrl of pages) {
    const html = await fetchPage(pageUrl);
    if (!html) continue;
    const emails = extractEmails(html, domain);
    allEmails.push(...emails);
    if (allEmails.length >= 3) break; // Enough emails found
    await new Promise(r => setTimeout(r, 200));
  }

  if (!allEmails.length) return null;

  // Only return hiring-specific emails (score 100), never generic ones
  allEmails.sort((a, b) => scoreEmail(b) - scoreEmail(a));
  const best = allEmails[0];
  if (scoreEmail(best) < 100) return null;
  return best;
}

async function main() {
  console.log("\n" + "=".repeat(60));
  console.log("  Career Page Email Finder");
  console.log("=".repeat(60) + "\n");

  const companies = await prisma.company.findMany({
    where: { domain: { not: null } },
    select: { id: true, name: true, domain: true, email: true },
  });

  console.log(`Companies with domain: ${companies.length}`);
  const withoutEmail = companies.filter(c => !c.email || c.email.startsWith("hr@"));
  console.log(`Companies to scan for emails: ${withoutEmail.length}\n`);

  let found = 0;
  for (let i = 0; i < withoutEmail.length; i++) {
    const co = withoutEmail[i];
    if (!co.domain) continue;

    const email = await findEmailsForDomain(co.domain);

    if (email) {
      await prisma.company.update({
        where: { id: co.id },
        data: { email },
      });
      found++;
      console.log(`  ✓ [${i+1}/${withoutEmail.length}] ${co.name.slice(0,30).padEnd(30)} → ${email}`);
    } else if (i % 50 === 0) {
      process.stdout.write(`  · [${i+1}/${withoutEmail.length}] processed, ${found} emails found\r`);
    }

    await new Promise(r => setTimeout(r, 300));
  }

  const totalWithEmail = await prisma.company.count({ where: { email: { not: null } } });
  const total = await prisma.company.count();

  console.log("\n\n" + "=".repeat(60));
  console.log(`  Found ${found} new emails. Total with email: ${totalWithEmail}/${total}`);
  console.log("=".repeat(60) + "\n");

  await prisma.$disconnect();
}

main().catch(console.error);
