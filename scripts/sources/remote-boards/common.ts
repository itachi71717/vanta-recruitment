// Shared helpers for the remote-boards agent: country resolution, extra contact sanity checks,
// polite per-host fetching, and a single harvestPosting() that funnels every lead through saveLead().
import {
  fetchPage,
  fetchJson,
  htmlToText,
  decodeEntities,
  pickContacts,
  findEmails,
  isTargetRole,
  guessCountry,
  saveLead,
  isPlatformDomain,
  sleep,
} from "../../lib/leads";

export const STATE_FILE = "scripts/sources/remote-boards/state.json";
// One state file per source so concurrent runs never clobber each other.
export const stateFile = (name: string) => `scripts/sources/remote-boards/state-${name}.json`;

// ───────────── polite fetching (per-host spacing + 429 backoff) ─────────────
const lastHit = new Map<string, number>();
export async function polite(url: string, minGapMs = 900) {
  const host = new URL(url).host;
  const wait = (lastHit.get(host) || 0) + minGapMs - Date.now();
  if (wait > 0) await sleep(wait);
  lastHit.set(host, Date.now());
}
export async function getPage(url: string, gap = 900, headers?: Record<string, string>) {
  for (let i = 0; i < 4; i++) {
    await polite(url, gap);
    const p = await fetchPage(url, { headers });
    if (p.status === 429 || p.status === 503) {
      await sleep(15000 * (i + 1));
      continue;
    }
    return p;
  }
  return { ok: false, status: 429, text: "", url };
}
export async function getJson<T = any>(url: string, gap = 900, headers?: Record<string, string>) {
  for (let i = 0; i < 4; i++) {
    await polite(url, gap);
    const r = await fetchJson<T>(url, { headers });
    if (r.status === 429 || r.status === 503) {
      await sleep(15000 * (i + 1));
      continue;
    }
    return r;
  }
  return { ok: false, status: 429, data: null as T | null };
}

// ───────────── country / market resolution ─────────────
const US_STATES =
  "alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|district of columbia|san francisco|los angeles|chicago|boston|seattle|austin|denver|miami|atlanta|dallas|houston|nyc|brooklyn|phoenix|san diego|philadelphia|portland|nashville|salt lake";
const PLACE: [string, RegExp][] = [
  ["UK", /(united kingdom|great britain|\bu\.k\.?|england|scotland|\bwales\b|northern ireland|london|manchester|birmingham|\bleeds\b|glasgow|edinburgh|bristol|liverpool|warwickshire|\bbritish\b)/i],
  ["UK", /\bUK\b/],
  ["AU", /(australia|sydney|melbourne|brisbane|\bperth\b|adelaide|canberra|gold coast|\bnsw\b|queensland)/i],
  ["NZ", /(new zealand|auckland|wellington|christchurch)/i],
  ["IE", /(\bireland\b|dublin|\bcork\b)/i],
  ["CA", /(canada|toronto|vancouver|montreal|calgary|ottawa|ontario|british columbia|alberta|quebec)/i],
  ["US", new RegExp(`(united states|\\busa\\b|u\\.s\\.a?\\b|north america|\\bamerica\\b|\\b(?:${US_STATES})\\b)`, "i")],
  ["US", /\b(US|USA|U\.S\.)\b|,\s*(?:CA|NY|TX|FL|WA|MA|IL|CO|GA|NC|VA|NJ|PA|OH|MI|AZ|UT|OR|MN|TN|MD|MO|WI|IN|SC|AL|KY|LA|CT|OK|IA|NV|KS|NE|ID|NM|NH|ME|RI|DE|DC|MT|SD|ND|AK|HI|VT|WV|WY|AR|MS)\b/],
];
const OTHER_PLACE =
  /(germany|deutschland|\bdach\b|france|spain|españa|italy|netherlands|holland|belgium|switzerland|austria|portugal|poland|czech|romania|bulgaria|hungary|croatia|serbia|slovenia|slovakia|ukraine|estonia|latvia|lithuania|sweden|denmark|norway|finland|iceland|greece|cyprus|malta|luxembourg|turkey|israel|uae|dubai|abu dhabi|saudi|qatar|egypt|nigeria|kenya|ghana|morocco|india|pakistan|bangladesh|sri lanka|nepal|philippines|singapore|malaysia|indonesia|thailand|vietnam|japan|china|korea|hong kong|taiwan|brazil|brasil|mexico|argentina|colombia|chile|peru|uruguay|costa rica|latam|latin america|south america|berlin|munich|hamburg|paris|madrid|barcelona|amsterdam|lisbon|warsaw|prague|stockholm|copenhagen|bangalore|bengaluru|mumbai|delhi|manila|tokyo|seoul|são paulo|sao paulo|buenos aires|bogot)/i;

/** Map a short location/HQ string to a code. Returns null when empty, "OTHER" for known non-target places. */
export function mapPlace(s: string | null | undefined): string | null {
  const t = (s || "").replace(/[\u{1F1E6}-\u{1F1FF}]/gu, " ").trim();
  if (!t) return null;
  if (/(latin america|south america|central america|latam)/i.test(t) && !/(united states|\busa\b|\bUS\b|canada|\bUK\b|united kingdom|australia)/i.test(t)) return "OTHER";
  for (const [code, re] of PLACE) if (re.test(t)) return code; // "Georgia" alone is ambiguous, so it is not in the list
  if (OTHER_PLACE.test(t)) return "OTHER";
  if (/(anywhere|worldwide|global|remote)/i.test(t)) return null;
  return null;
}

const MARKET_RE: [string, RegExp][] = [
  ["US", /\b(us|u\.s\.|usa|american|north american?|united states)\b[^.\n]{0,40}\b(market|clients?|customers?|prospects?|businesses|companies|accounts|territory|homeowners|leads|time ?zones?|hours|est|pst|cst)\b/i],
  ["UK", /\b(uk|u\.k\.|british|united kingdom)\b[^.\n]{0,40}\b(market|clients?|customers?|prospects?|businesses|companies|accounts|territory|hours|time ?zones?)\b/i],
  ["AU", /\b(australian?|aus|anz)\b[^.\n]{0,40}\b(market|clients?|customers?|prospects?|businesses|companies|accounts|territory|hours|time ?zones?)\b/i],
];

/**
 * Decide the lead country. hq = company headquarters (strongest), region/location = posting location fields,
 * text = description text. Returns null to SKIP (company based elsewhere and no clear US/UK/AU market).
 */
export function resolveCountry(o: { hq?: string | null; region?: string | null; location?: string | null; text?: string; fallback?: string | null }): string | null {
  const hq = mapPlace(o.hq);
  if (hq && hq !== "OTHER") return hq;
  const loc = mapPlace(o.location) || mapPlace(o.region);
  const text = o.text || "";
  if (hq === "OTHER") {
    if (loc && loc !== "OTHER") return loc;
    for (const [code, re] of MARKET_RE) if (re.test(text)) return code;
    return null;
  }
  if (loc && loc !== "OTHER") return loc;
  if (loc === "OTHER") {
    for (const [code, re] of MARKET_RE) if (re.test(text)) return code;
    return null;
  }
  // No usable location: guess from the text, but bail if text clearly points at a non-target country only.
  const g = guessCountry(text.slice(0, 3000), "");
  if (g) return g;
  if (o.fallback === null) return null;
  return o.fallback || "US";
}

// Roles aimed at non-English markets (language-specific SDRs etc.) are not useful for SA placements.
export const FOREIGN_LANG_ROLE =
  /\b(german|deutsch|french|français|dutch|italian|spanish[- ]speaking|portuguese|brazilian|nordic|swedish|danish|norwegian|finnish|polish|japanese|korean|mandarin|chinese|arabic|turkish|hebrew|czech|dach|benelux|iberia|latam|emea|apac|france|germany|spain|italy|brazil|mexico|india|japan|korea)\b/i;

// ───────────── contact sanity (on top of pickContacts) ─────────────
const BAD_LOCAL =
  /(accommodat|accessib|scam|fraud|phish|secur|privacy|report|complian|legal|ethic|\bdpo\b|gdpr|unsubscribe|no-?reply|abuse|whistle|alert|notif|disabilit|benefit|payroll|verif|grievance|interviewing|candidate-?experience-?team-?no)/i;
const HIRING_LOCAL_OK = /(career|job|recruit|talent|hiring|^hr$|^ta($|[._-])|people|apply|applic|resume|cv|join|work)/i;

export function extraEmailOk(email: string, ctx: string): boolean {
  const local = email.split("@")[0];
  if (BAD_LOCAL.test(local)) return false;
  if (local.length <= 2 && !/^(hr|ta)$/i.test(local)) return false; // fragments like "an@domain.com"
  if (/(scam|fraud|phishing|impersonat|spoof|fake (?:job|offer|recruit))/i.test(ctx) && !HIRING_LOCAL_OK.test(local)) return false;
  if (/(reasonable accommodation|disabilit|accessib)/i.test(ctx) && !HIRING_LOCAL_OK.test(local)) return false;
  return true;
}
const BAD_PHONE_CTX = /(accommodat|disabilit|\beeo\b|fraud|scam|hotline|ethics|tty|relay service|investor|press|media)/i;

export type Picked = {
  email: string | null;
  emailEvidence: string;
  whatsapp: string | null;
  whatsappEvidence: string;
  phone: string | null;
  phoneEvidence: string;
};

export function selectContacts(
  raw: string,
  countryHint: string,
  o: { fromJobPost?: boolean; companyDomain?: string | null; requireCompanyDomain?: boolean } = {},
): Picked {
  const hint = ["US", "CA", "UK", "AU", "ZA", "PH", "NZ", "IE"].includes(countryHint) ? countryHint : "US";
  const c = pickContacts(raw, { fromJobPost: o.fromJobPost ?? true, countryHint: hint, companyDomain: o.companyDomain, requireCompanyDomain: o.requireCompanyDomain });
  let email: string | null = null;
  let emailEvidence = "";
  if (c.email) {
    const ctxMap = new Map(findEmails(raw).map(h => [h.value, h.context]));
    for (const e of c.allEmails) {
      const ctx = e === c.email ? c.emailEvidence : ctxMap.get(e) || "";
      if (extraEmailOk(e, ctx)) {
        email = e;
        emailEvidence = ctx;
        break;
      }
    }
  }
  const whatsapp = c.whatsapp && !BAD_PHONE_CTX.test(c.whatsappEvidence) ? c.whatsapp : null;
  const phone = c.phone && !BAD_PHONE_CTX.test(c.phoneEvidence) ? c.phone : null;
  return {
    email,
    emailEvidence,
    whatsapp,
    whatsappEvidence: whatsapp ? c.whatsappEvidence : "",
    phone,
    phoneEvidence: phone ? c.phoneEvidence : "",
  };
}

// ───────────── company sanity ─────────────
const AGENCY_NAME = /(staffing|recruit(?:ment|ing|ers)?\b|talent (?:solutions|partners|group|agency)|headhunt|placement|personnel|executive search|search (?:group|partners)|workforce solutions|manpower|hiring agency)/i;
const FOR_CLIENT = /(our client|on behalf of (?:a|our)|for (?:a|our) client|client of ours|confidential client|undisclosed client|we are recruiting for|we're recruiting for|our partner company)/i;

export function isAgencyForClient(company: string, text: string): boolean {
  return AGENCY_NAME.test(company) && FOR_CLIENT.test(text);
}
export function cleanBoardCompany(name: string): string {
  return decodeEntities(name || "")
    .replace(/\s+job board$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}
export function hostOf(u: string | null | undefined): string | null {
  if (!u) return null;
  try {
    const h = new URL(/^https?:/i.test(u) ? u : "https://" + u).host.toLowerCase().replace(/^www\./, "");
    return h || null;
  } catch {
    return null;
  }
}

// ───────────── the single funnel into saveLead ─────────────
export type Posting = {
  source: string;
  company: string;
  title: string;
  jobUrl: string;
  html: string; // posting body (HTML or text) — contacts are extracted from this
  hq?: string | null;
  region?: string | null;
  location?: string | null;
  fallbackCountry?: string | null;
  website?: string | null;
  externalId?: string | null;
  contactName?: string | null;
  contactTitle?: string | null;
  skipLangCheck?: boolean;
};

export const tally: Record<string, number> = {};
const bump = (k: string) => (tally[k] = (tally[k] || 0) + 1);

export async function harvestPosting(p: Posting): Promise<string> {
  const text = htmlToText(p.html || "");
  const title = decodeEntities(p.title || "").replace(/\s+/g, " ").trim();
  const company = cleanBoardCompany(p.company);
  if (!title || !company) return (bump("missing-title-company"), "missing");
  if (!isTargetRole(title, text)) return (bump("not-target"), "not-target");
  if (!p.skipLangCheck && FOREIGN_LANG_ROLE.test(title)) return (bump("foreign-market-title"), "foreign");
  const country = resolveCountry({ hq: p.hq, region: p.region, location: p.location, text, fallback: p.fallbackCountry });
  if (!country) return (bump("non-target-market"), "market");
  if (isAgencyForClient(company, text)) return (bump("agency-for-client"), "agency");
  const c = selectContacts(p.html, country);
  if (!c.email && !c.whatsapp && !c.phone) return (bump("no-contact"), "no-contact");
  const site = p.website && !isPlatformDomain(hostOf(p.website) || "") ? p.website : null;
  const evidence = [c.emailEvidence, c.whatsappEvidence, c.phoneEvidence].filter(Boolean).join(" || ");
  const r = await saveLead({
    company,
    domain: hostOf(site),
    website: site,
    country,
    email: c.email,
    whatsapp: c.whatsapp,
    phone: c.phone,
    contactName: p.contactName || null,
    contactTitle: p.contactTitle || null,
    jobTitle: title,
    jobUrl: p.jobUrl,
    evidence,
    source: p.source,
    description: text.slice(0, 4500),
    externalId: p.externalId || null,
  });
  bump("save:" + r);
  return r;
}

export function printTally(label: string) {
  console.log(`[tally ${label}] ${JSON.stringify(tally)}`);
}

export { fetchPage, fetchJson, htmlToText, decodeEntities, sleep };
