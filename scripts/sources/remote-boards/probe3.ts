import { fetchPage } from "../../lib/leads";
const urls = [
  "https://remotive.com/api/remote-jobs?category=sales-business&limit=3",
  "https://remotive.com/api/remote-jobs/categories",
  "https://himalayas.app/jobs/api?limit=2&offset=0",
  "https://www.workingnomads.com/api/exposed_jobs/",
  "https://www.arbeitnow.com/api/job-board-api",
  "https://dynamitejobs.com/sitemap.xml",
  "https://dynamitejobs.com/remote-jobs/sales",
  "https://talent.hubstaff.com/search/jobs?search%5Bkeywords%5D=sales",
  "https://justremote.co/remote-sales-jobs",
  "https://remote.co/remote-jobs/sales/",
  "https://jobspresso.co/remote-sales-jobs/",
  "https://www.virtualvocations.com/jobs/q-sales",
  "https://remoteok.com/api",
];
(async () => {
  await Promise.all(urls.map(async u => {
    const r = await fetchPage(u, { timeoutMs: 30000 });
    const cf = /cf-chl|challenge-platform|Just a moment|cf_chl/i.test(r.text);
    let sample = "";
    try { const j = JSON.parse(r.text); const arr = Array.isArray(j) ? j : j.jobs || j.data || j["jobs"] || [];
      const first = Array.isArray(arr) ? (arr[0]?.legal ? arr[1] : arr[0]) : j;
      sample = "count=" + (Array.isArray(arr) ? arr.length : "?") + " keys=" + Object.keys(first || {}).join(",") + " | " + JSON.stringify(first || {}).replace(/"description":"[^"]{0,99999}?","/, '"description":"…","').slice(0, 700);
    } catch { sample = r.text.replace(/\s+/g, " ").slice(0, 300); }
    console.log(`\n### ${u}\nstatus=${r.status} len=${r.text.length} cf=${cf}\n${sample}`);
  }));
})();
