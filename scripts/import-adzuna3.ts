/**
 * Adzuna Round 3 - Push toward 10,000 companies
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

async function waitForDB(retries = 10) {
  for (let i = 0; i < retries; i++) {
    try {
      await prisma.$connect();
      return;
    } catch {
      console.log(`  DB not ready, waiting 30s... (${i + 1}/${retries})`);
      await new Promise(r => setTimeout(r, 30000));
    }
  }
  throw new Error("DB unavailable after retries");
}

const KEYWORDS = [
  "account manager", "relationship manager", "client manager",
  "business analyst sales", "presales consultant", "solutions engineer",
  "sales engineer", "technical sales", "commercial manager",
  "commercial director", "sales director", "VP sales",
  "chief revenue officer", "revenue manager",
  "inside sales manager", "outbound manager", "SDR manager",
  "BDR manager", "telesales manager", "call center manager",
  "contact center manager", "customer success manager",
  "customer experience manager", "retention manager",
  "partnership manager", "alliance manager", "channel manager",
  "distributor sales", "wholesale sales", "trade sales",
  "fleet sales", "automotive sales", "vehicle sales",
  "property sales", "land sales", "commercial property sales",
  "luxury sales", "jewellery sales", "premium sales",
  "recruitment manager", "staffing manager", "HR manager remote",
  "people operations manager", "talent manager",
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
  await waitForDB();
  console.log("\n" + "=".repeat(60));
  console.log("  Adzuna Round 3 — 42 Keywords → 10K Companies");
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
  const withEmail = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`Total companies: ${total} | With email: ${withEmail}`);
  await prisma.$disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });
