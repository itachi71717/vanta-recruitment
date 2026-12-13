// Probe: Adzuna US search + redirect pages + company-site discovery endpoints.
import { fetchJson, fetchPage, htmlToText, pickContacts, isTargetRole } from "../../lib/leads";

const ID = "89ce6f65";
const KEY = "d0551a579dd273e89eb29a9c5c364b56";

(async () => {
  const kw = process.argv[2] || "appointment setter";
  const url = `https://api.adzuna.com/v1/api/jobs/us/search/1?app_id=${ID}&app_key=${KEY}&what=${encodeURIComponent(kw)}&results_per_page=50&max_days_old=30&content-type=application/json`;
  const r = await fetchJson<any>(url);
  console.log("adzuna status", r.status, "count", r.data?.count, "results", r.data?.results?.length, r.error?.slice(0, 200));
  const res = (r.data?.results || []) as any[];
  const tgt = res.filter(j => isTargetRole(j.title, j.description));
  console.log("target", tgt.length);
  for (const j of res.slice(0, 6)) {
    console.log("-", j.company?.display_name, "|", j.title, "|", j.location?.display_name, "|", j.redirect_url, "| cat", j.category?.label);
  }
  console.log(JSON.stringify(res[0], null, 1).slice(0, 1500));
  // fetch a few redirect urls
  for (const j of tgt.slice(0, 5)) {
    const p = await fetchPage(j.redirect_url);
    const c = pickContacts(p.text, { fromJobPost: true, countryHint: "US" });
    const t = htmlToText(p.text);
    console.log(`\n[redirect] ${p.status} ${p.url.slice(0, 160)} len=${p.text.length} email=${c.email} wa=${c.whatsapp} phone=${c.phone} rej=${JSON.stringify(c.rejected).slice(0, 200)}`);
    console.log("  text:", t.slice(0, 300).replace(/\s+/g, " "));
    const links = [...p.text.matchAll(/href="(https?:\/\/[^"]+)"/g)].map(m => m[1]).filter(u => !/adzuna/.test(u)).slice(0, 10);
    console.log("  links:", links.join(" "));
  }
  // clearbit
  const cb = await fetchJson<any>(`https://autocomplete.clearbit.com/v1/companies/suggest?query=${encodeURIComponent(res[0]?.company?.display_name || "Acme")}`);
  console.log("\nclearbit", cb.status, JSON.stringify(cb.data)?.slice(0, 300), cb.error?.slice(0, 100));
  const ddg = await fetchPage(`https://html.duckduckgo.com/html/?q=${encodeURIComponent((res[0]?.company?.display_name || "Acme") + " " + (res[0]?.location?.display_name || ""))}`);
  console.log("ddg", ddg.status, ddg.text.length, /result__a/.test(ddg.text), ddg.text.slice(0, 200).replace(/\s+/g, " "));
  const bing = await fetchPage(`https://www.bing.com/search?q=${encodeURIComponent((res[0]?.company?.display_name || "Acme") + " " + (res[0]?.location?.display_name || ""))}`);
  console.log("bing", bing.status, bing.text.length, /b_algo/.test(bing.text));
  const m = [...bing.text.matchAll(/<li class="b_algo"[\s\S]*?<a[^>]+href="([^"]+)"/g)].map(x => x[1]).slice(0, 6);
  console.log("bing links", m);
})();
