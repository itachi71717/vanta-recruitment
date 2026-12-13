import { fetchPage, sleep } from "../../lib/leads";
import * as fs from "fs";

async function main() {
  const url = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${encodeURIComponent("appointment setter")}&location=${encodeURIComponent("United States")}&f_TPR=r1209600&start=0`;
  const p = await fetchPage(url);
  console.log("search", p.status, p.text.length, p.error || "");
  fs.writeFileSync("C:/Users/Admin/AppData/Local/Temp/claude/s/843169364622/scratchpad/search1.html", p.text);
  const ids = [...p.text.matchAll(/urn:li:jobPosting:(\d+)/g)].map(m => m[1]);
  console.log("ids", ids.length, ids.slice(0, 5));
  await sleep(2500);
  if (ids[0]) {
    const d = await fetchPage(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${ids[0]}`);
    console.log("detail", d.status, d.text.length, d.error || "");
    fs.writeFileSync("C:/Users/Admin/AppData/Local/Temp/claude/s/843169364622/scratchpad/detail1.html", d.text);
  }
}
main();
