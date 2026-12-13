import { fetchPage, fetchJson, htmlToText, pickContacts, isTargetRole } from "../../lib/leads";
const fs = require("fs");
const SP = "C:/Users/Admin/AppData/Local/Temp/claude/s/843169364622/scratchpad";
(async () => {
  const p = await fetchPage("https://www.jobs.service.gov.uk/jobs/search?keywords=telesales");
  const t = htmlToText(p.text);
  const i = t.search(/\d[\d,]* (?:jobs|results)/i);
  console.log("count text:", t.slice(Math.max(0, i - 50), i + 100));
  const ids = [...new Set([...p.text.matchAll(/href="\/jobs\/([0-9a-f]{24})"/g)].map(m => m[1]))];
  let k = 0;
  for (const id of ids.slice(0, 10)) {
    const u = "https://www.jobs.service.gov.uk/jobs/" + id;
    const d = await fetchPage(u);
    if (k++ === 0) fs.writeFileSync(SP + "/wh-detail.html", d.text);
    const c = pickContacts(d.text, { fromJobPost: true, countryHint: "UK" });
    const dt = htmlToText(d.text);
    const title = (d.text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1];
    console.log(id, d.status, htmlToText(title || "").slice(0, 60), "| email", c.email, "phone", c.phone, "wa", c.whatsapp, "| rej", JSON.stringify(c.rejected).slice(0, 150));
    const j = dt.search(/apply|how to/i);
  }
})();
