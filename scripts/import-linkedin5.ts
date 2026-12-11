/**
 * LinkedIn Round 5 - Industries that heavily use phone/remote sales staff
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const KEYWORDS = [
  "solar sales remote", "solar energy sales", "home improvement sales remote",
  "roofing sales remote", "pest control sales remote",
  "security systems sales remote", "alarm sales remote",
  "digital marketing sales remote", "SEO sales remote",
  "SaaS account executive", "cloud sales remote",
  "cybersecurity sales remote", "IT sales remote",
  "managed services sales remote", "MSP sales remote",
  "payroll sales remote", "HR software sales remote",
  "CRM sales remote", "ERP sales remote",
  "fintech sales remote", "payments sales remote",
  "logistics sales remote", "freight sales remote",
  "staffing sales remote", "recruitment sales remote",
  "media sales remote", "advertising sales remote",
  "print sales remote", "signage sales remote",
  "equipment leasing sales", "vehicle fleet sales remote"
];

const LOCATIONS = [
  { name: "US", geoId: "103644278" },
  { name: "UK", geoId: "101165590" },
  { name: "AU", geoId: "101452733" },
];

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
}

async function fetchLinkedInJobs(keyword: string, locationGeoId: string, start = 0): Promise<any[]> {
  try {
    const url = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${encodeURIComponent(keyword)}&location=&geoId=${locationGeoId}&f_WT=2&start=${start}`;
    const r = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) return [];
    const html = await r.text();
    const companies: any[] = [];
    const jobPattern = /<div[^>]*class="[^"]*base-card[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>\s*<\/div>/g;
    const companyPattern = /class="[^"]*base-search-card__subtitle[^"]*"[^>]*>\s*(?:<a[^>]*>)?\s*([^<\n]+?)\s*(?:<\/a>)?\s*<\/[^>]+>/;
    const locationPattern = /class="[^"]*job-search-card__location[^"]*"[^>]*>\s*([^<]+?)\s*</;
    const urlPattern = /href="(https:\/\/www\.linkedin\.com\/jobs\/view\/[^"?]+)/;
    let m;
    while ((m = jobPattern.exec(html)) !== null) {
      const block = m[1];
      const compMatch = block.match(companyPattern);
      const locMatch = block.match(locationPattern);
      const urlMatch = block.match(urlPattern);
      if (compMatch) {
        companies.push({
          name: compMatch[1].trim(),
          location: locMatch ? locMatch[1].trim() : "",
          sourceUrl: urlMatch ? urlMatch[1] : null,
        });
      }
    }
    return companies;
  } catch { return []; }
}

async function main() {
  console.log("\n" + "=".repeat(60));
  console.log("  LinkedIn Round 5 — Industry-Specific Keywords");
  console.log("=".repeat(60) + "\n");

  const existing = await prisma.company.findMany({ select: { name: true } });
  const existingSlugs = new Set(existing.map(c => slugify(c.name)));
  console.log(`Existing companies: ${existingSlugs.size}\n`);

  const toInsert: any[] = [];
  const seen = new Set<string>();
  let totalFetched = 0;

  for (const kw of KEYWORDS) {
    for (const loc of LOCATIONS) {
      for (let page = 0; page < 8; page++) {
        const jobs = await fetchLinkedInJobs(kw, loc.geoId, page * 25);
        if (!jobs.length) break;
        totalFetched += jobs.length;
        for (const j of jobs) {
          const slug = slugify(j.name);
          if (!slug || slug.length < 2) continue;
          if (existingSlugs.has(slug) || seen.has(slug)) continue;
          seen.add(slug);
          const country = loc.name === "AU" ? "AU" : loc.name === "UK" ? "UK" : "US";
          toInsert.push({
            name: j.name,
            country,
            source: "linkedin",
            sourceUrl: j.sourceUrl,
            status: "new",
            tags: ["hiring", kw.split(" ")[0]],
          });
        }
        await new Promise(r => setTimeout(r, 600));
      }
    }
    process.stdout.write(`  Keyword "${kw}": done\n`);
  }

  console.log(`\nTotal fetched: ${totalFetched}, New unique: ${toInsert.length}`);

  if (toInsert.length > 0) {
    const result = await prisma.company.createMany({ data: toInsert, skipDuplicates: true });
    console.log(`Inserted: ${result.count}`);
  }

  const total = await prisma.company.count();
  console.log(`Total companies now: ${total}`);
  await prisma.$disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });
