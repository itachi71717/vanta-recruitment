export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { enrichWithClearbit, enrichWithApollo, findPhoneViaGoogleMaps } from "@/lib/enrichment";
import { findContactViaHunter } from "@/lib/jobBoards";
import { scrapeContactFromWebsite, guessEmails } from "@/lib/scrapeContact";

async function getKeys() {
  try {
    const s = await prisma.settings.findUnique({ where: { id: "singleton" } });
    return (s?.data as Record<string, string>) || {};
  } catch {
    return {};
  }
}

async function enrichOne(company: { id: string; name: string; domain: string | null; email: string | null; phone: string | null; notes: string | null }, keys: Record<string, string>) {
  const domain = company.domain || "";
  const up: Record<string, string | null> = {};

  // Paid APIs first
  if (keys.apolloApiKey && domain) {
    const a = await enrichWithApollo(domain, keys.apolloApiKey);
    if (a?.email && !company.email) up.email = a.email;
    if (a?.phone && !company.phone) { up.phone = a.phone; up.whatsapp = a.phone; }
    if (a?.description && !company.notes) up.notes = a.description;
  }
  if (keys.hunterApiKey && domain && !up.email && !company.email) {
    const h = await findContactViaHunter(domain, keys.hunterApiKey);
    if (h?.email) up.email = h.email;
  }

  // FREE: scrape website for real contact info
  if (domain && !up.email && !company.email) {
    const s = await scrapeContactFromWebsite(domain);
    if (s.email) up.email = s.email;
    if (s.phone && !up.phone && !company.phone) { up.phone = s.phone; up.whatsapp = s.phone; }
  }

  // FREE: guess email patterns when scraping fails
  if (domain && !up.email && !company.email) {
    const guessed = guessEmails(domain);
    const existing = company.notes || "";
    if (!existing.includes("try:")) {
      up.notes = (existing ? existing + " | " : "") + `try: ${guessed.slice(0, 3).join(", ")}`;
    }
  }

  // Google Maps phone
  if (keys.googleMapsApiKey && !up.phone && !company.phone) {
    const ph = await findPhoneViaGoogleMaps(company.name, keys.googleMapsApiKey);
    if (ph) { up.phone = ph; up.whatsapp = ph; }
  }

  // Clearbit
  if (keys.clearbitApiKey && domain) {
    const cb = await enrichWithClearbit(domain, keys.clearbitApiKey);
    if (cb?.description && !up.notes && !company.notes) up.notes = cb.description;
    if (cb?.linkedinUrl) up.linkedinUrl = cb.linkedinUrl;
    if (cb?.phone && !up.phone) { up.phone = cb.phone; up.whatsapp = cb.phone; }
  }

  if (Object.keys(up).length > 0) {
    await prisma.company.update({ where: { id: company.id }, data: up });
  }
  return up;
}

// Single company enrich
export async function POST(req: NextRequest) {
  const { companyId } = await req.json();
  if (!companyId) return NextResponse.json({ error: "companyId required" }, { status: 400 });

  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const keys = await getKeys();
  const updates = await enrichOne(company, keys);
  return NextResponse.json({ enriched: Object.keys(updates).length > 0, updates });
}

// Batch enrich — processes 5 companies in parallel (fast enough for 10s timeout)
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const offset = parseInt(url.searchParams.get("offset") || "0");
  const batchSize = 5;

  const companies = await prisma.company.findMany({
    where: {
      OR: [{ email: null }, { phone: null }],
      domain: { not: null, notIn: [""] },
    },
    take: batchSize,
    skip: offset,
    orderBy: { createdAt: "desc" },
  });

  if (companies.length === 0) {
    const total = await prisma.company.count();
    const withEmail = await prisma.company.count({ where: { email: { not: null } } });
    return NextResponse.json({ enriched: 0, done: true, total, withEmail });
  }

  const keys = await getKeys();
  // Process in parallel
  const results = await Promise.allSettled(
    companies.map(c => enrichOne(c, keys))
  );

  const enriched = results.filter(r => r.status === "fulfilled" && Object.keys((r as PromiseFulfilledResult<Record<string, string | null>>).value).length > 0).length;
  const remaining = await prisma.company.count({
    where: { OR: [{ email: null }, { phone: null }], domain: { not: null, notIn: [""] } },
  });

  return NextResponse.json({
    enriched,
    batch: companies.length,
    nextOffset: offset + batchSize,
    remaining,
    done: remaining === 0,
  });
}
