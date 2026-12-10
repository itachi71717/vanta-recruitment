// Finds REAL hiring contacts for all companies in the DB
// Strategies: company website scraping → ATS pages → Google search → email guessing
import { prisma } from "../lib/prisma";
import { scrapeJobPageForContact } from "../lib/atsScaper";
import { findHiringContactViaGoogle } from "../lib/googleContactFinder";
import { scrapeContactFromWebsite, guessEmails, nameToEmailPrefixes } from "../lib/scrapeContact";

const JOB_BOARD_HOSTS = [
  "remotive.com","jobicy.com","remoteok.com","himalayas.app","arbeitnow.com",
  "weworkremotely.com","justremote.co","jobspresso.co","indeed.com",
  "glassdoor.com","monster.com","ziprecruiter.com","dice.com","linkedin.com",
];

const CODE_PATTERNS = /^(?:ow|nt|fn|wn|bn|ar|pr|re|br|hr|ur|lr|tr|dr|gr|er|mr|sr|cr|kt|bt|dt|ft|gt|ht|jt|lt|mt|pt|qt|rt|st|tt|vt|wt|xt|yt|zt)\.|error@|\.error@|undefined@|null@|function@|return@|typeof@|instanceof@/i;

const CODE_WORDS = new Set([
  "Error","Object","Array","Return","Const","Export","Import","Default",
  "Now","Available","Click","Here","Learn","More","Read","View","Get","Our","Your",
  "Relative","Overflow","Container","Absolute","Inline","Flex","Grid","Block",
  "Target","Auto","Static","Fixed","Sticky","Hidden","Visible","Scroll",
  "Hover","Focus","Active","Disabled","Background","Shadow","Border",
  "Typeof","Instanceof","Void","Delete","New","This","Super","Async","Await",
  "Copyright","Privacy","Terms","Cookie","Policy","Rights","Reserved",
  "Loading","Fetching","Pending","Success","Failed","Complete","Done",
  "Db","Md","Sm","Xs","Lg","Xl","Html","Body","Head","Div","Span",
]);

function isValidEmail(email: string, allowedDomain?: string): boolean {
  if (!email || !email.includes("@")) return false;
  const parts = email.split("@");
  const local = parts[0]?.toLowerCase() || "";
  const domain = parts[1]?.toLowerCase() || "";
  if (!domain || !domain.includes(".")) return false; // must have a real domain
  if (domain.length < 4) return false;
  if (JOB_BOARD_HOSTS.some(h => domain === h)) return false;
  if (CODE_PATTERNS.test(email.toLowerCase())) return false;
  if (local.length < 2 || local.length > 50) return false;
  if (allowedDomain && domain !== allowedDomain) return false;
  return true;
}

function isValidName(name: string | null | undefined): boolean {
  if (!name) return false;
  const trimmed = name.trim();
  if (trimmed.length < 4 || trimmed.length > 45) return false;
  const parts = trimmed.split(/\s+/);
  if (parts.length < 2 || parts.length > 3) return false;
  for (const p of parts) {
    if (!/^[A-Z][a-z]{1,}$/.test(p)) return false;
    if (CODE_WORDS.has(p)) return false;
    if (p.length <= 2) return false;
  }
  return true;
}

async function getKeys() {
  try {
    const s = await prisma.settings.findFirst();
    return (s?.data as Record<string, string>) || {};
  } catch { return {}; }
}

async function findContact(c: {
  id: string; name: string; domain: string | null;
  email: string | null; phone: string | null;
  sourceUrl: string | null; notes: string | null; linkedinUrl: string | null;
}, keys: Record<string, string>) {
  const rawDomain = (c.domain || "").replace(/^https?:\/\//, "").replace(/\/.*$/, "").trim().toLowerCase();
  const isRealDomain = rawDomain && rawDomain.includes(".") && rawDomain.length > 4 && !JOB_BOARD_HOSTS.some(h => rawDomain.includes(h));
  const domain = isRealDomain ? rawDomain : "";

  const updates: Record<string, string | null> = {};
  const noteParts: string[] = [];
  // Reject existing email if it's from a job board or has a bad domain
  let foundEmail: string | null = c.email && isValidEmail(c.email) && !JOB_BOARD_HOSTS.some(h => (c.email||"").includes(h)) ? c.email : null;
  let foundPhone: string | null = c.phone || null;
  let foundName: string | null = null;
  let foundTitle: string | null = null;

  // Strategy 1: Scrape ATS job page (Greenhouse/Lever embed recruiter info in JSON)
  const atsUrl = c.sourceUrl;
  const isAtsPage = atsUrl && (atsUrl.includes("greenhouse.io") || atsUrl.includes("lever.co") || atsUrl.includes("workable.com"));
  if (isAtsPage) {
    try {
      const ats = await scrapeJobPageForContact(atsUrl!);
      if (ats?.email && isValidEmail(ats.email, domain || undefined)) {
        foundEmail = foundEmail || ats.email;
      }
      if (ats?.phone && !foundPhone) foundPhone = ats.phone;
      if (ats?.name && isValidName(ats.name)) {
        foundName = foundName || ats.name;
        foundTitle = foundTitle || ats.title || null;
        noteParts.push(`ATS: ${ats.name}${ats.title ? ` (${ats.title})` : ""}`);
      }
    } catch { /* silent */ }
  }

  // Strategy 2: Scrape company's own website for contacts and decision makers
  if (domain && (!foundEmail || !foundName)) {
    try {
      const scraped = await scrapeContactFromWebsite(domain);
      if (scraped.email && isValidEmail(scraped.email, domain)) {
        foundEmail = foundEmail || scraped.email;
      }
      if (scraped.phone && !foundPhone) foundPhone = scraped.phone;
      if (!c.linkedinUrl && scraped.linkedinUrl) updates.linkedinUrl = scraped.linkedinUrl;

      // Look for decision maker names from team/about pages
      if (scraped.decisionMakers && scraped.decisionMakers.length > 0) {
        for (const dm of scraped.decisionMakers) {
          if (!foundName && isValidName(dm.name)) {
            foundName = dm.name;
            foundTitle = dm.title || null;
          }
        }
        const dmSummary = scraped.decisionMakers.slice(0, 3)
          .map(d => `${d.name}${d.title ? ` [${d.title}]` : ""}${d.guessedEmails?.[0] ? ` → ${d.guessedEmails[0]}` : ""}`)
          .join("; ");
        if (dmSummary) noteParts.push(`Team: ${dmSummary}`);
      }
    } catch { /* silent */ }
  }

  // Strategy 3: Google search is disabled (too unreliable - returns JS code and app store pages)
  // The website scraping strategy above is more accurate for finding real contacts

  // Strategy 4: Email guessing based on name + domain
  if (domain && isValidEmail(`test@${domain}`) && !foundEmail) {
    if (foundName && isValidName(foundName)) {
      const nameGuesses = nameToEmailPrefixes(foundName).slice(0, 3).map(p => `${p}@${domain}`);
      noteParts.push(`Guessed: ${nameGuesses.join(", ")}`);
      foundEmail = nameGuesses[0];
    } else {
      // Role-based guesses: use HR/talent/careers prefixes
      const guessed = [`hr@${domain}`, `talent@${domain}`, `careers@${domain}`, `hiring@${domain}`, `jobs@${domain}`, `hello@${domain}`];
      noteParts.push(`Try: ${guessed.join(", ")}`);
      // Don't set foundEmail to a guess — just log the guesses
    }
  }

  // Build contact line
  if (foundName && isValidName(foundName)) {
    noteParts.unshift(`CONTACT: ${foundName}${foundTitle ? ` — ${foundTitle}` : ""}`);
  }

  // Only save email if it's a real email (not empty domain like "ow.error@")
  if (foundEmail && isValidEmail(foundEmail) && foundEmail !== c.email) {
    updates.email = foundEmail;
  }
  if (foundPhone && foundPhone !== c.phone) {
    updates.phone = foundPhone;
    updates.whatsapp = foundPhone;
  }

  if (noteParts.length > 0) {
    const existing = c.notes || "";
    updates.notes = [...noteParts, existing].filter(Boolean).join(" | ").slice(0, 2000);
  }

  if (Object.keys(updates).length > 0) {
    await prisma.company.update({ where: { id: c.id }, data: updates });
  }

  return {
    name: foundName && isValidName(foundName) ? foundName : null,
    email: (foundEmail && isValidEmail(foundEmail)) ? foundEmail : null,
    updated: Object.keys(updates).length > 0
  };
}

async function main() {
  const keys = await getKeys();
  const total = await prisma.company.count({ where: { domain: { not: null, notIn: [""] } } });

  console.log(`\n${"=".repeat(60)}`);
  console.log(`  Finding REAL contacts for ${total} companies with domains`);
  console.log(`  Strategies: Website → ATS → Email Guessing`);
  console.log(`${"=".repeat(60)}\n`);

  let processed = 0;
  let withContact = 0;
  let withEmail = 0;
  const BATCH = 5;

  // Only process companies with real domains — others can't be scraped
  while (processed < total) {
    const batch = await prisma.company.findMany({
      where: { domain: { not: null, notIn: [""] } },
      take: BATCH,
      skip: processed,
      orderBy: { createdAt: "desc" },
    });
    if (batch.length === 0) break;

    const results = await Promise.allSettled(batch.map(c => findContact(c, keys)));

    for (let i = 0; i < batch.length; i++) {
      const r = results[i];
      const c = batch[i];
      processed++;

      if (r.status === "fulfilled") {
        const { name, email } = r.value;
        if (name) withContact++;
        if (email) withEmail++;
        const icon = name ? "✓" : email ? "~" : "·";
        const nameStr = name ? `→ ${name.slice(0, 25)}` : "";
        const emailStr = email ? `<${email.slice(0, 35)}>` : "";
        console.log(`  [${processed}/${total}] ${icon} ${c.name.slice(0, 28).padEnd(28)} ${nameStr} ${emailStr}`);
      } else {
        console.log(`  [${processed}/${total}] ✗ ${c.name.slice(0, 40)}`);
      }
    }

    await new Promise(r => setTimeout(r, 300));
  }

  const finalEmail = await prisma.company.count({ where: { email: { not: null } } });
  const finalNotes = await prisma.company.count({ where: { notes: { not: null, notIn: [""] } } });

  console.log(`\n${"=".repeat(60)}`);
  console.log(`  COMPLETE`);
  console.log(`  Total companies:  ${total}`);
  console.log(`  With named contact: ${withContact}`);
  console.log(`  With email:         ${finalEmail}`);
  console.log(`  With notes/details: ${finalNotes}`);
  console.log(`${"=".repeat(60)}\n`);

  await prisma.$disconnect();
}

main().catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1); });
