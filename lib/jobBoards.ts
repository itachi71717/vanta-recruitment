import axios from "axios";

export interface RawJob {
  id: string;
  title: string;
  company: string;
  companyDomain?: string;
  companyUrl?: string;
  salary?: string;
  salaryMin?: number;
  salaryMax?: number;
  currency?: string;
  country: string;
  description?: string;
  applyUrl?: string;
  source: string;
  tags?: string[];
  postedAt?: string;
}

export const SALES_KEYWORDS = [
  "appointment setter",
  "appointment setting",
  "cold caller",
  "cold calling",
  "SDR",
  "BDR",
  "sales development representative",
  "inside sales",
  "outbound sales",
  "telemarketer",
  "lead generation",
  "business development",
  "sales representative",
  "account executive",
  "outbound calling",
  "phone sales",
  "remote sales",
  "solar sales",
  "real estate cold caller",
  "insurance sales",
  "mortgage sales",
  "SaaS sales",
  "tech sales",
  "virtual assistant sales",
  "customer success",
];

export async function searchJobicy(keyword: string): Promise<RawJob[]> {
  try {
    const tag = encodeURIComponent(keyword);
    const { data } = await axios.get(
      `https://jobicy.com/api/v2/remote-jobs?count=50&tag=${tag}&industry=sales`,
      { timeout: 10000, headers: { "User-Agent": "VantaRecruitment/1.0" } }
    );
    return (data.jobs || []).map((j: Record<string, unknown>) => ({
      id: `jobicy-${j.id}`,
      title: String(j.jobTitle || ""),
      company: String(j.companyName || ""),
      companyDomain: extractDomainFromHtml(String(j.jobDescription || "")),
      companyUrl: extractDomainFromHtml(String(j.jobDescription || "")) ? `https://${extractDomainFromHtml(String(j.jobDescription || ""))}` : "",
      salary: j.annualSalaryMax
        ? `$${Number(j.annualSalaryMin || 0).toLocaleString()} – $${Number(j.annualSalaryMax).toLocaleString()}`
        : String(j.annualSalaryMin || ""),
      salaryMin: Number(j.annualSalaryMin) || undefined,
      salaryMax: Number(j.annualSalaryMax) || undefined,
      currency: String(j.salaryCurrency || "USD"),
      country: "US",
      description: String(j.jobDescription || "").slice(0, 500),
      applyUrl: String(j.url || ""),
      source: "Jobicy",
      tags: (j.jobType as string[]) || [],
      postedAt: String(j.pubDate || ""),
    }));
  } catch {
    return [];
  }
}

export async function searchRemoteOK(keyword: string): Promise<RawJob[]> {
  try {
    const { data } = await axios.get(
      `https://remoteok.com/api?tag=${encodeURIComponent(keyword)}`,
      {
        timeout: 10000,
        headers: {
          "User-Agent": "VantaRecruitment/1.0 (recruitment-platform)",
          Accept: "application/json",
        },
      }
    );
    const jobs = Array.isArray(data) ? data.slice(1) : [];
    return jobs
      .filter((j: Record<string, unknown>) => j.position)
      .map((j: Record<string, unknown>) => ({
        id: `remoteok-${j.id}`,
        title: String(j.position || ""),
        company: String(j.company || ""),
        companyDomain: extractDomain(String(j.company_url || "")),
        companyUrl: String(j.company_url || ""),
        salary: j.salary_max
          ? `$${Number(j.salary_min || 0).toLocaleString()} – $${Number(j.salary_max).toLocaleString()}`
          : "",
        salaryMin: Number(j.salary_min) || undefined,
        salaryMax: Number(j.salary_max) || undefined,
        currency: "USD",
        country: "US",
        description: String(j.description || "").slice(0, 500),
        applyUrl: String(j.url || `https://remoteok.com/remote-jobs/${j.slug}`),
        source: "Remote OK",
        tags: Array.isArray(j.tags) ? j.tags : [],
        postedAt: String(j.date || ""),
      }));
  } catch {
    return [];
  }
}

export async function searchHimalayas(keyword: string): Promise<RawJob[]> {
  try {
    const { data } = await axios.get(
      `https://himalayas.app/jobs/api?q=${encodeURIComponent(keyword)}&limit=50`,
      { timeout: 10000, headers: { "User-Agent": "VantaRecruitment/1.0" } }
    );
    return (data.jobs || []).map((j: Record<string, unknown>) => {
      const comp = (j.company as Record<string, unknown>) || {};
      const sal = (j.salary as Record<string, unknown>) || {};
      return {
        id: `himalayas-${j.slug}`,
        title: String(j.title || ""),
        company: String(comp.name || ""),
        companyDomain: extractDomain(String(comp.url || "")),
        companyUrl: String(comp.url || ""),
        salary: sal.min
          ? `$${Number(sal.min).toLocaleString()} – $${Number(sal.max || sal.min).toLocaleString()}`
          : "",
        salaryMin: (sal.min as number) || undefined,
        salaryMax: (sal.max as number) || undefined,
        currency: "USD",
        country: "US",
        description: String(j.description || "").slice(0, 500),
        applyUrl: `https://himalayas.app/jobs/${j.slug}`,
        source: "Himalayas",
        tags: Array.isArray(j.categories)
          ? (j.categories as Record<string, unknown>[]).map((c) => String(c.name || ""))
          : [],
        postedAt: String(j.publishedAt || ""),
      };
    });
  } catch {
    return [];
  }
}

export async function searchArbeitnow(keyword: string): Promise<RawJob[]> {
  try {
    const { data } = await axios.get(
      `https://www.arbeitnow.com/api/job-board-api?q=${encodeURIComponent(keyword)}&remote=true`,
      { timeout: 10000 }
    );
    return (data.data || []).slice(0, 50).map((j: Record<string, unknown>) => ({
      id: `arbeitnow-${j.slug}`,
      title: String(j.title || ""),
      company: String(j.company_name || ""),
      companyDomain: "",
      companyUrl: "",
      salary: "",
      currency: "USD",
      country: String(j.location || "Remote").includes("UK") ? "UK" : "US",
      description: String(j.description || "").replace(/<[^>]+>/g, "").slice(0, 500),
      applyUrl: String(j.url || ""),
      source: "Arbeitnow",
      tags: Array.isArray(j.tags) ? j.tags : [],
      postedAt: String(j.created_at || ""),
    }));
  } catch {
    return [];
  }
}

// Free API — no key required
export async function searchRemotive(keyword: string): Promise<RawJob[]> {
  try {
    const { data } = await axios.get(
      `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(keyword)}&limit=100`,
      { timeout: 10000, headers: { "User-Agent": "VantaRecruitment/1.0" } }
    );
    return (data.jobs || []).map((j: Record<string, unknown>) => ({
      id: `remotive-${j.id}`,
      title: String(j.title || ""),
      company: String(j.company_name || ""),
      // Remotive doesn't expose company website — extract from description HTML
      companyDomain: extractDomainFromHtml(String(j.description || "")),
      companyUrl: extractDomainFromHtml(String(j.description || "")) ? `https://${extractDomainFromHtml(String(j.description || ""))}` : "",
      salary: String(j.salary || ""),
      salaryMin: undefined,
      salaryMax: undefined,
      currency: "USD",
      country: "US",
      description: String(j.description || "").replace(/<[^>]+>/g, "").slice(0, 500),
      applyUrl: String(j.url || ""),
      source: "Remotive",
      tags: Array.isArray(j.tags) ? j.tags : [],
      postedAt: String(j.publication_date || ""),
    }));
  } catch {
    return [];
  }
}

// We Work Remotely RSS (no key required)
export async function searchWeWorkRemotely(keyword: string): Promise<RawJob[]> {
  try {
    const { data } = await axios.get(
      `https://weworkremotely.com/remote-jobs/search.json?term=${encodeURIComponent(keyword)}`,
      { timeout: 10000, headers: { "User-Agent": "VantaRecruitment/1.0" } }
    );
    const jobs = Array.isArray(data) ? data : (data.jobs || []);
    return jobs.slice(0, 50).map((j: Record<string, unknown>) => ({
      id: `wwr-${j.slug || j.id}`,
      title: String(j.title || ""),
      company: String(j.company || j.company_name || ""),
      companyDomain: extractDomain(String(j.company_url || "")),
      companyUrl: String(j.company_url || ""),
      salary: String(j.salary || ""),
      salaryMin: undefined,
      salaryMax: undefined,
      currency: "USD",
      country: "US",
      description: String(j.description || "").replace(/<[^>]+>/g, "").slice(0, 500),
      applyUrl: String(j.url || ""),
      source: "We Work Remotely",
      tags: [],
      postedAt: String(j.created_at || ""),
    }));
  } catch {
    return [];
  }
}

// JustRemote — free, no key
export async function searchJustRemote(keyword: string): Promise<RawJob[]> {
  try {
    const { data } = await axios.get(
      `https://justremote.co/api/jobs/?search=${encodeURIComponent(keyword)}&remote=true`,
      { timeout: 10000, headers: { "User-Agent": "VantaRecruitment/1.0", Accept: "application/json" } }
    );
    const jobs = data.results || data.jobs || data || [];
    if (!Array.isArray(jobs)) return [];
    return jobs.slice(0, 50).map((j: Record<string, unknown>) => ({
      id: `justremote-${j.id || j.slug}`,
      title: String(j.title || j.position || ""),
      company: String(j.company || j.company_name || ""),
      companyDomain: extractDomain(String(j.company_url || j.url || "")),
      companyUrl: String(j.company_url || ""),
      salary: String(j.salary || ""),
      currency: "USD",
      country: "US",
      description: String(j.description || j.excerpt || "").replace(/<[^>]+>/g, "").slice(0, 500),
      applyUrl: String(j.apply_url || j.url || ""),
      source: "JustRemote",
      tags: [],
      postedAt: String(j.published_at || j.created_at || ""),
    }));
  } catch {
    return [];
  }
}

// Jobspresso — WordPress job board API
export async function searchJobspresso(keyword: string): Promise<RawJob[]> {
  try {
    const { data } = await axios.get(
      `https://jobspresso.co/wp-json/wp/v2/job_listing?search=${encodeURIComponent(keyword)}&per_page=50&status=publish`,
      { timeout: 10000, headers: { "User-Agent": "VantaRecruitment/1.0" } }
    );
    const jobs = Array.isArray(data) ? data : [];
    return jobs.map((j: Record<string, unknown>) => {
      const meta = (j._job_meta || j.meta || {}) as Record<string, unknown>;
      return {
        id: `jobspresso-${j.id}`,
        title: String((j.title as Record<string, unknown>)?.rendered || j.title || ""),
        company: String(meta._company_name || meta.company || ""),
        companyDomain: extractDomain(String(meta._company_website || "")),
        companyUrl: String(meta._company_website || ""),
        salary: "",
        currency: "USD",
        country: "US",
        description: String((j.excerpt as Record<string, unknown>)?.rendered || "").replace(/<[^>]+>/g, "").slice(0, 500),
        applyUrl: String(j.link || ""),
        source: "Jobspresso",
        tags: [],
        postedAt: String(j.date || ""),
      };
    });
  } catch {
    return [];
  }
}

export async function searchAllBoards(keyword: string): Promise<RawJob[]> {
  const results = await Promise.allSettled([
    searchJobicy(keyword),
    searchRemoteOK(keyword),
    searchHimalayas(keyword),
    searchArbeitnow(keyword),
    searchRemotive(keyword),
    searchWeWorkRemotely(keyword),
    searchJustRemote(keyword),
    searchJobspresso(keyword),
  ]);

  const all: RawJob[] = results
    .filter((r) => r.status === "fulfilled")
    .flatMap((r) => (r as PromiseFulfilledResult<RawJob[]>).value);

  // Deduplicate by company+title
  const seen = new Set<string>();
  return all.filter((j) => {
    const key = `${j.company.toLowerCase().trim()}|${j.title.toLowerCase().trim()}`;
    if (!j.company.trim() || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function findContactViaHunter(
  domain: string,
  apiKey: string
): Promise<{ email: string; confidence: number; firstName?: string; lastName?: string } | null> {
  if (!apiKey || !domain) return null;
  try {
    const { data } = await axios.get(
      `https://api.hunter.io/v2/domain-search?domain=${domain}&limit=5&api_key=${apiKey}`,
      { timeout: 8000 }
    );
    const emails = data?.data?.emails || [];
    if (!emails.length) return null;
    const best =
      emails.find((e: Record<string, unknown>) =>
        ["ceo", "founder", "director", "manager", "head", "vp"].some((t) =>
          String(e.position || "").toLowerCase().includes(t)
        )
      ) || emails[0];
    return {
      email: best.value,
      confidence: best.confidence,
      firstName: best.first_name,
      lastName: best.last_name,
    };
  } catch {
    return null;
  }
}

export function extractDomain(url: string): string {
  try {
    if (!url || url.length < 4) return "";
    const full = url.startsWith("http") ? url : `https://${url}`;
    return new URL(full).hostname.replace("www.", "");
  } catch {
    return "";
  }
}

export const JOB_BOARD_DOMAINS = new Set([
  "remotive.com","jobicy.com","remoteok.com","himalayas.app","arbeitnow.com",
  "arbeitnow.co.uk","weworkremotely.com","justremote.co","jobspresso.co",
  "greenhouse.io","lever.co","workable.com","indeed.com","linkedin.com",
  "glassdoor.com","monster.com","google.com","support.google.com",
  "apps.apple.com","play.google.com","paypal.me","paypal.com",
  "facebook.com","twitter.com","instagram.com","youtube.com","t.me",
  "chatgpt.com","openai.com",
]);

// Extracts the company's own domain from job listing HTML/description
export function extractDomainFromHtml(html: string): string {
  const urls = html.match(/https?:\/\/(?:www\.)?([a-zA-Z0-9\-]+\.[a-zA-Z]{2,}(?:\.[a-zA-Z]{2,})?)[^"'\s<>]*/g) || [];
  for (const url of urls) {
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.replace(/^www\./, "");
      if (!JOB_BOARD_DOMAINS.has(host) && host.includes(".") && !host.includes("tracking")) {
        return host;
      }
    } catch {}
  }
  return "";
}
