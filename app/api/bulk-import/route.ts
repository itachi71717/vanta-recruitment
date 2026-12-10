export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { searchAllBoards, extractDomain, SALES_KEYWORDS } from "@/lib/jobBoards";
import { prisma } from "@/lib/prisma";

export const ALL_KEYWORDS = [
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

// Process a SINGLE keyword — fast enough for serverless 10s limit
export async function POST(req: NextRequest) {
  const { keyword } = await req.json().catch(() => ({}));

  // If no keyword given, return the keyword list for the client to loop through
  if (!keyword) {
    return NextResponse.json({ keywords: ALL_KEYWORDS });
  }

  const jobs = await searchAllBoards(keyword);
  let imported = 0;
  let skipped = 0;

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

    if (existing) {
      skipped++;
      const up: Record<string, string> = {};
      if (!existing.sourceUrl && job.applyUrl) up.sourceUrl = job.applyUrl;
      if (!existing.domain && domain) up.domain = domain;
      if (!existing.website && job.companyUrl) up.website = job.companyUrl;
      if (Object.keys(up).length) await prisma.company.update({ where: { id: existing.id }, data: up });

      if (job.applyUrl) {
        const ej = await prisma.job.findFirst({ where: { externalId: job.id } });
        if (!ej) await prisma.job.create({ data: {
          title: job.title, description: job.description,
          salary: job.salary, salaryMin: job.salaryMin, salaryMax: job.salaryMax,
          currency: job.currency || "USD", country: job.country || "US",
          remote: true, source: job.source, sourceUrl: job.applyUrl,
          externalId: job.id, companyId: existing.id, status: "active",
        }}).catch(() => {});
      }
      continue;
    }

    const company = await prisma.company.create({
      data: {
        name, domain: domain || null, website: job.companyUrl || null,
        country: job.country || "US", source: job.source,
        sourceUrl: job.applyUrl || null, status: "new", tags: job.tags || [],
      },
    });

    if (job.applyUrl) {
      await prisma.job.create({ data: {
        title: job.title, description: job.description,
        salary: job.salary, salaryMin: job.salaryMin, salaryMax: job.salaryMax,
        currency: job.currency || "USD", country: job.country || "US",
        remote: true, source: job.source, sourceUrl: job.applyUrl,
        externalId: job.id, companyId: company.id, status: "active",
      }}).catch(() => {});
    }

    imported++;
  }

  const total = await prisma.company.count();
  return NextResponse.json({ keyword, imported, skipped, total, jobs: jobs.length });
}

export async function GET() {
  return NextResponse.json({ keywords: ALL_KEYWORDS, total: ALL_KEYWORDS.length });
}
