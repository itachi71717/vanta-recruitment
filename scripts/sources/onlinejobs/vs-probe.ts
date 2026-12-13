// Probe: which VirtualStaff keyword searches surface posts with public contacts, and how old are they?
import { fetchJson, htmlToText, decodeEntities, pickContacts, isTargetRole, sleep } from "../../lib/leads";

const API = "https://www.virtualstaff.ph/api/external/job-list";

async function main() {
  const kws = (process.argv[2] || "whatsapp,gmail,text me").split(",");
  const maxPages = Number(process.argv[3] || 3);
  for (const kw of kws) {
    let skip = 0;
    let total = 0;
    const months: Record<string, number> = {};
    let withContact = 0, target = 0, live = 0, n = 0;
    for (let p = 0; p < maxPages; p++) {
      const r = await fetchJson<any>(API, {
        method: "POST",
        body: JSON.stringify({ limit: 100, skip, query: { search_text: kw } }),
        headers: { "Content-Type": "application/json" },
        timeoutMs: 90000,
      });
      const data: any[] = r.data?.result?.data || [];
      total = r.data?.result?.recordsTotal || 0;
      for (const j of data) {
        n++;
        const isLive = !(j.is_deleted || !j.is_active || j.is_expired || !j.job_verified || j.job_status === "rejected");
        if (!isLive) continue;
        live++;
        const title = decodeEntities(j.job_title || j.job_name || "");
        const raw = decodeEntities(j.job_desc || "") + "\n" + (j.bonus_structure || "");
        const text = htmlToText(raw);
        const t = isTargetRole(title, text);
        if (t) target++;
        const c = pickContacts(raw, { fromJobPost: true, countryHint: "US" });
        if (c.email || c.whatsapp || c.phone) {
          withContact++;
          const m = String(j.updated_time).slice(0, 7);
          months[m] = (months[m] || 0) + 1;
          if (t && String(j.updated_time) >= "2025-06") console.log(`   ${String(j.updated_time).slice(0, 10)} T=${t} ${title.slice(0, 50)} | ${c.email || ""} ${c.whatsapp || ""} ${c.phone || ""}`);
        }
      }
      skip += data.length;
      if (!data.length || skip >= total) break;
      await sleep(1200);
    }
    console.log(`[${kw}] total=${total} scanned=${n} live=${live} target=${target} withContact=${withContact} months=${JSON.stringify(months)}`);
  }
}
main();
