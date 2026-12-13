// We Work Remotely: RSS feeds carry the full description + "Headquarters:" + "URL:". Job pages lock the
// apply link behind registration, so the RSS body is the posting text we extract contacts from.
import { checkpoint, printStats, wakeDB, prisma } from "../../lib/leads";
import { stateFile, getPage, harvestPosting, decodeEntities, printTally } from "./common";

const FEEDS = [
  "remote-sales-and-marketing-jobs",
  "remote-customer-support-jobs",
  "all-other-remote-jobs",
  "remote-management-and-finance-jobs",
  "remote-product-jobs",
];

function tag(x: string, t: string) {
  const m = x.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`));
  return (m ? m[1] : "").replace(/<!\[CDATA\[|\]\]>/g, "").trim();
}

(async () => {
  await wakeDB();
  const cp = checkpoint(stateFile("wwr"), { wwrDone: [] as string[] } as any);
  const done = new Set<string>(process.env.FORCE ? [] : cp.state.wwrDone || []);
  const seen = new Set<string>();
  const feeds = [...FEEDS.map(f => `https://weworkremotely.com/categories/${f}.rss`), "https://weworkremotely.com/remote-jobs.rss"];
  for (const feed of feeds) {
    const r = await getPage(feed, 1500);
    const items = [...r.text.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => m[1]);
    console.log(`feed ${feed} status=${r.status} items=${items.length}`);
    for (const x of items) {
      const link = decodeEntities(tag(x, "link")).replace(/\?utm_.*$/, "");
      if (!link || seen.has(link) || done.has(link)) continue;
      seen.add(link);
      const fullTitle = decodeEntities(tag(x, "title"));
      const i = fullTitle.indexOf(": ");
      if (i < 1) continue;
      const company = fullTitle.slice(0, i).trim();
      const title = fullTitle.slice(i + 2).trim();
      const html = decodeEntities(tag(x, "description"));
      const hq = (html.match(/Headquarters:\s*<\/strong>\s*([^<]+)/i) || [])[1] || "";
      const site = (html.match(/URL:\s*<\/strong>\s*<a href="([^"]+)"/i) || [])[1] || null;
      const region = tag(x, "region");
      const country = tag(x, "country");
      const state = tag(x, "state");
      const res = await harvestPosting({
        source: "weworkremotely",
        company,
        title,
        jobUrl: link,
        html,
        hq: hq || [state, country].filter(Boolean).join(", "),
        region,
        location: region === "Anywhere in the World" ? null : region,
        website: site,
        fallbackCountry: "US",
      });
      if (!res.startsWith("not-target")) console.log(`  ${res.padEnd(12)} ${company} | ${title}`);
      done.add(link);
    }
    cp.state.wwrDone = [...done];
    cp.save();
  }
  printTally("wwr");
  printStats("remote-boards/wwr");
  await prisma.$disconnect();
})();
