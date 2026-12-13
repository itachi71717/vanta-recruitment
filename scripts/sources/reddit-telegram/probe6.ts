import { fetchJson, sleep, pickContacts, isTargetRole } from "../../lib/leads";
const RUA = "Mozilla/5.0 (compatible; lead-research/1.0)";
(async () => {
  const urls = process.argv.slice(2);
  for (const u of urls) {
    const t0 = Date.now();
    const r = await fetchJson(u, { headers: { "User-Agent": RUA }, timeoutMs: 90000 });
    const data: any[] = r.data?.data || [];
    const dates = data.map(d => d.created_utc).sort();
    let tc = 0;
    const subs: Record<string, number> = {};
    for (const d of data) {
      const raw = `${d.title}\n${d.selftext || ""}`;
      const c = pickContacts(raw, { fromJobPost: true });
      subs[d.subreddit] = (subs[d.subreddit] || 0) + 1;
      if ((c.email || c.whatsapp || c.phone) && isTargetRole(d.title, d.selftext || "")) { tc++; if (tc <= 4) console.log("    *", d.subreddit, "|", d.title.slice(0, 80), "|", c.email, c.whatsapp, c.phone); }
    }
    console.log(r.status, data.length, `${Date.now() - t0}ms`, "target+contact:", tc, u.slice(0, 160), r.error?.slice(0, 100) || "", data.length ? new Date(dates[0] * 1000).toISOString().slice(0, 10) + " -> " + new Date(dates[dates.length - 1] * 1000).toISOString().slice(0, 10) : "", JSON.stringify(subs).slice(0, 300));
    await sleep(1500);
  }
})();
