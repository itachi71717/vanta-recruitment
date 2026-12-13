// Probe alternative domain-discovery endpoints.
import { fetchPage, fetchJson } from "../../lib/leads";

(async () => {
  for (const n of ["marvin", "holbrook heating", "stripe"]) {
    const cb = await fetchJson<any>(`https://autocomplete.clearbit.com/v1/companies/suggest?query=${encodeURIComponent(n)}`);
    console.log("clearbit", n, cb.status, JSON.stringify(cb.data)?.slice(0, 200));
  }
  const q = '"Air Shield Heating & Cooling" Texas';
  const lite = await fetchPage(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(q)}`);
  console.log("ddg-lite GET", lite.status, lite.text.length, (lite.text.match(/result-link/g) || []).length);
  const html = await fetchPage(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`);
  console.log("ddg-html GET", html.status, html.text.length, (html.text.match(/result__a/g) || []).length);
  const post = await fetchPage(`https://html.duckduckgo.com/html/`, {
    method: "POST",
    body: `q=${encodeURIComponent(q)}&b=`,
    headers: { "Content-Type": "application/x-www-form-urlencoded", Referer: "https://html.duckduckgo.com/" },
  });
  console.log("ddg-html POST", post.status, post.text.length, (post.text.match(/result__a/g) || []).length);
  const brave = await fetchPage(`https://search.brave.com/search?q=${encodeURIComponent(q)}`);
  console.log("brave", brave.status, brave.text.length, (brave.text.match(/class="snippet/g) || []).length);
  const ecosia = await fetchPage(`https://www.ecosia.org/search?q=${encodeURIComponent(q)}`);
  console.log("ecosia", ecosia.status, ecosia.text.length);
  const sp = await fetchPage(`https://www.startpage.com/sp/search?query=${encodeURIComponent(q)}`);
  console.log("startpage", sp.status, sp.text.length, (sp.text.match(/result-link|w-gl__result-url/g) || []).length);
  const mj = await fetchPage(`https://www.mojeek.com/search?q=${encodeURIComponent(q)}`);
  console.log("mojeek", mj.status, mj.text.length, mj.text.slice(0, 300).replace(/\s+/g, " "));
})();
