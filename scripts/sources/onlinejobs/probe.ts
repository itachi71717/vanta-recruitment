// Probe OnlineJobs.ph: how many public job posts still expose a contact (email / WhatsApp / phone)?
import { fetchPage, htmlToText, pickContacts, isTargetRole, sleep } from "../../lib/leads";

const BASE = "https://www.onlinejobs.ph";

function jobLinks(html: string): string[] {
  const s = new Set<string>();
  for (const m of html.matchAll(/href="(\/jobseekers\/job\/[a-z0-9-]+-\d+)"/gi)) s.add(m[1]);
  return [...s];
}

async function main() {
  const kws = (process.argv[2] || "appointment setter,telemarketer").split(",");
  const perKw = Number(process.argv[3] || 8);
  for (const kw of kws) {
    const url = `${BASE}/jobseekers/jobsearch?jobkeyword=${encodeURIComponent(kw).replace(/%20/g, "+")}`;
    const p = await fetchPage(url);
    const links = jobLinks(p.text);
    console.log(`\n[search] ${kw} -> ${p.status} links=${links.length}`);
    for (const l of links.slice(0, perKw)) {
      await sleep(700);
      const d = await fetchPage(BASE + l);
      const title = decodeURIComponent((d.text.match(/<h1[^>]*job__title[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || "").trim();
      const descHtml = (d.text.match(/id="job-description"[^>]*>([\s\S]*?)<\/p>\s*<\/div>/i) || [])[1] || "";
      const masks = (descHtml.match(/<ojfilter certainty="3">/g) || []).length;
      const raw = descHtml.replace(/<ojfilter[^>]*>\s*-{3,}\s*<\/ojfilter>/gi, " [MASKED] ");
      const c = pickContacts(raw, { fromJobPost: true, countryHint: "US" });
      const text = htmlToText(raw);
      const at = (text.match(/[^\s]*@[^\s]*/g) || []).slice(0, 3);
      console.log(
        `  ${d.status} ${title.slice(0, 60)} | target=${isTargetRole(title, text)} masks=${masks} email=${c.email} wa=${c.whatsapp} ph=${c.phone} at=${JSON.stringify(at)} rej=${JSON.stringify(c.rejected.slice(0, 2))}`,
      );
      const maskCtx = [...text.matchAll(/.{0,60}\[MASKED\].{0,30}/g)].map(m => m[0]).slice(0, 3);
      if (maskCtx.length) console.log(`     masked ctx: ${JSON.stringify(maskCtx)}`);
    }
  }
}
main();
