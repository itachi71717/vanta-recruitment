import { fetchPage, sleep, htmlToText } from "../../lib/leads";
const RUA = "Mozilla/5.0 (compatible; lead-research/1.0)";
(async () => {
  const gap = Number(process.env.GAP || 4000);
  const urls = process.argv.slice(2);
  for (const u of urls) {
    const p = await fetchPage(u, { headers: { "User-Agent": RUA } });
    const title = (p.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "";
    const emails = (p.text.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) || []).length;
    console.log(p.status, p.text.length, "emails:", emails, u, "->", p.url === u ? "" : p.url, "| title:", title.trim().slice(0, 80), p.error || "");
    console.log("   ", p.text.slice(0, 300).replace(/\s+/g, " "));
    await sleep(gap);
  }
})();
