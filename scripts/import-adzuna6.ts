import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function waitForDB(retries = 10) {
  for (let i = 0; i < retries; i++) {
    try { await prisma.$connect(); return; } catch {
      console.log(`  DB not ready, waiting 30s... (${i+1}/${retries})`);
      await new Promise(r => setTimeout(r, 30000));
    }
  }
  throw new Error("DB unavailable");
}

const APP_ID = "89ce6f65";
const API_KEY = "d0551a579dd273e89eb29a9c5c364b56";

const KEYWORDS = [
  "head of sales", "chief sales officer", "chief commercial officer",
  "chief growth officer", "chief business officer", "chief customer officer",
  "director of sales", "director of business development",
  "director of partnerships", "director of revenue",
  "head of growth", "head of business development",
  "head of partnerships", "head of revenue",
  "VP business development", "VP partnerships", "VP customer success",
  "VP marketing", "VP revenue", "VP growth",
  "general manager sales", "regional director",
  "area manager", "district manager", "zone manager",
  "franchise owner", "franchisee", "franchise manager",
  "managing director", "country manager", "market manager",
  "insurance agent", "insurance sales", "life insurance",
  "financial planner", "certified financial planner",
  "stockbroker", "securities broker", "currency trader",
  "forex trader", "commodity broker", "futures trader",
  "solar energy sales", "renewable energy sales", "energy consultant",
  "telecommunications sales", "telecom sales", "broadband sales",
];

const COUNTRIES = ["us", "gb", "au"];

async function fetchAdzuna(keyword: string, country: string, page: number) {
  const url = `https://api.adzuna.com/v1/api/jobs/${country}/search/${page}?app_id=${APP_ID}&app_key=${API_KEY}&results_per_page=50&what=${encodeURIComponent(keyword)}&content-type=application/json`;
  try {
    const res = await fetch(url);
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: any[] };
    return data.results || [];
  } catch { return []; }
}

async function main() {
  await waitForDB();
  console.log("============================================================");
  console.log("  Adzuna Round 6 — 42 Leadership/Finance/Energy Keywords");
  console.log("============================================================");

  const existing = await prisma.company.count();
  console.log(`\nExisting companies: ${existing}\n`);

  let totalNew = 0;

  for (const keyword of KEYWORDS) {
    for (const country of COUNTRIES) {
      for (let page = 1; page <= 5; page++) {
        const jobs = await fetchAdzuna(keyword, country, page);
        if (jobs.length === 0) break;
        const companies = jobs
          .filter((j: any) => j.company?.display_name)
          .map((j: any) => ({
            name: j.company.display_name.trim(),
            country: country.toUpperCase(),
            source: "adzuna",
            sourceUrl: j.redirect_url || null,
            status: "new",
          }));
        if (companies.length > 0) {
          const result = await prisma.company.createMany({ data: companies, skipDuplicates: true });
          totalNew += result.count;
        }
        await new Promise(r => setTimeout(r, 200));
      }
    }
    console.log(`  "${keyword}": ${totalNew} new so far`);
  }

  const final = await prisma.company.count();
  console.log(`\n✅ Done! Total companies: ${final} (+${totalNew} new)`);
  await prisma.$disconnect();
}

main().catch(console.error);
