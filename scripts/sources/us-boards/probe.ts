// Probe US job sources: HTTP status, size, block markers. No DB writes.
import { fetchPage } from "../../lib/leads";

const urls = (process.argv[2] ? process.argv.slice(2) : [
  "https://newyork.craigslist.org/search/sls",
  "https://newyork.craigslist.org/search/sls?format=rss",
  "https://sapi.craigslist.org/web/v8/postings/search/full?batch=3-0-360-0-0&cc=US&lang=en&searchPath=sls",
  "https://us.jobs/jobs?q=telemarketer",
  "https://www.snagajob.com/search?q=telemarketer",
  "https://www.ziprecruiter.com/jobs-search?search=telemarketer&location=",
  "https://www.careerbuilder.com/jobs?keywords=telemarketer",
  "https://www.monster.com/jobs/search?q=telemarketer",
  "https://www.simplyhired.com/search?q=telemarketer",
  "https://www.talent.com/jobs?k=telemarketer&l=United+States",
  "https://jobright.ai/jobs/search?value=telemarketer",
  "https://builtin.com/jobs?search=sales+development+representative",
  "https://www.dice.com/jobs?q=inside%20sales",
  "https://www.allsolarjobs.com/",
  "https://www.greatinsurancejobs.com/",
]);

async function main() {
  await Promise.all(urls.map(async u => {
    const t0 = Date.now();
    const p = await fetchPage(u, { timeoutMs: 20000 });
    const title = (p.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").trim().slice(0, 80);
    const cf = /cf-chl|challenge-platform|Just a moment|captcha|Access Denied|px-captcha|datadome/i.test(p.text);
    const emails = (p.text.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) || []).length;
    console.log(`${p.status} ${String(p.text.length).padStart(8)} ${cf ? "BLOCK?" : "      "} ${Date.now() - t0}ms ${u}\n      title="${title}" emails=${emails} final=${p.url !== u ? p.url : ""} ${p.error || ""}`);
  }));
}
main();
