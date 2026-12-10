export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET() {
  try {
    const s = await prisma.settings.findUnique({ where: { id: "singleton" } });
    return NextResponse.json(s || { data: {} });
  } catch {
    return NextResponse.json({ data: {} });
  }
}

export async function POST(req: NextRequest) {
  const data = await req.json();
  const s = await prisma.settings.upsert({
    where: { id: "singleton" },
    update: { data },
    create: { id: "singleton", data },
  });
  return NextResponse.json(s);
}
