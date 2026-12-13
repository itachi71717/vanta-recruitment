// Totals for the current run and the whole DB. Usage: npx tsx scripts/lib/lead-stats.ts
import { prisma, RUN_TAG, RUN_START, db } from "./leads";

(async () => {
  const withContact = { OR: [{ email: { not: null } }, { whatsapp: { not: null } }, { phone: { not: null } }] };
  const [total, contactable, withEmail, withWa, withPhone, createdRun] = await Promise.all([
    db(() => prisma.company.count()),
    db(() => prisma.company.count({ where: withContact })),
    db(() => prisma.company.count({ where: { email: { not: null } } })),
    db(() => prisma.company.count({ where: { whatsapp: { not: null } } })),
    db(() => prisma.company.count({ where: { phone: { not: null } } })),
    db(() => prisma.company.count({ where: { createdAt: { gte: RUN_START }, tags: { has: RUN_TAG } } })),
  ]);
  const runRows = await db(() => prisma.company.findMany({ where: { tags: { has: RUN_TAG } }, select: { tags: true, country: true } }));
  const byAgent: Record<string, number> = {};
  const byCountry: Record<string, number> = {};
  for (const r of runRows) {
    for (const t of r.tags) if (t.startsWith("agent:")) byAgent[t.slice(6)] = (byAgent[t.slice(6)] || 0) + 1;
    byCountry[r.country] = (byCountry[r.country] || 0) + 1;
  }
  console.log(JSON.stringify({ total, contactable, withEmail, withWhatsApp: withWa, withPhone, createdThisRun: createdRun, touchedThisRun: runRows.length, byAgent, byCountry }, null, 1));
  await prisma.$disconnect();
})();
