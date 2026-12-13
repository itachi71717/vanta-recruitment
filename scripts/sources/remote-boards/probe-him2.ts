import { fetchJson, pickContacts, htmlToText } from "../../lib/leads";
(async () => {
  let n = 0, at = 0, em = 0, wa = 0, ph = 0, c = 0; const lens: number[] = [];
  for (const q of ["appointment setter", "cold calling", "telemarketing", "closer"]) {
    for (let off = 0; off < 100; off += 20) {
      const r = await fetchJson<any>(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(q)}&limit=20&offset=${off}`);
      for (const j of r.data?.jobs || []) {
        n++; const d = j.description || ""; lens.push(d.length);
        if (/@/.test(htmlToText(d))) at++;
        if (/e-?mail/i.test(d)) em++;
        if (/whats\s*app/i.test(d)) wa++;
        if (/\b(call|text|phone)\b[^.]{0,20}\d{3}/i.test(htmlToText(d))) ph++;
        const k = pickContacts(d, { fromJobPost: true });
        if (k.email || k.phone || k.whatsapp) { c++; console.log("  HIT", j.companyName, "|", j.title, "|", k.email || k.whatsapp || k.phone); }
      }
      await new Promise(r => setTimeout(r, 800));
    }
  }
  lens.sort((a, b) => a - b);
  console.log({ n, at, em, wa, ph, c, medianLen: lens[Math.floor(lens.length / 2)], maxLen: lens[lens.length - 1] });
})();
