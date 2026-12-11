/**
 * Import companies from Indeed job search RSS feeds (no API key needed)
 * Indeed has public RSS feeds for job searches
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const SEARCHES = [
  { q: "cold calling remote", l: "" },
  { q: "appointment setter remote", l: "" },
  { q: "SDR remote work from home", l: "" },
  { q: "inside sales remote", l: "" },
  { q: "telemarketer work from home", l: "" },
  { q: "sales development representative remote", l: "" },
  { q: "outbound sales remote", l: "" },
  { q: "phone sales work from home", l: "" },
  { q: "BDR remote", l: "" },
  { q: "remote closer sales", l: "" },
  { q: "virtual sales rep", l: "" },
  { q: "lead generation remote", l: "" },
  { q: "talent acquisition remote", l: "" },
  { q: "recruiter remote work from home", l: "" },
  { q: "HR recruiter remote", l: "" },
];

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
}

function extractCompanyFromRSS(xml: string): { name: string; url: string }[] {
  const companies: { name: string; url: string }[] = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = itemRegex.exec(xml)) !== null) {
    const item = m[1];
    // Extract company source tag
    const sourceMatch = item.match(/<source[^>]*>([^<]+)<\/source>/);
    // Extract link
    const linkMatch = item.match(/<link>([^<]+)<\/link>/);
    if (sourceMatch) {
      companies.push({
        name: sourceMatch[1].trim(),
        url: linkMatch ? linkMatch[1].trim() : "",
      });
    }
  }
  return companies;
}

async function fetchIndeedRSS(q: string, l: string, start = 0): Promise<{ name: string; url: string }[]> {
  try {
    const params = new URLSearchParams({
      q, l, sort: "date", radius: "50",
      st: "employer", emp: "fulltime",
      limit: "50", start: start.toString(),
      fromage: "30", filter: "0",
    });
    // Indeed RSS endpoint
    const url = `https://www.indeed.com/rss?${params}`;
    const r = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "Accept": "application/rss+xml, application/xml, text/xml",
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) return [];
    const xml = await r.text();
    return extractCompanyFromRSS(xml);
  } catch { return []; }
}

// Also try Adzuna which we have an API key for - more keywords
async function fetchAdzuna(q: string, country: string, page = 1): Promise<{ name: string; url: string }[]> {
  try {
    const APP_ID = "89ce6f65";
    const APP_KEY = "d0551a579dd273e89eb29a9c5c364b56";
    const countryCode = country === "AU" ? "au" : country === "UK" ? "gb" : "us";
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
  console.log("  Indeed RSS + Adzuna Extended Import");
  console.log("=".repeat(60) + "\n");

  const existing = await prisma.company.findMany({ select: { name: true } });
  const existingSlugs = new Set(existing.map(c => slugify(c.name)));
  console.log(`Existing companies: ${existingSlugs.size}\n`);

  const toInsert: any[] = [];
  const seen = new Set<string>();

  // Adzuna with more keywords - we have the API key
  const adzunaKeywords = [
    "cold caller", "appointment setter", "telemarketer", "SDR", "BDR",
    "inside sales", "outbound sales", "phone sales", "lead generation",
    "sales development", "remote sales", "virtual sales", "closer",
    "business development", "account executive", "recruitment consultant",
    "talent acquisition", "headhunter", "recruiter",
    "solar sales", "insurance sales", "real estate sales",
    "SaaS sales", "tech sales", "software sales",
    "mortgage broker", "financial sales", "investment sales",
  ];

  for (const kw of adzunaKeywords) {
    for (const country of ["US", "UK", "AU"]) {
      for (let page = 1; page <= 5; page++) {
        const jobs = await fetchAdzuna(kw, country, page);
        if (!jobs.length) break;
        for (const j of jobs) {
          const slug = slugify(j.name);
          if (!slug || slug.length < 2) continue;
          if (existingSlugs.has(slug) || seen.has(slug)) continue;
          seen.add(slug);
          toInsert.push({
            name: j.name,
            country,
            source: "adzuna",
            sourceUrl: j.url || null,
            status: "new",
            tags: ["hiring", kw.split(" ")[0]],
          });
        }
        await new Promise(r => setTimeout(r, 300));
      }
    }
    process.stdout.write(`  Adzuna "${kw}": ${seen.size} unique so far\n`);
  }

  // Indeed RSS feeds
  for (const s of SEARCHES) {
    for (let start = 0; start < 200; start += 50) {
      const jobs = await fetchIndeedRSS(s.q, s.l, start);
      if (!jobs.length) break;
      for (const j of jobs) {
        const slug = slugify(j.name);
        if (!slug || slug.length < 2) continue;
        if (existingSlugs.has(slug) || seen.has(slug)) continue;
        seen.add(slug);
        toInsert.push({
          name: j.name,
          country: "US",
          source: "indeed",
          sourceUrl: j.url || null,
          status: "new",
          tags: ["hiring"],
        });
      }
      await new Promise(r => setTimeout(r, 500));
    }
    console.log(`  Indeed "${s.q}": done`);
  }

  console.log(`\nNew unique companies to insert: ${toInsert.length}`);

  if (toInsert.length > 0) {
    // Insert in batches of 500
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
