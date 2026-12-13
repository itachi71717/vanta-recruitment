import { fetchPage, pickContacts, isTargetRole, htmlToText } from "../../lib/leads";
(async () => {
  for (const u of [
    "https://www.workingnomads.com/api/exposed_jobs/?category=sales",
    "https://www.workingnomads.com/api/exposed_jobs/?category=customer-success",
    "https://remotive.com/api/remote-jobs?limit=1000",
    "https://remotive.com/api/remote-jobs?search=sales",
    "https://justremote.co/api/jobs",
    "https://jobscollider.com/remote-sales-jobs.rss",
    "https://jobscollider.com/remote-jobs.rss",
    "https://www.skipthedrive.com/feed/",
    "https://www.skipthedrive.com/job-category/remote-sales-jobs/feed/",
    "https://nodesk.co/remote-jobs/sales/",
    "https://jobspresso.co/remote-sales-jobs/",
    "https://dailyremote.com/remote-sales-jobs",
    "https://remoterocketship.com/jobs/sales",
    "https://www.realworkfromanywhere.com/rss.xml",
    "https://remote.co/feed/",
    "https://jobgether.com/remote-jobs/sales",
  ]) {
    const r = await fetchPage(u);
    let items = 0, contacts = 0, target = 0;
    try { const j = JSON.parse(r.text); const arr = Array.isArray(j) ? j : j.jobs || j.data || []; items = arr.length;
      for (const x of arr) { const d = x.description || ""; if (isTargetRole(x.title || x.position || "", htmlToText(d))) target++; const c = pickContacts(d, { fromJobPost: true }); if (c.email || c.phone || c.whatsapp) contacts++; } } catch {
      const its = [...r.text.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => m[1]); items = its.length;
      for (const x of its) { const t = (x.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || ""; if (isTargetRole(t, htmlToText(x))) target++; const c = pickContacts(x, { fromJobPost: true }); if (c.email || c.phone || c.whatsapp) contacts++; }
    }
    console.log(`${u} status=${r.status} len=${r.text.length} cf=${/cf-chl|challenge-platform|Just a moment/i.test(r.text)} items=${items} target=${target} contacts=${contacts}`);
    await new Promise(r => setTimeout(r, 500));
  }
})();
