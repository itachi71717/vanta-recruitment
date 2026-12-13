// Read-only: compare current pre-existing rows against the baseline snapshot (old-with-email.json).
import fs from "fs";
import { prisma, RUN_START, RUN_TAG, db } from "../../lib/leads";
(async () => {
  const base: any[] = JSON.parse(fs.readFileSync("scripts/sources/audit-old/old-with-email.json", "utf8"));
  const byId = new Map(base.map(r => [r.id, r]));
  const cur = await db(() => prisma.company.findMany({ where: { createdAt: { lt: RUN_START } }, select: { id: true, name: true, email: true, notes: true, tags: true, updatedAt: true } }));
  let same = 0, emailNulled = 0, emailChanged = 0, newEmail = 0, notesOnly = 0;
  for (const c of cur) {
    const b = byId.get(c.id);
    if (!b) { if (c.email) { newEmail++; console.log("NEW-EMAIL (not in baseline):", c.name, c.email, c.tags.filter(t => t.includes(RUN_TAG)).join(",")); } continue; }
    if (b.email && !c.email) emailNulled++;
    else if (b.email !== c.email) { emailChanged++; console.log("CHANGED:", c.name, b.email, "->", c.email); }
    else if ((b.notes || "") !== (c.notes || "")) notesOnly++;
    else same++;
  }
  const recent = cur.filter(c => c.updatedAt.toISOString() > "2026-12-11T22:49:00Z");
  console.log({ baseline: base.length, emailNulled, emailChanged, newEmail, notesOnly, same });
  for (const r of recent) console.log("recent:", r.updatedAt.toISOString(), r.name, r.email, "|", (r.notes || "").slice(-200));
  await prisma.$disconnect();
})();
