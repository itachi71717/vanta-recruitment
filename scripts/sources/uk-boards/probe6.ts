import { fetchPage, fetchJson, htmlToText, pickContacts, isTargetRole, sleep } from "../../lib/leads";
(async () => {
  for (const kw of ["sales", "telemarketing", "customer service", "call centre", "business development", "appointment", "sales executive", "lead generation", "contact centre", "customer service advisor"]) {
    const p = await fetchPage(`https://www.jobs.service.gov.uk/jobs/search?keywords=${encodeURIComponent(kw)}&resultsPerPage=30`);
    const m = p.text.match(/([\d,]+) ([a-z ]+ )?jobs?<|([\d,]+)<!-- --> <!-- -->[^<]*jobs/i);
    const t = htmlToText(p.text);
    const c = t.match(/([\d,]+) [^\n]{0,40}jobs\b/);
    const ids = [...new Set([...p.text.matchAll(/href="\/jobs\/([0-9a-f]{24})"/g)].map(m => m[1]))];
    console.log(kw, p.status, c?.[0], "ids on page", ids.length);
    await sleep(600);
  }
})();
