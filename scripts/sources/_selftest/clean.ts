import { prisma } from "../../lib/leads";
(async () => {
  const t = await prisma.company.findMany({ where: { name: "__selftest co__" }, select: { id: true, createdAt: true } });
  console.log("selftest rows:", JSON.stringify(t));
  for (const r of t) { await prisma.job.deleteMany({ where: { companyId: r.id } }); await prisma.company.delete({ where: { id: r.id } }); }
  const latest = await prisma.company.findMany({ orderBy: { createdAt: "desc" }, take: 3, select: { name: true, createdAt: true } });
  console.log("latest created:", JSON.stringify(latest));
  await prisma.$disconnect();
})();
