// Shared helpers for the za-boards agent (SA job boards hiring callers for US/UK/AU markets).
import { fetchPage, sleep, Page, pickContacts, Contacts, guessCountry } from "../../lib/leads";

/** Polite fetch with per-host spacing and 429/5xx backoff. */
const lastHit: Record<string, number> = {};
export async function politeFetch(url: string, minGapMs = 1100, opts: Parameters<typeof fetchPage>[1] = {}): Promise<Page> {
  const host = new URL(url).host;
  for (let attempt = 0; attempt < 4; attempt++) {
    const wait = (lastHit[host] || 0) + minGapMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastHit[host] = Date.now();
    const p = await fetchPage(url, opts);
    if (p.status === 429 || p.status === 503 || p.status === 0) {
      await sleep(5000 * (attempt + 1));
      continue;
    }
    return p;
  }
  return { ok: false, status: 429, text: "", url };
}

const CTX =
  String.raw`(?:campaigns?|clients?|markets?|customers?|consumers?|accounts?|hours|shifts?|time\s*-?\s*zones?|time|based|compan(?:y|ies)|business(?:es)?|home\s*owners?|homeowners|accents?|insurance|energy|solar|calls?|leads|prospects|process|line of business|lob|team|operations|brand|projects?|programmes?|programs?|sales|debt|collections?|utilit(?:y|ies)|telecoms?|mortgage|retail|healthcare|medicare|debtors?)`;

/** Make a regex source case-insensitive letter by letter (keeps escapes intact; no [] classes allowed). */
function ci(src: string): string {
  let out = "";
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === "\\") {
      out += ch + src[i + 1];
      i++;
    } else if (/[a-z]/i.test(ch)) out += `[${ch.toLowerCase()}${ch.toUpperCase()}]`;
    else out += ch;
  }
  return out;
}
const CTXI = ci(CTX);
const PREP = ci("(?:in|for|from|to|of|across|within|serving|servicing|on|with)");
const THE = ci("the");

// [country, market-name regex source, flags, max gap before the context word, allow "context ... in X" form]
const MARKETS: [string, string, string, number, boolean][] = [
  ["UK", String.raw`\b(?:UK|U\.K\.|United Kingdom|British|Britain|England|Scottish|Welsh)\b`, "g", 25, true],
  ["US", String.raw`\b(?:USA|U\.S\.A?\.?|United States|North American|American)\b`, "g", 25, true],
  ["US", String.raw`\bUS\b`, "g", 3, false], // bare "US": only "US campaign"/"US-based"; pronoun-safe
  ["AU", String.raw`\b(?:Australia|Australian|Aussie|AUS)\b`, "gi", 25, true],
  ["CA", String.raw`\b(?:Canada|Canadian)\b`, "gi", 25, true],
  ["NZ", String.raw`\b(?:New Zealand|NZ)\b`, "g", 25, true],
  ["IE", String.raw`\b(?:Ireland|Irish)\b`, "gi", 25, true],
];
const PRONOUN_BEFORE = /\b(join|contact|with|email|e-mail|call|whatsapp|tell|let|help|give|send|about|for|to|from|of|by|among|reach|message|sms|text|inbox|dm|visit|follow)\s*$/i;

/**
 * Which foreign market (US/UK/AU/CA/NZ/IE) a SA posting explicitly serves, with the snippet proving it.
 * Requires the market name next to a campaign/client/hours style word (e.g. "UK campaign", "clients in the USA").
 */
export function marketOf(text: string): { country: string; evidence: string } | null {
  const t = (text || "").replace(/\s+/g, " ");
  const hits: { country: string; idx: number; ev: string }[] = [];
  for (const [cc, src, flags, gap, allowBefore] of MARKETS) {
    const rs: RegExp[] = [new RegExp(src + String.raw`[\s\-–/&,()a-zA-Z]{0,${gap}}?\b` + CTXI + String.raw`\b`, flags)];
    if (allowBefore) {
      rs.push(new RegExp(String.raw`\b` + CTXI + String.raw`\b[\s\-–,()a-zA-Z]{0,30}?\b` + PREP + String.raw`\s+(?:` + THE + String.raw`\s+)?(?:[A-Za-z]+\s+)?` + src, flags));
    } else {
      rs.push(new RegExp(String.raw`\b` + CTXI + String.raw`\b[\s\-–,()a-zA-Z]{0,30}?\b` + PREP + String.raw`\s+` + THE + String.raw`\s+` + src, flags));
    }
    for (const r of rs) {
      for (const m of t.matchAll(r)) {
        if (cc === "US" && /^US\b/.test(m[0]) && PRONOUN_BEFORE.test(t.slice(Math.max(0, m.index! - 20), m.index!))) continue;
        hits.push({ country: cc, idx: m.index!, ev: t.slice(Math.max(0, m.index! - 60), m.index! + m[0].length + 60) });
      }
    }
  }
  // "Mon-Fri, UK hours", "UK time zone" are already covered; also accept "international ... (UK|US|AU)" lists.
  if (!hits.length) return null;
  // Prefer the market mentioned most often.
  const counts: Record<string, number> = {};
  for (const h of hits) counts[h.country] = (counts[h.country] || 0) + 1;
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
  const h = hits.find(x => x.country === best)!;
  return { country: best, evidence: h.ev.trim() };
}

export const INTL_RE =
  /\b(international|offshore|overseas|foreign)\s+(?:sales\s+|outbound\s+|inbound\s+)?(campaigns?|clients?|call\s*cent(?:re|er)s?|contact\s*cent(?:re|er)s?|markets?|customers?|accounts?|business|sales)\b/i;

/** Third-party recruiters / staffing agencies (we want the actual employer). */
export const AGENCY_RE =
  /(recruit|staffing|personnel|placements?\b|talent|headhunt|executive search|search partners|human capital|hr solutions|hr services|employment (?:agency|services|solutions)|careers? (?:consult|solutions)|jobs? (?:inc|solutions|agency)|labour|manpower|resourcing|\bappointments\b|workforce solutions|people solutions|hire\s*hangar|job\s*placement|cv\s*(?:services|writing))/i;

export const CLIENT_UNNAMED_RE =
  /\b(?:on behalf of (?:our|a) client|our client(?:,|\s+is|\s+a|\s+an|\s+in|\s+based|\s+who|\s+seeks|\s+requires|\s+needs|\s+looking)|my client(?:,|\s+is|\s+a|\s+an)|for (?:a|our) client\b)/i;

/** Contacts + combined evidence in the shape saveLead wants. */
export function contactFields(c: Contacts) {
  const ev: string[] = [];
  if (c.email) ev.push(c.emailEvidence);
  if (c.whatsapp) ev.push(c.whatsappEvidence);
  if (c.phone) ev.push(c.phoneEvidence);
  return {
    email: c.email,
    whatsapp: c.whatsapp,
    phone: c.phone,
    evidence: ev.filter(Boolean).join(" || "),
    any: !!(c.email || c.whatsapp || c.phone),
  };
}

export function pickZA(raw: string, countryHint = "ZA") {
  return pickContacts(raw, { fromJobPost: true, countryHint });
}

/** Market for a posting: explicit market phrase first, then a looser guessCountry pass only when "international" is explicit. */
export function postingMarket(title: string, desc: string): { country: string; evidence: string } | null {
  const full = `${title}\n${desc}`;
  const m = marketOf(full);
  if (m) return m;
  if (INTL_RE.test(full)) {
    const g = guessCountry(full, "");
    if (g && g !== "ZA") {
      const i = full.search(INTL_RE);
      return { country: g, evidence: full.slice(Math.max(0, i - 60), i + 140).replace(/\s+/g, " ") };
    }
  }
  return null;
}

export function jsonLdJobPosting(html: string): any | null {
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    const s = m[1].trim();
    try {
      const j = JSON.parse(s);
      const arr = Array.isArray(j) ? j : j["@graph"] ? j["@graph"] : [j];
      for (const x of arr) if (x && /JobPosting/i.test(String(x["@type"]))) return x;
    } catch {
      // Some sites emit raw newlines inside strings: retry with them escaped.
      try {
        const j = JSON.parse(s.replace(/[\r\n\t]+/g, " "));
        const arr = Array.isArray(j) ? j : [j];
        for (const x of arr) if (x && /JobPosting/i.test(String(x["@type"]))) return x;
      } catch {}
    }
  }
  return null;
}

/** checkpoint().save() with retries (Windows sometimes throws UNKNOWN on rapid rewrites). */
export function safeSave(cp: { save(): void }) {
  for (let i = 0; i < 6; i++) {
    try {
      cp.save();
      return;
    } catch (e: any) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250 * (i + 1));
    }
  }
  console.log("  ! state save failed (will retry later)");
}
