// Read-only: list rows this agent touched in the current run (for the final report).
import { prisma, RUN_TAG, db } from "../../lib/leads";

(async () => {
  const rows = await db(() =>
    prisma.company.findMany({
      where: { tags: { hasEvery: [RUN_TAG, "agent:linkedin"] } },
      select: { name: true, country: true, email: true, whatsapp: true, phone: true, sourceUrl: true, notes: true, tags: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
  );
  for (const r of rows) {
    const job = (r.notes || "").match(/hiring "([^"]*)" (\S+)/);
    const contact = (r.notes || "").match(/CONTACT: ([^|]+)/);
    console.log(JSON.stringify({ company: r.name, country: r.country, email: r.email, whatsapp: r.whatsapp, phone: r.phone, jobTitle: job?.[1], url: job?.[2] || r.sourceUrl, contact: contact?.[1]?.trim(), tags: r.tags.filter(t => t.startsWith("src:") || t.startsWith("added:")) }));
  }
  console.log(`total rows tagged agent:linkedin in ${RUN_TAG}: ${rows.length}`);
  await prisma.$disconnect();
})();
