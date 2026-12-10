// Finds missing company domains by scraping job listing pages
import { prisma } from "../lib/prisma";
import { JOB_BOARD_DOMAINS } from "../lib/jobBoards";

async function fetchText(url: string): Promise<string> {
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
      signal: AbortSignal.timeout(10000),
      redirect: "follow",
    });
    return r.ok ? r.text() : "";
  } catch { return ""; }
}

function getRootDomain(hostname: string): string {
  // Extract root domain: handbook.tremendous.com → tremendous.com
  const parts = hostname.split(".");
  if (parts.length <= 2) return hostname;
  return parts.slice(-2).join(".");
}

function extractBestDomain(html: string, companyName: string): string | null {
  const badDomains = new Set([...JOB_BOARD_DOMAINS,
    "apps.apple.com","play.google.com","chromewebstore.google.com","paypal.me","paypal.com",
    "facebook.com","twitter.com","x.com","instagram.com","tiktok.com",
    "youtube.com","t.me","chatgpt.com","openai.com","stripe.com",
    "amazon.com","amazonaws.com","cloudfront.net","jsdelivr.net","cdnjs.cloudflare.com",
    "unpkg.com","googleapis.com","gstatic.com","gravatar.com","wp.com",
    "wordpress.com","shopify.com","squarespace.com","wix.com","webflow.io",
    "workday.com","lever.co","greenhouse.io","taleo.net","icims.com","smartrecruiters.com",
    "arbeitnow.fr","arbeitnow.nl","arbeitnow.co.uk",
    "handbook","wiki","docs","help","support","status","blog","careers","jobs",
  ]);

  // Look for structured company website patterns in the HTML
  const patterns = [
    // Explicit company website links
    /(?:company[_\s\-]?website|visit[_\s\-]?(?:our[_\s\-]?)?(?:website|site)|official[_\s\-]?site|apply[_\s\-]?(?:at|on|here))[^<]{0,100}<a[^>]+href="(https?:\/\/[^"]+)"/gi,
    /href="(https?:\/\/[^"]+)"[^>]*>[^<]*(?:website|visit|company|apply|official)[^<]*/gi,
    // JSON-LD structured data
    /"(?:url|website|sameAs)"\s*:\s*"(https?:\/\/[^"]+)"/gi,
    // Meta tags
    /(?:og:url|canonical)[^"]*"(https?:\/\/[^"]+)"/gi,
  ];

  for (const pattern of patterns) {
    let m;
    pattern.lastIndex = 0;
    while ((m = pattern.exec(html)) !== null) {
      try {
        const url = new URL(m[1]);
        const host = getRootDomain(url.hostname.replace(/^www\./, ""));
        if (!badDomains.has(host) && host.includes(".")) return host;
      } catch {}
    }
  }

  // Count external domain occurrences
  const domainCounts: Record<string, number> = {};
  const urlRe = /href="https?:\/\/(?:www\.)?([a-zA-Z0-9\-]+(?:\.[a-zA-Z0-9\-]+)*\.[a-zA-Z]{2,})[^"]*"/g;
  let m;
  while ((m = urlRe.exec(html)) !== null) {
    const host = getRootDomain(m[1].toLowerCase());
    if (!badDomains.has(host)) {
      domainCounts[host] = (domainCounts[host] || 0) + 1;
    }
  }

  // Check if company name matches any domain
  const nameParts = companyName.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).filter(p => p.length > 3);

  // Sort by count
  const sorted = Object.entries(domainCounts).sort(([,a],[,b]) => b - a);

  // Find domain that includes part of company name
  for (const [host] of sorted) {
    if (nameParts.some(p => host.includes(p))) return host;
  }

  // Return most-linked non-social domain
  const socialDomains = new Set(["twitter.com","x.com","facebook.com","instagram.com","tiktok.com","youtube.com","linkedin.com","discord.com","discord.gg","github.com","medium.com","notion.so"]);
  for (const [host, count] of sorted) {
    if (!socialDomains.has(host) && count >= 2) return host;
  }

  return null;
}

async function main() {
  const companies = await prisma.company.findMany({
    where: { OR: [{ domain: null }, { domain: "" }] },
    select: { id: true, name: true, sourceUrl: true },
    orderBy: { createdAt: "asc" },
  });

  console.log(`\nFinding domains for ${companies.length} companies...\n`);

  let found = 0;
  const BATCH = 10;

  for (let i = 0; i < companies.length; i += BATCH) {
    const batch = companies.slice(i, i + BATCH);

    const results = await Promise.allSettled(
      batch.map(async (c) => {
        if (!c.sourceUrl) return null;
        const html = await fetchText(c.sourceUrl);
        if (!html) return null;
        return extractBestDomain(html, c.name);
      })
    );

    for (let j = 0; j < batch.length; j++) {
      const c = batch[j];
      const r = results[j];
      const domain = r.status === "fulfilled" ? r.value : null;
      const idx = i + j + 1;

      if (domain) {
        await prisma.company.update({ where: { id: c.id }, data: { domain } });
        found++;
        console.log(`  ✓ [${idx}/${companies.length}] ${c.name.slice(0, 35).padEnd(35)} → ${domain}`);
      } else {
        process.stdout.write(`  · [${idx}/${companies.length}] ${c.name.slice(0, 35)}\n`);
      }
    }
    await new Promise(r => setTimeout(r, 300));
  }

  const total = await prisma.company.count({ where: { domain: { not: null, notIn: [""] } } });
  console.log(`\n${"=".repeat(60)}`);
  console.log(`  Found ${found} new domains. Total with domain: ${total}`);
  console.log(`${"=".repeat(60)}\n`);
  await prisma.$disconnect();
}

main().catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1); });
