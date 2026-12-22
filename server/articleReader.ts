// Full-article reader for the Amharic page "ጻፍ" and the English page "Write".
// Memory-safe: streamed download with a byte cap + timeout; correct charset decoding (Amharic UTF-8);
// several extraction strategies (JSON-LD articleBody, semantic article containers, <article>, paragraph density).
// Mizan Desk keeps its own reader (server/desk.ts) — untouched.

const UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const HEADERS: Record<string, string> = {
  "User-Agent": UA, Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "am-ET,am;q=0.9,en-US;q=0.8,en;q=0.7", "Cache-Control": "no-cache",
};
const MAX_BYTES = 2_500_000, TIMEOUT_MS = 22_000, MAX_TEXT = 30_000;

export type ReadResult = { url: string; text: string; words: number; method: string; status: "ok" | "short" | "failed"; error?: string };
export const wordCount = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0);

// ---------------------------------------------------------------- entities / text
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»" };
export const decodeEntities = (s: string) => s
  .replace(/&#(\d+);/g, (_m, d) => { try { return String.fromCodePoint(Number(d)); } catch { return " "; } })
  .replace(/&#x([0-9a-f]+);/gi, (_m, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return " "; } })
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
const strip = (h: string) => decodeEntities(decodeEntities(h.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " "))).replace(/[\u200b\u00a0]/g, " ").replace(/\s+/g, " ").trim();
const BOILER = /^(#[^\s#]+\s*)+$|^(advertisement|ማስታወቂያ|share( this)?|ያጋሩ|related( posts| articles)?|ተዛማጅ|read more|ተጨማሪ ያንብቡ|subscribe|follow us|ይከተሉን|tags?:|categories?:)\b|cookie|newsletter|all rights reserved|©|click here|download (the|our) app|telegram ቻናላችንን|ፌስቡክ ገጻችንን|ዩቲዩብ ቻናላችንን|join our|sign up|log ?in to/i;

// ---------------------------------------------------------------- fetching
async function fetchHtml(url: string): Promise<{ html: string; url: string }> {
  const r = await fetch(url, { headers: HEADERS, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const ct = r.headers.get("content-type") || "";
  if (ct && !/html|xml|text/i.test(ct)) throw new Error(`not a page (${ct.split(";")[0]})`);
  const len = Number(r.headers.get("content-length") || 0); if (len > MAX_BYTES * 2) throw new Error("page too large");
  // stream with a hard byte cap so one huge page can never fill the server's memory
  const chunks: Uint8Array[] = []; let got = 0;
  const reader = r.body?.getReader();
  if (reader) {
    for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; if (got >= MAX_BYTES) { try { await reader.cancel(); } catch { /* closed */ } break; } }
  }
  const buf = new Uint8Array(got); let o = 0; for (const c of chunks) { buf.set(c.subarray(0, Math.min(c.length, got - o)), o); o += c.length; if (o >= got) break; }
  // charset: header → <meta charset> → UTF-8 (Ethiopian sites are UTF-8; a wrong guess garbles Amharic)
  let cs = (ct.match(/charset=([\w-]+)/i)?.[1] || "").toLowerCase();
  if (!cs) { const head = new TextDecoder("latin1").decode(buf.subarray(0, 4096)); cs = (head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] || "utf-8").toLowerCase(); }
  let html: string; try { html = new TextDecoder(cs, { fatal: false }).decode(buf); } catch { html = new TextDecoder("utf-8").decode(buf); }
  return { html, url: r.url || url };
}

// ---------------------------------------------------------------- Google News link → publisher URL
export const gnTrace: string[] = [];
const trace = (m: string) => { gnTrace.push(`${new Date().toISOString().slice(11, 19)} ${m}`); if (gnTrace.length > 20) gnTrace.shift(); };
let gnBlockedUntil = 0; // Google answered 429: stop asking for a while (asking again only extends the block)
export async function resolveGoogleNews(u: string): Promise<string> {
  if (!/news\.google\.com\/(rss\/)?articles\//.test(u)) return u;
  if (Date.now() < gnBlockedUntil && !/^CBMi.{0,6}aHR0/.test(u.split("/articles/")[1] || "")) { /* old-style ids decode offline below */ }
  const id = u.split("/articles/")[1].split(/[?#]/)[0];
  try {
    const raw = Buffer.from(id.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("latin1");
    const m = raw.match(/https?:\/\/[\x21-\x7e]+/); if (m && !m[0].includes("news.google.")) return m[0].replace(/[\x00-\x20"]+.*$/, "");
  } catch { /* new-style id */ }
  if (Date.now() < gnBlockedUntil) return u;
  try {
    const pr = await fetch(`https://news.google.com/articles/${id}`, { headers: HEADERS, signal: AbortSignal.timeout(12_000) });
    const page = await pr.text();
    const sg = page.match(/data-n-a-sg="([^"]+)"/)?.[1], ts = page.match(/data-n-a-ts="([^"]+)"/)?.[1];
    if (pr.status === 429 || /google\.com\/sorry/.test(pr.url)) gnBlockedUntil = Date.now() + 30 * 60_000;
    if (!sg || !ts) { trace(`article page ${pr.status} ${pr.url.slice(0, 60)} len=${page.length} no sg/ts: ${page.replace(/\s+/g, " ").slice(0, 160)}`); return u; }
    const req = [[["Fbv4je", `["garturlreq",[["X","X",["X","X"],null,null,1,1,"US:en",null,1,null,null,null,null,null,0,1],"X","X",1,[1,1,1],1,1,null,0,0,null,0],"${id}",${ts},"${sg}"]`, null, "generic"]]];
    const r = await fetch("https://news.google.com/_/DotsSplashUi/data/batchexecute", { method: "POST", headers: { ...HEADERS, "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" }, body: `f.req=${encodeURIComponent(JSON.stringify(req))}`, signal: AbortSignal.timeout(12_000) });
    for (const line of (await r.text()).split("\n")) {
      if (!line.startsWith("[")) continue;
      try { const inner = JSON.parse(JSON.parse(line)[0][2]); if (typeof inner?.[1] === "string" && inner[1].startsWith("http")) return inner[1]; } catch { /* next */ }
    }
    trace(`batchexecute ${r.status}: no URL in reply`);
  } catch (e: any) { trace(`error ${String(e?.message || e).slice(0, 120)}`); }
  return u;
}

// ---------------------------------------------------------------- extraction strategies
function jsonLdBody(html: string): string {
  let best = "";
  for (const m of Array.from(html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi))) {
    try {
      const walk = (o: any): void => { if (!o || typeof o !== "object") return; if (typeof o.articleBody === "string" && o.articleBody.length > best.length) best = o.articleBody; for (const v of Object.values(o)) walk(v); };
      walk(JSON.parse(m[1].trim().replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, "")));
    } catch { /* bad JSON-LD */ }
  }
  return best ? strip(best.replace(/\r?\n+/g, "\n\n")) : "";
}
/** the element starting at `start` (an opening tag) with its balanced closing tag */
function balanced(html: string, start: number): string {
  const tag = html.slice(start).match(/^<([a-z0-9]+)/i)?.[1]?.toLowerCase(); if (!tag) return "";
  const rx = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi"); rx.lastIndex = start; let depth = 0, m: RegExpExecArray | null;
  while ((m = rx.exec(html))) { if (m[1]) { depth--; if (depth === 0) return html.slice(start, rx.lastIndex); } else if (!m[0].endsWith("/>")) depth++; if (rx.lastIndex - start > 1_500_000) break; }
  return html.slice(start, start + 200_000);
}
const CONTAINERS = [
  /<[a-z]+[^>]+itemprop=["']articleBody["'][^>]*>/gi,
  /<[a-z]+[^>]+class=["'][^"']*\b(entry-content|td-post-content|tdb-block-inner|post-content|single-post-content|article-content|article-body|article__body|articleBody|story-body|story-content|news-content|news-body|field--name-body|field-name-body|content-body|post-body|single-content|the-content|blog-content|detail-content|journal-content-article|asset-content)\b[^"']*["'][^>]*>/gi,
  /<[a-z]+[^>]+id=["'](article-body|articleBody|story-body|content-body|post-content|main-content)["'][^>]*>/gi,
  /<article\b[^>]*>/gi,
];
function paragraphs(block: string): string[] {
  const clean = block.replace(/<(script|style|noscript|svg|nav|footer|header|aside|form|figure|figcaption|button|iframe|blockquote class=["']twitter)[\s\S]*?<\/\1>/gi, " ");
  const out: string[] = [];
  for (const m of Array.from(clean.matchAll(/<(p|h2|h3|li)\b[^>]*>([\s\S]*?)<\/\1>/gi))) {
    const t = strip(m[2]); if (!t) continue;
    const isHead = m[1].toLowerCase() !== "p" && m[1].toLowerCase() !== "li";
    if (BOILER.test(t)) continue;
    if (m[1].toLowerCase() === "li" && t.length < 60) continue;
    if (!isHead && t.length < 25) continue;
    out.push(t);
  }
  return Array.from(new Set(out));
}
/** text blocks of a container whose paragraphs are <div>s / <br> lines instead of <p> (e.g. text pasted from Facebook) */
function blockText(block: string): string[] {
  const clean = block.replace(/<(script|style|noscript|svg|nav|footer|header|aside|form|figure|figcaption|button|iframe|ins)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<div[^>]+class=["'][^"']*(share|related|tags|author|meta|comment|social|ads?|banner|newsletter)[^"']*["'][\s\S]*?<\/div>/gi, " ");
  return Array.from(new Set(clean.split(/<\/(?:p|div|li|h[1-6]|blockquote|section|td)>|<br\s*\/?>/i).map(strip).filter((t) => t.length >= 25 && !BOILER.test(t))));
}
function bestContainer(html: string): string {
  let best = "";
  for (const rx of CONTAINERS) {
    for (const m of Array.from(html.matchAll(rx))) {
      const el = balanced(html, m.index || 0);
      const ps = paragraphs(el).join("\n\n"), bl = blockText(el).join("\n\n");
      const txt = wordCount(bl) > wordCount(ps) * 1.3 ? bl : ps;
      if (wordCount(txt) > wordCount(best)) best = txt;
    }
    if (wordCount(best) >= 120) break; // the most specific selector wins once it has real text
  }
  return best;
}
/** the largest run of ADJACENT <p> paragraphs — article bodies are contiguous, sidebars/related lists are not */
function densest(html: string): string {
  const body = html.replace(/<(script|style|noscript|svg|nav|footer|header|aside|form|figure|iframe)[\s\S]*?<\/\1>/gi, " ");
  const ps = Array.from(body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)).map((m) => ({ at: m.index || 0, end: (m.index || 0) + m[0].length, t: strip(m[1]) }))
    .filter((x) => x.t.length >= 25 && !BOILER.test(x.t));
  let best: string[] = [], cur: string[] = [], last = -1;
  const flush = () => { if (wordCount(cur.join(" ")) > wordCount(best.join(" "))) best = cur; cur = []; };
  for (const x of ps) {
    const gap = last < 0 ? 0 : body.slice(last, x.at).replace(/<\/?(div|span|strong|b|em|i|a|br|section)\b[^>]*>/gi, "").replace(/\s+/g, "").length;
    if (last >= 0 && gap > 400) flush(); // something other than text sits between them → a new block
    cur.push(x.t); last = x.end;
  }
  flush();
  return Array.from(new Set(best)).join("\n\n");
}
/** debug: which containers hold how much text (to tune selectors for a site) */
export function containerReport(html: string) {
  const out: { tag: string; words: number; start: string }[] = [];
  for (const m of Array.from(html.matchAll(/<(div|section|article|main)\b[^>]*(class|id)=["']([^"']*(content|post|article|entry|body|text|story|news|detail|main|single)[^"']*)["'][^>]*>/gi)).slice(0, 150)) {
    const txt = paragraphs(balanced(html, m.index || 0)).join(" ");
    out.push({ tag: `${m[1]}.${m[3].slice(0, 70)}`, words: wordCount(txt), start: txt.slice(0, 80) });
  }
  return out.sort((a, b) => b.words - a.words).slice(0, 12);
}
export async function fetchPage(url: string) { return fetchHtml(await resolveGoogleNews(url)); }

/** read one article page; `rssText` (full RSS content:encoded) is used when it beats the page */
export async function readArticle(url: string, rssText = ""): Promise<ReadResult> {
  let final = url;
  try {
    final = await resolveGoogleNews(url);
    if (/news\.google\.com/.test(final)) throw new Error("Google News link could not be resolved");
    let page: { html: string; url: string };
    try { page = await fetchHtml(final); }
    catch (e: any) { // slow/failed host: one retry, on the www. (or bare) twin — redirects on some Ethiopian sites take most of the timeout
      // 403 is often host-specific (the bare domain is refused, www. is not): only other 4xx errors are final
      if (/HTTP 4\d\d/.test(String(e?.message)) && !/HTTP 403/.test(String(e?.message))) throw e;
      const alt = final.replace(/^(https?:\/\/)(www\.)?/i, (_m, p1, w) => (w ? p1 : `${p1}www.`));
      page = await fetchHtml(alt);
    }
    const { html, url: u } = page; final = u;
    const cands: [string, string][] = [["json-ld articleBody", jsonLdBody(html)], ["article container", bestContainer(html)], ["paragraph density", densest(html)]];
    if (rssText) cands.push(["rss full content", rssText]);
    // prefer structured sources unless another strategy found clearly more text
    let [method, text] = cands[0]; for (const [m, t] of cands.slice(1)) if (wordCount(t) > wordCount(text) * 1.25) { method = m; text = t; }
    text = text.slice(0, MAX_TEXT);
    const words = wordCount(text);
    return { url: final, text, words, method, status: words >= 150 ? "ok" : words ? "short" : "failed" };
  } catch (e: any) {
    if (rssText) { const words = wordCount(rssText); return { url: final, text: rssText.slice(0, MAX_TEXT), words, method: "rss full content", status: words >= 150 ? "ok" : "short", error: String(e?.message || e) }; }
    return { url: final, text: "", words: 0, method: "", status: "failed", error: String(e?.message || e).slice(0, 160) };
  }
}

/** sentences in the script that only pad ("more details are emerging…") — never allowed */
export const FILLER = /ተጨማሪ መረጃ(ዎች)?\s*(እየወጡ|ሲወጣ|ሲገኝ|በሚገኝበት|ይፋ)|ዝርዝር(ሮች|ሩ| መረጃዎች)?\s*(ገና\s*)?(በመጣራት|እየተጣራ|በማጣራት|ገና አልታወቀም|ገና ይፋ)|ዝርዝሩን (እንደደረሰን|በቀጣይ)|መረጃው እንደደረሰን|ጉዳዩን (በቅርበት )?(እየተከታተልን|መከታተላችንን)|more details (are|will|to) (emerg|follow|come)|details (are|remain) (still )?(emerging|developing|unclear)|(this|the) story is (still )?developing|(this is a |a )?developing story|further details (are|will)|stay tuned for (more|updates)/i;
export function dropFiller(lines: string[]): string[] {
  return lines.map((l) => l.split(/(?<=[።!?.])\s+/).filter((s) => !FILLER.test(s)).join(" ").trim()).filter(Boolean);
}
/** digit groups in `out` that are not in the source material (numbers must never be invented) */
export function inventedNumbers(out: string, material: string): string[] {
  const digits = material.replace(/[,\s]/g, "");
  return Array.from(new Set((out.match(/\d[\d,.]*\d|\d/g) || []).map((n) => n.replace(/,/g, "").replace(/\.$/, "")).filter((n) => n.length > 1 && !digits.includes(n))));
}

// ---------------------------------------------------------------- find the article on the publisher's own site
// Google blocks link-decoding from cloud servers (HTTP 429), so a Google News item is looked up by its headline
// on the publisher itself: WordPress REST search (returns the full article body), then the WordPress search feed.
const tok = (t: string) => Array.from(new Set(decodeEntities(t).toLowerCase().replace(/[።፣፤፥፦፧፨፡"“”‘’'«»()\[\]:;,.!?|–—-]/g, " ").split(/\s+/).filter((w) => w.length > 2)));
const jac = (a: string[], b: string[]) => { const B = new Set(b); const n = a.filter((w) => B.has(w)).length; return a.length && b.length ? n / (a.length + b.length - n) : 0; };
const WWW: Record<string, string> = { "fanamc.com": "www.fanamc.com", "fanabc.com": "www.fanamc.com", "thereporterethiopia.com": "www.thereporterethiopia.com" };
export async function findOnPublisher(domain: string, title: string): Promise<{ url: string; text: string; via: string } | null> {
  const host = WWW[domain] || domain, words = tok(title), q = encodeURIComponent(words.slice(0, 7).join(" "));
  if (!words.length) return null;
  const pick = (list: { title: string; url: string; text: string }[], via: string) => {
    const best = list.map((x) => ({ ...x, s: jac(tok(x.title), words) })).sort((a, b) => b.s - a.s)[0];
    return best && best.s >= 0.45 ? { url: best.url, text: best.text, via } : null;
  };
  try {
    const r = await fetch(`https://${host}/wp-json/wp/v2/posts?search=${q}&per_page=5&_fields=link,title,content`, { headers: { ...HEADERS, Accept: "application/json" }, signal: AbortSignal.timeout(12_000) });
    trace(`wp-json ${host} → ${r.status} ${(r.headers.get("content-type") || "").split(";")[0]}`);
    if (r.ok && /json/.test(r.headers.get("content-type") || "")) {
      const raw = (await r.text()).slice(0, 3_000_000); const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        const hit = pick(arr.map((p: any) => ({ title: strip(p?.title?.rendered || ""), url: String(p?.link || ""), text: blockText(String(p?.content?.rendered || "")).join("\n\n") })), "publisher search (WordPress API)");
        trace(`wp-json ${host}: ${arr.length} results, ${hit ? "match" : "no title match"}`);
        if (hit) return hit;
      }
    }
  } catch (e: any) { trace(`wp-json ${host} error ${String(e?.message || e).slice(0, 80)}`); }
  try {
    const r = await fetch(`https://${host}/?s=${q}&feed=rss2`, { headers: HEADERS, signal: AbortSignal.timeout(12_000) });
    trace(`search feed ${host} → ${r.status}`);
    if (r.ok) {
      const xml = (await r.text()).slice(0, 3_000_000);
      const list = Array.from(xml.matchAll(/<item>([\s\S]*?)<\/item>/g)).slice(0, 8).map((m) => {
        const g = (t: string) => (m[1].match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1] || "";
        const cdata = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
        return { title: strip(cdata(g("title"))), url: strip(cdata(g("link"))), text: blockText(cdata(g("content:encoded"))).join("\n\n") };
      });
      const hit = pick(list, "publisher search feed"); if (hit) return hit;
    }
  } catch { /* no search feed */ }
  // HTML search page (ENA's Liferay search, or the generic WordPress ?s= page): take the best-matching article link
  const am = /[\u1200-\u137F]/.test(title);
  const pages = domain === "ena.et" ? [`https://www.ena.et/web/${am ? "amh" : "eng"}/search?q=${q}`] : [`https://${host}/?s=${q}`];
  for (const sp of pages) {
    try {
      const { html } = await fetchHtml(sp);
      const base = new URL(sp);
      const links = Array.from(html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)).map((m) => {
        let url = ""; try { const u = new URL(decodeEntities(m[1]), base); u.searchParams.delete("p_l_back_url"); url = u.toString(); } catch { /* bad href */ }
        return { title: strip(m[2]), url, text: "" };
      }).filter((x) => x.url && x.title.length > 15 && hostOf2(x.url).endsWith(domain.replace(/^www\./, "")) && !/[?&](s|q)=|\/(search|tag|category|author|page)\//i.test(x.url));
      trace(`html search ${hostOf2(sp)}: ${links.length} links`);
      const hit = pick(links, "publisher search page"); if (hit) return hit;
    } catch (e: any) { trace(`html search ${hostOf2(sp)} error ${String(e?.message || e).slice(0, 80)}`); }
  }
  return null;
}
const hostOf2 = (u: string) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };
