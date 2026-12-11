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
  "SaaS account executive", "enterprise account executive",
  "cloud sales", "software account manager",
  "cybersecurity sales", "IT sales", "tech sales manager",
  "managed services sales", "MSP sales",
  "data sales", "AI sales", "machine learning sales",
  "startup sales", "growth sales", "product-led growth",
  "digital sales", "ecommerce sales", "marketplace sales",
  "subscription sales", "recurring revenue", "MRR growth",
  "outbound SDR", "inbound SDR", "hybrid SDR",
  "sales operations", "revenue operations", "RevOps",
  "CRM manager", "salesforce administrator", "HubSpot",
  "demand generation", "lead gen", "pipeline manager",
  "quota attainment", "sales enablement", "sales trainer",
  "sales coach", "sales consultant", "sales strategist",
  "new market development", "market expansion",
  "APAC sales", "EMEA sales", "LATAM sales",
  "remote account executive", "remote sales manager",
  "work from home sales",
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
  console.log("  Adzuna Round 7 — 42 Tech/SaaS/Remote Sales Keywords");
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
