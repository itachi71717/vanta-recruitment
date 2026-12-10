#!/usr/bin/env ts-node
// Direct import script — run with: npx ts-node scripts/import-all.ts
// Hits 8 job boards in parallel per keyword, writes directly to Neon DB
import { searchAllBoards, extractDomain } from "../lib/jobBoards";
import { ALL_KEYWORDS } from "../lib/keywords";
import { prisma } from "../lib/prisma";
import { scrapeContactFromWebsite, guessEmails } from "../lib/scrapeContact";

async function importKeyword(keyword: string) {
  const jobs = await searchAllBoards(keyword);
  let imported = 0;
  let skipped = 0;

  for (const job of jobs) {
    if (!job.company?.trim()) { skipped++; continue; }
    const domain = job.companyDomain || extractDomain(job.companyUrl || "");

    try {
      const existing = await prisma.company.findFirst({ where: { name: job.company.trim() } });
      if (existing) {
        if (!existing.domain && domain) {
          await prisma.company.update({ where: { id: existing.id }, data: { domain, website: job.companyUrl || "" } });
        }
        skipped++;
      } else {
        await prisma.company.create({
          data: {
            name: job.company.trim(),
            domain,
            website: job.companyUrl || "",
            country: job.country || "US",
            source: job.source,
            sourceUrl: job.applyUrl || "",
            status: "new",
            tags: job.tags || [],
            notes: job.salary ? `Salary: ${job.salary}` : "",
          },
        });
        imported++;
      }
    } catch {
      skipped++;
    }
  }
  return { imported, skipped, total: jobs.length };
}

async function enrichBatch(offset: number, batchSize = 8) {
  const companies = await prisma.company.findMany({
    where: { OR: [{ email: null }, { phone: null }], domain: { not: null, notIn: [""] } },
    take: batchSize,
    skip: offset,
    orderBy: { createdAt: "desc" },
  });

  if (!companies.length) return { enriched: 0, done: true };

  const results = await Promise.allSettled(
    companies.map(async (c) => {
      const scraped = await scrapeContactFromWebsite(c.domain!);
      const up: Record<string, string | null> = {};
      if (scraped.email && !c.email) up.email = scraped.email;
      if (scraped.phone && !c.phone) { up.phone = scraped.phone; up.whatsapp = scraped.phone; }
      if (scraped.linkedinUrl && !c.linkedinUrl) up.linkedinUrl = scraped.linkedinUrl;

      // Decision maker notes
      if (scraped.decisionMakers.length > 0) {
        const dmNote = scraped.decisionMakers.slice(0, 3)
          .map(dm => `${dm.name} [${dm.title}] → ${dm.guessedEmails[0] || ""}`)
          .join(" | ");
        const existing = c.notes || "";
        up.notes = (existing ? `${existing} | ` : "") + `DMs: ${dmNote}`;
      }

      // Email guesses when nothing found
      if (!up.email && !c.email && c.domain) {
        const guessed = guessEmails(c.domain);
        const existing = up.notes || c.notes || "";
        if (!existing.includes("try:")) {
          up.notes = (existing ? `${existing} | ` : "") + `try: ${guessed.slice(0, 4).join(", ")}`;
        }
      }

      if (Object.keys(up).length > 0) {
        await prisma.company.update({ where: { id: c.id }, data: up });
      }
      return Object.keys(up).length > 0;
    })
  );

  const enriched = results.filter(r => r.status === "fulfilled" && r.value).length;
  return { enriched, done: false };
}

async function main() {
  console.log(`\n${"=".repeat(60)}`);
  console.log(`  VANTA RECRUITMENT — Full Auto Import & Enrich`);
  console.log(`${"=".repeat(60)}\n`);

  // PHASE 1: Import all keywords
  console.log(`📦 PHASE 1: Importing from 8 job boards (${ALL_KEYWORDS.length} keywords)\n`);
  let totalImported = 0;
  let totalSkipped = 0;

  for (let i = 0; i < ALL_KEYWORDS.length; i++) {
    const kw = ALL_KEYWORDS[i];
    process.stdout.write(`  [${String(i+1).padStart(2)}/${ALL_KEYWORDS.length}] "${kw}"... `);
    const r = await importKeyword(kw);
    totalImported += r.imported;
    totalSkipped += r.skipped;
    const dbCount = await prisma.company.count();
    console.log(`+${r.imported} new | ${r.total} jobs found | DB total: ${dbCount}`);
  }

  console.log(`\n✅ Import done: ${totalImported} imported, ${totalSkipped} skipped\n`);

  // PHASE 2: Enrich all companies (scrape websites for contacts + decision makers)
  const toEnrich = await prisma.company.count({
    where: { OR: [{ email: null }, { phone: null }], domain: { not: null, notIn: [""] } },
  });
  console.log(`📡 PHASE 2: Enriching contacts for ${toEnrich} companies (scraping websites)\n`);

  let totalEnriched = 0;
  let offset = 0;
  let batch = 0;

  while (true) {
    const r = await enrichBatch(offset, 8);
    totalEnriched += r.enriched;
    batch++;
    const remaining = await prisma.company.count({
      where: { OR: [{ email: null }, { phone: null }], domain: { not: null, notIn: [""] } },
    });
    if (batch % 5 === 0) {
      console.log(`  Batch ${batch} | enriched so far: ${totalEnriched} | remaining: ${remaining}`);
    }
    if (r.done || remaining === 0) break;
    offset += 8;
    if (offset > 10000) break; // safety
  }

  const finalStats = await prisma.company.aggregate({
    _count: { id: true },
  });
  const withEmail = await prisma.company.count({ where: { email: { not: null } } });
  const withPhone = await prisma.company.count({ where: { phone: { not: null } } });

  console.log(`\n${"=".repeat(60)}`);
  console.log(`  ✅ ALL DONE`);
  console.log(`  Total companies: ${finalStats._count.id}`);
  console.log(`  With email:      ${withEmail}`);
  console.log(`  With phone:      ${withPhone}`);
  console.log(`  Enriched:        ${totalEnriched}`);
  console.log(`${"=".repeat(60)}\n`);

  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
