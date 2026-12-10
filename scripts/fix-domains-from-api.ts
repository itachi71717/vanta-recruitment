// Re-fetches job data from APIs and extracts company domains with strict filtering
import { prisma } from "../lib/prisma";
import axios from "axios";
import { JOB_BOARD_DOMAINS } from "../lib/jobBoards";

const SALES_KEYWORDS = [
  "sales","appointment setter","cold calling","outbound","business development",
  "account executive","SDR","BDR","sales development","cold caller",
  "inside sales","sales representative","sales manager","account manager",
  "revenue","customer success","business development representative",
];

const JUNK_DOMAINS = new Set([
  ...JOB_BOARD_DOMAINS,
  "drive.google.com","docs.google.com","support.google.com","maps.google.com",
  "accounts.google.com","calendar.google.com","play.google.com","apps.apple.com",
  "chromewebstore.google.com","web.archive.org","archive.org",
  "businesswire.com","prnewswire.com","globenewswire.com","accesswire.com",
  "sec.gov","uscis.gov","dol.gov","ftc.gov","irs.gov",
  "outlook.com","office.com","microsoft.com","microsoftonline.com",
  "safelinks.protection.outlook.com","protection.outlook.com",
  "zoom.us","meet.google.com","teams.microsoft.com",
  "paypal.com","paypal.me","stripe.com","venmo.com",
  "instagram.com","twitter.com","x.com","facebook.com","tiktok.com",
  "pinterest.com","reddit.com","youtube.com","vimeo.com","twitch.tv",
  "wikipedia.org","wikimedia.org","medium.com","substack.com",
  "crunchbase.com","pitchbook.com","angelist.co",
  "apple.com","icloud.com","itunes.apple.com",
  "amazon.com","amazonaws.com","aws.amazon.com",
  "cloudflare.com","vercel.com","netlify.com","heroku.com",
  "github.com","gitlab.com","bitbucket.org",
  "notion.so","confluence.atlassian.com","jira.atlassian.com",
  "slack.com","discord.com","telegram.org",
  "greenhouse.io","lever.co","workable.com","myworkdayjobs.com",
  "bamboohr.com","icims.com","taleo.net","smartrecruiters.com",
]);

const BAD_SUBDOMAINS = ["blog.","learn.","about.","news.","press.","help.","support.","docs.","status.","community.","forum."];

function isBadDomain(domain: string): boolean {
  if (!domain || !domain.includes(".")) return true;
  if (JUNK_DOMAINS.has(domain)) return true;
  if (BAD_SUBDOMAINS.some(s => domain.startsWith(s))) return true;
  if (domain.endsWith(".gov") || domain.endsWith(".edu")) return true;
  return false;
}

function getRootDomain(hostname: string): string {
  const parts = hostname.replace(/^www\./, "").toLowerCase().split(".");
  if (parts.length >= 3 && ["co","com","net","org","gov","edu"].includes(parts[parts.length - 2])) {
    return parts.slice(-3).join(".");
  }
  if (parts.length >= 2) return parts.slice(-2).join(".");
  return parts.join(".");
}

function companyNameToSlug(name: string): string {
  return name.toLowerCase()
    .replace(/\s*(inc\.?|llc\.?|ltd\.?|corp\.?|gmbh|s\.a\.s?\.?|b\.v\.?|co\.?)$/i, "")
    .replace(/[^a-z0-9]/g, "");
}

function domainMatchesCompany(domain: string, companySlug: string): boolean {
  const domainSlug = domain.split(".")[0].replace(/[^a-z0-9]/g, "");
  if (companySlug.length < 3 || domainSlug.length < 3) return false;
  const short = companySlug.slice(0, Math.min(5, companySlug.length));
  if (domainSlug.includes(short)) return true;
  if (companySlug.includes(domainSlug.slice(0, Math.min(5, domainSlug.length)))) return true;
  return false;
}

function extractBestDomain(html: string, companyName: string): string | null {
  const urlMatches = html.match(/https?:\/\/(?:www\.)?([a-zA-Z0-9\-]+(?:\.[a-zA-Z0-9\-]+)*\.[a-zA-Z]{2,})[^\s"'<>]*/g) || [];
  const companySlug = companyNameToSlug(companyName);

  for (const url of urlMatches) {
    try {
      const parsed = new URL(url);
      const hostname = parsed.hostname.replace(/^www\./, "").toLowerCase();
      const root = getRootDomain(hostname);
      if (isBadDomain(root) || isBadDomain(hostname)) continue;
      if (url.toLowerCase().includes("track") || url.toLowerCase().includes("utm_")) continue;
      // STRICT: domain must contain part of company name
      if (domainMatchesCompany(root, companySlug)) return root;
    } catch {}
  }

  // No strict match — return nothing (don't guess)
  return null;
}


async function main() {
  const companiesNoDomain = await prisma.company.findMany({
    where: { OR: [{ domain: null }, { domain: "" }] },
    select: { id: true, name: true, source: true },
  });

  console.log(`\nFetching domain data for ${companiesNoDomain.length} companies...\n`);

  const companyMap = new Map(companiesNoDomain.map(c => [c.name.toLowerCase().trim(), c]));
  let found = 0;
  const seen = new Set<string>();

  async function tryUpdate(source: string, name: string, description: string) {
    const key = name.toLowerCase().trim();
    if (!companyMap.has(key) || seen.has(key)) return;
    const domain = extractBestDomain(description, name);
    if (!domain) return;
    const r = await prisma.company.updateMany({
      where: { name: { equals: name, mode: "insensitive" }, OR: [{ domain: null }, { domain: "" }] },
      data: { domain },
    });
    if (r.count > 0) {
      found++;
      seen.add(key);
      console.log(`  ✓ ${source.padEnd(10)} ${name.slice(0, 32).padEnd(32)} → ${domain}`);
    }
  }

  // Jobicy API
  for (const keyword of SALES_KEYWORDS) {
    try {
      const { data } = await axios.get(`https://jobicy.com/api/v2/remote-jobs?count=100&tag=${encodeURIComponent(keyword)}`, { timeout: 10000 });
      for (const job of (data.jobs || [])) {
        await tryUpdate("Jobicy", String(job.companyName || "").trim(), String(job.jobDescription || ""));
      }
      await new Promise(r => setTimeout(r, 200));
    } catch {}
  }

  // Remotive API
  for (const keyword of SALES_KEYWORDS.slice(0, 8)) {
    try {
      const { data } = await axios.get(`https://remotive.com/api/remote-jobs?search=${encodeURIComponent(keyword)}&limit=100`, { timeout: 10000 });
      for (const job of (data.jobs || [])) {
        await tryUpdate("Remotive", String(job.company_name || "").trim(), String(job.description || ""));
      }
      await new Promise(r => setTimeout(r, 300));
    } catch {}
  }

  const total = await prisma.company.count({ where: { domain: { not: null, notIn: [""] } } });
  console.log(`\n${"=".repeat(60)}`);
  console.log(`Done: found ${found} domains. Total with domain: ${total}`);
  await prisma.$disconnect();
}

main().catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1); });
