// Job Mail (jobmail.co.za): SA job board. Saves employer postings for calling/sales roles that explicitly
// serve UK/US/AU (etc.) campaigns or clients and publish a real contact (email / WhatsApp / phone) in the ad.
import { htmlToText, decodeEntities, isTargetRole, saveLead, printStats, checkpoint, wakeDB, stats } from "../../lib/leads";
import { politeFetch, postingMarket, AGENCY_RE, CLIENT_UNNAMED_RE, contactFields, pickZA, jsonLdJobPosting, safeSave } from "./common";

const BASE = "https://www.jobmail.co.za";
const DEADLINE = Date.now() + Number(process.env.RUN_SECS || 480) * 1000;
const KWS = (process.env.KWS ? process.env.KWS.split("|") : [
  "UK campaign", "US campaign", "Australian campaign", "international campaign", "international call centre",
  "international sales", "international clients", "UK clients", "UK", "USA", "Australia", "American",
  "cold caller", "cold calling", "appointment setter", "telesales", "telemarketer", "telemarketing",
  "outbound sales", "outbound", "sales agent", "call centre agent", "call centre", "call center", "contact centre",
  "inbound sales", "remote sales", "work from home", "BDR", "SDR", "business development representative",
  "lead generation", "closer", "customer service agent", "night shift", "debt collections", "sales consultant",
]);

type Item = { id: string; url: string; title: string; company: string; poster: string; loc: string };
const cp = checkpoint("scripts/sources/za-boards/state-jobmail.json", {
  kwDone: {} as Record<string, number>,
  items: {} as Record<string, Item>,
  done: {} as Record<string, string>,
  counters: {} as Record<string, number>,
});
const S = cp.state;
const bump = (k: string) => (S.counters[k] = (S.counters[k] || 0) + 1);

function parseList(html: string): Item[] {
  const out: Item[] = [];
  const blocks = html.split(/<a class="tablinks" id="jobDetailUrl-/).slice(1);
  for (const b of blocks) {
    const m = b.match(/^(\d+)" href="([^"]+)">\s*<h3>([\s\S]*?)<\/h3>/);
    if (!m) continue;
    const rest = b.slice(0, 4000);
    const poster = (rest.match(/<span class="c-title">([^<]*)<\/span>/) || [])[1]?.trim() || "";
    const company = decodeEntities((rest.match(/<span class="company">\s*([\s\S]*?)\s*<\/span>/) || [])[1] || "").trim();
    const loc = decodeEntities((rest.match(/<div class="job-location">([^<]*)<\/div>/) || [])[1] || "").trim();
    out.push({ id: m[1], url: BASE + decodeEntities(m[2]), title: decodeEntities(m[3]).trim(), company, poster, loc });
  }
  return out;
}

const TITLE_HINT =
  /(agent|consultant|campaign|call|phone|outbound|inbound|international|\bUK\b|\bUS\b|USA|Australia|collections?|debt|night shift|remote|work from home|setter|caller|sales|closer|representative|advisor|telesales|bpo)/i;

async function crawlLists() {
  for (const kw of KWS) {
    if (Date.now() > DEADLINE) return;
    let page = S.kwDone[kw] ?? 0;
    if (page < 0) continue; // finished
    for (page = page + 1; page <= 25; page++) {
      if (Date.now() > DEADLINE) return;
      const q = kw.split(" ").map(encodeURIComponent).join("+");
      const url = page === 1 ? `${BASE}/jobs?q=${q}` : `${BASE}/jobs/page${page}?q=${q}`;
      const p = await politeFetch(url, 900);
      if (!p.ok) {
        console.log(`  list ${kw} p${page}: HTTP ${p.status}`);
        break;
      }
      const items = parseList(p.text);
      const total = Number((p.text.match(/<h1[^>]*>\s*([\d,]+)\s/) || [])[1]?.replace(/,/g, "") || 0);
      let fresh = 0;
      for (const it of items) {
        if (!S.items[it.id]) {
          S.items[it.id] = it;
          fresh++;
        }
      }
      S.kwDone[kw] = page;
      safeSave(cp);
      console.log(`  list "${kw}" p${page}: ${items.length} items, ${fresh} new (total ${total})`);
      if (!items.length || total > 5000 || (total ? page * 20 >= total : !fresh)) break; // >5000 = keyword not matched (all jobs)
    }
    S.kwDone[kw] = -1;
    safeSave(cp);
  }
}

function descBlock(html: string): string {
  const i = html.search(/id="pills-job-spec-\d+"/);
  if (i < 0) return "";
  let block = html.slice(i, i + 40000);
  const end = block.search(/Refer a friend|class="applyNow|<!-- Similar|id="pills-company/i);
  if (end > 0) block = block.slice(0, end);
  return block;
}

async function processItems() {
  const ids = Object.keys(S.items).filter(id => !S.done[id]).sort((a, b) => Number(b) - Number(a));
  console.log(`processing ${ids.length} pending items`);
  for (const id of ids) {
    if (Date.now() > DEADLINE) return;
    const it = S.items[id];
    if (/recruiter/i.test(it.poster)) {
      S.done[id] = "recruiter";
      bump("skip-recruiter");
      continue;
    }
    if (!isTargetRole(it.title) && !TITLE_HINT.test(it.title)) {
      S.done[id] = "title-filter";
      bump("skip-title");
      continue;
    }
    const p = await politeFetch(it.url, 1000);
    if (!p.ok && (p.status === 429 || p.status === 0 || p.status >= 500)) {
      bump(`retry-${p.status}`);
      continue;
    }
    if (!p.ok) {
      S.done[id] = `http-${p.status}`;
      bump(`http-${p.status}`);
      continue;
    }
    bump("fetched");
    const jp = jsonLdJobPosting(p.text);
    const title = decodeEntities(jp?.title || it.title).trim();
    const block = descBlock(p.text);
    const ldDesc = decodeEntities(String(jp?.description || ""));
    const descText = (htmlToText(block) || ldDesc).replace(/^Job Summary\s*/i, "");
    const company = decodeEntities(jp?.hiringOrganization?.name || it.company || "").trim();
    const validThrough = jp?.validThrough ? new Date(jp.validThrough) : null;
    if (validThrough && validThrough.getTime() < Date.now()) {
      S.done[id] = "expired";
      bump("skip-expired");
      continue;
    }
    if (!isTargetRole(title, descText)) {
      S.done[id] = "not-target";
      bump("skip-not-target");
      continue;
    }
    let c = pickZA(block);
    if (!c.email && !c.whatsapp && !c.phone && ldDesc) c = pickZA(ldDesc.replace(/\r?\n/g, "<br>"));
    const cf = contactFields(c);
    const market = postingMarket(title, descText);
    if (cf.any) bump("has-contact");
    if (market) bump("intl");
    if (!market) {
      S.done[id] = cf.any ? "local-with-contact" : "local";
      continue;
    }
    if (!cf.any) {
      S.done[id] = "intl-no-contact";
      bump("intl-no-contact");
      console.log(`    intl no contact: ${company} | ${title} [${market.country}]`);
      continue;
    }
    if (!company || AGENCY_RE.test(company) || CLIENT_UNNAMED_RE.test(descText)) {
      S.done[id] = "agency";
      bump("skip-agency");
      console.log(`    agency/unnamed: ${company} | ${title}`);
      continue;
    }
    const site = jp?.hiringOrganization?.url && !/jobmail\.co\.za/i.test(jp.hiringOrganization.url) ? String(jp.hiringOrganization.url) : null;
    const r = await saveLead({
      company,
      website: site,
      country: market.country,
      email: cf.email,
      whatsapp: cf.whatsapp,
      phone: cf.phone,
      jobTitle: title,
      jobUrl: it.url,
      evidence: `${cf.evidence} || market: ${market.evidence}`,
      source: "jobmail.co.za",
      description: descText.slice(0, 4000),
      externalId: `jobmail-${id}`,
    });
    S.done[id] = r;
    bump(`save-${r}`);
    safeSave(cp);
  }
}

(async () => {
  await wakeDB();
  const mode = process.argv[2] || "all";
  if (mode !== "process") await crawlLists();
  safeSave(cp);
  if (mode !== "lists") await processItems();
  safeSave(cp);
  const pending = Object.keys(S.items).filter(id => !S.done[id]).length;
  const kwLeft = KWS.filter(k => (S.kwDone[k] ?? 0) >= 0).length;
  console.log(`items=${Object.keys(S.items).length} pending=${pending} kwLeft=${kwLeft} counters=${JSON.stringify(S.counters)}`);
  printStats();
  process.exit(0);
})();
