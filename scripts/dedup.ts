import { PrismaClient } from "@prisma/client";
const p = new PrismaClient();
async function main() {
  // Find all companies grouped by name
  const all = await p.company.findMany({ select: { id: true, name: true, email: true, phone: true }, orderBy: { createdAt: "asc" } });
  const byName = new Map<string, typeof all>();
  for (const c of all) {
    if (!byName.has(c.name)) byName.set(c.name, []);
    byName.get(c.name)!.push(c);
  }

  let deleted = 0;
  for (const [name, dupes] of byName) {
    if (dupes.length <= 1) continue;
    // Keep the one with the best email, delete the rest
    const best = dupes.find(d => d.email) || dupes[0];
    const toDelete = dupes.filter(d => d.id !== best.id).map(d => d.id);
    await p.company.deleteMany({ where: { id: { in: toDelete } } });
    deleted += toDelete.length;
    console.log(`  Merged ${name}: kept 1, deleted ${toDelete.length}`);
  }

  const total = await p.company.count();
  console.log(`\nDeleted ${deleted} duplicates. Remaining: ${total}`);
}
main().catch(console.error).finally(() => p.$disconnect());
