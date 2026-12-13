import { fetchPage, htmlToText, pickContacts, sleep } from "../../lib/leads";
async function main() {
  const p = await fetchPage("https://geebo.com/jobs-online/search/?q=telemarketing");
  const links = [...new Set([...p.text.matchAll(/href="(https?:\/\/[a-z.]*geebo\.com\/jobs-online\/view\/[^"]+|\/jobs-online\/view\/[^"]+)"/g)].map(m => m[1]))];
  console.log("links", links.length, links.slice(0, 3));
  if (!links.length) console.log([...new Set([...p.text.matchAll(/href="([^"]+)"/g)].map(m => m[1]))].slice(20, 60).join("\n"));
  let wc = 0;
  for (const l of links.slice(0, 8)) {
    const u = l.startsWith("http") ? l : "https://geebo.com" + l;
    const d = await fetchPage(u);
    const c = pickContacts(d.text, { fromJobPost: true, countryHint: "US" });
    if (c.email || c.phone) wc++;
    const t = (d.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").trim().slice(0, 70);
    console.log(d.status, t, "|", c.email || "", c.phone || "", JSON.stringify(c.rejected.slice(0, 2)));
    await sleep(700);
  }
  console.log("wc", wc);
}
main();
