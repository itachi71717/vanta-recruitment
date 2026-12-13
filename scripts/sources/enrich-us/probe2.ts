// Probe: dump an Adzuna land/details page to inspect for the original posting link.
import { fetchPage } from "../../lib/leads";
import * as fs from "fs";

(async () => {
  const url = process.argv[2];
  const out = process.argv[3];
  const p = await fetchPage(url, { headers: { Referer: "https://www.adzuna.com/" } });
  console.log(p.status, p.url, p.text.length);
  fs.writeFileSync(out, p.text);
})();
