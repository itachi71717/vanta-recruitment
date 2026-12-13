// Read-only: compact view of baseline rows that still hold their pre-existing email.
import fs from "fs";
import { prisma, db, findEmails, judgeEmail } from "../../lib/leads";
(async () => {
  const base: any[] = JSON.parse(fs.readFileSync("scripts/sources/audit-old/old-with-email.json", "utf8"));
  const cur = await db(() => prisma.company.findMany({ where: { id: { in: base.map(b => b.id) } }, include: { jobs: { select: { sourceUrl: true, description: true } } } }));
  const curById = new Map(cur.map(c => [c.id, c]));
  for (const b of base) {
    const c = curById.get(b.id)!;
    if (!c.email || c.email !== b.email) continue;
    const e = c.email.toLowerCase();
    const v = judgeEmail(e, { fromJobPost: false });
    let stored = "";
    for (const j of c.jobs) {
      const h = findEmails(j.description || "").find(x => x.value === e);
      if (h) { stored = `STORED[${judgeEmail(e, { fromJobPost: true, context: h.context }).kind}]: ${h.context.slice(0, 160)}`; break; }
    }
    const guessSeg = (b.notes || "").split(" | ").filter((s: string) => /^(Try these|Try|try|Guessed|Name guesses|Team|Website DMs|DMs|Google)\b/.test(s) && s.toLowerCase().includes(e));
    console.log(`${c.name.slice(0, 26).padEnd(26)} ${e.padEnd(40)} dom=${(c.domain || "").padEnd(22)} judge=${v.ok ? "ok" : v.reason} ${guessSeg.length ? "GUESS-NOTE" : ""} src=${c.source} jobs=${c.jobs.length}${stored ? "\n     " + stored : ""}`);
  }
  await prisma.$disconnect();
})();
