export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status");
  const q = searchParams.get("q");

  const candidates = await prisma.candidate.findMany({
    where: {
      ...(status && { status }),
      ...(q && {
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { email: { contains: q, mode: "insensitive" } },
        ],
      }),
    },
    include: { _count: { select: { applications: true } } },
    orderBy: [{ rating: "desc" }, { createdAt: "desc" }],
  });

  return NextResponse.json(candidates);
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const candidate = await prisma.candidate.create({ data: body });
  return NextResponse.json(candidate, { status: 201 });
}
