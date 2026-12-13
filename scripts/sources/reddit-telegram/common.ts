// Shared filters for community posts (Reddit / Telegram): employer detection, scam/agency rejection,
// company-name extraction and country classification. Contacts always come from pickContacts().
import { guessCountry, isPlatformDomain, isFreeMail, Contacts } from "../../lib/leads";

export const FOR_HIRE_TITLE =
  /(\[\s*for\s*hire\s*\]|\(\s*for\s*hire\s*\)|^\s*for\s*hire\b|\bfor\s*hire\s*[|:\]-]|🚨\s*for hire|\bhire me\b|available for (?:work|hire|new)|looking for (?:work|a job|job|jobs|clients|new clients|opportunit|remote work|a position|a role|employment|gigs?)|open to (?:work|opportunit|new)|seeking (?:work|employment|a position|a role|remote (?:work|job|position)|opportunit|a job|job)|\[\s*fh\s*\]|\bresume review\b|offering (?:my )?services)/i;

export const EMPLOYER_TITLE =
  /(\[\s*hiring\s*\]|\(\s*hiring\s*\)|\bhiring\b|we(?:'| a)re (?:hiring|looking|seeking)|now hiring|is hiring|looking to hire|\bjob opening|positions? (?:available|open)|\bvacanc|join our (?:team|sales)|\bneed(?:ed|ing)?\b[^.!?\n]{0,40}\b(?:setters?|callers?|closers?|sdrs?|bdrs?|sales|telemarketers?|reps?|agents?)|(?:seeking|looking for)\s+(?:an?\s+|\d+\s+)?(?:experienced\s+|motivated\s+|remote\s+|full[- ]time\s+|part[- ]time\s+)*(?:appointment|cold|sales|sdr|bdr|closer|setter|telemarket|inside sales|outbound|lead gen|b2b|high[- ]ticket|phone|call))/i;

export const EMPLOYER_BODY =
  /(we(?:'| a)re (?:currently )?(?:hiring|looking for|seeking|searching for|expanding|growing)|i(?:'m| am) (?:currently )?(?:hiring|looking to hire|looking for (?:an?|\d+) )|we (?:are )?need (?:an?|\d+)|join our team|to apply\b|how to apply|send (?:your|us your|me your) (?:cv|resume|résumé|application)|e-?mail (?:your|us your|me your) (?:cv|resume|résumé)|(?:company|business) (?:is )?(?:hiring|looking|seeking)|position (?:is )?(?:open|available)|we offer\b|compensation\b|pay(?:s)?:|salary\b|per hour|\/hr\b|\bcommission)/i;

export const SCAM =
  /(registration fee|training fee|upfront (?:fee|payment|cost)|pay (?:a |the )?(?:small )?fee|pay to (?:join|start)|starter kit|deposit (?:required|of)|security deposit|refundable|crypto(?:currency)? (?:invest|trading|signals)|forex|binary option|investment (?:plan|opportunit)|\btask(?:s)? (?:job|work|based)\b|telegram task|like (?:and|&) (?:subscribe|follow)|rate (?:products|hotels|apps)|\bmlm\b|multi[- ]level|network marketing|pyramid|recruit (?:others|people under)|be your own boss.*join|onlyfans|chatter|adult content|gift ?cards?|cash ?app (?:payment|transfer)|earn \$?\d{2,4} ?(?:\/|per|a) ?(?:day|hour) (?:from home )?with no experience|no experience needed[^.]{0,40}\$\d{3,})/i;

export const THIRD_PARTY =
  /(on behalf of (?:a|an|our|my|one of our) clients?|recruiting for (?:a|an|our|my) clients?|hiring for (?:a|an|one of our) clients?|(?:our|my) client,? (?:a|an|is|are|who|based|in|that)|client of ours|confidential client|undisclosed client|staffing (?:agency|firm) (?:is )?(?:seeking|hiring|looking)|recruitment (?:agency|firm) (?:is )?(?:seeking|hiring|looking))/i;

const LEGAL_SUFFIX =
  "(?:LLC|L\\.L\\.C\\.|Inc\\.?|Ltd\\.?|Limited|Pty\\.? Ltd\\.?|PLC|Corp\\.?|Corporation|Co\\.|GmbH|LLP|LP|Group|Agency|Realty|Solutions|Consulting|Consultants|Media|Marketing|Partners|Holdings|Capital|Ventures|Labs|Studios?|Technologies|Systems|Digital|Insurance|Roofing|Solar|Homes|Properties|Advisors|Advisory|Financial|Services|Enterprises|Industries|Global|International|Health|Healthcare|Logistics|Software|Networks|Associates|Brands|Academy|Institute)";

const NAME_WORD = "[A-Z][A-Za-z0-9&'’.+-]*";
const STOP_NAME =
  /^(we|our|i|my|the|a|an|this|that|hiring|hire|remote|sales|job|jobs|position|role|team|company|business|client|clients|us|usa|uk|we're|we’re|looking|seeking|join|apply|email|contact|dm|pay|salary|compensation|commission|full|part|time|about|location|requirements|responsibilities|what|who|why|how|location|appointment|setter|cold|caller|closer|high|ticket|b2b|saas|sdr|bdr|for|and|or|with|in|at|on|to|of|is|are|be|if|you|your|please|hello|hi|hey|note|update|edit|urgent|immediate|now|new|open|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|est|pst|cst|mst|pt|et|ct|usd|gbp|aud|cad|virtual|assistant|va|inside|outbound|inbound|lead|leads|generation|customer|service|support|representative|rep|reps|agent|agents|specialist|executive|account|manager|development|business development|setters|callers|closers|work|from|home|wfh|reddit|linkedin|indeed|upwork|fiverr|calendly|google|zoom|whatsapp|telegram|discord|slack|n\/a|none|tbd|tba|confidential|stealth|startup|agency|firm|llc|inc|ltd|group|solutions|services|marketing|media|digital|consulting)$/i;

function cleanName(n: string): string | null {
  let x = (n || "")
    .replace(/\*\*|__|`|#+/g, "")
    .replace(/[\s,;:.!?)(\]\[–—-]+$/g, "")
    .replace(/^[\s,;:.!?)(\]\[–—-]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  x = x.replace(/^(?:the\s+)?(?:team\s+at\s+|folks\s+at\s+)/i, "");
  if (x.length < 2 || x.length > 60) return null;
  if (STOP_NAME.test(x)) return null;
  if (/^(we|our|i|my|this|a|an)\b/i.test(x)) return null;
  if (/\b(hiring|looking|seeking|is|are|we|our|you|your|i|my|job|position|remote|apply|email|dm|need|needs|wanted|opportunity|role)\b/i.test(x) && !new RegExp(LEGAL_SUFFIX + "$").test(x)) return null;
  if (/^[a-z]/.test(x) && !/\.(com|io|co|ai|net|org)$/i.test(x)) return null; // must look like a proper noun
  if (/^\d+$/.test(x)) return null;
  if ((x.match(/\s/g) || []).length > 5) return null;
  return x;
}

/** Business name named in the post (labels, legal suffixes, "X is hiring", "at X"). Null if unsure. */
export function extractCompany(title: string, body: string): string | null {
  const t = `${title}\n${body}`.replace(/ /g, " ");
  const tries: (string | undefined)[] = [];
  // 1) explicit labels
  for (const m of t.matchAll(/(?:^|\n|\|)\s*[*_]*\s*(?:company(?: name)?|business(?: name)?|employer|organi[sz]ation|agency|brand|hiring company)\s*[*_]*\s*[:：–—-]\s*[*_]*\s*([^\n|•]{2,70})/gi)) tries.push(m[1].split(/\s+[-–—|(]\s+|\s*\(|,\s|\s+-\s/)[0]);
  // 2) names with legal/industry suffixes
  for (const m of t.matchAll(new RegExp(`\\b((?:${NAME_WORD}\\s+){0,4}${LEGAL_SUFFIX})(?=[\\s,.!?)'’:;]|$)`, "g"))) tries.push(m[1]);
  // 3) "<Name> is hiring / is looking / is seeking / is a"
  for (const m of t.matchAll(new RegExp(`(?:^|[.!?\\n]\\s*)((?:${NAME_WORD}\\s+){0,3}${NAME_WORD})\\s+(?:is|are)\\s+(?:currently\\s+|now\\s+|actively\\s+)?(?:hiring|looking|seeking|searching|expanding|growing|a\\s+(?:fast|rapidly|leading|growing|us|uk|boutique|full|digital|marketing|b2b|saas|real|solar|roofing|home|insurance|family|small|local|well))`, "g"))) tries.push(m[1]);
  // 4) "At <Name>, we" / "We are <Name>," / "Join <Name>" / "Welcome to <Name>" / "here at <Name>"
  for (const m of t.matchAll(new RegExp(`\\b(?:At|at|here at|Here at)\\s+((?:${NAME_WORD}\\s+){0,3}${NAME_WORD})\\s*,\\s*(?:we|our)`, "g"))) tries.push(m[1]);
  for (const m of t.matchAll(new RegExp(`\\b(?:We are|We're|We’re|we are|we're)\\s+((?:${NAME_WORD}\\s+){0,3}${NAME_WORD})\\s*(?:,|\\(|—|–|-\\s)`, "g"))) tries.push(m[1]);
  for (const m of t.matchAll(new RegExp(`\\b(?:Join|join)\\s+((?:${NAME_WORD}\\s+){0,3}${NAME_WORD})(?:'s|’s)?\\s+(?:as|team|sales|in|and)\\b`, "g"))) tries.push(m[1]);
  // 5) title "[Hiring] Role - Company" / "Role at Company" / "Company - Role"
  const tt = title.replace(/\[[^\]]*\]|\([^)]*hiring[^)]*\)/gi, " ").replace(/\s+/g, " ").trim();
  const at = tt.match(new RegExp(`\\b(?:at|@)\\s+((?:${NAME_WORD}\\s*){1,4})(?:[-|–—(,]|$)`));
  if (at) tries.push(at[1]);
  for (const name of tries) {
    const c = name ? cleanName(name) : null;
    if (c) return c;
  }
  return null;
}

const NON_COMPANY_LINK = /(google\.|goo\.gl|forms\.gle|calendly|typeform|jotform|loom\.com|youtu|vimeo|imgur|redd\.it|reddit|bit\.ly|tinyurl|linktr\.ee|wa\.me|whatsapp|t\.me|telegram|discord|notion\.|airtable|zoom\.us|tally\.so|forms\.office|microsoft\.com|dropbox|drive\.|docs\.|canva|wikipedia|amazon\.|apple\.com|paypal|stripe|gofundme|patreon|substack|medium\.com|tiktok|facebook|instagram|twitter|x\.com|linkedin|indeed|glassdoor|upwork|fiverr|onlinejobs|jobstreet|wellfound|workable|lever\.co|greenhouse|ashby|bamboohr|breezy|recruitee|zohorecruit|jazzhr|applytojob|clickup|hubspot\.com|salesforce\.com|gohighlevel|leadconnectorhq|msgsndr|wix\.com|wixsite|carrd\.co|webflow\.io|squarespace|shopify|godaddy|github|gitlab|vercel\.app|netlify\.app|herokuapp|pages\.dev|archive\.org|imgbb|prnt\.sc|gyazo|streamable|giphy|tenor)/i;

/** First plausible company website linked in the post (not a platform/form/social link). */
export function extractWebsite(raw: string): string | null {
  for (const m of raw.matchAll(/https?:\/\/(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})(?:[\/?#][^\s)\]"'<>]*)?/gi)) {
    const host = m[1].toLowerCase();
    if (NON_COMPANY_LINK.test(host) || isPlatformDomain(host)) continue;
    return host;
  }
  return null;
}

const NON_TARGET_COUNTRY =
  /(₹|\binr\b|rupees?|\blpa\b|\blakhs?\b|\bcrores?\b|\bpkr\b|\bnaira\b|₦|\bngn\b|\bkes\b|bangalore|bengaluru|mumbai|new delhi|\bdelhi\b|noida|gurgaon|gurugram|hyderabad|\bpune\b|chennai|kolkata|ahmedabad|jaipur|chandigarh|indore|kochi|lahore|karachi|islamabad|rawalpindi|faisalabad|\blagos\b|\babuja\b|nairobi|\bdhaka\b|\bmanila\b|\bcebu\b|davao|makati|taguig|pasig|quezon city|₱|\bphp ?\d|\d ?php\b|\bpesos?\b|\bbdt\b|\begp\b|\bdubai\b|\bkarnataka\b|\bkerala\b|maharashtra|punjab|sindh|cairo|\bindia\b|pakistan|nigeria|bangladesh|indonesia|vietnam|\bkenya\b|\begypt\b|sri lanka|\bnepal\b|colombia|mexico|brazil|argentina)/i;

const TARGET_MARKET =
  /(\b(?:us|u\.s\.|usa|american|uk|u\.k\.|british|australian|aussie|canadian|canada|united states|united kingdom|australia|north american?)\b[- ](?:based|clients?|customers?|market|markets|companies|company|businesses|business|homeowners|leads|prospects|agency|firm|startup|brand|time ?zones?|hours|shift|accent|english)|\b(?:based|located|headquartered|hq|incorporated|registered) in (?:the )?(?:us|u\.s\.|usa|united states|uk|united kingdom|england|london|australia|sydney|melbourne|canada|toronto|new york|california|texas|florida)\b|\b(?:est|pst|cst|mst|edt|pdt|cdt|aest|aedt|gmt|bst)\b|eastern time|pacific time|central time|\$\d|\busd\b|£|\bgbp\b|\baud\b|\bcad\b)/i;

/** Returns US/UK/AU/CA/NZ/IE, or null when the company is clearly based elsewhere without serving those markets. */
export function classifyCountry(text: string, emailDomain: string | null, website: string | null, defaultUS: boolean): string | null {
  const doms = [emailDomain, website].filter(Boolean).map(d => d!.toLowerCase());
  for (const d of doms) {
    if (/\.(co\.uk|org\.uk|uk)$/.test(d)) return "UK";
    if (/\.(com\.au|net\.au|org\.au|au)$/.test(d)) return "AU";
    if (/\.ca$/.test(d)) return "CA";
    if (/\.(co\.nz|nz)$/.test(d)) return "NZ";
    if (/\.ie$/.test(d)) return "IE";
  }
  const foreignTld = doms.some(d => /\.(in|pk|ng|bd|ph|ke|lk|np|eg|za|ae|id|vn|my|co|mx|br|ar|ru|ua|pl|ro|tr|de|fr|es|it|nl|cn|hk|sg)$/.test(d) && !isFreeMail(d));
  const tm = TARGET_MARKET.test(text);
  const g = guessCountry(text, "");
  if ((foreignTld || NON_TARGET_COUNTRY.test(text)) && !tm) return null;
  if (g) return g;
  if (tm) return "US";
  return defaultUS ? "US" : null;
}

/** Evidence focused on the saved contact values (each window keeps the contact visible). */
export function buildEvidence(c: Contacts): string {
  const parts: string[] = [];
  const focus = (ev: string, needle: string) => {
    if (!ev) return "";
    const i = ev.toLowerCase().indexOf(needle.toLowerCase());
    if (i < 0) return ev.slice(0, 150);
    return ev.slice(Math.max(0, i - 55), i + needle.length + 45);
  };
  if (c.email) parts.push(focus(c.emailEvidence, c.email));
  if (c.whatsapp) parts.push(focus(c.whatsappEvidence, c.whatsapp.slice(-4)));
  if (c.phone) parts.push(focus(c.phoneEvidence, c.phone.slice(-4)));
  return parts.filter(Boolean).join(" … ");
}
