// Diagnostic only (read-only): show the role evidence for HN leads saved by this agent.
import { prisma } from "../../lib/leads";
import { getJson, htmlToText } from "./common";

const STRICT =
  /(account executive|\bAEs?\b|\bSDRs?\b|\bBDRs?\b|sales development|business development (?:rep|representative|manager|associate)|inside sales|sales (?:rep|representative|associate|manager|lead|director|executive|consultant|specialist|agent)s?|head of sales|founding (?:sales|AE|account executive|GTM)|(?:customer|client) (?:support|service) (?:rep|representative|specialist|agent|associate)s?|appointment sett|cold call|telemarket|\bclosers?\b)/i;

(async () => {
  const jobs = await prisma.job.findMany({ where: { source: "hn-whoishiring", createdAt: { gte: new Date(Date.now() - 6 * 3600e3) } }, select: { sourceUrl: true, title: true, company: { select: { name: true, email: true, tags: true } } } });
  for (const j of jobs) {
    if (!j.company.tags.includes("agent:remote-boards")) continue;
    const id = (j.sourceUrl || "").split("id=")[1];
    const r = await getJson<any>(`https://hn.algolia.com/api/v1/items/${id}`, 300);
    const t = htmlToText(r.data?.text || "");
    const m = t.match(STRICT);
    console.log(`${j.company.name} | ${j.company.email} | strict=${m ? m[0] : "NONE"} | ${m ? t.slice(Math.max(0, m.index! - 60), m.index! + 60).replace(/\s+/g, " ") : ""}`);
  }
  await prisma.$disconnect();
})();
