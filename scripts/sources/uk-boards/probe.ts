import { fetchPage, fetchJson, htmlToText, pickContacts, isTargetRole } from "../../lib/leads";
const REED = "Basic " + Buffer.from("559c831c-193f-4600-80c6-ab99c00974a7:").toString("base64");
(async () => {
  const s = await fetchJson(`https://www.reed.co.uk/api/1.0/search?keywords=telesales&resultsToTake=100&resultsToSkip=0`, { headers: { Authorization: REED } });
  console.log("reed search", s.status, s.data?.totalResults, s.data?.results?.length);
  const r0 = s.data?.results?.slice(0, 5) || [];
  for (const r of r0) {
    const d = await fetchJson(`https://www.reed.co.uk/api/1.0/jobs/${r.jobId}`, { headers: { Authorization: REED } });
    const c = pickContacts(d.data?.jobDescription || "", { fromJobPost: true, countryHint: "UK" });
    console.log(" reed job", r.jobId, d.status, r.employerName, "|", r.jobTitle, "| email", c.email, "phone", c.phone, "wa", c.whatsapp, "keys", Object.keys(d.data || {}).join(","));
  }
  const urls = [
    "https://findajob.dwp.gov.uk/search?q=telesales&p=1",
    "https://www.gumtree.com/jobs/uk/telesales",
    "https://www.cv-library.co.uk/telesales-jobs",
    "https://www.totaljobs.com/jobs/telesales",
    "https://www.jobsite.co.uk/jobs/telesales",
    "https://www.s1jobs.com/jobs/?keywords=telesales",
    "https://www.nijobs.com/ShowResults.aspx?Keywords=telesales",
    "https://uk.indeed.com/jobs?q=telesales",
  ];
  for (const u of urls) {
    const p = await fetchPage(u);
    const t = htmlToText(p.text);
    console.log(u, p.status, p.text.length, /cloudflare|just a moment|captcha|access denied/i.test(p.text) ? "CHALLENGE?" : "", t.slice(0, 150).replace(/\n/g, " "));
  }
})();
