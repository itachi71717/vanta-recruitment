import { prisma, RUN_START } from "../../lib/leads";
(async () => {
  const old = await prisma.company.findMany({ where: { createdAt: { lt: RUN_START }, email: { not: null } }, select: { name: true, email: true, notes: true, source: true, domain: true } });
  const hiringAt = old.filter(c => c.email!.toLowerCase().startsWith("hiring@"));
  const guessedNotes = old.filter(c => /Try these|Guessed \(|Name guesses/i.test(c.notes || ""));
  const hiringAtWithTry = hiringAt.filter(c => /Try these|Guessed/i.test(c.notes || ""));
  console.log(`old with email: ${old.length}; hiring@: ${hiringAt.length}; notes show guessing: ${guessedNotes.length}; hiring@ AND guess notes: ${hiringAtWithTry.length}`);
  console.log("hiring@ samples:", JSON.stringify(hiringAt.slice(0, 6).map(c => [c.name, c.email, c.source, (c.notes || "").slice(0, 120)])));
  const local: Record<string, number> = {};
  for (const c of old) { const l = c.email!.split("@")[0].toLowerCase(); local[l] = (local[l] || 0) + 1; }
  console.log("top local parts:", JSON.stringify(Object.entries(local).sort((a, b) => b[1] - a[1]).slice(0, 15)));
  await prisma.$disconnect();
})();
