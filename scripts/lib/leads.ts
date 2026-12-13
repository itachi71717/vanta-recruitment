// Shared lead-harvesting library: fetching, contact extraction, quality rules, and DB saving.
// Rules: never guess emails or numbers; every saved lead needs a real contact found on a page
// plus a job URL proving the company is hiring. Evidence snippets are stored in notes.
import { PrismaClient, Prisma } from "@prisma/client";

export const prisma = new PrismaClient();
export const RUN_TAG = process.env.LEAD_RUN_TAG || "run-20261212";
export const RUN_START = new Date(process.env.LEAD_RUN_START || "2026-12-11T22:30:00Z");
export const AGENT = process.env.LEAD_AGENT || "manual";

export const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// ───────────────────────────── fetching ─────────────────────────────

export type Page = { ok: boolean; status: number; text: string; url: string; error?: string };

export async function fetchPage(
  url: string,
  opts: { headers?: Record<string, string>; timeoutMs?: number; method?: string; body?: string } = {},
): Promise<Page> {
  try {
    const res = await fetch(url, {
      method: opts.method || "GET",
      body: opts.body,
      redirect: "follow",
      headers: {
        "User-Agent": UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7",
        "Accept-Language": "en-US,en;q=0.9",
        ...(opts.headers || {}),
      },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 25000),
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text, url: res.url || url };
  } catch (e: any) {
    return { ok: false, status: 0, text: "", url, error: String(e?.cause?.code || e?.message || e) };
  }
}

export async function fetchJson<T = any>(
  url: string,
  opts: { headers?: Record<string, string>; timeoutMs?: number; method?: string; body?: string } = {},
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  const p = await fetchPage(url, { ...opts, headers: { Accept: "application/json, text/plain, */*", ...(opts.headers || {}) } });
  if (!p.ok) return { ok: false, status: p.status, data: null, error: p.error || p.text.slice(0, 200) };
  try {
    return { ok: true, status: p.status, data: JSON.parse(p.text) as T };
  } catch {
    return { ok: false, status: p.status, data: null, error: "invalid-json: " + p.text.slice(0, 120) };
  }
}

// ───────────────────────────── text helpers ─────────────────────────────

function safeCp(n: number) {
  try {
    return String.fromCodePoint(n);
  } catch {
    return " ";
  }
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d{1,7});/g, (_, d) => safeCp(parseInt(d, 10)))
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, h) => safeCp(parseInt(h, 16)))
    .replace(/&commat;/gi, "@")
    .replace(/&period;/gi, ".")
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

export function htmlToText(html: string): string {
  let h = html || "";
  if (/&lt;\/?[a-z]/i.test(h)) h = decodeEntities(h); // double-encoded HTML (RSS/JSON)
  return decodeEntities(
    h
      .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|h[1-6]|tr|section|article|ul|ol)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

function deobfuscate(t: string): string {
  return t
    .replace(/\s*[\[\(\{]\s*(?:at|@)\s*[\]\)\}]\s*/gi, "@")
    .replace(/\s*[\[\(\{]\s*(?:dot|\.)\s*[\]\)\}]\s*/gi, ".")
    .replace(/([a-z0-9])\s+@\s+([a-z0-9])/gi, "$1@$2");
}

function contextAround(s: string, idx: number, isHtml: boolean, span = 220): string {
  const k = isHtml ? 3 : 1;
  const chunk = s.slice(Math.max(0, idx - span * k), idx + span * k);
  return (isHtml ? htmlToText(chunk) : chunk).replace(/\s+/g, " ").trim().slice(0, 450);
}

// ───────────────────────────── emails ─────────────────────────────

const EMAIL_RE =
  /[a-z0-9][a-z0-9._%+'-]{0,63}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,24}/gi;
const BAD_TLD = /\.(png|jpe?g|gif|svg|webp|bmp|ico|css|js|json|xml|pdf|mp4|webm|woff2?|ttf|eot|php|html?|aspx?)$/i;

function cleanEmail(e: string): string | null {
  let x = (e || "").trim().toLowerCase();
  if (x.startsWith("mailto:")) x = x.slice(7);
  x = x.replace(/^[.'_%+-]+/, "").replace(/[.'-]+$/, "");
  if (BAD_TLD.test(x)) return null;
  const at = x.indexOf("@");
  if (at < 1 || at !== x.lastIndexOf("@")) return null;
  const local = x.slice(0, at);
  const domain = x.slice(at + 1);
  if (!domain.includes(".") || local.length > 64 || x.length > 100) return null;
  if (local.includes("..") || domain.includes("..")) return null;
  if (/^[0-9a-f]{16,}$/.test(local)) return null; // tracking hashes
  if (/u00[0-9a-f]{2}/i.test(local)) return null; // escaped unicode junk
  return x;
}

function decodeCf(hex: string): string {
  const key = parseInt(hex.slice(0, 2), 16);
  let out = "";
  for (let i = 2; i + 1 < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
  return out;
}

export type Hit = { value: string; context: string };

/** All emails on a page/text (visible text, mailto links, Cloudflare-protected), each with surrounding context. */
export function findEmails(raw: string): Hit[] {
  const hits = new Map<string, string>();
  const add = (e: string, ctx: string) => {
    for (const part of e.split(/[,;]/)) {
      const c = cleanEmail(part);
      if (c && !hits.has(c)) hits.set(c, ctx);
    }
  };
  const text = deobfuscate(htmlToText(raw || ""));
  for (const m of text.matchAll(EMAIL_RE)) add(m[0], contextAround(text, m.index!, false));
  for (const m of (raw || "").matchAll(/data-cfemail="([0-9a-f]{6,})"/gi)) add(decodeCf(m[1]), contextAround(raw, m.index!, true));
  for (const m of (raw || "").matchAll(/email-protection#([0-9a-f]{6,})/gi)) add(decodeCf(m[1]), contextAround(raw, m.index!, true));
  for (const m of (raw || "").matchAll(/mailto:([^"'?\s<>]+)/gi)) {
    let v = m[1];
    try {
      v = decodeURIComponent(v);
    } catch {}
    add(v, contextAround(raw, m.index!, true));
  }
  return [...hits].map(([value, context]) => ({ value, context }));
}

const FREE_MAIL = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.uk", "yahoo.com.au", "ymail.com", "rocketmail.com",
  "hotmail.com", "hotmail.co.uk", "outlook.com", "outlook.com.au", "live.com", "live.co.uk", "live.com.au", "msn.com",
  "aol.com", "icloud.com", "me.com", "mac.com", "proton.me", "protonmail.com", "pm.me", "gmx.com", "gmx.net",
  "mail.com", "yandex.com", "zoho.com", "zohomail.com", "tutanota.com", "hey.com", "bigpond.com", "bigpond.net.au",
  "optusnet.com.au", "btinternet.com", "sky.com", "virginmedia.com", "comcast.net", "verizon.net", "att.net",
  "sbcglobal.net", "cox.net", "mweb.co.za", "telkomsa.net", "webmail.co.za", "vodamail.co.za", "iafrica.com",
]);
export function isFreeMail(domain: string) {
  const d = domain.toLowerCase();
  return FREE_MAIL.has(d) || /^(yahoo|hotmail|outlook|live)\.[a-z.]+$/.test(d);
}

// Job boards, ATS vendors, platforms, placeholder and tracking domains: never a hiring company's contact.
const PLATFORM_DOMAINS = [
  "indeed.com", "linkedin.com", "glassdoor.com", "ziprecruiter.com", "monster.com", "reed.co.uk", "seek.com.au",
  "seek.co.nz", "jora.com", "adzuna.com", "onlinejobs.ph", "upwork.com", "fiverr.com", "reddit.com", "redditmail.com",
  "telegram.org", "t.me", "google.com", "facebook.com", "fb.com", "instagram.com", "twitter.com", "x.com",
  "sentry.io", "wixpress.com", "example.com", "example.org", "example.net", "domain.com", "email.com",
  "yourdomain.com", "yourcompany.com", "company.com", "test.com", "greenhouse.io", "lever.co", "ashbyhq.com",
  "workable.com", "smartrecruiters.com", "recruitee.com", "breezy.hr", "bamboohr.com", "applytojob.com",
  "jazzhr.com", "myworkday.com", "myworkdayjobs.com", "icims.com", "jobvite.com", "teamtailor.com", "personio.de",
  "personio.com", "pinpointhq.com", "rippling.com", "paylocity.com", "paycom.com", "adp.com", "ultipro.com",
  "successfactors.com", "taleo.net", "oraclecloud.com", "w3.org", "schema.org", "cloudflare.com", "github.com",
  "gitlab.com", "weworkremotely.com", "remoteok.com", "remoteok.io", "remotive.com", "remotive.io", "himalayas.app",
  "jobicy.com", "arbeitnow.com", "workingnomads.com", "dynamitejobs.com", "hubstaff.com", "careerjunction.co.za",
  "pnet.co.za", "careers24.com", "gumtree.co.za", "gumtree.com", "gumtree.com.au", "jobmail.co.za",
  "workforceaustralia.gov.au", "dwp.gov.uk", "totaljobs.com", "cv-library.co.uk", "jobstreet.com", "kalibrr.com",
  "virtualstaff.ph", "craigslist.org", "snagajob.com", "careerbuilder.com", "simplyhired.com", "dice.com",
  "builtin.com", "wellfound.com", "angel.co", "otta.com", "welcometothejungle.com", "themuse.com", "flexjobs.com",
  "remote.co", "justremote.co", "jobspresso.co", "pangian.com", "nodesk.co", "4dayweek.io", "ycombinator.com",
  "workatastartup.com", "algolia.com", "mailchimp.com", "sendgrid.net", "mandrillapp.com", "sentry-next.wixpress.com",
  "careerone.com.au", "jobsdb.com", "bayt.com", "naukri.com", "joblum.com", "freelancer.com", "peopleperhour.com",
  "trello.com", "notion.so", "typeform.com", "calendly.com", "jotform.com", "wix.com", "squarespace.com",
  "godaddy.com", "wordpress.com", "shopify.com", "hostinger.com", "hcaptcha.com", "recaptcha.net",
];
export function isPlatformDomain(domain: string) {
  const d = domain.toLowerCase();
  return PLATFORM_DOMAINS.some(p => d === p || d.endsWith("." + p));
}

const JUNK_LOCAL =
  /^(no-?reply\d*|donotreply|do-not-reply|privacy|dataprivacy|data\.?protection|dpo|gdpr|legal|security|abuse|spam|phishing|fraud|accommodations?|accessibility|ada|eeo|eeoc|ethics|whistleblow\w*|press|media|pr|newsroom|newsletter|webmaster|postmaster|hostmaster|root|unsubscribe|bounces?|mailer-daemon|billing|invoices?|accountspayable|accounts-payable|ap|ar|orders?|returns?|shipping|feedback|investors?|ir|sponsors?|sponsorship|partnerships?|affiliates?|donations?|events?)$/i;
const PLACEHOLDER_LOCAL =
  /^(example|test|sample|your|yourname|your\.name|name|email|user|username|firstname|first\.last|firstname\.lastname|john\.?doe|jane\.?doe|someone|xxx+|abc|me)$/i;
const GENERIC_LOCAL =
  /^(info|information|hello|hi|hey|contact|contactus|contact-us|enquiries|enquiry|inquiries|inquiry|sales|support|help|helpdesk|service|services|customerservice|customer\.?service|care|admin|office|mail|email|team|general|reception|frontdesk|bookings?|marketing|accounts|operations|ops|studio|web|website)$/i;
const HIRING_LOCAL =
  /(career|(^|[._-])jobs?($|[._-])|^jobs|(^|[._-])hr($|[._-])|humanresources|human[._-]?resources|recruit|talent|hiring|(^|[._-])people($|[._-])|apply|applications?|resumes?|^cvs?$|^join|join[._-]?us|work[._-]?with[._-]?us|vacanc|opportunit|staffing|employment|^ta($|[._-])|onboarding)/i;
const APPLY_CTX =
  /(send|e-?mail|mail (?:your|us|me)|apply|application|résumé|resume|\bcv\b|cover letter|submit|contact|reach out|reach us|questions|interested|forward|\bdm\b|message|reply|write to|drop us|get in touch|hiring|recruit|whatsapp)/i;
const HIRING_CTX =
  /(career|\bjobs?\b|recruit|hiring|human resources|\bhr\b|talent|apply|applicat|resume|résumé|\bcv\b|join (?:our|the) team|vacanc|opening|position|work with us|employment)/i;

export type EmailVerdict = { ok: boolean; kind: string; reason?: string };

/**
 * Decide whether an email is a legitimate hiring contact.
 * fromJobPost: the text is the job posting itself (an address the poster gave for applications counts).
 * Otherwise (company website pages) only hiring inboxes or emails in explicit hiring context count.
 */
export function judgeEmail(email: string, o: { fromJobPost: boolean; context?: string }): EmailVerdict {
  const e = cleanEmail(email);
  if (!e) return { ok: false, kind: "invalid", reason: "invalid" };
  const [local, domain] = e.split("@");
  if (isPlatformDomain(domain)) return { ok: false, kind: "platform", reason: "platform-domain" };
  if (JUNK_LOCAL.test(local)) return { ok: false, kind: "junk", reason: "junk-local" };
  if (PLACEHOLDER_LOCAL.test(local)) return { ok: false, kind: "placeholder", reason: "placeholder" };
  const ctx = o.context || "";
  const free = isFreeMail(domain);
  if (HIRING_LOCAL.test(local) && !free) return { ok: true, kind: "hiring-inbox" };
  if (o.fromJobPost && APPLY_CTX.test(ctx)) {
    return { ok: true, kind: free ? "job-post-personal" : GENERIC_LOCAL.test(local) ? "job-post-inbox" : "job-post-direct" };
  }
  if (!o.fromJobPost && !free && !GENERIC_LOCAL.test(local) && HIRING_CTX.test(ctx)) {
    return { ok: true, kind: "company-page-hiring-contact" };
  }
  return {
    ok: false,
    kind: "not-hiring",
    reason: free ? "free-mail-no-apply-context" : GENERIC_LOCAL.test(local) ? "generic-inbox" : "no-hiring-context",
  };
}

// ───────────────────────────── phones / WhatsApp ─────────────────────────────

const DIAL: Record<string, string> = { US: "1", CA: "1", UK: "44", AU: "61", ZA: "27", PH: "63", NZ: "64", IE: "353" };

/** Normalise to +E.164. Returns null for anything that does not look like a real phone number. */
export function normalizePhone(raw: string, countryHint = "US"): string | null {
  let d = (raw || "").replace(/[^\d+]/g, "");
  const hadPlus = d.startsWith("+");
  d = d.replace(/\+/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  else if (!hadPlus) {
    const cc = DIAL[countryHint] || "1";
    if (d.startsWith("0")) d = cc + d.slice(1);
    else if ((countryHint === "US" || countryHint === "CA") && d.length === 10) d = "1" + d;
  }
  if (d.length < 10 || d.length > 15) return null;
  if (d.startsWith("1") && (d.length !== 11 || !/^1[2-9]\d{2}[2-9]/.test(d))) return null; // NANP shape
  if (/(\d)\1{5,}/.test(d)) return null;
  if (/(0123456|1234567|2345678|3456789|9876543)/.test(d)) return null;
  if (/^1(800|888|877|866|855|844|833)/.test(d)) return null; // toll-free switchboards
  return "+" + d;
}

/** WhatsApp numbers: wa.me / api.whatsapp.com links, or numbers explicitly labelled WhatsApp. */
export function findWhatsApp(raw: string, countryHint = "US"): Hit[] {
  const out = new Map<string, string>();
  const add = (num: string, ctx: string, intl: boolean) => {
    const n = normalizePhone(intl ? "+" + num.replace(/^\+/, "") : num, countryHint);
    if (n && !out.has(n)) out.set(n, ctx);
  };
  for (const m of (raw || "").matchAll(/(?:wa\.me\/|whatsapp\.com\/send\/?\?(?:[^"'\s<>]*?&(?:amp;)?)?phone=)\+?(\d{8,15})/gi)) {
    add(m[1], contextAround(raw, m.index!, true), true);
  }
  const text = htmlToText(raw || "");
  const NUM = String.raw`(\+?\(?\d[\d\s().\-]{6,20}\d)`;
  const after = new RegExp(String.raw`whats\s*-?\s*app\b[^\d+\n]{0,30}` + NUM, "gi");
  const before = new RegExp(NUM + String.raw`[^\d\n]{0,12}\(?\s*(?:via\s+|on\s+)?whats\s*-?\s*app`, "gi");
  for (const m of text.matchAll(after)) add(m[1], contextAround(text, m.index!, false), false);
  for (const m of text.matchAll(before)) add(m[1], contextAround(text, m.index!, false), false);
  return [...out].map(([value, context]) => ({ value, context }));
}

/** Phone numbers explicitly labelled as call/phone/mobile/text in a job post. */
export function findPhones(raw: string, countryHint = "US"): Hit[] {
  const out = new Map<string, string>();
  const text = htmlToText(raw || "");
  const re = /\b(?:call|phone|tel|telephone|mobile|mob|cell|text|sms|ring)\b[^\d+\n]{0,20}(\+?\(?\d[\d\s().\-]{7,18}\d)/gi;
  for (const m of text.matchAll(re)) {
    const digits = m[1].replace(/\D/g, "");
    const formatted = /[\s().\-+]/.test(m[1]) || (digits.startsWith("0") && digits.length >= 10 && digits.length <= 11);
    if (!formatted) continue;
    const n = normalizePhone(m[1], countryHint);
    if (n && !out.has(n)) out.set(n, contextAround(text, m.index!, false));
  }
  return [...out].map(([value, context]) => ({ value, context }));
}

export function sameSite(a: string, b: string) {
  const n = (s: string) => s.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");
  const x = n(a);
  const y = n(b);
  return x === y || x.endsWith("." + y) || y.endsWith("." + x);
}

export type Contacts = {
  email: string | null;
  emailKind: string | null;
  emailEvidence: string;
  allEmails: string[];
  whatsapp: string | null;
  whatsappEvidence: string;
  phone: string | null;
  phoneEvidence: string;
  rejected: { value: string; reason: string }[];
};

/**
 * Extract the best legitimate contacts from a job post or company page.
 * requireCompanyDomain: for company-website crawling, only accept emails on the company's own domain.
 */
export function pickContacts(
  raw: string,
  o: { fromJobPost: boolean; countryHint?: string; companyDomain?: string | null; requireCompanyDomain?: boolean },
): Contacts {
  const rejected: { value: string; reason: string }[] = [];
  const judged = findEmails(raw).map(h => ({ ...h, v: judgeEmail(h.value, { fromJobPost: o.fromJobPost, context: h.context }) }));
  const good = judged.filter(h => {
    if (!h.v.ok) {
      rejected.push({ value: h.value, reason: h.v.reason || h.v.kind });
      return false;
    }
    if (o.requireCompanyDomain && o.companyDomain && !sameSite(h.value.split("@")[1], o.companyDomain)) {
      rejected.push({ value: h.value, reason: "off-domain" });
      return false;
    }
    return true;
  });
  const rank = ["hiring-inbox", "job-post-direct", "job-post-inbox", "company-page-hiring-contact", "job-post-personal"];
  good.sort((a, b) => rank.indexOf(a.v.kind) - rank.indexOf(b.v.kind));
  const wa = findWhatsApp(raw, o.countryHint || "US");
  const phones = o.fromJobPost ? findPhones(raw, o.countryHint || "US").filter(p => !wa.some(w => w.value === p.value)) : [];
  return {
    email: good[0]?.value || null,
    emailKind: good[0]?.v.kind || null,
    emailEvidence: good[0]?.context || "",
    allEmails: good.map(g => g.value),
    whatsapp: wa[0]?.value || null,
    whatsappEvidence: wa[0]?.context || "",
    phone: phones[0]?.value || null,
    phoneEvidence: phones[0]?.context || "",
    rejected,
  };
}

// ───────────────────────────── role / country ─────────────────────────────

export const TARGET_ROLE_RE =
  /(cold[\s-]*call|appointment[\s-]*sett|\bsetters?\b|telemarket|tele-?sales|tele-?marketing|inside[\s-]*sales|outbound|sales[\s-]*development|\bsdrs?\b|\bbdrs?\b|business[\s-]*development|lead[\s-]*gen|\bclosers?\b|high[\s-]*ticket|account[\s-]*executive|sales[\s-]*(?:rep|representative|associate|agent|consultant|specialist|executive|advisor|caller|closer)|call[\s-]*cent(?:er|re)|contact[\s-]*cent(?:er|re)|phone[\s-]*sales|\bdialer\b|customer[\s-]*(?:service|support|care)[\s-]*(?:rep|representative|agent|specialist|associate)|renewals?[\s-]*(?:rep|specialist)|insurance[\s-]*(?:agent|sales)|\bsales\b)/i;

export function isTargetRole(title: string, description = ""): boolean {
  if (TARGET_ROLE_RE.test(title || "")) return true;
  // Generic titles (e.g. "Virtual Assistant") count when the description is about calling/selling.
  const d = (description || "").toLowerCase();
  return /(cold[\s-]*call|appointment[\s-]*sett|telemarket|outbound call|dialing|book(?:ing)? appointments|sales calls|lead gen)/.test(d) &&
    /(assistant|agent|representative|specialist|associate|caller|va\b)/i.test(title || "");
}

export function roleCategory(title: string, description = ""): string {
  const t = `${title} ${description}`.toLowerCase();
  if (/cold[\s-]*call|telemarket|tele-?sales|dialer|outbound call/.test(t)) return "cold-calling";
  if (/appointment[\s-]*sett|\bsetter\b|book(?:ing)? appointments/.test(t)) return "appointment-setting";
  if (/\bsdr\b|\bbdr\b|sales[\s-]*development|business[\s-]*development rep/.test(t)) return "sdr-bdr";
  if (/closer|high[\s-]*ticket/.test(t)) return "closer";
  if (/customer[\s-]*(service|support|care)|call[\s-]*cent|contact[\s-]*cent/.test(t)) return "customer-service";
  return "sales";
}

export function guessCountry(text: string, fallback = "US"): string {
  const t = ` ${(text || "").toLowerCase()} `;
  if (/(united kingdom|\bengland\b|scotland|\bwales\b|\blondon\b|manchester|birmingham|\bleeds\b|glasgow|bristol|liverpool|\buk\b|\bgbp\b|£)/.test(t)) return "UK";
  if (/(australia|\bsydney\b|melbourne|brisbane|\bperth\b|adelaide|\baud\b|a\$|\bnsw\b|victoria, au|queensland)/.test(t)) return "AU";
  if (/(canada|toronto|vancouver|calgary|montreal|\bcad\b|ontario)/.test(t)) return "CA";
  if (/(united states|\busa\b|u\.s\.|us-based|new york|california|texas|florida|chicago|\busd\b|\best\b|\bpst\b|\bcst\b)/.test(t)) return "US";
  return fallback;
}

// ───────────────────────────── database ─────────────────────────────

const TRANSIENT =
  /(P1001|P1002|P1008|P1017|P2024|Can't reach database|ECONNRESET|ETIMEDOUT|Connection (?:terminated|closed|reset)|Timed out fetching|server has closed|socket hang up|ENOTFOUND|connection pool)/i;

export async function db<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e: any) {
      const msg = `${e?.code || ""} ${e?.message || e}`;
      if (i < 8 && TRANSIENT.test(msg)) {
        await sleep(Math.min(30000, 4000 * (i + 1)));
        try {
          await prisma.$connect();
        } catch {}
        continue;
      }
      throw e;
    }
  }
}

export async function wakeDB() {
  await db(() => prisma.$queryRaw`SELECT 1`);
}

const PLATFORM_NAME =
  /^(indeed|linkedin|glassdoor|ziprecruiter|monster|reed|seek|jora|adzuna|onlinejobs(\.ph)?|upwork|fiverr|reddit|telegram|unknown|confidential|private|private company|n\/a|na|none|company|employer|hiring company|anonymous|undisclosed|stealth|stealth startup|our client|client)$/i;

export function cleanCompanyName(n: string): string {
  return decodeEntities(n || "")
    .replace(/\s+/g, " ")
    .replace(/^(we'?re hiring|now hiring|hiring)[:\s-]*/i, "")
    .replace(/\s*[-–|]\s*(careers?|jobs?|hiring)$/i, "")
    .trim()
    .slice(0, 120);
}

export type Lead = {
  company: string;
  domain?: string | null;
  website?: string | null;
  country: string;
  email?: string | null;
  whatsapp?: string | null;
  phone?: string | null;
  contactName?: string | null;
  contactTitle?: string | null;
  jobTitle: string;
  jobUrl: string; // proof the company is hiring
  contactUrl?: string | null; // page where the contact was found (defaults to jobUrl)
  evidence: string; // text snippet around the contact, copied from the page
  source: string;
  description?: string | null;
  externalId?: string | null;
};

export const stats = {
  created: 0,
  updated: 0,
  duplicate: 0,
  errors: 0,
  skipped: {} as Record<string, number>,
};

function skip(reason: string) {
  stats.skipped[reason] = (stats.skipped[reason] || 0) + 1;
  return `skipped:${reason}`;
}

async function ensureJob(companyId: string, l: Lead) {
  const exists = await db(() => prisma.job.findFirst({ where: { companyId, sourceUrl: l.jobUrl } }));
  if (exists) return;
  await db(() =>
    prisma.job.create({
      data: {
        title: (l.jobTitle || "Sales role").slice(0, 250),
        description: (l.description || l.evidence || "").slice(0, 5000),
        country: l.country || "US",
        source: l.source,
        sourceUrl: l.jobUrl,
        externalId: l.externalId || null,
        companyId,
        status: "active",
      },
    }),
  );
}

/**
 * Save one lead. Requires: a company name, a job URL, and at least one real contact (email / WhatsApp / phone).
 * Never overwrites an existing contact; only fills empty fields. Returns created | updated | duplicate | skipped:* | error.
 */
export async function saveLead(input: Lead): Promise<string> {
  try {
    let company = cleanCompanyName(input.company);
    const email = input.email ? cleanEmail(input.email) : null;
    const whatsapp = input.whatsapp || null;
    const phone = input.phone && input.phone !== whatsapp ? input.phone : null;
    if (!email && !whatsapp && !phone) return skip("no-contact");
    if (!input.jobUrl) return skip("no-job-url");
    if (email && (isPlatformDomain(email.split("@")[1]) || JUNK_LOCAL.test(email.split("@")[0]))) return skip("bad-email");
    if (!company || PLATFORM_NAME.test(company)) {
      // Unnamed poster: fall back to the corporate email domain, never to a free-mail address.
      const dom = email ? email.split("@")[1] : "";
      if (dom && !isFreeMail(dom)) company = dom;
      else return skip("no-company-name");
    }
    const domain = (input.domain || (email && !isFreeMail(email.split("@")[1]) ? email.split("@")[1] : "") || "")
      .toLowerCase()
      .replace(/^www\./, "") || null;

    const ors: Prisma.CompanyWhereInput[] = [{ name: { equals: company, mode: "insensitive" } }];
    if (email) ors.push({ email: { equals: email, mode: "insensitive" } });
    if (whatsapp) ors.push({ whatsapp });
    if (domain && !isFreeMail(domain)) ors.push({ domain: { equals: domain, mode: "insensitive" } });
    const existing = await db(() => prisma.company.findFirst({ where: { OR: ors } }));

    const ev = (input.evidence || "").replace(/\s+/g, " ").trim().slice(0, 350);
    const evidenceNote =
      `[${RUN_TAG}] ${input.source}: hiring "${(input.jobTitle || "").slice(0, 120)}" ${input.jobUrl}` +
      (input.contactUrl && input.contactUrl !== input.jobUrl ? ` | contact found at ${input.contactUrl}` : "") +
      ` | evidence: "${ev}"`;
    const contactNote = input.contactName
      ? `CONTACT: ${input.contactName}${input.contactTitle ? ` — ${input.contactTitle}` : ""}`
      : "";
    const role = roleCategory(input.jobTitle, input.description || "");

    if (existing) {
      const data: Prisma.CompanyUpdateInput = {};
      const added: string[] = [];
      if (!existing.email && email) { data.email = email; added.push("email"); }
      if (!existing.whatsapp && whatsapp) { data.whatsapp = whatsapp; added.push("whatsapp"); }
      if (!existing.phone && phone) { data.phone = phone; added.push("phone"); }
      if (!existing.domain && domain) data.domain = domain;
      if (!existing.website && input.website) data.website = input.website;
      await ensureJob(existing.id, input);
      if (!added.length) {
        stats.duplicate++;
        return "duplicate";
      }
      const notes = [existing.notes, contactNote && !(existing.notes || "").includes("CONTACT:") ? contactNote : "", evidenceNote]
        .filter(Boolean)
        .join(" | ");
      data.notes = notes.slice(0, 9000);
      data.tags = Array.from(
        new Set([...(existing.tags || []), RUN_TAG, `agent:${AGENT}`, `src:${input.source}`, `role:${role}`, ...added.map(f => `added:${RUN_TAG}:${f}`)]),
      );
      await db(() => prisma.company.update({ where: { id: existing.id }, data }));
      stats.updated++;
      console.log(`  ~ ${existing.name} +${added.join(",")} | ${email || ""} ${whatsapp ? "WA " + whatsapp : ""} ${phone ? "tel " + phone : ""}`);
      return "updated";
    }

    const created = await db(() =>
      prisma.company.create({
        data: {
          name: company,
          domain,
          website: input.website || null,
          country: input.country || "US",
          email,
          whatsapp,
          phone,
          status: "new",
          source: input.source,
          sourceUrl: input.jobUrl,
          notes: [contactNote, evidenceNote].filter(Boolean).join(" | ").slice(0, 9000),
          tags: [RUN_TAG, `agent:${AGENT}`, `src:${input.source}`, `role:${role}`],
        },
      }),
    );
    await ensureJob(created.id, input);
    stats.created++;
    console.log(`  + ${company} [${input.country}] | ${email || ""} ${whatsapp ? "WA " + whatsapp : ""} ${phone ? "tel " + phone : ""} | ${(input.jobTitle || "").slice(0, 60)}`);
    return "created";
  } catch (e: any) {
    stats.errors++;
    console.log(`  ! save error (${input.company}): ${String(e?.message || e).split("\n").filter(Boolean).slice(-1)[0]}`);
    return "error";
  }
}

export function printStats(label = AGENT) {
  console.log(
    `[stats ${label}] created=${stats.created} updated=${stats.updated} duplicate=${stats.duplicate} errors=${stats.errors} skipped=${JSON.stringify(stats.skipped)}`,
  );
}

/** Simple JSON checkpoint so long scrapes can resume across runs. */
export function checkpoint<T extends object>(file: string, initial: T) {
  const fs = require("fs") as typeof import("fs");
  const path = require("path") as typeof import("path");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let state: T = initial;
  try {
    state = { ...initial, ...JSON.parse(fs.readFileSync(file, "utf8")) };
  } catch {}
  return {
    state,
    save() {
      fs.writeFileSync(file, JSON.stringify(state, null, 2));
    },
  };
}
