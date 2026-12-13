import { fetchPage, fetchJson, htmlToText, pickContacts, isTargetRole } from "../../lib/leads";
const fs = require("fs");
const SP = "C:/Users/Admin/AppData/Local/Temp/claude/s/843169364622/scratchpad";
(async () => {
  const p = await fetchPage("https://www.jobs.service.gov.uk/jobs/search?keywords=telesales");
  fs.writeFileSync(SP + "/wh-search.html", p.text);
  const hrefs = [...new Set([...p.text.matchAll(/href="([^"]+)"/g)].map(m => m[1]))].filter(h => /job/i.test(h));
  console.log("wh search", p.status, p.url, p.text.length, hrefs.slice(0, 40));
  const t = htmlToText(p.text);
  console.log(t.slice(0, 1500));
})();
