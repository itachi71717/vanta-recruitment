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
  "cold calling",
  "appointment setter",
  "lead generation specialist",
  "inside sales representative",
  "outbound sales representative",
  "remote sales",
  "virtual sales",
  "phone sales",
  "telesales representative",
  "telemarketing",
  "door to door sales",
  "field sales representative",
  "direct sales",
  "commission sales",
  "high ticket sales",
  "closer",
  "sales closer",
  "sales development",
  "business development representative",
  "SDR",
  "BDR",
  "account executive",
  "regional sales manager",
  "national sales manager",
  "global sales manager",
  "senior account manager",
  "key account manager",
  "enterprise account executive",
  "mid market account executive",
  "SMB account executive",
  "new business development",
  "new logo",
  "hunter sales",
  "net new business",
  "outbound prospecting",
  "pipeline generation",
  "revenue growth",
  "quota carrying",
  "full cycle sales",
  "inbound sales",
  "upsell",
  "cross sell",
  "renewal manager",
  "expansion revenue",
];

const COUNTRIES = ["us", "gb", "au"];

async function fetchAdzuna(keyword: string, country: string, page: number) {
  const url = `https://api.adzuna.com/v1/api/jobs/${country}/search/${page}?app_id=${APP_ID}&app_key=${API_KEY}&results_per_page=50&what=${encodeURIComponent(keyword)}&content-type=application/json`;
  try {
    const res = await fetch(url);
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: any[] };
    return data.results || [];
  } catch {
    return [];
  }
}

async function main() {
  await waitForDB();
  console.log("============================================================");
  console.log("  Adzuna Round 5 — 44 Sales/SDR Keywords");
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
          const result = await prisma.company.createMany({
            data: companies,
            skipDuplicates: true,
          });
          totalNew += result.count;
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
