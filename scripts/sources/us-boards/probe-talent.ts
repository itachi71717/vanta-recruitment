import { fetchPage, htmlToText, pickContacts } from "../../lib/leads";
import * as fs from "fs";
async function main() {
  const t = await fetchPage("https://www.talent.com/jobs?k=telemarketer&l=United+States");
  const links = [...new Set([...t.text.matchAll(/href="(\/view\?id=[^"]+)"/g)].map(m => m[1]))];
  const d = await fetchPage("https://www.talent.com" + links[0].replace(/&amp;/g, "&"));
  fs.writeFileSync("C:/Users/Admin/AppData/Local/Temp/claude/s/843169364622/scratchpad/talent-view.html", d.text);
  const scripts = [...d.text.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)].map(m => [m[1].slice(0, 80), m[2].length, m[2].slice(0, 100)]);
  console.log(scripts.filter(s => (s[1] as number) > 500).map(s => JSON.stringify(s)).join("\n"));
  const i = d.text.indexOf("Job description");
  console.log("jd idx", i, htmlToText(d.text.slice(i, i + 3000)).slice(0, 800));
}
main();
