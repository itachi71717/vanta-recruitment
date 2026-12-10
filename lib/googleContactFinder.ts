// Finds real hiring contacts by scraping Google search results
// Searches for the specific person at a company who is hiring
// No API key needed — reads public search results

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml",
  "Accept-Language": "en-US,en;q=0.9",
  "Accept-Encoding": "gzip, deflate, br",
};

async function googleSearch(query: string): Promise<string> {
  try {
    const url = `https://www.google.com/search?q=${encodeURIComponent(query)}&num=10&hl=en`;
    const r = await fetch(url, {
      headers: HEADERS,
      signal: AbortSignal.timeout(8000),
      redirect: "follow",
    });
    if (!r.ok) return "";
    return await r.text();
  } catch { return ""; }
}

function parseGoogleResults(html: string): Array<{ title: string; url: string; snippet: string }> {
  const results: Array<{ title: string; url: string; snippet: string }> = [];

  // Extract result snippets — Google's HTML structure
  const snippetRe = /<div[^>]*class="[^"]*(?:VwiC3b|s3v9rd|yXK7lf|MUxGbd)[^"]*"[^>]*>([\s\S]*?)<\/div>/g;
  const titleRe = /<h3[^>]*>([\s\S]*?)<\/h3>/g;
  const urlRe = /href="(https?:\/\/[^"&]+)"/g;

  const snippets: string[] = [];
  let m;
  snippetRe.lastIndex = 0;
  while ((m = snippetRe.exec(html)) !== null && snippets.length < 15) {
    const text = m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (text.length > 20) snippets.push(text);
  }

  const urls: string[] = [];
  urlRe.lastIndex = 0;
  while ((m = urlRe.exec(html)) !== null && urls.length < 15) {
    const url = m[1];
    if (!url.includes("google") && !url.includes("youtube")) urls.push(url);
  }

  const texts = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  for (let i = 0; i < Math.min(snippets.length, 8); i++) {
    results.push({ title: "", url: urls[i] || "", snippet: snippets[i] });
  }

  // Also add the full stripped text for email/name extraction
  if (results.length === 0) {
    results.push({ title: "", url: "", snippet: texts.slice(0, 5000) });
  }

  return results;
}

function extractEmailsFromText(text: string): string[] {
  const emails: string[] = [];
  const matches = text.match(/\b[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}\b/g) || [];
  const junk = ["example.com","yoursite.com","domain.com","noreply","no-reply","test@","user@"];
  for (const e of matches) {
    if (!junk.some(j => e.toLowerCase().includes(j))) emails.push(e.toLowerCase());
  }
  return [...new Set(emails)];
}

// JS/code keywords that look like names but aren't
const CODE_WORDS = new Set([
  "Error","TypeError","ReferenceError","SyntaxError","RangeError",
  "Object","Array","Function","String","Number","Boolean","Symbol","BigInt",
  "Promise","Symbol","Iterator","Generator","Proxy","Reflect","Math","Json",
  "Window","Document","Element","Event","Node","Text","Comment","Range",
  "Return","Throw","Catch","Finally","Switch","Default","Export","Import",
  "Const","Class","Async","Await","Yield","Static","Super","Extend",
  "Undefined","Null","True","False","This","Void","Typeof","Instanceof",
  "New","Delete","In","Of","For","While","Do","If","Else","Try","Let","Var",
  "And","Or","Not","With","Debug","Console","Logger","Module","Require",
  "Http","Https","Url","Uri","Path","File","Dir","App","Api","Sdk","Lib",
  "Config","Plugin","Webpack","Babel","React","Angular","Vue","Next","Node",
  "Current","State","Props","Context","Effect","Render","Mount","Update",
  // Marketing/website text that matches name pattern
  "Now","Available","Click","Here","Learn","More","Read","View","Get","Try",
  "Start","Sign","Log","Join","Find","Contact","Apply","Submit","Share",
  "Follow","Like","Subscribe","Download","Upload","Search","Browse","Show",
  "Hide","Open","Close","Save","Edit","Delete","Cancel","Done","Back","Next",
  "Previous","Home","About","Blog","News","Press","Legal","Terms","Privacy",
  "Cookie","Policy","Site","Page","Link","Image","Video","Audio","Content",
  "Free","Pro","Plus","Enterprise","Business","Personal","Team","Plan",
  "Price","Cost","Get","Buy","Order","Request","Book","Schedule","Demo",
  "Trial","Login","Signup","Register","Forgot","Reset","Change","Update",
  "Review","Rating","Comment","Reply","Post","Article","Section","Category",
  "Tag","Label","Type","Version","Release","Launch","Update","Notice",
]);

function isLikelyRealName(name: string, companyName: string): boolean {
  if (!name || name.length < 4 || name.length > 45) return false;
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2 || parts.length > 3) return false;
  // Each word must start with uppercase letter followed by lowercase
  for (const p of parts) {
    if (!/^[A-Z][a-z]{1,}$/.test(p)) return false;
    if (CODE_WORDS.has(p)) return false;
  }
  // Shouldn't be part of the company name
  const companyFirst = companyName.toLowerCase().split(/\s+/)[0];
  if (name.toLowerCase().includes(companyFirst) && companyFirst.length > 3) return false;
  return true;
}

function extractNamesFromText(text: string, companyName: string): Array<{ name: string; context: string }> {
  const names: Array<{ name: string; context: string }> = [];
  const keywords = ["recruiter","hiring manager","talent acquisition","head of people","hr director","hr manager","ceo","founder","vp people","vp talent","people ops"];

  for (const kw of keywords) {
    const re = new RegExp(`([A-Z][a-z]+ (?:[A-Z][a-z]+ )?[A-Z][a-z]+)[^.]{0,60}${kw}|${kw}[^.]{0,60}([A-Z][a-z]+ (?:[A-Z][a-z]+ )?[A-Z][a-z]+)`, "gi");
    let m;
    while ((m = re.exec(text)) !== null) {
      const name = (m[1] || m[2] || "").trim();
      if (isLikelyRealName(name, companyName)) {
        names.push({ name, context: kw });
      }
    }
  }

  const seen = new Set<string>();
  return names.filter(n => { if (seen.has(n.name)) return false; seen.add(n.name); return true; }).slice(0, 5);
}

export interface FoundContact {
  name: string | null;
  title: string | null;
  email: string | null;
  linkedinUrl: string | null;
  source: string;
  confidence: "high" | "medium" | "low";
}

export async function findHiringContactViaGoogle(companyName: string, domain: string): Promise<FoundContact[]> {
  const contacts: FoundContact[] = [];

  // Search strategies — from most to least specific
  const searches = [
    `"${companyName}" recruiter email hiring contact`,
    `"${companyName}" "talent acquisition" OR "hr manager" email`,
    `site:linkedin.com/in "${companyName}" recruiter OR "talent acquisition" OR "hr"`,
    `"${domain}" recruiter OR "head of people" OR "hr director" email`,
  ];

  // Run first 2 searches in parallel (rate limit: don't hammer Google)
  const [r1, r2] = await Promise.allSettled([
    googleSearch(searches[0]),
    googleSearch(searches[1]),
  ]);

  const combinedText = [
    r1.status === "fulfilled" ? r1.value : "",
    r2.status === "fulfilled" ? r2.value : "",
  ].join(" ");

  // Extract emails from search results
  const emails = extractEmailsFromText(combinedText);
  const names = extractNamesFromText(combinedText.replace(/<[^>]+>/g, " "), companyName);

  // Extract LinkedIn URLs from search results (public profiles)
  const liUrls = [...combinedText.matchAll(/https?:\/\/(?:www\.)?linkedin\.com\/in\/([a-zA-Z0-9\-_.]+)/g)]
    .map(m => `https://www.linkedin.com/in/${m[1]}`)
    .slice(0, 3);

  // Build contacts from what we found
  for (const email of emails.slice(0, 3)) {
    contacts.push({
      name: null,
      title: null,
      email,
      linkedinUrl: liUrls[0] || null,
      source: "Google Search",
      confidence: "medium",
    });
  }

  for (const { name, context } of names) {
    const firstName = name.split(" ")[0].toLowerCase();
    const lastName = name.split(" ").pop()!.toLowerCase();

    // Only guess emails if we have a real domain
    const matchedEmail = emails.find(e => e.includes(firstName));
    const guessedEmail = domain
      ? (`${firstName}.${lastName}@${domain}`)
      : null;

    contacts.push({
      name,
      title: context,
      email: matchedEmail || guessedEmail,
      linkedinUrl: liUrls.shift() || null,
      source: "Google Search",
      confidence: matchedEmail ? "high" : (guessedEmail ? "low" : "low"),
    });
  }

  // LinkedIn-specific search
  if (liUrls.length > 0 && contacts.length < 2) {
    const r3 = await googleSearch(searches[2]);
    const liText = r3.replace(/<[^>]+>/g, " ");
    const liNames = extractNamesFromText(liText, companyName);
    const newLiUrls = [...r3.matchAll(/https?:\/\/(?:www\.)?linkedin\.com\/in\/([a-zA-Z0-9\-_.]+)/g)]
      .map(m => ({ url: `https://www.linkedin.com/in/${m[1]}`, slug: m[1] }))
      .slice(0, 5);

    for (let i = 0; i < Math.min(liNames.length, newLiUrls.length); i++) {
      const { name, context } = liNames[i];
      if (!isLikelyRealName(name, companyName)) continue;
      const firstName = name.split(" ")[0].toLowerCase();
      const lastName = name.split(" ").pop()!.toLowerCase();
      contacts.push({
        name,
        title: context,
        email: domain ? `${firstName}.${lastName}@${domain}` : null,
        linkedinUrl: newLiUrls[i].url,
        source: "LinkedIn (via Google)",
        confidence: "medium",
      });
    }
  }

  return contacts.slice(0, 5);
}

// Search for the email format used at a company (e.g. firstname.lastname@company.com)
export async function findEmailFormat(domain: string): Promise<string | null> {
  const html = await googleSearch(`email format "@${domain}" site:hunter.io OR site:rocketreach.co OR site:clearbit.com`);

  // Try to extract email pattern from results
  const patterns = [
    /\{first\}\.\{last\}@/i,
    /\{first\}\{last\}@/i,
    /\{f\}\{last\}@/i,
    /first\.last@/i,
    /firstlast@/i,
  ];

  const stripped = html.replace(/<[^>]+>/g, " ");
  for (const p of patterns) {
    if (p.test(stripped)) return p.source.replace(/\\{|\\}/g, "").replace(/@$/, "").replace(/\\/g, "");
  }

  // Try to infer from known emails at that domain
  const knownEmails = extractEmailsFromText(stripped).filter(e => e.endsWith(`@${domain}`));
  if (knownEmails.length >= 2) {
    // Analyze pattern
    const locals = knownEmails.map(e => e.split("@")[0]);
    const hasFirstLast = locals.some(l => l.includes("."));
    return hasFirstLast ? "firstname.lastname" : "firstnamelastname";
  }

  return null;
}
