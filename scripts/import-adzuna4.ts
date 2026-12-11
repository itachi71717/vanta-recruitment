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
  "mortgage broker",
  "insurance broker",
  "financial advisor",
  "wealth manager",
  "investment advisor",
  "fund manager",
  "hedge fund",
  "private equity",
  "venture capital",
  "angel investor",
  "real estate agent",
  "property manager",
  "leasing agent",
  "letting agent",
  "estate agent",
  "recruitment consultant",
  "talent acquisition",
  "headhunter",
  "executive search",
  "staffing agency",
  "marketing manager",
  "digital marketing",
  "growth hacker",
  "performance marketing",
  "paid media",
  "media buyer",
  "brand manager",
  "product manager",
  "operations manager",
  "supply chain manager",
  "logistics manager",
  "procurement manager",
  "purchasing manager",
  "category manager",
  "buyer",
  "merchandiser",
  "franchise",
  "dealership",
  "distributor",
  "reseller",
  "affiliate manager",
];

const COUNTRIES = ["us", "gb", "au"];

async function fetchAdzuna(keyword: string, country: string, page: number) {
  const url = `https://api.adzuna.com/v1/api/jobs/${country}/search/${page}?app_id=${APP_ID}&app_key=${API_KEY}&results_per_page=50&what=${encodeURIComponent(keyword)}&content-type=application/json`;
  const res = await fetch(url);
  if (!res.ok) return [];
  const data = (await res.json()) as { results?: any[] };
  return data.results || [];
}

async function main() {
  await waitForDB();
  console.log("============================================================");
  console.log("  Adzuna Round 4 — 41 Keywords → More Companies");
  console.log("============================================================");

  const existing = await prisma.company.count();
  console.log(`\nExisting companies: ${existing}\n`);

  let totalNew = 0;

  for (const keyword of KEYWORDS) {
    for (const country of COUNTRIES) {
      for (let page = 1; page <= 5; page++) {
        try {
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

          if (companies.length === 0) continue;

          const result = await prisma.company.createMany({
            data: companies,
            skipDuplicates: true,
          });
          totalNew += result.count;
        } catch (e) {
          // skip errors
        }
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    console.log(`  "${keyword}": ${totalNew} new so far`);
  }

  const final = await prisma.company.count();
  console.log(`\n✅ Done! Total companies: ${final} (+${totalNew} new)`);
  await prisma.$disconnect();
}

main().catch(console.error);
