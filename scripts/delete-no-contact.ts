/**
 * Deletes all companies that have no email, phone, or whatsapp.
 * We only want companies we can actually reach.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

async function main() {
  const before = await prisma.company.count();
  const withContact = await prisma.company.count({
    where: {
      OR: [
        { email: { not: null } },
        { phone: { not: null } },
        { whatsapp: { not: null } },
      ],
    },
  });

  console.log(`Total companies: ${before}`);
  console.log(`With contact: ${withContact}`);
  console.log(`Without contact (will delete): ${before - withContact}`);

  const deleted = await prisma.company.deleteMany({
    where: {
      email: null,
      phone: null,
      whatsapp: null,
    },
  });

  console.log(`\nDeleted ${deleted.count} companies with no contact info.`);
  console.log(`Remaining: ${await prisma.company.count()} companies (all have contact details)`);
  await prisma.$disconnect();
}

main().catch(console.error);
