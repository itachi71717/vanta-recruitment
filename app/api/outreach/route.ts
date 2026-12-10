export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const companyId = searchParams.get("companyId");
  const status = searchParams.get("status");

  const outreaches = await prisma.outreach.findMany({
    where: {
      ...(companyId && { companyId }),
      ...(status && { status }),
    },
    include: { company: { select: { name: true, country: true, email: true } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  return NextResponse.json(outreaches);
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const outreach = await prisma.outreach.create({ data: body });

  // Update company status to "contacted"
  if (body.status === "sent") {
    await prisma.company.update({
      where: { id: body.companyId },
      data: { status: "contacted" },
    });
  }

  return NextResponse.json(outreach, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const body = await req.json();
  const { id, ...data } = body;
  const outreach = await prisma.outreach.update({ where: { id }, data });
  return NextResponse.json(outreach);
}
