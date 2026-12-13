// Craigslist US jobs: sapi search JSON (sales / customer service + keyword searches) across large US metros,
// then fetch each posting page and keep only contacts the poster published in the posting body.
// Resumable: state in scripts/sources/us-boards/state-cl.json. Run repeatedly until queue is empty.
import { fetchPage, fetchJson, htmlToText, pickContacts, isTargetRole, saveLead, printStats, checkpoint, sleep, wakeDB, prisma } from "../../lib/leads";

const T0 = Date.now();
const BUDGET_MS = Number(process.env.BUDGET_MS || 500_000);
const timeLeft = () => BUDGET_MS - (Date.now() - T0);

// Largest US metros first (Craigslist area ids).
const METROS = [
  3, 7, 11, 21, 23, 10, 17, 20, 14, 4, 18, 1, 104, 22, 2, 19, 8, 37, 13, 34, 29, 39, 41, 53, 9, 12, 33, 15, 26, 35, 30, 42, 45, 27,
  32, 48, 38, 47, 80, 36, 103, 170, 250, 58, 54, 46, 60, 31, 56, 44, 40, 61, 125, 52, 70, 127, 126, 57, 50, 43, 286, 249, 237, 132,
  55, 129, 253, 59, 131, 28, 92, 210,
];
const SEARCHES = [
  "sls", "csr",
  "jjj:telemarketing", "jjj:appointment setter", "jjj:cold call", "jjj:call center", "jjj:inside sales",
  "jjj:remote sales", "jjj:closer", "jjj:sales development", "jjj:outbound", "jjj:lead generation", "jjj:phone sales",
];

const STRONG = /(telemarket|tele-?sales|appointment|setter|cold[\s-]*call|call[\s-]*cent|contact[\s-]*cent|inside[\s-]*sales|phone|outbound|\bsdr\b|\bbdr\b|sales[\s-]*development|lead[\s-]*gen|closer|dialer|remote|work from home|wfh|customer service|insurance|solar|freight|mortgage|loan)/i;
const EXCLUDE = /(door[\s-]*to[\s-]*door|\bd2d\b|canvass|budtender|cashier|\bdriver|delivery|merchandis|brand ambassador|promoter|event staff|warehouse|car wash|valet|bartender|\bcook\b|nanny|massage|dancer|escort|security guard|mechanic|janitor|cleaner|housekeep|\bmodel(s|ing)?\b|retail store associate)/i;
const JUNK_EMPLOYER = /^(abc|xyz|bdc|n\/?a|self|owner|me|hiring|hiring manager|hr|sales|remote|company|business|llc|inc|private|confidential|employer|manager|recruiter|staff|team|various|work from home|wfh|na|none|\.|-|\d+)$/i;
const GENERIC_EMPLOYER = /^(a |the |our )?(local |national |growing |established )?(home improvement|construction|roofing|solar|insurance|marketing|sales|call center|real estate|mortgage|financial|finance|tech|software|remodeling|moving|trucking|logistics|energy|health|medical|auto|car dealership|dealership)( company| agency| firm| group| business| office| team| corp| center)?$/i;
// Third-party recruiters / staffing agencies are not the hiring company.
const AGENCY_EMPLOYER = /(recruit|staffing|personnel|placement|headhunt|talent (acquisition|solutions|partners)|employment agency|workforce solutions|search group|search partners)/i;
const AGENCY_BODY = /(on behalf of (our|a) client|our client (is|seeks|has)|for (one of )?our clients?\b|staffing agency|recruiting agency|recruitment agency)/i;

// Serialize DB saves so concurrent fetchers never race on the same company.
let saveChain: Promise<unknown> = Promise.resolve();
function saveSerial(l: Parameters<typeof saveLead>[0]): Promise<string> {
  const p = saveChain.then(() => saveLead(l));
  saveChain = p.catch(() => undefined);
  return p;
}

type Item = { pid: number; hash: string; slug: string; title: string; employer: string; jobTitle: string; comp: string; area: string; pri: number };

const ck = checkpoint("scripts/sources/us-boards/state-cl.json", {
  searched: [] as string[],
  queue: [] as Item[],
  done: [] as number[],
  employersSaved: [] as string[],
  blocked: 0,
});
const S = ck.state;
const searched = new Set(S.searched);
const done = new Set(S.done);
const queued = new Set(S.queue.map(q => q.pid));
const empSaved = new Set(S.employersSaved);

function persist() {
  S.searched = [...searched];
  S.done = [...done];
  S.employersSaved = [...empSaved];
  ck.save();
}

async function search(areaId: number, s: string) {
  const [pathOrJjj, q] = s.includes(":") ? s.split(":") : [s, ""];
  const url = `https://sapi.craigslist.org/web/v8/postings/search/full?batch=${areaId}-0-360-0-0&cc=US&lang=en&searchPath=${pathOrJjj}${q ? "&query=" + encodeURIComponent(q) : ""}`;
  const r = await fetchJson<any>(url, { timeoutMs: 20000 });
  if (!r.ok) {
    console.log(`  search ${areaId} ${s} -> ${r.status} ${r.error?.slice(0, 80)}`);
    return r.status === 429 || r.status === 403 ? -1 : 0;
  }
  const dd = r.data?.data;
  if (!dd?.items) return 0;
  const dec = dd.decode;
  let added = 0;
  for (const it of dd.items as any[]) {
    const pid = dec.minPostingId + it[0];
    if (done.has(pid) || queued.has(pid)) continue;
    const tag = (k: number) => (it.find((x: any) => Array.isArray(x) && x[0] === k) || [])[1] as string | undefined;
    const hash = tag(13);
    const slug = tag(6);
    if (!hash || !slug) continue;
    const title = String(it[it.length - 1] || "");
    const jobTitle = tag(12) || "";
    const employer = (tag(8) || "").trim();
    const both = `${title} ${jobTitle}`;
    if (!isTargetRole(both, "") || EXCLUDE.test(both)) continue;
    const pri = STRONG.test(both) ? 0 : 1;
    S.queue.push({ pid, hash, slug, title, employer, jobTitle, comp: tag(7) || "", area: dd.location?.url || String(areaId), pri });
    queued.add(pid);
    added++;
  }
  return added;
}

async function searcher() {
  for (const a of METROS) {
    for (const s of SEARCHES) {
      if (timeLeft() < 30_000) return;
      const key = `${a}|${s}`;
      if (searched.has(key)) continue;
      const n = await search(a, s);
      if (n < 0) {
        await sleep(20000);
        continue;
      }
      searched.add(key);
      await sleep(450);
    }
    console.log(`[search] area ${a} done; queue=${S.queue.length} done=${done.size}`);
    persist();
  }
}

function nextItem(): Item | undefined {
  if (!S.queue.length) return undefined;
  let best = 0;
  let bestScore = Infinity;
  for (let i = 0; i < S.queue.length; i++) {
    const q = S.queue[i];
    const score = q.pri + (q.employer && empSaved.has(q.employer.toLowerCase()) ? 3 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = i;
      if (score === 0) break;
    }
  }
  return S.queue.splice(best, 1)[0];
}

let fetched = 0;
let withContact = 0;
let agencySkipped = 0;
async function fetcher(searchDone: () => boolean) {
  let consecutiveBlocks = 0;
  while (timeLeft() > 15_000) {
    const it = nextItem();
    if (!it) {
      if (searchDone()) return;
      await sleep(1500);
      continue;
    }
    const url = `https://www.craigslist.org/view/d/${it.slug}/${it.hash}`;
    const p = await fetchPage(url, { timeoutMs: 20000 });
    fetched++;
    if (p.status === 403 || p.status === 429) {
      consecutiveBlocks++;
      S.queue.unshift(it);
      console.log(`  fetch ${p.status} (block #${consecutiveBlocks}) backing off`);
      if (consecutiveBlocks >= 5) {
        S.blocked++;
        persist();
        return;
      }
      await sleep(30000 * consecutiveBlocks);
      continue;
    }
    consecutiveBlocks = 0;
    done.add(it.pid);
    if (!p.ok) {
      await sleep(600);
      continue;
    }
    const bodyHtml = p.text.match(/<section id="postingbody">([\s\S]*?)<\/section>/)?.[1] || "";
    if (!bodyHtml) {
      await sleep(600);
      continue;
    }
    const body = htmlToText(bodyHtml.replace(/<div class="print-information[\s\S]*?<\/div>/, ""));
    const title = htmlToText(p.text.match(/<span id="titletextonly">([\s\S]*?)<\/span>/)?.[1] || it.title);
    if (!isTargetRole(`${title} ${it.jobTitle}`, body)) continue;
    const c = pickContacts(bodyHtml, { fromJobPost: true, countryHint: "US" });
    const phone = c.phone && c.phone.startsWith("+1") ? c.phone : null;
    const whatsapp = c.whatsapp && c.whatsapp.startsWith("+1") ? c.whatsapp : c.whatsapp && /\+\d/.test(c.whatsappEvidence) ? c.whatsapp : null;
    if (!c.email && !phone && !whatsapp) {
      await sleep(550);
      continue;
    }
    withContact++;
    let employer = it.employer;
    if (AGENCY_EMPLOYER.test(employer) || AGENCY_BODY.test(body)) {
      agencySkipped++;
      await sleep(550);
      continue;
    }
    if (!employer || JUNK_EMPLOYER.test(employer) || GENERIC_EMPLOYER.test(employer) || employer.length < 3) employer = "";
    const evidence = [c.email ? c.emailEvidence : "", whatsapp ? c.whatsappEvidence : "", phone ? c.phoneEvidence : ""].filter(Boolean).join(" || ");
    const res = await saveSerial({
      company: employer,
      country: "US",
      email: c.email,
      whatsapp,
      phone,
      jobTitle: (it.jobTitle && it.jobTitle.length > 3 ? `${title} (${it.jobTitle})` : title).slice(0, 200),
      jobUrl: p.url || url,
      evidence,
      source: `craigslist:${it.area.replace(/\.craigslist\.org$/, "")}`,
      description: body.slice(0, 4000),
      externalId: `cl-${it.pid}`,
    });
    if (employer && (res === "created" || res === "updated" || res === "duplicate")) empSaved.add(employer.toLowerCase());
    if (fetched % 25 === 0) persist();
    await sleep(550);
  }
}

async function main() {
  await wakeDB();
  console.log(`[cl] start queue=${S.queue.length} done=${done.size} searched=${searched.size}/${METROS.length * SEARCHES.length}`);
  let sDone = false;
  const sp = searcher().then(() => {
    sDone = true;
  });
  await Promise.all([sp, fetcher(() => sDone), fetcher(() => sDone)]);
  persist();
  console.log(`[cl] fetched=${fetched} withContact=${withContact} agencySkipped=${agencySkipped} queue=${S.queue.length} done=${done.size} searched=${searched.size}`);
  printStats("us-boards/craigslist");
  await prisma.$disconnect();
}
main();
