import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

async function main() {
  const total = await prisma.company.count();
  const withEmail = await prisma.company.count({ where: { email: { not: null } } });
  const withDomain = await prisma.company.count({ where: { domain: { not: null } } });

  const bySource = await prisma.company.groupBy({
    by: ["source"],
    _count: { id: true },
    orderBy: { _count: { id: "desc" } },
  });

  const withRealUrls = await prisma.company.count({
    where: {
      email: null,
      sourceUrl: { not: null },
      NOT: { sourceUrl: { contains: "adzuna" } },
    },
  });

  console.log(`Total companies: ${total}`);
  console.log(`With email: ${withEmail}`);
  console.log(`With domain: ${withDomain}`);
  console.log(`Without email but with scrapable URL (non-Adzuna): ${withRealUrls}`);
  console.log(`\nBy source:`);
  for (const s of bySource) {
    console.log(`  ${s.source || "null"}: ${s._count.id}`);
  }

  // Sample 10 companies with real non-Adzuna URLs
  const samples = await prisma.company.findMany({
    where: {
      email: null,
      sourceUrl: { not: null },
      NOT: { sourceUrl: { contains: "adzuna" } },
    },
    select: { name: true, source: true, sourceUrl: true, domain: true },
    take: 10,
  });
  console.log("\nSample companies with scrapable URLs:");
  for (const s of samples) {
    console.log(`  ${s.name} | ${s.source} | ${s.sourceUrl?.substring(0, 80)}`);
  }

  await prisma.$disconnect();
}
main().catch(console.error);
