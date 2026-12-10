export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const applications = await prisma.application.findMany({
    include: {
      candidate: { select: { id: true, name: true, email: true, videoUrl: true, rating: true } },
      job: {
        select: {
          id: true,
          title: true,
          salary: true,
          company: { select: { id: true, name: true, country: true } },
        },
      },
    },
    orderBy: { submittedAt: "desc" },
  });
  return NextResponse.json(applications);
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const application = await prisma.application.create({ data: body });
  return NextResponse.json(application, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const body = await req.json();
  const { id, ...data } = body;
  if (data.status === "placed") data.placedAt = new Date();
  const application = await prisma.application.update({ where: { id }, data });
  // If placed, mark candidate
  if (data.status === "placed") {
    await prisma.candidate.update({
      where: { id: application.candidateId },
      data: { status: "placed" },
    });
  }
  return NextResponse.json(application);
}
