// Jobicy public API: sweep many tag / industry / geo combinations (max 100 per call), dedupe, extract contacts.
import { checkpoint, printStats, wakeDB, prisma } from "../../lib/leads";
import { stateFile, getJson, harvestPosting, printTally } from "./common";

const INDUSTRIES = ["seller", "marketing", "business", "supporting", "admin-support"];
const GEOS = ["", "usa", "uk", "australia", "canada", "anywhere", "new-zealand", "ireland"];
const TAGS = [
  "sales", "sdr", "bdr", "account executive", "business development", "customer support", "customer service",
  "appointment setter", "cold calling", "closer", "telemarketing", "inside sales", "lead generation", "outbound",
  "account manager", "customer success", "sales development", "call center", "high ticket", "setter",
  "sales representative", "phone", "sales manager", "inbound sales", "b2b sales", "saas sales", "partnerships",
];

function geoCountry(geo: string): string | null | "ANY" {
  const g = geo || "";
  if (/\bUSA\b|United States/i.test(g)) return "US";
  if (/\bUK\b|United Kingdom/i.test(g)) return "UK";
  if (/Australia/i.test(g)) return "AU";
  if (/Canada/i.test(g)) return "CA";
  if (/New Zealand/i.test(g)) return "NZ";
  if (/Ireland/i.test(g)) return "IE";
  if (/Anywhere|Worldwide/i.test(g) || !g.trim()) return "ANY";
  return null; // EMEA / LATAM / specific non-target countries
}

(async () => {
  await wakeDB();
  const cp = checkpoint(stateFile("jobicy"), { jobicyQueries: [] as string[], jobicyIds: [] as number[] } as any);
  const doneQ = new Set<string>(cp.state.jobicyQueries || []);
  const doneIds = new Set<number>(cp.state.jobicyIds || []);
  const queries: string[] = [];
  for (const ind of INDUSTRIES) for (const geo of GEOS) queries.push(`industry=${ind}${geo ? `&geo=${geo}` : ""}`);
  for (const t of TAGS) queries.push(`tag=${encodeURIComponent(t)}`);
  for (const t of ["sales", "customer support", "account executive", "sdr"]) for (const geo of ["usa", "uk", "australia", "canada"]) queries.push(`tag=${encodeURIComponent(t)}&geo=${geo}`);
  for (const q of queries) {
    if (doneQ.has(q)) continue;
    const r = await getJson<any>(`https://jobicy.com/api/v2/remote-jobs?count=100&${q}`, 2500);
    const jobs: any[] = r.data?.jobs || [];
    let fresh = 0;
    for (const j of jobs) {
      if (doneIds.has(j.id)) continue;
      doneIds.add(j.id);
      fresh++;
      const gc = geoCountry(j.jobGeo || "");
      if (gc === null) continue;
      const res = await harvestPosting({
        source: "jobicy",
        company: j.companyName,
        title: j.jobTitle,
        jobUrl: j.url,
        html: j.jobDescription || j.jobExcerpt || "",
        location: gc === "ANY" ? null : gc === "UK" ? "United Kingdom" : gc === "AU" ? "Australia" : gc === "CA" ? "Canada" : gc === "NZ" ? "New Zealand" : gc === "IE" ? "Ireland" : "United States",
        fallbackCountry: "US",
        externalId: `jobicy-${j.id}`,
      });
      if (!res.startsWith("not-target")) console.log(`  ${res.padEnd(12)} ${j.companyName} | ${j.jobTitle} | ${j.jobGeo}`);
    }
    console.log(`q ${q} status=${r.status} jobs=${jobs.length} fresh=${fresh}`);
    doneQ.add(q);
    cp.state.jobicyQueries = [...doneQ];
    cp.state.jobicyIds = [...doneIds];
    cp.save();
  }
  printTally("jobicy");
  printStats("remote-boards/jobicy");
  await prisma.$disconnect();
})();
