export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const [companies, candidates, applications, outreaches] = await Promise.all([
    prisma.company.groupBy({ by: ["status"], _count: true }),
    prisma.candidate.groupBy({ by: ["status"], _count: true }),
    prisma.application.groupBy({ by: ["status"], _count: true }),
    prisma.outreach.count({ where: { status: "sent" } }),
  ]);

  const totalCompanies = companies.reduce((s, r) => s + r._count, 0);
  const contacted = companies.find((r) => r.status === "contacted")?._count || 0;
  const replied = companies.find((r) => r.status === "replied")?._count || 0;
  const deal = companies.find((r) => r.status === "deal")?._count || 0;

  const totalCandidates = candidates.reduce((s, r) => s + r._count, 0);
  const available = candidates.find((r) => r.status === "available")?._count || 0;
  const placed = candidates.find((r) => r.status === "placed")?._count || 0;

  const totalApplications = applications.reduce((s, r) => s + r._count, 0);
  const placedApps = applications.find((r) => r.status === "placed")?._count || 0;

  // Revenue from placed applications
  const revenue = await prisma.application.aggregate({
    where: { status: "placed" },
    _sum: { fee: true },
  });

  return NextResponse.json({
    companies: { total: totalCompanies, contacted, replied, deal },
    candidates: { total: totalCandidates, available, placed },
    applications: { total: totalApplications, placed: placedApps },
    outreaches,
    revenue: revenue._sum.fee || 0,
  });
}
