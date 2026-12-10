// Scrapes job application pages on ATS platforms (Greenhouse, Lever, Workable, etc.)
// These pages often reveal the recruiter's name, email, and direct contact
// No API key needed — public job listing pages

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

async function fetchPage(url: string, ms = 8000): Promise<string> {
  try {
    const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(ms), redirect: "follow" });
    if (!r.ok) return "";
    return (await r.text()).slice(0, 400000);
  } catch { return ""; }
}

export interface RecruiterContact {
  name: string | null;
  title: string | null;
  email: string | null;
  phone: string | null;
  source: string;
}

const JOB_BOARD_DOMAINS = new Set([
  "remotive.com","jobicy.com","remoteok.com","himalayas.app","arbeitnow.com",
  "weworkremotely.com","justremote.co","jobspresso.co","greenhouse.io",
  "lever.co","workable.com","indeed.com","linkedin.com","glassdoor.com",
]);

function extractEmail(html: string, companyDomain?: string): string | null {
  const matches = html.match(/\b[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}\b/g) || [];
  const junk = ["noreply","no-reply","support@remotive","help@","info@example","test@","user@","email@","your@","name@"];

  // Prefer emails at the company's own domain first
  if (companyDomain) {
    for (const e of matches) {
      const low = e.toLowerCase();
      if (low.endsWith(`@${companyDomain}`) && !junk.some(j => low.includes(j))) return low;
    }
  }

  for (const e of matches) {
    const low = e.toLowerCase();
    const domain = low.split("@")[1] || "";
    if (JOB_BOARD_DOMAINS.has(domain)) continue;
    if (junk.some(j => low.includes(j))) continue;
    return low;
  }
  return null;
}

function extractPhone(html: string): string | null {
  const stripped = html.replace(/<[^>]+>/g, " ");
  const m = stripped.match(/(?:\+?1[\s.\-]?)?\(?\d{3}\)?[\s.\-]?\d{3}[\s.\-]?\d{4}|\+44[\s\-.]?\d{4}[\s\-.]?\d{6}|\+61[\s\-.]?\d{3}[\s\-.]?\d{3}[\s\-.]?\d{3}/);
  return m ? m[0].trim() : null;
}

function extractName(html: string): { name: string | null; title: string | null } {
  const stripped = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  // Look for recruiter/contact patterns
  const patterns = [
    /(?:recruiter|hiring manager|contact|posted by|hr contact|talent|reach out to)[:\s]+([A-Z][a-z]+ [A-Z][a-z]+)/i,
    /([A-Z][a-z]+ [A-Z][a-z]+)[,\s]+(?:recruiter|talent|hr|people ops|hiring)/i,
    /(?:questions?|contact)[?:\s]+(?:reach out to\s+)?([A-Z][a-z]+ [A-Z][a-z]+)/i,
  ];

  for (const p of patterns) {
    const m = stripped.match(p);
    if (m) {
      const name = m[1].trim();
      if (name.length > 3 && name.length < 50) {
        // Try to find their title nearby
        const titlePatterns = [
          /(?:recruiter|talent acquisition|hr manager|people ops|hiring manager|talent partner|head of people)/i
        ];
        let title = null;
        for (const tp of titlePatterns) {
          if (tp.test(stripped)) title = stripped.match(tp)?.[0] || null;
        }
        return { name, title };
      }
    }
  }
  return { name: null, title: null };
}

// Greenhouse: boards.greenhouse.io/company or jobs.greenhouse.io/company
async function scrapeGreenhouse(url: string): Promise<RecruiterContact | null> {
  const html = await fetchPage(url);
  if (!html) return null;

  // Greenhouse job pages sometimes include recruiter in meta or footer
  const { name, title } = extractName(html);
  const email = extractEmail(html);
  const phone = extractPhone(html);

  // Also check the company's jobs listing page for contact
  const companyMatch = url.match(/greenhouse\.io\/([^/]+)/);
  if (companyMatch) {
    const companyPage = await fetchPage(`https://boards.greenhouse.io/${companyMatch[1]}`);
    const { name: n2, title: t2 } = extractName(companyPage);
    const e2 = extractEmail(companyPage);
    return { name: name || n2, title: title || t2, email: email || e2, phone, source: "Greenhouse" };
  }

  return { name, title, email, phone, source: "Greenhouse" };
}

// Lever: jobs.lever.co/company/uuid
async function scrapeLever(url: string): Promise<RecruiterContact | null> {
  const html = await fetchPage(url);
  if (!html) return null;

  // Lever often has recruiter name in the job description
  const { name, title } = extractName(html);
  const email = extractEmail(html);
  const phone = extractPhone(html);

  // Also try the JSON data embedded in Lever pages
  const jsonMatch = html.match(/"recruiterName"\s*:\s*"([^"]+)"/);
  const recruiterName = jsonMatch ? jsonMatch[1] : null;
  const emailMatch = html.match(/"recruiterEmail"\s*:\s*"([^"]+)"/);
  const recruiterEmail = emailMatch ? emailMatch[1] : null;

  return {
    name: recruiterName || name,
    title: title || "Recruiter",
    email: recruiterEmail || email,
    phone,
    source: "Lever",
  };
}

// Workable: apply.workable.com/company/j/uuid
async function scrapeWorkable(url: string): Promise<RecruiterContact | null> {
  const html = await fetchPage(url);
  if (!html) return null;
  const { name, title } = extractName(html);
  const email = extractEmail(html);
  const phone = extractPhone(html);
  return { name, title, email, phone, source: "Workable" };
}

// Indeed job pages
async function scrapeIndeed(url: string): Promise<RecruiterContact | null> {
  const html = await fetchPage(url);
  if (!html) return null;
  // Indeed rarely exposes recruiter info but sometimes lists "Hiring contact"
  const { name, title } = extractName(html);
  const email = extractEmail(html);
  return { name, title, email, phone: null, source: "Indeed" };
}

// Generic job page scraper
async function scrapeGenericJobPage(url: string): Promise<RecruiterContact | null> {
  const html = await fetchPage(url);
  if (!html) return null;
  const { name, title } = extractName(html);
  const email = extractEmail(html);
  const phone = extractPhone(html);
  if (!name && !email) return null;
  return { name, title, email, phone, source: "Job Page" };
}

export async function scrapeJobPageForContact(applyUrl: string): Promise<RecruiterContact | null> {
  if (!applyUrl) return null;

  try {
    if (applyUrl.includes("greenhouse.io")) return await scrapeGreenhouse(applyUrl);
    if (applyUrl.includes("lever.co")) return await scrapeLever(applyUrl);
    if (applyUrl.includes("workable.com")) return await scrapeWorkable(applyUrl);
    if (applyUrl.includes("indeed.com")) return await scrapeIndeed(applyUrl);
    // For remoteok, himalayas, jobicy etc — scrape the job page itself
    return await scrapeGenericJobPage(applyUrl);
  } catch {
    return null;
  }
}

// Hunter.io domain search — free tier gives real emails with NAMES
export async function hunterDomainSearch(domain: string, apiKey: string): Promise<Array<{ name: string; email: string; title: string; confidence: number }>> {
  if (!apiKey || !domain) return [];
  try {
    const r = await fetch(`https://api.hunter.io/v2/domain-search?domain=${domain}&limit=10&api_key=${apiKey}`, {
      signal: AbortSignal.timeout(8000),
    });
    const data = await r.json();
    const emails = data?.data?.emails || [];
    return emails
      .filter((e: { first_name?: string; last_name?: string; value: string; confidence: number; position?: string }) => e.first_name && e.value)
      .map((e: { first_name: string; last_name?: string; value: string; confidence: number; position?: string }) => ({
        name: `${e.first_name} ${e.last_name || ""}`.trim(),
        email: e.value,
        title: e.position || "",
        confidence: e.confidence,
      }))
      .sort((a: { confidence: number }, b: { confidence: number }) => b.confidence - a.confidence);
  } catch { return []; }
}

// Apollo.io people search by domain — requires API key but free tier available
export async function apolloPeopleSearch(domain: string, apiKey: string): Promise<Array<{ name: string; email: string; title: string; phone?: string }>> {
  if (!apiKey || !domain) return [];
  try {
    const r = await fetch("https://api.apollo.io/v1/mixed_people/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": apiKey },
      body: JSON.stringify({
        q_organization_domains: domain,
        page: 1,
        per_page: 10,
        person_titles: ["talent acquisition", "recruiter", "hr manager", "head of people", "people ops", "hr director", "ceo", "founder"],
      }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await r.json();
    const people = data?.people || [];
    return people.map((p: { name: string; email?: string; title?: string; phone_numbers?: Array<{ sanitized_number: string }> }) => ({
      name: p.name || "",
      email: p.email || "",
      title: p.title || "",
      phone: p.phone_numbers?.[0]?.sanitized_number || "",
    }));
  } catch { return []; }
}
