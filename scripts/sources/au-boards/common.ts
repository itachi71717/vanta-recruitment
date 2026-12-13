// Shared helpers for the au-boards agent (AU/NZ job boards).
import { pickContacts, Contacts, isTargetRole } from "../../lib/leads";

// Third-party recruitment / staffing agencies (hiring for unnamed clients) are excluded.
export const AGENCY_NAME_RE =
  /(recruit|staffing|\btalent\b|talent (?:group|international|partners|solutions)|personnel|\bpeople\b|employment|labou?r hire|workforce|\bhays\b|randstad|adecco|hudson|manpower|kelly services|chandler macleod|programmed|peoplebank|michael page|robert walters|robert half|page personnel|aston carter|halcyon knights|six degrees|sharp ?& ?carter|search party|tenth revolution|weploy|executive search|search group|placements?\b|careers? (?:group|agency)|\bhr (?:group|solutions|services|partners)\b|appointments group|hiring (?:group|solutions)|headhunt|\bdfp\b|\bhorner\b|\bdavidson\b|\bperanto\b|\bsalt\b|\bhamilton james\b|charterhouse|\bucruit|\bjora\b|\bseek\b|\bindeed\b)/i;

export const AGENCY_TEXT_RE =
  /\b(our client(?:'s)?|my client|on behalf of (?:our|a|an|my) (?:valued |esteemed |leading )?client|client of ours|we are recruiting (?:for|on behalf)|recruitment agency|recruiting on behalf|our (?:valued|leading|esteemed) client|we(?:'re| are) partnering with (?:a|an|one)|exclusively partnered with|partnered exclusively with)\b/i;

export function isAgency(name: string, text = ""): boolean {
  if (AGENCY_NAME_RE.test(name || "")) return true;
  return AGENCY_TEXT_RE.test(text || "");
}

const NOT_NAME = new Set([
  "us", "our", "the", "me", "him", "her", "them", "today", "now", "now!", "anytime", "a", "an", "and", "or", "for", "via",
  "team", "office", "head", "hr", "store", "manager", "recruitment", "reception", "admin", "sales", "please", "if",
  "on", "at", "your", "you", "we", "this", "that", "number", "mobile", "phone", "email", "directly", "management",
]);

/** Only when the posting itself names the person to contact, e.g. "call Jane on 04xx", "email Jane Smith at". */
export function contactNameFrom(evidence: string): string | null {
  const m = (evidence || "").match(
    /\b(?:call|contact|phone|text|ring|sms|email|e-mail|speak (?:to|with)|reach out to|send (?:your (?:cv|resume|résumé|application) )?to)\s+([A-Z][a-z]{1,15}(?:\s+[A-Z][a-z'-]{1,20})?)\s+(?:on|at|via|directly|by)\b/,
  );
  if (!m) return null;
  const name = m[1].trim();
  const first = name.split(/\s+/)[0].toLowerCase();
  if (NOT_NAME.has(first)) return null;
  if (/^(Seek|Indeed|Jora|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Sydney|Melbourne|Brisbane|Perth|Adelaide|Australia|Auckland|Wellington)$/i.test(name.split(/\s+/)[0])) return null;
  return name;
}

export function bestContact(c: Contacts) {
  return {
    email: c.email,
    whatsapp: c.whatsapp,
    phone: c.phone,
    evidence: [c.emailEvidence, c.whatsappEvidence, c.phoneEvidence].filter(Boolean).join(" || ").slice(0, 900),
    nameEvidence: c.phoneEvidence || c.emailEvidence || c.whatsappEvidence,
  };
}

// In-person retail / showroom / recruiter roles are not placeable remote phone roles.
const NOT_PHONE_ROLE =
  /(retail|\bstore\b|\bshop\b|showroom|in-store|cashier|checkout|merchandis|door[\s-]*(?:to[\s-]*door|knock)|sales assistant|recruit(?:er|ment)|\bdriver\b|mechanic|technician|apprentice|\bnurse\b|\bchef\b|barista|labourer|warehouse|storeperson|pharmacy assistant|parts interpreter)/i;
const STRONG_PHONE = /(tele|call|phone|appointment|inside sales|\bsdr\b|\bbdr\b|outbound|inbound|cold|setter|lead gen|contact cent|remote|work from home|wfh)/i;

export function isPhoneSalesRole(title: string, text = ""): boolean {
  if (!isTargetRole(title, text)) return false;
  if (NOT_PHONE_ROLE.test(title || "") && !STRONG_PHONE.test(title || "")) return false;
  if (/recruit(?:er|ment)/i.test(title || "")) return false;
  return true;
}

export function hasContact(c: Contacts) {
  return !!(c.email || c.whatsapp || c.phone);
}

export function domainOf(url?: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : "https://" + url);
    const h = u.hostname.toLowerCase().replace(/^www\./, "");
    if (!h.includes(".")) return null;
    return h;
  } catch {
    return null;
  }
}

export { pickContacts };

export function deadline(seconds: number) {
  const end = Date.now() + seconds * 1000;
  return () => Date.now() > end;
}
