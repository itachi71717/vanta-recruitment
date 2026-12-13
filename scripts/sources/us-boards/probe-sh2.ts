import { fetchPage, htmlToText, pickContacts, sleep } from "../../lib/leads";
const nd = (t: string) => { const m = t.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/); return m ? JSON.parse(m[1]).props.pageProps : null; };
async function main() {
  let n = 0, wc = 0;
  for (const q of ["appointment setter", "cold caller"]) {
    const p = await fetchPage(`https://www.simplyhired.com/search?q=${encodeURIComponent(q)}&l=`);
    const pp = nd(p.text);
    console.log(q, p.status, pp?.resultCount, pp?.jobs?.length);
    const c2 = pp?.pageCursors?.["2"];
    if (c2) { const p2 = await fetchPage(`https://www.simplyhired.com/search?q=${encodeURIComponent(q)}&l=&cursor=${encodeURIComponent(c2)}`); const pp2 = nd(p2.text); console.log("  page2", p2.status, pp2?.jobs?.length, pp2?.jobs?.[0]?.title); }
    for (const j of (pp?.jobs || []).slice(0, 10)) {
      const d = await fetchPage(`https://www.simplyhired.com/job/${j.jobKey}`);
      const dp = nd(d.text);
      n++;
      const html = dp?.jobDescriptionHtml || "";
      const c = pickContacts(html, { fromJobPost: true, countryHint: "US" });
      const has = c.email || c.phone || c.whatsapp;
      if (has) wc++;
      console.log(`  ${d.status} ${dp?.employerName} | ${dp?.jobTitle} | ${dp?.formattedLocation} | len=${html.length} | ${c.email || ""} ${c.phone || ""} ${c.whatsapp || ""} rej=${JSON.stringify(c.rejected.slice(0, 2))}`);
      if (has) console.log("     ev:", (c.emailEvidence || c.phoneEvidence || c.whatsappEvidence).slice(0, 160));
      await sleep(500);
    }
  }
  console.log("with contact", wc, "/", n);
}
main();
