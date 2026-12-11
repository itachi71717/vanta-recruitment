/**
 * HN 'Who is Hiring?' — collect ALL corporate hiring emails (not just sales roles).
 * Companies hiring ANY role have a talent team that also handles sales hiring.
 * We collect their jobs@ / hr@ / talent@ / careers@ emails as direct hiring contacts.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const MUST_HAVE_KEYWORDS = ["recruit","talent","hiring@","hr@","people@","careers@","jobs@","talent@","join@","apply@","career@","team@"];
const BAD_KEYWORDS = ["support@","info@","hello@","hi@","contact@","press@","legal@","admin@","privacy@","security@","help@","noreply","no-reply","marketing@","partner@","media@","example.","sentry.","wixpress","amazonaws","@gmail.com","@yahoo.com","@hotmail.com","@outlook.com"];

function isHiringEmail(e: string): boolean {
  const l = e.toLowerCase();
  if (BAD_KEYWORDS.some(k => l.includes(k))) return false;
  if (l.length > 80 || !l.includes("@") || !l.includes(".")) return false;
  // Must be a clear hiring/talent email (not generic "firstname.lastname@")
  return MUST_HAVE_KEYWORDS.some(k => l.includes(k));
}

function extractEmails(text: string): string[] {
  return [...new Set(text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || [])];
}

function bestEmail(emails: string[]): string | null {
  const good = emails.filter(isHiringEmail);
  if (!good.length) return null;
  good.sort((a, b) => {
    const sa = MUST_HAVE_KEYWORDS.filter(k => a.toLowerCase().includes(k)).length;
    const sb = MUST_HAVE_KEYWORDS.filter(k => b.toLowerCase().includes(k)).length;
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
    /^([A-Z][A-Za-z0-9\s&\-,\.]{2,50}?)\s+\|/,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) return m[1].trim().substring(0, 60);
  }
  return null;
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
  console.log("  HN 'Who is Hiring?' — All corporate emails (no role filter)");
  console.log("============================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  const knownStoryIds = [
    42575329, 42276169, 41963612, 41653714, 41425242,
    41129813, 40846428, 40563542, 40224213, 39894820,
    39562986, 38842977, 38099535, 37798815, 37351971,
    36953881, 36627465, 35944007, 35424807, 34986767,
    34228909, 33818024, 33425060, 32980469, 32594944,
    // Earlier threads
    32077671, 31359880, 30797534, 30457537, 30252105,
    29970079, 29837557, 28809017, 28342774, 27824694,
  ];

  let totalSaved = 0;
  let totalChecked = 0;

  for (const storyId of knownStoryIds) {
    let threadSaved = 0;

    for (let page = 0; page < 10; page++) {
      const data = await fetchJson(
        `https://hn.algolia.com/api/v1/search?tags=comment,story_${storyId}&hitsPerPage=100&page=${page}`
      );
      if (!data?.hits?.length) break;

      for (const hit of data.hits) {
        const rawText = hit.comment_text || "";
        if (!rawText) continue;
        totalChecked++;

        const text = rawText
          .replace(/&#x27;/g, "'").replace(/&amp;/g, "&")
          .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
          .replace(/&quot;/g, '"').replace(/<p>/g, "\n")
          .replace(/<[^>]+>/g, " ");

        const email = bestEmail(extractEmails(text));
        if (!email) continue;

        // Extract company from text
        let company = extractCompany(text);
        if (!company) {
          // Use email domain as company name fallback
          const domain = email.split("@")[1];
          company = domain.split(".")[0].replace(/-/g, " ").replace(/_/g, " ");
          company = company.charAt(0).toUpperCase() + company.slice(1);
        }
        if (!company || company.length < 2) continue;

        let country = "US";
        const tl = text.toLowerCase();
        if (tl.includes("united kingdom") || tl.includes("london") || tl.includes(" uk ")) country = "UK";
        else if (tl.includes("australia") || tl.includes("sydney") || tl.includes("melbourne")) country = "AU";

        const ok = await dbSave(company, email, country, `https://news.ycombinator.com/item?id=${storyId}`);
        if (ok) { threadSaved++; console.log(`  ✅ ${company}: ${email}`); }
      }

      const totalPages = Math.ceil((data.nbHits || 0) / 100);
      if (page >= totalPages - 1) break;
      await new Promise(r => setTimeout(r, 150));
    }

    if (threadSaved) {
      totalSaved += threadSaved;
      console.log(`  Thread ${storyId}: ${threadSaved} saved`);
    } else {
      process.stdout.write(`  Thread ${storyId}: 0\r`);
    }
    await new Promise(r => setTimeout(r, 300));
  }

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n\n✅ Done! Checked ${totalChecked} HN comments. Saved ${totalSaved} new companies.`);
  console.log(`Total in DB with email: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
