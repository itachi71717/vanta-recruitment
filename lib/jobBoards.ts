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

const SALES_KEYWORDS = [
  "appointment setter",
  "appointment setting",
  "cold caller",
  "cold calling",
  "SDR",
  "BDR",
  "sales development",
  "inside sales",
  "outbound sales",
  "telemarketer",
  "lead generation",
  "business development",
];

export async function searchJobicy(keyword: string): Promise<RawJob[]> {
  try {
    const tag = encodeURIComponent(keyword);
    const { data } = await axios.get(
      `https://jobicy.com/api/v2/remote-jobs?count=50&tag=${tag}&industry=sales`,
      { timeout: 10000, headers: { "User-Agent": "VantaRecruitment/1.0" } }
    );
    const jobs: RawJob[] = (data.jobs || []).map((j: Record<string, unknown>) => ({
      id: `jobicy-${j.id}`,
      title: String(j.jobTitle || ""),
      company: String(j.companyName || ""),
      companyDomain: extractDomain(String(j.companyUrl || "")),
      companyUrl: String(j.companyUrl || ""),
      salary: String(j.annualSalaryMax || j.annualSalaryMin || ""),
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
    return jobs;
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
    const jobs = data.jobs || [];
    return jobs.map((j: Record<string, unknown>) => {
      const comp = (j.company as Record<string, unknown>) || {};
      return {
        id: `himalayas-${j.slug}`,
        title: String(j.title || ""),
        company: String(comp.name || ""),
        companyDomain: extractDomain(String(comp.url || "")),
        companyUrl: String(comp.url || ""),
        salary: j.salary
          ? `$${Number((j.salary as Record<string, unknown>).min || 0).toLocaleString()} – $${Number((j.salary as Record<string, unknown>).max || 0).toLocaleString()}`
          : "",
        salaryMin: (j.salary as Record<string, unknown>)?.min as number | undefined,
        salaryMax: (j.salary as Record<string, unknown>)?.max as number | undefined,
        currency: "USD",
        country: "US",
        description: String(j.description || "").slice(0, 500),
        applyUrl: `https://himalayas.app/jobs/${j.slug}`,
        source: "Himalayas",
        tags: Array.isArray(j.categories) ? (j.categories as Record<string, unknown>[]).map((c) => String(c.name || "")) : [],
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
      country: String(j.location || "Remote").includes("US") ? "US" : "International",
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

export async function searchAllBoards(keyword: string): Promise<RawJob[]> {
  const [jobicy, remoteOk, himalayas, arbeitnow] = await Promise.allSettled([
    searchJobicy(keyword),
    searchRemoteOK(keyword),
    searchHimalayas(keyword),
    searchArbeitnow(keyword),
  ]);

  const all: RawJob[] = [
    ...(jobicy.status === "fulfilled" ? jobicy.value : []),
    ...(remoteOk.status === "fulfilled" ? remoteOk.value : []),
    ...(himalayas.status === "fulfilled" ? himalayas.value : []),
    ...(arbeitnow.status === "fulfilled" ? arbeitnow.value : []),
  ];

  // Deduplicate by company+title
  const seen = new Set<string>();
  return all.filter((j) => {
    const key = `${j.company.toLowerCase()}|${j.title.toLowerCase()}`;
    if (seen.has(key)) return false;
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
    // Prefer decision-makers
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
    return new URL(url.startsWith("http") ? url : `https://${url}`).hostname.replace("www.", "");
  } catch {
    return url;
  }
}

export { SALES_KEYWORDS };
