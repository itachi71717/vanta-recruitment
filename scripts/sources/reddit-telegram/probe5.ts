import { fetchJson, sleep } from "../../lib/leads";
const RUA = "Mozilla/5.0 (compatible; lead-research/1.0)";
(async () => {
  const urls = process.argv.slice(2);
  for (const u of urls) {
    const t0 = Date.now();
    const r = await fetchJson(u, { headers: { "User-Agent": RUA }, timeoutMs: 60000 });
    const data: any[] = r.data?.data || [];
    const dates = data.map(d => d.created_utc).sort();
    const flairs: Record<string, number> = {};
    for (const d of data) flairs[d.link_flair_text || "-"] = (flairs[d.link_flair_text || "-"] || 0) + 1;
    console.log(r.status, data.length, `${Date.now() - t0}ms`, u, r.error?.slice(0, 100) || "", data.length ? new Date(dates[0] * 1000).toISOString().slice(0, 16) + " -> " + new Date(dates[dates.length - 1] * 1000).toISOString().slice(0, 16) : "", JSON.stringify(flairs).slice(0, 200));
    await sleep(1200);
  }
})();
