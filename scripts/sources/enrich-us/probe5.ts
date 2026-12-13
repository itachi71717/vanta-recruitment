// Probe: Adzuna details vs land pages, search engines, clearbit (status + contact presence).
import { fetchPage, fetchJson, htmlToText, pickContacts } from "../../lib/leads";
import * as fs from "fs";
(async () => {
  const data = JSON.parse(fs.readFileSync("scripts/sources/enrich-us/postings.json", "utf8"));
  const cos: any[] = Object.values(data.companies).filter((c: any) => c.postings.length <= 3).slice(0, 400);
  const sample = [cos[3], cos[50], cos[120], cos[200], cos[333]];
  for (const co of sample) {
    const p = co.postings[0];
    const d = await fetchPage(`https://www.adzuna.com/details/${p.id}`, { timeoutMs: 20000 });
    const ld = d.text.match(/"description"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    const c = pickContacts(d.text, { fromJobPost: true, countryHint: "US" });
    console.log(`details ${p.id} ${co.name} -> ${d.status} len=${d.text.length} final=${d.url.slice(0, 90)} ldDesc=${ld ? ld[1].length : 0} email=${c.email} wa=${c.whatsapp} ph=${c.phone}`);
    const links = [...d.text.matchAll(/href="(https?:\/\/[^"]+)"/g)].map(m => m[1]).filter(u => /land|redirect|apply/i.test(u)).slice(0, 4);
    console.log("   apply-ish links:", links.join(" "));
    const l = await fetchPage(`https://www.adzuna.com/land/ad/${p.id}`, { timeoutMs: 20000, headers: { Referer: "https://www.adzuna.com/" } });
    const c2 = pickContacts(l.text, { fromJobPost: true, countryHint: "US" });
    console.log(`   land -> ${l.status} len=${l.text.length} final=${l.url.slice(0, 140)} email=${c2.email} ph=${c2.phone} text=${htmlToText(l.text).slice(0, 160).replace(/\s+/g, " ")}`);
  }
  const q = `"${sample[0].name}" ${sample[0].postings[0].area?.[1] || ""}`;
  const ddg = await fetchPage(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`);
  console.log("ddg", ddg.status, ddg.text.length, (ddg.text.match(/result__a/g) || []).length);
  const bing = await fetchPage(`https://www.bing.com/search?q=${encodeURIComponent(q)}&setlang=en-US&cc=US`);
  console.log("bing", bing.status, bing.text.length, (bing.text.match(/b_algo/g) || []).length);
  const cb = await fetchJson<any>(`https://autocomplete.clearbit.com/v1/companies/suggest?query=${encodeURIComponent(sample[0].name)}`);
  console.log("clearbit", cb.status, JSON.stringify(cb.data)?.slice(0, 200), String(cb.error || "").slice(0, 100));
})();
