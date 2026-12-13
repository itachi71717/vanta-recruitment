import { fetchPage, sleep, htmlToText } from "../../lib/leads";
const RUA = "Mozilla/5.0 (compatible; lead-research/1.0)";
(async () => {
  const urls = process.argv.slice(2);
  for (const u of urls) {
    for (const ua of [RUA, undefined]) {
      const p = await fetchPage(u, ua ? { headers: { "User-Agent": ua } } : {});
      const title = (p.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "";
      console.log(p.status, p.text.length, ua ? "botUA" : "chromeUA", u, "->", p.url, "| title:", title.trim().slice(0, 100));
      console.log("   ", htmlToText(p.text).slice(0, 400).replace(/\s+/g, " "));
      await sleep(1500);
    }
  }
})();
