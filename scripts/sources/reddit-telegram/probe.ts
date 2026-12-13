import { fetchPage, sleep } from "../../lib/leads";

const RUA = "Mozilla/5.0 (compatible; lead-research/1.0)";
const urls = [
  "https://old.reddit.com/r/forhire/new.json?limit=100",
  "https://www.reddit.com/r/forhire/new.json?limit=100",
  "https://old.reddit.com/r/forhire/search.json?q=cold%20calling&restrict_sr=1&sort=new&t=year&limit=100",
  "https://old.reddit.com/r/forhire/new.rss?limit=100",
  "https://www.reddit.com/r/forhire/new/.rss",
  "https://api.reddit.com/r/forhire/new?limit=100",
  "https://t.me/s/remotejobss",
  "https://t.me/s/jobs_remote",
];
(async () => {
  for (const u of urls) {
    const p = await fetchPage(u, { headers: { "User-Agent": RUA } });
    const emails = (p.text.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) || []).length;
    console.log(p.status, p.text.length, "emails:", emails, u, p.error || "", p.text.slice(0, 150).replace(/\s+/g, " "));
    await sleep(1500);
  }
})();
