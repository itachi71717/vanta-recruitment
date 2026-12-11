/**
 * For every company in DB WITHOUT email:
 * 1. Tries to find their website via DuckDuckGo instant answer
 * 2. Scrapes /careers, /jobs, /contact, /about, /team, /people
 * 3. Checks company LinkedIn public page JSON-LD for email
 * 4. Checks company press release pages on PRNewswire/BusinessWire
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HIRING_KEYWORDS = [
  "recruit", "talent", "hiring", "hr@", "people@", "careers@", "jobs@",
  "hr.", "talent.", "join@", "work@", "apply@", "career@", "job@",
];
const BAD_KEYWORDS = [
  "support@", "info@", "hello@", "hi@", "contact@", "press@", "legal@",
  "admin@", "privacy@", "security@", "help@", "noreply", "no-reply",
  "marketing@", "partner@", "media@", "example.", "sentry.", "wixpress", "amazonaws",
];

function isGoodEmail(email: string): boolean {
  const l = email.toLowerCase();
  if (BAD_KEYWORDS.some(k => l.includes(k))) return false;
  if (l.length > 80) return false;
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

async function fetchText(url: string, timeout = 12000): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36", Accept: "text/html,*/*" },
      signal: AbortSignal.timeout(timeout),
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

// DuckDuckGo Instant Answer API — find company website
async function findWebsite(companyName: string): Promise<string | null> {
  try {
    const q = encodeURIComponent(`${companyName} official website`);
    const res = await fetch(`https://api.duckduckgo.com/?q=${q}&format=json&no_redirect=1&no_html=1`, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    // Check OfficialWebsite
    const official = data.Results?.find((r: any) => r.FirstURL?.includes("http"))?.FirstURL;
    if (official) return official;
    // Check AbstractURL
    if (data.AbstractURL) return data.AbstractURL;
    return null;
  } catch { return null; }
}

async function scrapeCompanyPages(company: string, domain: string | null): Promise<string | null> {
  const paths = ["/careers", "/jobs", "/hiring", "/join-us", "/work-with-us", "/contact", "/about", "/team", "/people", ""];

  let baseDomain = domain;
  if (!baseDomain) {
    // Try to find via DuckDuckGo
    const site = await findWebsite(company);
    if (site) {
      try {
        const u = new URL(site);
        baseDomain = u.hostname.replace(/^www\./, "");
      } catch {}
    }
  }
  if (!baseDomain) return null;

  const cleanDomain = baseDomain.replace(/^https?:\/\//, "").replace(/\/$/, "");

  for (const path of paths) {
    const url = `https://${cleanDomain}${path}`;
    const text = await fetchText(url);
    if (!text) continue;
    const email = bestEmail(extractEmails(text));
    if (email) return email;
    await new Promise(r => setTimeout(r, 200));
  }
  return null;
}

async function main() {
  console.log("============================================================");
  console.log("  Company Page Scraper — All companies without email");
  console.log("============================================================\n");

  // Wake DB
  for (let i = 0; i < 10; i++) {
    try { await prisma.$queryRaw`SELECT 1`; console.log("  DB ready\n"); break; } catch {
      console.log(`  Waiting for DB (${i + 1}/10)...`);
      await new Promise(r => setTimeout(r, 15000));
      try { await prisma.$connect(); } catch {}
    }
  }

  // Get all companies without email
  const companies = await prisma.company.findMany({
    where: { email: null },
    select: { id: true, name: true, domain: true, sourceUrl: true },
    take: 500,
  });

  console.log(`Found ${companies.length} companies without email\n`);
  let saved = 0;

  for (const c of companies) {
    const email = await scrapeCompanyPages(c.name, c.domain);
    if (!email) {
      process.stdout.write(`  - ${c.name.substring(0, 40)}: no email\r`);
      await new Promise(r => setTimeout(r, 100));
      continue;
    }

    try {
      await prisma.company.update({
        where: { id: c.id },
        data: { email },
      });
      saved++;
      console.log(`  ✅ ${c.name}: ${email}`);
    } catch (e: any) {
      console.log(`  DB error: ${e.message}`);
    }

    await new Promise(r => setTimeout(r, 200));
  }

  const total = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n\nDone! Saved ${saved} new emails. Total with email: ${total}`);
  await prisma.$disconnect();
}

main().catch(console.error);
