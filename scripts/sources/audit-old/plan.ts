// Audit of PRE-EXISTING contacts (createdAt < RUN_START) — PLAN phase (read-only; no DB writes).
// Population: rows that had an email at audit start (baseline snapshot old-with-email.json).
// For each row: fetch the job posting(s), look for the email and the purpose it is given for,
// detect guess signatures from the old guessing code paths, and propose keep/remove + notes edits.
// Usage: npx tsx scripts/sources/audit-old/plan.ts   -> writes plan.json + plan.txt in this folder.
import fs from "fs";
import path from "path";
import {
  prisma, RUN_START, RUN_TAG, db, fetchPage, judgeEmail, htmlToText, decodeEntities, sameSite, sleep, type Page,
} from "../../lib/leads";
import { stripGuesses } from "./strip";

const DIR = path.join("scripts", "sources", "audit-old");
const base: any[] = JSON.parse(fs.readFileSync(path.join(DIR, "old-with-email.json"), "utf8"));

// Generic inboxes (task list + leads.ts GENERIC_LOCAL).
const GENERIC_LOCAL =
  /^(info|information|hello|hi|hey|contact|contactus|contact-us|enquiries|enquiry|inquiries|inquiry|sales|support|help|helpdesk|service|services|customerservice|customer\.?service|care|admin|office|mail|email|team|general|reception|frontdesk|bookings?|marketing|accounts|operations|ops|studio|web|website)$/i;
// Hiring-looking inboxes whose purpose is NOT applications (scam reports, accommodations, privacy, benefits...).
const NON_APP_LOCAL = /(scam|fraud|phish|accommodat|accessib|privacy|gdpr|benefit|payroll|support|helpdesk|^ask|security|legal|noise)/i;
// Hiring inbox per the task wording (careers@/jobs@/hr@/recruit*/talent@/people@/hiring@ and close variants).
const HIRING_WORD = /(career|jobs?|(^|[._-])hr($|[._-])|^hr|recruit|talent|people|hiring|^ta$)/i;
// Context that shows an address is given for something other than applications.
const NON_APP_CTX =
  /(accommodat|accessib|disabilit|reasonable adjust|special assistance|scam|fraud|phish|impersonat|fake (?:job|offer|recruit)|privacy|personal (?:data|information)|data (?:protection|subject|request|we collect)|gdpr|ccpa|unsubscribe|newsletter|report (?:any|this|suspicious|it)|press inquir|media inquir|customer support|technical support|billing|invoice|benefits)/i;
// Explicit "send your CV/application to <email>" immediately before the address.
const DIRECT_APPLY_BEFORE =
  /(send|submit|e-?mail|forward|mail|direct|apply)\b[^.]{0,60}\b(cv|cvs|resume|resumes|résumé|application|applications|cover letter|portfolio|candidacy|interest)\b[^.]{0,50}$/i;

type Occ = { url: string; via: "live" | "stored"; context: string; before: string; judge: string; purposeOk: boolean; reason?: string };
type PageInfo = { url: string; status: number; state: "ok" | "gone" | "blocked"; note: string };

function lc(s: string) {
  return (s || "").toLowerCase();
}

function classify(p: Page, companyName: string): { state: "ok" | "gone" | "blocked"; note: string } {
  if (p.status === 0) return { state: "blocked", note: `network:${p.error}` };
  if ([401, 403, 429, 999].includes(p.status) || p.status >= 500) return { state: "blocked", note: `http ${p.status}` };
  if (!p.ok) return { state: "gone", note: `http ${p.status}` };
  const head = p.text.slice(0, 6000);
  const text = htmlToText(p.text);
  if (/just a moment|cf-chl|captcha|are you a robot|access denied|attention required/i.test(head) && text.length < 4000)
    return { state: "blocked", note: "bot-challenge" };
  const firstWord = lc(companyName).replace(/[^a-z0-9 ]/g, " ").trim().split(/\s+/)[0] || "";
  if (text.length < 1500 || (firstWord.length >= 3 && !lc(text).includes(firstWord)))
    return { state: "gone", note: `no posting content (text=${text.length})` };
  return { state: "ok", note: `text=${text.length}` };
}

/** Every occurrence of `email` in a page (visible text + mailto + cloudflare), with surrounding text. */
function occurrences(raw: string, email: string): { context: string; before: string }[] {
  const out: { context: string; before: string }[] = [];
  const text = htmlToText(raw)
    .replace(/\s*[\[\(\{]\s*(?:at|@)\s*[\]\)\}]\s*/gi, "@")
    .replace(/\s*[\[\(\{]\s*(?:dot|\.)\s*[\]\)\}]\s*/gi, ".");
  const low = lc(text);
  let i = low.indexOf(email);
  while (i >= 0 && out.length < 8) {
    const before = text.slice(Math.max(0, i - 160), i);
    out.push({ context: text.slice(Math.max(0, i - 260), i + email.length + 200).replace(/\s+/g, " ").trim(), before: before.replace(/\s+/g, " ") });
    i = low.indexOf(email, i + email.length);
  }
  if (!out.length) {
    // mailto-only (link text differs from the address)
    const rawLow = lc(raw);
    const j = rawLow.indexOf("mailto:" + email);
    if (j >= 0) {
      const chunk = htmlToText(raw.slice(Math.max(0, j - 1500), j + 1500)).replace(/\s+/g, " ").trim();
      out.push({ context: chunk.slice(0, 460), before: chunk.slice(0, 160) });
    }
  }
  return out;
}

function judgeOcc(email: string, o: { context: string; before: string }) {
  const v = judgeEmail(email, { fromJobPost: true, context: o.context });
  const at = lc(o.context).indexOf(email);
  const narrow = at >= 0 ? o.context.slice(Math.max(0, at - 170), at + email.length + 130) : o.context;
  const direct = DIRECT_APPLY_BEFORE.test(o.before.slice(-130));
  const nonApp = NON_APP_CTX.exec(narrow);
  const purposeOk = v.ok && (direct || !nonApp);
  return { judge: v.ok ? v.kind : `reject:${v.reason}`, purposeOk, reason: !v.ok ? v.reason : nonApp && !direct ? `context: ${nonApp[0]}` : undefined };
}

// ── fetching with per-host politeness ──
const hostLast = new Map<string, number>();
const pageCache = new Map<string, Promise<Page>>();
async function politeFetch(url: string): Promise<Page> {
  if (!pageCache.has(url)) {
    pageCache.set(
      url,
      (async () => {
        const host = new URL(url).host;
        for (let attempt = 0; attempt < 2; attempt++) {
          const wait = (hostLast.get(host) || 0) + 700 - Date.now();
          hostLast.set(host, Date.now() + Math.max(0, wait));
          if (wait > 0) await sleep(wait);
          const p = await fetchPage(url, { timeoutMs: 25000 });
          if ((p.status === 0 || p.status === 429 || p.status >= 500) && attempt === 0) {
            await sleep(4000);
            continue;
          }
          return p;
        }
        return { ok: false, status: 0, text: "", url, error: "unreachable" } as Page;
      })(),
    );
  }
  return pageCache.get(url)!;
}

async function pool<T, R>(items: T[], n: number, fn: (t: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let k = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (k < items.length) {
        const i = k++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

/** Guess signatures from the old code paths (see notes in README of this folder / final report). */
function guessSignature(email: string, companyDomain: string | null, baselineNotes: string): string | null {
  const [local, dom] = email.split("@");
  const notes = lc(baselineNotes);
  // 1) the address itself sits in a guess list in the notes written by the guessers
  for (const seg of baselineNotes.split("|")) {
    const s = seg.trim();
    if (!lc(s).includes(email)) continue;
    if (/^(Try these|Try|try|Guessed|Name guesses|Google)\b/.test(s)) return `listed as a guess in notes ("${s.split(":")[0]}:")`;
    if (s.includes("→")) return "decision-maker name→email guess in notes";
  }
  const onCompanyDomain = !!companyDomain && sameSite(dom, companyDomain);
  // 2) scripts/scrape-ats-contacts.ts phase 2 stored hr@<domain> for every company with a domain and no email
  if (local === "hr" && onCompanyDomain) return "hr@<company domain> pattern written by scripts/scrape-ats-contacts.ts guesser";
  // 3) app/api/find-contacts fallback wrote hiring@<domain>
  if (local === "hiring" && onCompanyDomain) return "hiring@<company domain> fallback written by app/api/find-contacts";
  // 4) name-pattern guesses (first.last@, firstlast@, flast@...) for a name the scrapers recorded
  if (onCompanyDomain && /[a-z]/.test(local)) {
    const names = [...baselineNotes.matchAll(/(?:CONTACT:|old-parse:|Team:|DMs:|;|\|)\s*([A-Z][a-z]+(?: [A-Z][a-z]+){1,2})\s*(?:—|\[)/g)].map(m => m[1]);
    for (const n of names) {
      const p = lc(n).split(/\s+/);
      const [f, l] = [p[0], p[p.length - 1]];
      const pats = [`${f}.${l}`, `${f}${l}`, `${f[0]}${l}`, `${f[0]}.${l}`, `${f}${l[0]}`, `${f}_${l}`, `${l}.${f}`];
      if (pats.includes(local)) return `name-pattern guess for "${n}"`;
    }
  }
  void notes;
  return null;
}

async function companySiteCheck(email: string): Promise<Occ | null> {
  const dom = email.split("@")[1];
  const roots = [`https://${dom}`, `https://www.${dom}`];
  const paths = ["", "/careers", "/jobs", "/contact", "/contact-us", "/about", "/careers/"];
  for (const root of roots) {
    let anyOk = false;
    for (const p of paths) {
      const url = root + p;
      const page = await politeFetch(url);
      if (!page.ok) continue;
      anyOk = true;
      for (const o of occurrences(page.text, email)) {
        const v = judgeEmail(email, { fromJobPost: false, context: o.context });
        if (v.ok) return { url: page.url, via: "live", context: o.context, before: o.before, judge: v.kind, purposeOk: !NON_APP_CTX.test(o.context.slice(0, 400)) };
      }
    }
    if (anyOk) break;
  }
  return null;
}

(async () => {
  const ids = base.map(b => b.id);
  const cur = await db(() =>
    prisma.company.findMany({
      where: { id: { in: ids }, createdAt: { lt: RUN_START } },
      include: { jobs: { select: { sourceUrl: true, description: true, title: true }, orderBy: { createdAt: "asc" } } },
    }),
  );
  const curById = new Map(cur.map(c => [c.id, c]));

  const results = await pool(base, 6, async b => {
    const c = curById.get(b.id);
    if (!c) return { id: b.id, name: b.name, status: "missing" };
    const baseEmail = lc(b.email);
    const email = c.email ? lc(c.email) : null;
    const tags: string[] = c.tags || [];
    const strip = stripGuesses(c.notes || "");
    let status: string;
    if (!email) status = "already-removed";
    else if (email !== baseEmail || tags.some(t => t.startsWith(`added:${RUN_TAG}:email`))) status = "replaced-this-run";
    else status = "pre-existing";

    const target = status === "already-removed" ? baseEmail : email!;
    const urls = [c.sourceUrl, ...c.jobs.map(j => j.sourceUrl)]
      .filter(Boolean)
      .map(u => decodeEntities(u!))
      .filter((u, i, a) => a.indexOf(u) === i);
    const maxUrls = status === "pre-existing" ? 8 : 2;
    const pages: PageInfo[] = [];
    const occ: Occ[] = [];
    // stored copies of the posting (job descriptions imported from the board API)
    for (const j of c.jobs) {
      for (const o of occurrences(j.description || "", target)) {
        const jo = judgeOcc(target, o);
        occ.push({ url: decodeEntities(j.sourceUrl || ""), via: "stored", ...o, ...jo });
      }
    }
    if (status !== "replaced-this-run") {
      for (const url of urls.slice(0, maxUrls)) {
        const p = await politeFetch(url);
        const cl = classify(p, c.name);
        pages.push({ url, status: p.status, state: cl.state, note: cl.note });
        if (cl.state === "ok" || p.ok) {
          for (const o of occurrences(p.text, target)) {
            const jo = judgeOcc(target, o);
            occ.push({ url, via: "live", ...o, ...jo });
          }
        }
        if (occ.some(o => o.purposeOk)) break;
      }
    }

    const local = target.split("@")[0];
    const jv = judgeEmail(target, { fromJobPost: false });
    const generic = GENERIC_LOCAL.test(local);
    const nonAppLocal = NON_APP_LOCAL.test(local);
    const doubtful = generic || !jv.ok || nonAppLocal;
    const hiringInbox = !nonAppLocal && !generic && jv.ok && (jv.kind === "hiring-inbox" || HIRING_WORD.test(local));
    const looseHiring = !nonAppLocal && !generic && HIRING_WORD.test(local) && !(jv.reason === "platform-domain" || jv.reason === "invalid");
    const guess = guessSignature(target, c.domain, b.notes || "");
    const confirmed = occ.find(o => o.purposeOk && o.via === "live") || occ.find(o => o.purposeOk);
    const anyOkPage = pages.some(p => p.state === "ok");
    const presentNotForApps = occ.filter(o => !o.purposeOk);

    let site: Occ | null = null;
    if (status === "pre-existing" && !confirmed && guess) site = await companySiteCheck(target);

    let decision = "keep";
    let reason = "";
    if (status === "already-removed") {
      decision = confirmed ? "flag-removed-but-published" : "none";
      reason = confirmed ? `concurrent cleanup removed ${target} but the posting gives it for applications` : "removed earlier by _selftest/remove-guessed.ts";
    } else if (status === "replaced-this-run") {
      decision = "none";
      reason = "email added this run by another agent (out of scope)";
    } else if (confirmed) {
      decision = "keep-confirmed";
      reason = `in posting (${confirmed.via}) for applications`;
    } else if (guess) {
      if (site && site.purposeOk) {
        decision = "keep-confirmed-site";
        reason = `guess signature (${guess}) but published on company site`;
      } else {
        decision = "remove-guessed";
        reason = `${guess}; not found in the posting${anyOkPage ? "" : " (posting gone/blocked)"}${site ? "" : " or on the company site"}`;
      }
    } else if (doubtful) {
      decision = "remove-unverified";
      if (presentNotForApps.length) reason = `in posting only for non-application purpose (${presentNotForApps[0].reason || presentNotForApps[0].judge})`;
      else if (anyOkPage) reason = "posting loaded; email not in it";
      else if (!urls.length) reason = "no posting URL; not a hiring inbox";
      else reason = "posting gone/blocked; not a hiring inbox";
      if (!anyOkPage && !presentNotForApps.length && looseHiring) {
        decision = "keep";
        reason = "posting gone/blocked; hiring inbox kept";
      }
    } else {
      decision = "keep";
      reason = hiringInbox ? `hiring inbox${anyOkPage ? " (not in posting)" : " (posting gone/blocked)"}` : "not doubtful";
    }

    return {
      id: c.id, name: c.name, status, email: c.email, baselineEmail: b.email, target, domain: c.domain, source: c.source,
      judgeNoPost: jv.ok ? jv.kind : jv.reason, generic, nonAppLocal, hiringInbox, guess, decision, reason,
      confirmed: confirmed ? { url: confirmed.url, via: confirmed.via, context: confirmed.context, before: confirmed.before } : null,
      site: site ? { url: site.url, context: site.context, purposeOk: site.purposeOk } : null,
      notForApps: presentNotForApps.slice(0, 2).map(o => ({ url: o.url, via: o.via, reason: o.reason, context: o.context })),
      pages, urlsTotal: urls.length,
      notesStrip: strip.removed.length ? { removed: strip.removed, after: strip.notes } : null,
      updatedAt: c.updatedAt,
    };
  });

  fs.writeFileSync(path.join(DIR, "plan.json"), JSON.stringify(results, null, 1));
  const lines: string[] = [];
  const count: Record<string, number> = {};
  for (const r of results as any[]) {
    count[r.decision] = (count[r.decision] || 0) + 1;
    if (r.decision === "none" && !r.notesStrip) continue;
    lines.push(`== ${r.decision.toUpperCase()} | ${r.name} | ${r.target} | ${r.reason}`);
    lines.push(`   judge(noPost)=${r.judgeNoPost} generic=${r.generic} nonApp=${r.nonAppLocal} hiringInbox=${r.hiringInbox} guess=${r.guess || "-"}`);
    lines.push(`   pages: ${r.pages.map((p: PageInfo) => `${p.state}/${p.status} ${p.url.slice(0, 90)}`).join(" ; ") || "(none)"}  [urls=${r.urlsTotal}]`);
    if (r.confirmed) lines.push(`   CONFIRMED(${r.confirmed.via}): ${r.confirmed.context.slice(0, 380)}`);
    if (r.site) lines.push(`   SITE ${r.site.url}: ${r.site.context.slice(0, 300)}`);
    for (const n of r.notForApps) lines.push(`   NOT-FOR-APPS(${n.via}, ${n.reason}): ${n.context.slice(0, 300)}`);
    if (r.notesStrip) lines.push(`   NOTES-STRIP: ${r.notesStrip.removed.join(", ")}`);
  }
  fs.writeFileSync(path.join(DIR, "plan.txt"), lines.join("\n"));
  console.log("decisions:", JSON.stringify(count));
  console.log("notes with guesses to strip:", (results as any[]).filter(r => r.notesStrip).length);
  await prisma.$disconnect();
})();
