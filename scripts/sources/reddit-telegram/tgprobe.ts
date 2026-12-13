import { fetchPage, sleep, htmlToText, pickContacts } from "../../lib/leads";
(async () => {
  const names = process.argv.slice(2);
  for (const n of names) {
    const p = await fetchPage(`https://t.me/s/${n}`);
    const title = ((p.text.match(/<meta property="og:title" content="([^"]*)"/) || [])[1] || "").slice(0, 60);
    const desc = ((p.text.match(/<meta property="og:description" content="([^"]*)"/) || [])[1] || "").slice(0, 80).replace(/\s+/g, " ");
    const msgs = [...p.text.matchAll(/data-post="([^"]+)"/g)].map(m => m[1]);
    const isPreview = msgs.length > 0;
    const dates = [...p.text.matchAll(/<time datetime="([^"]+)"/g)].map(m => m[1]);
    const emails = new Set((htmlToText(p.text).match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) || []).map(e => e.toLowerCase()));
    const wa = (p.text.match(/wa\.me\/\d+|whatsapp/gi) || []).length;
    const lastId = msgs.length ? msgs[msgs.length - 1] : "";
    console.log(`${p.status} ${n.padEnd(24)} preview=${isPreview} msgs=${msgs.length} last=${lastId} date=${dates[dates.length - 1] || ""} emails=${emails.size} wa=${wa} | ${title} | ${desc}`);
    await sleep(700);
  }
})();
