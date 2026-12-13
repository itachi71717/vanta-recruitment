import { fetchPage, htmlToText } from "../../lib/leads";
(async () => {
  const [name, before] = process.argv.slice(2);
  const p = await fetchPage(`https://t.me/s/${name}${before ? "?before=" + before : ""}`);
  const blocks = p.text.split(/<div class="tgme_widget_message_wrap/).slice(1);
  for (const b of blocks.slice(-int(process.env.N || "6"))) {
    const id = (b.match(/data-post="([^"]+)"/) || [])[1];
    const tm = (b.match(/<time datetime="([^"]+)"/) || [])[1];
    const txt = (b.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/) || [])[1] || "";
    console.log("=====", id, tm);
    console.log(htmlToText(txt).slice(0, 900));
  }
  function int(s: string) { return parseInt(s, 10); }
})();
