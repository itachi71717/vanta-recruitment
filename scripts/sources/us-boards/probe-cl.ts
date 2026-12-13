// Probe Craigslist: decode sapi search JSON and fetch a few posting pages to look for contacts. No DB writes.
import { fetchPage, fetchJson, htmlToText, pickContacts, isTargetRole, sleep } from "../../lib/leads";

async function main() {
  const areaId = process.argv[2] || "3";
  const cat = process.argv[3] || "sls";
  const n = Number(process.argv[4] || 12);
  const r = await fetchJson<any>(`https://sapi.craigslist.org/web/v8/postings/search/full?batch=${areaId}-0-360-0-0&cc=US&lang=en&searchPath=${cat}`);
  const dd = r.data.data;
  const dec = dd.decode;
  const items = dd.items.map((it: any[]) => {
    const pid = dec.minPostingId + it[0];
    const loc = String(it[4]).split("~")[0].split(":")[0];
    const L = dec.locations[Number(loc)] || [];
    const host = L[1] || dd.location.url.split(".")[0];
    const sub = L[2];
    const tag = (k: number) => (it.find((x: any) => Array.isArray(x) && x[0] === k) || [])[1];
    const slug = tag(6);
    const title = it[it.length - 1];
    const url = `https://${host}.craigslist.org/${sub ? sub + "/" : ""}${cat}/d/${slug}/${pid}.html`;
    return { pid, title, employer: tag(8), jobTitle: tag(12), comp: tag(7), url };
  });
  console.log("items", items.length, "total", dd.totalResultCount);
  const targets = items.filter((i: any) => isTargetRole(i.title + " " + (i.jobTitle || ""), ""));
  console.log("target", targets.length);
  let withC = 0;
  for (const it of items.slice(0, n)) {
    const p = await fetchPage(it.url);
    const body = p.text.match(/<section id="postingbody">([\s\S]*?)<\/section>/)?.[1] || "";
    const attrs = p.text.match(/<div class="attrgroup">([\s\S]*?)<\/div>/g)?.map(htmlToText).join(" | ") || "";
    const c = pickContacts(body, { fromJobPost: true, countryHint: "US" });
    const showContact = /show contact info|class="show-contact"/i.test(p.text);
    const has = c.email || c.whatsapp || c.phone;
    if (has) withC++;
    console.log(`${p.status} ${it.employer || "-"} | ${it.title.slice(0, 60)} | body=${body.length} showContact=${showContact} | ${c.email || ""} ${c.whatsapp || ""} ${c.phone || ""} rej=${JSON.stringify(c.rejected.slice(0, 2))}`);
    if (has) console.log("    ev:", (c.emailEvidence || c.whatsappEvidence || c.phoneEvidence).slice(0, 200));
    if (!body.length) console.log("    url", it.url, p.url, p.text.slice(0, 200));
    await sleep(800);
  }
  console.log("withContact", withC, "of", Math.min(n, items.length));
}
main();
