/**
 * Last resort: scrape company profiles from Wellfound, Crunchbase free,
 * and GitHub org pages for verified hiring emails.
 * Also tries to fetch the ATS confirmation emails that sometimes appear
 * in job application flow pages.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const MUST_HAVE_KEYWORDS = ["recruit","talent","hiring@","hr@","people@","careers@","jobs@","talent@","join@","apply@","career@","ta@"];
const BAD_KEYWORDS = ["support@","info@","press@","legal@","admin@","privacy@","security@","help@","noreply","no-reply","marketing@","partner@","media@","example.","sentry.","wixpress","amazonaws","@gmail.com","@yahoo.com","@hotmail.com","@outlook.com","@crunchbase.com","@wellfound.com","@github.com"];

function isHiringEmail(e: string): boolean {
  const l = e.toLowerCase();
  if (BAD_KEYWORDS.some(k => l.includes(k))) return false;
  if (l.length > 80 || !l.includes("@") || !l.includes(".")) return false;
  return MUST_HAVE_KEYWORDS.some(k => l.includes(k));
}

function isBroadGoodEmail(e: string): boolean {
  const l = e.toLowerCase();
  if (BAD_KEYWORDS.some(k => l.includes(k))) return false;
  if (l.length > 80 || !l.includes("@") || !l.includes(".")) return false;
  const freeProviders = ["gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "live.com", "aol.com", "icloud.com"];
  return !freeProviders.some(p => l.endsWith("@" + p));
}

function extractEmails(text: string): string[] {
  return [...new Set(text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || [])];
}

function bestEmail(emails: string[], strict = true): string | null {
  const good = emails.filter(strict ? isHiringEmail : isBroadGoodEmail);
  if (!good.length) return null;
  good.sort((a, b) => {
    const sa = MUST_HAVE_KEYWORDS.filter(k => a.toLowerCase().includes(k)).length;
    const sb = MUST_HAVE_KEYWORDS.filter(k => b.toLowerCase().includes(k)).length;
    return sb - sa;
  });
  return good[0];
}

function stripHtml(html: string): string {
  return html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

async function fetchText(url: string, headers?: Record<string, string>): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36", "Accept": "text/html,*/*", ...headers },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch { return null; }
}

async function fetchJson(url: string, headers?: Record<string, string>): Promise<any> {
  const text = await fetchText(url, headers);
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

async function wakeDB() {
  for (let i = 0; i < 10; i++) {
    try { await prisma.$queryRaw`SELECT 1`; return; } catch {
      console.log(`  Waiting for DB (${i + 1}/10)...`);
      await new Promise(r => setTimeout(r, 15000));
      try { await prisma.$connect(); } catch {}
    }
  }
}

async function dbSave(company: string, email: string, country: string, source: string, url: string | null) {
  for (let i = 0; i < 4; i++) {
    try {
      await prisma.company.upsert({
        where: { name: company },
        update: { email, source },
        create: { name: company, email, country, source, sourceUrl: url, status: "new" },
      });
      return true;
    } catch {
      if (i === 3) return false;
      await new Promise(r => setTimeout(r, 10000 * (i + 1)));
      try { await prisma.$connect(); } catch {}
    }
  }
  return false;
}

// GitHub org profiles - check for contact emails
async function scrapeGitHubOrgs(): Promise<number> {
  console.log("\n── GitHub org profiles with emails ──");
  let found = 0;

  // Well-known SaaS companies with GitHub orgs that might have HR emails
  // These are companies known to hire sales people
  const orgs = [
    "hubspot", "salesforce", "zendesk", "intercom", "drift", "gong-io",
    "salesloft", "outreach-io", "apollo-io", "clearbit", "pipedrive",
    "freshworks", "monday", "notion-so", "clickup", "asana", "basecamp",
    "zapier", "airtable", "mixpanel", "amplitude", "segment-io", "stripe",
    "brex", "rippling", "gusto", "bamboohr", "lattice-co", "culture-amp",
    "15five", "leapsome", "personio", "hibob-inc", "workday", "greenhouse-io",
    "lever-co", "ashby", "gem-team", "checkr", "workable", "breezy-hr",
    "jazzhr", "recruitee", "pinpoint", "pinpointhq", "dover-talent",
    "team-monad", "jobvite", "icims-talent", "taleo",
  ];

  for (const org of orgs) {
    // GitHub org API
    const data = await fetchJson(`https://api.github.com/orgs/${org}`, { "Accept": "application/vnd.github.v3+json" });
    if (!data) continue;

    // Check if org has email
    const email = data.email;
    if (!email) continue;

    if (!isBroadGoodEmail(email)) continue;

    const company = data.name || org.replace(/-/g, " ").replace(/\s+([a-z])/g, (_, c: string) => " " + c.toUpperCase()).trim();
    const ok = await dbSave(company, email, "US", "github-org", data.html_url || `https://github.com/${org}`);
    if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }

    await new Promise(r => setTimeout(r, 500)); // GitHub rate limit
  }
  return found;
}

// Wellfound company profiles - some list direct contact emails
async function scrapeWellfoundProfiles(): Promise<number> {
  console.log("\n── Wellfound company profiles ──");
  let found = 0;

  // Try to get company slugs from Wellfound search
  const searches = [
    "https://wellfound.com/jobs?role=account-executive&remote=true",
    "https://wellfound.com/jobs?role=sdr&remote=true",
    "https://wellfound.com/jobs?role=account-manager&remote=true",
    "https://wellfound.com/jobs?role=business-development&remote=true",
  ];

  for (const url of searches) {
    const html = await fetchText(url);
    if (!html) continue;
    const text = stripHtml(html);

    // Extract company slugs from job listing URLs
    const slugs = [...new Set(
      (html.match(/\/company\/([a-z0-9\-]+)\/jobs/g) || [])
        .map(m => m.match(/\/company\/([^\/]+)\//)?.[1] || "")
        .filter(Boolean)
    )].slice(0, 20);

    for (const slug of slugs) {
      const profileUrl = `https://wellfound.com/company/${slug}`;
      const profileHtml = await fetchText(profileUrl);
      if (!profileHtml) continue;

      const profileText = stripHtml(profileHtml);
      let email = bestEmail(extractEmails(profileText), true);
      if (!email) email = bestEmail(extractEmails(profileText), false);
      if (!email) { await new Promise(r => setTimeout(r, 200)); continue; }

      // Extract company name
      const nameMatch = profileHtml.match(/<title>([^|<]+)/)
        || profileHtml.match(/"name":"([^"]{3,60})"/);
      const company = nameMatch?.[1]?.trim() || slug.replace(/-/g, " ");

      const ok = await dbSave(company, email, "US", "wellfound-profile", profileUrl);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
      await new Promise(r => setTimeout(r, 300));
    }
    await new Promise(r => setTimeout(r, 500));
  }

  return found;
}

// Check emails from existing DB companies by scanning ATS pages more thoroughly
async function scrapeATSDeep(): Promise<number> {
  console.log("\n── Deep ATS scan for companies with known sourceUrls ──");
  let found = 0;

  // Get companies without email that have source URLs
  const companies = await prisma.company.findMany({
    where: { email: null, sourceUrl: { not: null } },
    select: { id: true, name: true, sourceUrl: true, source: true },
    take: 100,
  });

  console.log(`  ${companies.length} companies with URLs to scan`);

  for (const c of companies) {
    if (!c.sourceUrl) continue;

    // Try fetching the source URL and looking for emails more aggressively
    const html = await fetchText(c.sourceUrl);
    if (!html) continue;

    const text = stripHtml(html);
    // Look for mailto links specifically
    const mailtoEmails = (html.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
      .map(m => m.replace(/mailto:/i, "").toLowerCase());

    let email = bestEmail([...mailtoEmails, ...extractEmails(text)], true);
    if (!email) email = bestEmail([...mailtoEmails, ...extractEmails(text)], false);
    if (!email) { await new Promise(r => setTimeout(r, 100)); continue; }

    try {
      await prisma.company.update({ where: { id: c.id }, data: { email } });
      found++;
      console.log(`  ✅ ${c.name}: ${email} (from ATS deep scan)`);
    } catch {}

    await new Promise(r => setTimeout(r, 200));
  }

  return found;
}

// Also try fetching /apply pages for existing ATS companies
async function scrapeATSApplyPages(): Promise<number> {
  console.log("\n── ATS /apply pages (sometimes show contact email) ──");
  let found = 0;

  const companies = await prisma.company.findMany({
    where: { email: null, sourceUrl: { not: null, contains: "greenhouse" } },
    select: { id: true, name: true, sourceUrl: true },
    take: 50,
  });

  for (const c of companies) {
    if (!c.sourceUrl) continue;
    // Try to fetch the actual apply page
    const applyUrl = c.sourceUrl.replace("/jobs/", "/applications/") + "/apply";
    const html = await fetchText(applyUrl);
    if (!html) continue;

    const mailtoEmails = (html.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
      .map(m => m.replace(/mailto:/i, ""));

    const email = bestEmail([...mailtoEmails, ...extractEmails(stripHtml(html))], false);
    if (!email) continue;

    try {
      await prisma.company.update({ where: { id: c.id }, data: { email } });
      found++;
      console.log(`  ✅ ${c.name}: ${email}`);
    } catch {}
    await new Promise(r => setTimeout(r, 200));
  }

  return found;
}

async function main() {
  console.log("============================================================");
  console.log("  Company Profiles + GitHub Orgs + Deep ATS Scan");
  console.log("============================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  let total = 0;
  total += await scrapeGitHubOrgs();
  total += await scrapeWellfoundProfiles();
  total += await scrapeATSDeep();
  total += await scrapeATSApplyPages();

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Saved ${total} new companies.`);
  console.log(`Total in DB with email: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
