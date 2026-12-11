/**
 * Fresh scrape of ATS job boards for sales roles.
 * Focuses on applicationEmail field in Greenhouse/Lever APIs.
 * Also checks job descriptions for mailto: links.
 */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

const MUST_HAVE_KEYWORDS = ["recruit","talent","hiring@","hr@","people@","careers@","jobs@","talent@","join@","apply@","career@","ta@"];
const BAD_KEYWORDS = ["support@","info@","press@","legal@","admin@","privacy@","security@","help@","noreply","no-reply","marketing@","partner@","media@","example.","accommodations@","@gmail.com","@yahoo.com","@hotmail.com","@outlook.com","unsubscribe@","bounces@","reply@","@lever.co","@greenhouse.io","@ashbyhq.com","@workable.com","@jobvite.com","@icims.com","@smartrecruiters.com","@breezy.hr","@recruitee.com"];
const SALES_KEYWORDS = ["account executive","account manager","business development","bdr","sdr","inside sales","telemarket","cold call","outbound","closer","revenue","sales representative","sales manager","sales development","client success","client relations","customer acquisition","commercial","new business","enterprise sales","regional sales"];

function isSalesRole(text: string): boolean {
  const l = text.toLowerCase();
  return SALES_KEYWORDS.some(k => l.includes(k));
}

function isHiringEmail(e: string): boolean {
  const l = e.toLowerCase();
  if (BAD_KEYWORDS.some(k => l.includes(k))) return false;
  if (l.length > 80 || !l.includes("@") || !l.includes(".")) return false;
  return MUST_HAVE_KEYWORDS.some(k => l.includes(k));
}

function isBroadGoodEmail(e: string): boolean {
  const l = e.toLowerCase();
  if (BAD_KEYWORDS.some(k => l.includes(k))) return false;
  if (l.length > 80 || !l.includes("@") || !l.includes(".")) return false;
  const freeProviders = ["gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "live.com", "aol.com", "icloud.com"];
  return !freeProviders.some(p => l.endsWith("@" + p));
}

function extractEmails(text: string): string[] {
  return [...new Set(text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || [])];
}

function bestEmail(emails: string[]): string | null {
  const strict = emails.filter(isHiringEmail);
  if (strict.length) {
    strict.sort((a, b) => {
      const sa = MUST_HAVE_KEYWORDS.filter(k => a.toLowerCase().includes(k)).length;
      const sb = MUST_HAVE_KEYWORDS.filter(k => b.toLowerCase().includes(k)).length;
      return sb - sa;
    });
    return strict[0];
  }
  const broad = emails.filter(isBroadGoodEmail);
  if (broad.length) return broad[0];
  return null;
}

function stripHtml(html: string): string {
  return html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/\s+/g, " ");
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36", "Accept": "text/html,application/json,*/*" },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch { return null; }
}

async function fetchJson(url: string): Promise<any> {
  const text = await fetchText(url);
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

async function wakeDB() {
  for (let i = 0; i < 10; i++) {
    try { await prisma.$queryRaw`SELECT 1`; return; } catch {
      console.log(`  Waiting for DB (${i + 1}/10)...`);
      await new Promise(r => setTimeout(r, 15000));
      try { await prisma.$connect(); } catch {}
    }
  }
}

async function dbSave(company: string, email: string, country: string, source: string, url: string | null, domain: string | null = null) {
  for (let i = 0; i < 4; i++) {
    try {
      await prisma.company.upsert({
        where: { name: company },
        update: { email, source, ...(domain ? { domain } : {}) },
        create: { name: company, email, country, source, sourceUrl: url, domain, status: "new" },
      });
      return true;
    } catch {
      if (i === 3) return false;
      await new Promise(r => setTimeout(r, 10000 * (i + 1)));
      try { await prisma.$connect(); } catch {}
    }
  }
  return false;
}

function extractDomain(email: string): string {
  return email.split("@")[1]?.toLowerCase() || "";
}

// Greenhouse companies - iterate through known company slugs
async function scrapeGreenhouse(): Promise<number> {
  console.log("\n── Greenhouse job boards ──");
  let found = 0;

  // Well-known companies using Greenhouse that hire sales people
  const slugs = [
    "hubspot","salesforce","zendesk","intercom","drift","gong","salesloft",
    "outreach","pipedrive","freshworks","mondaydotcom","notion","clickup","zapier",
    "airtable","stripe","brex","rippling","gusto","lattice","cultureamp","15five",
    "leapsome","personio","hibob","greenhouse","ashby","gem","checkr","workable",
    "jobvite","icims","taleo","lever","linkedin","salesrabbit","outboundninja",
    "dialpad","ringcentral","aircall","justcall","cloudtalk","close","salescycle",
    "revops","gong","chorus","clari","avoma","fireflies","otter","krisp","grain",
    "highspot","seismic","showpad","mindtickle","lessonly","allego","bigtincan",
    "paperflite","veelo","mediafly","pathfactory","uberflip","folloze","vidyard",
    "bombora","g2","trustradius","reviewtrackers","bazaarvoice","powerreviews",
    "yotpo","okendo","junip","loox","stamped","judge","fera","growave",
    "xero","quickbooks","freshbooks","wave","sage","zoho","netsuite","epicor",
    "infor","syspro","ifs","odoo","acumatica","brightpearl","unleashed","cin7",
    "fishbowlinventory","channelengine","linnworks","veeqo","skubana","orderbot",
    "shipbob","shipwire","shipstation","easyship","shippo","stamps","sendcloud",
    "nimbuspost","fulfillment","deliverr","whiplash","radial","ryder","xpo",
    "dsv","geodis","panalpina","ceva","agility","bolloré","expeditors",
    "kuehnenagel","nihon","tollgroup","menzies","worldwide","unison","teamwork",
    "asana","basecamp","Monday","notion","linear","clickup","height","plane",
    "shortcut","jira","confluence","trello","airtable","coda","fibery","craft",
    "roamresearch","obsidian","logseq","notion","bear","amplenote","upnote",
    "miro","mural","jamboard","conceptboard","stormboard","lucidspark","limnu",
    "figjam","whimsical","cacoo","draw","creately","mermaid","excalidraw",
    "revenuegrid","outreach","salesloft","klenty","woodpecker","lemlist","reply",
    "mailshake","yesware","mixmax","boomerang","gorgias","freshdesk","zendesk",
    "helpscout","intercom","drift","tidio","crisp","olark","livechat","pure",
    "talkdesk","genesys","avaya","cisco","mitel","8x8","vonage","bandwidth",
    "twilio","messagebird","bandwidth","plivo","telestax","comcast","att",
    "verizon","tmobile","sprint","spectrum","cox","lumen","centurylink","charter"
  ];

  // We want to find UNIQUE slugs - check each company once
  const checked = new Set<string>();

  for (const slug of slugs) {
    if (checked.has(slug)) continue;
    checked.add(slug);

    const data = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`);
    if (!data?.jobs?.length) continue;

    // Filter to sales roles
    const salesJobs = data.jobs.filter((j: any) => isSalesRole(j.title + " " + (j.content || "")));
    if (!salesJobs.length) continue;

    // Check each sales job for applicationEmail
    for (const job of salesJobs.slice(0, 5)) {
      const email = job.applicationEmail;
      if (email && bestEmail([email])) {
        const domain = extractDomain(email);
        const ok = await dbSave(slug, email, "US", "greenhouse-fresh", job.absolute_url, domain);
        if (ok) { found++; console.log(`  ✅ ${slug}: ${email}`); break; }
      }

      // Check job description for mailto links
      if (job.content) {
        const mailtoEmails = (job.content.match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
          .map((m: string) => m.replace(/mailto:/i, ""));
        const descEmail = bestEmail([...mailtoEmails, ...extractEmails(stripHtml(job.content))]);
        if (descEmail) {
          const domain = extractDomain(descEmail);
          const ok = await dbSave(slug, descEmail, "US", "greenhouse-desc", job.absolute_url, domain);
          if (ok) { found++; console.log(`  ✅ ${slug}: ${descEmail} (from description)`); break; }
        }
      }
    }

    await new Promise(r => setTimeout(r, 200));
  }

  return found;
}

// Lever companies
async function scrapeLevers(): Promise<number> {
  console.log("\n── Lever job boards ──");
  let found = 0;

  const slugs = [
    "hubspot","stripe","brex","rippling","gusto","lattice","cultureamp","gem",
    "checkr","openai","anthropic","cohere","scale","weights-biases","huggingface",
    "modal","anyscale","together-ai","perplexity","inflection","character","runway",
    "midjourney","stability","deepmind","llamalab","cohere","aleph-alpha","mistral",
    "databricks","snowflake","dbt-labs","fivetran","airbyte","hightouch","rudderstack",
    "census","segment","mparticle","lytics","amperity","klaviyo","braze","iterable",
    "customer-io","drip","omnisend","activecampaign","mailchimp","sendgrid","twilio",
    "vonage","bandwidth","plivo","bandwidth","messagebird","sinch","infobip",
    "podium","birdeye","reputation","grade-us","brightlocal","semrush","ahrefs",
    "moz","searchmetrics","conductor","brightedge","deepcrawl","screaming-frog",
    "sitebulb","majestic","majesticseotool","raven","spyfu","similarweb","semrush",
    "hubspot","marketo","pardot","eloqua","act-on","autopilot","drip","klaviyo",
    "mailchimp","campaignmonitor","moosend","sendinblue","sendgrid","sparkpost",
    "postmark","mailjet","pepipost","socketlabs","smtp2go","elasticemail","dyn",
    "returnpath","validity","250ok","inboxmailers","inboxarmy","emailonacid",
    "litmus","emailonacid","sendforensics","mailtrap","mailhog","maildev",
    "papercut","printix","printanywhere","cloud-print","tricerat","printix",
    "uniflow","safeq","therefore","easyq","paper-cut","pcdsystems","redicprint"
  ];

  const checked = new Set<string>();

  for (const slug of slugs) {
    if (checked.has(slug)) continue;
    checked.add(slug);

    const data = await fetchJson(`https://api.lever.co/v0/postings/${slug}?group=team&mode=json`);
    if (!Array.isArray(data) || !data.length) continue;

    for (const posting of data) {
      if (!isSalesRole(posting.text + " " + posting.additional + " " + posting.descriptionHtml)) continue;

      const allText = stripHtml((posting.descriptionHtml || "") + " " + (posting.additional || ""));
      const mailtoEmails = (((posting.descriptionHtml || "") + " " + (posting.additional || "")).match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
        .map((m: string) => m.replace(/mailto:/i, ""));

      const email = bestEmail([...mailtoEmails, ...extractEmails(allText)]);
      if (!email) continue;

      const domain = extractDomain(email);
      const ok = await dbSave(slug, email, "US", "lever-fresh", posting.hostedUrl, domain);
      if (ok) { found++; console.log(`  ✅ ${slug}: ${email}`); break; }
    }

    await new Promise(r => setTimeout(r, 200));
  }

  return found;
}

// Workable companies via subdomain search
async function scrapeWorkable(): Promise<number> {
  console.log("\n── Workable job boards ──");
  let found = 0;

  const slugs = [
    "edenhealth","personio","teamviewer","pipedrive","freshworks","freshdesk",
    "doctolib","treatwell","treatwell-uk","treatwell-au","treatwell-ie","treatwell-es",
    "treatwell-it","treatwell-fr","treatwell-be","treatwell-nl","treatwell-ch",
    "treatwell-at","treatwell-de","treatwell-sg","treatwell-nz","treatwell-au",
    "revolut","starling-bank","monzo","transferwise","wise","curve","ticketmaster",
    "seatgeek","stubhub","viagogo","vivid-seats","axs","brown-paper-tickets",
    "eventbrite","universe","etix","ticket-fairy","dice","bandsintown","songkick",
    "setlist","concertful","crowd-surf","fan-pages","pollstar","billboard",
    "rolling-stone","pitchfork","consequence-of-sound","brooklyn-vegan","stereogum",
    "uproxx","spin","blender","alternative-press","kerrang","metal-hammer",
    "loudwire","loudersound","metal-injection","metal-sucks","blabbermouth",
    "theprp","lambgoat","merchnow","merchtable","bandcamp","merch-connection",
    "indie-merch","coast-to-coast","probity","merch-traffic","starving-artist",
    "kings-road","bravado","epic-rights","signature-music","authentic-brands",
    "iconix","studio-enterprises","authentic-brands","brand-works","bravado",
  ];

  const checked = new Set<string>();

  for (const slug of slugs) {
    if (checked.has(slug)) continue;
    checked.add(slug);

    const data = await fetchJson(`https://apply.workable.com/api/v3/accounts/${slug}/jobs`);
    if (!data?.results?.length) continue;

    for (const job of data.results) {
      if (!isSalesRole(job.title + " " + (job.description || ""))) continue;

      const jobData = await fetchJson(`https://apply.workable.com/api/v3/accounts/${slug}/jobs/${job.shortcode}`);
      if (!jobData) continue;

      const allText = stripHtml((jobData.description || "") + " " + (jobData.requirements || ""));
      const mailtoEmails = (((jobData.description || "") + " " + (jobData.requirements || "")).match(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi) || [])
        .map((m: string) => m.replace(/mailto:/i, ""));

      let email = job.application_email;
      if (!email || !bestEmail([email])) {
        email = bestEmail([...mailtoEmails, ...extractEmails(allText)]) || "";
      }
      if (!email) { await new Promise(r => setTimeout(r, 200)); continue; }

      const company = jobData.company?.name || slug;
      const domain = extractDomain(email);
      const ok = await dbSave(company, email, "US", "workable-fresh", `https://apply.workable.com/${slug}`, domain);
      if (ok) { found++; console.log(`  ✅ ${company}: ${email}`); break; }
    }

    await new Promise(r => setTimeout(r, 300));
  }

  return found;
}

async function main() {
  console.log("====================================================");
  console.log("  Fresh ATS scrape: Greenhouse + Lever + Workable");
  console.log("====================================================\n");

  await wakeDB();
  console.log("  DB ready\n");

  let total = 0;
  total += await scrapeGreenhouse();
  total += await scrapeLevers();
  total += await scrapeWorkable();

  const dbTotal = await prisma.company.count({ where: { email: { not: null } } });
  console.log(`\n✅ Done! Saved ${total} new companies.`);
  console.log(`Total in DB with email: ${dbTotal}`);
  await prisma.$disconnect();
}

main().catch(console.error);
