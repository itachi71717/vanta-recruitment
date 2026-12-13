// Diagnostic only (no DB writes): for WWR target posts, show emails pickContacts accepted but extraEmailOk rejected.
import { pickContacts, isTargetRole, htmlToText, findEmails } from "../../lib/leads";
import { getPage, decodeEntities, extraEmailOk } from "./common";

(async () => {
  const r = await getPage("https://weworkremotely.com/categories/remote-sales-and-marketing-jobs.rss", 1000);
  const items = [...r.text.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => m[1]);
  const counts: Record<string, number> = {};
  for (const x of items) {
    const t = decodeEntities((x.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "");
    const html = decodeEntities((x.match(/<description>([\s\S]*?)<\/description>/) || [])[1] || "");
    if (!isTargetRole(t, htmlToText(html))) continue;
    const c = pickContacts(html, { fromJobPost: true });
    const ctx = new Map(findEmails(html).map(h => [h.value, h.context]));
    for (const e of c.allEmails) {
      if (!extraEmailOk(e, ctx.get(e) || "")) {
        counts[e.split("@")[0]] = (counts[e.split("@")[0]] || 0) + 1;
        if (process.argv[2]) console.log(t, "|", e, "|", (ctx.get(e) || "").slice(0, 200));
      }
    }
  }
  console.log(JSON.stringify(counts));
})();
