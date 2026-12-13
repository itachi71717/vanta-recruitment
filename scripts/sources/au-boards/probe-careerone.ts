import { readFileSync } from "fs";
const html = readFileSync(process.argv[2], "utf8");
let flat = "";
for (const m of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) { try { flat += JSON.parse(m[1]); } catch {} }
// find job objects: locate '"job_title":' and expand to the enclosing {...}
function enclosing(s: string, idx: number): string | null {
  let depth = 0, start = -1;
  for (let i = idx; i >= 0; i--) { const ch = s[i]; if (ch === "}") depth++; else if (ch === "{") { if (depth === 0) { start = i; break; } depth--; } }
  if (start < 0) return null;
  depth = 0; let inStr = false;
  for (let i = start; i < s.length; i++) { const ch = s[i]; if (inStr) { if (ch === "\\") i++; else if (ch === '"') inStr = false; continue; } if (ch === '"') inStr = true; else if (ch === "{") depth++; else if (ch === "}") { depth--; if (depth === 0) return s.slice(start, i + 1); } }
  return null;
}
const seen = new Set<string>();
for (const m of flat.matchAll(/"job_title":"/g)) {
  const o = enclosing(flat, m.index!);
  if (!o) continue;
  try { const j = JSON.parse(o); if (seen.has(String(j.id))) continue; seen.add(String(j.id));
    console.log(j.id, "|", j.job_title, "|", j.company_name || j.advertiser_name || j.brand_name || j.company?.name, "|", j.apply_email, "|", j.apply_url?.slice?.(0,60), "|", Object.keys(j).filter(k => /company|brand|advert|desc|apply|phone|contact|url|source|partner/i.test(k)).join(","));
  } catch (e) { console.log("parse fail", o.slice(0, 100)); }
}
console.log("flat len", flat.length);
