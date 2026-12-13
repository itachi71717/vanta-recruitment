// Read-only: probe posting pages per source (status, size, expiry markers, target email presence).
import fs from "fs";
import { fetchPage, findEmails, htmlToText } from "../../lib/leads";
const base: any[] = JSON.parse(fs.readFileSync("scripts/sources/audit-old/old-with-email.json", "utf8"));
const picks = ["Ceros", "Upstart", "Samsara", "Windhoff Group", "Getyourguide", "Rubrik Job Board", "Lamar Advertising Company", "Yelp", "Brandwatch", "Influx", "Mitre Media", "Commvault"];
(async () => {
  for (const name of picks) {
    const b = base.find(r => r.name === name);
    if (!b) { console.log("missing", name); continue; }
    const url = b.sourceUrl || b.jobs[0]?.sourceUrl;
    const t0 = Date.now();
    const p = await fetchPage(url.replace(/&amp;/g, "&"), { timeoutMs: 25000 });
    const text = htmlToText(p.text);
    const emails = findEmails(p.text).map(h => h.value);
    const exp = (text.match(/.{0,60}(no longer (?:available|active|accepting)|has expired|expired|has been filled|is closed|not found|404).{0,60}/i) || [""])[0];
    console.log(`${name} | ${p.status} ${p.error || ""} ${Date.now() - t0}ms | final=${p.url.slice(0, 110)} | html=${p.text.length} text=${text.length} | target=${b.email} found=${emails.includes(b.email.toLowerCase())} | emails=${emails.slice(0, 6).join(",")} | exp="${exp.replace(/\s+/g, " ").slice(0, 140)}" | title="${(p.text.match(/<title[^>]*>([^<]*)/i) || [, ""])[1].slice(0, 80)}"`);
  }
})();
