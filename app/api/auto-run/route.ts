export const dynamic = "force-dynamic";
// Auto-run: imports all companies then enriches contact info in one shot
import { NextResponse } from "next/server";
import { searchAllBoards, extractDomain, SALES_KEYWORDS } from "@/lib/jobBoards";
import { prisma } from "@/lib/prisma";
import { enrichWithApollo, enrichWithClearbit, findPhoneViaGoogleMaps } from "@/lib/enrichment";
import { findContactViaHunter } from "@/lib/jobBoards";
import { scrapeContactFromWebsite, guessEmails } from "@/lib/scrapeContact";

const ALL_KEYWORDS = [
  ...SALES_KEYWORDS,
  "outbound caller",
  "sales caller",
  "appointment scheduler",
  "b2b sales",
  "real estate cold calling",
  "solar appointment setter",
  "insurance appointment setter",
  "mortgage caller",
  "recruitment caller",
  "tech sales SDR",
  "SaaS sales development",
  "outbound prospecting",
  "remote sales rep",
  "account executive remote",
  "virtual sales",
  "phone closer",
  "high ticket sales",
  "commission sales remote",
  "b2b cold email",
];

async function getKeys() {
  try {
    const s = await prisma.settings.findUnique({ where: { id: "singleton" } });
    return (s?.data as Record<string, string>) || {};
  } catch {
    return {};
  }
}

export async function POST() {
  const keys = await getKeys();
  let imported = 0;
  let enriched = 0;

  // Phase 1: Import from all 6 job boards across all keywords
  for (const keyword of ALL_KEYWORDS) {
    try {
      const jobs = await searchAllBoards(keyword);
      for (const job of jobs) {
        if (!job.company?.trim()) continue;
        const domain = job.companyDomain || extractDomain(job.companyUrl || "");
        const name = job.company.trim();

        const existing = await prisma.company.findFirst({
          where: {
            OR: [
              { name: { equals: name, mode: "insensitive" } },
              ...(domain ? [{ domain: { equals: domain, mode: "insensitive" as const } }] : []),
            ],
          },
        });

        let companyId: string;

        if (existing) {
          companyId = existing.id;
          const up: Record<string, string> = {};
          if (!existing.domain && domain) up.domain = domain;
          if (!existing.website && job.companyUrl) up.website = job.companyUrl;
          if (!existing.sourceUrl && job.applyUrl) up.sourceUrl = job.applyUrl;
          if (Object.keys(up).length) await prisma.company.update({ where: { id: companyId }, data: up });
        } else {
          const c = await prisma.company.create({
            data: {
              name,
              domain: domain || null,
              website: job.companyUrl || null,
              country: job.country || "US",
              source: job.source,
              sourceUrl: job.applyUrl || null,
              status: "new",
              tags: job.tags || [],
            },
          });
          companyId = c.id;
          imported++;
        }

        // Store job with salary
        if (job.applyUrl) {
          const existingJob = await prisma.job.findFirst({ where: { externalId: job.id } });
          if (!existingJob) {
            await prisma.job.create({
              data: {
                title: job.title,
                description: job.description,
                salary: job.salary,
                salaryMin: job.salaryMin,
                salaryMax: job.salaryMax,
                currency: job.currency || "USD",
                country: job.country || "US",
                remote: true,
                source: job.source,
                sourceUrl: job.applyUrl,
                externalId: job.id,
                companyId,
                status: "active",
              },
            }).catch(() => {});
          }
        }
      }
    } catch {
      // continue with next keyword
    }
  }

  // Phase 2: Enrich ALL companies that have no email — scrape websites (free, no API key)
  const toEnrich = await prisma.company.findMany({
    where: {
      OR: [{ email: null }, { phone: null }],
      domain: { not: null, notIn: [""] },
    },
    take: 500,
  });

  for (const company of toEnrich) {
    const domain = company.domain || "";
    if (!domain) continue;
    const up: Record<string, string | null> = {};

    // Paid APIs first (if keys set)
    if (keys.apolloApiKey) {
      const a = await enrichWithApollo(domain, keys.apolloApiKey);
      if (a?.email && !company.email) up.email = a.email;
      if (a?.phone && !company.phone) { up.phone = a.phone; up.whatsapp = a.phone; }
      if (a?.description && !company.notes) up.notes = a.description;
    }
    if (keys.hunterApiKey && !up.email && !company.email) {
      const h = await findContactViaHunter(domain, keys.hunterApiKey);
      if (h?.email) up.email = h.email;
    }

    // FREE: scrape website
    if (!up.email && !company.email) {
      const s = await scrapeContactFromWebsite(domain);
      if (s.email) up.email = s.email;
      if (s.phone && !up.phone && !company.phone) { up.phone = s.phone; up.whatsapp = s.phone; }
    }

    // FREE: guess email patterns
    if (!up.email && !company.email) {
      const guessed = guessEmails(domain);
      const existing = company.notes || "";
      if (!existing.includes("try:")) {
        up.notes = (existing ? existing + " | " : "") + `try: ${guessed.slice(0, 3).join(", ")}`;
      }
    }

    if (keys.googleMapsApiKey && !up.phone && !company.phone) {
      const ph = await findPhoneViaGoogleMaps(company.name, keys.googleMapsApiKey);
      if (ph) { up.phone = ph; up.whatsapp = ph; }
    }

    if (keys.clearbitApiKey && domain) {
      const cb = await enrichWithClearbit(domain, keys.clearbitApiKey);
      if (cb?.description && !up.notes && !company.notes) up.notes = cb.description;
      if (cb?.linkedinUrl) up.linkedinUrl = cb.linkedinUrl;
      if (cb?.phone && !up.phone) { up.phone = cb.phone; up.whatsapp = cb.phone; }
    }

    if (Object.keys(up).length > 0) {
      await prisma.company.update({ where: { id: company.id }, data: up });
      enriched++;
    }
  }

  const total = await prisma.company.count();
  const withEmail = await prisma.company.count({ where: { email: { not: null } } });
  const withPhone = await prisma.company.count({ where: { phone: { not: null } } });

  return NextResponse.json({
    imported,
    enriched,
    total,
    withEmail,
    withPhone,
    message: `Done. ${total} total companies, ${withEmail} with email, ${withPhone} with phone.`,
  });
}

export async function GET() {
  const total = await prisma.company.count();
  const withEmail = await prisma.company.count({ where: { email: { not: null } } });
  const withPhone = await prisma.company.count({ where: { phone: { not: null } } });
  const withDomain = await prisma.company.count({ where: { domain: { not: null } } });
  return NextResponse.json({ total, withEmail, withPhone, withDomain });
}
