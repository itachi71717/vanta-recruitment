/**
 * Find company websites for companies without a domain
 * Uses DuckDuckGo Instant Answer API (free, no key)
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const JOB_BOARD_DOMAINS = new Set([
  "indeed.com","linkedin.com","glassdoor.com","ziprecruiter.com","reed.co.uk",
  "seek.com.au","monster.com","careerbuilder.com","simplyhired.com","jobvite.com",
  "lever.co","greenhouse.io","workable.com","ashbyhq.com","bamboohr.com",
  "smartrecruiters.com","workday.com","taleo.com","icims.com","jobicy.com",
  "remotive.com","weworkremotely.com","himalayas.app","remoteok.com","arbeitnow.com",
  "adzuna.com","jooble.org","flexjobs.com","wellfound.com","angel.co",
  "myworkdayjobs.com","facebook.com","twitter.com","instagram.com","youtube.com",
  "wikipedia.org","crunchbase.com","bloomberg.com","reuters.com","forbes.com",
  "bbc.com","bbc.co.uk","theguardian.com","ft.com","wsj.com",
  "g2.com","capterra.com","trustpilot.com","glassdoor.com","comparably.com",
]);

function getRootDomain(url: string): string | null {
  try {
    const u = new URL(url.startsWith("http") ? url : `https://${url}`);
    let host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (host.match(/\.(co\.uk|com\.au|co\.nz|co\.za|org\.uk)$/)) {
      return host.split(".").slice(-3).join(".");
    }
    return host.split(".").slice(-2).join(".");
  } catch { return null; }
}

function domainMatchesCompany(domain: string, companyName: string): boolean {
  const companySlug = companyName.toLowerCase().replace(/[^a-z0-9]/g, "");
  const domainSlug = domain.split(".")[0].replace(/[^a-z0-9]/g, "");
  if (companySlug.length < 3 || domainSlug.length < 3) return false;
  const short = companySlug.slice(0, Math.min(6, companySlug.length));
  if (domainSlug.includes(short)) return true;
  if (companySlug.includes(domainSlug.slice(0, Math.min(6, domainSlug.length)))) return true;
  return false;
}

async function findDomainDDG(companyName: string): Promise<string | null> {
  try {
    // DuckDuckGo Instant Answer API
    const query = encodeURIComponent(`${companyName} official website`);
    const r = await fetch(`https://api.duckduckgo.com/?q=${query}&format=json&no_redirect=1&no_html=1&skip_disambig=1`, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(8000),
    });
    const data = await r.json() as any;

    // Check AbstractURL (Wikipedia/official)
    if (data.AbstractURL) {
      const domain = getRootDomain(data.AbstractURL);
      if (domain && !JOB_BOARD_DOMAINS.has(domain) && domainMatchesCompany(domain, companyName)) {
        return domain;
      }
    }

    // Check official website from results
    if (data.Results) {
      for (const result of data.Results) {
        const domain = getRootDomain(result.FirstURL || "");
        if (domain && !JOB_BOARD_DOMAINS.has(domain) && domainMatchesCompany(domain, companyName)) {
          return domain;
        }
      }
    }

    // Check Related Topics
    if (data.RelatedTopics) {
      for (const topic of data.RelatedTopics.slice(0, 3)) {
        const domain = getRootDomain(topic.FirstURL || "");
        if (domain && !JOB_BOARD_DOMAINS.has(domain) && domainMatchesCompany(domain, companyName)) {
          return domain;
        }
      }
    }

    return null;
  } catch {
    return null;
  }
}

async function findDomainClearbit(companyName: string): Promise<string | null> {
  try {
    // Clearbit's free logo/domain API (no auth for basic use)
    const r = await fetch(`https://company.clearbit.com/v1/domains/find?name=${encodeURIComponent(companyName)}`, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const data = await r.json() as any;
    if (data.domain && domainMatchesCompany(data.domain, companyName)) {
      return data.domain;
    }
    return null;
  } catch { return null; }
}

async function main() {
  console.log("\n" + "=".repeat(60));
  console.log("  Domain Finder — DuckDuckGo + Clearbit");
  console.log("=".repeat(60) + "\n");

  const companies = await prisma.company.findMany({
    where: { domain: null },
    select: { id: true, name: true },
    orderBy: { createdAt: "asc" },
    take: 500, // Process 500 at a time
  });

  console.log(`Companies without domain: ${companies.length}`);
  console.log("Searching...\n");

  let found = 0;
  for (let i = 0; i < companies.length; i++) {
    const co = companies[i];

    // Try Clearbit first (more accurate)
    let domain = await findDomainClearbit(co.name);

    // Fall back to DuckDuckGo
    if (!domain) {
      domain = await findDomainDDG(co.name);
    }

    if (domain) {
      await prisma.company.update({
        where: { id: co.id },
        data: { domain },
      });
      found++;
      console.log(`  ✓ [${i+1}/${companies.length}] ${co.name.slice(0,35).padEnd(35)} → ${domain}`);
    } else if (i % 50 === 0) {
      console.log(`  · [${i+1}/${companies.length}] processed...`);
    }

    await new Promise(r => setTimeout(r, 400));
  }

  const totalWithDomain = await prisma.company.count({ where: { domain: { not: null } } });
  console.log(`\nFound ${found} new domains. Total with domain: ${totalWithDomain}`);
  await prisma.$disconnect();
}

main().catch(console.error);
