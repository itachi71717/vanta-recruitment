import { PrismaClient } from "@prisma/client";
const p = new PrismaClient();
async function main() {
  const [total, withEmail, withDomain] = await Promise.all([
    p.company.count(),
    p.company.count({ where: { email: { not: null } } }),
    p.company.count({ where: { domain: { not: null }, email: null } }),
  ]);
  console.log("Total:", total);
  console.log("With email:", withEmail);
  console.log("With domain but no email:", withDomain);
  const samples = await p.company.findMany({
    where: { domain: { not: null } },
    select: { name: true, domain: true, email: true },
    take: 5,
  });
  for (const s of samples) console.log(" ", s.name, "|", s.domain, "|", s.email);
}
main().catch(console.error).finally(() => p.$disconnect());
