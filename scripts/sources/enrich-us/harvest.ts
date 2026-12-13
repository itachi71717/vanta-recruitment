// enrich-us: companies PROVEN hiring in the US (Adzuna API) -> contact in the posting itself ->
// otherwise the company's own website hiring inbox (careers@/jobs@/hr@... or email in explicit hiring context).
// Modes:  collect  = page through Adzuna US for target keywords, store postings by company (postings.json)
//         enrich   = for each company: posting details page, then company-site crawl; save via saveLead()
// Env: RUN_SECONDS (default 510), CONC (default 6), SHARD=i/n, LIMIT, VERBOSE=1
import {
  fetchJson, fetchPage, htmlToText, decodeEntities, pickContacts, isTargetRole, saveLead, printStats,
  checkpoint, sleep, prisma, sameSite, stats, type Page, type Contacts,
} from "../../lib/leads";
import * as fs from "fs";

const DIR = "scripts/sources/enrich-us";
const RUN_SECONDS = Number(process.env.RUN_SECONDS || 510);
const DEADLINE = Date.now() + RUN_SECONDS * 1000;
const timeLeft = () => DEADLINE - Date.now();
const MODE = process.argv[2] || "enrich";
const CONC = Number(process.env.CONC || 6);
const [SHARD_I, SHARD_N] = (process.env.SHARD || "0/1").split("/").map(Number);
const LIMIT = Number(process.env.LIMIT || 1e9);
const VERBOSE = !!process.env.VERBOSE;
const ADZ_ID = "89ce6f65";
const ADZ_KEY = "d0551a579dd273e89eb29a9c5c364b56";
const log = (...a: any[]) => console.log(...a);
const vlog = (...a: any[]) => VERBOSE && console.log(...a);

// ───────────── rate limiting (per host / per key) ─────────────
const nextAt = new Map<string, number>();
async function gate(key: string, minMs: number) {
  const now = Date.now();
  const t = Math.max(now, nextAt.get(key) || 0);
  nextAt.set(key, t + minMs);
  if (t > now) await sleep(t - now);
}
function hostOf(u: string) {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}
async function get(url: string, minMs = 600, timeoutMs = 12000): Promise<Page> {
  const h = hostOf(url);
  if (!h) return { ok: false, status: 0, text: "", url, error: "bad-url" };
  await gate("h:" + h, minMs);
  const p = await fetchPage(url, { timeoutMs });
  if (p.text.length > 2_500_000) p.text = p.text.slice(0, 2_500_000);
  return p;
}

// ───────────── filters ─────────────
const AGENCY_RE =
  /\b(recruit\w*|staffing|personnel|resourcing|search|talent\w*|jobs?|careers?|workforce|employment|placements?|headhunt\w*|manpower|temps?|labor|labour|outsourc\w*|hire\w*|hiring)\b/i;
const KNOWN_AGENCY =
  /\b(robert half|randstad|adecco|kelly services|aerotek|teksystems|insight global|express employment|spherion|volt\b|allegis|hays\b|michael page|page group|kforce|apex systems|beacon hill|vaco\b|addison group|atrium\b|tandym|aston carter|actalent|lhh\b|peopleready|trueblue|appleone|ajilon|jobot|cybercoders|motion recruitment|mondo\b|creative circle|judge group|yoh\b|collabera|mindlance|net2source|pyramid consulting|russell tobin|solomon page|sparks group|bachrach|lensa|jobgether|dice\b|clearancejobs|nesco|acs group|atr international|eliassen|harvey nash|kavaliro|medix|procom|ledgent|lucas group|korn ferry|accountemps|officeteam|skillxchange|jobtarget|ziprecruiter|indeed|monster|careerbuilder|snagajob|talent\.com|jooble|getwork|joblist|ladders|recruiter\.com|crossover|hirequest|labor finders|snelling|integrity staffing|cdi corp|kimco|the mom project|vettery|hired\b|toptal|upwork|fiverr|concentrix|teleperformance|ttec\b|alorica|conduent|sitel|foundever|sutherland|startek|telus|taskus|ibex\b|iqor|qualfon|arise\b|transcom|5cs\b|hinduja|firstsource|wns\b|genpact|cognizant|accenture|infosys|wipro|tata consultancy|capgemini|deloitte|kpmg|pwc|ernst|mckinsey)\b/i;
const GIANT =
  /^(amazon|walmart|target|the home depot|home depot|lowe'?s|best buy|costco|kroger|cvs|walgreens|unitedhealth|optum|humana|aetna|cigna|anthem|elevance|kaiser|centene|molina|state farm|allstate|geico|progressive|liberty mutual|farmers insurance|nationwide|usaa|travelers|the hartford|chubb|aflac|metlife|prudential|new york life|northwestern mutual|massmutual|mass mutual|primerica|globe life|american income life|lincoln financial|principal|transamerica|mutual of omaha|bankers life|colonial life|aig|comcast|xfinity|verizon|at&t|at and t|t-mobile|charter communications|spectrum|cox communications|frontier communications|altice|optimum|dish|directv|adt|vivint|brinks home|tesla|sunrun|sunpower|lennar|d\.?r\.? horton|pultegroup|oracle|salesforce|microsoft|google|ibm|cisco|dell|hp|hewlett packard|intel|adobe|workday|servicenow|sap|hubspot|zoominfo|gartner|adp|paychex|intuit|cintas|aramark|sodexo|compass group|waste management|republic services|xerox|ricoh|canon|konica minolta|enterprise holdings|enterprise mobility|enterprise rent-a-car|hertz|avis|marriott|hilton|hyatt|wells fargo|bank of america|jpmorgan|jpmorgan chase|chase|citi|citibank|capital one|u\.?s\.? bank|pnc|truist|td bank|fifth third|regions|keybank|huntington|ally|discover|american express|synchrony|fidelity|fidelity investments|vanguard|charles schwab|edward jones|morgan stanley|merrill|ameriprise|raymond james|lpl financial|ups|fedex|dhl|usps|pepsico|coca-cola|keurig dr pepper|procter & gamble|unilever|nestle|general mills|kraft heinz|tyson|sysco|us foods|mckesson|cardinal health|abbott|pfizer|johnson & johnson|medtronic|stryker|ge|ge healthcare|siemens|honeywell|3m|carrier|trane|johnson controls|otis|abm|securitas|allied universal|g4s|nike|apple|meta|uber|lyft|doordash|instacart|grubhub|lumen|centurylink|windstream|terminix|rollins|orkin|rentokil|sherwin-williams|ferguson|grainger|fastenal|uline|cdw|staples|office depot|thryv|yelp|carmax|carvana|autonation|penske|lithia|anywhere real estate|keller williams|re\/max|coldwell banker|century 21|compass|redfin|zillow|opendoor|rocket mortgage|rocket companies|uwm|united wholesale mortgage|loandepot|guaranteed rate|mr\. cooper|cardinal financial|paypal|block|square|stripe|toast|shopify|spotify|netflix|disney|paramount|warner bros|nbcuniversal|fox|siriusxm|iheartmedia|gannett|yellow|xpo|ch robinson|c\.h\. robinson|tql|total quality logistics|coyote logistics|echo global logistics|landstar|j\.?b\.? hunt|schneider|werner|swift|knight-swift|ryder)(\b| |,|$)/i;
const FRANCHISE_AGENT =
  /(state farm|farmers insurance|allstate|american family insurance|nationwide insurance|country financial|farm bureau|edward jones|new york life|northwestern mutual|primerica|aflac|bankers life|globe life|american income life|ao globe|symmetry financial|family first life|world financial group|transamerica|mutual of omaha|kemper|erie insurance|\bportal\b|emprega|empleos|vagas)/i;
// Titles that are not remote/phone sales or customer-service work.
const NON_PHONE = /(retail|outside sales|field sales|route sales|in-?store|store (?:associate|manager)|cashier|merchandis|door[\s-]*to[\s-]*door|\bd2d\b|canvass|driver|delivery|engineer|technician|nurse|pharma|medical device|territory|loan closer|mortgage closer|closer.*(?:loan|mortgage|title|escrow)|title closer|escrow|settlement|closing (?:agent|coordinator|specialist)|funder|underwrit|processor|warehouse|mechanic|teacher|therapist|physician|dental|lpn\b|\brn\b|cook|chef|server|bartender|housekeep|janitor|install(?:er|ation)|electrician|plumber|hvac tech|roofer|carpenter|laborer|forklift|cdl)/i;
const PHONE_SIGNAL = /(inside|cold|tele|phone|call|appointment|setter|\bsdr\b|\bbdr\b|sales development|business development rep|remote|virtual|outbound|inbound|work from home|wfh|lead gen)/i;

function companyOk(name: string): boolean {
  if (!name || name.length < 2) return false;
  if (AGENCY_RE.test(name) || KNOWN_AGENCY.test(name)) return false;
  if (GIANT.test(name.trim())) return false;
  if (FRANCHISE_AGENT.test(name)) return false;
  return true;
}
function titleOk(title: string, desc: string): boolean {
  if (!isTargetRole(title, desc)) return false;
  if (NON_PHONE.test(title) && !PHONE_SIGNAL.test(title)) return false;
  return true;
}

// ───────────── data files ─────────────
type Posting = { id: string; title: string; loc: string; area: string[]; desc: string; created: string; kw: string };
type Co = { name: string; postings: Posting[] };
const postFile = `${DIR}/postings.json`;
function writeJson(file: string, obj: any) {
  const tmp = `${file}.${process.pid}.tmp`;
  for (let i = 0; i < 6; i++) {
    try {
      fs.writeFileSync(tmp, JSON.stringify(obj));
      fs.renameSync(tmp, file);
      return;
    } catch (e: any) {
      const t = Date.now() + 300 * (i + 1);
      while (Date.now() < t) {}
    }
  }
  log("  ! could not write " + file);
}
function loadPostings(): { kw: Record<string, { page: number; done: boolean; count?: number }>; companies: Record<string, Co> } {
  for (let i = 0; i < 5; i++) {
    try {
      return JSON.parse(fs.readFileSync(postFile, "utf8"));
    } catch {
      const t = Date.now() + 400;
      while (Date.now() < t) {}
    }
  }
  return { kw: {}, companies: {} };
}

// ───────────── collect ─────────────
const KWS = [
  "telemarketer", "telesales", "cold caller", "cold calling", "appointment setter", "inside sales",
  "sales development representative", "business development representative", "outbound sales",
  "call center sales", "call centre sales", "lead generation", "remote sales", "closer",
];
async function collect() {
  const data = loadPostings();
  let calls = 0;
  for (const kw of KWS) {
    const s = (data.kw[kw] ||= { page: 1, done: false });
    while (!s.done && s.page <= 20 && timeLeft() > 15000) {
      const url = `https://api.adzuna.com/v1/api/jobs/us/search/${s.page}?app_id=${ADZ_ID}&app_key=${ADZ_KEY}&what=${encodeURIComponent(kw)}&results_per_page=50&max_days_old=30&content-type=application/json`;
      await gate("adzuna-api", 1100);
      const r = await fetchJson<any>(url, { timeoutMs: 30000 });
      calls++;
      if (!r.ok) {
        log(`  adzuna ${kw} p${s.page} -> ${r.status} ${String(r.error).slice(0, 160)}`);
        if (r.status === 429 || r.status >= 500 || r.status === 0) {
          await sleep(20000);
          continue;
        }
        s.done = true; // auth/usage limit: stop this keyword
        break;
      }
      const res: any[] = r.data?.results || [];
      s.count = r.data?.count;
      let kept = 0;
      for (const j of res) {
        const name = decodeEntities(String(j.company?.display_name || "")).replace(/\s+/g, " ").trim();
        const title = decodeEntities(String(j.title || "")).replace(/<[^>]+>/g, "").trim();
        const desc = decodeEntities(String(j.description || "")).replace(/<[^>]+>/g, " ");
        if (!companyOk(name) || !titleOk(title, desc)) continue;
        const key = name.toLowerCase();
        const co = (data.companies[key] ||= { name, postings: [] });
        if (co.postings.some(p => p.id === String(j.id))) continue;
        co.postings.push({
          id: String(j.id), title, loc: String(j.location?.display_name || ""), area: j.location?.area || [],
          desc: desc.slice(0, 600), created: String(j.created || ""), kw,
        });
        kept++;
      }
      log(`  adzuna "${kw}" p${s.page}/${Math.ceil((s.count || 0) / 50)} results=${res.length} kept=${kept} companies=${Object.keys(data.companies).length}`);
      if (res.length < 50) s.done = true;
      s.page++;
      if (s.page > 20) s.done = true;
      writeJson(postFile, data);
    }
  }
  writeJson(postFile, data);
  log(`collect: calls=${calls} companies=${Object.keys(data.companies).length} postings=${Object.values(data.companies).reduce((a, c) => a + c.postings.length, 0)}`);
}

// ───────────── Adzuna details page -> full description ─────────────
function adzDescription(html: string): string {
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const j = JSON.parse(m[1]);
      const arr = Array.isArray(j) ? j : [j];
      for (const o of arr) if (o && o["@type"] === "JobPosting" && o.description) return String(o.description);
    } catch {}
  }
  const m = html.match(/"description"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (m) {
    try {
      return JSON.parse(`"${m[1]}"`);
    } catch {}
  }
  return "";
}

// ───────────── search (domain discovery) ─────────────
const DIR_HOSTS =
  /(^|\.)(linkedin|indeed|yelp|bbb|glassdoor|facebook|fb|instagram|twitter|x|youtube|tiktok|pinterest|zoominfo|mapquest|yellowpages|manta|bizapedia|opencorporates|dnb|crunchbase|angi|angieslist|homeadvisor|thumbtack|houzz|nextdoor|ziprecruiter|simplyhired|careerbuilder|monster|salary|comparably|wikipedia|bloomberg|apollo|rocketreach|signalhire|lusha|cbinsights|owler|craft|chamberofcommerce|buzzfile|porch|birdeye|google|apple|foursquare|superpages|citysearch|local|hotfrog|merchantcircle|alignable|nerdwallet|trustpilot|sitejabber|adzuna|jooble|talent|lensa|jobget|snagajob|getwork|ladders|dice|builtin|governmentjobs|usajobs|neuvoo|jobrapido|whitepages|spokeo|truepeoplesearch|fastpeoplesearch|beenverified|radaris|peoplefinders|zillow|realtor|trulia|redfin|homes|apartments|tripadvisor|expedia|booking|amazon|ebay|etsy|walmart|reddit|quora|medium|substack|wordpress|blogspot|wix|squarespace|godaddysites|weebly|business\.site|sites\.google|mystrikingly|carrd|linktr|bing|duckduckgo|yahoo|msn|aol|prnewswire|businesswire|globenewswire|einpresswire|accesswire|newswire|issuu|scribd|slideshare|github|gitlab|crunchbase|pitchbook|ycombinator|wellfound|angel|levels|teamblind|kununu|careerjet|jobcase|jobleads|jobs2careers|recruit\.net|startwire|lensa|ihire\w*|efinancialcareers|insurancejobs|salesjobs|salesgravy|repvue|built\w*|theorg|rocketreach|contactout|datanyze|leadiq|seamless|uplead|clearbit|hunter|snov|kaspr|adapt|cognism|zoom|govtribe|sam|opengovus|sec|bizjournals|inc|forbes|fortune|wsj|nytimes|usnews|cnbc|reuters|apnews|patch|allbiz|cylex|brownbook|ezlocal|showmelocal|n49|yellowbook|dexknows|chamberorganizer|bizbuysell|dandb|corporationwiki|bizstanding|companiesus|opengovny|bisprofiles|sec\.report|zaubacorp|govcb|indeedjobs|jobsearcher|jobilize|whatjobs|jobted|jora|careerarc|tallo|handshake|joinhandshake|myworkdayjobs|greenhouse|lever|ashbyhq|workable|smartrecruiters|recruitee|breezy|bamboohr|applytojob|jazzhr|icims|jobvite|paylocity|paycom|adp|ultipro|ukg|taleo|oraclecloud|successfactors|workforcenow|dayforce|ceridian|hireology|workstream|fountain|harri|apploi|clearcompany|isolved|paycor|rippling|gusto|justworks|trinet|insperity|zenefits|namely|hrmdirect|applicantpro|applicantstack|recruiterbox|hirebridge|jobdiva|bullhorn|ciphr|teamtailor|personio|pinpointhq|homerun|freshteam|zohorecruit|manatal|recruitcrm|loxo|crelate|avature|phenom|eightfold|beamery|smartr|careerplug|careerpage|indeed-hire)\.[a-z.]+$/i;

let ddgBlockedUntil = 0;
const searchStats = { ddg: 0, ddgFail: 0, bing: 0, bingFail: 0 };
function ddgLinks(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<a[^>]+class="result__a"[^>]+href="([^"]+)"/g)) {
    const h = decodeEntities(m[1]);
    if (/y\.js\?|ad_domain=/.test(h)) continue;
    const u = h.match(/uddg=([^&]+)/);
    try {
      out.push(u ? decodeURIComponent(u[1]) : h.startsWith("//") ? "https:" + h : h);
    } catch {}
  }
  return out;
}
function bingLinks(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<li class="b_algo"[\s\S]*?<h2[^>]*>\s*<a[^>]+href="([^"]+)"/g)) {
    const h = decodeEntities(m[1]);
    const u = h.match(/[?&]u=a1([^&]+)/);
    if (u) {
      try {
        out.push(Buffer.from(u[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
        continue;
      } catch {}
    }
    if (/^https?:\/\//.test(h) && !/bing\.com/.test(h)) out.push(h);
  }
  return out;
}
async function search(q: string): Promise<string[]> {
  if (Date.now() > ddgBlockedUntil) {
    await gate("search:ddg", 1600);
    const p = await fetchPage(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, { timeoutMs: 15000 });
    searchStats.ddg++;
    if (p.status === 200 && /result__a|no-results|No results/i.test(p.text)) return ddgLinks(p.text);
    searchStats.ddgFail++;
    log(`  [ddg] status=${p.status} len=${p.text.length} -> backing off`);
    ddgBlockedUntil = Date.now() + 90000;
  }
  await gate("search:bing", 2000);
  const b = await fetchPage(`https://www.bing.com/search?q=${encodeURIComponent(q)}&setlang=en-US&cc=US`, { timeoutMs: 15000 });
  searchStats.bing++;
  const bl = b.ok ? bingLinks(b.text) : [];
  if (!bl.length) searchStats.bingFail++;
  return bl;
}

// ───────────── company name matching ─────────────
const STOPW = new Set([
  "inc", "llc", "ltd", "co", "corp", "corporation", "company", "the", "of", "and", "group", "holdings", "lp", "llp",
  "pllc", "pc", "pa", "usa", "us", "na", "plc", "dba", "intl", "international", "a", "an", "l", "c",
]);
const STATES: Record<string, string> = {
  AL: "alabama", AK: "alaska", AZ: "arizona", AR: "arkansas", CA: "california", CO: "colorado", CT: "connecticut",
  DE: "delaware", FL: "florida", GA: "georgia", HI: "hawaii", ID: "idaho", IL: "illinois", IN: "indiana", IA: "iowa",
  KS: "kansas", KY: "kentucky", LA: "louisiana", ME: "maine", MD: "maryland", MA: "massachusetts", MI: "michigan",
  MN: "minnesota", MS: "mississippi", MO: "missouri", MT: "montana", NE: "nebraska", NV: "nevada", NH: "new hampshire",
  NJ: "new jersey", NM: "new mexico", NY: "new york", NC: "north carolina", ND: "north dakota", OH: "ohio", OK: "oklahoma",
  OR: "oregon", PA: "pennsylvania", RI: "rhode island", SC: "south carolina", SD: "south dakota", TN: "tennessee",
  TX: "texas", UT: "utah", VT: "vermont", VA: "virginia", WA: "washington", WV: "west virginia", WI: "wisconsin",
  WY: "wyoming", DC: "district of columbia",
};
const norm = (s: string) =>
  decodeEntities(s || "").toLowerCase().replace(/['’]s\b/g, "s").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
function coreTokens(name: string): string[] {
  const t = norm(name.replace(/\(.*?\)/g, " ").replace(/\b(d\/?b\/?a|dba)\b.*$/i, " ")).split(" ").filter(x => x && !STOPW.has(x));
  return t.length ? t : norm(name).split(" ").filter(Boolean);
}
function siteLabel(host: string) {
  const h = host.replace(/^www\./, "").split(".");
  const tld2 = /^(co|com|net|org|gov|edu)$/.test(h[h.length - 2] || "") && h.length > 2;
  const label = tld2 ? h[h.length - 3] : h[h.length - 2] || h[0];
  return (label || "").replace(/-/g, "");
}
function baseDomain(host: string) {
  const h = host.toLowerCase().replace(/^www\./, "").split(".");
  if (h.length <= 2) return h.join(".");
  const tld2 = /^(co|com|net|org|gov|edu)$/.test(h[h.length - 2]) && h[h.length - 1].length === 2;
  return h.slice(tld2 ? -3 : -2).join(".");
}
function metaTitles(html: string): string {
  const parts: string[] = [];
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (t) parts.push(t[1]);
  for (const m of html.matchAll(/<meta[^>]+(?:property|name)=["'](?:og:site_name|og:title|application-name|twitter:title)["'][^>]*>/gi)) {
    const c = m[0].match(/content=["']([^"']*)["']/i);
    if (c) parts.push(c[1]);
  }
  for (const m of html.matchAll(/<img[^>]+alt=["']([^"']{2,80})["'][^>]*>/gi)) if (/logo/i.test(m[0])) parts.push(m[1]);
  for (const m of html.matchAll(/"@type"\s*:\s*"(?:Organization|LocalBusiness|Corporation|[A-Za-z]+Business|HomeAndConstructionBusiness|InsuranceAgency)"[^}]{0,400}?"name"\s*:\s*"([^"]{2,120})"/g)) parts.push(m[1]);
  return norm(parts.join(" | "));
}
function nameMatches(co: string, host: string, html: string, area: string[]): { ok: boolean; why: string } {
  const T = coreTokens(co);
  const C = T.join("");
  const phrase = T.join(" ");
  const L = siteLabel(host);
  const titles = metaTitles(html);
  const text = norm(htmlToText(html).slice(0, 60000));
  const locOk = () => {
    const st = area[1] || "";
    const abbr = Object.keys(STATES).find(k => STATES[k] === st.toLowerCase()) || "";
    const city = (area[3] || area[2] || "").toLowerCase();
    const raw = htmlToText(html);
    return (!!st && text.includes(norm(st))) || (!!abbr && new RegExp(`(,|\\b[a-z]+)\\s+${abbr}\\b\\s*\\d{5}|,\\s*${abbr}\\b`).test(raw)) ||
      (!!city && city.length > 3 && text.includes(norm(city)));
  };
  if (C.length >= 4 && L.includes(C)) return { ok: true, why: "domain=name" };
  if (T.length >= 2) {
    if (titles.includes(phrase)) return { ok: true, why: "title=name" };
    if (L.length >= 5 && C.includes(L) && L.length >= C.length * 0.6) return { ok: true, why: "domain~name" };
    if (T[0].length >= 4 && L.includes(T[0]) && text.includes(phrase)) return { ok: true, why: "domain~first+text" };
    // acronym domains (e.g. abc-home-services -> abchs) need the phrase in titles
    return { ok: false, why: "no-match" };
  }
  // single-token names: need the token in titles or domain, plus a location mention unless the domain is exactly the name
  const tok = T[0] || "";
  if (tok.length < 3) return { ok: false, why: "short-name" };
  if (L === tok) return { ok: true, why: "domain==token" };
  if ((titles.includes(tok) || L.includes(tok)) && locOk()) return { ok: true, why: "token+location" };
  return { ok: false, why: "single-token-no-loc" };
}

// ───────────── crawl the company website ─────────────
const CAREER_RE = /(career|jobs?\b|job-|employment|join[-_ ]?(?:our|the)?[-_ ]?team|join-us|work[-_ ]?(?:with|for)[-_ ]?us|opportunit|hiring|now-hiring|openings|positions|vacanc|apply)/i;
const CONTACT_RE = /(contact)/i;
const ABOUT_RE = /(about|team|staff|leadership|our-people)/i;
const ATS_HOST = /(applytojob\.com|bamboohr\.com|breezy\.hr|workable\.com|jazzhr\.com|recruitee\.com|lever\.co|greenhouse\.io|ashbyhq\.com|paylocity\.com|hireology\.com|careerplug\.com|isolvedhire\.com|applicantpro\.com|myworkdayjobs\.com|icims\.com|indeedjobs\.com|teamtailor\.com|pinpointhq\.com|rippling-ats\.com|ats\.rippling\.com|careers-page\.com|zohorecruit\.com|workforcenow\.adp\.com|recruiting\.paylocity\.com|clearcompany\.com|hrmdirect\.com|applicantstack\.com|jobvite\.com|smartrecruiters\.com)/i;
const STRONG_HIRING = /(career|\bjobs?\b|recruit|hiring|resume|résumé|\bcv\b|apply|applica|employment|human resources|\bhr\b|join (?:our|the) team|opening|vacanc)/i;

function extractLinks(html: string, baseUrl: string): { url: string; text: string }[] {
  const out: { url: string; text: string }[] = [];
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]{0,300}?)<\/a>/gi)) {
    const href = decodeEntities(m[1]).trim();
    if (/^(mailto|tel|javascript|sms|whatsapp):/i.test(href)) continue;
    let u: URL;
    try {
      u = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol)) continue;
    if (/\.(pdf|jpe?g|png|gif|svg|webp|zip|docx?|xlsx?|mp4|mp3)$/i.test(u.pathname)) continue;
    u.hash = "";
    out.push({ url: u.toString(), text: htmlToText(m[2]).slice(0, 80) });
  }
  return out;
}

type Found = { c: Contacts; url: string; kind: string } | null;

function acceptable(c: Contacts, pageKind: string): { email: string | null; whatsapp: string | null; evidence: string } | null {
  let email: string | null = null;
  let evidence = "";
  if (c.email) {
    if (c.emailKind === "hiring-inbox") email = c.email;
    else if (c.emailKind === "company-page-hiring-contact" && (pageKind === "careers" || STRONG_HIRING.test(c.emailEvidence))) email = c.email;
    if (email) evidence = c.emailEvidence;
  }
  let whatsapp: string | null = null;
  if (c.whatsapp && (pageKind === "careers" || STRONG_HIRING.test(c.whatsappEvidence))) {
    whatsapp = c.whatsapp;
    if (!evidence) evidence = c.whatsappEvidence;
    else evidence = `${evidence} || ${c.whatsappEvidence}`;
  }
  if (!email && !whatsapp) return null;
  return { email, whatsapp, evidence };
}

async function crawlSite(home: Page, domain: string): Promise<{ email: string | null; whatsapp: string | null; evidence: string; url: string; pages: number } | null> {
  const origin = new URL(home.url).origin;
  const seen = new Set<string>([home.url.replace(/\/$/, ""), origin]);
  let pages = 1;
  const check = (p: Page, kind: string) => {
    const c = pickContacts(p.text, { fromJobPost: false, companyDomain: domain, requireCompanyDomain: true, countryHint: "US" });
    const a = acceptable(c, kind);
    return a ? { ...a, url: p.url, pages } : null;
  };
  const h = check(home, "home");
  if (h) return h;
  const links = extractLinks(home.text, home.url);
  const onSite = (u: string) => sameSite(hostOf(u), domain);
  const careers: string[] = [];
  const contacts: string[] = [];
  const abouts: string[] = [];
  for (const l of links) {
    const key = l.url.replace(/\/$/, "");
    if (seen.has(key)) continue;
    const path = (() => {
      try {
        const u = new URL(l.url);
        return u.pathname + u.search;
      } catch {
        return "";
      }
    })();
    const sig = `${path} ${l.text}`;
    if ((onSite(l.url) || ATS_HOST.test(hostOf(l.url))) && CAREER_RE.test(sig) && !/blog|news|article|post\//i.test(path)) {
      if (!careers.includes(l.url)) careers.push(l.url);
    } else if (onSite(l.url) && CONTACT_RE.test(sig)) {
      if (!contacts.includes(l.url)) contacts.push(l.url);
    } else if (onSite(l.url) && ABOUT_RE.test(path)) {
      if (!abouts.includes(l.url)) abouts.push(l.url);
    }
  }
  const queue: { url: string; kind: string }[] = [];
  for (const u of careers.slice(0, 4)) queue.push({ url: u, kind: "careers" });
  if (careers.length === 0) {
    // sitemap for careers-ish pages
    const sm = await get(`${origin}/sitemap.xml`, 500, 10000);
    pages++;
    if (sm.ok && /<(urlset|sitemapindex)/i.test(sm.text)) {
      let locs = [...sm.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map(m => decodeEntities(m[1]));
      const sub = locs.filter(u => /sitemap.*\.xml/i.test(u) && /(page|post-type-page|pages)/i.test(u)).slice(0, 1);
      if (!locs.some(u => CAREER_RE.test(u)) && sub.length) {
        const s2 = await get(sub[0], 500, 10000);
        pages++;
        if (s2.ok) locs = [...s2.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map(m => decodeEntities(m[1]));
      }
      for (const u of locs.filter(u => CAREER_RE.test(u.replace(origin, "")) && onSite(u)).slice(0, 3)) queue.push({ url: u, kind: "careers" });
    }
    if (!queue.length) for (const p of ["/careers", "/jobs", "/employment"]) queue.push({ url: origin + p, kind: "careers" });
  }
  for (const u of contacts.slice(0, 1)) queue.push({ url: u, kind: "contact" });
  if (!contacts.length) queue.push({ url: origin + "/contact", kind: "contact" });
  for (const u of abouts.slice(0, 1)) queue.push({ url: u, kind: "about" });

  for (let i = 0; i < queue.length && pages < 9 && timeLeft() > 8000; i++) {
    const q = queue[i];
    const key = q.url.replace(/\/$/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    const p = await get(q.url, 500, 12000);
    pages++;
    if (!p.ok || !p.text) continue;
    const r = check(p, q.kind);
    if (r) return r;
    // careers pages often link to the individual openings / an apply page
    if (q.kind === "careers" && queue.length < 12) {
      for (const l of extractLinks(p.text, p.url)) {
        const k2 = l.url.replace(/\/$/, "");
        if (seen.has(k2) || queue.some(x => x.url.replace(/\/$/, "") === k2)) continue;
        if ((onSite(l.url) || ATS_HOST.test(hostOf(l.url))) && /(sales|setter|caller|telemarket|inside|sdr|bdr|representative|apply|application|career|job|position|opening)/i.test(`${l.url} ${l.text}`) && !/blog|news|login|signin|privacy|terms/i.test(l.url)) {
          queue.splice(i + 1, 0, { url: l.url, kind: "careers" });
          if (queue.length >= 12) break;
        }
      }
    }
  }
  return null;
}

// ───────────── enrich one company ─────────────
type Result = string;
async function enrichCompany(co: Co): Promise<Result> {
  const posts = co.postings.slice().sort((a, b) => (b.created || "").localeCompare(a.created || ""));
  const p0 = posts[0];
  const jobUrl = (p: Posting) => `https://www.adzuna.com/details/${p.id}`;
  // Step 2: the posting itself (full description on the Adzuna details page)
  let siteHints: string[] = [];
  for (const p of posts.slice(0, 2)) {
    const page = await get(jobUrl(p), 700, 20000);
    if (!page.ok) {
      vlog(`    details ${p.id} -> ${page.status}`);
      if (page.status === 403 || page.status === 429) await sleep(5000);
      continue;
    }
    const desc = adzDescription(page.text);
    if (!desc) continue;
    const c = pickContacts(desc, { fromJobPost: true, countryHint: "US" });
    if (c.email || c.whatsapp || c.phone) {
      const ev = [c.emailEvidence, c.whatsappEvidence, c.phoneEvidence].filter(Boolean).join(" || ");
      const r = await saveLead({
        company: co.name, country: "US", email: c.email, whatsapp: c.whatsapp, phone: c.phone,
        jobTitle: p.title, jobUrl: jobUrl(p), evidence: ev, source: "adzuna-us-post",
        description: htmlToText(desc).slice(0, 4000), externalId: `adzuna-us-${p.id}`,
      });
      return `post:${r}`;
    }
    for (const m of htmlToText(desc).matchAll(/\b(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|us|co|io|biz|info))\b/gi)) {
      const hst = m[1].toLowerCase();
      if (!DIR_HOSTS.test(hst) && !/adzuna/.test(hst)) siteHints.push(hst);
    }
  }
  if (timeLeft() < 10000) return "timeout";
  // Step 3: company website
  const area = p0.area || [];
  const state = area[1] || "";
  const city = area[3] || area[2] || "";
  let candidates: string[] = [];
  for (const h of siteHints) if (!candidates.includes(baseDomain(h))) candidates.push(baseDomain(h));
  const q = `"${co.name}" ${city && city !== state ? city + " " : ""}${state}`.trim();
  const results = await search(q);
  for (const u of results) {
    const hst = hostOf(u);
    if (!hst || DIR_HOSTS.test(hst) || /\.(gov|edu|mil)$/.test(hst)) continue;
    const bd = baseDomain(hst);
    if (DIR_HOSTS.test(bd)) continue;
    if (!candidates.includes(bd)) candidates.push(bd);
  }
  candidates = candidates.slice(0, 4);
  if (!candidates.length) return "no-domain";
  for (const dom of candidates) {
    let home = await get(`https://${dom}/`, 500, 12000);
    if (!home.ok) home = await get(`https://www.${dom}/`, 500, 12000);
    if (!home.ok || home.text.length < 300) continue;
    const finalHost = hostOf(home.url);
    if (!sameSite(finalHost, dom) && DIR_HOSTS.test(finalHost)) continue;
    const domain = baseDomain(finalHost || dom);
    const nm = nameMatches(co.name, domain, home.text, area);
    vlog(`    cand ${dom} -> ${home.status} ${home.url.slice(0, 60)} match=${nm.ok} (${nm.why})`);
    if (!nm.ok) continue;
    const found = await crawlSite(home, domain);
    if (!found) return `site-no-contact:${domain}`;
    const r = await saveLead({
      company: co.name, domain, website: new URL(home.url).origin, country: "US", email: found.email,
      whatsapp: found.whatsapp, jobTitle: p0.title, jobUrl: jobUrl(p0), contactUrl: found.url,
      evidence: found.evidence, source: "adzuna-us-site", description: p0.desc, externalId: `adzuna-us-${p0.id}`,
    });
    return `site:${r}:${domain}`;
  }
  return "domain-unverified";
}

// ───────────── main enrich loop ─────────────
function hash(s: string) {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(h);
}
async function enrich() {
  const stFile = `${DIR}/state${SHARD_N > 1 ? "-" + SHARD_I : ""}.json`;
  const ck = checkpoint(stFile, { done: {} as Record<string, string> });
  const st = ck.state;
  // Companies that already have a contact in the DB are skipped (read-only query).
  const have = new Set<string>();
  try {
    const rows = await prisma.company.findMany({
      where: { OR: [{ email: { not: null } }, { whatsapp: { not: null } }] },
      select: { name: true },
    });
    for (const r of rows) have.add(r.name.toLowerCase().trim());
  } catch (e: any) {
    log("db preload failed", String(e?.message || e).slice(0, 120));
  }
  let processed = 0;
  const counts: Record<string, number> = {};
  const nextBatch = () => {
    const data = loadPostings();
    return Object.entries(data.companies)
      .filter(([k]) => !st.done[k] && hash(k) % SHARD_N === SHARD_I)
      .map(([, c]) => c)
      .filter(c => c.postings.length <= 40)
      .sort((a, b) => a.postings.length - b.postings.length);
  };
  let queue = nextBatch();
  log(`enrich shard ${SHARD_I}/${SHARD_N}: ${queue.length} companies pending, ${Object.keys(st.done).length} done, ${have.size} DB companies with contacts`);
  let lastSave = Date.now();
  let lastReload = Date.now();
  async function worker(wi: number) {
    while (timeLeft() > 20000 && processed < LIMIT) {
      if (!queue.length) {
        if (Date.now() - lastReload > 30000) {
          lastReload = Date.now();
          queue = nextBatch().filter(c => !inflight.has(c.name.toLowerCase()));
        }
        if (!queue.length) return;
      }
      const co = queue.shift()!;
      const key = co.name.toLowerCase();
      if (st.done[key] || inflight.has(key)) continue;
      if (have.has(key.trim())) {
        st.done[key] = "already-in-db";
        counts["already-in-db"] = (counts["already-in-db"] || 0) + 1;
        continue;
      }
      inflight.add(key);
      processed++;
      let r = "error";
      try {
        r = await Promise.race([
          enrichCompany(co),
          sleep(Math.max(5000, Math.min(150000, timeLeft() - 8000))).then(() => "slow-timeout"),
        ]);
      } catch (e: any) {
        r = "error:" + String(e?.message || e).slice(0, 80);
      }
      inflight.delete(key);
      if (r !== "timeout" && r !== "slow-timeout") st.done[key] = r;
      const k = r.split(":").slice(0, 2).join(":");
      counts[k] = (counts[k] || 0) + 1;
      if (VERBOSE || /created|updated/.test(r)) log(`  [${wi}] ${co.name} (${co.postings.length}) -> ${r}`);
      if (Date.now() - lastSave > 15000) {
        ck.save();
        lastSave = Date.now();
      }
    }
  }
  const inflight = new Set<string>();
  const t0 = Date.now();
  await Promise.all(Array.from({ length: CONC }, (_, i) => worker(i)));
  ck.save();
  log(`\nprocessed=${processed} in ${Math.round((Date.now() - t0) / 1000)}s outcomes=${JSON.stringify(counts)} search=${JSON.stringify(searchStats)}`);
  log(`total done in state: ${Object.keys(st.done).length}`);
}

(async () => {
  try {
    if (MODE === "collect") await collect();
    else await enrich();
  } finally {
    printStats(`enrich-us:${MODE}${SHARD_N > 1 ? ":" + SHARD_I : ""}`);
    await prisma.$disconnect();
  }
  process.exit(0);
})();
