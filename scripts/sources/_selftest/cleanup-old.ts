import { prisma, RUN_START, db, normalizePhone } from "../../lib/leads";
(async () => {
  const old = await db(() => prisma.company.findMany({ where: { createdAt: { lt: RUN_START } } }));
  let phoneWa = 0, emails = 0;
  const badEmails = new Set(["accommodations@upside.com", "accommodations@chargepoint.com", "quotes@creativeforce.com", "sales@gomotive.com", "hello@givzey.com"]);
  for (const c of old) {
    const data: any = {};
    const removed: string[] = [];
    if (c.phone || c.whatsapp) {
      removed.push(`unverified phone/WhatsApp ${[c.phone, c.whatsapp].filter((v, i, a) => v && a.indexOf(v) === i).join(" / ")}`);
      data.phone = null; data.whatsapp = null; phoneWa++;
    }
    if (c.email && badEmails.has(c.email.toLowerCase())) { removed.push(`non-hiring email ${c.email}`); data.email = null; emails++; }
    if (!removed.length) continue;
    data.notes = `${c.notes || ""} | [cleanup 2026-12-12] removed ${removed.join("; ")}`.replace(/^ \| /, "").slice(0, 9000);
    await db(() => prisma.company.update({ where: { id: c.id }, data }));
  }
  const contactable = await prisma.company.count({ where: { OR: [{ email: { not: null } }, { whatsapp: { not: null } }, { phone: { not: null } }] } });
  console.log(`cleaned phone/whatsapp on ${phoneWa} rows, removed ${emails} non-hiring emails; contactable now ${contactable}`);
  console.log("norm tests:", normalizePhone("+1 (512) 555-0143"), normalizePhone("0847214790"), normalizePhone("082 461 5590", "ZA"), normalizePhone("0412 816 335", "AU"), normalizePhone("07700 900461", "UK"));
  await prisma.$disconnect();
})();
