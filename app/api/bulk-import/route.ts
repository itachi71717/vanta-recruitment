export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { searchAllBoards, searchJobicy, searchRemoteOK, searchHimalayas, extractDomain, SALES_KEYWORDS } from "@/lib/jobBoards";
import { prisma } from "@/lib/prisma";

// Extra keywords for cold calling / appointment setting at massive scale
const ALL_KEYWORDS = [
  ...SALES_KEYWORDS,
  "outbound caller",
  "phone sales",
  "remote sales",
  "virtual assistant sales",
  "sales caller",
  "dialpad",
  "hubspot sales",
  "salesforce SDR",
  "outbound representative",
  "appointment scheduler",
  "b2b sales",
  "real estate caller",
  "solar appointment setter",
  "insurance appointment setter",
  "mortgage caller",
  "recruitment caller",
  "tech sales SDR",
  "SaaS sales development",
  "outbound prospecting",
];

export async function POST(req: NextRequest) {
  const { keywords: inputKeywords, limit = 20 } = await req.json().catch(() => ({}));
  const keywords: string[] = inputKeywords || ALL_KEYWORDS;

  let totalImported = 0;
  let totalSkipped = 0;
  const errors: string[] = [];

  for (const keyword of keywords.slice(0, limit)) {
    try {
      const jobs = await searchAllBoards(keyword);

      for (const job of jobs) {
        if (!job.company || job.company.trim() === "") continue;

        const domain = job.companyDomain || extractDomain(job.companyUrl || "");
        const name = job.company.trim();

        // Check if company already exists (by name or domain)
        const existing = await prisma.company.findFirst({
          where: {
            OR: [
              { name: { equals: name, mode: "insensitive" } },
              ...(domain ? [{ domain: { equals: domain, mode: "insensitive" as const } }] : []),
            ],
          },
        });

        if (existing) {
          totalSkipped++;
          // Update with more info if we have it
          const shouldUpdate: Record<string, string> = {};
          if (!existing.sourceUrl && job.applyUrl) shouldUpdate.sourceUrl = job.applyUrl;
          if (!existing.domain && domain) shouldUpdate.domain = domain;
          if (!existing.website && job.companyUrl) shouldUpdate.website = job.companyUrl;
          if (Object.keys(shouldUpdate).length > 0) {
            await prisma.company.update({ where: { id: existing.id }, data: shouldUpdate });
          }

          // Add the job listing
          if (job.applyUrl) {
            const existingJob = await prisma.job.findFirst({ where: { externalId: job.id } });
            if (!existingJob) await prisma.job.create({ data: {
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
                companyId: existing.id,
                status: "active",
              } }).catch(() => {});
          }
          continue;
        }

        // Create new company
        const company = await prisma.company.create({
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

        // Add job
        if (job.applyUrl) {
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
              companyId: company.id,
              status: "active",
            },
          }).catch(() => {});
        }

        totalImported++;
      }
    } catch (err: unknown) {
      errors.push(`${keyword}: ${err instanceof Error ? err.message : "unknown error"}`);
    }
  }

  return NextResponse.json({
    imported: totalImported,
    skipped: totalSkipped,
    keywords: keywords.slice(0, limit).length,
    errors: errors.slice(0, 5),
    message: `Imported ${totalImported} new companies, updated ${totalSkipped} existing.`,
  });
}

export async function GET() {
  return NextResponse.json({ keywords: ALL_KEYWORDS, total: ALL_KEYWORDS.length });
}
