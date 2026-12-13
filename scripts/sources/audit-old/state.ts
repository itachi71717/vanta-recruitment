// Read-only: snapshot of markers on pre-existing rows, to detect concurrent writers.
// Usage: npx tsx scripts/sources/audit-old/state.ts
import { prisma, RUN_START, db } from "../../lib/leads";

(async () => {
  const rows = await db(() =>
    prisma.company.findMany({
      where: { createdAt: { lt: RUN_START } },
      select: { id: true, email: true, notes: true, updatedAt: true },
    }),
  );
  const n = (re: RegExp) => rows.filter(r => re.test(r.notes || "")).length;
  const latest = rows.map(r => r.updatedAt.toISOString()).sort().slice(-5);
  console.log(
    JSON.stringify({
      now: new Date().toISOString(),
      old: rows.length,
      withEmail: rows.filter(r => r.email).length,
      hiringAt: rows.filter(r => (r.email || "").toLowerCase().startsWith("hiring@")).length,
      oldParse: n(/old-parse:/),
      guessRemoved: n(/\[guess removed\]|\[guesses removed\]/),
      cleanupGuessed: n(/removed guessed email/),
      audit: n(/\[audit\]/),
      latestUpdates: latest,
    }),
  );
  await prisma.$disconnect();
})();
