// Probe SA job boards: HTTP status, size, and whether contacts appear.
import { fetchPage, htmlToText, pickContacts, sleep } from "../../lib/leads";

const urls = process.argv.slice(2).length
  ? process.argv.slice(2)
  : [
      "https://www.gumtree.co.za/s-jobs/v1c8p1?q=cold+caller",
      "https://www.careers24.com/jobs/kw-cold-caller/",
      "https://www.pnet.co.za/jobs/cold-caller",
      "https://www.careerjunction.co.za/jobs/results?keywords=cold+caller",
      "https://www.jobmail.co.za/jobs/cold-caller",
      "https://za.indeed.com/jobs?q=cold+caller",
      "https://www.jobplacements.com/Jobs/search?q=cold+caller",
      "https://www.executiveplacements.com/Jobs/search?q=cold+caller",
      "https://www.junkmail.co.za/jobs?q=cold+caller",
      "https://www.jobvine.co.za/jobs/?keywords=cold+caller",
    ];

(async () => {
  for (const u of urls) {
    const p = await fetchPage(u);
    const t = htmlToText(p.text);
    const c = pickContacts(p.text, { fromJobPost: true, countryHint: "ZA" });
    const title = (p.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]?.trim().slice(0, 100);
    console.log(
      `${p.status} ${p.text.length}b final=${p.url} title="${title}" cf=${/cf-chl|challenge-platform|Just a moment/i.test(p.text)} email=${c.email} wa=${c.whatsapp} ph=${c.phone} err=${p.error || ""}`,
    );
    console.log("   text:", t.slice(0, 300).replace(/\n/g, " | "));
    await sleep(500);
  }
})();
