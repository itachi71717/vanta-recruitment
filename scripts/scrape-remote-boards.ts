/**
 * Remote job boards with actual email contacts in descriptions.
 * Remotive, WeWorkRemotely, 4dayweek, Jobspresso, Authenticjobs, CareerVault
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const MUST_HAVE_KEYWORDS = ["recruit","talent","hiring@","hr@","people@","careers@","jobs@","talent@","join@","apply@","career@","ta@"];
const BAD_KEYWORDS = ["support@","info@","press@","legal@","admin@","privacy@","security@","help@","noreply","no-reply","marketing@","partner@","media@","example.","sentry@","@gmail.com","@yahoo.com","@hotmail.com","@outlook.com","@remotive.io","@remoteok.com","@weworkremotely.com","accommodations@"];
const SALES_KEYWORDS = ["sales","account executive","account manager","business development","bdr","sdr","inside sales","telemarket","cold call","outbound","closer","revenue","gtm","go-to-market","client success","client relations","customer success","customer acquisition"];

function isSalesRole(text: string): boolean {
  const l = text.toLowerCase();
  return SALES_KEYWORDS.some(k => l.includes(k));
}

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

function bestEmail(emails: string[]): string | null {
  const strict = emails.filter(isHiringEmail);
  if (strict.length) {
    strict.sort((a, b) => {
      const sa = MUST_HAVE_KEYWORDS.filter(k => a.toLowerCase().includes(k)).length;
      const sb = MUST_HAVE_KEYWORDS.filter(k => b.toLowerCase().includes(k)).length;
      return sb - sa;
    });
    return strict[0];
  }
  const broad = emails.filter(isBroadGoodEmail);
  if (broad.length) return broad[0];
  return null;
}

function stripHtml(html: string): string {
  return html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#\d+;/g, " ").replace(/\s+/g, " ");
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36", "Accept": "text/html,application/json,*/*" },
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch { return null; }
}

async function fetchJson(url: string): Promise<any> {
  const text = await fetchText(url);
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

// Remotive - has a good JSON API
async function scrapeRemotive(): Promise<number> {
  console.log("\n── Remotive API ──");
  let found = 0;

  const categories = ["sales", "business", "marketing"];
  for (const cat of categories) {
    const data = await fetchJson(`https://remotive.com/api/remote-jobs?category=${cat}&limit=100`);
    if (!data?.jobs?.length) continue;
    console.log(`  Category ${cat}: ${data.jobs.length} jobs`);

    for (const job of data.jobs) {
      const text = stripHtml(job.description || "");
      if (!isSalesRole(job.title + " " + text)) continue;

      // Look for emails in description
      const mailtoEmails = (job.description?.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
        .map((m: string) => m.replace(/mailto:/i, ""));
      const email = bestEmail([...mailtoEmails, ...extractEmails(text)]);
      if (!email) continue;

      const company = job.company_name || email.split("@")[1].split(".")[0];
      let country = "US";
      const cl = (job.candidate_required_location || "").toLowerCase();
      if (cl.includes("uk") || cl.includes("united kingdom")) country = "UK";
      else if (cl.includes("australia")) country = "AU";

      const ok = await dbSave(company, email, country, "remotive", job.url || null);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
    await new Promise(r => setTimeout(r, 500));
  }
  return found;
}

// WeWorkRemotely RSS
async function scrapeWeWorkRemotely(): Promise<number> {
  console.log("\n── WeWorkRemotely RSS ──");
  let found = 0;

  const feeds = [
    "https://weworkremotely.com/categories/remote-sales-and-marketing-jobs.rss",
    "https://weworkremotely.com/categories/remote-business-exec-and-management-jobs.rss",
    "https://weworkremotely.com/remote-jobs.rss",
  ];

  for (const feedUrl of feeds) {
    const xml = await fetchText(feedUrl);
    if (!xml) continue;

    // Parse job listing URLs from RSS
    const items = [...(xml.match(/<item>[\s\S]*?<\/item>/g) || [])];
    console.log(`  ${feedUrl.split("/").pop()}: ${items.length} items`);

    for (const item of items) {
      const title = item.match(/<title><!\[CDATA\[(.*?)\]\]>/)?.[1] || "";
      if (!isSalesRole(title)) continue;

      const url = item.match(/<link>(.*?)<\/link>/)?.[1] || "";
      const company = item.match(/<company><!\[CDATA\[(.*?)\]\]>/)?.[1]
        || item.match(/<author>(.*?)<\/author>/)?.[1] || "";
      const desc = stripHtml(item.match(/<description><!\[CDATA\[(.*?)\]\]>/s)?.[1] || "");

      const email = bestEmail(extractEmails(desc));
      if (!email) {
        // Try fetching the job page for email
        if (url) {
          const page = await fetchText(url);
          if (page) {
            const mailtoEmails = (page.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
              .map((m: string) => m.replace(/mailto:/i, ""));
            const pageEmail = bestEmail([...mailtoEmails, ...extractEmails(stripHtml(page))]);
            if (pageEmail) {
              const c = company || pageEmail.split("@")[1].split(".")[0];
              const ok = await dbSave(c, pageEmail, "US", "weworkremotely", url);
              if (ok) { found++; console.log(`  ✅ ${c}: ${pageEmail}`); }
              await new Promise(r => setTimeout(r, 300));
            }
          }
        }
        continue;
      }

      const c = company || email.split("@")[1].split(".")[0];
      const ok = await dbSave(c, email, "US", "weworkremotely", url);
      if (ok) { found++; console.log(`  ✅ ${c}: ${email}`); }
    }
    await new Promise(r => setTimeout(r, 500));
  }
  return found;
}

// Jobspresso RSS
async function scrapeJobspresso(): Promise<number> {
  console.log("\n── Jobspresso RSS ──");
  let found = 0;

  const feeds = [
    "https://jobspresso.co/remote-jobs/sales/feed/",
    "https://jobspresso.co/remote-jobs/business-development/feed/",
    "https://jobspresso.co/remote-jobs/account-management/feed/",
    "https://jobspresso.co/feed/",
  ];

  for (const feedUrl of feeds) {
    const xml = await fetchText(feedUrl);
    if (!xml) continue;

    const items = [...(xml.match(/<item>[\s\S]*?<\/item>/g) || [])];
    console.log(`  Jobspresso ${feedUrl.split("/")[5] || "all"}: ${items.length} items`);

    for (const item of items) {
      const title = item.match(/<title><!\[CDATA\[(.*?)\]\]>/)?.[1] || item.match(/<title>(.*?)<\/title>/)?.[1] || "";
      if (!isSalesRole(title)) continue;

      const desc = stripHtml(item.match(/<description><!\[CDATA\[(.*?)\]\]>/s)?.[1] || item.match(/<description>(.*?)<\/description>/s)?.[1] || "");
      const url = item.match(/<link>(.*?)<\/link>/)?.[1] || "";

      const mailtoEmails: string[] = [];
      const rawDesc = item.match(/<description><!\[CDATA\[(.*?)\]\]>/s)?.[1] || "";
      const mtos = rawDesc.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [];
      mailtoEmails.push(...mtos.map((m: string) => m.replace(/mailto:/i, "")));

      const email = bestEmail([...mailtoEmails, ...extractEmails(desc)]);
      if (!email) continue;

      const company = item.match(/<company>(.*?)<\/company>/)?.[1] || email.split("@")[1].split(".")[0];
      const ok = await dbSave(company, email, "US", "jobspresso", url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
    await new Promise(r => setTimeout(r, 500));
  }
  return found;
}

// 4dayweek.io
async function scrape4DayWeek(): Promise<number> {
  console.log("\n── 4dayweek.io ──");
  let found = 0;

  const html = await fetchText("https://4dayweek.io/remote-jobs/sales");
  if (!html) return 0;

  // Extract job links
  const links = [...new Set(
    (html.match(/href="(\/remote-job\/[^"]+)"/g) || [])
      .map(h => `https://4dayweek.io${h.match(/href="([^"]+)"/)?.[1] || ""}`)
      .filter(Boolean)
  )].slice(0, 30);

  for (const link of links) {
    const page = await fetchText(link);
    if (!page) continue;
    const text = stripHtml(page);

    const mailtoEmails = (page.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
      .map((m: string) => m.replace(/mailto:/i, ""));
    const email = bestEmail([...mailtoEmails, ...extractEmails(text)]);
    if (!email) { await new Promise(r => setTimeout(r, 200)); continue; }

    const companyMatch = page.match(/<h2[^>]*>([^<]{3,60})<\/h2>/) || page.match(/<title>([^|<]+)/);
    const company = companyMatch?.[1]?.trim() || email.split("@")[1].split(".")[0];
    const ok = await dbSave(company, email, "US", "4dayweek", link);
    if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    await new Promise(r => setTimeout(r, 300));
  }
  return found;
}

// Authentic Jobs RSS
async function scrapeAuthenticJobs(): Promise<number> {
  console.log("\n── AuthenticJobs ──");
  let found = 0;

  const xml = await fetchText("https://authenticjobs.com/jobs/feed/");
  if (!xml) { console.log("  Skipped (no response)"); return 0; }

  const items = [...(xml.match(/<item>[\s\S]*?<\/item>/g) || [])];
  console.log(`  ${items.length} items`);

  for (const item of items) {
    const title = item.match(/<title><!\[CDATA\[(.*?)\]\]>/)?.[1] || "";
    if (!isSalesRole(title)) continue;
    const desc = stripHtml(item.match(/<description><!\[CDATA\[(.*?)\]\]>/s)?.[1] || "");
    const url = item.match(/<link>(.*?)<\/link>/)?.[1] || "";
    const mailtoEmails: string[] = (item.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || []).map((m: string) => m.replace(/mailto:/i, ""));
    const email = bestEmail([...mailtoEmails, ...extractEmails(desc)]);
    if (!email) continue;
    const company = email.split("@")[1].split(".")[0];
    const ok = await dbSave(company, email, "US", "authenticjobs", url);
    if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
  }
  return found;
}

// Nodesk.co curated remote jobs
async function scrapeNodesk(): Promise<number> {
  console.log("\n── Nodesk.co ──");
  let found = 0;

  const pages = [
    "https://nodesk.co/remote-jobs/sales/",
    "https://nodesk.co/remote-jobs/business-development/",
    "https://nodesk.co/remote-jobs/account-management/",
  ];

  for (const pageUrl of pages) {
    const html = await fetchText(pageUrl);
    if (!html) continue;

    // Extract job links
    const links = [...new Set(
      (html.match(/href="(https?:\/\/[^"]+)"/g) || [])
        .map(h => h.match(/href="([^"]+)"/)?.[1] || "")
        .filter(l => !l.includes("nodesk.co") && l.startsWith("http"))
    )].slice(0, 15);

    for (const link of links) {
      const page = await fetchText(link);
      if (!page) continue;
      const mailtoEmails = (page.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
        .map((m: string) => m.replace(/mailto:/i, ""));
      const email = bestEmail([...mailtoEmails, ...extractEmails(stripHtml(page))]);
      if (!email) { await new Promise(r => setTimeout(r, 200)); continue; }

      const companyMatch = page.match(/<title>([^|<\-]{3,60})/);
      const company = companyMatch?.[1]?.trim() || email.split("@")[1].split(".")[0];
      const ok = await dbSave(company, email, "US", "nodesk", link);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
      await new Promise(r => setTimeout(r, 300));
    }
    await new Promise(r => setTimeout(r, 500));
  }
  return found;
}

async function main() {
  console.log("============================================================");
  console.log("  Remote Job Boards: Remotive, WWR, Jobspresso, 4dayweek");
  console.log("============================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  let total = 0;
  total += await scrapeRemotive();
  total += await scrapeWeWorkRemotely();
  total += await scrapeJobspresso();
  total += await scrape4DayWeek();
  total += await scrapeAuthenticJobs();
  total += await scrapeNodesk();

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Saved ${total} new companies.`);
  console.log(`Total in DB with email: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
