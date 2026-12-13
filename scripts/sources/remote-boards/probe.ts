// Probe remote job board APIs: HTTP status, item counts, target-role counts, contacts found. No DB writes.
import { fetchPage, fetchJson, htmlToText, pickContacts, isTargetRole } from "../../lib/leads";

type Item = { title: string; company: string; desc: string; url: string };

function summarize(name: string, status: number, items: Item[]) {
  const target = items.filter(i => isTargetRole(i.title, htmlToText(i.desc)));
  let withC = 0;
  const ex: string[] = [];
  for (const i of items) {
    const c = pickContacts(i.desc, { fromJobPost: true, countryHint: "US" });
    if (c.email || c.whatsapp || c.phone) {
      withC++;
      if (ex.length < 3) ex.push(`${i.company} | ${i.title} | ${c.email || c.whatsapp || c.phone}`);
    }
  }
  const tWithC = target.filter(i => {
    const c = pickContacts(i.desc, { fromJobPost: true, countryHint: "US" });
    return c.email || c.whatsapp || c.phone;
  }).length;
  console.log(`[${name}] status=${status} items=${items.length} target=${target.length} withContact=${withC} targetWithContact=${tWithC}`);
  for (const e of ex) console.log("    ex:", e);
}

async function main() {
  const which = process.argv[2] || "all";
  const run = (n: string) => which === "all" || which.split(",").includes(n);

  if (run("jobicy")) {
    for (const u of [
      "https://jobicy.com/api/v2/remote-jobs?get=industries",
      "https://jobicy.com/api/v2/remote-jobs?get=locations",
    ]) {
      const r = await fetchPage(u);
      console.log(`[jobicy meta] ${u} status=${r.status} ${r.text.slice(0, 1500)}`);
    }
    for (const q of ["count=100", "count=100&tag=sales", "count=100&industry=seller", "count=100&tag=sdr"]) {
      const r = await fetchJson<any>(`https://jobicy.com/api/v2/remote-jobs?${q}`);
      const jobs = (r.data?.jobs || []).map((j: any) => ({ title: j.jobTitle, company: j.companyName, desc: j.jobDescription || "", url: j.url }));
      summarize(`jobicy ${q}`, r.status, jobs);
      if (q === "count=100" && r.data?.jobs?.[0]) console.log("   keys:", Object.keys(r.data.jobs[0]).join(","), "total:", r.data.jobCount);
    }
  }
  if (run("remoteok")) {
    for (const u of ["https://remoteok.com/api", "https://remoteok.com/api?tag=sales", "https://remoteok.com/api?tags=customer-support"]) {
      const r = await fetchJson<any[]>(u);
      const jobs = (r.data || []).filter((j: any) => j.position).map((j: any) => ({ title: j.position, company: j.company, desc: j.description || "", url: j.url }));
      summarize(`remoteok ${u}`, r.status, jobs);
    }
  }
  if (run("remotive")) {
    const cats = await fetchJson<any>("https://remotive.com/api/remote-jobs/categories");
    console.log("[remotive cats]", cats.status, JSON.stringify(cats.data)?.slice(0, 800));
    for (const c of ["sales-business", "customer-support", "customer-service"]) {
      const r = await fetchJson<any>(`https://remotive.com/api/remote-jobs?category=${c}`);
      const jobs = (r.data?.jobs || []).map((j: any) => ({ title: j.title, company: j.company_name, desc: j.description || "", url: j.url }));
      summarize(`remotive ${c}`, r.status, jobs);
    }
  }
  if (run("wwr")) {
    for (const f of ["remote-sales-and-marketing-jobs", "remote-customer-support-jobs"]) {
      const r = await fetchPage(`https://weworkremotely.com/categories/${f}.rss`);
      const items = [...r.text.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => {
        const x = m[1];
        const g = (t: string) => (x.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)) || [])[1] || "";
        const title = g("title").replace(/<!\[CDATA\[|\]\]>/g, "");
        return { title: title.split(":").slice(1).join(":").trim(), company: title.split(":")[0], desc: g("description"), url: g("link") };
      });
      summarize(`wwr ${f}`, r.status, items);
    }
  }
  if (run("himalayas")) {
    const r = await fetchJson<any>("https://himalayas.app/jobs/api?limit=20&offset=0");
    console.log("[himalayas] keys", Object.keys(r.data || {}), "total", r.data?.totalCount, "status", r.status, r.error?.slice(0, 200));
    const jobs = (r.data?.jobs || []).map((j: any) => ({ title: j.title, company: j.companyName, desc: j.description || "", url: j.applicationLink || j.guid }));
    if (r.data?.jobs?.[0]) console.log("   keys:", Object.keys(r.data.jobs[0]).join(","));
    summarize("himalayas p0", r.status, jobs);
    const s = await fetchJson<any>("https://himalayas.app/jobs/api/search?q=sales&limit=20");
    console.log("[himalayas search] status", s.status, "keys", Object.keys(s.data || {}), s.error?.slice(0, 200));
    const sj = (s.data?.jobs || []).map((j: any) => ({ title: j.title, company: j.companyName, desc: j.description || "", url: j.applicationLink || j.guid }));
    summarize("himalayas search sales", s.status, sj);
  }
  if (run("wn")) {
    const r = await fetchJson<any[]>("https://www.workingnomads.com/api/exposed_jobs/");
    const jobs = (r.data || []).map((j: any) => ({ title: j.title, company: j.company_name, desc: j.description || "", url: j.url }));
    if (r.data?.[0]) console.log("   keys:", Object.keys(r.data[0]).join(","), "cats:", [...new Set((r.data || []).map((j: any) => j.category_name))].join("|"));
    summarize("workingnomads", r.status, jobs);
  }
  if (run("arbeitnow")) {
    const r = await fetchJson<any>("https://www.arbeitnow.com/api/job-board-api?page=1");
    const jobs = (r.data?.data || []).map((j: any) => ({ title: j.title, company: j.company_name, desc: j.description || "", url: j.url }));
    console.log("   meta:", JSON.stringify(r.data?.meta || r.data?.links || {}).slice(0, 300));
    summarize("arbeitnow p1", r.status, jobs);
  }
  if (run("hn")) {
    const r = await fetchJson<any>("https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=10");
    for (const h of (r.data?.hits || []).slice(0, 10)) console.log("[hn]", h.objectID, h.title, h.num_comments);
  }
  if (run("misc")) {
    for (const u of [
      "https://dynamitejobs.com/remote-jobs",
      "https://dynamitejobs.com/sitemap.xml",
      "https://dynamitejobs.com/remote-jobs/sales",
      "https://talent.hubstaff.com/search/jobs?search%5Bkeywords%5D=sales",
      "https://justremote.co/remote-sales-jobs",
      "https://remote.co/remote-jobs/sales/",
      "https://jobspresso.co/feed/?post_type=job_listing",
      "https://www.virtualvocations.com/jobs/telecommuting/sales/remote",
    ]) {
      const r = await fetchPage(u);
      const c = pickContacts(r.text, { fromJobPost: true });
      console.log(`[misc] ${u} status=${r.status} len=${r.text.length} cf=${/cf-chl|challenge-platform|Just a moment/i.test(r.text)} next=${/__NEXT_DATA__/.test(r.text)} email=${c.email}`);
    }
  }
}
main().then(() => process.exit(0));
