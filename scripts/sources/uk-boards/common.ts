// Shared filters for UK board scrapers (agency detection, non-phone role exclusion, email sanity).
export const AGENCY_NAME_RE =
  /(recruit|resourcing|staffing|personnel|talent|selection|\bsearch\b|associates|consultancy|employment|\bappointments\b|\bpeople\b|careers|\bjobs\b|workforce|work force|\bhr\b|agency|headhunt|placement|\bstaff\b|manpower|adecco|randstad|pertemps|\bhays\b|^reed\b|blue arrow|brook street|office angels|kelly services|michael page|page group|robert half|gi group|staffline|hiring|temps\b|\btemp\b|\bjob\b|vacancies|interim|executive search)/i;

export const AGENCY_DESC_RE =
  /(our client|my client|on behalf of (?:our|a|the|an) (?:client|employer)|recruitment agency|employment agency|employment business|recruiting on behalf|acting as an? (?:employment|recruitment)|we are a recruitment|leading recruitment|specialist recruitment|recruitment specialist|recruitment partner|client of ours|for one of our clients|our valued client)/i;

export const AGENCY_DOMAIN_RE = /(recruit|resourcing|staffing|personnel|talent|workforce|appointments|employment|selection|headhunt|temps\.|jobs?\.|careers\.)/i;

// Always excluded: in-person / trade / manufacturing roles (incl. "CNC Setter" which matches the \bsetter\b rule).
const HARD_EXCLUDE_RE =
  /(door[\s-]*to[\s-]*door|canvass|field[\s-]*sales|face[\s-]*to[\s-]*face|\bcnc\b|operator|machin|\bpress\b|laser|tool[\s-]*setter|setter[\s/-]*operator|production|manufactur|fabricat|weld|assembl|driver|warehouse|forklift|\bhgv\b|picker|packer|retail|\bshop\b|store\b|showroom|in-store|cashier|checkout|mechanic|electrician|plumber|joiner|labourer|\bchef\b|kitchen|cleaner|\bcarer\b|nurse|teacher|tutor|barista|waiter|waitress|bar staff|security officer|delivery|hair|beauty|salon)/i;

// Excluded unless the title also clearly says phone/inside/remote work.
const SOFT_EXCLUDE_RE =
  /(merchandis|estate agent|lettings|negotiator|events? sales|promotions? staff|brand ambassador|street|\bkiosk\b|car sales|vehicle sales|motor|dealership|store manager|area manager|regional manager|territory|\bdirector\b|head of|engineer|technician|new homes|sales navigator|showhome|show home)/i;

export const PHONE_TITLE_RE =
  /(tele|phone|call|contact cent|inside sales|outbound|inbound|appointment|lead gen|\bsdr\b|\bbdr\b|sales development|business development (?:rep|exec|associate)|remote|home[\s-]*based|work from home|closer)/i;

export function isPhoneRole(title: string): boolean {
  const t = title || "";
  if (HARD_EXCLUDE_RE.test(t)) return false;
  if (/\bsetters?\b/i.test(t) && !/(appointment|appt|sales|lead|meeting|call)/i.test(t)) return false;
  if (PHONE_TITLE_RE.test(t)) return true;
  return !SOFT_EXCLUDE_RE.test(t);
}

export function isAgency(company: string, text = "", emailDomain = ""): boolean {
  if (AGENCY_NAME_RE.test(company || "")) return true;
  if (AGENCY_DESC_RE.test(text || "")) return true;
  if (emailDomain && AGENCY_DOMAIN_RE.test(emailDomain)) return true;
  return false;
}

// Guard against sentence run-ons such as "careers@top.training.This" being read as a ".this" TLD.
const GOOD_TLDS = new Set(
  ("com net org info biz io ai co app dev tech online site store shop agency group ltd limited plc london uk scot wales cymru " +
    "global world solutions services training academy energy finance financial insurance legal law media digital studio design " +
    "consulting marketing network systems software cloud email homes house care health money capital partners ventures travel " +
    "education school college university careers work works club life live today team center centre company business enterprises " +
    "international pro me tv us eu asia solar green eco build builders construction properties property estate realty " +
    "london co.uk org.uk ac.uk gov.uk nhs.uk ltd.uk plc.uk me.uk com.au net.au org.au co.nz ie ca support direct express " +
    "partners holdings ventures vip expert guru tools tips cc ws fm ly gg je im").split(/\s+/),
);
export function emailLooksValid(email: string | null): boolean {
  if (!email) return false;
  const dom = email.split("@")[1] || "";
  const tld = dom.split(".").pop() || "";
  if (tld.length === 2) return true;
  return GOOD_TLDS.has(tld);
}
