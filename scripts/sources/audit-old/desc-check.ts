// Read-only: are stored job descriptions for baseline companies full postings or snippets?
import fs from "fs";
import { prisma, db } from "../../lib/leads";
(async () => {
  const base: any[] = JSON.parse(fs.readFileSync("scripts/sources/audit-old/old-with-email.json", "utf8"));
  const jobs = base.flatMap(b => b.jobs.map((j: any) => ({ src: j.source, len: (j.description || "").length, at: /@/.test(j.description || ""), url: j.sourceUrl })));
  const bySrc: Record<string, { n: number; max: number; avg: number; withAt: number }> = {};
  for (const j of jobs) {
    const s = (bySrc[j.src] ||= { n: 0, max: 0, avg: 0, withAt: 0 });
    s.n++; s.max = Math.max(s.max, j.len); s.avg += j.len; if (j.at) s.withAt++;
  }
  for (const s of Object.values(bySrc)) s.avg = Math.round(s.avg / s.n);
  console.log(bySrc);
  console.log("sample urls:", [...new Set(jobs.map(j => j.src))].map(s => jobs.find(j => j.src === s)!.url));
  await prisma.$disconnect();
})();
