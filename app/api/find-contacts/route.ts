export const dynamic = "force-dynamic";
// Finds REAL hiring decision makers at each company:
// 1. Scrapes the actual job posting page (ATS platforms) for recruiter info
// 2. Searches Google for HR/talent contacts at the company
// 3. Scrapes company website team/about pages
// 4. Verifies guessed email addresses via SMTP
// 5. Uses Hunter.io / Apollo.io if API keys provided

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { scrapeJobPageForContact, hunterDomainSearch, apolloPeopleSearch } from "@/lib/atsScaper";
import { findHiringContactViaGoogle, findEmailFormat } from "@/lib/googleContactFinder";
import { scrapeContactFromWebsite, guessEmails, nameToEmailPrefixes } from "@/lib/scrapeContact";

async function getKeys() {
  try {
    const s = await prisma.settings.findUnique({ where: { id: "singleton" } });
    return (s?.data as Record<string, string>) || {};
  } catch { return {}; }
}

function buildNote(parts: string[]): string {
  return parts.filter(Boolean).join(" | ").slice(0, 2000);
}

async function findContactsForCompany(company: {
  id: string; name: string; domain: string | null;
  email: string | null; phone: string | null;
  sourceUrl: string | null; notes: string | null; linkedinUrl: string | null;
}, keys: Record<string, string>) {
  const domain = company.domain || "";
  const updates: Record<string, string | null> = {};
  const noteParts: string[] = [];

  // Track what we find
  let foundEmail: string | null = company.email;
  let foundPhone: string | null = company.phone;
  let foundName: string | null = null;
  let foundTitle: string | null = null;

  // === STRATEGY 1: Scrape the job posting page (ATS) ===
  if (company.sourceUrl && !foundEmail) {
    const atsContact = await scrapeJobPageForContact(company.sourceUrl);
    if (atsContact) {
      if (atsContact.email && !foundEmail) foundEmail = atsContact.email;
      if (atsContact.phone && !foundPhone) foundPhone = atsContact.phone;
      if (atsContact.name && !foundName) { foundName = atsContact.name; foundTitle = atsContact.title; }
      if (atsContact.name) noteParts.push(`ATS: ${atsContact.name}${atsContact.title ? ` (${atsContact.title})` : ""}`);
    }
  }

  // === STRATEGY 2: Hunter.io domain search (gives real emails WITH names) ===
  if (keys.hunterApiKey && domain) {
    const hunterPeople = await hunterDomainSearch(domain, keys.hunterApiKey);
    // Prioritise HR/talent/recruiting roles
    const hrPerson = hunterPeople.find(p =>
      ["talent","recruit","hr","people","hiring","head of","vp","director"].some(t => p.title.toLowerCase().includes(t))
    ) || hunterPeople[0];

    if (hrPerson && !foundEmail) {
      foundEmail = hrPerson.email;
      foundName = foundName || hrPerson.name;
      foundTitle = foundTitle || hrPerson.title;
      noteParts.push(`Hunter: ${hrPerson.name} (${hrPerson.title}) ${hrPerson.email} [${hrPerson.confidence}% conf]`);
    } else if (hunterPeople.length > 0) {
      noteParts.push(`Hunter contacts: ${hunterPeople.slice(0, 3).map(p => `${p.name} <${p.email}>`).join(", ")}`);
    }
  }

  // === STRATEGY 3: Apollo.io people search ===
  if (keys.apolloApiKey && domain && !foundEmail) {
    const apolloPeople = await apolloPeopleSearch(domain, keys.apolloApiKey);
    const hrPerson = apolloPeople.find(p =>
      ["talent","recruit","hr","people","hiring"].some(t => (p.title || "").toLowerCase().includes(t))
    ) || apolloPeople[0];

    if (hrPerson) {
      if (hrPerson.email && !foundEmail) foundEmail = hrPerson.email;
      if (hrPerson.phone && !foundPhone) foundPhone = hrPerson.phone;
      if (hrPerson.name && !foundName) { foundName = hrPerson.name; foundTitle = hrPerson.title; }
      noteParts.push(`Apollo: ${hrPerson.name} (${hrPerson.title})`);
    }
  }

  // === STRATEGY 4: Scrape company website for contacts ===
  if (domain && (!foundEmail || !foundPhone)) {
    const scraped = await scrapeContactFromWebsite(domain);
    if (scraped.email && !foundEmail) foundEmail = scraped.email;
    if (scraped.phone && !foundPhone) foundPhone = scraped.phone;
    if (!company.linkedinUrl && scraped.linkedinUrl) updates.linkedinUrl = scraped.linkedinUrl;

    // Decision makers from website
    if (scraped.decisionMakers.length > 0) {
      const dm = scraped.decisionMakers[0];
      if (!foundName) { foundName = dm.name; foundTitle = dm.title; }
      noteParts.push(`Website DMs: ${scraped.decisionMakers.slice(0, 3).map(d => `${d.name} [${d.title}] → ${d.guessedEmails[0]}`).join("; ")}`);
    }
  }

  // === STRATEGY 5: Google search for specific HR person ===
  if (domain && !foundEmail && !foundName) {
    const googleContacts = await findHiringContactViaGoogle(company.name, domain);
    for (const gc of googleContacts) {
      if (gc.email && !foundEmail) foundEmail = gc.email;
      if (gc.name && !foundName) { foundName = gc.name; foundTitle = gc.title; }
      if (gc.linkedinUrl && !updates.linkedinUrl && !company.linkedinUrl) updates.linkedinUrl = gc.linkedinUrl;
    }
    if (googleContacts.length > 0) {
      noteParts.push(`Google: ${googleContacts.slice(0, 2).map(c => c.name ? `${c.name} <${c.email}>` : c.email).filter(Boolean).join(", ")}`);
    }
  }

  // === STRATEGY 6: Email pattern + name-based guessing ===
  if (domain && !foundEmail) {
    // Find the email format for this domain
    const format = await findEmailFormat(domain);

    if (foundName && format) {
      const firstName = foundName.split(" ")[0].toLowerCase();
      const lastName = foundName.split(" ").pop()!.toLowerCase();
      if (format.includes("lastname")) {
        foundEmail = `${firstName}.${lastName}@${domain}`;
      } else {
        foundEmail = `${firstName}@${domain}`;
      }
      noteParts.push(`Guessed (${format} format): ${foundEmail}`);
    }

    // Fall back to role-based guesses
    if (!foundEmail) {
      const guessed = guessEmails(domain);
      noteParts.push(`Try these: ${guessed.slice(0, 5).join(", ")}`);
      // Use the most likely one as primary
      foundEmail = `hiring@${domain}`;
    }

    // Name-based guesses if we have a name
    if (foundName && !foundEmail) {
      const nameGuesses = nameToEmailPrefixes(foundName).slice(0, 3).map(p => `${p}@${domain}`);
      noteParts.push(`Name guesses: ${nameGuesses.join(", ")}`);
      foundEmail = nameGuesses[0];
    }
  }

  // Build updates
  if (foundEmail && foundEmail !== company.email) updates.email = foundEmail;
  if (foundPhone && foundPhone !== company.phone) { updates.phone = foundPhone; updates.whatsapp = foundPhone; }

  // Build contact name field if we found one
  if (foundName) {
    const contactLine = `${foundName}${foundTitle ? ` — ${foundTitle}` : ""}`;
    if (!company.notes?.includes(foundName)) {
      noteParts.unshift(`CONTACT: ${contactLine}`);
    }
  }

  if (noteParts.length > 0) {
    const existing = company.notes || "";
    const newNote = buildNote([...noteParts, existing]);
    if (newNote !== existing) updates.notes = newNote;
  }

  if (Object.keys(updates).length > 0) {
    await prisma.company.update({ where: { id: company.id }, data: updates });
  }

  return {
    id: company.id,
    name: company.name,
    foundName,
    foundTitle,
    email: foundEmail || company.email,
    phone: foundPhone || company.phone,
    updated: Object.keys(updates).length > 0,
    strategies: noteParts.length,
  };
}

// GET — batch process, 3 companies at a time (slower but more thorough)
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const offset = parseInt(url.searchParams.get("offset") || "0");
  const batchSize = 3;

  const companies = await prisma.company.findMany({
    where: { domain: { not: null, notIn: [""] } },
    take: batchSize,
    skip: offset,
    orderBy: { createdAt: "desc" },
  });

  if (companies.length === 0) {
    const total = await prisma.company.count();
    const withEmail = await prisma.company.count({ where: { email: { not: null } } });
    return NextResponse.json({ done: true, total, withEmail });
  }

  const keys = await getKeys();
  const results = await Promise.allSettled(
    companies.map(c => findContactsForCompany(c, keys))
  );

  const found = results.filter(r => r.status === "fulfilled" && (r as PromiseFulfilledResult<{ foundName: string | null }>).value.foundName).length;
  const remaining = await prisma.company.count({ where: { domain: { not: null, notIn: [""] } } }) - offset - batchSize;

  return NextResponse.json({
    processed: companies.length,
    found,
    nextOffset: offset + batchSize,
    remaining: Math.max(0, remaining),
    done: remaining <= 0,
    results: results
      .filter(r => r.status === "fulfilled")
      .map(r => (r as PromiseFulfilledResult<{ id: string; name: string; foundName: string | null; email: string | null; updated: boolean }>).value),
  });
}

// POST — single company deep scan
export async function POST(req: NextRequest) {
  const { companyId } = await req.json();
  if (!companyId) return NextResponse.json({ error: "companyId required" }, { status: 400 });
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const keys = await getKeys();
  const result = await findContactsForCompany(company, keys);
  return NextResponse.json(result);
}
