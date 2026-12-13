// Reddit employer posts via the Arctic Shift public Reddit archive API (reddit.com itself login-walls / 403s
// anonymous JSON+RSS from here). Scans subreddit timelines newest -> oldest with a resumable cursor.
// Only [Hiring]/employer posts for target roles whose text contains a real email / WhatsApp / phone.
import { fetchJson, sleep, pickContacts, isTargetRole, saveLead, printStats, checkpoint, isFreeMail, wakeDB, stats } from "../../lib/leads";
import { FOR_HIRE_TITLE, EMPLOYER_TITLE, EMPLOYER_BODY, SCAM, THIRD_PARTY, extractCompany, extractWebsite, classifyCountry, buildEvidence } from "./common";

const RUA = "Mozilla/5.0 (compatible; lead-research/1.0)";
const STATE_FILE = "scripts/sources/reddit-telegram/state.json";
const BUDGET_MS = Number(process.env.BUDGET_MS || 500_000);
const T0 = Date.now();
const NOW = Math.floor(Date.now() / 1000);
const PHASES = [NOW - 120 * 86400, NOW - 400 * 86400]; // recent first, then back ~13 months

// Subreddits (order = priority). PH/IN-centric subs require an explicit US/UK/AU market signal.
const SUBS = (process.env.SUBS ||
  "appointmentsetter,highticket_sales,coldcalling,salesjobs,techsalesjobs,B2BForHire,RemoteJobs,hiring,jobbit,WFHJobs,WorkOnline,VirtualAssistant,b2bsales,SaaSSales,techsales,RemoteWorkSource,RedditJobBoard,remotework,HighTicketSales,remotesales,salesdevelopment,Telemarketing,callcentres,hiringPhilippinesPH,VirtualAssistantPhil,BPOinPH,forhire,sales,slavelabour,WholesaleRealestate,b2b_sales,freelance_forhire,Jobs4Freelancers,DigitalNomadJobs,remotejobseekers,jobopenings")
  .split(",").map(s => s.trim()).filter(Boolean);
const FOREIGN_SUBS = /^(hiringPhilippinesPH|VirtualAssistantPhil|BPOinPH|JobsPhilippines|philippinesjobs|Sales_India|FreelanceIndia|ColombiaEmpleo)$/i;

type SubState = { before: number; phase: number; done: boolean; scanned: number; matched: number };
const cp = checkpoint(process.env.DRY ? STATE_FILE.replace("state.json", "state-dry.json") : STATE_FILE, { reddit: {} as Record<string, SubState>, telegram: {} as any });
if (!cp.state.reddit) cp.state.reddit = {};

const local = { posts: 0, employer: 0, target: 0, withContact: 0, saved: 0 };

async function api(url: string): Promise<any[] | null> {
  for (let i = 0; i < 6; i++) {
    const r = await fetchJson(url, { headers: { "User-Agent": RUA }, timeoutMs: 90000 });
    if (r.ok && r.data) return (r.data as any).data || [];
    const wait = r.status === 429 || r.status === 422 || r.status >= 500 || r.status === 0 ? 6000 * (i + 1) : 3000;
    console.log(`   api ${r.status} ${String(r.error || "").slice(0, 80)} -> retry in ${wait / 1000}s`);
    if (r.status === 400 || r.status === 404) return null;
    await sleep(wait);
  }
  return null;
}

async function handlePost(d: any) {
  local.posts++;
  const title: string = (d.title || "").trim();
  const body: string = (d.selftext || "").trim();
  if (!body || body === "[removed]" || body === "[deleted]") return;
  const flair = String(d.link_flair_text || "");
  if (/for hire/i.test(flair) || /filled|closed/i.test(flair)) return;
  if (FOR_HIRE_TITLE.test(title)) return;
  const employer = /hiring|job|task|opportunit/i.test(flair) ? !/for hire/i.test(flair) : EMPLOYER_TITLE.test(title) || EMPLOYER_BODY.test(body.slice(0, 1500));
  if (!employer) return;
  if (FOR_HIRE_TITLE.test(body.slice(0, 200)) && !/hiring/i.test(title + flair)) return;
  local.employer++;
  if (!isTargetRole(title, body)) return;
  local.target++;
  const raw = `${title}\n${body}`;
  if (SCAM.test(raw)) { stats.skipped["scam"] = (stats.skipped["scam"] || 0) + 1; return; }
  if (THIRD_PARTY.test(raw)) { stats.skipped["third-party-agency"] = (stats.skipped["third-party-agency"] || 0) + 1; return; }

  // first pass with US hint to find the contacts, then re-run with the inferred country so phones normalise right
  let c = pickContacts(raw, { fromJobPost: true, countryHint: "US" });
  if (!c.email && !c.whatsapp && !c.phone) return;
  local.withContact++;
  const emailDomain = c.email ? c.email.split("@")[1] : null;
  const website = extractWebsite(raw);
  const country = classifyCountry(raw, emailDomain, website, !FOREIGN_SUBS.test(d.subreddit));
  if (!country) { stats.skipped["non-target-country"] = (stats.skipped["non-target-country"] || 0) + 1; return; }
  if (country !== "US" && country !== "CA") c = pickContacts(raw, { fromJobPost: true, countryHint: country });
  if (!c.email && !c.whatsapp && !c.phone) return;

  let company = extractCompany(title, body);
  if (!company && emailDomain && !isFreeMail(emailDomain)) company = emailDomain; // corporate email domain
  if (!company && website) company = website; // company site linked in the post
  if (!company) { stats.skipped["no-company-name"] = (stats.skipped["no-company-name"] || 0) + 1; return; }

  const jobUrl = `https://www.reddit.com/r/${d.subreddit}/comments/${d.id}/`;
  if (process.env.DRY) {
    console.log(`   DRY ${country} | ${company} | ${title.slice(0, 80)} | ${c.email || ""} ${c.whatsapp || ""} ${c.phone || ""} | ${jobUrl}`);
    return;
  }
  const res = await saveLead({
    company,
    domain: emailDomain && !isFreeMail(emailDomain) ? emailDomain : website,
    website: website ? `https://${website}` : null,
    country,
    email: c.email,
    whatsapp: c.whatsapp,
    phone: c.phone,
    jobTitle: title.replace(/\s+/g, " ").slice(0, 200),
    jobUrl,
    evidence: buildEvidence(c),
    source: `reddit:${d.subreddit}`,
    description: body.slice(0, 5000),
    externalId: `reddit:${d.id}`,
  });
  if (res === "created" || res === "updated") local.saved++;
  if (process.env.VERBOSE) console.log(`   [${res}] ${company} | ${title.slice(0, 70)} | ${c.email || ""} ${c.whatsapp || ""} ${c.phone || ""}`);
}

(async () => {
  await wakeDB();
  outer: for (let phase = 0; phase < PHASES.length; phase++) {
    for (const sub of SUBS) {
      const st: SubState = cp.state.reddit[sub] || { before: NOW, phase: 0, done: false, scanned: 0, matched: 0 };
      cp.state.reddit[sub] = st;
      if (st.done) continue;
      const cutoff = PHASES[phase];
      while (st.before > cutoff) {
        if (Date.now() - T0 > BUDGET_MS) break outer;
        const url = `https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=${encodeURIComponent(sub)}&limit=auto&sort=desc&before=${st.before}&after=${cutoff}&fields=id,title,selftext,created_utc,link_flair_text,author,subreddit`;
        const data = await api(url);
        if (data === null) { console.log(`  ${sub}: api failed, skipping for now`); break; }
        if (!data.length) { st.before = cutoff; break; }
        const before0 = stats.created + stats.updated;
        for (const d of data) await handlePost(d);
        const oldest = Math.min(...data.map(d => d.created_utc));
        st.scanned += data.length;
        st.matched += stats.created + stats.updated - before0;
        st.before = oldest >= st.before ? st.before - 3600 : oldest;
        cp.save();
        console.log(`  r/${sub} p${phase} +${data.length} (to ${new Date(oldest * 1000).toISOString().slice(0, 10)}) scanned=${st.scanned} saved=${st.matched} | run created=${stats.created} updated=${stats.updated}`);
        await sleep(1500);
      }
      if (phase === PHASES.length - 1 && st.before <= cutoff) st.done = true;
      st.phase = phase;
      cp.save();
    }
  }
  cp.save();
  console.log("local:", JSON.stringify(local));
  printStats("reddit-telegram/reddit");
  process.exit(0);
})();
