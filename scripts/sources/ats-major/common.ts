// Shared helpers for the ats-major harvesters (location classification, extra contact filters).
import { findEmails, pickContacts, htmlToText, guessCountry, Contacts } from "../../lib/leads";

export const TARGET = new Set(["US", "UK", "AU", "CA", "NZ", "IE"]);

const US_STATES =
  "alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|district of columbia";
const US_ABBR =
  "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC";
const US_CITIES =
  "new york|nyc|san francisco|los angeles|chicago|boston|seattle|austin|denver|atlanta|miami|dallas|houston|phoenix|philadelphia|san diego|san jose|portland|nashville|salt lake|minneapolis|detroit|charlotte|raleigh|pittsburgh|columbus|indianapolis|tampa|orlando|las vegas|st\\.? louis|kansas city|baltimore|sacramento|palo alto|mountain view|menlo park|redwood city|irvine|boulder|scottsdale|san mateo|sunnyvale|santa monica|oakland|brooklyn|jersey city|hoboken|cincinnati|cleveland|milwaukee|omaha|boise|lehi|provo|durham|richmond|louisville|tulsa|oklahoma city|albuquerque|tucson|fort lauderdale|jacksonville|st\\.? petersburg|buffalo|rochester|hartford|providence|new orleans|memphis|birmingham, al|plano|frisco|irving|fort worth|san antonio|bellevue|redmond|kirkland|cambridge, ma|somerville|arlington|reston|mclean|herndon|bethesda|ann arbor|madison|des moines|lincoln|greenville|charleston|savannah|chattanooga|knoxville|lexington|draper|south jordan|tempe|chandler|mesa|alpharetta";
const UK_RE =
  /(united kingdom|\bu\.?k\.?\b|great britain|\bgb\b|england|scotland|wales|northern ireland|london|manchester|birmingham(?!, al)|leeds|glasgow|edinburgh|bristol|liverpool|belfast|cardiff|newcastle|sheffield|nottingham|leicester|southampton|brighton|milton keynes|reading, uk|cambridge, uk|oxford, uk|bath, uk|york, uk)/i;
const AU_RE = /(australia|sydney|melbourne|brisbane|perth|adelaide|canberra|gold coast|hobart|darwin|new south wales|\bnsw\b|queensland|\bqld\b|victoria, au)/i;
const CA_RE = /(canada|toronto|vancouver|montr[eé]al|calgary|ottawa|edmonton|waterloo|winnipeg|halifax|mississauga|ontario|british columbia|qu[eé]bec|alberta|saskatchewan|manitoba|nova scotia)/i;
const CA_ABBR_RE = /, (?:ON|BC|QC|AB)\b/;
const NZ_RE = /(new zealand|auckland|wellington|christchurch)/i;
const IE_RE = /((?<!northern )ireland|dublin|\bcork\b|galway|limerick)/i;
const US_RE = new RegExp(
  `(united states|\\busa\\b|\\bu\\.s\\.a?\\.?(?![a-z])|\\bus\\b|\\bamerica\\b|north america|\\b(?:${US_STATES})\\b|\\b(?:${US_CITIES})\\b)`,
  "i",
);
const US_ABBR_RE = new RegExp(`(?:,|\\s-)\\s*(?:${US_ABBR})\\b(?!-)`); // case-sensitive: "Austin, TX"
const US_ABBR_ONLY = new RegExp(`^\\s*(?:${US_ABBR})\\s*$`);

const OTHER_RE =
  /(germany|deutschland|berlin|munich|m[üu]nchen|hamburg|frankfurt|cologne|k[öo]ln|france|paris|lyon|spain|madrid|barcelona|valencia|italy|milan|rome|netherlands|amsterdam|rotterdam|india|bangalore|bengaluru|hyderabad|mumbai|delhi|pune|chennai|gurgaon|gurugram|noida|kolkata|ahmedabad|singapore|japan|tokyo|china|shanghai|beijing|shenzhen|hong kong|taiwan|taipei|korea|seoul|brazil|brasil|s[ãa]o paulo|rio de janeiro|mexico|m[ée]xico|guadalajara|monterrey|argentina|buenos aires|colombia|bogot[áa]|medell[íi]n|chile|santiago|peru|lima|uruguay|montevideo|costa rica|poland|warsaw|krak[óo]w|wroc[łl]aw|portugal|lisbon|porto|sweden|stockholm|denmark|copenhagen|norway|oslo|finland|helsinki|switzerland|z[üu]rich|geneva|austria|vienna|belgium|brussels|israel|tel aviv|uae|dubai|abu dhabi|saudi|riyadh|qatar|doha|philippines|manila|cebu|indonesia|jakarta|vietnam|ho chi minh|hanoi|thailand|bangkok|malaysia|kuala lumpur|turkey|t[üu]rkiye|istanbul|egypt|cairo|nigeria|lagos|kenya|nairobi|south africa|cape town|johannesburg|czech|prague|romania|bucharest|hungary|budapest|greece|athens|ukraine|kyiv|serbia|belgrade|bulgaria|sofia|croatia|zagreb|estonia|tallinn|latvia|riga|lithuania|vilnius|luxembourg|emea|apac|latam|europe|asia|africa|middle east|pakistan|karachi|lahore|bangladesh|dhaka|sri lanka|nepal|morocco|ghana|cyprus|malta)/i;
const REMOTE_RE = /(remote|anywhere|distributed|work from home|\bwfh\b|virtual|home[- ]based)/i;

/** Classify one location string: a target country code, "OTHER", "REMOTE" or null (unknown). */
export function classifyLoc(loc: string): string | null {
  const s = (loc || "").trim();
  if (!s) return null;
  if (AU_RE.test(s)) return "AU";
  if (UK_RE.test(s)) return "UK";
  if (CA_RE.test(s) || CA_ABBR_RE.test(s)) return "CA";
  if (NZ_RE.test(s)) return "NZ";
  if (IE_RE.test(s)) return "IE";
  if (US_RE.test(s)) return "US";
  if (OTHER_RE.test(s)) return "OTHER";
  if (US_ABBR_RE.test(s) || US_ABBR_ONLY.test(s)) return "US";
  if (REMOTE_RE.test(s)) return "REMOTE";
  return null;
}

/**
 * Decide the job's country from its location strings (+ ISO codes), falling back to the description for
 * remote / unknown locations. Returns null when the job is not for a US/UK/AU/CA/NZ/IE market.
 */
export function jobCountry(locs: string[], isoCodes: string[], description: string): string | null {
  const iso = isoCodes.map(c => (c || "").toUpperCase()).map(c => (c === "GB" ? "UK" : c === "USA" ? "US" : c));
  for (const c of iso) if (TARGET.has(c)) return c;
  let sawOther = false;
  let sawRemoteOrUnknown = false;
  for (const l of locs) {
    const c = classifyLoc(l);
    if (c && TARGET.has(c)) return c;
    if (c === "OTHER") sawOther = true;
    else sawRemoteOrUnknown = true;
  }
  if (iso.some(c => c && !TARGET.has(c))) sawOther = true;
  if (sawOther && !sawRemoteOrUnknown) return null;
  if (sawOther) return null; // e.g. "Remote - EMEA" style mixes
  const g = guessCountry(description.slice(0, 20000), "");
  return TARGET.has(g) ? g : null;
}

const BAD_LOCAL =
  /(fraud|scam|phish|privacy|accommodat|accessib|disabilit|^ada$|eeo|benefit|payroll|legal|compliance|ethics|whistle|gdpr|^dpo$|dataprotect|data[._-]protect|security|unsubscribe|no-?reply|donotreply|investor|^press$|^media$|leave|^tax|verification|verify|background)/i;
const BAD_DOMAIN =
  /(\.gov(\.[a-z]{2})?$|\.mil$|checkr\.com$|hireright\.com$|sterlingcheck\.com$|sterling\.com$|goodhire\.com$|hirevue\.com$|firstadvantage\.com$|certn\.co$|workday\.com$|paradox\.ai$|modernhire\.com$|criteriacorp\.com$|e-verify|everify|dhs\.gov|eeoc|ofccp|truework\.com$|theworknumber\.com$|equifax\.com$|experian\.com$|transunion\.com$)/i;
const BAD_CTX = /(privacy (?:notice|policy|rights|request|team|office)|data subject|\bccpa\b|\bgdpr\b|do not sell|right to (?:know|delete|access|correct)|report (?:any )?(?:suspected )?(?:fraud|scam)|phishing|fraudulent|impersonat)/i;
const STAFFING_NAME = /(staffing|recruit(?:ing|ment|ers)\b|talent (?:solutions|partners|acquisition partners)|search (?:group|partners)|headhunt|placement|personnel|employment (?:agency|services)|manpower)/i;
const CLIENT_RE = /(on behalf of (?:our|a|one of our) client|our client(?:'s)? (?:is|are|has|seeks|seeking|located|based)|for (?:one of )?our clients?\b|confidential client)/i;
const PHONE_BAD_CTX = /(eeoc|ofccp|department of|commission|e-?verify|\bdol\b|labor|civil rights|attorney general|federal|state of|\bfax\b|\btty\b|\btdd\b|relay|hotline|ethics|fraud|\b311\b)/i;
const NON_JOB_TITLE = /(general application|talent (?:community|pool|network)|expression of interest|future opportunit|don'?t see|open application|speculative|join our talent|resume drop|internal only)/i;

export function isNonJobTitle(t: string) {
  return NON_JOB_TITLE.test(t || "");
}
export function looksLikeStaffing(company: string, text: string) {
  return STAFFING_NAME.test(company || "") || CLIENT_RE.test(text || "");
}

export type Picked = {
  email: string | null;
  whatsapp: string | null;
  phone: string | null;
  evidence: string;
  emailKind: string | null;
};

/**
 * pickContacts() plus stricter filters for ATS postings (fraud / privacy / background-check / government contacts).
 * Only ever returns values that pickContacts returned.
 */
export function pickStrict(raw: string, o: Parameters<typeof pickContacts>[1]): Picked | null {
  const c: Contacts = pickContacts(raw, o);
  let email: string | null = null;
  let emailEv = "";
  let kind: string | null = null;
  if (c.allEmails.length) {
    const ctxMap = new Map(findEmails(raw).map(h => [h.value, h.context]));
    for (const e of c.allEmails) {
      const [local, domain] = e.split("@");
      const ctx = e === c.email ? c.emailEvidence : ctxMap.get(e) || "";
      if (BAD_LOCAL.test(local) || BAD_DOMAIN.test(domain)) continue;
      const hiringLocal = /(career|jobs?|recruit|talent|hiring|people|apply|resume|cv|join|hr$|^hr)/i.test(local);
      if (!hiringLocal && BAD_CTX.test(ctx)) continue;
      if (!ctx) continue;
      email = e;
      emailEv = ctx;
      kind = e === c.email ? c.emailKind : "alt";
      break;
    }
  }
  const whatsapp = c.whatsapp;
  let phone = c.phone;
  if (phone && PHONE_BAD_CTX.test(c.phoneEvidence)) phone = null;
  if (!email && !whatsapp && !phone) return null;
  const parts: string[] = [];
  if (email) parts.push(emailEv.slice(0, whatsapp || phone ? 200 : 350));
  if (whatsapp) parts.push(c.whatsappEvidence.slice(0, email ? 140 : 300));
  if (phone) parts.push(c.phoneEvidence.slice(0, email || whatsapp ? 140 : 300));
  return { email, whatsapp, phone, evidence: parts.join(" || "), emailKind: kind };
}

export function hostOf(u: string): string | null {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function textOf(html: string) {
  return htmlToText(html || "");
}
