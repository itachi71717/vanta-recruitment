import { fetchPage, fetchJson, htmlToText, pickContacts, isTargetRole, sleep } from "../../lib/leads";
const fs = require("fs");
const REED = "Basic " + Buffer.from("559c831c-193f-4600-80c6-ab99c00974a7:").toString("base64");
(async () => {
  const st = JSON.parse(fs.readFileSync("scripts/sources/uk-boards/state.json", "utf8"));
  const ids: string[] = st.pendingB.slice(0, 16);
  let hits = 0;
  for (const id of ids) {
    await sleep(900);
    const d = await fetchPage("https://www.jobs.service.gov.uk/jobs/" + id);
    const main = (d.text.match(/<main[\s\S]*<\/main>/) || [d.text])[0];
    const c = pickContacts(main, { fromJobPost: true, countryHint: "UK" });
    if (c.email || c.phone || c.whatsapp) hits++;
    console.log("B", id, d.status, c.email, c.phone, c.whatsapp);
  }
  console.log("phaseB sample hits", hits, "/", ids.length);
  // Reed website job page vs API
  const s = await fetchJson(`https://www.reed.co.uk/api/1.0/search?keywords=telesales&resultsToTake=10`, { headers: { Authorization: REED } });
  for (const r of (s.data?.results || []).slice(0, 3)) {
    const p = await fetchPage(r.jobUrl);
    const c = pickContacts(p.text, { fromJobPost: true, countryHint: "UK" });
    console.log("reed web", p.status, r.jobUrl, p.text.length, /just a moment|captcha|access denied/i.test(p.text) ? "CHALLENGE" : "", c.email, c.phone);
    await sleep(1000);
  }
  // Reed descriptions: any '@' or phone digits at all?
  let at = 0, dig = 0, n = 0;
  for (const kw of ["telemarketing", "lead generation"]) {
    const s2 = await fetchJson(`https://www.reed.co.uk/api/1.0/search?keywords=${encodeURIComponent(kw)}&resultsToTake=100`, { headers: { Authorization: REED } });
    for (const r of (s2.data?.results || []).slice(0, 25)) {
      const d = await fetchJson(`https://www.reed.co.uk/api/1.0/jobs/${r.jobId}`, { headers: { Authorization: REED } });
      const t = d.data?.jobDescription || ""; n++;
      if (t.includes("@")) { at++; console.log("  @:", t.slice(Math.max(0, t.indexOf("@") - 60), t.indexOf("@") + 40)); }
      if (/\b0\d{3,4}\s?\d{3}\s?\d{3,4}\b/.test(t)) dig++;
    }
  }
  console.log("reed desc sample", n, "with @", at, "with phone-like", dig);
})();
