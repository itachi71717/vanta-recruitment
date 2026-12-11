/**
 * DuckDuckGo Instant Answer API - structured data about companies.
 * Also tries fetching company LinkedIn pages via Google Cache for HR contacts.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const MUST_HAVE_KEYWORDS = ["recruit","talent","hiring@","hr@","people@","careers@","jobs@","talent@","join@","apply@","career@","ta@"];
const BAD_KEYWORDS = ["support@","info@","press@","legal@","admin@","privacy@","security@","help@","noreply","no-reply","marketing@","partner@","media@","example.","accommodations@","@gmail.com","@yahoo.com","@hotmail.com","@outlook.com","@weworkremotely.com","@duckduckgo.com","@google.com"];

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
  if (strict.length) return strict[0];
  const broad = emails.filter(isBroadGoodEmail);
  if (broad.length) return broad[0];
  return null;
}

function stripHtml(html: string): string {
  return html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36", "Accept": "text/html,application/json,*/*" },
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

async function main() {
  console.log("====================================================");
  console.log("  DuckDuckGo entity + deep domain scan");
  console.log("====================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  // Get companies without email
  const companies = await prisma.company.findMany({
    where: { email: null },
    select: { id: true, name: true, domain: true },
  });
  console.log(`  ${companies.length} companies to check\n`);

  let found = 0;

  for (const c of companies) {
    const name = c.name;

    // 1. DuckDuckGo Instant Answer
    const ddgUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(name + " company HR email")}&format=json&no_redirect=1&no_html=1&skip_disambig=1`;
    const ddg = await fetchJson(ddgUrl);

    if (ddg) {
      let emails: string[] = [];

      // Check AbstractText and related fields
      const textSources = [ddg.AbstractText, ddg.Abstract, ddg.Answer, ddg.Definition].filter(Boolean).join(" ");
      emails.push(...extractEmails(textSources));

      // Check Infobox
      if (ddg.Infobox?.content) {
        for (const item of ddg.Infobox.content) {
          if (item.value && typeof item.value === "string") {
            emails.push(...extractEmails(item.value));
          }
        }
      }

      // Check RelatedTopics
      if (ddg.RelatedTopics) {
        for (const rt of ddg.RelatedTopics) {
          if (rt.Text) emails.push(...extractEmails(rt.Text));
        }
      }

      const email = bestEmail(emails);
      if (email) {
        try {
          await prisma.company.update({ where: { id: c.id }, data: { email } });
          found++;
          console.log(`  ✅ ${name}: ${email} (DuckDuckGo)`);
        } catch {}
        await new Promise(r => setTimeout(r, 300));
        continue;
      }
    }

    // 2. If company has domain, try deeper scrape paths we haven't tried
    if (c.domain) {
      const extraPaths = ["/team", "/about/team", "/about/people", "/people", "/leadership", "/about-us/team", "/staff"];
      for (const path of extraPaths) {
        const html = await fetchText(`https://${c.domain}${path}`);
        if (!html) continue;

        const mailtoEmails = (html.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
          .map((m: string) => m.replace(/mailto:/i, ""));
        const email = bestEmail([...mailtoEmails, ...extractEmails(stripHtml(html))]);
        if (!email) { await new Promise(r => setTimeout(r, 200)); continue; }

        try {
          await prisma.company.update({ where: { id: c.id }, data: { email } });
          found++;
          console.log(`  ✅ ${name}: ${email} (domain scan ${path})`);
        } catch {}
        break;
      }
    }

    await new Promise(r => setTimeout(r, 300));
  }

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Found ${found} new emails.`);
  console.log(`Total in DB with email: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
