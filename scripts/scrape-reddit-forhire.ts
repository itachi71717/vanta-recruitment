/**
 * Reddit job subreddits where employers post WITH direct email contact.
 * r/forhire, r/slavelabour, r/hiring, r/telemarketing
 * Uses Reddit's public JSON API (no auth needed).
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const MUST_HAVE_KEYWORDS = ["recruit","talent","hiring@","hr@","people@","careers@","jobs@","talent@","join@","apply@","career@","ta@"];
const BAD_KEYWORDS = ["support@","info@","press@","legal@","admin@","privacy@","security@","help@","noreply","no-reply","marketing@","partner@","media@","example.","accommodations@","@reddit.com","@redd.it","@gravatar.com","@imgur.com","unsubscribe@"];
const SALES_KEYWORDS = ["account executive","account manager","business development","bdr","sdr","inside sales","telemarket","cold call","outbound","closer","sales rep","sales manager","sales development","revenue","commission","appointment setter","cold caller","remote closer","b2b sales","saas sales"];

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
  // For Reddit, accept personal emails IF they look like a real person hiring
  return true; // reddit posters can use Gmail etc
}

function extractEmails(text: string): string[] {
  return [...new Set(text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || [])];
}

function bestEmail(emails: string[]): string | null {
  const strict = emails.filter(isHiringEmail);
  if (strict.length) return strict[0];
  // For Reddit, also accept broad emails including gmail (real people hire via gmail)
  const broad = emails.filter(isBroadGoodEmail);
  if (broad.length) return broad[0];
  return null;
}

async function fetchJson(url: string): Promise<any> {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "Accept": "application/json",
      },
      signal: AbortSignal.timeout(20000),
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

async function scrapeSubreddit(sub: string, searchTerm: string): Promise<number> {
  let found = 0;
  let after = "";

  for (let page = 0; page < 5; page++) {
    const url = `https://www.reddit.com/r/${sub}/search.json?q=${encodeURIComponent(searchTerm)}&restrict_sr=1&sort=new&limit=100${after ? `&after=${after}` : ""}`;
    const data = await fetchJson(url);
    if (!data?.data?.children?.length) break;

    for (const post of data.data.children) {
      const p = post.data;
      if (!p.selftext || p.selftext.length < 20) continue;

      const fullText = (p.title + " " + p.selftext).replace(/\\n/g, "\n");
      if (!isSalesRole(fullText)) continue;

      const emails = extractEmails(fullText);
      const email = bestEmail(emails);
      if (!email) continue;

      // Extract company from title or first line
      const title = p.title || "";
      let company = title.match(/\[(?:hiring|h)\]\s*([^[\]]{3,60}?)(?:\s*\[|$)/i)?.[1]?.trim()
        || title.match(/^([A-Z][A-Za-z0-9\s&\-,\.]{3,50}?)(?:\s+is\s+|\s+–|\s+\||\s+[-])/)?.[1]?.trim()
        || "";
      if (!company || company.length < 2 || company.length > 60) {
        company = email.split("@")[1]?.split(".")[0] || "Unknown";
        company = company.charAt(0).toUpperCase() + company.slice(1);
      }

      let country = "US";
      const tl = fullText.toLowerCase();
      if (tl.includes("united kingdom") || tl.match(/\buk\b/)) country = "UK";
      else if (tl.includes("australia") || tl.includes("sydney") || tl.includes("melbourne")) country = "AU";

      const postUrl = `https://reddit.com${p.permalink}`;
      const ok = await dbSave(company, email, country, `reddit-${sub}`, postUrl);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email} (r/${sub})`); }
    }

    after = data.data.after || "";
    if (!after) break;
    await new Promise(r => setTimeout(r, 1000)); // Reddit rate limits
  }

  return found;
}

async function main() {
  console.log("====================================================");
  console.log("  Reddit Job Subreddits: r/forhire, r/hiring, etc.");
  console.log("====================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  let total = 0;

  const searches: Array<[string, string]> = [
    ["forhire", "account executive remote"],
    ["forhire", "sales development remote"],
    ["forhire", "business development remote"],
    ["forhire", "inside sales remote"],
    ["forhire", "account manager remote"],
    ["forhire", "cold calling remote"],
    ["forhire", "appointment setter"],
    ["forhire", "closer commission"],
    ["forhire", "telemarketer remote"],
    ["hiring", "account executive"],
    ["hiring", "sales remote"],
    ["hiring", "inside sales"],
    ["hiring", "business development"],
    ["sales", "hiring"],
    ["b2bsales", "hiring"],
    ["entrepreneur", "account executive hiring"],
    ["startups", "sales hiring email"],
    ["smallbusiness", "sales rep hiring"],
    ["indiebiz", "sales hiring"],
  ];

  for (const [sub, term] of searches) {
    console.log(`  Scanning r/${sub}: "${term}"`);
    total += await scrapeSubreddit(sub, term);
    await new Promise(r => setTimeout(r, 1000));
  }

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Saved ${total} new contacts.`);
  console.log(`Total in DB with email: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
