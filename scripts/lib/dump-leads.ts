// Dump leads saved/updated by one agent in this run, for verification.
// Usage: npx tsx scripts/lib/dump-leads.ts --agent <key> [--out <file>]
import fs from "fs";
import path from "path";
import { prisma, RUN_TAG, RUN_START, db } from "./leads";

const args = process.argv.slice(2);
const agent = args[args.indexOf("--agent") + 1];
if (!agent || args.indexOf("--agent") < 0) {
  console.error("usage: dump-leads.ts --agent <key> [--out file]");
  process.exit(1);
}
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : path.join("scripts", "sources", agent, "leads-dump.json");

(async () => {
  const rows = await db(() =>
    prisma.company.findMany({
      where: { tags: { has: `agent:${agent}` } },
      include: { jobs: { select: { title: true, sourceUrl: true }, orderBy: { createdAt: "desc" }, take: 3 } },
      orderBy: { createdAt: "asc" },
    }),
  );
  const leads = rows.map(r => ({
    id: r.id,
    createdThisRun: r.createdAt >= RUN_START,
    name: r.name,
    country: r.country,
    email: r.email,
    whatsapp: r.whatsapp,
    phone: r.phone,
    domain: r.domain,
    addedFields: r.tags.filter(t => t.startsWith(`added:${RUN_TAG}:`)).map(t => t.split(":").pop()),
    evidence: (r.notes || "").split(" | ").filter(s => s.includes(`[${RUN_TAG}]`) || s.startsWith("evidence:") || s.startsWith("contact found")).join(" | "),
    jobs: r.jobs,
  }));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(leads, null, 1));
  console.log(`dumped ${leads.length} leads for agent:${agent} -> ${out}`);
  await prisma.$disconnect();
})();
