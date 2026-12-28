// Amharic page ONLY — "ጻፍ": read the FULL article (plus corroborating verified reports when it is short/blocked),
// then write an Amharic news script whose length follows the depth of the article (no fixed minute limit, no filler).
// Route: POST /api/amharic/write
import type { Express, Request, Response } from "express";
import { readArticle, wordCount, dropFiller, inventedNumbers, resolveGoogleNews, decodeEntities, findOnPublisher, type ReadResult } from "./articleReader";
import { amStory, amRssText, amRelated, PUBS, pubOf, hostOf } from "./amNewsroom";
import { scriptJSON, sysFor } from "./features";
import { isSensitiveNews } from "./complianceGate";
import { dateFacts, dateTable, sourceWeekdays, fixDates, dropWeekday, punct, spelling, institutions, isNbeStory, roundLong, groupThousands, roundedForms, hookProblems, endStop, LONG_TOKEN, unverifiedDates, ngramIndex, copiedRun, todayEt, futureFacts, futureAsPast, longList, widenedScope, gregYears, droppedZones, zoneNames, feeListRun, lawNumbers, percentDigits, listTotals, addedConcepts, dropInflation, sameOpenings, vagueOpening, lawRefs, insertLawNumbers, problemLabel } from "./amGate";

// stray characters from other writing systems (the model occasionally leaks e.g. Bengali letters into Amharic words)
const clean = (t: string) => t.replace(/[^\u0000-\u024F\u1200-\u139F\u2D80-\u2DDF\uAB00-\uAB2F\u2000-\u20CF\u2100-\u214F\u2190-\u21FF\s]+/g, "").replace(/\s{2,}/g, " ").trim(); // allow-list: Ethiopic, Latin, punctuation only
/** figures (2+ digits) in the article that the script does not contain */
function missingNumbers(source: string, out: string): string[] {
  const norm = (n: string) => n.replace(/,/g, "").replace(/\.$/, "");
  const have = out.replace(/,/g, "");
  const UNIT = /^\s*(%|percent|per cent|million|billion|trillion|birr|br\b|etb|usd|dollars?|euros?|tons?|tonnes?|quintals?|hectares?|km|kilomet|met(er|re)s?|cubic|mw|megawatt|people|persons?|students?|banks?|institutions?|individuals?|households?|projects?|ቢሊዮን|ሚሊዮን|ብር|ዶላር|በመቶ|ሄክታር|ኪሎ|ሜትር|ቶን|ኩንታል|ሰዎች|ተማሪዎች|ባንኮች|ተቋማት)/i;
  const out2: string[] = [];
  for (const m of Array.from(source.matchAll(/(?:US\$|\$|ETB|Br)?\s?(\d[\d,.]*\d)/g))) {
    const n = norm(m[1]); if (n.length < 2 || /^(19|20)\d\d$/.test(n) || have.includes(n)) continue;
    const after = source.slice((m.index || 0) + m[0].length, (m.index || 0) + m[0].length + 16);
    if (/^(US\$|\$|ETB|Br)/.test(m[0].trim()) || UNIT.test(after)) out2.push(n);
  }
  return Array.from(new Set(out2));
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

// ---------------------------------------------------------------- multi-source search
// verified outlets that may corroborate a story: the newsroom's list + international wires named by the editor
const EXTRA: Record<string, { name: string; badge: string }> = {
  "reuters.com": { name: "Reuters", badge: "🌍 ሚዲያ" }, "apnews.com": { name: "AP (Associated Press)", badge: "🌍 ሚዲያ" },
  "ethiopianmonitor.com": { name: "Ethiopian Monitor", badge: "📰 ሚዲያ" },
};
type CPub = { name: string; badge: string; key: string; official: boolean };
function corrobPub(host: string): CPub | null {
  const p = pubOf(host); if (p) return { name: p.name, badge: p.badge, key: p.key, official: p.group === "gov" };
  const k = Object.keys(EXTRA).find((d) => host === d || host.endsWith("." + d));
  return k ? { ...EXTRA[k], key: k, official: false } : null;
}
const tokens = (t: string) => Array.from(new Set(decodeEntities(t).toLowerCase().replace(/[።፣፤፥፦፧፨፡"“”‘’'«»()\[\]:;,.!?|–—\-]/g, " ").split(/\s+/).filter((w) => w.length > 2)));
const jaccard = (a: string[], b: string[]) => { const B = new Set(b); const n = a.filter((w) => B.has(w)).length; return a.length && b.length ? n / (a.length + b.length - n) : 0; };
type Cand = { name: string; badge: string; url: string; key: string; title: string; official?: boolean; rss?: string };
const STOP = new Set("the and for with from that this into over after amid following announces announced announce says said say successful successfully completion complete completes completed new latest its their has have was were are will been being about against between more than also".split(" "));
const SITES = ["capitalethiopia.com", "thereporterethiopia.com", "addisstandard.com", "ena.et", "fanamc.com", "fanabc.com", "ebc.et", "ethiopianmonitor.com", "ethiopiainsider.com", "reuters.com", "apnews.com", "bbc.com", "mofed.gov.et", "nbe.gov.et"];
/** the same story on other verified outlets: Google News + Bing News search by headline keywords (no API keys, no cost) */
async function searchSources(title: string, exclude: Set<string>): Promise<Cand[]> {
  const all = tokens(title), keys = all.filter((w) => !STOP.has(w)).slice(0, 6);
  if (!keys.length) return [];
  const am = /[\u1200-\u137F]/.test(title);
  const k5 = keys.slice(0, 5).join(" "), k4 = keys.slice(0, 4).join(" ");
  const gn = (q: string, loc = "hl=en-US&gl=US&ceid=US:en") => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}+when:7d&${loc}`;
  const urls = [
    gn(k5, am ? "hl=am&gl=ET&ceid=ET:am" : undefined),
    gn(`${k4} (${SITES.map((d) => `site:${d}`).join(" OR ")})`),
    `https://www.bing.com/news/search?q=${encodeURIComponent(k5)}&format=rss&mkt=en-US`,
  ];
  const lists = await Promise.all(urls.map(async (u) => {
    try {
      const xml = (await (await fetch(u, { headers: { "User-Agent": "Mozilla/5.0 (compatible; MizanMediaAmharic/1.0)" }, signal: AbortSignal.timeout(10_000) })).text()).slice(0, 1_500_000);
      return Array.from(xml.matchAll(/<item>([\s\S]*?)<\/item>/g)).slice(0, 30).map((m) => {
        const g = (tag: string) => decodeEntities((m[1].match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`)) || [])[1] || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim();
        let link = g("link"), src = m[1].match(/<source url="([^"]+)"/)?.[1] || "";
        const direct = link.match(/[?&]url=([^&]+)/); if (/bing\.com/.test(link) && direct) { try { link = decodeURIComponent(direct[1]); } catch { /* keep */ } }
        if (!src) src = link;
        return { title: g("title").replace(/\s+[-–|]\s+[^-–|]{2,60}$/, ""), link, host: hostOf(src) };
      });
    } catch { return []; }
  }));
  const out: Cand[] = [];
  for (const it of lists.flat()) {
    const pub = corrobPub(it.host);
    if (!pub || !it.link || exclude.has(pub.key)) continue;
    const tt = new Set(tokens(it.title)), hit = keys.filter((w) => tt.has(w)).length;
    if (hit < Math.min(3, Math.ceil(keys.length * 0.5))) continue; // another story
    exclude.add(pub.key); out.push({ name: pub.name, badge: pub.badge, url: it.link, key: pub.key, title: it.title, official: pub.official });
    if (out.length >= 6) break;
  }
  return out;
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

type Text = { name: string; text: string; official: boolean; words: number };
async function gather(body: any) {
  const st = body?.story || {};
  const mem = st.id ? amStory(String(st.id)) : null;
  const title = String(mem?.title || st.title || "").trim();
  const primaryUrl = String(mem?.url || st.url || "");
  const primaryPub = pubOf(hostOf(primaryUrl.includes("news.google.com") ? "" : primaryUrl)) || (mem && PUBS[mem.sourceKey] ? { ...PUBS[mem.sourceKey], key: mem.sourceKey } : null);
  const name = mem?.source || st.source || primaryPub?.name || "ምንጩ", badge = mem?.badge || st.badge || primaryPub?.badge;
  const primaryOfficial = primaryPub?.group === "gov" || /ኦፊሴላዊ/.test(String(badge || ""));
  const summary = String(mem?.summary || st.summary || "");
  const sources: Src[] = [];
  const texts: Text[] = [];
  const seen = new Set<string>([mem?.sourceKey || primaryPub?.key || ""]);

  // the primary article and the search for the same story on other verified outlets run at the same time
  const pasted = String(body?.pastedText || "").replace(/\r/g, "").trim().slice(0, 30_000);
  const [prim, found] = await Promise.all([
    pasted ? Promise.resolve({ url: primaryUrl, text: pasted, words: wordCount(pasted), method: "pasted by the creator", status: wordCount(pasted) >= 150 ? "ok" : "short" } as ReadResult)
      : readStory(primaryUrl, mem?.sourceKey || primaryPub?.key, title, mem ? amRssText(mem.id) : ""),
    title ? searchSources(title, new Set(seen)) : Promise.resolve([] as Cand[]),
  ]);
  sources.push({ name, badge, url: prim.url || primaryUrl, words: prim.words, method: prim.method, status: prim.status, error: prim.error, role: "primary" });
  if (prim.words >= 60) texts.push({ name, text: prim.text, official: primaryOfficial, words: prim.words });

  // corroborating reports: clustered newsroom items first, then the search results
  const cands: Cand[] = [];
  const push = (c: Cand) => { if (c.key && seen.has(c.key)) return; if (c.key) seen.add(c.key); cands.push(c); };
  for (const r of mem ? amRelated(mem) : []) push({ name: r.source, badge: r.badge, url: r.url, rss: amRssText(r.id), key: r.sourceKey, title: r.title, official: PUBS[r.sourceKey]?.group === "gov" });
  for (const o of (mem?.others || st.others || []) as any[]) { const p = pubOf(hostOf(o.url)); push({ name: o.source, badge: o.badge, url: o.url, key: p?.key || o.source, title, official: p?.group === "gov" }); }
  for (const c of found) push(c);
  const reads = await Promise.all(cands.slice(0, 6).map((c) => readStory(c.url, c.key, c.title || title, c.rss || "").then((r) => ({ c, r })).catch(() => ({ c, r: { url: c.url, text: "", words: 0, method: "", status: "failed", error: "read failed" } as ReadResult }))));
  reads.sort((a, b) => b.r.words - a.r.words);
  // a report from another week is a different story (e.g. an older article found by headline search): never mixed in
  const storyT = +new Date(mem?.publishedAt || st.publishedAt || Date.now()) || Date.now();
  const otherWeek = (u: string) => { const m = u.match(/\/(20\d\d)\/(\d{1,2})\/(?:(\d{1,2})\/)?/); if (!m) return false; const t = Date.UTC(+m[1], +m[2] - 1, m[3] ? +m[3] : 15); return Math.abs(t - storyT) > (m[3] ? 10 : 25) * 86400_000; };
  let fullOthers = 0;
  for (const { c, r } of reads) {
    const stale = otherWeek(r.url || c.url);
    const use = !stale && (r.words >= 150 ? fullOthers < 3 : r.words >= 60 && texts.length < 4);
    sources.push({ name: c.name, badge: c.badge, url: r.url || c.url, words: stale ? 0 : r.words, method: r.method, status: stale ? "failed" : r.status, error: stale ? "ሌላ ቀን የወጣ ዘገባ — አልተቀላቀለም" : r.error, role: "corroborating" });
    if (!use) continue;
    if (r.words >= 150) fullOthers++;
    texts.push({ name: c.name, text: r.text, official: !!c.official, words: r.words });
  }
  // official sources lead (they win when figures differ), the primary stays first among equals
  texts.sort((a, b) => Number(b.official) - Number(a.official));
  const pulled = texts.reduce((n, t) => n + t.words, 0);
  return { title, name, badge, summary, at: mem?.publishedAt || st.publishedAt || "", sources, texts, pulled, primaryWords: prim.words };
}

const CONTACT = /\b(tel|telephone|phone|fax|e-?mail|attention|address|floor|street|road|suite|website|www\.|@|hong kong|london|direct participants?|clearstream|euroclear|DTC|ATOP|minimum denomination|integral multiples?)\b|\+\d{2,}/i;
const BLOCKED = "በቂ የተረጋገጠ ምንጭ አልተገኘም — ሌላ ዜና ይምረጡ";
type Draft = { title: string; hook: string; body: string[]; altHooks: string[] };
const digitsOf = (l: string) => (l.match(/\d[\d,.]*\d|\d/g) || []).map((n) => n.replace(/,/g, "").replace(/\.$/, "")).sort().join("|");

export function registerAmWrite(app: Express, ctx: Ctx) {
  app.post("/api/amharic/write", async (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const studio = String(b.studio || "news"), brand = b.brand || {}, template = String(b.template || "").slice(0, 600);
      const g = await gather(b);
      if (!g.title) return res.status(400).json({ message: "ዜና አልተመረጠም።" });
      // ---------------- GATE 1: enough verified full text (≥150 words) or nothing is written at all
      // A story picked with «ጻፍ» from our own verified newsroom feed is itself the verified source: when its full article
      // can't be read (paywall, blocked site, exclusive report that nobody else carries), its feed headline + summary
      // (and any part of the article that was read) are the material — a short script, attributed to that outlet.
      let feedOnly = false;
      if (g.pulled < 150) {
        const st = b.story || {}, fromFeed = !!(st.id || st.badge) && !!String(st.url || "").trim();
        const sumW = wordCount(g.summary || "");
        if (fromFeed && (sumW >= 12 || g.pulled >= 40)) {
          if (sumW >= 12 && !g.texts.some((t) => t.text.includes(String(g.summary).slice(0, 50)))) g.texts.unshift({ name: g.name, text: `${g.title}\n${g.summary}`, official: false, words: sumW });
          g.pulled = g.texts.reduce((n, t) => n + t.words, 0); feedOnly = true;
          const ps = g.sources.find((x) => x.role === "primary"); if (ps && ps.words < 60) { ps.words = sumW; ps.method = "verified newsroom feed (headline + summary)"; ps.status = "short"; }
        } else return res.status(422).json({ message: BLOCKED, blocked: true, article: { full: false, pulledWords: g.pulled, primaryWords: g.primaryWords, sources: g.sources } });
      }
      const fullSources = g.texts.length || 1; // every source whose text was cross-checked
      const allTexts = g.texts.map((t) => t.text);
      const facts = dateFacts([g.title, ...allTexts], g.at || undefined), table = dateTable(facts), srcDays = sourceWeekdays([g.title, ...allTexts]);
      const srcIdx = ngramIndex(allTexts, 8), future = futureFacts(facts), today = todayEt();
      const srcJoined = allTexts.join("\n"), zones = zoneNames(srcJoined), laws = lawNumbers(srcJoined), totals = listTotals(srcJoined);
      // the outlet that broke the story is named in the first sentence ("ዋዜማ ራዲዮ እንደዘገበው")
      const outlet = /^(ምንጩ|google news)$/i.test(String(g.name || "").trim()) ? "" : String(g.name || "").trim();
      const outletCore = outlet.split(/\s+/)[0] || "";
      const deduction = /ተቆራጭ|መዋጮ|deduction|contribution|levy/i.test(srcJoined);
      const nbe = isNbeStory(`${g.title} ${allTexts.join(" ")}`);

      let budget = 16_000;
      const blocks = g.texts.map((t, i) => { const part = t.text.slice(0, Math.max(1500, i === 0 ? 9_000 : Math.floor(budget / 2))); budget -= part.length; return `SOURCE ${i + 1}${t.official ? " (OFFICIAL — wins when sources differ)" : ""} — ${t.name}\n${part}`; });
      const material = blocks.join("\n\n");
      const lengthRule = feedOnly ? `LENGTH: the full article could not be opened, so the material is the verified newsroom item's own headline and summary${g.texts.length > 1 ? " (plus the parts that could be read)" : ""}. Write a SHORT, complete script — hook, about 3–6 body sentences and the cta — using ONLY these facts. Never add background, numbers, names, dates or quotes that are not in the material; do not pad.` : `LENGTH: there is NO time limit. The length must follow the depth of the material. Cover every key fact, number, name, date, reason, background point and official/expert statement — do not skip any. A long analysis becomes a long script (2, 3, 4 minutes or more is fine); a short report stays short. As a rough guide the script is often 40–70% of the main article's length, but completeness decides, never a target.`;
      const prompt = `Write an Amharic TV news script (Ge'ez script) for a vertical news video, from the source material below.
Headline: "${g.title}" — primary source: ${g.name}${g.at ? `, published ${g.at}` : ""}.
Studio style: ${studio === "panel" ? `a two-anchor TV news desk; anchor A presents like ${NEWS_ANCHOR.replace(/^an /, "")}; anchor B adds context from the material; they take turns` : NEWS_ANCHOR}.
Brand: ${brand.name || "Mizan Media"}${template ? `\nExtra instruction from the creator: ${template}` : ""}

=== SOURCE MATERIAL — ${g.texts.length} verified source(s) (the ONLY facts you may use) ===
${material}
=== END ===

=== DATE TABLE (computed; use exactly these Ethiopian-calendar dates and weekdays) ===
${table}
=== END ===

CROSS-CHECK: the material comes from ${g.texts.length} independent verified source(s). Report only facts that are in the material. Where sources differ on a figure, date, name or title, use the OFFICIAL source's version; if none is official, the version most sources agree on. Never add a fact, figure, cause or quote that no source contains, and never guess.
STRUCTURE (use only the parts the material supports):
1) "hook": ONE complete, attention-grabbing sentence of AT MOST 9 words with the core news, ending with ። — never a dangling clause like "እንዳስታወቀው፣ …".
2) "body": one sentence per array item, in this order: the main facts, figures and details (skip nothing important) → background and context → statements of officials, experts or stakeholders (attributed; quotation marks only for words that are really in the material) → impact and next steps ONLY as stated in the material.
3) "cta": one clean, firm closing sentence that sums up the core of THIS news — not a greeting, not a sign-off, no channel name, no repetition.
${lengthRule}
OWN WORDS: write every sentence yourself in professional Mizan Media Amharic news language. NEVER copy a source sentence or a run of 8 or more consecutive words from any source, and never cut a source sentence at "፤" and reuse the pieces — take the facts, then build new, complete sentences (subject + verb) of your own. Names, titles, numbers and official terms stay exact.
TENSE: today is ${today}. Anything the material gives as planned, scheduled, tentative or expected (e.g. "በጊዜያዊነት … ተይዟል", "ሊ… ተዘጋጅቷል", "ይጠበቃል", "will", "is set to", "plans to") or dated after today is written as future/plan ("… ይካሄዳል", "… ታቅዷል", "… ይጠበቃል", "… ተይዟል") — NEVER as something already done ("አጠናቀቀች", "ተካሂዷል").
LISTS: when the material lists many items (taxes, fees, levies, projects, names…), name only the 3–4 most important and give the total ONLY if the material states it (e.g. "17 የገቢ ምንጮች") or say "እና ሌሎችም" — never enumerate a long list across lines. Still keep the background (history, proclamation/law numbers) and every side's position.
SCOPE: keep every place limit exactly as the material states it — if a measure applies to specific zones, woredas or cities (e.g. "በምሥራቅና በምዕራብ ሐረርጌ ዞኖች"), never widen it to the whole region or country.
${outlet ? `SOURCE NAME: the first body sentence must name the outlet that reported the story — "${outlet} እንደዘገበው፣ …" — never replace it with a vague "ምንጮች እንደገለጹት".\n` : ""}MEANING: never swap a word for one that changes the meaning${deduction ? ` — this story is about deductions/contributions/payments (ተቆራጭ / መዋጮ / ክፍያ): keep those words; never call them "ቅናሽ" (discount) or describe work/fees as "አዋጭ" (profitable)` : ""}. Every percentage is written in digits: "5 በመቶ", never "አምስት በመቶ".
LISTS (strict): payments, taxes, deductions and contributions are summarized in AT MOST 2 sentences naming the 3–4 most important examples${totals.length ? ` plus the total the material states (${totals.join(", ")}, e.g. "${totals[0]} የሚጠጉ የገቢ ምንጮች")` : ""} — never spread such a list over 3 or more sentences.
NO ADDED CONCEPTS: never add an economic/political term the material does not contain (e.g. "የዋጋ ንረት", "እገዳ", "ማዕቀብ", "አመፅ") — if the source says "የተባባሰ የምግብ ቀውስ", write exactly that, not "የዋጋ ንረትና ቀውስ".
STYLE: formal national-broadcast Amharic only (e.g. "ቀርበው ማብራሪያ እንደሚሰጡ", never colloquial "ብቅ እንደሚሉ"). The first sentence names the country or main actor explicitly ("ኢትዮጵያ", the ministry, the region) — never opens with a vague "ሀገሪቱ". Never start 3 sentences in a row with the same word or organisation ("ዩኒሴፍ… ዩኒሴፍ… ዩኒሴፍ…") — merge them into 1–2 flowing sentences. Every sentence has one clear subject; no self-referring or contradictory phrases ("በደንብ ቁጥር … መሠረት የተቋቋመው ይህ ደንብ").
${zones.length ? `ZONES: the material limits this to: ${zones.join(", ")} zone(s) — name them exactly; never turn it into a whole-region figure.\n` : ""}${laws.length ? `LAWS: mention the law/regulation numbers the material gives (${laws.join(", ")}) in the background.\n` : ""}WORDING (broadcast-grade Amharic): write like an ETV/EBC/Fana news reader. Gregorian year = "እ.ኤ.አ. በ2019" (never "በፈረንጅ አመታት 2019", "በፈረንጆቹ አቆጣጠር"); "የወጣው ሪፖርት" (never "የተወጣው"); "ያወጣው መግለጫ", "የተሰጠው መግለጫ". Diplomacy = standard terms ("ዲፕሎማሲያዊ ግንኙነት", "ውይይት", "ስምምነት", "ውጥረት", "ተቃውሞ", "ማስጠንቀቂያ", "ጥሪ አቀረበ") — never a literal word-for-word rendering or an invented word; if you are not sure a word is real standard Amharic, use a plain, common one instead.
NO LEAD-IN TAGS: "title" and "hook" start directly with the sentence itself — never with a tag ending in ":" "፦" or ":-" ("የኢትዮጵያ፦ …", "BBC:- …", "ሰበር፦ …").
YEARS: an Ethiopian-calendar year always carries "ዓ.ም." (2019 ዓ.ም.); a Gregorian year in Amharic text always carries "እ.ኤ.አ." ("በእ.ኤ.አ. 2027").
DATES: write dates in the Ethiopian calendar exactly as in the DATE TABLE ("ታኅሣሥ 13 ቀን 2019 ዓ.ም."). Never put an Ethiopian month name with a Gregorian year, never write Gregorian month names, and write a weekday only if the DATE TABLE gives it for that date.
NAMES: write every person's name and title exactly as in the material — never add, guess or offer alternative names.
INSTITUTIONS: use full official Amharic names — the National Bank of Ethiopia / the central bank = የኢትዮጵያ ብሔራዊ ባንክ (never "ማዕከላዊ ባንክ"); Ministry of Finance = የገንዘብ ሚኒስቴር.
UNITS: every figure keeps the unit it has in the material — billion cubic metres (BCM) = ቢሊዮን ኪዩቢክ ሜትር, percent (%) = በመቶ, dollars (USD/$) = ዶላር, birr = ብር, hectares = ሄክታር, metres = ሜትር, kilometres = ኪሎ ሜትር. Never turn an amount into a percentage or the reverse, never drop or swap a unit.
PLACES: standard Amharic place names, exactly the place the material names — e.g. Nile = ናይል (Nile Basin = የናይል ተፋሰስ), Abay = ዓባይ, GERD = ታላቁ የኢትዮጵያ ህዳሴ ግድብ, Roseires = ሮሴሪስ, Gezira = ጌዚራ, Lake Nasser = ናስር ሐይቅ, Aswan = አስዋን. Never blend two names into one.
SCRIPT: ONLY Ge'ez (Amharic) letters, digits and normal Amharic punctuation (። ፣); the full stop is ። — never "::". Translate every word (irrigation = መስኖ, upstream = የላይኛው ተፋሰስ, economic = ኢኮኖሚያዊ); only official acronyms such as GERD may stay. Correct spelling, one space between words.
TRANSLATION (English sources): natural, clear Amharic news language; keep every number, amount, name, title and place EXACTLY as in the source.
SKIP (not news) ONLY: contact details (addresses, phone/fax numbers, e-mails, websites), clearing-system / submission instructions (how and where to send forms) and legal disclaimers. KEEP every outcome, amount, rate, price, ratio, total, deadline and term of the deal or decision — those are the news.
FORBIDDEN: padding such as "ተጨማሪ መረጃዎች እየወጡ ሲሆን…", "ጉዳዩን እየተከታተልን ነው", "details are developing"; repeating a fact; anything not in the material.
NUMBERS: write every number, amount, percentage and year as digits (6,000 ብር, 14, 7.735) so they can be checked.
Each body sentence is one subtitle line (8–16 words). Also give 2 alternative hooks (each a complete sentence of at most 9 words).${studio === "panel" ? `\n"speakers" lists who says each line, in order: hook, every body line, cta (values "A" or "B", alternate).` : ""}
Return JSON: {"title":"short Amharic headline","hook":"...","body":["...","..."],"cta":"...","altHooks":["...","..."]${studio === "panel" ? ',"speakers":["A","B"]' : ""}}`;
      // numbers that may legitimately appear: the sources, their rounded forms and the computed Ethiopian dates
      const grounding = `${g.title} ${g.summary} ${allTexts.join(" ")} ${roundedForms(allTexts.join(" "))} ${table}`;
      let data: any = await scriptJSON(ctx.llmJSON, ctx.SYS, prompt, "am", grounding);
      const allOut = (d: any) => [d?.title, d?.hook, ...(Array.isArray(d?.body) ? d.body : []), d?.cta].join(" \n ");
      // completeness: every figure of the main article (dates excluded — they are converted to the Ethiopian calendar)
      // contact details and procedural boilerplate are not news: their numbers are never required
      let mainText = (g.texts.find((t) => t.words >= 150) || g.texts[0]).text.split(/\n+|(?<=[.።])\s+/).filter((s) => !CONTACT.test(s)).join(" ");
      for (const f of facts) if (f.label !== "publication date") mainText = mainText.split(f.label).join(" ");
      const srcText = allTexts.join(" ");
      const missing = (d: any) => missingNumbers(mainText, allOut(d));
      let bad = inventedNumbers(allOut(data), grounding), miss = missing(data), units = unitMismatches(srcText, allOut(data));
      if (bad.length || miss.length || units.length) {
        const fix = `${prompt}\n\nIMPORTANT — revise your previous draft:${bad.length ? `\n- It contained numbers that are NOT in the source material: ${bad.join(", ")}. Remove or correct them.` : ""}${miss.length ? `\n- It left out these figures that ARE in the material: ${miss.slice(0, 15).join(", ")}. Add sentences that report each of them correctly, with what they refer to.` : ""}${units.length ? `\n- These figures have the WRONG unit compared with the material: ${units.join(", ")}. Use exactly the unit the material gives.` : ""}\nKeep everything else accurate and complete.`;
        const d2 = await ctx.llmJSON(sysFor(ctx.SYS, "am"), fix);
        const b2 = inventedNumbers(allOut(d2), grounding), m2 = missing(d2), u2 = unitMismatches(srcText, allOut(d2));
        if (Array.isArray(d2?.body) && d2.body.length && b2.length + m2.length + u2.length < bad.length + miss.length + units.length) { data = d2; bad = b2; miss = m2; units = u2; }
      }
      let body: string[] = dropFiller((Array.isArray(data?.body) ? data.body : []).map((x: any) => String(x || "").trim()));
      let closing = dropFiller([String(data?.cta || "")])[0] || "";
      if (/ሚዛን ሚዲያ|mizan|መልካም (ጊዜ|ቀን|ምሽት)|ተከታተሉን|ይከታተሉን|ይከታተሉ|ሰብስክራይብ|ላይክ|ቻናላችን|አመሰግናለሁ|እናመሰግናለን|ደህና (ሁኑ|ሰንብቱ)/i.test(closing)) closing = ""; // a sign-off, not a conclusion
      if (closing && !body.includes(closing)) body.push(closing);
      const d: Draft = { title: String(data?.title || g.title), hook: dropFiller([String(data?.hook || "")])[0] || "", body, altHooks: Array.isArray(data?.altHooks) ? data.altHooks.slice(0, 3).map((x: any) => String(x || "").trim()) : [] };

      // ---------------- GATE 2: automatic repair — code fixes + up to 3 model repair rounds, until 0 errors
      let fixed = 0;
      const codeFix = (x: Draft) => {
        const one = (l: string, isTitle = false) => {
          let s = punct(l); const gy = gregYears(s); s = gy.line; fixed += gy.fixes; const pd = percentDigits(s); s = pd.line; fixed += pd.fixes;
          const a = spelling(s); s = a.line; const i = institutions(s, nbe); s = i.line; const dt = fixDates(s, facts, srcDays); s = dt.line;
          fixed += a.fixes + i.fixes + dt.fixes + (s !== l && !a.fixes && !i.fixes && !dt.fixes ? 1 : 0);
          return isTitle ? s.replace(/[።]+$/, "") : endStop(s);
        };
        x.title = one(x.title, true); x.hook = one(x.hook); x.body = x.body.map((l) => one(l)).filter(Boolean); x.altHooks = x.altHooks.map((l) => one(l));
      };
      type Issue = { at: string; text: string; problems: string[] };
      const issues = (x: Draft): Issue[] => {
        const out: Issue[] = [];
        const hp = hookProblems(x.hook); if (hp.length) out.push({ at: "hook", text: x.hook, problems: hp });
        [x.title, ...x.body].forEach((l, k) => {
          const p: string[] = [];
          const inv = inventedNumbers(l, grounding); if (inv.length) p.push(`numbers not in the sources: ${inv.join(", ")}`);
          const um = unitMismatches(srcText, l); if (um.length) p.push(`wrong unit for: ${um.join(", ")}`);
          if (needsRepair(l)) p.push("contains foreign letters or an untranslated foreign word");
          if (fixDates(l, facts, srcDays).unsupportedDay) p.push("names a weekday that the sources do not give — remove it");
          const ud = unverifiedDates(l, facts); if (ud.length) p.push(`date(s) not in the sources: ${ud.join(", ")} — use the exact date from the DATE TABLE or remove it`);
          if (LONG_TOKEN.test(l)) p.push("two words seem glued together — separate them");
          const cp = k > 0 ? copiedRun(l, srcIdx) : ""; if (cp) p.push(`copied word for word from the source ("${cp.split(" ").slice(0, 10).join(" ")}…") — rewrite this sentence completely in your own professional Amharic, same facts, as a complete sentence`);
          const fp = futureAsPast(l, future); if (fp) p.push(`${fp} is a future/planned date (today is ${today}) — write it as planned/expected, not as already done`);
          const ac = addedConcepts(l, srcText); if (ac.length) p.push(`adds a concept no source mentions: ${ac.join(", ")} — remove it and keep the source's own wording`);
          if (longList(l)) p.push("lists too many items — name the 3–4 most important and summarize the rest (\"እና ሌሎችም\" or the total the source states)");
          if (p.length) out.push({ at: k === 0 ? "title" : `body ${k}`, text: l, problems: p });
        });
        const whole = [x.title, x.hook, ...x.body].join(" ");
        const dz = droppedZones(srcText, whole);
        if (dz.length) out.push({ at: "scope", text: "(whole script)", problems: [`the sources limit this to the ${dz.join(", ")} zone(s) — name them exactly where the figures/measures are given; do not widen it to the whole region`] });
        else if (widenedScope(srcText, whole)) out.push({ at: "scope", text: "(whole script)", problems: ["the sources limit this to specific zones — name those zones exactly; do not widen it to the whole region"] });
        if (outletCore && !x.body.slice(0, 2).some((l) => l.includes(outletCore))) out.push({ at: "body 1", text: x.body[0] || "", problems: [`the first sentence must name the outlet: "${outlet} እንደዘገበው፣ …"`] });
        if (deduction && /ቅናሽ/.test(whole) && !/ቅናሽ/.test(srcText)) out.push({ at: "meaning", text: "(whole script)", problems: ["\"ቅናሽ\" (discount) is wrong here — these are deductions/contributions (ተቆራጭ / መዋጮ); use the source's meaning"] });
        if (deduction && /አዋጭ/.test(whole) && !/አዋጭ/.test(srcText)) out.push({ at: "meaning", text: "(whole script)", problems: ["\"አዋጭ\" (profitable) changes the meaning — use the source's wording"] });
        const fl = feeListRun(x.body, deduction); if (fl) out.push({ at: `body ${fl.from + 1}–${fl.to + 1}`, text: x.body.slice(fl.from, fl.to + 1).join(" / "), problems: [`these ${fl.to - fl.from + 1} consecutive sentences are all about payments/deductions/taxes — compress them into AT MOST TWO sentences naming the 3–4 most important examples${totals.length ? ` and the total the source states (${totals.join(", ")})` : ` (add "እና ሌሎችም")`}`] });
        const tm = totals.filter((n) => !new RegExp(`(?<!\\d)${n}(?!\\d)`).test(whole)); if (tm.length) out.push({ at: "total", text: "(whole script)", problems: [`keep the total the source states for the list: ${tm.join(", ")} (e.g. "${tm[0]} የሚጠጉ የገቢ ምንጮች")`] });
        const so = sameOpenings(x.body); if (so) out.push({ at: `body ${so.from + 1}–${so.to + 1}`, text: x.body.slice(so.from, so.to + 1).join(" / "), problems: [`${so.to - so.from + 1} sentences in a row start with "${so.word}" — merge them into 1–2 flowing sentences`] });
        if ([x.hook, x.body[0] || ""].some(vagueOpening)) out.push({ at: "body 1", text: x.body[0] || x.hook, problems: ["the opening says \"ሀገሪቱ\" without naming the country — name it (\"ኢትዮጵያ\") or the main actor explicitly"] });
        const lm = laws.filter((n) => !whole.replace(/\s/g, "").includes(n)); if (lm.length) out.push({ at: "background", text: "(whole script)", problems: [`add the law/regulation number(s) from the source: ${lm.join(", ")} (e.g. "በአዋጅ ቁጥር ${lm[0]}")`] });
        // completeness (soft): key figures of the main article that the script leaves out
        const mi = missing({ ...x, cta: "" }); if (mi.length) out.push({ at: "completeness", text: "(whole script)", problems: [`these figures from the main source are missing — add one clear sentence for each, saying what it refers to: ${mi.slice(0, 12).join(", ")}`] });
        return out;
      };
      codeFix(d);
      // one editorial pass by an Amharic copy editor (spelling, grammar, glued words) — facts and numbers may not change
      try {
        const ed = await ctx.llmJSON(sysFor(ctx.SYS, "am"), `You are a senior Amharic news copy editor at a national TV station. Correct ONLY language errors in each line: misspelled words (e.g. "ሆረዋል" → "ሆነዋል"), wrong verb/noun forms, broken grammar, two words glued together (e.g. "ኢትዮጵያልዩ" → "ኢትዮጵያ ልዩ"), missing spaces, wrong punctuation (the full stop is ። and never "::"), institution names (the central bank of Ethiopia = የኢትዮጵያ ብሔራዊ ባንክ). Do NOT change any fact, number, date, name or unit, do not add or remove information, keep each line one sentence.\n${JSON.stringify({ title: d.title, hook: d.hook, body: d.body, altHooks: d.altHooks })}\nReturn JSON with the same keys and the same number of body lines and altHooks: {"title":"...","hook":"...","body":["..."],"altHooks":["..."]}`);
        const take = (orig: string, nw: any) => { const s = String(nw || "").trim(); if (!s || s === orig || needsRepair(s) || digitsOf(s) !== digitsOf(orig)) return orig; const r = wordCount(s) / Math.max(1, wordCount(orig)); if (r < 0.6 || r > 1.6) return orig; fixed++; return s; };
        if (ed && Array.isArray(ed.body) && ed.body.length === d.body.length) { d.title = take(d.title, ed.title); const h = take(d.hook, ed.hook); if (hookProblems(h).length <= hookProblems(d.hook).length) d.hook = h; d.body = d.body.map((l, k) => take(l, ed.body[k])); if (Array.isArray(ed.altHooks)) d.altHooks = d.altHooks.map((l, k) => take(l, ed.altHooks[k])); codeFix(d); }
      } catch { /* editor unavailable — the code checks still run */ }
      for (let round = 0; round < 3; round++) {
        const list = issues(d); if (!list.length) break;
        try {
          const ask = `${material.slice(0, 12_000)}\n\n=== DATE TABLE ===\n${table}\n\n=== END OF SOURCES ===\nYou are fixing an Amharic TV news script before it goes on air. Fix EVERY problem listed below, using ONLY the sources above. Keep all other lines, facts, numbers, names and units unchanged.\n${list.map((x) => `- [${x.at}] "${x.text}" → ${x.problems.join("; ")}`).join("\n")}\nRules: rewrite in your OWN words — never 8+ consecutive words from a source, never fragments cut at "፤"; planned/future dates stay future (today is ${today}); the hook is ONE complete sentence of at most 9 words ending with ። (never a dangling "እንዳስታወቀው፣" clause); Ge'ez letters only; dates only as in the DATE TABLE; no number that is not in the sources.\nCurrent script: ${JSON.stringify({ title: d.title, hook: d.hook, body: d.body })}\nReturn the full corrected script as JSON: {"title":"...","hook":"...","body":["..."]}`;
          const r = await ctx.llmJSON(sysFor(ctx.SYS, "am"), ask);
          if (!r || !Array.isArray(r.body) || r.body.length < Math.ceil(d.body.length * 0.7)) continue;
          const cand: Draft = { title: String(r.title || d.title), hook: String(r.hook || d.hook), body: dropFiller(r.body.map((x: any) => String(x || "").trim())), altHooks: d.altHooks };
          const before = fixed; codeFix(cand);
          const hard = (l: Issue[]) => l.filter((x) => x.at !== "completeness").length, after = issues(cand);
          if (hard(after) <= hard(list) && (hard(after) < hard(list) || missing({ ...cand, cta: "" }).length < missing({ ...d, cta: "" }).length)) { Object.assign(d, cand); fixed += list.length; } else fixed = before;
        } catch { break; }
      }
      // final proofread — language only: glued words, distorted phrases, unclear subjects; facts and numbers locked
      try {
        const before = issues(d).filter((x) => x.at !== "completeness").length;
        const pr = await ctx.llmJSON(sysFor(ctx.SYS, "am"), `You are the final proofreader of an Amharic TV news script. Fix ONLY language: words glued together (e.g. "አጠናክረውቀጥለዋል" → "አጠናክረው ቀጥለዋል"), distorted or wrong phrases (e.g. "ለአደጋው ማገቢያ" → "ለአደጋ ምላሽ"), confused subjects or possessives (e.g. "የነበረችው ኢትዮጵያ፣ መንግሥታት…"), self-referring or contradictory phrases (e.g. "በደንብ ቁጥር 576/2018 መሠረት የተቋቋመው ይህ ደንብ" → "ደንብ ቁጥር 576/2018"), colloquial words (→ formal broadcast Amharic). Do NOT change any fact, number, date, name or unit; do not add or remove information; keep one sentence per line and the same number of lines.\n${JSON.stringify({ title: d.title, hook: d.hook, body: d.body })}\nReturn JSON: {"title":"...","hook":"...","body":["..."]}`);
        if (pr && Array.isArray(pr.body) && pr.body.length === d.body.length) {
          const take = (orig: string, nw: any) => { const s = String(nw || "").trim(); if (!s || needsRepair(s) || digitsOf(s) !== digitsOf(orig)) return orig; const r = wordCount(s) / Math.max(1, wordCount(orig)); return r < 0.6 || r > 1.5 ? orig : s; };
          const cand: Draft = { title: take(d.title, pr.title), hook: take(d.hook, pr.hook), body: d.body.map((l, k) => take(l, pr.body[k])), altHooks: d.altHooks };
          codeFix(cand);
          if (issues(cand).filter((x) => x.at !== "completeness").length <= before) { Object.assign(d, cand); fixed++; }
        }
      } catch { /* proofreader unavailable */ }
      // last line of defence — whatever is still wrong is fixed in code (never shown to the creator as a warning)
      if (hookProblems(d.hook).length) {
        const alt = [...d.altHooks, ...d.body.slice(0, 2), endStop(d.title)].find((h) => !hookProblems(h).length && !inventedNumbers(h, grounding).length);
        d.hook = alt || endStop(d.title.split(/\s+/).slice(0, 9).join(" ").replace(/[፣,]$/, "")); fixed++;
      }
      let dropped = 0;
      d.body = d.body.map((l) => (fixDates(l, facts, srcDays).unsupportedDay ? (fixed++, endStop(dropWeekday(l))) : l))
        .filter((l) => { const badLine = inventedNumbers(l, grounding).length || unitMismatches(srcText, l).length || unverifiedDates(l, facts).length; if (badLine) dropped++; return !badLine; })
        .map((l) => (needsRepair(l) ? (fixed++, clean(l)) : l));
      d.body = d.body.map((l) => (addedConcepts(l, srcText).includes("የዋጋ ንረት") ? (fixed++, endStop(dropInflation(l))) : l));
      { const li = insertLawNumbers(d.body, lawRefs(srcJoined)); d.body = li.body; fixed += li.fixes; }
      if (outletCore && d.body.length && !d.body.slice(0, 2).some((l) => l.includes(outletCore))) { d.body[0] = `${outlet} እንደዘገበው፣ ${d.body[0].replace(/^(ምንጮች|መረጃዎች)\s+እንደ(ገለጹት|ጠቆሙት|ዘገቡት)[፣,]?\s*/, "")}`; fixed++; }
      // TikTok news gate (rule 14): a sensitive story names its outlet in the title and the first 3 seconds (hook)
      if (outletCore && isSensitiveNews([d.title, d.hook, ...d.body].join(" "))) {
        if (!d.hook.includes(outletCore)) { d.hook = `${outletCore}፦ ${d.hook}`; fixed++; }
        if (!d.title.includes(outletCore)) { d.title = `${outletCore}፦ ${d.title}`; fixed++; }
      }
      const rnd = (l: string) => { const r = roundLong(l); fixed += r.fixes; return groupThousands(r.line); };
      const script: any = { title: rnd(clean(d.title)), hook: rnd(clean(d.hook)), body: d.body.map((l) => rnd(clean(l))).filter(Boolean), cta: "", altHooks: d.altHooks.filter((h) => !hookProblems(h).length).map((h) => clean(h)) };
      if (studio === "panel" && Array.isArray(data?.speakers)) script.speakers = data.speakers.slice(0, script.body.length + 2);
      const left = issues({ title: script.title, hook: script.hook, body: script.body, altHooks: [] }).filter((x) => x.at !== "completeness" && !x.problems.every((p) => /glued/.test(p)));
      const remaining = left.length;
      const notes = left.flatMap((x) => x.problems.map((p) => `${x.at === "hook" ? "Hook" : x.at === "title" ? "ርዕስ" : /^body/.test(x.at) ? `መስመር ${x.at.replace("body ", "")}` : "ጠቅላላ"}፦ ${problemLabel(p)}`)).slice(0, 8);
      const scriptWords = wordCount([script.hook, ...script.body].join(" "));
      // last wording pass: lead-in tags and known unnatural phrasings never reach the screen or the voice
      const leadIn = (x: string) => { let t = String(x || ""); for (let k = 0; k < 2; k++) t = t.replace(/^\s*[^\s:：፡፦።]{1,24}(?:\s+[^\s:：፡፦።]{1,24}){0,2}\s*[:：፡፦]+(?!\d)\s*[-–—]*\s*(?=\S)/, ""); return t; };
      const tidy = (x: string) => String(x || "")
        .replace(/በፈረንጅ\s*(?:አመታት|ዓመታት|አመት|ዓመት|አቆጣጠር)\s*(?:በ)?(\d{4})/g, "እ.ኤ.አ. በ$1")
        .replace(/በፈረንጆ(?:ቹ|ች)\s*(?:አቆጣጠር|ዘመን\s*አቆጣጠር)\s*(?:በ)?(\d{4})/g, "እ.ኤ.አ. በ$1")
        .replace(/የተወጣው/g, "የወጣው").replace(/የተወጣ(ውን|ው|ዉ)?(?=\s|$)/g, (_m, e) => "የወጣ" + (e || ""));
      script.title = tidy(leadIn(script.title)); script.hook = tidy(leadIn(script.hook));
      script.body = script.body.map(tidy); script.cta = tidy(script.cta);
      res.json({
        script,
        seconds: Math.max(20, Math.round((scriptWords / 1.9) / 5) * 5), // ≈1.9 spoken Amharic words per second
        article: {
          full: !feedOnly, feedOnly, pulledWords: g.pulled, primaryWords: g.primaryWords, scriptWords, sources: g.sources,
          verified: { sources: fullSources, errors: remaining, fixed: fixed + dropped, notes },
          unverifiedRemoved: dropped, notice: "",
        },
      });
    } catch (e) { ctx.fail(res, e); }
  });
}
