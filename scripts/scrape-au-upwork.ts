/**
 * Australian job boards + Upwork (freelance platform where employers sometimes list emails).
 * AU: Jora RSS, CareerOne, Indeed AU RSS
 * Upwork RSS: clients posting sales jobs with direct contact
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const MUST_HAVE_KEYWORDS = ["recruit","talent","hiring@","hr@","people@","careers@","jobs@","talent@","join@","apply@","career@","ta@"];
const BAD_KEYWORDS = ["support@","info@","press@","legal@","admin@","privacy@","security@","help@","noreply","no-reply","accommodations@","@seek.com.au","@jora.com","@careerone.com.au","@upwork.com","@freelancer.com","@indeed.com","@jobadder.com"];
const SALES_KEYWORDS = ["account executive","account manager","business development","bdr","sdr","inside sales","telemarket","cold call","outbound","closer","sales rep","sales manager","sales development","revenue","commission","appointment setter","b2b sales","saas sales","commercial","new business"];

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

function bestEmail(emails: string[], allowPersonal = false): string | null {
  const strict = emails.filter(isHiringEmail);
  if (strict.length) return strict[0];
  const broad = emails.filter(allowPersonal ? (e: string) => !BAD_KEYWORDS.some(k => e.toLowerCase().includes(k)) : isBroadGoodEmail);
  if (broad.length) return broad[0];
  return null;
}

function stripHtml(html: string): string {
  return html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/\s+/g, " ");
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36", "Accept": "text/html,application/json,application/rss+xml,*/*" },
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch { return null; }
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

// Jora RSS - Australian job board
async function scrapeJora(): Promise<number> {
  console.log("\n── Jora.com.au RSS ──");
  let found = 0;

  const searches = [
    "account+executive",
    "sales+development+representative",
    "business+development+manager",
    "inside+sales",
    "account+manager+remote",
    "telemarketer",
    "appointment+setter",
  ];

  for (const q of searches) {
    // Try multiple country feeds
    for (const country of ["au", "gb", "us"]) {
      const xml = await fetchText(`https://www.jora.com/${country}/?q=${q}&l=remote&radius=50&age=30&rss=1`);
      if (!xml) continue;

      const items = [...(xml.match(/<item>[\s\S]*?<\/item>/g) || [])];
      if (!items.length) continue;

      for (const item of items) {
        const title = item.match(/<title><!\[CDATA\[(.*?)\]\]>/)?.[1] || item.match(/<title>(.*?)<\/title>/)?.[1] || "";
        if (!isSalesRole(title)) continue;

        const desc = stripHtml(item.match(/<description><!\[CDATA\[(.*?)\]\]>/s)?.[1] || item.match(/<description>(.*?)<\/description>/s)?.[1] || "");
        const url = item.match(/<link>(.*?)<\/link>/)?.[1] || "";

        const mailtoEmails = (item.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
          .map((m: string) => m.replace(/mailto:/i, ""));
        const email = bestEmail([...mailtoEmails, ...extractEmails(desc)]);
        if (!email) continue;

        const company = item.match(/<company>(.*?)<\/company>/)?.[1] || email.split("@")[1].split(".")[0];
        const c = country === "au" ? "AU" : country === "gb" ? "UK" : "US";
        const ok = await dbSave(company, email, c, `jora-${country}`, url);
        if (ok) { found++; console.log(`  ✅ ${company}: ${email} (${c})`); }
      }
    }
    await new Promise(r => setTimeout(r, 300));
  }

  return found;
}

// Upwork RSS for sales/business development jobs
async function scrapeUpwork(): Promise<number> {
  console.log("\n── Upwork RSS (sales/BD jobs) ──");
  let found = 0;

  const searches = [
    "account+executive+full+time",
    "sales+development+representative",
    "business+development+manager",
    "inside+sales+manager",
    "b2b+sales+specialist",
    "appointment+setter+sales",
    "cold+calling+specialist",
    "SDR+BDR+sales",
  ];

  for (const q of searches) {
    const xml = await fetchText(`https://www.upwork.com/ab/feed/jobs/rss?paging=0;50&sort=recency&q=${q}&category2_uid=531770282580668418`);
    if (!xml) continue;

    const items = [...(xml.match(/<item>[\s\S]*?<\/item>/g) || [])];
    console.log(`  Upwork "${q.replace(/\+/g, " ")}": ${items.length} items`);

    for (const item of items) {
      const title = item.match(/<title><!\[CDATA\[(.*?)\]\]>/)?.[1] || "";
      if (!isSalesRole(title)) continue;

      const desc = stripHtml(item.match(/<description><!\[CDATA\[(.*?)\]\]>/s)?.[1] || "");
      const url = item.match(/<link>(.*?)<\/link>/)?.[1] || "";

      // Upwork sometimes has mailto: links from client description
      const rawDesc = item.match(/<description><!\[CDATA\[(.*?)\]\]>/s)?.[1] || "";
      const mailtoEmails = (rawDesc.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
        .map((m: string) => m.replace(/mailto:/i, ""));
      const email = bestEmail([...mailtoEmails, ...extractEmails(desc)]);
      if (!email) continue;

      const company = email.split("@")[1].split(".")[0];
      const ok = await dbSave(company, email, "US", "upwork", url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }
    await new Promise(r => setTimeout(r, 500));
  }

  return found;
}

// CareerOne RSS (AU)
async function scrapeCareerOne(): Promise<number> {
  console.log("\n── CareerOne.com.au RSS ──");
  let found = 0;

  const searches = ["account-executive", "sales-manager", "business-development", "inside-sales", "account-manager"];

  for (const q of searches) {
    const xml = await fetchText(`https://www.careerone.com.au/jobs/${q}/australia?jobtype=fulltime&salarytype=annual&rss=true`);
    if (!xml) { await new Promise(r => setTimeout(r, 300)); continue; }

    const items = [...(xml.match(/<item>[\s\S]*?<\/item>/g) || [])];
    for (const item of items) {
      const title = item.match(/<title>(.*?)<\/title>/)?.[1] || "";
      if (!isSalesRole(title)) continue;

      const desc = stripHtml(item.match(/<description>(.*?)<\/description>/s)?.[1] || "");
      const url = item.match(/<link>(.*?)<\/link>/)?.[1] || "";

      const email = bestEmail(extractEmails(desc));
      if (!email) continue;

      const company = item.match(/<company>(.*?)<\/company>/)?.[1] || email.split("@")[1].split(".")[0];
      const ok = await dbSave(company, email, "AU", "careerone", url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email} (AU)`); }
    }
    await new Promise(r => setTimeout(r, 300));
  }

  return found;
}

// Employment.com.au
async function scrapeEmploymentAU(): Promise<number> {
  console.log("\n── Employment.com.au ──");
  let found = 0;

  const xml = await fetchText("https://www.employment.com.au/rss/jobs/Sales-Account-Executive.xml");
  if (!xml) return 0;

  const items = [...(xml.match(/<item>[\s\S]*?<\/item>/g) || [])];
  console.log(`  ${items.length} items`);

  for (const item of items) {
    const desc = stripHtml(item.match(/<description>(.*?)<\/description>/s)?.[1] || "");
    const url = item.match(/<link>(.*?)<\/link>/)?.[1] || "";

    const email = bestEmail(extractEmails(desc));
    if (!email) continue;

    const company = email.split("@")[1].split(".")[0];
    const ok = await dbSave(company, email, "AU", "employment-au", url);
    if (ok) { found++; console.log(`  ✅ ${company}: ${email} (AU)`); }
  }

  return found;
}

async function main() {
  console.log("====================================================");
  console.log("  AU Job Boards + Upwork RSS");
  console.log("====================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  let total = 0;
  total += await scrapeJora();
  total += await scrapeUpwork();
  total += await scrapeCareerOne();
  total += await scrapeEmploymentAU();

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Saved ${total} new companies.`);
  console.log(`Total in DB with email: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
