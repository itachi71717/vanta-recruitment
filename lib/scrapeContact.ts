// Aggressive contact scraper — no API key needed
// Finds real emails, phones, and decision-maker names from company websites

const EMAIL_RE = /\b[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}\b/g;
const PHONE_RE = /(?:\+?1[\s.\-]?)?\(?\d{3}\)?[\s.\-]?\d{3}[\s.\-]?\d{4}|\+44[\s\-.]?\d{4}[\s\-.]?\d{6}|\+61[\s\-.]?\d{3}[\s\-.]?\d{3}[\s\-.]?\d{3}/g;
const MAILTO_RE = /mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/g;

const JUNK_EMAIL_DOMAINS = new Set([
  // Job boards — never use their emails as company contacts
  "remotive.com","jobicy.com","remoteok.com","himalayas.app","arbeitnow.com",
  "weworkremotely.com","justremote.co","jobspresso.co","greenhouse.io",
  "lever.co","workable.com","indeed.com","linkedin.com","glassdoor.com",
  "monster.com","ziprecruiter.com","dice.com","careerbuilder.com",
  // Generic junk
  "sentry.io","wixpress.com","intercom.io","hubspot.com","mailchimp.com",
  "sendgrid.net","amazonaws.com","cloudfront.net","googleapis.com","google.com",
  "example.com","yourdomain.com","email.com","yoursite.com","domain.com",
  "company.com","placeholder.com","noreply.com","no-reply.com","donotreply.com",
  "privacy.com","support@","abuse@","postmaster@","webmaster@",
  "png","jpg","gif","svg","webp","jpeg","woff","css","js",
]);

const JUNK_EMAIL_PREFIXES = new Set([
  "noreply","no-reply","donotreply","do-not-reply","unsubscribe",
  "bounce","mailer","daemon","postmaster","webmaster","abuse",
  "privacy","security","legal","dmca","spam",
]);

// Job title keywords that identify decision makers
const DECISION_MAKER_TITLES = [
  "ceo","founder","co-founder","president","owner","managing director","md",
  "director of talent","talent acquisition","head of talent","vp talent","vp of people",
  "chief people officer","cpo","head of people","people operations","people ops",
  "hr director","hr manager","human resources","hr business partner","hrbp",
  "head of hr","vp hr","chief hr","talent partner","recruiting manager",
  "head of recruiting","director of recruiting","recruitment manager",
  "hiring manager","talent lead","people lead","people manager",
];

function cleanEmail(email: string): string {
  return email.toLowerCase().trim().replace(/[.,;:!?]$/, "");
}

function isValidEmail(email: string): boolean {
  const e = cleanEmail(email);
  const [local, domain] = e.split("@");
  if (!local || !domain) return false;
  if (domain.includes(".") === false) return false;
  if (JUNK_EMAIL_DOMAINS.has(domain)) return false;
  if (JUNK_EMAIL_PREFIXES.has(local)) return false;
  if (domain.match(/\.(png|jpg|gif|svg|webp|jpeg|woff|css|js|zip|pdf)$/)) return false;
  if (local.length < 2 || domain.length < 4) return false;
  return true;
}

function extractEmails(html: string): string[] {
  const found = new Set<string>();
  // mailto links first (most reliable)
  let m;
  MAILTO_RE.lastIndex = 0;
  while ((m = MAILTO_RE.exec(html)) !== null) {
    const e = cleanEmail(m[1]);
    if (isValidEmail(e)) found.add(e);
  }
  // then all email patterns
  EMAIL_RE.lastIndex = 0;
  const matches = html.match(EMAIL_RE) || [];
  for (const raw of matches) {
    const e = cleanEmail(raw);
    if (isValidEmail(e)) found.add(e);
  }
  return [...found];
}

function extractPhones(html: string): string[] {
  const stripped = html.replace(/<[^>]+>/g, " ");
  const matches = stripped.match(PHONE_RE) || [];
  return [...new Set(matches.map(p => p.trim()))].filter(p => p.replace(/\D/g, "").length >= 10).slice(0, 5);
}

// Words that appear in CSS/JS but not real names
const CODE_WORDS = new Set([
  "Error","TypeError","ReferenceError","SyntaxError","Object","Array","Function",
  "String","Number","Boolean","Symbol","Undefined","Null","Promise","Map","Set",
  "Return","Const","Const","Class","Extends","Export","Import","Default",
  "Now","Available","Click","Here","Learn","More","Read","View","Get","Our","Your",
  "Relative","Overflow","Container","Absolute","Inline","Flex","Grid","Block",
  "Target","Auto","Static","Fixed","Sticky","Hidden","Visible","Scroll",
  "Hover","Focus","Active","Disabled","Checked","Empty","First","Last",
  "Before","After","Not","Only","Nth","Type","Link","Visited","Lang",
  "Transition","Transform","Animation","Duration","Delay","Timing","Ease",
  "Linear","Cubic","Bezier","Step","Start","End","Middle",
  "Shadow","Border","Radius","Outline","Cursor","Pointer","Default",
  "Background","Foreground","Accent","Primary","Secondary","Tertiary",
  "Width","Height","Margin","Padding","Position","Display","Float",
  "Db","Md","Sm","Xs","Lg","Xl","Px","Em","Rem","Vh","Vw",
  "Sans","Serif","Mono","Bold","Medium","Light","Italic","Normal",
  "Typeof","Instanceof","Void","Delete","New","This","Super","Yield",
  "Async","Await","Try","Catch","Finally","Throw","Switch","Case","Break",
  "Continue","While","For","In","Of","Do","With","Debugger",
  "Copyright","Privacy","Terms","Cookie","Policy","Rights","Reserved",
  "Loading","Fetching","Pending","Success","Failed","Complete","Done",
  "Html","Body","Head","Title","Meta","Link","Script","Style","Div","Span",
]);

function isLikelyRealName(name: string): boolean {
  if (!name || name.length < 4 || name.length > 45) return false;
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2 || parts.length > 3) return false;
  for (const p of parts) {
    // Each part must start with a capital followed by 2+ lowercase letters
    if (!/^[A-Z][a-z]{1,}$/.test(p)) return false;
    if (CODE_WORDS.has(p)) return false;
    // Single-char or 2-char parts that aren't initials
    if (p.length <= 2) return false;
  }
  return true;
}

// Extract names with their job titles from HTML (for team/about pages)
function extractDecisionMakers(html: string): Array<{ name: string; title: string }> {
  const people: Array<{ name: string; title: string }> = [];
  const stripped = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  for (const title of DECISION_MAKER_TITLES) {
    const regex = new RegExp(`([A-Z][a-z]+ [A-Z][a-z]+(?:\\s[A-Z][a-z]+)?)[^.]{0,80}${title.replace(/\s+/g, "[\\s\\-]+")}`, "gi");
    let match;
    while ((match = regex.exec(stripped)) !== null) {
      const name = match[1].trim();
      if (isLikelyRealName(name)) {
        people.push({ name, title });
      }
    }
    // also check the reverse order: title then name
    const regex2 = new RegExp(`${title.replace(/\s+/g, "[\\s\\-]+")}[^.]{0,80}([A-Z][a-z]+ [A-Z][a-z]+(?:\\s[A-Z][a-z]+)?)`, "gi");
    while ((match = regex2.exec(stripped)) !== null) {
      const name = match[1].trim();
      if (isLikelyRealName(name)) {
        people.push({ name, title });
      }
    }
  }

  // Deduplicate by name
  const seen = new Set<string>();
  return people.filter(p => {
    if (seen.has(p.name.toLowerCase())) return false;
    seen.add(p.name.toLowerCase());
    return true;
  }).slice(0, 10);
}

// Convert a full name to likely email prefixes
function nameToEmailPrefixes(fullName: string): string[] {
  const parts = fullName.toLowerCase().trim().split(/\s+/);
  if (parts.length < 2) return [];
  const [first, ...rest] = parts;
  const last = rest[rest.length - 1];
  const fi = first[0];
  const li = last[0];
  return [
    `${first}.${last}`,
    `${first}${last}`,
    `${fi}${last}`,
    `${fi}.${last}`,
    `${first}${li}`,
    `${first}_${last}`,
    `${last}.${first}`,
    first,
  ];
}

async function fetchPage(url: string, timeoutMs = 7000): Promise<string> {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "follow",
    });
    if (!res.ok) return "";
    const text = await res.text();
    return text.slice(0, 500000); // cap at 500KB
  } catch {
    return "";
  }
}

export interface ContactResult {
  email: string | null;
  phone: string | null;
  allEmails: string[];
  decisionMakers: Array<{ name: string; title: string; guessedEmails: string[] }>;
  linkedinUrl: string | null;
  notes: string;
}

export async function scrapeContactFromWebsite(domain: string): Promise<ContactResult> {
  if (!domain) return { email: null, phone: null, allEmails: [], decisionMakers: [], linkedinUrl: null, notes: "" };

  const base = domain.startsWith("http") ? domain.replace(/\/$/, "") : `https://${domain}`;

  // Priority pages to check
  const pages = [
    "", "/contact", "/contact-us", "/about", "/about-us",
    "/team", "/our-team", "/leadership", "/people", "/staff",
    "/careers", "/careers/contact", "/hiring", "/jobs",
    "/company", "/company/team", "/company/about",
  ];

  // Fetch first 8 pages in parallel
  const fetched = await Promise.allSettled(
    pages.slice(0, 8).map(p => fetchPage(`${base}${p}`))
  );

  const allEmails: string[] = [];
  const allPhones: string[] = [];
  let allDecisionMakers: Array<{ name: string; title: string }> = [];
  let linkedinUrl: string | null = null;

  for (const result of fetched) {
    if (result.status !== "fulfilled" || !result.value) continue;
    const html = result.value;
    allEmails.push(...extractEmails(html));
    allPhones.push(...extractPhones(html));
    allDecisionMakers.push(...extractDecisionMakers(html));

    // Find LinkedIn company page
    if (!linkedinUrl) {
      const liMatch = html.match(/https?:\/\/(?:www\.)?linkedin\.com\/(?:company|in)\/[a-zA-Z0-9\-_.]+/);
      if (liMatch) linkedinUrl = liMatch[0];
    }
  }

  // Deduplicate emails, sort by quality
  const uniqueEmails = [...new Set(allEmails.map(cleanEmail))];
  const priorityPrefixes = ["hello","hi","info","contact","jobs","careers","hiring","hr","talent","recruit","team","people"];
  const sortedEmails = uniqueEmails.sort((a, b) => {
    const pa = a.split("@")[0];
    const pb = b.split("@")[0];
    const sa = priorityPrefixes.some(p => pa.startsWith(p)) ? 2 : (DECISION_MAKER_TITLES.some(t => pa.includes(t.split(" ")[0])) ? 1 : 0);
    const sb = priorityPrefixes.some(p => pb.startsWith(p)) ? 2 : (DECISION_MAKER_TITLES.some(t => pb.includes(t.split(" ")[0])) ? 1 : 0);
    return sb - sa;
  });

  // Deduplicate decision makers and add email guesses
  const dmSeen = new Set<string>();
  const decisionMakers = allDecisionMakers
    .filter(dm => { if (dmSeen.has(dm.name.toLowerCase())) return false; dmSeen.add(dm.name.toLowerCase()); return true; })
    .slice(0, 5)
    .map(dm => ({
      ...dm,
      guessedEmails: nameToEmailPrefixes(dm.name).slice(0, 3).map(prefix => `${prefix}@${domain.replace("www.", "")}`),
    }));

  const uniquePhones = [...new Set(allPhones)];

  let notes = "";
  if (decisionMakers.length > 0) {
    notes = `Decision makers: ${decisionMakers.map(dm => `${dm.name} (${dm.title})`).join("; ")}`;
  }

  return {
    email: sortedEmails[0] || null,
    phone: uniquePhones[0] || null,
    allEmails: sortedEmails.slice(0, 8),
    decisionMakers,
    linkedinUrl,
    notes,
  };
}

// Guess common email patterns when scraping fails
export function guessEmails(domain: string): string[] {
  if (!domain) return [];
  const d = domain.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace("www.", "");
  return [
    `hello@${d}`, `info@${d}`, `careers@${d}`, `jobs@${d}`,
    `hiring@${d}`, `hr@${d}`, `talent@${d}`, `contact@${d}`,
    `recruit@${d}`, `people@${d}`, `team@${d}`,
  ];
}

export { nameToEmailPrefixes, extractDecisionMakers };
