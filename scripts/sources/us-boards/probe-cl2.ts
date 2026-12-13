import { fetchPage, fetchJson } from "../../lib/leads";
async function main() {
  for (const q of ["telemarketing", "telemarketing|appointment setter|cold call", "appointment setter"]) {
    const r = await fetchJson<any>(`https://sapi.craigslist.org/web/v8/postings/search/full?batch=7-0-360-0-0&cc=US&lang=en&searchPath=jjj&query=${encodeURIComponent(q)}`);
    const dd = r.data?.data;
    console.log(r.status, q, dd?.totalResultCount, dd?.items?.length, JSON.stringify(dd?.params));
    if (dd?.items) {
      const cats = new Map<number, number>();
      for (const it of dd.items) cats.set(it[2], (cats.get(it[2]) || 0) + 1);
      console.log("  cats", JSON.stringify([...cats]));
      for (const it of dd.items.slice(0, 4)) console.log("  ", it[2], it[it.length - 1]);
    }
  }
  // category id mapping via per-category searches
  const map: Record<string, number[]> = {};
  for (const c of ["sls", "csr", "mar", "bus", "ofc", "rej", "ret", "fbh"]) {
    const r = await fetchJson<any>(`https://sapi.craigslist.org/web/v8/postings/search/full?batch=7-0-360-0-0&cc=US&lang=en&searchPath=${c}`);
    map[c] = [...new Set((r.data?.data?.items || []).map((it: any) => it[2]))] as number[];
  }
  console.log(JSON.stringify(map));
  // wrong-category URL test
  const r = await fetchJson<any>(`https://sapi.craigslist.org/web/v8/postings/search/full?batch=7-0-360-0-0&cc=US&lang=en&searchPath=csr`);
  const dd = r.data.data; const it = dd.items[0]; const dec = dd.decode;
  const pid = dec.minPostingId + it[0];
  const L = dec.locations[Number(String(it[4]).split(":")[0])];
  const slug = (it.find((x: any) => Array.isArray(x) && x[0] === 6) || [])[1];
  for (const u of [`https://${L[1]}.craigslist.org/${L[2] ? L[2] + "/" : ""}csr/d/${slug}/${pid}.html`, `https://${L[1]}.craigslist.org/${L[2] ? L[2] + "/" : ""}sls/d/${slug}/${pid}.html`, `https://${L[1]}.craigslist.org/d/${slug}/${pid}.html`, `https://${L[1]}.craigslist.org/${pid}.html`]) {
    const p = await fetchPage(u);
    console.log(p.status, u, "->", p.url, /postingbody/.test(p.text));
  }
}
main();
