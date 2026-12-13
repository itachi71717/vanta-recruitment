// Reed API: Reed strips contact details from adverts, so for direct (non-agency) employers we follow the
// advert's externalUrl (the same job posted on the employer's own site / ATS) and read the apply contact there.
// Usage: LEAD_AGENT=uk-boards timeout 540 npx tsx scripts/sources/uk-boards/reed.ts
import { fetchPage, fetchJson, htmlToText, pickContacts, isTargetRole, isPlatformDomain, saveLead, printStats, checkpoint, sleep, prisma } from "../../lib/leads";
import { isAgency, isPhoneRole, emailLooksValid } from "./common";

const AUTH = "Basic " + Buffer.from(`${process.env.REED_API_KEY || "559c831c-193f-4600-80c6-ab99c00974a7"}:`).toString("base64");
const DEADLINE = Date.now() + Number(process.env.RUN_SECONDS || 510) * 1000;
const KEYWORDS = [
  "telesales", "telemarketing", "cold calling", "appointment setter", "appointment maker", "inside sales",
  "business development executive", "sales development representative", "lead generation", "outbound sales",
  "sales executive home based", "call centre sales", "customer service advisor phone", "telephone sales",
  "b2b sales executive", "sales advisor", "renewals", "sales executive", "business development",
];

const ck = checkpoint("scripts/sources/uk-boards/state-reed.json", {
  skip: {} as Record<string, number>,
  doneKw: {} as Record<string, boolean>,
  seen: {} as Record<string, 1>,
  counts: { results: 0, candidates: 0, external: 0, extContact: 0, saved: 0 } as Record<string, number>,
});
const st = ck.state;

let lastApi = 0;
async function api(url: string) {
  const wait = 450 - (Date.now() - lastApi);
  if (wait > 0) await sleep(wait);
  lastApi = Date.now();
  let r = await fetchJson(url, { headers: { Authorization: AUTH } });
  if (r.status === 429) {
    console.log("reed 429, backing off");
    await sleep(30000);
    r = await fetchJson(url, { headers: { Authorization: AUTH } });
  }
  return r;
}

const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};

async function handle(r: any) {
  const d = await api(`https://www.reed.co.uk/api/1.0/jobs/${r.jobId}`);
  if (!d.ok || !d.data) return;
  const job = d.data;
  const desc = htmlToText(job.jobDescription || "");
  if (isAgency(job.employerName || r.employerName, desc)) return;
  const ext: string = job.externalUrl || "";
  if (!ext) return;
  st.counts.external++;
  const p = await fetchPage(ext, { timeoutMs: 20000 });
  if (!p.ok || !p.text) return;
  const finalHost = hostOf(p.url);
  if (/reed\.co\.uk$/.test(finalHost)) return;
  const c = pickContacts(p.text, { fromJobPost: true, countryHint: "UK" });
  if (c.email && !emailLooksValid(c.email)) c.email = null;
  const emailDomain = c.email ? c.email.split("@")[1] : "";
  if (!c.email && !c.phone && !c.whatsapp) return;
  if (isAgency(job.employerName, htmlToText(p.text).slice(0, 20000), emailDomain)) return;
  st.counts.extContact++;
  const ownSite = finalHost && !isPlatformDomain(finalHost) ? finalHost : null;
  const evidence = c.email ? c.emailEvidence : c.whatsapp ? c.whatsappEvidence : c.phoneEvidence;
  const res = await saveLead({
    company: job.employerName,
    domain: ownSite && emailDomain && emailDomain.endsWith(ownSite.split(".").slice(-2).join(".")) ? ownSite : null,
    website: ownSite ? `https://${ownSite}` : null,
    country: "UK",
    email: c.email,
    whatsapp: c.whatsapp,
    phone: c.phone,
    jobTitle: job.jobTitle,
    jobUrl: job.jobUrl || `https://www.reed.co.uk/jobs/${r.jobId}`,
    contactUrl: p.url,
    evidence: `${evidence} [location: ${job.locationName || ""}]`,
    source: "reed-external",
    description: desc.slice(0, 4000),
    externalId: `reed:${r.jobId}`,
  });
  if (res === "created" || res === "updated") st.counts.saved++;
}

(async () => {
  outer: for (const kw of KEYWORDS) {
    if (st.doneKw[kw]) continue;
    for (let skip = st.skip[kw] || 0; skip < 1500; skip += 100) {
      if (Date.now() > DEADLINE) break outer;
      const s = await api(`https://www.reed.co.uk/api/1.0/search?keywords=${encodeURIComponent(kw)}&resultsToTake=100&resultsToSkip=${skip}`);
      if (!s.ok) {
        console.log(`search ${kw} ${skip} HTTP ${s.status} ${s.error?.slice(0, 100)}`);
        if (s.status === 403 || s.status === 401) break outer;
        break;
      }
      const results: any[] = s.data?.results || [];
      let cand = 0;
      for (const r of results) {
        if (st.seen[r.jobId]) continue;
        if (Date.now() > DEADLINE) {
          ck.save();
          break outer;
        }
        st.counts.results++;
        if (isTargetRole(r.jobTitle || "", r.jobDescription || "") && isPhoneRole(r.jobTitle || "") && !isAgency(r.employerName || "", r.jobDescription || "")) {
          cand++;
          st.counts.candidates++;
          await handle(r);
        }
        st.seen[r.jobId] = 1;
      }
      st.skip[kw] = skip + 100;
      ck.save();
      console.log(`[${kw}] skip=${skip} total=${s.data?.totalResults} results=${results.length} candidates=${cand} counts=${JSON.stringify(st.counts)}`);
      if (results.length < 100) break;
    }
    if (Date.now() < DEADLINE) {
      st.doneKw[kw] = true;
      ck.save();
    }
  }
  ck.save();
  printStats();
  await prisma.$disconnect();
})();
