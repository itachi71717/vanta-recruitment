export const dynamic = "force-dynamic";
// Finds HR/talent/hiring decision makers at companies — no API key needed
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { scrapeContactFromWebsite, guessEmails } from "@/lib/scrapeContact";

// Process a batch of companies, extract decision makers, store results
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const offset = parseInt(url.searchParams.get("offset") || "0");
  const batchSize = 4; // scrape 4 companies in parallel (10s limit)

  const companies = await prisma.company.findMany({
    where: {
      domain: { not: null, notIn: [""] },
    },
    take: batchSize,
    skip: offset,
    orderBy: { createdAt: "desc" },
  });

  if (companies.length === 0) {
    const total = await prisma.company.count();
    return NextResponse.json({ done: true, processed: 0, total });
  }

  // Scrape all in parallel
  const results = await Promise.allSettled(
    companies.map(async (company) => {
      const domain = company.domain!;
      const scraped = await scrapeContactFromWebsite(domain);

      const updates: Record<string, string | null> = {};

      // Email — prefer real scraped email over guesses
      if (scraped.email && !company.email) {
        updates.email = scraped.email;
      } else if (!company.email) {
        // Store email guess candidates in notes
        const guessed = guessEmails(domain);
        const tryLine = `try: ${guessed.slice(0, 4).join(", ")}`;
        if (!company.notes?.includes("try:")) {
          updates.notes = company.notes ? `${company.notes} | ${tryLine}` : tryLine;
        }
      }

      // Phone
      if (scraped.phone && !company.phone) {
        updates.phone = scraped.phone;
        updates.whatsapp = scraped.phone;
      }

      // LinkedIn
      if (scraped.linkedinUrl && !company.linkedinUrl) {
        updates.linkedinUrl = scraped.linkedinUrl;
      }

      // Decision maker info — append to notes
      if (scraped.decisionMakers.length > 0) {
        const dmNote = scraped.decisionMakers
          .slice(0, 3)
          .map(dm => {
            const emails = dm.guessedEmails.slice(0, 2).join(" / ");
            return `${dm.name} [${dm.title}] → ${emails}`;
          })
          .join(" | ");

        const existing = updates.notes || company.notes || "";
        const prefix = existing ? `${existing} | ` : "";
        updates.notes = `${prefix}DMs: ${dmNote}`.slice(0, 1000);
      }

      // All scraped emails — if multiple, store them all
      if (scraped.allEmails.length > 1) {
        const extraEmails = scraped.allEmails.slice(1, 5).join(", ");
        const existing = updates.notes || company.notes || "";
        if (!existing.includes("emails:")) {
          updates.notes = (existing ? `${existing} | ` : "") + `emails: ${extraEmails}`;
        }
      }

      if (Object.keys(updates).length > 0) {
        await prisma.company.update({ where: { id: company.id }, data: updates });
      }

      return {
        id: company.id,
        name: company.name,
        email: updates.email || company.email,
        phone: updates.phone || company.phone,
        decisionMakers: scraped.decisionMakers.length,
        updated: Object.keys(updates).length > 0,
      };
    })
  );

  const processed = results.filter(r => r.status === "fulfilled").length;
  const withDm = results.filter(r => r.status === "fulfilled" && (r as PromiseFulfilledResult<{ decisionMakers: number }>).value.decisionMakers > 0).length;
  const remaining = await prisma.company.count({ where: { domain: { not: null, notIn: [""] } } }) - offset - batchSize;

  return NextResponse.json({
    processed,
    withDm,
    nextOffset: offset + batchSize,
    remaining: Math.max(0, remaining),
    done: remaining <= 0,
    results: results.filter(r => r.status === "fulfilled").map(r => (r as PromiseFulfilledResult<{ id: string; name: string; email: string | null; phone: string | null; decisionMakers: number; updated: boolean }>).value),
  });
}

// Single company deep scan
export async function POST(req: NextRequest) {
  const { companyId } = await req.json();
  if (!companyId) return NextResponse.json({ error: "companyId required" }, { status: 400 });

  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company?.domain) return NextResponse.json({ error: "Company not found or no domain" }, { status: 404 });

  const scraped = await scrapeContactFromWebsite(company.domain);
  const guessed = guessEmails(company.domain);

  const updates: Record<string, string | null> = {};
  if (scraped.email && !company.email) updates.email = scraped.email;
  if (scraped.phone && !company.phone) { updates.phone = scraped.phone; updates.whatsapp = scraped.phone; }
  if (scraped.linkedinUrl) updates.linkedinUrl = scraped.linkedinUrl;

  const dmNote = scraped.decisionMakers.length > 0
    ? scraped.decisionMakers.map(dm => `${dm.name} [${dm.title}] → ${dm.guessedEmails[0]}`).join(" | ")
    : "";

  const emailNote = scraped.allEmails.length > 0 ? `emails: ${scraped.allEmails.join(", ")}` : "";
  const guessNote = `try: ${guessed.slice(0, 5).join(", ")}`;
  updates.notes = [dmNote, emailNote, guessNote].filter(Boolean).join(" | ").slice(0, 1000);

  if (Object.keys(updates).length > 0) {
    await prisma.company.update({ where: { id: companyId }, data: updates });
  }

  return NextResponse.json({ scraped, guessed, updates });
}
