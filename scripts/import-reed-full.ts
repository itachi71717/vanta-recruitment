/**
 * Reed UK full import — extracts hiring emails directly from job descriptions
 * Reed API returns full job descriptions which sometimes contain recruiter emails
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const REED_KEY = "559c831c-193f-4600-80c6-ab99c00974a7";

const KEYWORDS = [
  "cold calling", "appointment setter", "telemarketer", "SDR", "BDR",
  "inside sales", "outbound sales", "phone sales", "lead generation",
  "sales development", "business development remote", "account executive remote",
  "recruitment consultant", "talent acquisition", "headhunter", "recruiter remote",
  "technical recruiter", "solar sales", "insurance sales", "mortgage broker",
  "financial advisor", "tech sales", "SaaS sales", "software sales",
  "field sales", "territory sales", "enterprise sales", "SMB sales",
  "healthcare sales", "medical sales",
];

const HIRING_KEYWORDS = [
  "recruit", "talent", "hr@", "hr.", "hiring", "people@",
  "career", "job@", "jobs@", "humanresource", "staffing"
];

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
}

function extractHiringEmail(text: string): string | null {
  const emailRegex = /([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/g;
  let m;
  const found: string[] = [];
  while ((m = emailRegex.exec(text)) !== null) {
    const e = m[1].toLowerCase();
    if (e.includes("example") || e.includes("placeholder")) continue;
    if (e.endsWith(".png") || e.endsWith(".jpg") || e.endsWith(".gif")) continue;
    found.push(e);
  }
  // Prioritize hiring-specific emails
  for (const e of found) {
    if (HIRING_KEYWORDS.some(k => e.includes(k))) return e;
  }
  return null;
}

async function fetchReed(keyword: string, resultsToSkip = 0): Promise<any[]> {
  try {
    const url = `https://www.reed.co.uk/api/1.0/search?keywords=${encodeURIComponent(keyword)}&resultsToTake=100&resultsToSkip=${resultsToSkip}`;
    const r = await fetch(url, {
      headers: { "Authorization": "Basic " + Buffer.from(REED_KEY + ":").toString("base64") },
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) return [];
    const data = await r.json();
    return data.results || [];
  } catch { return []; }
}

async function main() {
  console.log("\n" + "=".repeat(60));
  console.log("  Reed UK Full Import with Email Extraction");
  console.log("=".repeat(60) + "\n");

  const existing = await prisma.company.findMany({ select: { name: true } });
  const existingSlugs = new Set(existing.map(c => slugify(c.name)));
  console.log(`Existing companies: ${existingSlugs.size}\n`);

  const toInsert: any[] = [];
  const seen = new Set<string>();
  let emailsFound = 0;

  for (const kw of KEYWORDS) {
    for (let skip = 0; skip < 500; skip += 100) {
      const results = await fetchReed(kw, skip);
      if (!results.length) break;

      for (const job of results) {
        const name = job.employerName?.trim();
        if (!name || name.length < 2) continue;

        const slug = slugify(name);
        if (existingSlugs.has(slug) || seen.has(slug)) continue;
        seen.add(slug);

        // Try to extract email from job description
        const email = job.jobDescription ? extractHiringEmail(job.jobDescription) : null;
        if (email) emailsFound++;

        toInsert.push({
          name,
          country: "UK",
          source: "reed",
          sourceUrl: job.jobUrl || null,
          status: "new",
          tags: ["hiring", kw.split(" ")[0]],
          ...(email && { email }),
        });
      }

      if (results.length < 100) break; // No more pages
      await new Promise(r => setTimeout(r, 300));
    }
    process.stdout.write(`  "${kw}": ${toInsert.length} new (${emailsFound} with email)\n`);
  }

  console.log(`\nNew unique companies: ${toInsert.length} (${emailsFound} with emails)`);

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
