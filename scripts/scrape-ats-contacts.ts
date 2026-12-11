/**
 * Scrape recruiter info directly from ATS job posting pages
 * Sources: Lever, Greenhouse, Workable, Ashby, Smartrecruiters
 * These pages show the ACTUAL recruiter who posted the job
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.5",
};

function extractEmails(html: string): string[] {
  const emails: Set<string> = new Set();
  const patterns = [
    /mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/g,
    /["']([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})["']/g,
  ];
  for (const p of patterns) {
    let m;
    while ((m = p.exec(html)) !== null) {
      const e = m[1].toLowerCase();
      if (!e.includes("example") && !e.includes("domain") && !e.includes("user@") && e.length < 80) {
        emails.add(e);
      }
    }
  }
  return Array.from(emails);
}

function extractNames(html: string): string[] {
  const names: string[] = [];
  // Lever hiring team section
  const leverPatterns = [
    /<div[^>]*class="[^"]*posting-team[^"]*"[^>]*>([\s\S]*?)<\/div>/g,
    /data-qa="hiring-team[^"]*"[^>]*>([^<]+)</g,
    /<span[^>]*class="[^"]*recruiter[^"]*"[^>]*>([^<]+)</gi,
  ];
  for (const p of leverPatterns) {
    let m;
    while ((m = p.exec(html)) !== null) {
      const text = m[1].replace(/<[^>]+>/g, " ").trim();
      const nameMatch = text.match(/([A-Z][a-z]{1,15}\s+[A-Z][a-z]{1,20})/);
      if (nameMatch) names.push(nameMatch[1]);
    }
  }
  return names;
}

function extractFromLever(html: string, url: string): { name: string | null; email: string | null; title: string | null } {
  // Lever shows hiring team
  const teamSection = html.match(/hiring[- ]team[\s\S]{0,2000}/i)?.[0] || "";
  const names = extractNames(teamSection || html);
  const emails = extractEmails(html);

  // Filter to hiring/recruiter emails
  const recruiterEmails = emails.filter(e =>
    e.includes("recruit") || e.includes("talent") || e.includes("hiring") || e.includes("hr@") || e.includes("people@")
  );

  // Extract recruiter title from Lever page
  const titleMatch = html.match(/Recruiter|Talent Acquisition|HR|People Partner|Head of Talent/i);

  return {
    name: names[0] || null,
    email: recruiterEmails[0] || emails[0] || null,
    title: titleMatch?.[0] || "Recruiter",
  };
}

function extractFromGreenhouse(html: string): { name: string | null; email: string | null; title: string | null } {
  const emails = extractEmails(html);
  // Greenhouse sometimes has recruiter email in job_post_emails or mailto links
  const recruiterEmails = emails.filter(e =>
    !e.includes("example") && !e.includes("greenhouse") && !e.includes("lever")
  );

  // Try to get recruiter name from "Contact" or "Recruiter" section
  const contactMatch = html.match(/(?:recruiter|contact|hiring)[^<]{0,50}<[^>]+>([A-Z][a-z]+ [A-Z][a-z]+)/i);

  return {
    name: contactMatch?.[1] || null,
    email: recruiterEmails[0] || null,
    title: "Recruiter",
  };
}

async function scrapeJobPage(url: string): Promise<{ name: string | null; email: string | null; title: string | null }> {
  try {
    const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
    if (!r.ok) return { name: null, email: null, title: null };
    const html = await r.text();

    if (url.includes("lever.co")) return extractFromLever(html, url);
    if (url.includes("greenhouse.io") || url.includes("greenhouse")) return extractFromGreenhouse(html);

    // Generic: just extract emails from the page
    const emails = extractEmails(html).filter(e =>
      !e.includes("greenhouse") && !e.includes("lever") && !e.includes("workable") && !e.includes("ashby")
    );
    return { name: null, email: emails[0] || null, title: null };
  } catch {
    return { name: null, email: null, title: null };
  }
}

function guessHREmail(domain: string): string[] {
  return [
    `hr@${domain}`,
    `recruiting@${domain}`,
    `talent@${domain}`,
    `careers@${domain}`,
    `hiring@${domain}`,
    `people@${domain}`,
    `jobs@${domain}`,
  ];
}

async function main() {
  console.log("\n" + "=".repeat(60));
  console.log("  ATS Contact Scraper + Email Guesser");
  console.log("=".repeat(60) + "\n");

  // Get all jobs with a sourceUrl that link to ATS systems
  const jobs = await prisma.job.findMany({
    where: {
      sourceUrl: { not: null },
      company: { isNot: null },
    },
    include: { company: true },
    take: 2000,
  });

  // Deduplicate by company
  const byCompany = new Map<string, typeof jobs[0]>();
  for (const job of jobs) {
    if (!job.company || byCompany.has(job.companyId!)) continue;
    byCompany.set(job.companyId!, job);
  }

  console.log(`Companies with job URLs to scrape: ${byCompany.size}`);

  // Also get all companies with domains but no email
  const companiesWithDomain = await prisma.company.findMany({
    where: { domain: { not: null }, email: null },
    select: { id: true, name: true, domain: true },
  });
  console.log(`Companies with domain but no email: ${companiesWithDomain.length}`);

  let found = 0;
  let total = 0;

  // Phase 1: Scrape ATS pages for companies that have job URLs
  console.log("\nPhase 1: Scraping ATS job pages for recruiter info...\n");
  for (const [companyId, job] of byCompany) {
    if (!job.sourceUrl) continue;
    const isATS = ["lever.co", "greenhouse.io", "workable.com", "ashbyhq.com", "smartrecruiters.com"].some(a =>
      job.sourceUrl!.includes(a)
    );
    if (!isATS) continue;

    total++;
    const result = await scrapeJobPage(job.sourceUrl!);

    if (result.email || result.name) {
      const name = result.name;
      const email = result.email;

      // Update company
      await prisma.company.update({
        where: { id: companyId },
        data: {
          ...(email ? { email } : {}),
          ...(name ? { notes: `Recruiter: ${name}${result.title ? ` (${result.title})` : ""}` } : {}),
        },
      });

      found++;
      const label = `${name || ""}${email ? ` <${email}>` : ""}`.trim();
      console.log(`  ✓ ${job.company!.name.slice(0, 30).padEnd(30)} → ${label}`);
    }

    await new Promise(r => setTimeout(r, 300));
  }

  console.log(`\nPhase 1: ${found}/${total} ATS pages yielded contact info`);

  // Phase 2: For companies with domain but no email, store best-guess HR email
  console.log("\nPhase 2: Storing best-guess HR emails for domains...\n");
  let guessed = 0;
  for (const co of companiesWithDomain) {
    if (!co.domain) continue;
    const guesses = guessHREmail(co.domain);
    // Store hr@ as the primary guess — most reliable
    await prisma.company.update({
      where: { id: co.id },
      data: { email: guesses[0] }, // hr@domain — most universal
    });
    guessed++;
  }
  console.log(`Phase 2: Stored ${guessed} best-guess HR emails`);

  // Final summary
  const withEmail = await prisma.company.count({ where: { email: { not: null } } });
  const total2 = await prisma.company.count();

  console.log("\n" + "=".repeat(60));
  console.log("  COMPLETE");
  console.log("=".repeat(60));
  console.log(`  Companies with email: ${withEmail}/${total2}`);
  console.log("=".repeat(60) + "\n");

  await prisma.$disconnect();
}

main().catch(console.error);
