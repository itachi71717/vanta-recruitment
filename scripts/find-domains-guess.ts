/**
 * Find company domains by guessing common patterns and validating with HTTP
 * For each company: tries company.com, companyname.com, company.co.uk etc.
 * Validates by checking if the site resolves and mentions the company name
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

function slugify(name: string): string {
  return name.toLowerCase()
    .replace(/\b(inc|llc|ltd|limited|corp|corporation|group|co|company|gmbh|plc|ag|sa|bv|holding|holdings|international|intl|solutions|services|technologies|tech)\b\.?/g, "")
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

function generateDomainCandidates(name: string, country: string): string[] {
  const slug = slugify(name);
  if (slug.length < 2) return [];

  const tlds = country === "UK" ? [".co.uk", ".com", ".io", ".co"] :
               country === "AU" ? [".com.au", ".com", ".io", ".au"] :
               [".com", ".io", ".co", ".net"];

  const candidates: string[] = [];
  for (const tld of tlds) {
    candidates.push(slug + tld);
    // Try with original words preserved
    const words = name.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim().split(/\s+/);
    if (words.length > 1 && words.length <= 3) {
      candidates.push(words.join("") + tld);
      candidates.push(words.join("-") + tld);
      if (words.length === 2) candidates.push(words[0] + tld);
    }
  }

  return [...new Set(candidates)].slice(0, 8);
}

async function validateDomain(domain: string, companyName: string): Promise<boolean> {
  try {
    const r = await fetch("https://" + domain, {
      method: "HEAD",
      signal: AbortSignal.timeout(5000),
      redirect: "follow",
    });
    if (!r.ok && r.status !== 405) return false;

    // Also try GET to check page content mentions company
    const r2 = await fetch("https://" + domain, {
      signal: AbortSignal.timeout(6000),
      redirect: "follow",
    });
    const html = await r2.text();
    const slug = slugify(companyName);
    const htmlSlug = html.toLowerCase().replace(/[^a-z0-9]/g, "");

    // Company name must appear somewhere on the page
    return htmlSlug.includes(slug.slice(0, Math.min(8, slug.length)));
  } catch {
    return false;
  }
}

async function main() {
  console.log("\n" + "=".repeat(60));
  console.log("  Domain Guesser — Pattern Matching + HTTP Validation");
  console.log("=".repeat(60) + "\n");

  const companies = await prisma.company.findMany({
    where: { domain: null },
    select: { id: true, name: true, country: true },
    orderBy: { createdAt: "asc" },
    take: 1000,
  });

  console.log(`Companies without domain: ${companies.length}\n`);

  let found = 0;
  for (let i = 0; i < companies.length; i++) {
    const co = companies[i];
    const candidates = generateDomainCandidates(co.name, co.country);

    let matched = false;
    for (const candidate of candidates) {
      const valid = await validateDomain(candidate, co.name);
      if (valid) {
        await prisma.company.update({
          where: { id: co.id },
          data: { domain: candidate },
        });
        found++;
        console.log(`  ✓ [${i+1}/${companies.length}] ${co.name.slice(0,35).padEnd(35)} → ${candidate}`);
        matched = true;
        break;
      }
    }

    if (!matched && i % 100 === 0) {
      process.stdout.write(`  · [${i+1}/${companies.length}] processed, ${found} found so far\r`);
    }

    await new Promise(r => setTimeout(r, 200));
  }

  const totalWithDomain = await prisma.company.count({ where: { domain: { not: null } } });
  console.log(`\n\nFound ${found} new domains. Total with domain: ${totalWithDomain}`);
  await prisma.$disconnect();
}

main().catch(console.error);
