/**
 * Staffing/recruiting firms + sales-specific job boards.
 * Staffing firms hire their own BDRs/AEs with public emails.
 * Sales job boards: SalesHeads, SalesGravy, Quota Crusher, RepVue, Betts, Rainmakers.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const MUST_HAVE_KEYWORDS = ["recruit","talent","hiring@","hr@","people@","careers@","jobs@","talent@","join@","apply@","career@","ta@","bd@","sales@"];
const BAD_KEYWORDS = ["support@","info@","press@","legal@","admin@","privacy@","security@","help@","noreply","no-reply","accommodations@","marketing@","unsubscribe@","bounces@","@example.com"];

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
  return html.replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ").replace(/<[^>]+>/g," ").replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/\s+/g," ");
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36", "Accept": "text/html,*/*" },
      signal: AbortSignal.timeout(20000),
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

// Scrape staffing/recruiting firm career pages directly
// These companies ALWAYS have public hiring emails (they're in the business of recruiting)
async function scrapeStaffingFirms(): Promise<number> {
  console.log("\n── Staffing & Recruiting Firm Career Pages ──");
  let found = 0;

  const firms = [
    // Major staffing firms
    { name: "Hays", domain: "hays.com", country: "UK" },
    { name: "Michael Page", domain: "michaelpage.com", country: "UK" },
    { name: "Robert Half", domain: "roberthalf.com", country: "US" },
    { name: "Randstad", domain: "randstad.com", country: "US" },
    { name: "Adecco", domain: "adecco.com", country: "US" },
    { name: "ManpowerGroup", domain: "manpowergroup.com", country: "US" },
    { name: "Kforce", domain: "kforce.com", country: "US" },
    { name: "Kelly Services", domain: "kellyservices.com", country: "US" },
    { name: "Insight Global", domain: "insightglobal.com", country: "US" },
    { name: "Aerotek", domain: "aerotek.com", country: "US" },
    { name: "TEKsystems", domain: "teksystems.com", country: "US" },
    { name: "Volt Information Sciences", domain: "volt.com", country: "US" },
    { name: "CDW", domain: "cdw.com", country: "US" },
    { name: "Spherion", domain: "spherion.com", country: "US" },
    { name: "Staffmark", domain: "staffmark.com", country: "US" },
    { name: "Medix", domain: "medixteam.com", country: "US" },
    { name: "Beacon Hill Staffing", domain: "beaconhillstaffing.com", country: "US" },
    { name: "Creative Circle", domain: "creativecircle.com", country: "US" },
    { name: "Paladin", domain: "paladinstaff.com", country: "US" },
    { name: "BrightSpring", domain: "brightspringhealth.com", country: "US" },
    // Sales-specific recruiters
    { name: "Betts Recruiting", domain: "betts.io", country: "US" },
    { name: "Sales Talent Agency", domain: "salestalentagency.com", country: "US" },
    { name: "Treeline Inc", domain: "treelineinc.com", country: "US" },
    { name: "Sales Recruiters Inc", domain: "salesrecruiters.com", country: "US" },
    { name: "Rainmakers", domain: "rainmakers.co", country: "US" },
    { name: "RepVue", domain: "repvue.com", country: "US" },
    { name: "Sales Benchmark Index", domain: "salesbenchmarkindex.com", country: "US" },
    { name: "The Bridge Group", domain: "bridgegroupinc.com", country: "US" },
    { name: "AA-ISP", domain: "aa-isp.org", country: "US" },
    { name: "Sales Assembly", domain: "salesassembly.io", country: "US" },
    // AU staffing
    { name: "Hays Australia", domain: "hays.com.au", country: "AU" },
    { name: "Hudson", domain: "hudson.com", country: "AU" },
    { name: "PageGroup", domain: "pagegroup.com.au", country: "AU" },
    { name: "Talent", domain: "talent.com.au", country: "AU" },
    { name: "Seek", domain: "seek.com.au", country: "AU" },
    { name: "HAYS ANZ", domain: "hays.com.au", country: "AU" },
    // UK staffing
    { name: "Reed Recruitment", domain: "reed.co.uk", country: "UK" },
    { name: "Adecco UK", domain: "adecco.co.uk", country: "UK" },
    { name: "PageGroup UK", domain: "michaelpage.co.uk", country: "UK" },
    { name: "Harvey Nash", domain: "harveynash.com", country: "UK" },
    { name: "Manpower UK", domain: "manpower.co.uk", country: "UK" },
  ];

  for (const firm of firms) {
    const paths = ["/careers", "/jobs", "/about/careers", "/work-with-us", "/join-us", "/contact", "/about-us", "/team", "/contact-us"];

    for (const path of paths) {
      const html = await fetchText(`https://${firm.domain}${path}`);
      if (!html) continue;

      const mailtoEmails = (html.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
        .map((m: string) => m.replace(/mailto:/i, ""));
      const textEmails = extractEmails(stripHtml(html)).filter(e => e.includes("@" + firm.domain.split(".")[0]));

      const email = bestEmail([...mailtoEmails, ...textEmails, ...extractEmails(stripHtml(html))]);
      if (!email) { await new Promise(r => setTimeout(r, 100)); continue; }

      const ok = await dbSave(firm.name, email, firm.country, "staffing-firm", `https://${firm.domain}${path}`);
      if (ok) { found++; console.log(`  ✅ ${firm.name}: ${email} (${firm.country})`); break; }
      await new Promise(r => setTimeout(r, 200));
    }
    await new Promise(r => setTimeout(r, 300));
  }

  return found;
}

// SalesHeads.com job board RSS
async function scrapeSalesHeads(): Promise<number> {
  console.log("\n── SalesHeads.com ──");
  let found = 0;

  // SalesHeads has a job listing page
  const urls = [
    "https://www.salesheads.com/remote-sales-jobs/",
    "https://www.salesheads.com/inside-sales-jobs/",
    "https://www.salesheads.com/account-executive-jobs/",
    "https://www.salesheads.com/business-development-jobs/",
  ];

  for (const url of urls) {
    const html = await fetchText(url);
    if (!html) continue;

    const mailtoEmails = (html.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
      .map((m: string) => m.replace(/mailto:/i, ""));
    const emails = [...mailtoEmails, ...extractEmails(stripHtml(html))];

    const email = bestEmail(emails);
    if (email) {
      const company = email.split("@")[1].split(".")[0];
      const ok = await dbSave(company, email, "US", "salesheads", url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); }
    }

    // Also get individual job links
    const jobLinks = [...new Set(
      (html.match(/href="(https?:\/\/www\.salesheads\.com\/job\/[^"]+)"/g) || [])
        .map(h => h.match(/href="([^"]+)"/)?.[1] || "")
        .filter(Boolean)
    )].slice(0, 20);

    for (const link of jobLinks) {
      const jobHtml = await fetchText(link);
      if (!jobHtml) continue;
      const mailtos = (jobHtml.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
        .map((m: string) => m.replace(/mailto:/i, ""));
      const jobEmail = bestEmail([...mailtos, ...extractEmails(stripHtml(jobHtml))]);
      if (!jobEmail) { await new Promise(r => setTimeout(r, 200)); continue; }

      const companyMatch = jobHtml.match(/<h1[^>]*>([^<]{3,60})<\/h1>/) || jobHtml.match(/<title>([^|<\-]{3,60})/);
      const company = companyMatch?.[1]?.trim() || jobEmail.split("@")[1].split(".")[0];
      const ok = await dbSave(company, jobEmail, "US", "salesheads", link);
      if (ok) { found++; console.log(`  ✅ ${company}: ${jobEmail}`); }
      await new Promise(r => setTimeout(r, 300));
    }
    await new Promise(r => setTimeout(r, 500));
  }

  return found;
}

// Quota Crusher / Close.com job board
async function scrapeQuotaCrusher(): Promise<number> {
  console.log("\n── Quota Crusher / Close / Sales-specific boards ──");
  let found = 0;

  const sources = [
    { name: "Quota Crusher", url: "https://quotacrusher.com/jobs/" },
    { name: "Sales Job Sites", url: "https://www.salesjobsites.com/" },
    { name: "Sales Opportunities", url: "https://www.salesopportunities.com/remote" },
    { name: "SaaS Sales Jobs", url: "https://saassalesjobs.io/" },
    { name: "SDR Nation Jobs", url: "https://sdrnation.com/jobs/" },
    { name: "30MPC Jobs", url: "https://jobs.30minutestopresidentsclub.com/" },
    { name: "Sales Hive Jobs", url: "https://saleshive.com/jobs/" },
    { name: "Sales Talent Inc", url: "https://www.salestalent.ca/remote-sales-jobs/" },
  ];

  for (const { name, url } of sources) {
    const html = await fetchText(url);
    if (!html) { console.log(`  Skipped: ${name} (no response)`); continue; }

    const mailtoEmails = (html.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
      .map((m: string) => m.replace(/mailto:/i, ""));
    const emails = [...mailtoEmails, ...extractEmails(stripHtml(html))];
    const email = bestEmail(emails);

    if (email) {
      const company = email.split("@")[1].split(".")[0];
      const ok = await dbSave(company, email, "US", "sales-board", url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email} (${name})`); }
    }

    // Extract and check individual job links
    const jobLinks = [...new Set(
      (html.match(/href="(\/jobs?\/[^"]+|https?:\/\/[^"]+\/jobs?\/[^"]+)"/g) || [])
        .map(h => {
          const href = h.match(/href="([^"]+)"/)?.[1] || "";
          return href.startsWith("http") ? href : (new URL(href, url).href);
        })
        .filter(l => l && !l.includes("javascript:"))
    )].slice(0, 15);

    for (const link of jobLinks) {
      const jobHtml = await fetchText(link);
      if (!jobHtml) continue;
      const mailtos = (jobHtml.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
        .map((m: string) => m.replace(/mailto:/i, ""));
      const jobEmail = bestEmail([...mailtos, ...extractEmails(stripHtml(jobHtml))]);
      if (!jobEmail) { await new Promise(r => setTimeout(r, 200)); continue; }

      const companyMatch = jobHtml.match(/<h1[^>]*>([^<]{3,60})<\/h1>/) || jobHtml.match(/<title>([^|<\-]{3,60})/);
      const company = companyMatch?.[1]?.trim() || jobEmail.split("@")[1].split(".")[0];
      const ok = await dbSave(company, jobEmail, "US", "sales-board", link);
      if (ok) { found++; console.log(`  ✅ ${company}: ${jobEmail} (${name})`); }
      await new Promise(r => setTimeout(r, 300));
    }

    await new Promise(r => setTimeout(r, 500));
  }

  return found;
}

// Scrape company "Contact Recruiter" info from job pages
async function scrapeNicheBoards(): Promise<number> {
  console.log("\n── Niche boards: Pangian, Remote Rocketship, Just Remote ──");
  let found = 0;

  const feeds = [
    { name: "Pangian", url: "https://pangian.com/remote-jobs/sales/" },
    { name: "Remote Rocketship", url: "https://remoterocketship.com/jobs/sales" },
    { name: "Just Remote", url: "https://justremote.co/remote-sales-jobs" },
    { name: "Virtual Vocations", url: "https://www.virtualvocations.com/jobs/telecommuting/sales/remote" },
    { name: "Remote Work Hub", url: "https://remoteworkhub.com/remote-jobs/sales/" },
    { name: "Remote Bliss", url: "https://remote.bliss.careers/job-category/sales/" },
    { name: "Remote.io", url: "https://remote.io/jobs/sales" },
    { name: "No Desk", url: "https://nodesk.co/remote-jobs/sales/" },
    { name: "Remote Global", url: "https://remote.global/remote-sales-jobs/" },
    { name: "Remotive", url: "https://remotive.com/remote-jobs/sales" },
  ];

  for (const { name, url } of feeds) {
    const html = await fetchText(url);
    if (!html) { continue; }

    const mailtoEmails = (html.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
      .map((m: string) => m.replace(/mailto:/i, ""));
    const email = bestEmail([...mailtoEmails, ...extractEmails(stripHtml(html))]);

    if (email) {
      const company = email.split("@")[1].split(".")[0];
      const ok = await dbSave(company, email, "US", "niche-board", url);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email} (${name})`); }
    }
    await new Promise(r => setTimeout(r, 400));
  }

  return found;
}

async function main() {
  console.log("====================================================");
  console.log("  Staffing Firms + Sales Job Boards");
  console.log("====================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  let total = 0;
  total += await scrapeStaffingFirms();
  total += await scrapeSalesHeads();
  total += await scrapeQuotaCrusher();
  total += await scrapeNicheBoards();

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Saved ${total} new companies.`);
  console.log(`Total in DB with email: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
