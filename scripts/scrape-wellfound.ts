/**
 * Scrapes Wellfound (AngelList) startup jobs API and GitHub org profiles.
 * Both can have direct hiring emails.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HIRING_KEYWORDS = ["recruit","talent","hiring","hr@","people@","careers@","jobs@","hr.","talent.","join@","work@","apply@","career@"];
const BAD_KEYWORDS = ["support@","info@","hello@","hi@","contact@","press@","legal@","admin@","privacy@","security@","help@","noreply","no-reply","marketing@","partner@","media@","example.","sentry.","wixpress","amazonaws","@gmail.com","@yahoo.com","@hotmail.com","@outlook.com"];

function isGoodEmail(e: string): boolean {
  const l = e.toLowerCase();
  if (BAD_KEYWORDS.some(k => l.includes(k))) return false;
  if (l.length > 80 || !l.includes("@") || !l.includes(".")) return false;
  if (HIRING_KEYWORDS.some(k => l.includes(k))) return true;
  const local = l.split("@")[0];
  return local.includes(".") && local.length > 4 && !/\d{4,}/.test(local);
}

function extractEmails(text: string): string[] {
  return [...new Set(text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || [])];
}

function bestEmail(emails: string[]): string | null {
  const good = emails.filter(isGoodEmail);
  if (!good.length) return null;
  good.sort((a, b) => {
    const sa = HIRING_KEYWORDS.filter(k => a.toLowerCase().includes(k)).length;
    const sb = HIRING_KEYWORDS.filter(k => b.toLowerCase().includes(k)).length;
    return sb - sa;
  });
  return good[0];
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

async function fetchText(url: string, headers?: Record<string, string>): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", Accept: "text/html,application/json,*/*", ...headers },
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

// ── Wellfound (AngelList) ──────────────────────────────────────────────────
async function scrapeWellfound(): Promise<number> {
  console.log("\n── Wellfound (AngelList) startup jobs ──");
  let found = 0;

  // Wellfound has an undocumented JSON API
  const salesRoles = ["sales", "account-executive", "business-development", "sdr", "account-manager"];

  for (const role of salesRoles) {
    for (let page = 1; page <= 30; page++) {
      const data = await fetchJson(
        `https://wellfound.com/role/l/${role}?page=${page}`,
        { "Accept": "application/json", "X-Requested-With": "XMLHttpRequest" }
      );
      if (!data?.job_listings?.length) {
        // Try HTML scraping
        const html = await fetchText(`https://wellfound.com/role/l/${role}?page=${page}`);
        if (!html || html.includes("robot")) break;

        const emails = extractEmails(stripHtml(html)).filter(isGoodEmail);
        // Extract from JSON-LD schema
        const ldMatches = html.match(/"hiringOrganization":\{"@type":"Organization","name":"([^"]+)"/g) || [];
        for (let i = 0; i < Math.min(ldMatches.length, emails.length); i++) {
          const company = ldMatches[i].match(/"name":"([^"]+)"/)?.[1] || "";
          if (!company) continue;
          const ok = await dbSave(company, emails[i], "US", "wellfound", `https://wellfound.com/role/l/${role}`);
          if (ok) { found++; console.log(`  ✅ ${company}: ${emails[i]}`); }
        }
        if (page > 3) break;
        continue;
      }

      for (const listing of data.job_listings) {
        const company = listing.startup?.name || listing.company_name;
        if (!company) continue;
        const text = stripHtml(listing.description || listing.apply_instructions || "");
        const appEmail = listing.apply_email || listing.contact_email || "";
        const email = (appEmail && isGoodEmail(appEmail)) ? appEmail : bestEmail(extractEmails(text));
        if (!email) continue;
        const ok = await dbSave(company, email, listing.startup?.locations?.[0]?.country || "US", "wellfound", listing.url || `https://wellfound.com/role/l/${role}`);
        if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
      }
      await new Promise(r => setTimeout(r, 400));
    }
  }
  return found;
}

// ── GitHub org profiles ──────────────────────────────────────────────────
async function scrapeGitHubOrgs(): Promise<number> {
  console.log("\n── GitHub org profiles with hiring emails ──");
  let found = 0;

  // Search GitHub for org profiles mentioning sales hiring
  const queries = [
    "\"sales\" \"hiring\" \"talent@\" OR \"hr@\" OR \"jobs@\" in:readme",
    "\"account executive\" \"hiring\" \"@\" apply in:readme",
    "\"SDR\" OR \"BDR\" \"hiring\" email in:readme",
    "\"inside sales\" \"hiring\" email in:readme",
  ];

  for (const q of queries) {
    // GitHub code search - returns files
    const data = await fetchJson(
      `https://api.github.com/search/code?q=${encodeURIComponent(q)}&per_page=30`,
      { "Accept": "application/vnd.github.v3+json" }
    );
    if (!data?.items) {
      await new Promise(r => setTimeout(r, 10000)); // rate limit
      continue;
    }

    for (const item of data.items) {
      const rawUrl = item.download_url;
      if (!rawUrl) continue;

      const content = await fetchText(rawUrl);
      if (!content) continue;

      const email = bestEmail(extractEmails(content));
      if (!email) continue;

      // Company name from org/repo
      const owner = item.repository?.owner?.login || "";
      if (!owner || owner.length < 2) continue;
      const company = owner.replace(/-/g, " ").replace(/_/g, " ").split(" ").map((w: string) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

      const ok = await dbSave(company, email, "US", "github-readme", item.html_url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
      await new Promise(r => setTimeout(r, 1000));
    }

    await new Promise(r => setTimeout(r, 10000)); // 10 req/min for unauthenticated
  }
  return found;
}

// ── Glassdoor public job listings ──────────────────────────────────────────
async function scrapeGlassdoor(): Promise<number> {
  console.log("\n── Glassdoor job listings ──");
  let found = 0;

  const searches = [
    { q: "SDR sales development representative", l: "United States" },
    { q: "account executive remote", l: "United States" },
    { q: "inside sales remote", l: "United States" },
    { q: "account executive remote", l: "United Kingdom" },
    { q: "account executive remote", l: "Australia" },
  ];

  for (const s of searches) {
    const url = `https://www.glassdoor.com/Job/jobs.htm?sc.keyword=${encodeURIComponent(s.q)}&locT=N&locId=1&jobType=fulltime&fromAge=14`;
    const html = await fetchText(url);
    if (!html) continue;
    const text = stripHtml(html);
    const email = bestEmail(extractEmails(text));
    if (!email) continue;
    // Extract company from JSON-LD
    const ldMatch = html.match(/"hiringOrganization":\{"@type":"Organization","name":"([^"]+)"/);
    const company = ldMatch?.[1] || "Unknown";
    if (company === "Unknown") continue;
    const ok = await dbSave(company, email, "US", "glassdoor", url);
    if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    await new Promise(r => setTimeout(r, 1000));
  }
  return found;
}

// ── Remotive API (better coverage) ────────────────────────────────────────
async function scrapeRemotiveDeep(): Promise<number> {
  console.log("\n── Remotive API (deep scan) ──");
  let found = 0;

  const categories = ["sales", "business-dev", "marketing", "all"];
  for (const cat of categories) {
    const data = await fetchJson(`https://remotive.com/api/remote-jobs?category=${cat}&limit=1000`);
    if (!data?.jobs) continue;

    for (const job of data.jobs) {
      const company = job.company_name?.trim();
      if (!company) continue;
      const text = stripHtml(job.description || "");
      const appUrl = job.url || "";
      const email = appUrl.startsWith("mailto:")
        ? appUrl.replace("mailto:", "").split("?")[0].trim()
        : bestEmail(extractEmails(text));
      if (!email || !isGoodEmail(email)) continue;
      const ok = await dbSave(company, email, job.candidate_required_location || "REMOTE", "remotive", appUrl);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
    await new Promise(r => setTimeout(r, 300));
  }
  return found;
}

// ── Jobicy deep scan ──────────────────────────────────────────────────────
async function scrapeJobicyDeep(): Promise<number> {
  console.log("\n── Jobicy (deep scan of all pages) ──");
  let found = 0;

  for (let page = 1; page <= 50; page++) {
    const data = await fetchJson(`https://jobicy.com/api/v2/remote-jobs?count=50&offset=${(page - 1) * 50}&tag=sales`);
    if (!data?.jobs?.length) break;

    for (const job of data.jobs) {
      const company = job.companyName?.trim();
      if (!company) continue;
      const text = stripHtml([job.jobDescription || "", job.jobExcerpt || ""].join(" "));
      const email = bestEmail(extractEmails(text));
      if (!email) continue;
      const ok = await dbSave(company, email, job.jobGeo || "US", "jobicy", job.url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
    await new Promise(r => setTimeout(r, 300));
  }
  return found;
}

async function main() {
  console.log("============================================================");
  console.log("  Wellfound + GitHub + Glassdoor + Remotive Scraper");
  console.log("============================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  let total = 0;
  total += await scrapeRemotiveDeep();
  total += await scrapeJobicyDeep();
  total += await scrapeWellfound();
  total += await scrapeGitHubOrgs();
  total += await scrapeGlassdoor();

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Saved ${total} new companies.`);
  console.log(`Total in DB with email: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
