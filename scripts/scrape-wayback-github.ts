/**
 * Two approaches for finding hiring emails:
 * 1. Wayback Machine (archive.org) - old career pages had direct emails (2018-2021)
 * 2. GitHub "hiring" topic repos - companies post jobs with email contacts
 * 3. Otta.com UK job board
 * 4. Flexa.careers UK remote jobs
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HIRING_KEYWORDS = ["recruit","talent","hiring","hr@","people@","careers@","jobs@","hr.","talent.","join@","work@","apply@","career@"];
const BAD_KEYWORDS = ["support@","info@","hello@","hi@","contact@","press@","legal@","admin@","privacy@","security@","help@","noreply","no-reply","marketing@","partner@","media@","example.","sentry.","wixpress","amazonaws","@gmail.com","@yahoo.com","@hotmail.com","@outlook.com","@web.archive.org"];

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
  return html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

async function fetchText(url: string, headers?: Record<string, string>): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36", "Accept": "text/html,*/*", ...headers },
      signal: AbortSignal.timeout(20000),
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

// ── Wayback Machine: Check archived career pages ──────────────────────────
async function scrapeWayback(): Promise<number> {
  console.log("\n── Wayback Machine (archived career pages 2019-2022) ──");
  let found = 0;

  // Get companies with domains but no email
  const companies = await prisma.company.findMany({
    where: { email: null, domain: { not: null } },
    select: { id: true, name: true, domain: true },
    take: 100,
  });

  console.log(`  ${companies.length} companies to check in Wayback Machine`);

  for (const c of companies) {
    if (!c.domain) continue;
    const domain = c.domain.replace(/^www\./, "");
    const paths = ["/careers", "/jobs", "/hiring", "/join", "/work-with-us"];

    for (const path of paths) {
      // Get snapshot URL from Wayback Machine CDX API
      const cdxUrl = `https://web.archive.org/cdx/search/cdx?url=${domain}${path}&output=json&limit=5&from=20190101&to=20221231&filter=statuscode:200&fl=timestamp,original`;
      const snapshots = await fetchJson(cdxUrl);

      if (!Array.isArray(snapshots) || snapshots.length < 2) continue;
      // Skip header row [0] and get the first snapshot
      const snap = snapshots[1];
      if (!snap) continue;
      const [timestamp, original] = snap;
      const archiveUrl = `https://web.archive.org/web/${timestamp}/${original}`;

      const html = await fetchText(archiveUrl);
      if (!html) continue;
      const text = stripHtml(html);
      const email = bestEmail(extractEmails(text));
      if (!email) { await new Promise(r => setTimeout(r, 200)); continue; }

      // Verify the email domain matches the company
      const emailDomain = email.split("@")[1];
      if (!domain.includes(emailDomain) && !emailDomain.includes(domain.split(".")[0])) {
        await new Promise(r => setTimeout(r, 200));
        continue;
      }

      try {
        await prisma.company.update({ where: { id: c.id }, data: { email } });
        found++;
        console.log(`  ✅ ${c.name}: ${email} (via archive.org)`);
      } catch {}
      break; // Found email for this company, move to next
    }
    await new Promise(r => setTimeout(r, 300));
  }

  return found;
}

// ── GitHub hiring repos ───────────────────────────────────────────────────
async function scrapeGitHubHiringRepos(): Promise<number> {
  console.log("\n── GitHub: Companies with 'we-are-hiring' repos ──");
  let found = 0;

  // Search for repos with "hiring" topic that contain email addresses
  const queries = [
    "topic:we-are-hiring+topic:sales",
    "topic:hiring+topic:remote+topic:sales",
    "topic:job-openings sales account-executive in:readme",
    "\"we are hiring\" \"account executive\" email in:readme language:markdown",
    "\"sales development\" \"hiring\" \"send\" email in:readme language:markdown",
  ];

  for (const q of queries) {
    const encoded = encodeURIComponent(q);
    const url = `https://api.github.com/search/repositories?q=${encoded}&sort=updated&order=desc&per_page=30`;
    const data = await fetchJson(url, { "Accept": "application/vnd.github.v3+json" });

    if (!data?.items) {
      await new Promise(r => setTimeout(r, 10000));
      continue;
    }

    for (const repo of data.items) {
      // Check README
      const readmeUrl = `https://raw.githubusercontent.com/${repo.full_name}/${repo.default_branch || "main"}/README.md`;
      const readme = await fetchText(readmeUrl);
      if (!readme) continue;

      const email = bestEmail(extractEmails(readme));
      if (!email) continue;

      // Company name from repo owner
      const company = repo.owner?.login?.replace(/-/g, " ").replace(/_/g, " ").split(" ").map((w: string) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") || "";
      if (!company || company.length < 2) continue;

      const ok = await dbSave(company, email, "US", "github-hiring", repo.html_url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
      await new Promise(r => setTimeout(r, 1000));
    }
    await new Promise(r => setTimeout(r, 10000)); // GitHub rate limit
  }
  return found;
}

// ── Otta.com (UK-focused tech job board) ─────────────────────────────────
async function scrapeOtta(): Promise<number> {
  console.log("\n── Otta.com (UK tech jobs) ──");
  let found = 0;

  // Otta has a public API
  const roles = ["sales", "account-executive", "business-development", "sdr"];

  for (const role of roles) {
    const data = await fetchJson(`https://otta.com/api/job_listings?limit=100&offset=0&functions=${role}&remote=true`);
    if (!data?.results) continue;

    for (const job of data.results) {
      const company = job.company?.name?.trim();
      if (!company) continue;
      const text = job.description || "";
      const email = bestEmail(extractEmails(text));
      if (!email) continue;
      const ok = await dbSave(company, email, "UK", "otta", `https://otta.com/jobs/${job.slug || ""}`);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
    await new Promise(r => setTimeout(r, 300));
  }

  // Also try Otta HTML page
  const html = await fetchText("https://otta.com/jobs/sales?remote=true");
  if (html) {
    const emails = extractEmails(stripHtml(html)).filter(isGoodEmail);
    const ldNames = html.match(/"company":\{"name":"([^"]{3,60})"/g) || [];
    for (let i = 0; i < Math.min(ldNames.length, emails.length); i++) {
      const company = ldNames[i].match(/"name":"([^"]+)"/)?.[1] || "";
      if (!company) continue;
      const ok = await dbSave(company, emails[i], "UK", "otta", "https://otta.com/jobs/sales");
      if (ok) { found++; console.log(`  ✅ ${company}: ${emails[i]}`); }
    }
  }

  return found;
}

// ── Flexa.careers (UK flexible/remote jobs) ───────────────────────────────
async function scrapeFlexa(): Promise<number> {
  console.log("\n── Flexa.careers (UK remote jobs) ──");
  let found = 0;

  for (let page = 1; page <= 20; page++) {
    const data = await fetchJson(`https://flexa.careers/api/jobs?page=${page}&limit=50&remote=true&role=sales`);
    if (!data?.jobs?.length) break;

    for (const job of data.jobs) {
      const company = job.company?.name?.trim() || job.companyName?.trim();
      if (!company) continue;
      const text = stripHtml(job.description || "");
      const email = bestEmail(extractEmails(text));
      if (!email) continue;
      const ok = await dbSave(company, email, "UK", "flexa", `https://flexa.careers/jobs/${job.id || ""}`);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
    await new Promise(r => setTimeout(r, 300));
  }
  return found;
}

// ── JobStreet.com.au (AU jobs) ────────────────────────────────────────────
async function scrapeJobStreet(): Promise<number> {
  console.log("\n── JobStreet.com.au (Australian jobs) ──");
  let found = 0;

  const queries = [
    "account+executive",
    "sales+development+representative",
    "business+development+manager",
    "inside+sales",
  ];

  for (const q of queries) {
    const html = await fetchText(`https://www.jobstreet.com.au/en/job-search/job-vacancy/${q}/?sr=1`);
    if (!html) continue;
    const text = stripHtml(html);
    const emails = extractEmails(text).filter(isGoodEmail);
    const ldNames = html.match(/"hiringOrganization":\{"@type":"Organization","name":"([^"]+)"/g) || [];
    for (let i = 0; i < Math.min(ldNames.length, emails.length); i++) {
      const company = ldNames[i].match(/"name":"([^"]+)"/)?.[1] || "";
      if (!company) continue;
      const ok = await dbSave(company, emails[i], "AU", "jobstreet", `https://www.jobstreet.com.au/`);
      if (ok) { found++; console.log(`  ✅ ${company}: ${emails[i]}`); }
    }
    await new Promise(r => setTimeout(r, 500));
  }
  return found;
}

async function main() {
  console.log("============================================================");
  console.log("  Wayback Machine + GitHub Hiring + Otta + Flexa + JobStreet");
  console.log("============================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  let total = 0;
  total += await scrapeWayback();
  total += await scrapeGitHubHiringRepos();
  total += await scrapeOtta();
  total += await scrapeFlexa();
  total += await scrapeJobStreet();

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Saved ${total} new companies.`);
  console.log(`Total in DB with email: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
