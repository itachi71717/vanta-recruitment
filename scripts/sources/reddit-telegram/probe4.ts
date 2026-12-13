import { fetchJson, sleep, pickContacts, isTargetRole } from "../../lib/leads";
const RUA = "Mozilla/5.0 (compatible; lead-research/1.0)";
(async () => {
  const urls = [
    "https://api.pullpush.io/reddit/search/submission/?subreddit=forhire&size=100&q=hiring",
    "https://api.pullpush.io/reddit/search/submission/?subreddit=forhire&size=100&title=hiring&sort=desc&sort_type=created_utc",
    "https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=forhire&limit=100&after=2026-09-01",
    "https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=forhire&limit=100&after=2026-11-01&title=hiring",
  ];
  for (const u of urls) {
    const r = await fetchJson(u, { headers: { "User-Agent": RUA }, timeoutMs: 60000 });
    const data: any[] = r.data?.data || [];
    console.log(r.status, data.length, u, r.error?.slice(0, 120) || "");
    if (!data.length) { await sleep(2000); continue; }
    const dates = data.map(d => d.created_utc).sort();
    console.log("   date range:", new Date(dates[0] * 1000).toISOString(), "->", new Date(dates[dates.length - 1] * 1000).toISOString());
    let withContact = 0, target = 0;
    for (const d of data) {
      const raw = `${d.title}\n${d.selftext || ""}`;
      const c = pickContacts(raw, { fromJobPost: true, countryHint: "US" });
      const t = isTargetRole(d.title, d.selftext || "");
      if (t) target++;
      if (c.email || c.whatsapp || c.phone) {
        withContact++;
        if (t) console.log("   *", d.title.slice(0, 90), "|", c.email, c.whatsapp, c.phone, "| https://reddit.com" + d.permalink);
      }
    }
    console.log("   withContact:", withContact, "target:", target, "keys:", Object.keys(data[0]).length);
    await sleep(2000);
  }
})();
