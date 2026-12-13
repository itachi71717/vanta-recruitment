import { fetchPage, fetchJson, htmlToText, pickContacts, isTargetRole, sleep } from "../../lib/leads";
const fs = require("fs");
const SP = "C:/Users/Admin/AppData/Local/Temp/claude/s/843169364622/scratchpad";
(async () => {
  const p = await fetchPage("https://www.gumtree.com/jobs/uk/telesales");
  fs.writeFileSync(SP + "/gt-search.html", p.text);
  const links = [...new Set([...p.text.matchAll(/href="(\/p\/[^"]+)"/g)].map(m => m[1]))];
  console.log("gumtree links", links.length, links.slice(0, 5));
  let n = 0;
  for (const l of links.slice(0, 8)) {
    await sleep(800);
    const d = await fetchPage("https://www.gumtree.com" + l);
    if (n++ === 0) fs.writeFileSync(SP + "/gt-detail.html", d.text);
    const c = pickContacts(d.text, { fromJobPost: true, countryHint: "UK" });
    console.log(" gt", d.status, l.slice(0, 80), "| email", c.email, "phone", c.phone, "wa", c.whatsapp, "| rej", JSON.stringify(c.rejected).slice(0, 120));
  }
  // s1jobs
  const s = await fetchPage("https://www.s1jobs.com/jobs/?keywords=telesales");
  fs.writeFileSync(SP + "/s1-search.html", s.text);
  const sl = [...new Set([...s.text.matchAll(/href="([^"]*\/job\/[^"]+)"/g)].map(m => m[1]))];
  console.log("s1 links", sl.length, sl.slice(0, 5));
})();
