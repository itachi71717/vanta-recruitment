/**
 * Two targeted scrapers:
 * 1. Gumtree.com.au - Australian classified ads (jobs section has direct emails)
 * 2. HN hiring thread Dec 2024 - direct Firebase API fetch with no Algolia filtering
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const MUST_HAVE_KEYWORDS = ["recruit","talent","hiring@","hr@","people@","careers@","jobs@","talent@","join@","apply@","career@","team@","work@"];
const BAD_KEYWORDS = ["support@","info@","hello@","hi@","contact@","press@","legal@","admin@","privacy@","security@","help@","noreply","no-reply","marketing@","partner@","media@","example.","sentry.","wixpress","amazonaws","@gmail.com","@yahoo.com","@hotmail.com","@gumtree.com","@seek.com","@indeed.com"];

function isHiringEmail(e: string): boolean {
  const l = e.toLowerCase();
  if (BAD_KEYWORDS.some(k => l.includes(k))) return false;
  if (l.length > 80 || !l.includes("@") || !l.includes(".")) return false;
  return MUST_HAVE_KEYWORDS.some(k => l.includes(k));
}

function isBroadGoodEmail(e: string): boolean {
  const l = e.toLowerCase();
  if (BAD_KEYWORDS.some(k => l.includes(k))) return false;
  if (l.length > 80 || !l.includes("@") || !l.includes(".")) return false;
  // Accept any professional email (not generic/free email)
  const freeProviders = ["gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "live.com", "aol.com"];
  if (freeProviders.some(p => l.endsWith("@" + p))) return false;
  return true;
}

function extractEmails(text: string): string[] {
  return [...new Set(text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || [])];
}

function bestEmail(emails: string[], strict = true): string | null {
  const good = emails.filter(strict ? isHiringEmail : isBroadGoodEmail);
  if (!good.length) return null;
  good.sort((a, b) => {
    const sa = MUST_HAVE_KEYWORDS.filter(k => a.toLowerCase().includes(k)).length;
    const sb = MUST_HAVE_KEYWORDS.filter(k => b.toLowerCase().includes(k)).length;
    return sb - sa;
  });
  return good[0];
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#\d+;/g, " ").replace(/\s+/g, " ");
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36", "Accept": "text/html,*/*" },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch { return null; }
}

async function fetchJson(url: string): Promise<any> {
  const text = await fetchText(url);
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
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

// ── Gumtree.com.au ──────────────────────────────────────────────────────
async function scrapeGumtreeAU(): Promise<number> {
  console.log("\n── Gumtree.com.au (AU classified jobs) ──");
  let found = 0;

  const searches = [
    "https://www.gumtree.com.au/s-sales/k0c9340l3008839",
    "https://www.gumtree.com.au/s-telesales/k0c9340",
    "https://www.gumtree.com.au/s-account-manager/k0c9340",
    "https://www.gumtree.com.au/s-business-development/k0c9340",
    "https://www.gumtree.com.au/s-sales-representative/k0c9340",
  ];

  for (const url of searches) {
    const html = await fetchText(url);
    if (!html) continue;

    // Extract listing URLs
    const listingUrls = [...new Set(
      (html.match(/href="(\/ad\/[^"]+\/\d+)">/g) || [])
        .map(h => h.match(/href="([^"]+)"/)?.[1] || "")
        .filter(Boolean)
        .map(p => `https://www.gumtree.com.au${p}`)
    )].slice(0, 30);

    for (const listingUrl of listingUrls) {
      const listingHtml = await fetchText(listingUrl);
      if (!listingHtml) continue;

      const text = stripHtml(listingHtml);
      // Try strict hiring email first, then broad
      let email = bestEmail(extractEmails(text), true);
      if (!email) email = bestEmail(extractEmails(text), false);
      if (!email) { await new Promise(r => setTimeout(r, 200)); continue; }

      // Extract company from listing
      const companyMatch = listingHtml.match(/"advertiser_name":"([^"]+)"/) ||
                           listingHtml.match(/"seller_name":"([^"]+)"/);
      const company = companyMatch?.[1] || email.split("@")[1].split(".")[0];
      if (!company || company.length < 2) continue;

      const ok = await dbSave(company, email, "AU", "gumtree-au", listingUrl);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
      await new Promise(r => setTimeout(r, 300));
    }
    await new Promise(r => setTimeout(r, 500));
  }

  // Also try Gumtree UK
  const ukSearches = [
    "https://www.gumtree.com/jobs/sales/london/page1",
    "https://www.gumtree.com/jobs/sales/uk/page1",
    "https://www.gumtree.com/jobs/telesales/uk/page1",
  ];

  for (const url of ukSearches) {
    const html = await fetchText(url);
    if (!html) continue;
    const text = stripHtml(html);
    const emails = extractEmails(text).filter(e => bestEmail([e], false) !== null && !e.includes("@gumtree.com"));
    for (const email of emails.slice(0, 10)) {
      const company = email.split("@")[1].split(".")[0];
      if (!company || company.length < 2) continue;
      const ok = await dbSave(company, email, "UK", "gumtree-uk", url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email} (UK)`); }
    }
    await new Promise(r => setTimeout(r, 500));
  }

  return found;
}

// ── HN Direct Firebase API ───────────────────────────────────────────────
async function scrapeHNDirect(): Promise<number> {
  console.log("\n── HN Dec 2024 thread - direct Firebase API ──");
  let found = 0;

  // Thread ID for Dec 2024 "Who is Hiring?"
  const THREAD_ID = 42575329;

  const thread = await fetchJson(`https://hacker-news.firebaseio.com/v0/item/${THREAD_ID}.json`);
  if (!thread?.kids?.length) return 0;

  console.log(`  ${thread.kids.length} top-level comments to scan`);
  const kids = thread.kids.slice(0, 600);

  // Batch fetch - 20 at a time
  for (let i = 0; i < kids.length; i += 20) {
    const batch = kids.slice(i, i + 20);
    const comments = await Promise.all(
      batch.map(id => fetchJson(`https://hacker-news.firebaseio.com/v0/item/${id}.json`))
    );

    for (const c of comments) {
      if (!c?.text || c.deleted || c.dead) continue;
      const text = c.text
        .replace(/&#x27;/g, "'").replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"').replace(/<p>/g, "\n")
        .replace(/<a[^>]*href="([^"]+)"[^>]*>[^<]*<\/a>/gi, " $1 ")
        .replace(/<[^>]+>/g, " ");

      // Look for mailto: links explicitly
      const mailtoEmails = (c.text.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/g) || [])
        .map((m: string) => m.replace("mailto:", ""));

      const allEmails = [...mailtoEmails, ...extractEmails(text)];
      let email = bestEmail(allEmails, true);
      if (!email) email = bestEmail(allEmails, false);
      if (!email) continue;

      // Extract company name from first line of comment
      const firstLine = text.split("\n")[0].trim();
      let company = firstLine.match(/^([A-Z][A-Za-z0-9\s&\-,\.]{2,50}?)(?:\s+\||\s+\(|\s+[-–])/)?.[1]?.trim()
        || firstLine.match(/^([A-Z][A-Za-z0-9\s&\-,\.]{3,50}?)(?:\s+is\s+|\s+–|$)/)?.[1]?.trim()
        || "";
      if (!company || company.length < 2 || company.length > 60) {
        company = email.split("@")[1].split(".")[0];
        company = company.charAt(0).toUpperCase() + company.slice(1);
      }

      let country = "US";
      const tl = text.toLowerCase();
      if (tl.includes("united kingdom") || tl.includes("london") || tl.match(/\buk\b/)) country = "UK";
      else if (tl.includes("australia") || tl.includes("sydney") || tl.includes("melbourne")) country = "AU";

      const ok = await dbSave(company, email, country, "hn-dec2024", `https://news.ycombinator.com/item?id=${THREAD_ID}`);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }

    process.stdout.write(`  Progress: ${Math.min(i + 20, kids.length)}/${kids.length}\r`);
    await new Promise(r => setTimeout(r, 200));
  }

  console.log(""); // newline after progress
  return found;
}

async function main() {
  console.log("============================================================");
  console.log("  Gumtree AU/UK + HN Dec 2024 Direct Firebase Scraper");
  console.log("============================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  let total = 0;
  total += await scrapeGumtreeAU();
  total += await scrapeHNDirect();

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Saved ${total} new companies.`);
  console.log(`Total in DB with email: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
