// Work Hub phase C: target adverts with no contact in the summary that send applicants to the employer's
// own website. Follow the "Continue to the employer's website" link (same job posted on the employer's site /
// ATS) and read the apply contact there. Reads the pending list from state.json (read-only).
// Usage: LEAD_AGENT=uk-boards timeout 540 npx tsx scripts/sources/uk-boards/workhub-ext.ts
import { fetchPage, htmlToText, pickContacts, isTargetRole, isPlatformDomain, saveLead, printStats, checkpoint, sleep, prisma } from "../../lib/leads";
import { isAgency, isPhoneRole, emailLooksValid } from "./common";
const fs = require("fs") as typeof import("fs");

const BASE = "https://www.jobs.service.gov.uk";
const DEADLINE = Date.now() + Number(process.env.RUN_SECONDS || 510) * 1000;
const ck = checkpoint("scripts/sources/uk-boards/state-workhubC.json", {
  done: {} as Record<string, 1>,
  counts: { checked: 0, website: 0, email: 0, extOk: 0, extContact: 0, saved: 0 } as Record<string, number>,
});
const st = ck.state;

let last = 0;
async function wh(url: string) {
  const wait = 1000 - (Date.now() - last);
  if (wait > 0) await sleep(wait);
  last = Date.now();
  const p = await fetchPage(url);
  if (p.status === 429) await sleep(20000);
  return p;
}
const tx = (s: string) => htmlToText(s || "").replace(/\s+/g, " ").trim();
const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};

async function one(id: string) {
  const url = `${BASE}/jobs/${id}`;
  const d = await wh(url);
  if (!d.ok) return;
  st.counts.checked++;
  const main = (d.text.match(/<main[\s\S]*<\/main>/) || [d.text])[0];
  const title = tx((main.match(/data-testid="pageHeading"[^>]*>([\s\S]*?)<\/h1>/) || [])[1]);
  const company = tx((main.match(/data-testid="companyName"[^>]*>([\s\S]*?)<\/td>/) || [])[1]);
  const location = tx((main.match(/data-testid="location"[^>]*>([\s\S]*?)<\/td>/) || [])[1]);
  const text = htmlToText(main);
  if (!title || !company || !isTargetRole(title, text) || !isPhoneRole(title) || isAgency(company, text)) return;
  const method = (main.match(/applyMethod=([A-Z_]+)/) || [])[1] || "";
  if (method !== "WEBSITE") {
    if (method === "EMAIL") st.counts.email++;
    return;
  }
  st.counts.website++;
  const b = await wh(`${BASE}/jobs/${id}/apply?applyMethod=WEBSITE`);
  const ext = ((b.text.match(/href="(https?:\/\/[^"]+)"[^>]*>\s*Continue to the employer/) || [])[1] || "").replace(/&amp;/g, "&");
  if (!ext) return;
  const p = await fetchPage(ext, { timeoutMs: 20000 });
  if (!p.ok || !p.text) return;
  st.counts.extOk++;
  const finalHost = hostOf(p.url);
  const c = pickContacts(p.text, { fromJobPost: true, countryHint: "UK" });
  if (c.email && !emailLooksValid(c.email)) c.email = null;
  if (!c.email && !c.phone && !c.whatsapp) return;
  const emailDomain = c.email ? c.email.split("@")[1] : "";
  if (isAgency(company, htmlToText(p.text).slice(0, 20000), emailDomain)) return;
  // Pages listing many vacancies/emails are not a single posting; keep only focused pages.
  if (c.allEmails.length > 4) return;
  st.counts.extContact++;
  const ownSite = finalHost && !isPlatformDomain(finalHost) ? finalHost : null;
  const evidence = c.email ? c.emailEvidence : c.whatsapp ? c.whatsappEvidence : c.phoneEvidence;
  const res = await saveLead({
    company,
    website: ownSite ? `https://${ownSite}` : null,
    country: "UK",
    email: c.email,
    whatsapp: c.whatsapp,
    phone: c.phone,
    jobTitle: title,
    jobUrl: url,
    contactUrl: p.url,
    evidence: `${evidence} [location: ${location}]`,
    source: "workhub-dwp-ext",
    description: text.slice(0, 4000),
    externalId: `workhub:${id}`,
  });
  if (res === "created" || res === "updated") st.counts.saved++;
}

(async () => {
  const pending: string[] = JSON.parse(fs.readFileSync("scripts/sources/uk-boards/state.json", "utf8")).pendingB || [];
  console.log("pending", pending.length, "done", Object.keys(st.done).length);
  let n = 0;
  for (const id of pending) {
    if (Date.now() > DEADLINE) break;
    if (st.done[id]) continue;
    await one(id);
    st.done[id] = 1;
    if (++n % 10 === 0) {
      ck.save();
      console.log(`progress ${Object.keys(st.done).length}/${pending.length} ${JSON.stringify(st.counts)}`);
    }
  }
  ck.save();
  console.log("final", JSON.stringify(st.counts));
  printStats();
  await prisma.$disconnect();
})();
