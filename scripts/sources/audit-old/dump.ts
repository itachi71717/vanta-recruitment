// Read-only: dump pre-existing companies (createdAt < RUN_START) that have an email, for the audit.
// Usage: npx tsx scripts/sources/audit-old/dump.ts
import fs from "fs";
import path from "path";
import { prisma, RUN_START, RUN_TAG, db } from "../../lib/leads";

(async () => {
  const total = await db(() => prisma.company.count());
  const old = await db(() => prisma.company.count({ where: { createdAt: { lt: RUN_START } } }));
  const rows = await db(() =>
    prisma.company.findMany({
      where: { createdAt: { lt: RUN_START }, email: { not: null } },
      select: {
        id: true, name: true, domain: true, website: true, country: true, email: true, source: true, sourceUrl: true,
        notes: true, tags: true, createdAt: true, updatedAt: true,
        jobs: { select: { title: true, sourceUrl: true, source: true, description: true }, orderBy: { createdAt: "asc" } },
      },
      orderBy: { createdAt: "asc" },
    }),
  );
  const out = path.join("scripts", "sources", "audit-old", "old-with-email.json");
  fs.writeFileSync(out, JSON.stringify(rows, null, 1));
  console.log(`RUN_START=${RUN_START.toISOString()} RUN_TAG=${RUN_TAG}`);
  console.log(`total=${total} old=${old} oldWithEmail=${rows.length} -> ${out}`);
  const addedThisRun = rows.filter(r => r.tags.some(t => t.startsWith(`added:${RUN_TAG}:email`)));
  console.log(`old rows whose email was added this run: ${addedThisRun.length}`);
  const bySource: Record<string, number> = {};
  for (const r of rows) bySource[r.source || "?"] = (bySource[r.source || "?"] || 0) + 1;
  console.log("by source:", JSON.stringify(bySource));
  const byLocal: Record<string, number> = {};
  for (const r of rows) {
    const l = r.email!.split("@")[0].toLowerCase();
    byLocal[l] = (byLocal[l] || 0) + 1;
  }
  console.log("top locals:", JSON.stringify(Object.entries(byLocal).sort((a, b) => b[1] - a[1]).slice(0, 40)));
  await prisma.$disconnect();
})();
