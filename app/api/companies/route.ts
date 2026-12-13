export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status");
  const country = searchParams.get("country");
  const q = searchParams.get("q");

  const limit = parseInt(searchParams.get("limit") || "500");
  const withContact = searchParams.get("withContact");

  const companies = await prisma.company.findMany({
    where: {
      ...(status && { status }),
      ...(country && { country }),
      // By default only show companies with contact info (email or phone)
      ...(withContact !== "false" && {
        OR: [
          { email: { not: null } },
          { phone: { not: null } },
          { whatsapp: { not: null } },
        ],
      }),
      ...(q && {
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { email: { contains: q, mode: "insensitive" } },
          { domain: { contains: q, mode: "insensitive" } },
          { notes: { contains: q, mode: "insensitive" } },
        ],
      }),
    },
    include: {
      _count: { select: { jobs: true, outreaches: true } },
      jobs: { select: { title: true, sourceUrl: true }, orderBy: { createdAt: "desc" }, take: 2 },
    },
    orderBy: { updatedAt: "desc" },
    take: limit,
  });

  return NextResponse.json(companies);
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const company = await prisma.company.create({ data: body });
  return NextResponse.json(company, { status: 201 });
}
