import { fetchPage, fetchJson, htmlToText, pickContacts, sleep } from "../../lib/leads";
async function main() {
  for (const u of ["https://us.jobs/jobs/?q=telemarketer", "https://us.jobs/search/?q=telemarketer", "https://us.jobs/telemarketer/jobs/", "https://us.jobs/jobs/telemarketer", "https://us.jobs/feed/rss?q=telemarketer"]) {
    const p = await fetchPage(u);
    const t = (p.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").trim().slice(0, 80);
    console.log("usjobs", p.status, p.text.length, t, p.url !== u ? "-> " + p.url : "");
  }
  const key = process.env.JOOBLE_API_KEY;
  if (key) {
    const r = await fetchJson<any>(`https://jooble.org/api/${key}`, { method: "POST", body: JSON.stringify({ keywords: "appointment setter", location: "United States", page: 1 }), headers: { "Content-Type": "application/json" } });
    console.log("jooble", r.status, r.data?.totalCount, r.data?.jobs?.length, r.error?.slice(0, 200));
    const jobs = r.data?.jobs || [];
    if (jobs[0]) console.log(JSON.stringify(jobs[0]).slice(0, 800));
    let wc = 0;
    for (const j of jobs) { const c = pickContacts(j.snippet || "", { fromJobPost: true, countryHint: "US" }); if (c.email || c.phone || c.whatsapp) wc++; }
    console.log("jooble snippet contacts", wc, "/", jobs.length);
    if (jobs[0]) { const d = await fetchPage(jobs[0].link); console.log("jooble link", d.status, d.text.length, d.url.slice(0, 120), (d.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").slice(0, 80)); }
  }
  const t = await fetchPage("https://www.talent.com/jobs?k=appointment+setter&l=United+States");
  const links = [...new Set([...t.text.matchAll(/href="(\/view\?id=[^"]+)"/g)].map(m => m[1]))];
  console.log("talent", t.status, links.length);
  let wc = 0;
  for (const l of links.slice(0, 8)) {
    const d = await fetchPage("https://www.talent.com" + l.replace(/&amp;/g, "&"));
    const ld = d.text.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g) || [];
    let desc = "", org = "";
    for (const s of ld) { try { const j = JSON.parse(s.replace(/<\/?script[^>]*>/g, "")); if (j["@type"] === "JobPosting") { desc = j.description || ""; org = j.hiringOrganization?.name || ""; } } catch {} }
    const c = pickContacts(desc || d.text, { fromJobPost: true, countryHint: "US" });
    if (c.email || c.phone) wc++;
    console.log("  talent view", d.status, d.text.length, org, "| desc", desc.length, "|", c.email || "", c.phone || "", JSON.stringify(c.rejected.slice(0, 2)));
    await sleep(600);
  }
}
main();
