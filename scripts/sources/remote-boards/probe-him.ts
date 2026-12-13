import { fetchJson, pickContacts, isTargetRole, htmlToText } from "../../lib/leads";
(async () => {
  for (const u of [
    "https://himalayas.app/jobs/api/search?q=sales&limit=20&page=2",
    "https://himalayas.app/jobs/api/search?q=appointment%20setter&limit=20",
    "https://himalayas.app/jobs/api/search?q=cold%20calling&limit=20",
    "https://himalayas.app/jobs/api/search?q=sales%20development%20representative&limit=20",
    "https://himalayas.app/jobs/api/search?q=customer%20service%20representative&limit=20",
    "https://himalayas.app/jobs/api/search?q=sales&limit=20&offset=20",
  ]) {
    const r = await fetchJson<any>(u);
    const jobs = r.data?.jobs || [];
    let t = 0, c = 0, mail = 0;
    for (const j of jobs) {
      if (isTargetRole(j.title, htmlToText(j.description || ""))) t++;
      const k = pickContacts(j.description || "", { fromJobPost: true });
      if (k.email || k.phone || k.whatsapp) c++;
      if (/^mailto:/i.test(j.applicationLink || "")) mail++;
    }
    console.log(u, "status", r.status, "total", r.data?.totalCount, "jobs", jobs.length, "first", jobs[0]?.title, "| target", t, "contacts", c, "mailtoApply", mail, "applyEx", jobs[0]?.applicationLink);
    await new Promise(r => setTimeout(r, 1200));
  }
})();
