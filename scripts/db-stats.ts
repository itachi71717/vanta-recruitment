import { PrismaClient } from "@prisma/client";
const p = new PrismaClient();
const [t, e, d, j] = await Promise.all([
  p.company.count(),
  p.company.count({ where: { email: { not: null } } }),
  p.company.count({ where: { domain: { not: null } } }),
  p.jobListing.count(),
]);
console.log(`Companies: ${t} | With email: ${e} | With domain: ${d} | Jobs: ${j}`);
await p.$disconnect();
