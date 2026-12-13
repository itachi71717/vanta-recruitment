// Discover Greenhouse / Lever / Ashby board slugs from the Common Crawl CDX index (free, public).
// Resumable: progress + slugs are cached in scripts/sources/ats-major/slugs.json
import * as fs from "fs";
import { fetchPage, sleep } from "../../lib/leads";

const FILE = "scripts/sources/ats-major/slugs.json";
type Store = { done: Record<string, number>; slugs: Record<string, Record<string, number>>; pages: Record<string, number> };
let store: Store = { done: {}, slugs: {}, pages: {} };
try { store = { ...store, ...JSON.parse(fs.readFileSync(FILE, "utf8")) }; } catch {}
const save = () => fs.writeFileSync(FILE, JSON.stringify(store));

// [platform, crawl, url pattern]
const JOBS: [string, string, string][] = [];
const recent = ["CC-MAIN-2026-47", "CC-MAIN-2026-43", "CC-MAIN-2026-39"];
for (const c of recent) {
  JOBS.push(["greenhouse", c, "job-boards.greenhouse.io/*"]);
  JOBS.push(["greenhouse", c, "boards.greenhouse.io/*"]);
  JOBS.push(["ashby", c, "jobs.ashbyhq.com/*"]);
  JOBS.push(["lever", c, "jobs.lever.co/*"]);
}
for (const c of ["CC-MAIN-2026-47", "CC-MAIN-2026-43"]) {
  JOBS.push(["greenhouse_eu", c, "job-boards.eu.greenhouse.io/*"]);
  JOBS.push(["greenhouse_eu", c, "boards.eu.greenhouse.io/*"]);
}
// Lever blocks recent crawls; mid-2025 crawls still have good coverage.
for (const c of ["CC-MAIN-2025-30", "CC-MAIN-2025-26", "CC-MAIN-2025-33"]) {
  JOBS.push(["lever", c, "jobs.lever.co/*"]);
  JOBS.push(["lever_eu", c, "jobs.eu.lever.co/*"]);
}
const only = process.argv[2]; // optional platform filter

const BAD = new Set(["", "embed", "robots.txt", "favicon.ico", "v1", "assets", "static", "sitemap.xml", "jobs", "api", "_next",
  "careers", "job_app", "job_board", "includes", "images", "css", "js", "users", "signin", "login", "404", "500", "error", "search"]);

function slugOf(platform: string, u: string): string | null {
  let url: URL;
  try { url = new URL(u); } catch { return null; }
  const forP = url.searchParams.get("for");
  if (platform.startsWith("greenhouse") && forP) return forP.toLowerCase();
  const seg = url.pathname.split("/").filter(Boolean)[0] || "";
  let s = seg;
  try { s = decodeURIComponent(seg); } catch {}
  s = s.trim();
  if (BAD.has(s.toLowerCase()) || s.length > 80 || /\.(txt|xml|ico|png|js|css)$/i.test(s)) return null;
  return platform === "ashby" ? s : s.toLowerCase();
}

async function get(url: string): Promise<string | null> {
  for (let i = 0; i < 6; i++) {
    const p = await fetchPage(url, { timeoutMs: 120000, headers: { "User-Agent": "cdx-slug-client/1.0", Accept: "*/*" } });
    if (p.ok) return p.text;
    console.log(`   http ${p.status} ${p.error || ""} (try ${i + 1})`);
    await sleep(p.status === 429 || p.status === 503 ? 15000 * (i + 1) : 5000 * (i + 1));
  }
  return null;
}

async function main() {
  const t0 = Date.now();
  for (const [platform, crawl, pat] of JOBS) {
    if (only && platform !== only) continue;
    if (Date.now() - t0 > 500_000) break;
    const key = `${crawl}|${pat}`;
    const base = `https://index.commoncrawl.org/${crawl}-index?url=${encodeURIComponent(pat)}&output=json&fl=url`;
    if (store.pages[key] === undefined) {
      const t = await get(base + "&showNumPages=true");
      try { store.pages[key] = JSON.parse(t || "").pages; } catch { console.log("no page count", key, (t || "").slice(0, 100)); continue; }
      save();
    }
    const n = store.pages[key];
    store.slugs[platform] ||= {};
    for (let p = store.done[key] || 0; p < n; p++) {
      if (Date.now() - t0 > 500_000) break;
      const txt = await get(`${base}&page=${p}`);
      if (txt == null) { console.log("  give up", key, p); break; }
      let added = 0;
      for (const line of txt.split("\n")) {
        if (!line.trim()) continue;
        let u = "";
        try { u = JSON.parse(line).url; } catch { continue; }
        const s = slugOf(platform, u);
        if (!s) continue;
        if (!store.slugs[platform][s]) added++;
        store.slugs[platform][s] = (store.slugs[platform][s] || 0) + 1;
      }
      store.done[key] = p + 1;
      save();
      console.log(`${key} page ${p + 1}/${n}: +${added} new (${platform} total ${Object.keys(store.slugs[platform]).length})`);
      await sleep(800);
    }
  }
  for (const [k, v] of Object.entries(store.slugs)) console.log(k, Object.keys(v).length);
}
main();
