// Read-only: list companies tagged agent:ats-major with their evidence (for self-verification).
import { prisma, db } from "../../lib/leads";
(async () => {
  const rows = await db(() => prisma.company.findMany({ where: { tags: { has: "agent:ats-major" } }, orderBy: { createdAt: "asc" } }));
  console.log("rows", rows.length);
  const filt = process.argv[2] ? new RegExp(process.argv[2], "i") : null;
  for (const r of rows) {
    const line = `${r.name} [${r.country}] ${r.email || ""} ${r.whatsapp || ""} ${r.phone || ""} :: ${(r.notes || "").replace(/\s+/g, " ").slice(0, 600)}`;
    if (!filt || filt.test(line)) console.log("-", line);
  }
  await prisma.$disconnect();
})();
