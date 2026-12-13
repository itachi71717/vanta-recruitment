// Probe search providers for domain discovery.
import { fetchPage, decodeEntities } from "../../lib/leads";

(async () => {
  const qs = ['"Holbrook Heating" Camillus New York', '"Marvin" windows Duncanville Texas'];
  for (const q of qs) {
    const d = await fetchPage(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`);
    const dl = [...d.text.matchAll(/<a[^>]+class="result__a"[^>]+href="([^"]+)"/g)].map(m => {
      const h = decodeEntities(m[1]);
      const u = h.match(/uddg=([^&]+)/);
      return u ? decodeURIComponent(u[1]) : h;
    });
    console.log("ddg", d.status, dl.slice(0, 6));
    const y = await fetchPage(`https://search.yahoo.com/search?p=${encodeURIComponent(q)}&n=10`);
    const yl = [...y.text.matchAll(/\/RU=([^/]+)\/RK=/g)].map(m => decodeURIComponent(m[1]));
    console.log("yahoo", y.status, y.text.length, yl.slice(0, 6));
    const mj = await fetchPage(`https://www.mojeek.com/search?q=${encodeURIComponent(q)}`);
    const ml = [...mj.text.matchAll(/<a[^>]+class="ob"[^>]+href="([^"]+)"/g)].map(m => m[1]);
    console.log("mojeek", mj.status, mj.text.length, ml.slice(0, 6));
    const b = await fetchPage(`https://www.bing.com/search?q=${encodeURIComponent(q)}&setlang=en-US&cc=US`);
    const bl = [...b.text.matchAll(/<h2[^>]*><a[^>]+href="([^"]+)"/g)].map(m => {
      const h = decodeEntities(m[1]);
      const u = h.match(/[?&]u=a1([^&]+)/);
      if (u) {
        try {
          return Buffer.from(u[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
        } catch {}
      }
      return h;
    });
    console.log("bing", b.status, b.text.length, bl.slice(0, 6));
  }
})();
