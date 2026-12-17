// Mizan Media features: hourly news radar, weather, category guardrail, evidence-photo analysis.
import type { Express, Response } from "express";
import path from "node:path";
import fs from "node:fs";
import { geminiEnabled, geminiVision } from "./gemini";

type Ctx = { MEDIA: string; runAI: (p: any, t?: number) => Promise<any>; llmJSON: (s: string, p: string) => Promise<any>; SYS: string; fail: (res: Response, e: any) => void };

export const CATEGORIES: Record<string, { am: string; en: string; kw: RegExp }> = {
  news: { am: "ዜና", en: "News", kw: /./ },
  sport: { am: "ስፖርት", en: "Sport", kw: /ስፖርት|ኳስ|እግር ኳስ|ጎል|ሊግ|ዋንጫ|ሩጫ|ማራቶን|አትሌት|ቡድን|ተጫዋች|ጨዋታ|አሰልጣኝ|ባርሳ|ማንቸስተር|አርሰናል|ቼልሲ|ሊቨርፑል|ማድሪድ|ሮናልዶ|ሜሲ|ኦሎምፒክ|football|soccer|goal|league|cup|match|coach|athlet|marathon|olympic|fifa|uefa|premier league|nba|tennis/i },
  economic: { am: "ኢኮኖሚ", en: "Economic", kw: /ኢኮኖሚ|ብር|ዶላር|ምንዛሪ|ዋጋ|ንግድ|ገበያ|ባንክ|ኢንቨስት|ግብር|ታክስ|ዋጋ ግሽበት|ነዳጅ|ቡና ኤክስፖርት|ኤክስፖርት|ኢምፖርት|ብድር|IMF|economy|inflation|bank|market|trade|export|import|price|dollar|birr|invest|tax|stock|oil|gdp|loan|budget/i },
  political: { am: "ፖለቲካ", en: "Political", kw: /ፖለቲካ|መንግስት|መንግሥት|ምርጫ|ፓርቲ|ፓርላማ|ጠቅላይ ሚኒስትር|ፕሬዚዳንት|ሚኒስትር|ዲፕሎማሲ|ግጭት|ጦርነት|ሰላም ስምምነት|ክልል|ሕገ መንግሥት|ፋኖ|ህወሓት|ብልጽግና|politic|government|election|parliament|minister|president|diplomat|war|conflict|ceasefire|sanction|senate|congress|party/i },
  tech: { am: "ቴክኖሎጂ", en: "Tech", kw: /ቴክኖሎጂ|ስልክ|አፕ|ኢንተርኔት|ሶፍትዌር|ኮምፒውተር|AI|አርቴፊሻል|ቲክቶክ|ፌስቡክ|ዩቲዩብ|ቴሌብር|ኢትዮ ቴሌኮም|ሳፋሪኮም|ሮቦት|ሳተላይት|technology|tech|phone|app|internet|software|computer|artificial intelligence|chatgpt|google|apple|samsung|crypto|bitcoin|startup|satellite|robot|cyber/i },
  social: { am: "ማህበራዊ", en: "Social", kw: /ማህበራዊ|ጤና|ትምህርት|ቤተሰብ|ባህል|ሃይማኖት|በዓል|ሰርግ|ወጣት|ሴቶች|ህፃናት|ስደት|ስደተኛ|ረሃብ|ድርቅ|ጎርፍ|ሆስፒታል|ትምህርት ቤት|ዩኒቨርሲቲ|ምግብ|ፋሽን|ሙዚቃ|ፊልም|አርቲስት|health|school|education|family|culture|religio|festival|wedding|youth|women|children|migra|refugee|drought|flood|hunger|hospital|music|film|artist/i },
};
const CAT_IDS = ["news", "sport", "economic", "political", "tech", "social"];

function kwCategory(text: string): { id: string; hits: number } {
  let best = { id: "news", hits: 0 };
  for (const id of CAT_IDS.slice(1)) {
    const m = text.match(new RegExp(CATEGORIES[id].kw.source, "gi"));
    const n = m ? m.length : 0;
    if (n > best.hits) best = { id, hits: n };
  }
  return best;
}

const dec = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#39;|&#039;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#8211;/g, "–").replace(/&#8217;/g, "’").replace(/&nbsp;/g, " ").trim();

const FEEDS = [
  { id: "bbc-am", name: "BBC News አማርኛ", scope: "et", url: "https://feeds.bbci.co.uk/amharic/rss.xml" },
  { id: "gn-et", name: "Google News — Ethiopia", scope: "et", url: "https://news.google.com/rss/search?q=Ethiopia+when:1d&hl=en-US&gl=US&ceid=US:en" },
  { id: "bbc-world", name: "BBC World", scope: "world", url: "https://feeds.bbci.co.uk/news/world/rss.xml" },
  { id: "aj", name: "Al Jazeera", scope: "world", url: "https://www.aljazeera.com/xml/rss/all.xml" },
  { id: "gn-tech", name: "Google News — Technology", scope: "world", url: "https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=en-US&gl=US&ceid=US:en" },
  { id: "gn-sport", name: "Google News — Sports", scope: "world", url: "https://news.google.com/rss/headlines/section/topic/SPORTS?hl=en-US&gl=US&ceid=US:en" },
  { id: "gn-biz", name: "Google News — Business", scope: "world", url: "https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=en-US&gl=US&ceid=US:en" },
];

type NewsItem = { id: string; title: string; titleAm: string; summary: string; link: string; source: string; scope: string; at: string; category: string };
let radar: { at: number; data: any } | null = null;
let radarBusy: Promise<any> | null = null;
// Amharic headline + category per English title, so a refresh only sends NEW headlines to the LLM (saves free quota)
const amCache = new Map<string, { am: string; c: string; t: number }>();
const idOf = (t: string) => { let h = 0; for (const ch of t.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) | 0; return (h >>> 0).toString(36); };
export const RADAR_TTL = 20 * 60 * 1000;   // rebuild the radar at most every 20 min
const FRESH_H = 3;                          // older than 3 h → replaced by newer stories
const MIN_PER_SCOPE = 8;                    // if a side has fewer fresh stories, top up with the next newest (max 12 h old)

async function fetchFeed(f: (typeof FEEDS)[number]): Promise<NewsItem[]> {
  const r = await fetch(f.url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(12000) });
  const xml = await r.text();
  return Array.from(xml.matchAll(/<item>([\s\S]*?)<\/item>/g)).slice(0, 30).map((m, i) => {
    const b = m[1];
    const get = (tag: string) => dec((b.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`)) || [])[1] || "");
    let title = get("title"); let source = f.name;
    const srcTag = get("source");
    if (f.id.startsWith("gn") && srcTag) { source = srcTag; title = title.replace(new RegExp(`\\s+-\\s+${srcTag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`), ""); }
    const pub = get("pubDate");
    const at = pub ? new Date(pub).toISOString() : new Date().toISOString();
    const summary = f.id.startsWith("gn") ? "" : get("description").slice(0, 280);
    const guess = f.id === "gn-tech" ? "tech" : f.id === "gn-sport" ? "sport" : f.id === "gn-biz" ? "economic" : kwCategory(`${title} ${summary}`).id;
    return { id: `${f.id}-${idOf(title || String(i))}`, title, titleAm: f.id === "bbc-am" ? title : "", summary, link: get("link"), source, scope: f.scope, at, category: guess };
  });
}

async function buildRadar(ctx: Ctx) {
  const results = await Promise.allSettled(FEEDS.map(fetchFeed));
  let items = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  const now = Date.now(), hrs = (x: NewsItem) => (now - new Date(x.at).getTime()) / 3600000;
  const seen = new Set<string>();
  items = items.filter((x) => x.title && hrs(x) <= 12 && hrs(x) > -1 && !seen.has(x.title.toLowerCase().slice(0, 60)) && seen.add(x.title.toLowerCase().slice(0, 60)))
    .sort((a, b) => +new Date(b.at) - +new Date(a.at));
  // freshness: only the last 3 hours; top a side up with the next newest only when it is thin
  const pick = (scope: string) => {
    const all = items.filter((x) => x.scope === scope), fresh = all.filter((x) => hrs(x) <= FRESH_H);
    return (fresh.length >= MIN_PER_SCOPE ? fresh : all.slice(0, Math.max(MIN_PER_SCOPE, fresh.length))).slice(0, 20);
  };
  items = [...pick("et"), ...pick("world")];
  // Amharic headline + category: cached ones reuse the earlier answer, only new titles go to the LLM
  for (const x of items) { const c = amCache.get(x.title); if (c) { if (!x.titleAm) x.titleAm = c.am; if (CAT_IDS.includes(c.c)) x.category = c.c; } }
  const todo = items.filter((x) => !amCache.has(x.title));
  if (todo.length) try {
    const list = todo.map((x, i) => `${i}. ${x.title}${x.summary ? " — " + x.summary.slice(0, 120) : ""}`).join("\n");
    const out = await ctx.llmJSON(ctx.SYS, `Classify each news headline into exactly one Mizan Media category: news (general/disaster/crime/other), sport, economic, political, tech, social. Also write a short neutral Amharic headline (max 12 words, Ge'ez script, keep names accurate, no exaggeration).
Headlines:
${list}
Return JSON: {"items":[{"i":0,"c":"sport","am":"..."}]}`);
    for (const r of out.items || []) {
      const it = todo[Number(r.i)]; if (!it) continue;
      if (CAT_IDS.includes(r.c)) it.category = r.c;
      if (r.am && !it.titleAm) it.titleAm = String(r.am);
      amCache.set(it.title, { am: it.titleAm, c: it.category, t: now });
    }
  } catch (e) { console.error("radar llm", e); }
  amCache.forEach((v, k) => { if (now - v.t > 48 * 3600 * 1000) amCache.delete(k); });
  const ok = results.map((r, i) => ({ name: FEEDS[i].name, url: FEEDS[i].url, ok: r.status === "fulfilled" && r.value.length > 0 }));
  return { observed_at: new Date().toISOString(), next_refresh_at: new Date(Date.now() + RADAR_TTL).toISOString(), fresh_hours: FRESH_H, sources: ok, items };
}

const WCODE: Record<number, string> = { 0: "ፀሐያማ", 1: "ብዙም ደመና የሌለው", 2: "ከፊል ደመናማ", 3: "ደመናማ", 45: "ጭጋጋማ", 48: "ጭጋጋማ", 51: "ካፊያ", 53: "ካፊያ", 55: "ካፊያ", 61: "ቀላል ዝናብ", 63: "ዝናብ", 65: "ከባድ ዝናብ", 71: "በረዶ", 80: "ዝናብ", 81: "ዝናብ", 82: "ከባድ ዝናብ", 95: "ነጎድጓድ", 96: "ነጎድጓድ", 99: "ነጎድጓድ" };
const CITIES = [
  { name: "አዲስ አበባ", lat: 9.03, lon: 38.74 }, { name: "ባሕር ዳር", lat: 11.59, lon: 37.39 }, { name: "መቀሌ", lat: 13.5, lon: 39.47 },
  { name: "ሀዋሳ", lat: 7.06, lon: 38.48 }, { name: "ድሬዳዋ", lat: 9.6, lon: 41.85 }, { name: "ጎንደር", lat: 12.6, lon: 37.47 },
  { name: "አዳማ", lat: 8.54, lon: 39.27 }, { name: "ጅማ", lat: 7.67, lon: 36.83 },
];
let weather: { at: number; data: any } | null = null;
const METNO: [RegExp, string][] = [[/thunder/, "ነጎድጓድ"], [/snow|sleet/, "በረዶ"], [/heavyrain/, "ከባድ ዝናብ"], [/lightrain/, "ቀላል ዝናብ"], [/rain/, "ዝናብ"], [/fog/, "ጭጋጋማ"], [/partlycloudy/, "ከፊል ደመናማ"], [/fair/, "ብዙም ደመና የሌለው"], [/cloudy/, "ደመናማ"], [/clearsky/, "ፀሐያማ"]];
async function fromOpenMeteo() {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${CITIES.map((c) => c.lat).join(",")}&longitude=${CITIES.map((c) => c.lon).join(",")}&current=temperature_2m,weather_code&timezone=Africa%2FAddis_Ababa`;
  const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
  const j = await r.json();
  if (!r.ok || j?.error) throw new Error(j?.reason || `open-meteo ${r.status}`);
  const arr = Array.isArray(j) ? j : [j];
  const cities = arr.filter((x: any) => typeof x?.current?.temperature_2m === "number").map((x: any, i: number) => ({ name: CITIES[i].name, temp: Math.round(x.current.temperature_2m), code: x.current.weather_code ?? 0, text: WCODE[x.current.weather_code ?? 0] || "" }));
  if (cities.length < CITIES.length) throw new Error("open-meteo incomplete");
  return { source: "Open-Meteo", url: "https://open-meteo.com", cities };
}
async function fromMetNo() {
  const out = await Promise.all(CITIES.map(async (c) => {
    try {
      const r = await fetch(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${c.lat}&lon=${c.lon}`, { headers: { "User-Agent": "MizanMediaStudio/1.0 negisubsisay@gmail.com" }, signal: AbortSignal.timeout(10000) });
      const j: any = await r.json();
      const ts = j?.properties?.timeseries?.[0]?.data;
      const temp = ts?.instant?.details?.air_temperature;
      if (typeof temp !== "number") return null;
      const sym = String(ts?.next_1_hours?.summary?.symbol_code || ts?.next_6_hours?.summary?.symbol_code || "");
      return { name: c.name, temp: Math.round(temp), code: -1, text: (METNO.find(([re]) => re.test(sym)) || [0, ""])[1] };
    } catch { return null; }
  }));
  const cities = out.filter(Boolean) as any[];
  if (!cities.length) throw new Error("met.no failed");
  return { source: "MET Norway", url: "https://api.met.no", cities };
}
async function fetchWeather() {
  if (weather && Date.now() - weather.at < 30 * 60 * 1000) return weather.data;
  let base: any;
  try { base = await fromOpenMeteo(); } catch { try { base = await fromMetNo(); } catch (e) { if (weather) return weather.data; throw e; } }
  const data = { ...base, observed_at: new Date().toISOString() };
  weather = { at: Date.now(), data };
  return data;
}

export function registerMizan(app: Express, ctx: Ctx) {
  app.get("/api/news-radar", async (req, res) => {
    try {
      const force = req.query.refresh === "1";
      if (!force && radar && Date.now() - radar.at < RADAR_TTL) return res.json(radar.data);
      if (!radarBusy) radarBusy = buildRadar(ctx).then((d) => { radar = { at: Date.now(), data: d }; return d; }).finally(() => { radarBusy = null; });
      res.json(await radarBusy);
    } catch (e) { ctx.fail(res, e); }
  });

  app.get("/api/weather", async (_req, res) => {
    try { res.json(await fetchWeather()); } catch (e) { ctx.fail(res, e); }
  });

  // Smart category guardrail: does the topic fit the selected Mizan Media category?
  app.post("/api/category-check", async (req, res) => {
    try {
      const { topic = "", category = "news", script = "" } = req.body || {};
      const text = `${topic} ${script}`.slice(0, 1500);
      let out: any = null;
      try {
        out = await ctx.llmJSON(ctx.SYS, `A Mizan Media creator selected the category "${category}" for this topic. Categories: news (general news, disasters, crime, anything not fitting the others), sport, economic, political, tech, social.
Topic/script: """${text}"""
Decide the single best category. "match" is true if the selected category is acceptable (for "news" accept anything newsworthy unless it is clearly one of the specific categories).
Return JSON: {"best":"sport","match":false,"confidence":0.0-1.0,"reason":"one short Amharic sentence"}`);
      } catch {}
      if (!out || !CAT_IDS.includes(out.best)) {
        const k = kwCategory(text);
        out = { best: k.hits ? k.id : category, match: !k.hits || k.id === category || category === "news" && k.hits < 2, confidence: k.hits ? Math.min(0.9, 0.5 + k.hits * 0.15) : 0.4, reason: k.hits ? `ርዕሱ የ${CATEGORIES[k.id].am} ቃላትን ይዟል።` : "", fallback: true };
      }
      if (out.best === category) out.match = true;
      res.json({ ...out, selected: category, bestAm: CATEGORIES[out.best]?.am, selectedAm: CATEGORIES[category]?.am });
    } catch (e) { ctx.fail(res, e); }
  });

  // Evidence photo -> neutral Amharic description the script can reference
  app.post("/api/evidence-describe", async (req, res) => {
    try {
      const { url = "", note = "" } = req.body || {};
      const name = path.basename(String(url).split("?")[0]);
      const f = path.join(ctx.MEDIA, name);
      if (!name || !fs.existsSync(f)) return res.status(404).json({ message: "ፎቶው አልተገኘም" });
      const ext = name.split(".").pop()!.toLowerCase();
      const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
      const system = "You describe evidence photos for a careful Amharic news desk. Describe only what is visible. Never identify private people by name. Note visible text, numbers, dates and logos.";
      const prompt = `Describe this image for a TV presenter who will discuss it on air. ${note ? `Creator's note: ${note}.` : ""}
Return ONLY JSON: {"desc":"2-3 neutral Amharic sentences of what is visible (text, numbers, places, objects)","kind":"photo|screenshot|document|chart","caution":"one short Amharic sentence on what cannot be verified from the image alone"}`;
      const text = geminiEnabled()
        ? await geminiVision(fs.readFileSync(f), mime, system, prompt)
        : String((await ctx.runAI({ mode: "vision", file: f, mime, system, prompt }, 120000)).text || "");
      const t = String(text || ""); const s = t.indexOf("{"), e = t.lastIndexOf("}");
      let d: any; try { d = JSON.parse(t.slice(s, e + 1)); } catch { d = { desc: t.trim().slice(0, 400), kind: "photo", caution: "" }; }
      res.json(d);
    } catch (e) { ctx.fail(res, e); }
  });
}

export function categoryPrompt(category?: string) {
  const c = category && CATEGORIES[category];
  return c ? `\nMizan Media category: ${c.en} (${c.am}). Keep the script strictly within this category.` : "";
}
