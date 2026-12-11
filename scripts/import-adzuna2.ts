/**
 * Adzuna Round 2 - 30 more keyword categories
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const KEYWORDS = [
  "field sales rep", "outside sales rep", "territory sales rep",
  "regional sales manager", "national sales manager",
  "VP of business development", "partnerships manager remote",
  "channel sales manager", "reseller sales remote",
  "affiliate marketing manager remote", "growth hacker remote",
  "demand generation manager remote", "inbound sales remote",
  "customer acquisition remote", "new business development",
  "enterprise sales remote", "mid-market sales remote",
  "SMB sales remote", "startup sales remote",
  "ecommerce sales remote", "marketplace sales remote",
  "subscription sales remote", "upsell specialist remote",
  "renewal specialist remote", "expansion sales remote",
  "healthcare sales remote", "medical device sales remote",
  "pharmaceutical sales remote", "biotech sales remote",
  "education sales remote",
];

const COUNTRIES = [
  { name: "US", code: "us" },
  { name: "UK", code: "gb" },
  { name: "AU", code: "au" },
];

const APP_ID = "89ce6f65";
const APP_KEY = "d0551a579dd273e89eb29a9c5c364b56";

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
}

async function fetchAdzuna(q: string, countryCode: string, page: number): Promise<{ name: string; url: string }[]> {
  try {
    const url = `https://api.adzuna.com/v1/api/jobs/${countryCode}/search/${page}?app_id=${APP_ID}&app_key=${APP_KEY}&results_per_page=50&what=${encodeURIComponent(q)}&content-type=application/json`;
    const r = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!r.ok) return [];
    const data = await r.json();
    if (!data.results) return [];
    return data.results
      .filter((j: any) => j.company?.display_name)
      .map((j: any) => ({
        name: j.company.display_name,
        url: j.redirect_url || "",
      }));
  } catch { return []; }
}

async function main() {
  console.log("\n" + "=".repeat(60));
  console.log("  Adzuna Round 2 — 30 More Keywords");
  console.log("=".repeat(60) + "\n");

  const existing = await prisma.company.findMany({ select: { name: true } });
  const existingSlugs = new Set(existing.map(c => slugify(c.name)));
  console.log(`Existing companies: ${existingSlugs.size}\n`);

  const toInsert: any[] = [];
  const seen = new Set<string>();

  for (const kw of KEYWORDS) {
    for (const country of COUNTRIES) {
      for (let page = 1; page <= 5; page++) {
        const jobs = await fetchAdzuna(kw, country.code, page);
        if (!jobs.length) break;
        for (const j of jobs) {
          const slug = slugify(j.name);
          if (!slug || slug.length < 2) continue;
          if (existingSlugs.has(slug) || seen.has(slug)) continue;
          seen.add(slug);
          toInsert.push({
            name: j.name,
            country: country.name,
            source: "adzuna",
            sourceUrl: j.url || null,
            status: "new",
            tags: ["hiring", kw.split(" ")[0]],
          });
        }
        await new Promise(r => setTimeout(r, 300));
      }
    }
    process.stdout.write(`  "${kw}": ${toInsert.length} new so far\n`);
  }

  console.log(`\nNew unique companies to insert: ${toInsert.length}`);

  if (toInsert.length > 0) {
    let inserted = 0;
    for (let i = 0; i < toInsert.length; i += 500) {
      const batch = toInsert.slice(i, i + 500);
      const result = await prisma.company.createMany({ data: batch, skipDuplicates: true });
      inserted += result.count;
    }
    console.log(`Inserted: ${inserted}`);
  }

  const total = await prisma.company.count();
  console.log(`Total companies now: ${total}`);
  await prisma.$disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });
