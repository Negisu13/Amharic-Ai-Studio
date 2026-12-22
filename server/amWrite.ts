// Amharic page ONLY — "ጻፍ": read the FULL article (plus corroborating verified reports when it is short/blocked),
// then write an Amharic news script whose length follows the depth of the article (no fixed minute limit, no filler).
// Route: POST /api/amharic/write
import type { Express, Request, Response } from "express";
import { readArticle, wordCount, dropFiller, inventedNumbers, resolveGoogleNews, decodeEntities, findOnPublisher, type ReadResult } from "./articleReader";
import { amStory, amRssText, amRelated, PUBS, pubOf, hostOf } from "./amNewsroom";
import { scriptJSON, sysFor } from "./features";

// stray characters from other writing systems (the model occasionally leaks e.g. Bengali letters into Amharic words)
const clean = (t: string) => t.replace(/[^\u0000-\u024F\u1200-\u139F\u2D80-\u2DDF\uAB00-\uAB2F\u2000-\u20CF\u2100-\u214F\u2190-\u21FF\s]+/g, "").replace(/\s{2,}/g, " ").trim(); // allow-list: Ethiopic, Latin, punctuation only
/** figures (2+ digits) in the article that the script does not contain */
function missingNumbers(source: string, out: string): string[] {
  const norm = (n: string) => n.replace(/,/g, "").replace(/\.$/, "");
  const have = out.replace(/,/g, "");
  return Array.from(new Set((source.match(/\d[\d,.]*\d/g) || []).map(norm).filter((n) => n.length >= 2 && !/^(19|20)\d\d$/.test(n) && !have.includes(n))));
}
const FOREIGN = /[^\u0000-\u024F\u1200-\u139F\u2D80-\u2DDF\uAB00-\uAB2F\u2000-\u20CF\u2100-\u214F\u2190-\u21FF\s]/;
// a Latin-script word inside an Amharic script line (e.g. "upstream", "económica"); all-caps acronyms (GERD, ENA, USD) are fine
const LATIN_WORD = /[A-Za-z\u00C0-\u024F]*[a-z\u00DF-\u024F][A-Za-z\u00C0-\u024F]{2,}/;
const needsRepair = (l: string) => FOREIGN.test(l) || LATIN_WORD.test(l);
const PCT_SRC = /^\s*(%|percent\b|per cent\b|በመቶ|ፐርሰንት)/i, PCT_OUT = /^\s*(%|በመቶ|ፐርሰንት|percent\b)/i;
/** a figure that changed its unit between the article and the script (e.g. 2.9 billion cubic metres → 2.9 በመቶ) */
function unitMismatches(source: string, out: string): string[] {
  const occ = (text: string, re: RegExp) => { const m = new Map<string, { pct: boolean[] }>();
    for (const x of Array.from(text.matchAll(/\d[\d,]*(?:\.\d+)?/g))) { const n = x[0].replace(/,/g, ""); if (n.length < 2 && !n.includes(".")) continue; if (/^(19|20)\d\d$/.test(n)) continue;
      const end = (x.index || 0) + x[0].length; const e = m.get(n) || { pct: [] }; e.pct.push(re.test(text.slice(end, end + 14))); m.set(n, e); }
    return m; };
  const src = occ(source, PCT_SRC), dst = occ(out, PCT_OUT), bad: string[] = [];
  for (const [n, o] of Array.from(dst.entries())) { const si = src.get(n); if (!si) continue;
    if (o.pct.some(Boolean) && !si.pct.some(Boolean)) bad.push(`${n} (በምንጩ በመቶ አይደለም)`);
    else if (o.pct.some((p) => !p) && !si.pct.some((p) => !p)) bad.push(`${n} (በምንጩ በመቶ ነው)`); }
  return bad;
}
type Ctx = { llmJSON: (s: string, p: string) => Promise<any>; SYS: string; fail: (res: Response, e: any) => void };
type Src = { name: string; badge?: string; url: string; words: number; method: string; status: string; error?: string; role: "primary" | "corroborating" };

const NEWS_ANCHOR = "an authoritative Ethiopian national-TV news anchor (EBC / Fana style): formal standard Amharic (not slang, not chatty), calm and confident; short clear sentences of 8-16 words, each ending with ። and with ፣ between clauses so the voice can breathe; attribute claims to the named source (\"…እንደዘገበው\", \"…እንዳስታወቀው\"); no exclamation marks, no hype, no rhetorical questions in the body; numbers may be written as digits (they are read out in words)";

// Google News search for the same story, restricted to verified Ethiopia-focused domains
async function searchVerified(title: string, exclude: Set<string>): Promise<{ name: string; badge: string; url: string; key: string }[]> {
  const words = title.replace(/[“”"'«»:|–—-]/g, " ").split(/\s+/).filter((w) => w.length > 2).slice(0, 9).join(" ");
  if (!words) return [];
  const sites = ["fanabc.com", "fanamc.com", "ebc.et", "ena.et", "addisstandard.com", "thereporterethiopia.com", "capitalethiopia.com", "ethiopiainsider.com", "wazemaradio.com", "amharic.voanews.com", "bbc.com", "dw.com"].map((d) => `site:${d}`).join(" OR ");
  try {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(`${words} (${sites})`)}+when:7d&hl=en-US&gl=US&ceid=US:en`;
    const xml = (await (await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; MizanMediaAmharic/1.0)" }, signal: AbortSignal.timeout(10_000) })).text()).slice(0, 1_000_000);
    const out: { name: string; badge: string; url: string; key: string }[] = [];
    for (const m of Array.from(xml.matchAll(/<item>([\s\S]*?)<\/item>/g)).slice(0, 8)) {
      const link = decodeEntities(m[1].match(/<link>([\s\S]*?)<\/link>/)?.[1] || "").trim();
      const pub = pubOf(hostOf(m[1].match(/<source url="([^"]+)"/)?.[1] || ""));
      if (!pub || !link || exclude.has(pub.key)) continue;
      exclude.add(pub.key); out.push({ name: pub.name, badge: pub.badge, url: link, key: pub.key });
      if (out.length >= 2) break;
    }
    return out;
  } catch { return []; }
}

/** read a story; a Google News link that cannot be decoded is found on the publisher's own site by its headline */
async function readStory(url: string, domain: string | undefined, title: string, rss = ""): Promise<ReadResult & { via?: string }> {
  let real = url;
  if (/news\.google\.com/.test(url)) real = await resolveGoogleNews(url);
  if (!/news\.google\.com/.test(real)) { const r = await readArticle(real, rss); if (r.words >= 150 || !domain || !title) return r; }
  if (domain && title) {
    const hit = await findOnPublisher(domain, title);
    if (hit) { const r = await readArticle(hit.url, hit.text); return { ...r, method: r.method === "rss full content" ? hit.via : r.method, via: hit.via }; }
  }
  return /news\.google\.com/.test(real) ? { url, text: rss, words: wordCount(rss), method: rss ? "rss full content" : "", status: rss ? (wordCount(rss) >= 150 ? "ok" : "short") : "failed", error: "Google News link could not be opened and the article was not found on the publisher's site" } : await readArticle(real, rss);
}

async function gather(body: any) {
  const st = body?.story || {};
  const mem = st.id ? amStory(String(st.id)) : null;
  const title = String(mem?.title || st.title || "").trim();
  const primaryUrl = String(mem?.url || st.url || "");
  const primaryPub = pubOf(hostOf(primaryUrl.includes("news.google.com") ? "" : primaryUrl)) || (mem && PUBS[mem.sourceKey] ? { ...PUBS[mem.sourceKey], key: mem.sourceKey } : null);
  const name = mem?.source || st.source || primaryPub?.name || "ምንጩ", badge = mem?.badge || st.badge || primaryPub?.badge;
  const summary = String(mem?.summary || st.summary || "");
  const sources: Src[] = [];
  const texts: { name: string; text: string }[] = [];

  // the creator pasted the article (site blocked us): that text is the primary source
  const pasted = String(body?.pastedText || "").replace(/\r/g, "").trim().slice(0, 30_000);
  const prim = pasted ? { url: primaryUrl, text: pasted, words: wordCount(pasted), method: "pasted by the creator", status: wordCount(pasted) >= 150 ? "ok" : "short", error: undefined } as ReadResult
    : await readStory(primaryUrl, mem?.sourceKey || primaryPub?.key, title, mem ? amRssText(mem.id) : "");
  sources.push({ name, badge, url: prim.url || primaryUrl, words: prim.words, method: prim.method, status: prim.status, error: prim.error, role: "primary" });
  if (prim.text) texts.push({ name, text: prim.text });

  // short or blocked → combine with other verified outlets that reported the same story
  if (prim.words < 300) {
    const seen = new Set<string>([mem?.sourceKey || primaryPub?.key || ""]);
    const cands: { name: string; badge: string; url: string; rss?: string; key?: string; title?: string }[] = [];
    for (const r of mem ? amRelated(mem) : []) { if (!seen.has(r.sourceKey)) { seen.add(r.sourceKey); cands.push({ name: r.source, badge: r.badge, url: r.url, rss: amRssText(r.id), key: r.sourceKey, title: r.title }); } }
    for (const o of (mem?.others || st.others || []) as any[]) { const k = pubOf(hostOf(o.url))?.key || o.source; if (!seen.has(k)) { seen.add(k); cands.push({ name: o.source, badge: o.badge, url: o.url, key: pubOf(hostOf(o.url))?.key, title }); } }
    if (cands.length < 2 && title) cands.push(...(await searchVerified(title, seen)).map((x) => ({ ...x, title })));
    const reads = await Promise.all(cands.slice(0, 3).map((c) => readStory(c.url, c.key, c.title || title, c.rss || "").then((r) => ({ c, r }))));
    for (const { c, r } of reads) {
      sources.push({ name: c.name, badge: c.badge, url: r.url || c.url, words: r.words, method: r.method, status: r.status, error: r.error, role: "corroborating" });
      if (r.words >= 60) texts.push({ name: c.name, text: r.text });
    }
  }
  const pulled = texts.reduce((n, t) => n + wordCount(t.text), 0);
  return { title, name, badge, summary, at: mem?.publishedAt || st.publishedAt || "", sources, texts, pulled, primaryWords: prim.words };
}

export function registerAmWrite(app: Express, ctx: Ctx) {
  app.post("/api/amharic/write", async (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const studio = String(b.studio || "news"), brand = b.brand || {}, template = String(b.template || "").slice(0, 600);
      const g = await gather(b);
      if (!g.title) return res.status(400).json({ message: "ዜና አልተመረጠም።" });
      const full = g.pulled >= 150;
      // material handed to the writer: full texts (budgeted), else headline + feed summary
      let budget = 14_000;
      const blocks = g.texts.map((t, i) => { const part = t.text.slice(0, Math.max(1500, i === 0 ? 10_000 : Math.floor(budget / 2))); budget -= part.length; return `${i === 0 ? "PRIMARY SOURCE" : `CORROBORATING SOURCE ${i}`} — ${t.name}\n${part}`; });
      const material = blocks.length ? blocks.join("\n\n") : `PRIMARY SOURCE — ${g.name} (headline and feed summary only)\nHeadline: ${g.title}\n${g.summary}`;
      const srcWords = Math.max(wordCount(g.summary), g.pulled);
      const lengthRule = full
        ? `LENGTH: there is NO time limit. The length must follow the depth of the material. Cover every key fact, number, name, date, reason, background point and official/expert statement in it — do not skip any. A long analysis or detailed report becomes a long script (2, 3, 4 minutes or more is fine); a short, simple report stays short. As a rough guide the script is often 40–70% of the article's length (${srcWords} words here), but completeness decides, never a target.`
        : `LENGTH: only a headline/short summary is available. Write a short script with ONLY the facts given — do not stretch it.`;
      const prompt = `Write an Amharic TV news script (Ge'ez script) for a vertical news video, from the source material below.
Headline: "${g.title}" — primary source: ${g.name}${g.at ? `, published ${g.at}` : ""}.
Studio style: ${studio === "panel" ? `a two-anchor TV news desk; anchor A presents like ${NEWS_ANCHOR.replace(/^an /, "")}; anchor B adds context from the material; they take turns` : NEWS_ANCHOR}.
Brand: ${brand.name || "Mizan Media"}${template ? `\nExtra instruction from the creator: ${template}` : ""}

=== SOURCE MATERIAL (the ONLY facts you may use) ===
${material}
=== END ===

STRUCTURE (use only the parts the material supports):
1) "hook": one attention-grabbing opening sentence with the core news and the source's name.
2) "body": one sentence per array item, in this order: the main facts, figures and details (skip nothing important) → background and context → statements/quotes of officials, experts or stakeholders (attributed; quotation marks only for words that are really in the material) → impact, meaning and next steps ONLY as stated in the material.
3) "cta": one clean, firm closing sentence that sums up the core of THIS news (what it means / where it stands) — not a greeting, not a sign-off, no channel name (the anchor's sign-off is added separately), no repetition of earlier sentences.
${lengthRule}
NAMES: write every person's name and title exactly as in the material — never add, guess or offer alternative names.
UNITS: every figure keeps the unit it has in the material — billion cubic metres (BCM) = ቢሊዮን ኪዩቢክ ሜትር, percent (%) = በመቶ, dollars (USD/$) = ዶላር, birr = ብር, hectares = ሄክታር, metres = ሜትር, kilometres = ኪሎ ሜትር. Never turn an amount into a percentage or a percentage into an amount, never drop a unit, never swap one unit for another.
PLACES: write river, basin, dam, lake, region, city and country names in their standard Amharic form, exactly the place the material names — e.g. Nile = ናይል (Nile Basin = የናይል ተፋሰስ), Abay = ዓባይ, GERD = ታላቁ የኢትዮጵያ ህዳሴ ግድብ, Roseires = ሮሴሪስ, Gezira = ጌዚራ, Lake Nasser = ናስር ሐይቅ, Aswan = አስዋን. Never blend two names into one (not "ናባይ").
SCRIPT: write ONLY in Ge'ez (Amharic) letters, digits and normal punctuation; translate every word (e.g. irrigation = መስኖ, upstream = የላይኛው ተፋሰስ, economic = ኢኮኖሚያዊ) — no letters from any other writing system and no untranslated English or other Latin-script words (only official acronyms such as GERD may stay).
TRANSLATION (English sources): translate into natural, clear Amharic news language. Keep every number, amount, name, title, place and date EXACTLY as in the source (e.g. 7.735 billion birr = 7.735 ቢሊዮን ብር; 14 individuals = 14 ግለሰቦች). Do not round or change any figure.
FORBIDDEN: padding or filler such as "ተጨማሪ መረጃዎች እየወጡ ሲሆን ዝርዝሮች ገና በመጣራት ላይ ናቸው", "ጉዳዩን እየተከታተልን ነው", "details are developing"; repeating the same fact; anything not in the material (no outside background, no guessed causes, no invented quotes or numbers).
NUMBERS: write every number, amount, percentage and year as digits (e.g. 6,000 ብር, 14, 7.735) so they can be checked against the source.
Each body sentence is one subtitle line (8–16 words). Also give 2 alternative hooks.${studio === "panel" ? `\n"speakers" lists who says each line, in order: hook, every body line, cta (values "A" or "B", alternate).` : ""}
Return JSON: {"title":"short Amharic headline","hook":"...","body":["...","..."],"cta":"...","altHooks":["...","..."]${studio === "panel" ? ',"speakers":["A","B"]' : ""}}`;
      const grounding = `${g.title} ${g.summary} ${g.texts.map((t) => t.text).join(" ")}`;
      let data: any = await scriptJSON(ctx.llmJSON, ctx.SYS, prompt, "am", grounding);
      const allOut = (d: any) => [d?.title, d?.hook, ...(Array.isArray(d?.body) ? d.body : []), d?.cta].join(" \n ");
      // completeness + accuracy of figures: every number in the article must be in the script, and none may be invented
      const srcText = g.texts.length ? g.texts.map((t) => t.text).join(" ") : `${g.title} ${g.summary}`;
      const missing = (d: any) => missingNumbers(srcText, allOut(d));
      let bad = inventedNumbers(allOut(data), grounding), miss = missing(data), units = unitMismatches(srcText, allOut(data));
      if (bad.length || miss.length || units.length) {
        const fix = `${prompt}\n\nIMPORTANT — revise your previous draft:${bad.length ? `\n- It contained numbers that are NOT in the source material: ${bad.join(", ")}. Remove or correct them.` : ""}${miss.length ? `\n- It left out these figures that ARE in the material: ${miss.slice(0, 15).join(", ")}. Add sentences that report each of them correctly, with what they refer to.` : ""}${units.length ? `\n- These figures have the WRONG unit compared with the material: ${units.join(", ")}. Use exactly the unit the material gives.` : ""}\nKeep everything else accurate and complete.`;
        const d2 = await ctx.llmJSON(sysFor(ctx.SYS, "am"), fix);
        const b2 = inventedNumbers(allOut(d2), grounding), m2 = missing(d2), u2 = unitMismatches(srcText, allOut(d2));
        if (Array.isArray(d2?.body) && d2.body.length && b2.length + m2.length + u2.length < bad.length + miss.length + units.length) { data = d2; bad = b2; miss = m2; units = u2; }
      }
      // safety nets: no filler sentences; drop any line still carrying an invented number
      let body: string[] = dropFiller((Array.isArray(data?.body) ? data.body : []).map((x: any) => String(x || "").trim()));
      let droppedLines = 0;
      if (bad.length) { const n0 = body.length; body = body.filter((l) => !bad.some((n) => l.replace(/,/g, "").includes(n))); droppedLines = n0 - body.length; }
      const hook = dropFiller([String(data?.hook || "")])[0] || "";
      // the writer's closing sentence ends the body; the CTA line itself is the anchor's Mizan Media sign-off (added in the browser)
      let closing = dropFiller([String(data?.cta || "")])[0] || "";
      if (/ሚዛን ሚዲያ|mizan|መልካም (ጊዜ|ቀን|ምሽት)|ተከታተሉን|ይከታተሉን|ይከታተሉ|ሰብስክራይብ|ላይክ|ቻናላችን|አመሰግናለሁ|እናመሰግናለን|ደህና (ሁኑ|ሰንብቱ)/i.test(closing)) closing = ""; // a sign-off, not a conclusion
      if (closing && !body.includes(closing)) body.push(closing);
      // a line with letters from another writing system: re-written from the source (not just stripped, which leaves broken sentences)
      let title = String(data?.title || g.title), hookLine = hook, repaired = 0;
      const broken = [title, hookLine, ...body].map((l, i) => ({ i, l })).filter((x) => needsRepair(x.l));
      if (broken.length) {
        try {
          const mark = (l: string) => l.replace(new RegExp(FOREIGN.source + "+", "g"), (m) => `⟦${m}⟧`).replace(new RegExp(LATIN_WORD.source, "g"), (m) => `⟦${m}⟧`);
          const ask = `${material.slice(0, 14000)}\n\n=== END OF SOURCE ===\nThese Amharic news-script lines contain words in a wrong writing system or untranslated foreign words (marked with ⟦ ⟧). Rewrite EACH line in correct, complete Amharic (Ge'ez letters only). Take the missing word's meaning from the SOURCE above — do not guess (e.g. if the source says "irrigation", write መስኖ; "upstream" = የላይኛው ተፋሰስ; "economic" = ኢኮኖሚያዊ). Keep every other word, number, unit and name exactly as in the line, and add nothing that is not in the source.\n${broken.map((x, k) => `${k + 1}. ${mark(x.l)}`).join("\n")}\nReturn JSON: {"lines":["line 1","line 2"]} — same count and order.`;
          const r = await ctx.llmJSON(sysFor(ctx.SYS, "am"), ask);
          const out: string[] = Array.isArray(r?.lines) ? r.lines.map((x: any) => String(x || "").trim()) : [];
          broken.forEach((x, k) => {
            const fixed = out[k];
            if (!fixed || needsRepair(fixed) || inventedNumbers(fixed, grounding).length) return; // unusable → the stripped line is used
            repaired++;
            if (x.i === 0) title = fixed; else if (x.i === 1) hookLine = fixed; else body[x.i - 2] = fixed;
          });
        } catch { /* fall back to the allow-list cleanup */ }
      }
      units = unitMismatches(srcText, [title, hookLine, ...body].join(" \n "));
      const script: any = { title: clean(title), hook: clean(hookLine), body: body.map(clean).filter(Boolean), cta: "", altHooks: Array.isArray(data?.altHooks) ? data.altHooks.slice(0, 3).map((x: any) => clean(String(x || ""))) : [] };
      body = script.body;
      if (studio === "panel" && Array.isArray(data?.speakers)) script.speakers = data.speakers.slice(0, body.length + 2);
      const scriptWords = wordCount([script.hook, ...body].join(" "));
      res.json({
        script,
        seconds: Math.max(20, Math.round((scriptWords / 1.9) / 5) * 5), // ≈1.9 spoken Amharic words per second
        article: {
          full, pulledWords: g.pulled, primaryWords: g.primaryWords, scriptWords, sources: g.sources,
          unverifiedRemoved: droppedLines, figuresMissing: miss.slice(0, 10), unitWarnings: units.slice(0, 10), repairedLines: repaired,
          notice: full ? "" : "ሙሉ ጽሑፍ አልተገኘም — አጭር መረጃ ብቻ፤ ከፈለጉ ሙሉውን ጽሑፍ ይለጥፉ",
        },
      });
    } catch (e) { ctx.fail(res, e); }
  });
}
