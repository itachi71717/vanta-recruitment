// SimplyHired (US): search pages (__NEXT_DATA__) for calling / setter / inside-sales roles, then fetch each job page
// and keep only contacts the employer published in the job description. Resumable via state-sh.json.
import { fetchPage, htmlToText, pickContacts, isTargetRole, guessCountry, saveLead, printStats, checkpoint, sleep, wakeDB, prisma } from "../../lib/leads";

const T0 = Date.now();
const BUDGET_MS = Number(process.env.BUDGET_MS || 500_000);
const timeLeft = () => BUDGET_MS - (Date.now() - T0);
const MAX_PAGES = Number(process.env.SH_MAX_PAGES || 8);

const QUERIES = [
  "appointment setter", "cold caller", "telemarketer", "telemarketing", "remote appointment setter", "cold calling",
  "inside sales representative", "sales development representative", "business development representative",
  "outbound sales", "remote closer", "high ticket closer", "call center sales", "phone sales", "remote sales representative",
  "insurance sales agent remote", "solar appointment setter", "freight broker", "freight agent", "lead generation specialist",
  "setter", "sales caller", "dialer", "customer service representative remote", "bilingual call center",
];
const AGENCY_EMPLOYER = /(recruit|staffing|personnel|placement|headhunt|talent (acquisition|solutions|partners)|employment agency|workforce solutions|search group|search partners)/i;
const AGENCY_BODY = /(on behalf of (our|a) client|our client (is|seeks|has)|for (one of )?our clients?\b|staffing agency|recruiting agency|recruitment agency)/i;

type Job = { key: string; title: string; q: string };
const ck = checkpoint("scripts/sources/us-boards/state-sh.json", {
  pagesDone: {} as Record<string, number>,
  cursors: {} as Record<string, string>,
  queue: [] as Job[],
  done: [] as string[],
});
const S = ck.state;
const done = new Set(S.done);
const queued = new Set(S.queue.map(j => j.key));
const persist = () => {
  S.done = [...done];
  ck.save();
};
const nd = (t: string) => {
  const m = t.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  try {
    return m ? JSON.parse(m[1]).props.pageProps : null;
  } catch {
    return null;
  }
};

let saveChain: Promise<unknown> = Promise.resolve();
function saveSerial(l: Parameters<typeof saveLead>[0]): Promise<string> {
  const p = saveChain.then(() => saveLead(l));
  saveChain = p.catch(() => undefined);
  return p;
}

let blocked = 0;
async function searcher() {
  for (const q of QUERIES) {
    while ((S.pagesDone[q] || 0) < MAX_PAGES) {
      if (timeLeft() < 40_000 || blocked > 4) return;
      const page = (S.pagesDone[q] || 0) + 1;
      const cursor = page > 1 ? S.cursors[q] : "";
      if (page > 1 && !cursor) break;
      const url = `https://www.simplyhired.com/search?q=${encodeURIComponent(q)}&l=${cursor ? "&cursor=" + encodeURIComponent(cursor) : ""}`;
      const p = await fetchPage(url);
      if (p.status === 403 || p.status === 429) {
        blocked++;
        console.log(`  search ${p.status}; backing off`);
        await sleep(30000);
        continue;
      }
      const pp = nd(p.text);
      if (!pp) {
        console.log(`  search ${q} p${page} status=${p.status} no data`);
        S.pagesDone[q] = MAX_PAGES;
        break;
      }
      let added = 0;
      for (const j of pp.jobs || []) {
        if (!j.jobKey || done.has(j.jobKey) || queued.has(j.jobKey)) continue;
        if (!isTargetRole(j.title || "", j.snippet || "")) continue;
        S.queue.push({ key: j.jobKey, title: j.title, q });
        queued.add(j.jobKey);
        added++;
      }
      S.pagesDone[q] = page;
      S.cursors[q] = pp.pageCursors?.[String(page + 1)] || "";
      if (!S.cursors[q]) S.pagesDone[q] = MAX_PAGES;
      console.log(`[search] "${q}" p${page} +${added} queue=${S.queue.length}`);
      persist();
      await sleep(900);
    }
  }
}

let fetched = 0;
let withContact = 0;
let agency = 0;
async function fetcher(searchDone: () => boolean) {
  while (timeLeft() > 15_000 && blocked <= 4) {
    const j = S.queue.shift();
    if (!j) {
      if (searchDone()) return;
      await sleep(1500);
      continue;
    }
    const url = `https://www.simplyhired.com/job/${j.key}`;
    const p = await fetchPage(url);
    fetched++;
    if (p.status === 403 || p.status === 429) {
      blocked++;
      S.queue.unshift(j);
      console.log(`  job ${p.status}; backing off`);
      await sleep(30000);
      continue;
    }
    done.add(j.key);
    const dp = nd(p.text);
    if (!dp || !dp.jobDescriptionHtml) {
      await sleep(600);
      continue;
    }
    const html: string = dp.jobDescriptionHtml;
    const text = htmlToText(html);
    const title: string = dp.jobTitle || j.title;
    const employer: string = (dp.employerName || "").trim();
    if (!isTargetRole(title, text)) continue;
    const c = pickContacts(html, { fromJobPost: true, countryHint: "US" });
    const phone = c.phone && c.phone.startsWith("+1") ? c.phone : null;
    const whatsapp = c.whatsapp && (c.whatsapp.startsWith("+1") || /\+\d/.test(c.whatsappEvidence)) ? c.whatsapp : null;
    if (c.email || phone || whatsapp) {
      withContact++;
      if (AGENCY_EMPLOYER.test(employer) || AGENCY_BODY.test(text)) {
        agency++;
      } else {
        const loc = `${dp.formattedLocation || ""} ${dp.state || ""}`;
        const country = guessCountry(`${loc} ${employer}`, "US");
        const evidence = [c.email ? c.emailEvidence : "", whatsapp ? c.whatsappEvidence : "", phone ? c.phoneEvidence : ""].filter(Boolean).join(" || ");
        await saveSerial({
          company: employer,
          country: ["US", "CA", "UK", "AU", "NZ", "IE"].includes(country) ? country : "US",
          email: c.email,
          whatsapp,
          phone,
          jobTitle: title.slice(0, 200),
          jobUrl: url,
          evidence,
          source: "simplyhired",
          description: text.slice(0, 4000),
          externalId: `sh-${j.key}`,
        });
      }
    }
    if (fetched % 20 === 0) persist();
    await sleep(700);
  }
}

async function main() {
  await wakeDB();
  console.log(`[sh] start queue=${S.queue.length} done=${done.size}`);
  let sDone = false;
  const sp = searcher().then(() => {
    sDone = true;
  });
  await Promise.all([sp, fetcher(() => sDone)]);
  persist();
  console.log(`[sh] fetched=${fetched} withContact=${withContact} agency=${agency} queue=${S.queue.length} done=${done.size} blocked=${blocked}`);
  printStats("us-boards/simplyhired");
  await prisma.$disconnect();
}
main();
