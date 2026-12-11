/**
 * LinkedIn Jobs Guest API scraper — no auth required
 * Scrapes public job listings by keyword for US, UK, Australia
 * Returns company names with job titles
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml",
  "Accept-Language": "en-US,en;q=0.9",
};

const KEYWORDS = [
  "appointment setter remote",
  "cold caller remote",
  "SDR remote",
  "BDR remote",
  "inside sales remote",
  "outbound sales remote",
  "telemarketer remote",
  "remote closer",
  "phone sales remote",
  "outbound caller remote",
  "lead generation remote",
  "sales development representative remote",
  "business development representative remote",
  "outreach specialist remote",
  "account executive remote outbound",
  "telesales remote",
  "sales rep remote work",
  "virtual appointment setter",
  "commission sales remote",
  "high ticket sales remote",
  "call center representative remote",
  "inside sales associate remote",
  "outbound sales agent",
  "sales caller",
  "solar appointment setter",
  "insurance sales remote",
  "real estate cold caller",
  "mortgage appointment setter",
  "solar SDR",
  "roofing appointment setter",
];

const LOCATIONS = [
  { name: "United States", code: "103644278" },
  { name: "United Kingdom", code: "101165590" },
  { name: "Australia", code: "101452733" },
];

interface Company {
  name: string;
  jobTitle: string;
  country: string;
  applyUrl: string | null;
}

function parseLinkedInHtml(html: string, country: string): Company[] {
  const results: Company[] = [];

  // Extract company + job pairs
  const cards = html.split('class="base-card');
  for (const card of cards.slice(1)) {
    // Company name
    const companyMatch = card.match(/class="base-search-card__subtitle"[^>]*>\s*<a[^>]*>([^<]+)<\/a>/) ||
                         card.match(/class="[^"]*company[^"]*"[^>]*>([^<]{2,60})<\//) ;
    // Job title
    const titleMatch = card.match(/class="base-search-card__title"[^>]*>\s*([^<]{3,80})<\//) ||
                       card.match(/<h3[^>]*>\s*([^<]{3,80})<\/h3>/);
    // Job URL
    const urlMatch = card.match(/href="(https:\/\/www\.linkedin\.com\/jobs\/view\/[^"]+)"/);

    const company = companyMatch?.[1]?.trim();
    const title = titleMatch?.[1]?.trim();
    const url = urlMatch?.[1] || null;

    if (!company || company.length < 2 || company.length > 100) continue;
    if (!title) continue;

    results.push({ name: company, jobTitle: title, country, applyUrl: url });
  }

  return results;
}

async function fetchLinkedInPage(keyword: string, location: { name: string; code: string }, start: number): Promise<Company[]> {
  try {
    const url = "https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search" +
      "?keywords=" + encodeURIComponent(keyword) +
      "&geoId=" + location.code +
      "&f_WT=2" + // remote filter
      "&sortBy=DD" + // date descending (most recent)
      "&start=" + start;

    const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return [];
    const html = await r.text();
    if (html.includes("authwall") || html.includes("sign-in")) return [];
    return parseLinkedInHtml(html, location.name);
  } catch {
    return [];
  }
}

async function main() {
  console.log("\n" + "=".repeat(60));
  console.log("  LinkedIn Jobs Scraper");
  console.log("=".repeat(60) + "\n");

  const allCompanies: Map<string, Company> = new Map();
  let totalFetched = 0;

  for (const keyword of KEYWORDS) {
    for (const location of LOCATIONS) {
      // LinkedIn returns max 1000 results (40 pages of 25)
      // We'll do 10 pages (250 results) per keyword/location = 37,500 total
      for (let start = 0; start < 250; start += 25) {
        const companies = await fetchLinkedInPage(keyword, location, start);
        if (!companies.length) break; // No more results

        for (const co of companies) {
          const key = co.name.toLowerCase().replace(/[^a-z0-9]/g, "");
          if (!allCompanies.has(key)) {
            allCompanies.set(key, co);
          }
        }
        totalFetched += companies.length;

        if (start % 100 === 0) {
          process.stdout.write(`  [${keyword.slice(0,20).padEnd(20)}] ${location.name.slice(0,2)} page ${start/25+1} → ${allCompanies.size} unique\r`);
        }

        await new Promise(r => setTimeout(r, 600 + Math.random() * 400));
      }
    }
    console.log(`\n  Done: "${keyword}" — ${allCompanies.size} unique companies so far`);
  }

  console.log(`\nTotal unique companies found: ${allCompanies.size}`);
  console.log(`Total listings fetched: ${totalFetched}`);

  // Get existing names from DB
  const existing = new Set(
    (await prisma.company.findMany({ select: { name: true } })).map(c =>
      c.name.toLowerCase().replace(/[^a-z0-9]/g, "")
    )
  );

  const toInsert = Array.from(allCompanies.values()).filter(co => {
    const key = co.name.toLowerCase().replace(/[^a-z0-9]/g, "");
    return !existing.has(key);
  });

  console.log(`New companies to insert: ${toInsert.length}`);

  // Batch insert
  const BATCH = 200;
  for (let i = 0; i < toInsert.length; i += BATCH) {
    const batch = toInsert.slice(i, i + BATCH);
    await prisma.company.createMany({
      data: batch.map(co => ({
        name: co.name,
        country: co.country === "United States" ? "US" : co.country === "United Kingdom" ? "UK" : "AU",
        source: "LinkedIn",
        sourceUrl: co.applyUrl,
        status: "new",
      })),
      skipDuplicates: true,
    });

    // Insert jobs
    for (const co of batch) {
      try {
        const company = await prisma.company.findFirst({
          where: { name: co.name },
          select: { id: true },
        });
        if (!company) continue;
        await prisma.job.create({
          data: {
            title: co.jobTitle,
            source: "LinkedIn",
            sourceUrl: co.applyUrl,
            companyId: company.id,
            country: co.country === "United States" ? "US" : co.country === "United Kingdom" ? "UK" : "AU",
          },
        });
      } catch {}
    }

    console.log(`  Inserted batch ${Math.floor(i/BATCH)+1}/${Math.ceil(toInsert.length/BATCH)}`);
  }

  const totalCompanies = await prisma.company.count();
  const totalJobs = await prisma.job.count();

  console.log("\n" + "=".repeat(60));
  console.log("  COMPLETE");
  console.log("=".repeat(60));
  console.log(`  Total companies in DB: ${totalCompanies}`);
  console.log(`  Total job listings:    ${totalJobs}`);
  console.log("=".repeat(60) + "\n");

  await prisma.$disconnect();
}

main().catch(console.error);
