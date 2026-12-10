export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function POST(req: NextRequest) {
  const { companyId, subject, message, toEmail } = await req.json();

  const resendKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.RESEND_FROM_EMAIL || "outreach@vantarecruitment.com";

  if (!resendKey) {
    return NextResponse.json(
      { error: "Resend API key not configured. Add RESEND_API_KEY to .env.local" },
      { status: 400 }
    );
  }

  if (!toEmail) {
    return NextResponse.json({ error: "No recipient email" }, { status: 400 });
  }

  // Send via Resend REST API (no SDK needed)
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: fromEmail,
      to: [toEmail],
      subject,
      text: message,
      html: message.replace(/\n/g, "<br/>").replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>"),
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    return NextResponse.json({ error: `Send failed: ${err}` }, { status: 500 });
  }

  // Log to outreach table
  await prisma.outreach.create({
    data: {
      companyId,
      type: "email",
      subject,
      message,
      status: "sent",
      sentAt: new Date(),
      followUpAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000), // follow up in 3 days
    },
  });

  await prisma.company.update({
    where: { id: companyId },
    data: { status: "contacted" },
  });

  return NextResponse.json({ ok: true });
}
