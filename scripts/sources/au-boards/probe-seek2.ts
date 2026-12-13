import { randomUUID } from "crypto";
import { fetchJson, fetchPage } from "../../lib/leads";
(async () => {
  for (const host of ["https://au.seek.com", "https://www.seek.com.au", "https://nz.seek.com", "https://www.seek.co.nz"]) {
    const site = host.includes("nz") ? "NZ" : "AU";
    const url = `${host}/api/jobsearch/v5/search?siteKey=${site}-Main&where=${site === "NZ" ? "All%20New%20Zealand" : "All%20Australia"}&keywords=telesales&page=1&pageSize=20&locale=en-${site}`;
    const r = await fetchJson<any>(url);
    console.log(host, "search", r.status, r.ok ? `total=${r.data?.totalCount} n=${r.data?.data?.length} first=${r.data?.data?.[0]?.id}` : r.error?.slice(0, 150));
  }
  const GQL = `query jobDetails($jobId: ID!, $jobDetailsViewedCorrelationId: String!, $sessionId: String!, $locale: Locale!, $zone: Zone!) { jobDetails(id: $jobId, tracking: {channel: "WEB", jobDetailsViewedCorrelationId: $jobDetailsViewedCorrelationId, sessionId: $sessionId}) { job { id title isExpired phoneNumber content(platform: WEB) advertiser { id name(locale: $locale) } } } }`;
  const s = require("./state-seek-AU.json");
  const ids = s.queue.slice(0, 3).map((q: any) => q.id);
  for (const host of ["https://au.seek.com", "https://www.seek.com.au"]) {
    for (const id of ids) {
      const p = await fetchPage(`${host}/graphql`, { method: "POST", body: JSON.stringify({ operationName: "jobDetails", variables: { jobId: id, jobDetailsViewedCorrelationId: randomUUID(), sessionId: randomUUID(), locale: "en-AU", zone: "anz-1" }, query: GQL }), headers: { "Content-Type": "application/json", Accept: "application/json", "seek-request-brand": "seek", "seek-request-country": "AU" } });
      let j: any = null; try { j = JSON.parse(p.text); } catch {}
      const job = j?.data?.jobDetails?.job;
      console.log(host, "gql", id, p.status, job ? `${job.title} | expired=${job.isExpired} | phone=${job.phoneNumber} | len=${(job.content || "").length}` : p.text.slice(0, 200));
    }
  }
  const p = await fetchPage(`https://www.seek.com.au/job/${ids[0]}`);
  console.log("job page", p.status, p.text.length, /phoneNumber/.test(p.text));
})();
