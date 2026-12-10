export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { findContactViaHunter, extractDomain } from "@/lib/jobBoards";
import { prisma } from "@/lib/prisma";

export async function POST(req: NextRequest) {
  const { companyId, domain: inputDomain } = await req.json();
  const apiKey = process.env.HUNTER_API_KEY || "";

  let domain = inputDomain;

  if (companyId && !domain) {
    const company = await prisma.company.findUnique({ where: { id: companyId } });
    domain = company?.domain || extractDomain(company?.website || "");
  }

  if (!domain) {
    return NextResponse.json({ error: "No domain provided" }, { status: 400 });
  }

  if (!apiKey) {
    return NextResponse.json(
      { error: "Hunter.io API key not configured. Add HUNTER_API_KEY to .env.local" },
      { status: 400 }
    );
  }

  const contact = await findContactViaHunter(domain, apiKey);

  if (!contact) {
    return NextResponse.json({ error: "No email found for this domain" }, { status: 404 });
  }

  // Auto-save to company record
  if (companyId) {
    await prisma.company.update({
      where: { id: companyId },
      data: { email: contact.email },
    });
  }

  return NextResponse.json(contact);
}
