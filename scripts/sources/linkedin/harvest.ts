// LinkedIn public guest job endpoints (no login): search cards -> job detail -> contacts in the description.
// Conservative pacing: one request every ~2-3 s with jitter; 429/999/authwall => pause 90 s; 3 consecutive blocks => stop LinkedIn.
// Resumable via checkpoint(). Run: LEAD_AGENT=linkedin timeout 540 npx tsx scripts/sources/linkedin/harvest.ts
import {
  fetchPage, htmlToText, decodeEntities, pickContacts, isTargetRole, guessCountry, saveLead, printStats,
  checkpoint, sleep, prisma, db, isPlatformDomain, type Page,
} from "../../lib/leads";

const STATE_FILE = "scripts/sources/linkedin/state.json";
const RUN_BUDGET_MS = Number(process.env.LI_BUDGET_MS || 505_000);
const DETAIL_CAP = Number(process.env.LI_DETAIL_CAP || 1500);
const T0 = Date.now();

// Contact-signal queries first: LinkedIn keyword search also matches the description text, so phrases like
// "resume to" / "CV to" / whatsapp / gmail surface postings that publish an application contact.
const US = "United States", UK = "United Kingdom", AU = "Australia";
const ALL = [US, UK, AU];
const QUERIES: { kw: string; locs: string[]; pages: number }[] = [
  { kw: '"appointment setter" "resume to"', locs: ALL, pages: 6 },
  { kw: '"cold calling" "resume to"', locs: [US, AU], pages: 6 },
  { kw: '"cold calling" "CV to"', locs: [UK, AU], pages: 6 },
  { kw: 'telesales "CV to"', locs: [UK, AU], pages: 6 },
  { kw: 'telemarketing "resume to"', locs: [US, AU], pages: 5 },
  { kw: '"appointment setting" gmail', locs: ALL, pages: 4 },
  { kw: '"cold calling" gmail', locs: ALL, pages: 4 },
  { kw: '"inside sales" "resume to"', locs: [US], pages: 8 },
  { kw: '"sales representative" "resume to"', locs: [US], pages: 10 },
  { kw: '"sales executive" "CV to"', locs: [UK, AU], pages: 8 },
  { kw: '"business development" "CV to"', locs: [UK, AU], pages: 6 },
  { kw: '"remote closer" whatsapp', locs: ALL, pages: 3 },
  { kw: '"high ticket" closer "resume to"', locs: [US], pages: 3 },
  { kw: '"cold calling" "call or text"', locs: [US], pages: 4 },
  { kw: '"appointment setter" whatsapp', locs: ALL, pages: 5 },
  { kw: '"cold caller" whatsapp', locs: ALL, pages: 5 },
  { kw: 'telemarketer whatsapp', locs: ALL, pages: 4 },
  { kw: '"sales" whatsapp remote', locs: ALL, pages: 5 },
  // generic assigned keywords
  { kw: "appointment setter", locs: ALL, pages: 20 },
  { kw: "cold caller", locs: ALL, pages: 15 },
  { kw: "telemarketer", locs: ALL, pages: 15 },
  { kw: "remote closer", locs: ALL, pages: 10 },
  { kw: "telesales", locs: [UK, AU, US], pages: 15 },
  { kw: "setter", locs: ALL, pages: 8 },
  { kw: "call center sales", locs: ALL, pages: 10 },
  { kw: "lead generation specialist", locs: ALL, pages: 10 },
  { kw: "outbound sales", locs: ALL, pages: 10 },
  { kw: "inside sales representative", locs: ALL, pages: 12 },
  { kw: "sales development representative", locs: ALL, pages: 12 },
  { kw: "business development representative", locs: ALL, pages: 12 },
];
const LOC_CODE: Record<string, string> = { [US]: "US", [UK]: "UK", [AU]: "AU" };

type Card = { id: string; title: string; company: string; companyUrl: string; location: string; url: string; date: string; kw: string; loc: string };
type NoContact = { id: string; company: string; companyUrl: string; country: string; title: string; url: string; site: string[]; applyUrl: string };

const ck = checkpoint(STATE_FILE, {
  searchDone: {} as Record<string, number>, // "kw|loc|start" -> cards on page
  exhausted: {} as Record<string, boolean>, // "kw|loc"
  details: {} as Record<string, string>, // jobId -> outcome
  perCompany: {} as Record<string, number>, // normalized company -> detail fetches
  savedCompanies: {} as Record<string, string>, // normalized company -> outcome
  noContact: [] as NoContact[],
  pending: [] as Card[],
  consecutiveBlocks: 0,
  stopped: false,
  stoppedReason: "",
  requests: 0,
  detailCount: 0,
  withContact: 0,
  saved: {} as Record<string, number>,
  blocksSeen: 0,
  gapMs: 3500,
  okStreak: 0,
  blockLog: [] as string[],
});
const S = ck.state;

const norm = (s: string) => (s || "").toLowerCase().replace(/&amp;/g, "&").replace(/[^a-z0-9]+/g, " ").replace(/\b(inc|llc|ltd|limited|pty|plc|corp|corporation|co|company|group|the)\b/g, "").replace(/\s+/g, " ").trim();
const clean = (s?: string) => decodeEntities(htmlToText(s || "")).replace(/\s+/g, " ").trim();

// Third-party recruiters / job aggregators (not the real hiring company).
const AGENCY_NAME =
  /(recruit|staffing|personnel|resourcing|talent|headhunt|executive search|search group|search partners|placement|employment (?:agency|services|solutions)|workforce solutions|manpower|jobs? via|job board|hiring solutions|hr solutions|people solutions|\bjobot\b|lensa|\bdice\b|jobright|jobgether|hire ?feed|get it recruit|virtual vocations|jooble|bebee|ziprecruiter|indeed|glassdoor|monster|careerbuilder|snagajob|crossover|\bturing\b|toptal|dataannotation|outlier|remotasks|\bappen\b|patterned learning|clickjobs|jobleads|jobs for humanity|ladders|career ?builder|hirebus|hiring ?cafe|work ?from ?home ?jobs|remote ?jobs|jobs ?(?:ai|now|hub|direct))/i;
const BIG_STAFFING =
  /^(robert half|insight global|aerotek|teksystems|randstad|adecco|kforce|kelly|kelly services|manpowergroup|hays|reed|michael page|pagegroup|page group|robert walters|harvey nash|pertemps|allegis|actalent|aston carter|beacon hill|vaco|apex systems|motion recruitment|cybercoders|express employment professionals|spherion|staffmark|volt|pridestaff|nesco|lancesoft|cynet systems|diverse lynx|mindlance|collabera|compunnel|vdart|hirequest|addison group|lhh|korn ferry|hudson|yoh|akkodis|modis|kavaliro|russell tobin|atrium|cross country|amn healthcare|tandym|creative circle|aquent|solomon page|the judge group|judge group|ettain|tek ninjas|ascendion|infosys|cognizant|wipro|tata consultancy services|accenture|deloitte|capgemini|genpact|hcltech|tech mahindra)$/i;
const BIG_CO =
  /^(amazon|amazon web services|aws|google|microsoft|salesforce|oracle|ibm|verizon|at&t|t-mobile|comcast|spectrum|charter communications|cox communications|adp|paychex|cintas|aflac|state farm|allstate|farmers insurance|liberty mutual|progressive|geico|nationwide|bank of america|wells fargo|jpmorgan chase|jpmorgan chase & co|chase|citi|capital one|american express|teleperformance|concentrix|ttec|alorica|foundever|sitel|conduent|sutherland|startek|hilton|marriott international|enterprise mobility|hertz|ups|fedex|dhl|uline|grainger|fastenal|sherwin-williams|the home depot|lowe's companies, inc.|walmart|target|costco|best buy|apple|dell technologies|hp|hewlett packard enterprise|cisco|linkedin|meta|zoominfo|hubspot|gartner|yelp|thomson reuters|lexisnexis|experian|equifax|transunion|siemens|honeywell|ge healthcare|philips|medtronic|stryker|johnson & johnson|pfizer|vivint|adt|sunrun|tesla|trane technologies|carrier|lennox|rentokil terminix|terminix|orkin|aramark|sodexo|compass group|frontier communications|lumen|lumen technologies|bt group|vodafone|sky|virgin media o2|telstra|optus|dyson|unilever|barclays|hsbc|lloyds banking group|natwest group|santander|aviva|allianz|axa|zurich|servicenow|workday|snowflake|datadog|okta|adobe|intuit|paypal|stripe|shopify|uber|lyft|doordash|instacart|airbnb|expedia group|sap|vmware|lenovo|xerox|canon|ricoh|konica minolta|pitney bowes|toast|gusto|rippling|deel|zendesk|twilio|atlassian|canva|xero|myob|seek|commonwealth bank|westpac|anz|nab|woolworths group|coles group|bupa|medibank|cvs health|walgreens|unitedhealth group|unitedhealthcare|optum|humana|cigna|cigna healthcare|aetna|elevance health|kaiser permanente|centene corporation|molina healthcare|hca healthcare|mckesson|cardinal health|sysco|us foods|pepsico|the coca-cola company|nestle|procter & gamble|3m|caterpillar|john deere|ford motor company|general motors|toyota|carmax|carvana|autonation|penske|ryder|xpo|j.b. hunt transport services|c.h. robinson|total quality logistics|tql|echo global logistics|coyote logistics|arrive logistics|uber freight|landstar|schneider|knight-swift|old dominion freight line|automatic data processing|paycom|paylocity|ukg|dayforce|ceridian|gong|outreach|clari|apollo.io|6sense|zoom|zoom communications|ringcentral|dialpad|8x8|five9|genesys|nice|talkdesk|vonage|mitel|avaya|bloomberg|s&p global|moody's|fiserv|fis|global payments|worldpay|block|square|clover|heartland|nuvei|adyen|wise|revolut|monzo|starling bank|klarna|affirm|sofi|robinhood|coinbase|kraken|grant thornton|kpmg|pwc|ey|bdo|rsm)$/i;
const AGENCY_DESC =
  /(on behalf of (?:our|a|my) (?:client|customer)|\bour client(?:,| is | are | has |'s )|\bmy client(?:,| is | are | has )|we are (?:recruiting|partnering|working) (?:on behalf|with a client|for a client|for our client)|recruiting for (?:a|our) client|exclusive(?:ly)? (?:partnered|working) with (?:a|our) client|is an equal opportunity staffing)/i;
const BAD_SETTER = /(tile|stone|type|jewel|diamond|brick|block|pin|form|precast|sod|carpet|marble|granite|tool|die|machine|mold|mould|press|rig|steel|iron|pole|post|fence|stair|cabinet|door|window|glass|line|grade|plate|bone|production|crane|tire|tyre)\s*-?\s*setters?\b/i;
const BAD_CLOSER = /(loan|title|mortgage|escrow|closing|real estate|settlement|construction|post)\s*-?\s*closers?\b|\bcloser\s*(?:i{1,3}|1|2|3)?\s*[-–(]?\s*(?:mortgage|loan|title|escrow)/i;
const NOT_SALES = /(nurse|rn\b|lpn|physician|therapist|engineer(?!.*sales)|developer|software|accountant|cook|chef|driver|warehouse|forklift|electrician|plumber|mechanic|technician(?!.*sales)|pharmac|dental hygienist|teacher|tutor)/i;

function cardWanted(c: Card): string | null {
  const t = c.title;
  if (!isTargetRole(t, "")) {
    // allow generic assistant/agent titles; description check happens after fetching
    if (!/(assistant|agent|representative|specialist|associate|caller|\bva\b)/i.test(t)) return "not-target-title";
  }
  if (/setter/i.test(t) && BAD_SETTER.test(t)) return "bad-setter";
  if (/setter/i.test(t) && !/(appointment|appt|sales|call|lead|remote|ticket|closer|phone|booking|dial|virtual|setter$|^setter)/i.test(t)) return "bad-setter";
  if (BAD_CLOSER.test(t)) return "bad-closer";
  if (NOT_SALES.test(t) && !/(sales|setter|caller|telemarket|business development|sdr|bdr|closer)/i.test(t)) return "not-sales";
  if (AGENCY_NAME.test(c.company) || BIG_STAFFING.test(c.company.trim())) return "agency";
  if (BIG_CO.test(c.company.trim())) return "big-co";
  return null;
}

function countryOf(location: string, fallback: string, desc = ""): string {
  const l = location || "";
  if (/united states/i.test(l) || /, (?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)$/.test(l.trim())) return "US";
  if (/united kingdom|england|scotland|wales|northern ireland/i.test(l)) return "UK";
  if (/australia|new south wales|queensland|tasmania|northern territory|australian capital/i.test(l)) return "AU";
  if (/canada|ontario|british columbia|alberta|quebec|manitoba|saskatchewan|nova scotia/i.test(l)) return "CA";
  if (/new zealand/i.test(l)) return "NZ";
  if (/\bireland\b/i.test(l)) return "IE";
  if (/philippines|india|pakistan|nigeria|kenya|south africa|egypt|mexico|colombia/i.test(l)) return "OTHER";
  // metros like "Greater Chicago Area" keep the search country; guessCountry only as weak fallback for blank
  if (l.trim()) return fallback;
  return guessCountry(desc.slice(0, 3000), fallback);
}

function parseCards(html: string, kw: string, loc: string): Card[] {
  const out: Card[] = [];
  for (const part of html.split(/<li>/).slice(1)) {
    const id = part.match(/urn:li:jobPosting:(\d+)/)?.[1];
    if (!id) continue;
    const title = clean(part.match(/<h3 class="base-search-card__title">([\s\S]*?)<\/h3>/)?.[1]);
    const compBlock = part.match(/<h4 class="base-search-card__subtitle">([\s\S]*?)<\/h4>/)?.[1] || "";
    const company = clean(compBlock);
    const companyUrl = (compBlock.match(/href="([^"?]+)/)?.[1] || "").replace(/&amp;/g, "&");
    const location = clean(part.match(/job-search-card__location">([\s\S]*?)<\/span>/)?.[1]);
    const url = (part.match(/href="(https:\/\/[a-z]{2,3}\.linkedin\.com\/jobs\/view\/[^"?]+)/)?.[1] || `https://www.linkedin.com/jobs/view/${id}`).replace(/&amp;/g, "&");
    const date = part.match(/datetime="([^"]+)"/)?.[1] || "";
    out.push({ id, title, company, companyUrl, location, url, date, kw, loc });
  }
  return out;
}

let lastReq = 0;
async function liFetch(url: string): Promise<Page | "stop" | "gone"> {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (S.stopped) return "stop";
    // adaptive pacing: base gap grows after a 429 and slowly relaxes back towards ~2.5 s
    const gap = (S.gapMs || 2500) * (0.85 + Math.random() * 0.4);
    const wait = lastReq + gap - Date.now();
    if (wait > 0) await sleep(wait);
    lastReq = Date.now();
    S.requests++;
    const p = await fetchPage(url, { timeoutMs: 20000 });
    const blocked = p.status === 429 || p.status === 999 || /authwall|checkpoint\/challenge|\/login\b|uas\/login/i.test(p.url);
    if (blocked) {
      S.consecutiveBlocks++;
      S.blocksSeen++;
      S.blockLog.push(`${new Date().toISOString()} status=${p.status} req#${S.requests} gap=${S.gapMs}`);
      S.gapMs = Math.min(9000, Math.round((S.gapMs || 2500) * 1.6));
      S.okStreak = 0;
      console.log(`  !! BLOCK status=${p.status} url=${p.url.slice(0, 120)} consecutive=${S.consecutiveBlocks}`);
      if (S.consecutiveBlocks >= 3) {
        S.stopped = true;
        S.stoppedReason = `3 consecutive blocks at ${new Date().toISOString()} (last status ${p.status})`;
        ck.save();
        return "stop";
      }
      ck.save();
      await sleep(90_000);
      continue;
    }
    S.consecutiveBlocks = 0;
    S.okStreak = (S.okStreak || 0) + 1;
    if (S.okStreak >= 40) {
      S.gapMs = Math.max(2500, Math.round((S.gapMs || 2500) * 0.9));
      S.okStreak = 0;
    }
    if (p.status === 404 || p.status === 410 || p.status === 400) return "gone";
    if (!p.ok) {
      console.log(`  ? status=${p.status} ${p.error || ""} ${url.slice(0, 120)}`);
      if (p.status === 0 || p.status >= 500) {
        await sleep(5000);
        continue;
      }
      return "gone";
    }
    return p;
  }
  return "gone";
}

function extractDetail(html: string) {
  const i = html.indexOf("show-more-less-html__markup");
  let markup = "";
  if (i >= 0) {
    const start = html.indexOf(">", i) + 1;
    let end = html.indexOf("show-more-less-html__button", start);
    if (end < 0) end = html.indexOf("description__job-criteria-list", start);
    if (end < 0) end = Math.min(html.length, start + 40000);
    end = html.lastIndexOf("<", end);
    markup = html.slice(start, end);
  }
  const crit: Record<string, string> = {};
  for (const m of html.matchAll(/description__job-criteria-subheader">([\s\S]*?)<\/h3>\s*<span[^>]*>([\s\S]*?)<\/span>/g)) crit[clean(m[1])] = clean(m[2]);
  let poster = "";
  let posterTitle = "";
  const mi = html.indexOf("message-the-recruiter");
  if (mi >= 0) {
    const chunk = html.slice(mi, mi + 8000);
    poster = clean(chunk.match(/base-main-card__title[^>]*>([\s\S]*?)<\/h3>/)?.[1]);
    posterTitle = clean(chunk.match(/base-main-card__subtitle[^>]*>([\s\S]*?)<\/h4>/)?.[1]);
  }
  const location = clean(html.match(/topcard__flavor topcard__flavor--bullet">([\s\S]*?)<\/span>/)?.[1]);
  let applyUrl = "";
  const ap = html.match(/<code id="applyUrl"[^>]*><!--"([^"]+)"-->/);
  if (ap) {
    const raw = decodeEntities(ap[1]);
    try {
      const u = new URL(raw);
      applyUrl = u.searchParams.get("url") || raw;
    } catch {
      applyUrl = raw;
    }
  }
  return { markup, crit, poster, posterTitle, location, applyUrl };
}

function siteCandidates(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\b(?:https?:\/\/)?(?:www\.)?([a-z0-9][a-z0-9-]{1,62}(?:\.[a-z0-9-]{2,62})*\.(?:com|co|io|net|org|us|uk|co\.uk|com\.au|au|ca|ai|biz|info|agency|group|solutions|health|law|ly|me))\b(?:\/[^\s"<>)]*)?/gi)) {
    const d = m[1].toLowerCase();
    if (/@/.test(text.slice(Math.max(0, m.index! - 1), m.index!))) continue; // part of an email
    if (isPlatformDomain(d) || /(linkedin|calendly|zoom\.us|youtube|bit\.ly|forms\.gle|google|facebook|instagram|tiktok|glassdoor|indeed)/.test(d)) continue;
    if (d.split(".")[0].length < 3) continue;
    out.add(d);
  }
  return [...out].slice(0, 5);
}

async function loadExisting(): Promise<Map<string, boolean>> {
  const rows = await db(() => prisma.company.findMany({ select: { name: true, email: true, whatsapp: true, phone: true } }));
  const m = new Map<string, boolean>();
  for (const r of rows) {
    const k = norm(r.name);
    if (!k) continue;
    m.set(k, (m.get(k) || false) || !!(r.email || r.whatsapp || r.phone));
  }
  return m;
}

const timeLeft = () => RUN_BUDGET_MS - (Date.now() - T0);

async function processCard(c: Card, existing: Map<string, boolean>): Promise<void> {
  if (S.details[c.id]) return;
  const ck2 = norm(c.company);
  const why = cardWanted(c);
  if (why) {
    S.details[c.id] = "skip:" + why;
    return;
  }
  if (S.savedCompanies[ck2]) {
    S.details[c.id] = "skip:company-saved";
    return;
  }
  if (existing.get(ck2)) {
    S.details[c.id] = "skip:in-db-with-contact";
    return;
  }
  if ((S.perCompany[ck2] || 0) >= 1) {
    S.details[c.id] = "skip:company-cap";
    return;
  }
  if (S.detailCount >= DETAIL_CAP) return;
  const p = await liFetch(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${c.id}`);
  if (p === "stop") return;
  S.detailCount++;
  S.perCompany[ck2] = (S.perCompany[ck2] || 0) + 1;
  if (p === "gone") {
    S.details[c.id] = "gone";
    return;
  }
  const d = extractDetail(p.text);
  const descText = clean(d.markup);
  if (!descText) {
    S.details[c.id] = "no-desc";
    return;
  }
  if (!isTargetRole(c.title, descText)) {
    S.details[c.id] = "not-target";
    return;
  }
  if (/staffing and recruiting/i.test(d.crit["Industries"] || "") || AGENCY_DESC.test(descText)) {
    S.details[c.id] = "agency";
    console.log(`  - agency: ${c.company} | ${c.title}`);
    return;
  }
  const country = countryOf(d.location || c.location, c.loc, descText);
  if (country === "OTHER") {
    S.details[c.id] = "non-target-country";
    return;
  }
  const contacts = pickContacts(d.markup, { fromJobPost: true, countryHint: country });
  if (!contacts.email && !contacts.whatsapp && !contacts.phone) {
    S.details[c.id] = "no-contact" + (contacts.rejected.length ? `(${contacts.rejected.map(r => r.reason).join(",")})` : "");
    console.log(`  . no-contact | ${c.company} | ${c.title.slice(0, 50)} | desc=${descText.length}${/@|whats ?app|resume to|cv to/i.test(descText) ? " | mentions: " + (descText.match(/.{0,60}(?:@|whats ?app|resume to|cv to).{0,60}/i)?.[0] || "") : ""}`);
    S.noContact.push({ id: c.id, company: c.company, companyUrl: c.companyUrl, country, title: c.title, url: c.url, site: siteCandidates(descText), applyUrl: d.applyUrl });
    return;
  }
  S.withContact++;
  const evidence = [contacts.email ? contacts.emailEvidence : "", contacts.whatsapp ? contacts.whatsappEvidence : "", contacts.phone ? contacts.phoneEvidence : ""]
    .filter(Boolean)
    .join(" || ");
  const sites = siteCandidates(descText);
  const emailDom = contacts.email ? contacts.email.split("@")[1] : "";
  const domain = sites.find(s => emailDom && (s === emailDom || s.endsWith("." + emailDom) || emailDom.endsWith("." + s))) || null;
  const res = await saveLead({
    company: c.company,
    domain,
    website: domain ? `https://${domain}` : null,
    country,
    email: contacts.email,
    whatsapp: contacts.whatsapp,
    phone: contacts.phone,
    contactName: d.poster || null,
    contactTitle: d.poster ? d.posterTitle || null : null,
    jobTitle: c.title,
    jobUrl: c.url,
    evidence,
    source: "linkedin-guest",
    description: descText.slice(0, 5000),
    externalId: `linkedin:${c.id}`,
  });
  S.details[c.id] = "save:" + res;
  S.saved[res] = (S.saved[res] || 0) + 1;
  if (res === "created" || res === "updated") S.savedCompanies[ck2] = res;
  console.log(`  => ${res} | ${c.company} [${country}] ${contacts.email || ""} ${contacts.whatsapp ? "WA " + contacts.whatsapp : ""} ${contacts.phone ? "tel " + contacts.phone : ""} | ${c.title.slice(0, 60)}${d.poster ? " | poster: " + d.poster : ""}`);
}

async function main() {
  if (S.stopped) {
    console.log("LinkedIn stopped earlier:", S.stoppedReason);
    return;
  }
  const lastBlock = S.blockLog.length ? Date.parse(S.blockLog[S.blockLog.length - 1].split(" ")[0]) : 0;
  if (lastBlock && Date.now() - lastBlock < 90_000) {
    console.log(`waiting ${Math.round((90_000 - (Date.now() - lastBlock)) / 1000)}s after last block`);
    await sleep(90_000 - (Date.now() - lastBlock));
  }
  const existing = await loadExisting();
  console.log(`existing companies with contact: ${[...existing.values()].filter(Boolean).length}; details so far ${S.detailCount}, requests ${S.requests}`);
  if (!(await drainPending(existing))) return finish();
  outer: for (const q of QUERIES) {
    const kw = q.kw;
    for (const locName of q.locs) {
      const locCode = LOC_CODE[locName];
      const key = `${kw}|${locName}`;
      if (S.exhausted[key]) continue;
      let dry = 0;
      for (let page = 0; page < q.pages; page++) {
        if (timeLeft() < 15_000 || S.stopped || S.detailCount >= DETAIL_CAP) break outer;
        const start = page * 10;
        const skey = `${key}|${start}`;
        if (S.searchDone[skey] !== undefined) continue;
        const url = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${encodeURIComponent(kw)}&location=${encodeURIComponent(locName)}&f_TPR=r1209600&start=${start}`;
        const p = await liFetch(url);
        if (p === "stop") break outer;
        if (p === "gone") {
          S.searchDone[skey] = 0;
          S.exhausted[key] = true;
          ck.save();
          break;
        }
        const cards = parseCards(p.text, kw, locCode);
        S.searchDone[skey] = cards.length;
        const fresh = cards.filter(c => !S.details[c.id] && !S.pending.some(q => q.id === c.id));
        console.log(`[search] ${kw} | ${locName} | start=${start} cards=${cards.length} new=${fresh.length} (t=${Math.round((Date.now() - T0) / 1000)}s req=${S.requests} det=${S.detailCount})`);
        ck.save();
        if (!cards.length) {
          S.exhausted[key] = true;
          ck.save();
          break;
        }
        S.pending.push(...fresh);
        ck.save();
        if (!(await drainPending(existing))) break outer;
        // stop paging a keyword/location once pages stop producing anything new
        dry = fresh.length === 0 ? dry + 1 : 0;
        if (dry >= 2) {
          S.exhausted[key] = true;
          ck.save();
          break;
        }
        if (page === q.pages - 1) S.exhausted[key] = true;
      }
    }
  }
  await finish();
}

async function drainPending(existing: Map<string, boolean>): Promise<boolean> {
  while (S.pending.length) {
    if (timeLeft() < 8_000 || S.stopped || S.detailCount >= DETAIL_CAP) return false;
    await processCard(S.pending[0], existing);
    S.pending.shift();
    ck.save();
  }
  return true;
}

async function finish() {
  ck.save();
  const outcomes: Record<string, number> = {};
  for (const v of Object.values(S.details)) {
    const k = v.replace(/\(.*$/, "");
    outcomes[k] = (outcomes[k] || 0) + 1;
  }
  console.log(`\nrun done in ${Math.round((Date.now() - T0) / 1000)}s | total requests=${S.requests} details=${S.detailCount} withContact=${S.withContact} noContactQueue=${S.noContact.length} blocks=${S.blocksSeen} stopped=${S.stopped}`);
  console.log("outcomes:", JSON.stringify(outcomes));
  console.log("saved (cumulative):", JSON.stringify(S.saved));
  printStats();
  await prisma.$disconnect();
}

main().catch(async e => {
  console.error("fatal", e);
  ck.save();
  await prisma.$disconnect();
  process.exit(1);
});
