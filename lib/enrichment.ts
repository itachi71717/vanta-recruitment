import axios from "axios";

export interface CompanyEnrichment {
  description?: string;
  industry?: string;
  employeeCount?: string;
  type?: string;
  linkedinUrl?: string;
  twitterUrl?: string;
  phone?: string;
}

export async function enrichWithClearbit(
  domain: string,
  apiKey: string
): Promise<CompanyEnrichment | null> {
  if (!apiKey || !domain) return null;
  try {
    const { data } = await axios.get(
      `https://company.clearbit.com/v2/companies/find?domain=${domain}`,
      { headers: { Authorization: `Bearer ${apiKey}` }, timeout: 8000 }
    );
    return {
      description: data.description,
      industry: data.category?.industry,
      employeeCount: data.metrics?.employeesRange,
      type: data.type,
      linkedinUrl: data.linkedin?.handle ? `https://linkedin.com/company/${data.linkedin.handle}` : undefined,
      twitterUrl: data.twitter?.handle ? `https://twitter.com/${data.twitter.handle}` : undefined,
      phone: data.phone,
    };
  } catch {
    return null;
  }
}

export async function enrichWithApollo(
  domain: string,
  apiKey: string
): Promise<{ email?: string; firstName?: string; lastName?: string; title?: string; phone?: string; description?: string } | null> {
  if (!apiKey || !domain) return null;
  try {
    // Search for the company first
    const orgRes = await axios.post(
      "https://api.apollo.io/v1/organizations/search",
      { q_organization_domains: domain, page: 1, per_page: 1 },
      { headers: { "Content-Type": "application/json", "x-api-key": apiKey }, timeout: 10000 }
    );
    const org = orgRes.data?.organizations?.[0];
    if (!org) return null;

    // Search for decision-maker contacts
    const contactRes = await axios.post(
      "https://api.apollo.io/v1/mixed_people/search",
      {
        q_organization_domains: domain,
        person_titles: ["ceo", "founder", "director", "head of sales", "vp sales", "hiring manager", "recruiter", "hr manager"],
        page: 1,
        per_page: 1,
      },
      { headers: { "Content-Type": "application/json", "x-api-key": apiKey }, timeout: 10000 }
    );
    const person = contactRes.data?.people?.[0];

    return {
      email: person?.email,
      firstName: person?.first_name,
      lastName: person?.last_name,
      title: person?.title,
      phone: person?.phone_numbers?.[0]?.sanitized_number || org.phone,
      description: org.short_description,
    };
  } catch {
    return null;
  }
}

export async function findPhoneViaGoogleMaps(
  companyName: string,
  apiKey: string
): Promise<string | null> {
  if (!apiKey || !companyName) return null;
  try {
    // Text search for the business
    const { data } = await axios.get(
      `https://maps.googleapis.com/maps/api/place/findplacefromtext/json?input=${encodeURIComponent(companyName)}&inputtype=textquery&fields=formatted_phone_number,international_phone_number&key=${apiKey}`,
      { timeout: 8000 }
    );
    const candidate = data.candidates?.[0];
    return candidate?.international_phone_number || candidate?.formatted_phone_number || null;
  } catch {
    return null;
  }
}
