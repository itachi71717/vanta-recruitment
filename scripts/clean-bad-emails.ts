/**
 * Removes generic/non-hiring emails — only keeps recruiting/talent/HR/people/careers emails
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const GENERIC_PREFIXES = [
  "support@", "info@", "hello@", "help@", "hi@", "contact@", "sales@",
  "partners@", "success@", "anfrage@", "kontakt@", "personal@", "ir@",
  "salesinquiry@", "help@", "partner@", "marketing@", "press@", "media@",
  "admin@", "office@", "general@", "enquiries@",
];

const HIRING_KEYWORDS = [
  "recruit", "talent", "hr@", "hiring", "people@", "careers@", "jobs@",
  "staffing", "workforce", "headhunt", "hr.", "h.r.", "talent.",
];

async function main() {
  const companies = await prisma.company.findMany({
    where: { email: { not: null } },
    select: { id: true, name: true, email: true },
  });

  console.log(`Found ${companies.length} companies with emails\n`);

  let cleared = 0;
  let kept = 0;

  for (const c of companies) {
    const email = c.email!.toLowerCase();
    const isHiring = HIRING_KEYWORDS.some((k) => email.includes(k));
    const isGeneric = GENERIC_PREFIXES.some((p) => email.startsWith(p));

    if (isHiring && !isGeneric) {
      console.log(`  KEPT: ${c.name.padEnd(35)} → ${c.email}`);
      kept++;
    } else {
      await prisma.company.update({ where: { id: c.id }, data: { email: null } });
      console.log(`  REMOVED: ${c.name.padEnd(32)} → ${c.email}`);
      cleared++;
    }
  }

  const withEmail = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\nRemoved ${cleared} generic emails`);
  console.log(`Kept ${kept} hiring-specific emails`);
  console.log(`Companies with valid email now: ${withEmail}`);

  await prisma.$disconnect();
}

main().catch(console.error);
