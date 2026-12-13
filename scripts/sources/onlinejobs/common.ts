// Shared helpers for the onlinejobs agent (OnlineJobs.ph + VirtualStaff.ph).
import { guessCountry } from "../../lib/leads";

const BAD_NAME =
  /^(us|me|you|the role|the company|the job|the position|the team|our team|our company|our client|the client|client|company|role|position|this role|job|remote|full[- ]?time|part[- ]?time|confidential|n\/a|na|none|tbd|private|startup|hiring|philippines|usa|us-based|united states|australia|uk|canada|we|our|this|it|they|home|work|sales|marketing)$/i;
const GENERIC_WORDS = /\b(we are|we're|looking|hiring|seeking|position|responsib|requirement|qualification|salary|schedule|remote|apply|candidate|you will|your|role|job)\b/i;

function clean(n: string): string {
  return n
    .replace(/[*_`"“”]+/g, "")
    .replace(/\s+/g, " ")
    .replace(/[\s,.;:!-]+$/, "")
    .replace(/^(?:the\s+)?(?=[A-Z])/, m => m) // keep as is
    .trim();
}

function valid(n: string): boolean {
  if (!n || n.length < 3 || n.length > 60) return false;
  if (BAD_NAME.test(n)) return false;
  if (GENERIC_WORDS.test(n)) return false;
  if (!/^[A-Z0-9]/.test(n)) return false;
  if (n.split(/\s+/).length > 7) return false;
  if (/https?:|www\.|@/.test(n)) return false;
  return true;
}

/**
 * Pull the hiring business's name out of the job text, only from explicit statements
 * ("Company: X", "About X:", "X is a ... company", "Join X", "At X, we ..."). Returns null when unsure.
 */
export function extractCompany(text: string): string | null {
  const t = (text || "").replace(/\r/g, "");
  const pats: RegExp[] = [
    /(?:^|\n|\|)\s*(?:company(?:\s*name)?|business(?:\s*name)?|employer|brand|organization|organisation|client|agency)\s*[:\-–]\s*([A-Z0-9][^\n|(]{1,60}?)(?:\s*[\n|(]|\s+[-–]\s|\.\s|$)/i,
    /(?:^|\n)\s*about\s+(?!us\b|the\b|you\b|this\b|our\b|the role|the job|the company|the position)([A-Z0-9][A-Za-z0-9&.'’ -]{1,50}?)\s*[:\n]/,
    /(?:^|\n|\.\s+)(?:at|join)\s+(?!our\b|us\b|the team\b|a\b|an\b)([A-Z][A-Za-z0-9&.'’ -]{1,45}?)(?:,|\s+(?:we|our|is|are|team)\b)/,
    /(?:^|\n|\.\s+)([A-Z][A-Za-z0-9&.'’-]+(?:\s+[A-Z0-9&][A-Za-z0-9&.'’-]*){0,4})\s+(?:is|are)\s+(?:a|an|the)\s+(?:[\w,'’-]+\s+){0,6}?(?:company|agency|firm|business|brokerage|team|group|provider|startup|platform|practice|clinic|investor|investors|consultancy|organization|organisation|brand|store|shop|partner|service|services|realty|insurance)\b/,
    /(?:^|\n)\s*(?:we are|we're)\s+([A-Z][A-Za-z0-9&.'’-]+(?:\s+[A-Z0-9&][A-Za-z0-9&.'’-]*){0,4})\s*[,.(]/,
  ];
  for (const re of pats) {
    const m = t.match(re);
    if (m) {
      const n = clean(m[1]);
      if (valid(n)) return n;
    }
  }
  return null;
}

/** Country of a phone number from its international prefix (only for unambiguous ones). */
export function countryFromPhone(e164?: string | null): string | null {
  if (!e164) return null;
  if (/^\+1/.test(e164)) return "US"; // NANP (US/CA) — treated as US market
  if (/^\+44/.test(e164)) return "UK";
  if (/^\+61/.test(e164)) return "AU";
  if (/^\+64/.test(e164)) return "NZ";
  if (/^\+353/.test(e164)) return "IE";
  if (/^\+27/.test(e164)) return "ZA";
  if (/^\+63/.test(e164)) return "PH";
  return null;
}

const MARKET_RE =
  /(u\.?s\.?\s*(?:based|market|clients?|customers?|time|hours|business hours|company|leads|homeowners)|\bus\b(?:\s|-)(?:based|market|clients|hours|time)|\b(?:est|edt|pst|pdt|cst|cdt|mst|mdt)\b|eastern time|pacific time|central time|mountain time|\bnew york\b|\bflorida\b|\btexas\b|\bcalifornia\b|american)/i;

/** Hiring company's country / target market. Text signals first, then phone prefix, then US-market hints. */
export function pickCountry(text: string, phone?: string | null): string {
  const g = guessCountry(text, "");
  if (g) return g;
  const p = countryFromPhone(phone);
  if (p && p !== "PH" && p !== "ZA") return p;
  if (/\b(aussie|australian)\b/i.test(text)) return "AU";
  if (/\b(british|britain)\b/i.test(text)) return "UK";
  if (MARKET_RE.test(text)) return "US";
  return "International";
}

export function slugify(s: string): string {
  return (s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}
