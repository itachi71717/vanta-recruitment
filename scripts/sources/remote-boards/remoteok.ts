// RemoteOK public API: one call per tag (~100 jobs each), dedupe by id, extract contacts from descriptions.
import { checkpoint, printStats, wakeDB, prisma } from "../../lib/leads";
import { stateFile, getJson, harvestPosting, printTally } from "./common";

const TAGS = [
  "sales", "sdr", "bdr", "account-executive", "business-development", "customer-support", "customer-service",
  "support", "customer-success", "account-manager", "telemarketing", "inside-sales", "appointment-setter",
  "cold-calling", "closer", "lead-generation", "outbound", "non-tech", "sales-development", "b2b", "growth",
  "marketing", "saas", "executive", "manager", "ecommerce", "real-estate", "insurance", "finance", "crypto",
];

(async () => {
  await wakeDB();
  const cp = checkpoint(stateFile("remoteok"), { rokTags: [] as string[], rokIds: [] as string[] } as any);
  const doneT = new Set<string>(cp.state.rokTags || []);
  const doneIds = new Set<string>(cp.state.rokIds || []);
  const urls = ["https://remoteok.com/api", ...TAGS.map(t => `https://remoteok.com/api?tag=${t}`)];
  for (const u of urls) {
    if (doneT.has(u)) continue;
    const r = await getJson<any[]>(u, 4000);
    const jobs = (r.data || []).filter((j: any) => j && j.position && j.id);
    let fresh = 0;
    for (const j of jobs) {
      const id = String(j.id);
      if (doneIds.has(id)) continue;
      doneIds.add(id);
      fresh++;
      const res = await harvestPosting({
        source: "remoteok",
        company: j.company,
        title: j.position,
        jobUrl: j.url || `https://remoteok.com/remote-jobs/${j.slug || id}`,
        html: j.description || "",
        location: j.location || null,
        fallbackCountry: "US",
        externalId: `remoteok-${id}`,
      });
      if (!res.startsWith("not-target")) console.log(`  ${res.padEnd(12)} ${j.company} | ${j.position} | ${j.location || ""}`);
    }
    console.log(`tag ${u} status=${r.status} jobs=${jobs.length} fresh=${fresh}`);
    if (r.status === 403) {
      console.log("RemoteOK 403 — stopping (blocked)");
      break;
    }
    doneT.add(u);
    cp.state.rokTags = [...doneT];
    cp.state.rokIds = [...doneIds];
    cp.save();
  }
  printTally("remoteok");
  printStats("remote-boards/remoteok");
  await prisma.$disconnect();
})();
