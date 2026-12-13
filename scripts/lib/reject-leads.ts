// Reject leads that failed verification.
// Rows created in this run are deleted (with their jobs). Pre-existing rows only lose the contact
// fields this run added. Usage: npx tsx scripts/lib/reject-leads.ts --reason "why" <id> [<id> ...]
import { prisma, RUN_TAG, RUN_START, db } from "./leads";

const args = process.argv.slice(2);
const ri = args.indexOf("--reason");
const reason = ri >= 0 ? args[ri + 1] : "failed verification";
const ids = args.filter((a, i) => a !== "--reason" && i !== ri + 1);

(async () => {
  let deleted = 0;
  let reverted = 0;
  for (const id of ids) {
    const c = await db(() => prisma.company.findUnique({ where: { id } }));
    if (!c) continue;
    if (c.createdAt >= RUN_START && c.tags.includes(RUN_TAG)) {
      await db(() => prisma.outreach.deleteMany({ where: { companyId: id } }));
      await db(() => prisma.job.deleteMany({ where: { companyId: id } }));
      await db(() => prisma.company.delete({ where: { id } }));
      deleted++;
      console.log(`deleted ${c.name} (${c.email || c.whatsapp || c.phone})`);
    } else {
      const added = c.tags.filter(t => t.startsWith(`added:${RUN_TAG}:`)).map(t => t.split(":").pop() as string);
      const data: Record<string, unknown> = {};
      for (const f of added) if (["email", "whatsapp", "phone"].includes(f)) data[f] = null;
      data.tags = c.tags.filter(t => !t.startsWith(`added:${RUN_TAG}:`) && !t.startsWith("agent:"));
      data.notes = `${c.notes || ""} | [${RUN_TAG}] contact rejected: ${reason}`.slice(0, 9000);
      await db(() => prisma.company.update({ where: { id }, data }));
      reverted++;
      console.log(`reverted ${c.name} fields: ${added.join(",") || "none"}`);
    }
  }
  console.log(`rejected: deleted=${deleted} reverted=${reverted} reason="${reason}"`);
  await prisma.$disconnect();
})();
