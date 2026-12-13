import { fetchPage, fetchJson, htmlToText, pickContacts, isTargetRole } from "../../lib/leads";
const fs = require("fs");
const SP = "C:/Users/Admin/AppData/Local/Temp/claude/s/843169364622/scratchpad";
(async () => {
  for (const id of ["6aff0fc7ba6abc4abb1f85c5", "6ad96f8bdb83631b471f7377", "6af68dd457f727c85b73842a"]) {
    const d = await fetchPage("https://www.jobs.service.gov.uk/jobs/" + id);
    const applyHrefs = [...d.text.matchAll(/href="(\/jobs\/[0-9a-f]{24}\/apply[^"]*)"/g)].map(m => m[1].replace(/&amp;/g, "&"));
    const ext = [...d.text.matchAll(/href="(https?:\/\/[^"]+)"[^>]*>[^<]*Apply/gi)].map(m => m[1]);
    console.log(id, "apply hrefs", [...new Set(applyHrefs)], ext);
    for (const a of [...new Set(applyHrefs)].slice(0, 1)) {
      const p = await fetchPage("https://www.jobs.service.gov.uk" + a);
      fs.writeFileSync(SP + `/wh-apply-${id}.html`, p.text);
      const c = pickContacts(p.text, { fromJobPost: true, countryHint: "UK" });
      const m = p.text.match(/<main[\s\S]*<\/main>/);
      console.log("  apply page", p.status, p.url, "email", c.email, c.allEmails, "phone", c.phone);
      console.log("  ", htmlToText(m ? m[0] : p.text).slice(0, 800).replace(/\n/g, " | "));
    }
  }
})();
