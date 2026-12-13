// DWP Work Hub (jobs.service.gov.uk, successor of Find a Job). Direct employers often put an email/phone
// for applications in the advert text. Search cards carry the full summary, so we pre-screen on the card and
// only open detail pages that are target roles from non-agency employers.
// Usage: LEAD_AGENT=uk-boards timeout 540 npx tsx scripts/sources/uk-boards/workhub.ts [phaseB]
import { fetchPage, htmlToText, pickContacts, isTargetRole, saveLead, printStats, checkpoint, sleep, prisma } from "../../lib/leads";
import { isAgency, isPhoneRole, emailLooksValid } from "./common";

const BASE = "https://www.jobs.service.gov.uk";
const PHASE_B = process.argv.includes("phaseB");
const DEADLINE = Date.now() + (Number(process.env.RUN_SECONDS || 510)) * 1000;
const KEYWORDS = [
  "telesales", "telemarketing", "cold calling", "appointment setter", "appointment maker", "inside sales",
  "outbound sales", "sales development representative", "business development executive", "lead generation",
  "call centre sales", "sales executive", "sales advisor", "sales agent", "sales consultant", "sales representative",
  "home based sales", "contact centre", "call centre", "customer service agent", "business development",
  "renewals", "account manager sales", "sales", "customer service advisor", "customer service",
  "account executive", "telephone", "phone", "commission", "self employed", "home based", "work from home", "remote",
  "b2b", "graduate sales", "trainee sales", "insurance", "solar", "energy", "advertising", "media sales", "membership",
  "retention", "booking", "bookings", "closer", "sdr", "bdr", "lead", "calls", "inbound", "outbound", "hybrid",
];

const ckB = checkpoint("scripts/sources/uk-boards/state-workhubB.json", { doneB: {} as Record<string, 1> });
const ck = checkpoint("scripts/sources/uk-boards/state.json", {
  page: {} as Record<string, number>,
  doneKw: {} as Record<string, boolean>,
  seen: {} as Record<string, 1>,
  pendingB: [] as string[],
  doneB: {} as Record<string, 1>,
  counts: { cards: 0, target: 0, cardContact: 0, saved: 0 } as Record<string, number>,
});
const st = ck.state;
function save() {
  try {
    ck.save();
  } catch (e: any) {
    console.log("  (state save retry later: " + String(e?.code || e) + ")");
  }
}

let lastReq = 0;
async function get(url: string) {
  const wait = (PHASE_B ? 900 : 650) - (Date.now() - lastReq);
  if (wait > 0) await sleep(wait);
  lastReq = Date.now();
  let p = await fetchPage(url);
  if (p.status === 429 || p.status >= 500) {
    await sleep(15000);
    p = await fetchPage(url);
  }
  return p;
}

const tx = (s: string) => htmlToText(s || "").replace(/\s+/g, " ").trim();

type Card = { id: string; title: string; employer: string; location: string; desc: string; html: string };
function parseCards(html: string): Card[] {
  const parts = html.split(/<div data-testid="searchResultCard-/).slice(1);
  return parts.map(p => {
    const id = (p.match(/^([0-9a-f]{24})/) || [])[1] || "";
    const title = tx((p.match(/<h2[^>]*>([\s\S]*?)<\/h2>/) || [])[1]);
    const emp = p.match(/data-testid="searchResultCardEmployer"[^>]*>([\s\S]*?)<\/p>/);
    const spans = emp ? [...emp[1].matchAll(/<span[^>]*>([\s\S]*?)<\/span>/g)].map(m => tx(m[1])) : [];
    const desc = (p.match(/data-testid="searchResultCardJobDescription"[^>]*>([\s\S]*?)<\/p>/) || [])[1] || "";
    return { id, title, employer: spans[0] || "", location: (spans[1] || "").replace(/^-\s*/, ""), desc: htmlToText(desc), html: p };
  }).filter(c => c.id);
}

async function processDetail(id: string, card?: Card) {
  const url = `${BASE}/jobs/${id}`;
  const d = await get(url);
  if (!d.ok) {
    console.log(`  detail ${id} HTTP ${d.status}`);
    return;
  }
  const main = (d.text.match(/<main[\s\S]*<\/main>/) || [d.text])[0];
  const title = tx((main.match(/data-testid="pageHeading"[^>]*>([\s\S]*?)<\/h1>/) || [])[1]) || card?.title || "";
  const company = tx((main.match(/data-testid="companyName"[^>]*>([\s\S]*?)<\/td>/) || [])[1]) || card?.employer || "";
  const location = tx((main.match(/data-testid="location"[^>]*>([\s\S]*?)<\/td>/) || [])[1]);
  const remote = tx((main.match(/data-testid="remoteWorking"[^>]*>([\s\S]*?)<\/td>/) || [])[1]);
  const text = htmlToText(main);
  if (!isTargetRole(title, text) || !isPhoneRole(title)) return;
  const c = pickContacts(main, { fromJobPost: true, countryHint: "UK" });
  if (c.email && !emailLooksValid(c.email)) {
    console.log(`  ? dropped malformed email ${c.email}`);
    c.email = null;
  }
  const emailDomain = c.email ? c.email.split("@")[1] : "";
  if (isAgency(company, text, emailDomain)) {
    console.log(`  - agency skip: ${company} | ${title}`);
    return;
  }
  if (!c.email && !c.phone && !c.whatsapp) return;
  const evidence = c.email ? c.emailEvidence : c.whatsapp ? c.whatsappEvidence : c.phoneEvidence;
  const r = await saveLead({
    company,
    country: "UK",
    email: c.email,
    whatsapp: c.whatsapp,
    phone: c.phone,
    jobTitle: title,
    jobUrl: url,
    evidence: `${evidence} [location: ${location}${remote ? "; " + remote : ""}]`,
    source: "workhub-dwp",
    description: text.slice(0, 4000),
    externalId: `workhub:${id}`,
  });
  if (r === "created" || r === "updated") st.counts.saved++;
}

async function phaseA() {
  for (const kw of KEYWORDS) {
    if (st.doneKw[kw]) continue;
    let emptyRun = 0;
    for (let pg = (st.page[kw] || 0) + 1; pg <= 70; pg++) {
      if (Date.now() > DEADLINE) return false;
      const url = `${BASE}/jobs/search?keywords=${encodeURIComponent(kw)}&resultsPerPage=30&pageNumber=${pg}`;
      const p = await get(url);
      if (!p.ok) {
        console.log(`search ${kw} p${pg} HTTP ${p.status}`);
        if (p.status === 403) return false;
        break;
      }
      const cards = parseCards(p.text);
      const total = Number(((p.text.match(/of <strong>([\d,]+)<\/strong>/) || [])[1] || "0").replace(/,/g, ""));
      let targets = 0, fresh = 0, contacts = 0;
      for (const card of cards) {
        st.counts.cards++;
        if (!isTargetRole(card.title, card.desc) || !isPhoneRole(card.title)) continue;
        targets++;
        if (st.seen[card.id]) continue;
        st.seen[card.id] = 1;
        fresh++;
        st.counts.target++;
        if (isAgency(card.employer, card.desc)) continue;
        const cc = pickContacts(card.desc, { fromJobPost: true, countryHint: "UK" });
        if (cc.email || cc.phone || cc.whatsapp) {
          contacts++;
          st.counts.cardContact++;
          await processDetail(card.id, card);
        } else st.pendingB.push(card.id);
      }
      st.page[kw] = pg;
      save();
      console.log(`[${kw}] p${pg}/${Math.ceil(total / 30)} cards=${cards.length} target=${targets} fresh=${fresh} withContact=${contacts}`);
      if (!cards.length || pg * 30 >= total) break;
      emptyRun = targets === 0 ? emptyRun + 1 : 0;
      if (emptyRun >= 3) break;
    }
    st.doneKw[kw] = true;
    save();
  }
  return true;
}

async function phaseB() {
  // Detail pages of target cards whose summary had no contact (contacts may sit in other sections).
  // Runs alongside phase A, so it keeps its own state file and never writes state.json.
  const doneB = ckB.state.doneB;
  for (const id of st.pendingB) {
    if (Date.now() > DEADLINE) break;
    if (doneB[id]) continue;
    await processDetail(id);
    doneB[id] = 1;
    if (Object.keys(doneB).length % 10 === 0) ckB.save();
  }
  ckB.save();
}

(async () => {
  if (!PHASE_B) {
    const finished = await phaseA();
    console.log("phaseA finished:", finished);
    save();
  } else await phaseB();
  console.log("counts", JSON.stringify(st.counts), "pendingB", st.pendingB.length, "doneB", Object.keys(ckB.state.doneB).length);
  printStats();
  await prisma.$disconnect();
})();
