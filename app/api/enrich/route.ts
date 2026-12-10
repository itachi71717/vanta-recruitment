export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { enrichWithClearbit, enrichWithApollo, findPhoneViaGoogleMaps } from "@/lib/enrichment";
import { findContactViaHunter } from "@/lib/jobBoards";

async function getKeys() {
  try {
    const s = await prisma.settings.findUnique({ where: { id: "singleton" } });
    return (s?.data as Record<string, string>) || {};
  } catch {
    return {};
  }
}

export async function POST(req: NextRequest) {
  const { companyId } = await req.json();
  if (!companyId) return NextResponse.json({ error: "companyId required" }, { status: 400 });

  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) return NextResponse.json({ error: "Company not found" }, { status: 404 });

  const keys = await getKeys();
  const domain = company.domain || "";
  const updates: Record<string, string | null> = {};
  const results: string[] = [];

  // 1. Apollo enrichment (best - gives contact + company info)
  if (keys.apolloApiKey && domain) {
    const apollo = await enrichWithApollo(domain, keys.apolloApiKey);
    if (apollo) {
      if (apollo.email && !company.email) { updates.email = apollo.email; results.push(`Email: ${apollo.email}`); }
      if (apollo.phone && !company.phone) { updates.phone = apollo.phone; updates.whatsapp = apollo.phone; results.push(`Phone: ${apollo.phone}`); }
      if (apollo.description && !company.notes) { updates.notes = apollo.description; }
    }
  }

  // 2. Hunter.io (email finding from domain)
  if (keys.hunterApiKey && domain && !updates.email && !company.email) {
    const hunter = await findContactViaHunter(domain, keys.hunterApiKey);
    if (hunter?.email) { updates.email = hunter.email; results.push(`Email (Hunter): ${hunter.email}`); }
  }

  // 3. Clearbit (company description, industry, size)
  if (keys.clearbitApiKey && domain) {
    const clearbit = await enrichWithClearbit(domain, keys.clearbitApiKey);
    if (clearbit) {
      if (clearbit.description && !updates.notes) updates.notes = clearbit.description;
      if (clearbit.linkedinUrl) updates.linkedinUrl = clearbit.linkedinUrl;
      if (clearbit.phone && !updates.phone) { updates.phone = clearbit.phone; updates.whatsapp = clearbit.phone; }
      results.push("Clearbit: description + industry");
    }
  }

  // 4. Google Maps (phone number)
  if (keys.googleMapsApiKey && !updates.phone && !company.phone) {
    const phone = await findPhoneViaGoogleMaps(company.name, keys.googleMapsApiKey);
    if (phone) { updates.phone = phone; updates.whatsapp = phone; results.push(`Phone (Maps): ${phone}`); }
  }

  if (Object.keys(updates).length > 0) {
    await prisma.company.update({ where: { id: companyId }, data: updates });
  }

  return NextResponse.json({ enriched: results.length > 0, updates, results });
}

// Enrich all companies (batch)
export async function GET() {
  const companies = await prisma.company.findMany({
    where: {
      OR: [{ email: null }, { phone: null }],
      domain: { not: null, notIn: ["", null as unknown as string] },
    },
    take: 50,
    orderBy: { createdAt: "desc" },
  });

  const keys = await getKeys();
  if (!keys.hunterApiKey && !keys.apolloApiKey && !keys.clearbitApiKey) {
    return NextResponse.json({ error: "No API keys configured. Add them in Settings." }, { status: 400 });
  }

  const results = [];
  for (const company of companies) {
    const domain = company.domain || "";
    if (!domain) continue;
    const updates: Record<string, string | null> = {};

    if (keys.apolloApiKey) {
      const apollo = await enrichWithApollo(domain, keys.apolloApiKey);
      if (apollo?.email && !company.email) updates.email = apollo.email;
      if (apollo?.phone && !company.phone) { updates.phone = apollo.phone; updates.whatsapp = apollo.phone; }
      if (apollo?.description && !company.notes) updates.notes = apollo.description;
    }

    if (keys.hunterApiKey && !updates.email && !company.email) {
      const hunter = await findContactViaHunter(domain, keys.hunterApiKey);
      if (hunter?.email) updates.email = hunter.email;
    }

    if (keys.googleMapsApiKey && !updates.phone && !company.phone) {
      const phone = await findPhoneViaGoogleMaps(company.name, keys.googleMapsApiKey);
      if (phone) { updates.phone = phone; updates.whatsapp = phone; }
    }

    if (Object.keys(updates).length > 0) {
      await prisma.company.update({ where: { id: company.id }, data: updates });
      results.push({ id: company.id, name: company.name, ...updates });
    }
  }

  return NextResponse.json({ enriched: results.length, results });
}
