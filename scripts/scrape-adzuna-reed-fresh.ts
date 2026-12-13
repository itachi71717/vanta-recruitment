/**
 * Fresh Adzuna + Reed sweep with broader search terms.
 * Adzuna API: has applicationEmail field sometimes set.
 * Reed API: also has applicationEmail.
 * Focus: ANY company with a verified hiring email, all roles, broader terms.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const ADZUNA_APP_ID = "89ce6f65";
const ADZUNA_API_KEY = "d0551a579dd273e89eb29a9c5c364b56";
const REED_API_KEY = "559c831c-193f-4600-80c6-ab99c00974a7";

const MUST_HAVE_KEYWORDS = ["recruit","talent","hiring@","hr@","people@","careers@","jobs@","talent@","join@","apply@","career@","ta@"];
const BAD_KEYWORDS = ["support@","info@","press@","legal@","admin@","privacy@","security@","help@","noreply","no-reply","accommodations@","marketing@","@adzuna.com","@reed.co.uk","@example.com","unsubscribe@","bounces@"];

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
  const freeProviders = ["gmail.com","yahoo.com","hotmail.com","outlook.com","live.com","aol.com","icloud.com"];
  return !freeProviders.some(p => l.endsWith("@" + p));
}

function extractEmails(text: string): string[] {
  return [...new Set((text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || []))];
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
  return broad.length ? broad[0] : null;
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/\s+/g," ");
}

async function fetchJson(url: string, headers?: Record<string,string>): Promise<any> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0", "Accept": "application/json", ...headers },
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) return null;
    return await res.json();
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

// Get already-known companies to skip
async function getKnownEmails(): Promise<Set<string>> {
  const companies = await prisma.company.findMany({ where: { email: { not: null } }, select: { email: true } });
  return new Set(companies.map(c => c.email!.toLowerCase()));
}

async function scrapeAdzuna(): Promise<number> {
  console.log("\n── Adzuna API (fresh sweep) ──");
  let found = 0;

  const searches = [
    // US
    { country: "us", terms: ["sales", "account executive", "business development", "inside sales", "SDR", "BDR", "account manager", "telemarketer", "cold calling", "closer", "outbound sales", "revenue", "new business", "commercial", "enterprise sales", "regional sales", "field sales"] },
    // UK
    { country: "gb", terms: ["sales", "account executive", "business development", "inside sales", "telemarketer", "account manager", "outbound", "new business"] },
    // AU
    { country: "au", terms: ["sales", "account executive", "business development", "inside sales", "account manager", "outbound sales", "new business"] },
  ];

  const knownEmails = await getKnownEmails();

  for (const { country, terms } of searches) {
    for (const term of terms) {
      // Paginate through results - 50 per page, up to 10 pages
      for (let page = 1; page <= 10; page++) {
        const url = `https://api.adzuna.com/v1/api/jobs/${country}/search/${page}?app_id=${ADZUNA_APP_ID}&app_key=${ADZUNA_API_KEY}&what=${encodeURIComponent(term)}&results_per_page=50&content-type=application/json`;
        const data = await fetchJson(url);
        if (!data?.results?.length) break;

        let newThisPage = 0;
        for (const job of data.results) {
          // Check applicationEmail first
          let email = job.applicationEmail;
          if (!email || !bestEmail([email])) {
            // Check description
            const desc = stripHtml(job.description || "");
            const mailtoEmails = ((job.description || "").match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
              .map((m: string) => m.replace(/mailto:/i, ""));
            email = bestEmail([...mailtoEmails, ...extractEmails(desc)]) || "";
          }
          if (!email) continue;
          if (knownEmails.has(email.toLowerCase())) continue;

          const company = job.company?.display_name || email.split("@")[1].split(".")[0];
          const c = country === "us" ? "US" : country === "gb" ? "UK" : "AU";
          const ok = await dbSave(company, email, c, `adzuna-${country}`, job.redirect_url);
          if (ok) {
            found++;
            newThisPage++;
            knownEmails.add(email.toLowerCase());
            console.log(`  ✅ ${company}: ${email} (${c} - ${term})`);
          }
        }

        // If nothing new on this page, skip to next term
        if (newThisPage === 0 && page > 2) break;
        await new Promise(r => setTimeout(r, 300));
      }
      await new Promise(r => setTimeout(r, 200));
    }
  }

  return found;
}

async function scrapeReed(): Promise<number> {
  console.log("\n── Reed.co.uk API (fresh sweep) ──");
  let found = 0;

  const terms = [
    "sales", "account executive", "business development", "inside sales",
    "SDR", "BDR", "account manager", "telemarketer", "cold calling",
    "outbound sales", "new business", "commercial", "enterprise sales",
    "regional sales", "field sales", "telesales", "telephone sales",
    "b2b sales", "saas sales", "software sales", "tech sales",
  ];

  const knownEmails = await getKnownEmails();
  const authHeader = "Basic " + Buffer.from(`${REED_API_KEY}:`).toString("base64");

  for (const term of terms) {
    for (let skip = 0; skip <= 500; skip += 100) {
      const url = `https://www.reed.co.uk/api/1.0/search?keywords=${encodeURIComponent(term)}&locationName=Remote&resultsToTake=100&resultsToSkip=${skip}`;
      const data = await fetchJson(url, { "Authorization": authHeader });
      if (!data?.results?.length) break;

      let newThisPage = 0;
      for (const job of data.results) {
        // Fetch full job details to get applicationEmail
        const detail = await fetchJson(`https://www.reed.co.uk/api/1.0/jobs/${job.jobId}`, { "Authorization": authHeader });
        if (!detail) { await new Promise(r => setTimeout(r, 200)); continue; }

        let email = detail.applicationEmail;
        if (!email || !bestEmail([email])) {
          const desc = stripHtml(detail.jobDescription || "");
          const mailtoEmails = ((detail.jobDescription || "").match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
            .map((m: string) => m.replace(/mailto:/i, ""));
          email = bestEmail([...mailtoEmails, ...extractEmails(desc)]) || "";
        }
        if (!email) { await new Promise(r => setTimeout(r, 100)); continue; }
        if (knownEmails.has(email.toLowerCase())) continue;

        const company = detail.employerName || job.employerName || email.split("@")[1].split(".")[0];
        const ok = await dbSave(company, email, "UK", "reed-fresh", detail.jobUrl || null);
        if (ok) {
          found++;
          newThisPage++;
          knownEmails.add(email.toLowerCase());
          console.log(`  ✅ ${company}: ${email} (UK - ${term})`);
        }
        await new Promise(r => setTimeout(r, 150));
      }

      if (newThisPage === 0 && skip > 0) break;
      await new Promise(r => setTimeout(r, 300));
    }
    await new Promise(r => setTimeout(r, 200));
  }

  return found;
}

async function main() {
  console.log("====================================================");
  console.log("  Adzuna + Reed fresh sweep (broader terms)");
  console.log("====================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  const before = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`  Starting DB count: ${before}\n`);

  let total = 0;
  total += await scrapeAdzuna();
  total += await scrapeReed();

  const after = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Saved ${total} new companies.`);
  console.log(`Total in DB with email: ${after} (was ${before})`);
  await prisma.$disconnect();
}

main().catch(console.error);
