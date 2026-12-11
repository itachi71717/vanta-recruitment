/**
 * LinkedIn Jobs Guest API scraper — Round 3
 * New keyword set targeting more industries
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml",
  "Accept-Language": "en-US,en;q=0.9",
};

const KEYWORDS = [
  "sales representative remote",
  "business development remote",
  "account manager remote",
  "sales associate remote",
  "customer acquisition remote",
  "prospect caller remote",
  "field sales remote",
  "territory sales remote",
  "regional sales remote",
  "direct sales remote",
  "subscription sales remote",
  "SaaS sales remote",
  "tech sales remote",
  "software sales remote",
  "enterprise sales remote",
  "SMB sales remote",
  "B2B sales remote",
  "outbound recruiter remote",
  "talent sourcer remote",
  "recruitment consultant remote",
  "headhunter remote",
  "staffing recruiter remote",
  "sales trainer remote",
  "sales coach remote",
  "revenue operations remote",
  "growth representative remote",
  "pipeline development remote",
  "market development representative",
  "partnership sales remote",
  "channel sales remote",
];

const LOCATIONS = [
  { name: "United States", code: "103644278" },
  { name: "United Kingdom", code: "101165590" },
  { name: "Australia", code: "101452733" },
];

interface Company {
  name: string;
  slug: string;
}

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

async function fetchLinkedInJobs(keyword: string, locationCode: string, start = 0): Promise<string[]> {
  const url = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${encodeURIComponent(keyword)}&location=${locationCode}&start=${start}&f_WT=2`;
  try {
    const res = await fetch(url, { headers: HEADERS });
    if (!res.ok) return [];
    const html = await res.text();
    const companies: string[] = [];
    const regex = /class="[^"]*base-search-card__subtitle[^"]*"[^>]*>\s*<a[^>]*>([^<]+)<\/a>/g;
    const regex2 = /class="[^"]*base-search-card__subtitle[^"]*"[^>]*>([^<]+)</g;
    let match;
    while ((match = regex.exec(html)) !== null) {
      companies.push(match[1].trim());
    }
    if (companies.length === 0) {
      while ((match = regex2.exec(html)) !== null) {
        const name = match[1].trim();
        if (name && !name.startsWith("<") && name.length > 1) {
          companies.push(name);
        }
      }
    }
    return companies;
  } catch {
    return [];
  }
}

async function main() {
  console.log("=".repeat(60));
  console.log("  LinkedIn Jobs Scraper — Round 3");
  console.log("=".repeat(60) + "\n");

  const existing = await prisma.company.findMany({ select: { name: true } });
  const existingSet = new Set(existing.map((c: { name: string }) => slugify(c.name)));

  const foundCompanies = new Map<string, Company>();

  for (const keyword of KEYWORDS) {
    for (const location of LOCATIONS) {
      const locationCode = location.code;
      const locationShort = location.name === "United States" ? "US" : location.name === "United Kingdom" ? "UK" : "AU";

      for (let page = 0; page < 10; page++) {
        const start = page * 25;
        process.stdout.write(
          `  [${keyword.substring(0, 20).padEnd(20)}] ${locationShort} page ${page + 1} → `
        );
        const names = await fetchLinkedInJobs(keyword, locationCode, start);
        if (names.length === 0) {
          process.stdout.write("0 results, stopping\n");
          break;
        }
        for (const name of names) {
          const slug = slugify(name);
          if (slug && !foundCompanies.has(slug)) {
            foundCompanies.set(slug, { name, slug });
          }
        }
        process.stdout.write(`${foundCompanies.size} unique\n`);
        await new Promise((r) => setTimeout(r, 300));
      }
    }
    console.log(`  Done: "${keyword}" — ${foundCompanies.size} unique companies so far`);
  }

  const newCompanies = [...foundCompanies.values()].filter(
    (c) => !existingSet.has(c.slug)
  );

  console.log(`\nTotal unique companies found: ${foundCompanies.size}`);
  console.log(`New companies to insert: ${newCompanies.length}`);

  const batchSize = 200;
  for (let i = 0; i < newCompanies.length; i += batchSize) {
    const batch = newCompanies.slice(i, i + batchSize);
    await prisma.company.createMany({
      data: batch.map((c) => ({
        name: c.name,
        country: "UNKNOWN",
        source: "linkedin",
      })),
      skipDuplicates: true,
    });
    console.log(`  Inserted batch ${Math.floor(i / batchSize) + 1}/${Math.ceil(newCompanies.length / batchSize)}`);
  }

  const total = await prisma.company.count();
  const totalJobs = await prisma.jobListing.count();

  console.log("\n" + "=".repeat(60));
  console.log("  COMPLETE");
  console.log("=".repeat(60));
  console.log(`  Total companies in DB: ${total}`);
  console.log(`  Total job listings:    ${totalJobs}`);
  console.log("=".repeat(60) + "\n");

  await prisma.$disconnect();
}

main().catch(console.error);
