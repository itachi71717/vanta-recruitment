import { fetchPage, fetchJson, htmlToText, pickContacts, sleep } from "../../lib/leads";
const AUTH = "Basic " + Buffer.from("559c831c-193f-4600-80c6-ab99c00974a7:").toString("base64");
(async () => {
  const s = await fetchJson(`https://www.reed.co.uk/api/1.0/search?keywords=telesales&resultsToTake=40`, { headers: { Authorization: AUTH } });
  const hosts: Record<string, number> = {};
  for (const r of (s.data?.results || []).slice(0, 25)) {
    await sleep(400);
    const d = await fetchJson(`https://www.reed.co.uk/api/1.0/jobs/${r.jobId}`, { headers: { Authorization: AUTH } });
    const ext = d.data?.externalUrl || "";
    if (!ext) continue;
    const h = ext.replace(/^https?:\/\//, "").split("/")[0];
    hosts[h] = (hosts[h] || 0) + 1;
    console.log(r.employerName, "|", ext.slice(0, 110));
  }
  console.log(hosts);
})();
