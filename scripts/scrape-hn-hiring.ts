/**
 * Scrapes HN "Who is Hiring?" threads via Algolia (fast - no per-comment API calls).
 * Algolia indexes all HN comments and lets us search by story_ID.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HIRING_KEYWORDS = ["recruit","talent","hiring","hr@","people@","careers@","jobs@","hr.","talent.","join@","work@","apply@","career@"];
const BAD_KEYWORDS = ["support@","info@","hello@","hi@","contact@","press@","legal@","admin@","privacy@","security@","help@","noreply","no-reply","marketing@","partner@","media@","example.","sentry.","wixpress","amazonaws","@gmail.com","@yahoo.com","@hotmail.com","@outlook.com"];

function isGoodEmail(e: string): boolean {
  const l = e.toLowerCase();
  if (BAD_KEYWORDS.some(k => l.includes(k))) return false;
  if (l.length > 80 || !l.includes("@") || !l.includes(".")) return false;
  if (HIRING_KEYWORDS.some(k => l.includes(k))) return true;
  const local = l.split("@")[0];
  return local.includes(".") && local.length > 4 && !/\d{4,}/.test(local);
}

function extractEmails(text: string): string[] {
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

function extractCompany(text: string): string | null {
  const patterns = [
    /^([A-Z][A-Za-z0-9\s&\-,\.]+?)\s*\|/,
    /^([A-Z][A-Za-z0-9\s&\-,\.]+?)\s*\(/,
    /^([A-Z][A-Za-z0-9\s&\-,\.]+?)\s*[-–]/,
    /^([A-Z][A-Za-z0-9\s&\-,\.]{2,50}?)(?:\s+is\s+hiring|\s+is\s+looking|\s+seeks?\b)/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) return m[1].trim().substring(0, 60);
  }
  return null;
}

function isSalesRole(text: string): boolean {
  const keywords = ["sales","account executive","account manager","sdr","bdr","business development","inside sales","telemarket","cold call","appointment setter","closer","revenue","quota","smb","outbound","prospecting"];
  const l = text.toLowerCase();
  return keywords.some(k => l.includes(k));
}

async function fetchJson(url: string): Promise<any> {
  try {
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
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

async function dbSave(company: string, email: string, country: string, url: string | null) {
  for (let i = 0; i < 4; i++) {
    try {
      await prisma.company.upsert({
        where: { name: company },
        update: { email, source: "hn-hiring" },
        create: { name: company, email, country, source: "hn-hiring", sourceUrl: url, status: "new" },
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

async function main() {
  console.log("============================================================");
  console.log("  HN 'Who is Hiring?' — Algolia fast scraper");
  console.log("============================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  // Known "Who is Hiring?" monthly thread IDs (most recent first)
  const knownStoryIds = [
    42575329, 42276169, 41963612, 41653714, 41425242,
    41129813, 40846428, 40563542, 40224213, 39894820,
    39562986, 38842977, 38099535, 37798815, 37351971,
    36953881, 36627465, 35944007, 35424807, 34986767,
    34228909, 33818024, 33425060, 32980469, 32594944,
  ];

  let totalSaved = 0;

  for (const storyId of knownStoryIds) {
    console.log(`  Thread ${storyId}...`);
    let threadSaved = 0;

    for (let page = 0; page < 20; page++) {
      const data = await fetchJson(
        `https://hn.algolia.com/api/v1/search?tags=comment,story_${storyId}&hitsPerPage=100&page=${page}`
      );
      if (!data?.hits?.length) break;

      for (const hit of data.hits) {
        const rawText = hit.comment_text || "";
        if (!rawText) continue;

        const text = rawText
          .replace(/&#x27;/g, "'").replace(/&amp;/g, "&")
          .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
          .replace(/&quot;/g, '"').replace(/<p>/g, "\n")
          .replace(/<[^>]+>/g, " ");

        if (!isSalesRole(text)) continue;
        const email = bestEmail(extractEmails(text));
        if (!email) continue;
        const company = extractCompany(text);
        if (!company || company.length < 2) continue;

        let country = "US";
        const tl = text.toLowerCase();
        if (tl.includes(" uk ") || tl.includes("united kingdom") || tl.includes("london")) country = "UK";
        else if (tl.includes("australia") || tl.includes("sydney") || tl.includes("melbourne")) country = "AU";

        const ok = await dbSave(company, email, country, `https://news.ycombinator.com/item?id=${storyId}`);
        if (ok) { threadSaved++; console.log(`    ✅ ${company}: ${email}`); }
      }

      const totalPages = Math.ceil((data.nbHits || 0) / 100);
      if (page >= totalPages - 1) break;
      await new Promise(r => setTimeout(r, 150));
    }

    totalSaved += threadSaved;
    if (threadSaved) console.log(`  → ${threadSaved} saved from thread ${storyId}`);
    await new Promise(r => setTimeout(r, 300));
  }

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Saved ${totalSaved} total companies from HN.`);
  console.log(`Total in DB with email: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
