import { fetchPage, htmlToText, pickContacts } from "../../lib/leads";
import * as fs from "fs";
async function main() {
  const p = await fetchPage("https://www.simplyhired.com/search?q=telemarketer&l=");
  console.log("SH", p.status, p.text.length);
  const nd = p.text.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (nd) {
    const j = JSON.parse(nd[1]);
    const pp = j.props.pageProps;
    console.log("keys", Object.keys(pp));
    const jobs = pp.jobs || [];
    console.log("jobs", jobs.length, JSON.stringify(jobs[0]).slice(0, 1500));
    console.log("cursors", JSON.stringify(pp.pageCursors).slice(0, 400), pp.totalCount || pp.jobCount);
    if (jobs[0]) {
      const k = jobs[0].jobKey;
      const d = await fetchPage(`https://www.simplyhired.com/job/${k}`);
      console.log("detail", d.status, d.text.length);
      const nd2 = d.text.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      if (nd2) {
        const jj = JSON.parse(nd2[1]).props.pageProps;
        console.log("detail keys", Object.keys(jj), JSON.stringify(jj.job || jj.jobDetails || {}).slice(0, 1500));
      }
    }
  } else fs.writeFileSync("C:/Users/Admin/AppData/Local/Temp/claude/s/843169364622/scratchpad/sh2.html", p.text);
  const t = await fetchPage("https://www.talent.com/jobs?k=telemarketer&l=United+States");
  console.log("TALENT", t.status, t.text.length);
  fs.writeFileSync("C:/Users/Admin/AppData/Local/Temp/claude/s/843169364622/scratchpad/talent.html", t.text);
  const links = [...new Set([...t.text.matchAll(/href="(\/view\?id=[^"]+)"/g)].map(m => m[1]))];
  console.log("talent view links", links.length, links.slice(0, 3));
  const ids = [...new Set([...t.text.matchAll(/"jobId"\s*:\s*"?([a-z0-9]+)/gi)].map(m => m[1]))];
  console.log("talent jobIds", ids.length, ids.slice(0, 3));
}
main();
