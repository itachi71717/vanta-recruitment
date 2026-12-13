// HN "Who is hiring?" threads (via Algolia): top-level comments that advertise sales / SDR / AE / support roles
// and publish an application email in the post.
import { checkpoint, printStats, wakeDB, prisma } from "../../lib/leads";
import { stateFile, getJson, harvestPosting, printTally, htmlToText } from "./common";

const MONTHS = Number(process.env.HN_MONTHS || 6);
const ROLE_LINE =
  /(account executive|\bAEs?\b|\bSDRs?\b|\bBDRs?\b|sales development|business development (?:rep|representative|manager|associate)|inside sales|sales (?:rep|representative|associate|manager|lead|director|executive|consultant|specialist|hire|role|position|team lead)s?|head of sales|founding (?:sales|AE|account executive|GTM)|(?:customer|client) (?:support|success|service) (?:rep|representative|specialist|agent|associate|manager|lead)s?|support (?:specialist|agent|representative)s?|appointment sett|cold call|telemarket|\bclosers?\b|account managers?|sales\b)/i;

(async () => {
  await wakeDB();
  const cp = checkpoint(stateFile("hn"), { hnThreads: [] as string[] } as any);
  const doneT = new Set<string>(cp.state.hnThreads || []);
  const s = await getJson<any>("https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=40", 1000);
  const threads = (s.data?.hits || []).filter((h: any) => /who is hiring/i.test(h.title)).slice(0, MONTHS);
  for (const t of threads) {
    if (doneT.has(t.objectID)) continue;
    const r = await getJson<any>(`https://hn.algolia.com/api/v1/items/${t.objectID}`, 1500);
    const kids: any[] = r.data?.children || [];
    let roleHits = 0;
    for (const c of kids) {
      if (!c?.text) continue;
      const text = htmlToText(c.text);
      const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
      const first = lines[0] || "";
      if (!first.includes("|")) continue;
      let title = ROLE_LINE.test(first) ? first : lines.find(l => l.length <= 220 && ROLE_LINE.test(l)) || "";
      if (!title) continue;
      roleHits++;
      title = title.slice(0, 200);
      const company = first.split("|")[0].replace(/\((?:YC|yc)[^)]*\)/g, "").replace(/\s+/g, " ").trim();
      if (!company || company.length > 60) continue;
      const res = await harvestPosting({
        source: "hn-whoishiring",
        company,
        title,
        jobUrl: `https://news.ycombinator.com/item?id=${c.id}`,
        html: c.text,
        location: first,
        fallbackCountry: "US",
        externalId: `hn-${c.id}`,
        skipLangCheck: true,
      });
      if (!res.startsWith("not-target")) console.log(`  ${res.padEnd(12)} ${company} | ${title.slice(0, 90)}`);
    }
    console.log(`thread ${t.objectID} ${t.title} status=${r.status} comments=${kids.length} roleHits=${roleHits}`);
    doneT.add(t.objectID);
    cp.state.hnThreads = [...doneT];
    cp.save();
  }
  printTally("hn");
  printStats("remote-boards/hn");
  await prisma.$disconnect();
})();
