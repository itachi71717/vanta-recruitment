import { fetchPage, fetchJson, htmlToText, pickContacts, isTargetRole } from "../../lib/leads";
const REED = "Basic " + Buffer.from("559c831c-193f-4600-80c6-ab99c00974a7:").toString("base64");
(async () => {
  // DWP structure
  const p = await fetchPage("https://findajob.dwp.gov.uk/search?q=telesales&p=1");
  const links = [...p.text.matchAll(/href="([^"]*\/details\/\d+[^"]*)"/g)].map(m => m[1]);
  console.log("dwp final url", p.url, "detail links", links.length, links.slice(0, 5));
  const fs = require("fs"); fs.writeFileSync("C:/Users/Admin/AppData/Local/Temp/claude/s/843169364622/scratchpad/dwp-search.html", p.text);
  if (links[0]) {
    for (const l of links.slice(0, 6)) {
      const u = l.startsWith("http") ? l : "https://findajob.dwp.gov.uk" + l;
      const d = await fetchPage(u);
      const c = pickContacts(d.text, { fromJobPost: true, countryHint: "UK" });
      const t = htmlToText(d.text);
      console.log(" dwp detail", u, d.status, "email", c.email, "phone", c.phone, "wa", c.whatsapp, "rej", JSON.stringify(c.rejected).slice(0, 200));
      fs.writeFileSync("C:/Users/Admin/AppData/Local/Temp/claude/s/843169364622/scratchpad/dwp-detail.html", d.text);
    }
  }
  // Reed contact rate
  let n = 0, withC = 0;
  for (const kw of ["telesales", "appointment setter"]) {
    const s = await fetchJson(`https://www.reed.co.uk/api/1.0/search?keywords=${encodeURIComponent(kw)}&resultsToTake=100&resultsToSkip=0`, { headers: { Authorization: REED } });
    for (const r of (s.data?.results || []).slice(0, 40)) {
      const d = await fetchJson(`https://www.reed.co.uk/api/1.0/jobs/${r.jobId}`, { headers: { Authorization: REED } });
      n++;
      const desc = d.data?.jobDescription || "";
      const c = pickContacts(desc, { fromJobPost: true, countryHint: "UK" });
      if (c.email || c.phone || c.whatsapp) { withC++; console.log("  reed contact:", r.employerName, "|", r.jobTitle, "|", c.email, c.phone, c.whatsapp, "|", (c.emailEvidence || c.phoneEvidence).slice(0, 120)); }
      else if (c.rejected.length) console.log("  reed rejected:", r.employerName, JSON.stringify(c.rejected));
    }
  }
  console.log("reed sample", n, "with contact", withC);
})();
