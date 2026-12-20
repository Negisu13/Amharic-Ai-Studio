// "Mizan Desk / ሚዛን ዴስክ" — standalone editorial & verification desk (upstream of the Amharic and English pages).
// Own database file (desk.db), own routes (/api/desk/*). It never calls or changes the Amharic or English page code;
// the handoff to them is a one-click Copy of verified text.
import type { Express, Request, Response, NextFunction } from "express";
import express from "express";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import Database from "better-sqlite3";

type Ctx = { llmJSON: (system: string, prompt: string) => Promise<any>; fail: (res: any, e: unknown) => void; MEDIA: string };
type Role = "editor" | "auditor";
type Who = { name: string; role: Role };

const DATA_DIR = process.env.DATA_DIR || ".";
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, "desk.db"));
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS desk_items (
  id TEXT PRIMARY KEY, stream TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'text',
  title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '',
  published_at TEXT NOT NULL DEFAULT '', archive_url TEXT NOT NULL DEFAULT '', link_status TEXT NOT NULL DEFAULT '',
  secondary_url TEXT NOT NULL DEFAULT '', media_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Draft', priority TEXT NOT NULL DEFAULT 'standard', format TEXT NOT NULL DEFAULT '',
  balance TEXT NOT NULL DEFAULT '', analysis TEXT NOT NULL DEFAULT '{}', tags TEXT NOT NULL DEFAULT '[]',
  checklist TEXT NOT NULL DEFAULT '{}', created_by TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  verified_at TEXT NOT NULL DEFAULT '', queued_at TEXT NOT NULL DEFAULT '', copied_at TEXT NOT NULL DEFAULT '', hidden_until TEXT NOT NULL DEFAULT '',
  dedupe TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS desk_items_status ON desk_items(status);
CREATE UNIQUE INDEX IF NOT EXISTS desk_items_dedupe ON desk_items(dedupe) WHERE dedupe <> '';
CREATE TABLE IF NOT EXISTS desk_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, item_id TEXT NOT NULL, user TEXT NOT NULL, role TEXT NOT NULL,
  at TEXT NOT NULL, action TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', prev_hash TEXT NOT NULL, hash TEXT NOT NULL
);
-- the audit trail is append-only: updates and deletes are refused by the database itself
CREATE TRIGGER IF NOT EXISTS desk_log_no_update BEFORE UPDATE ON desk_log BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS desk_log_no_delete BEFORE DELETE ON desk_log BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TABLE IF NOT EXISTS desk_settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
`);
// Amharic translation of each item (view aid only — the English original is never changed)
try { db.exec("ALTER TABLE desk_items ADD COLUMN am TEXT NOT NULL DEFAULT '{}'"); } catch { /* already there */ }

const now = () => new Date().toISOString();
const uid = () => crypto.randomBytes(6).toString("hex");
const clean = (s: any) => String(s ?? "").replace(/\s+/g, " ").trim();
const J = (s: string, d: any) => { try { return JSON.parse(s); } catch { return d; } };

// ---------- settings ----------
function cleanupV2() {
  const done = db.prepare("SELECT v FROM desk_settings WHERE k='cleanup_v2'").get(); if (done) return;
  const n = db.prepare("DELETE FROM desk_items WHERE status='Draft' AND created_by='system'").run().changes;
  db.prepare("INSERT INTO desk_settings(k,v) VALUES('cleanup_v2', ?)").run(now());
  if (n) log("-", { name: "system", role: "system" }, "auto-cleanup", `${n} automatic drafts collected with the old reader were removed and will be collected again`);
}
const DEFAULTS = {
  graceHours: 12,
  leaders: ["Abiy Ahmed", "Donald Trump", "António Guterres", "Xi Jinping", "Vladimir Putin", "Volodymyr Zelensky", "William Ruto", "Emmanuel Macron", "Keir Starmer", "Narendra Modi", "Mohammed bin Salman"],
  experts: ["IMF chief economist", "World Bank economist", "Federal Reserve chair"],
  nations: ["Ethiopia", "United States", "Eritrea", "Sudan", "Somalia", "Kenya", "Egypt", "China", "Russia", "Ukraine", "Israel", "Iran"],
  breakingWords: ["breaking", "killed", "dead", "attack", "explosion", "earthquake", "coup", "resigns", "dies", "war", "ceasefire", "emergency", "sanctions", "shooting", "crash", "flood", "evacuat", "assassinat", "invasion", "missile"],
};
type Settings = typeof DEFAULTS;
function settings(): Settings {
  const r = db.prepare("SELECT v FROM desk_settings WHERE k='main'").get() as any;
  return { ...DEFAULTS, ...(r ? J(r.v, {}) : {}) };
}
const saveSettings = (s: Settings) => db.prepare("INSERT INTO desk_settings(k,v) VALUES('main',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(JSON.stringify(s));

// ---------- immutable audit trail (hash-chained) ----------
function log(item: string, who: Who | { name: string; role: string }, action: string, notes = "") {
  const prev = (db.prepare("SELECT hash FROM desk_log ORDER BY seq DESC LIMIT 1").get() as any)?.hash || "genesis";
  const at = now();
  const hash = crypto.createHash("sha256").update([prev, item, who.name, who.role, at, action, notes].join("|")).digest("hex");
  db.prepare("INSERT INTO desk_log(item_id,user,role,at,action,notes,prev_hash,hash) VALUES (?,?,?,?,?,?,?,?)").run(item, who.name, who.role, at, action, notes.slice(0, 2000), prev, hash);
}
const SYSTEM_USER = { name: "system", role: "system" };

// ---------- sign-in (one PIN per role, set in Railway → Variables) ----------
const SECRET = crypto.createHash("sha256").update(`${process.env.DESK_SECRET || ""}|${process.env.EDITOR_PIN || ""}|${process.env.AUDITOR_PIN || ""}|mizan-desk`).digest();
const sign = (p: string) => crypto.createHmac("sha256", SECRET).update(p).digest("base64url");
function token(w: Who) { const p = Buffer.from(JSON.stringify({ ...w, exp: Date.now() + 14 * 864e5 })).toString("base64url"); return `${p}.${sign(p)}`; }
function readToken(t: string): Who | null {
  const [p, s] = String(t || "").split(".");
  if (!p || !s || sign(p) !== s) return null;
  const w = J(Buffer.from(p, "base64url").toString(), null);
  return w && w.exp > Date.now() && (w.role === "editor" || w.role === "auditor") ? { name: w.name, role: w.role } : null;
}
const safeEq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
function need(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const w = readToken(String(req.headers["x-desk-token"] || ""));
    if (!w) return res.status(401).json({ message: "Please sign in to Mizan Desk." });
    if (roles.length && !roles.includes(w.role)) return res.status(403).json({ message: w.role === "editor" ? "Only an Auditor can do this." : "Only an Editor can do this." });
    (req as any).who = w; next();
  };
}
const who = (req: Request): Who => (req as any).who;

// ---------- items ----------
const CHECKS = ["primary", "secondary", "quotes", "neutral"] as const;
function row(r: any) {
  if (!r) return null;
  const am = J(r.am || "{}", {});
  // a translation made before the text was edited is stale
  if (am.src && am.src !== srcHash(r)) { delete am.title; delete am.summary; delete am.tags; }
  if (am.fullSrc && am.fullSrc !== srcHash(r)) delete am.full;
  return { ...r, analysis: J(r.analysis, {}), tags: J(r.tags, []), checklist: J(r.checklist, {}), am };
}
const srcHash = (r: any) => crypto.createHash("sha1").update(`${r.title}\n${r.body}`).digest("hex").slice(0, 12);
const getItem = (id: string) => row(db.prepare("SELECT * FROM desk_items WHERE id=?").get(id));
function isBreaking(title: string, _body = "") {
  // judged on the headline only, whole words (a word given as a stem, like "evacuat", matches its endings)
  const s = settings(), t = ` ${title.toLowerCase()} `;
  return s.breakingWords.some((w) => { const k = w.toLowerCase().trim(); if (!k) return false; const e = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); return new RegExp(`(^|[^a-z])${e}${k.length <= 7 && !/(at|ed|es)$/.test(k) ? "(s|es|ed|ing)?" : "[a-z]*"}([^a-z]|$)`).test(t); });
}
function quickTags(text: string) {
  const s = settings(), t = text.toLowerCase();
  const tags = new Set<string>();
  s.nations.forEach((n) => t.includes(n.toLowerCase()) && tags.add(n));
  s.leaders.forEach((n) => t.includes(n.toLowerCase().split(" ").slice(-1)[0]) && tags.add(n));
  return Array.from(tags).slice(0, 12);
}
function insert(it: { stream: string; kind?: string; title: string; body?: string; url?: string; source?: string; published_at?: string; media_url?: string; priority?: string; created_by: string; dedupe?: string; analysis?: any }) {
  const id = uid(), at = now();
  const title = clean(it.title).slice(0, 300); if (!title) return null;
  const pr = it.priority === "breaking" || isBreaking(title, it.body) ? "breaking" : "standard";
  try {
    db.prepare(`INSERT INTO desk_items(id,stream,kind,title,body,url,source,published_at,media_url,status,priority,tags,analysis,created_by,created_at,updated_at,dedupe)
      VALUES (?,?,?,?,?,?,?,?,?,'Draft',?,?,?,?,?,?,?)`).run(id, it.stream, it.kind || "text", title, String(it.body || "").slice(0, 20000), clean(it.url), clean(it.source), clean(it.published_at),
      clean(it.media_url), pr, JSON.stringify(quickTags(`${title} ${it.body || ""}`)), JSON.stringify(it.analysis || {}), it.created_by, at, at, it.dedupe || "");
  } catch (e: any) { if (/UNIQUE/.test(String(e?.message))) return null; throw e; }
  return id;
}

// ---------- collection streams ----------
const ent = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, "&");
const unxml = (s: string) => ent(ent(s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).replace(/<[^>]+>/g, " ")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const tag = (x: string, t: string) => { const m = x.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, "i")); return m ? unxml(m[1]) : ""; };
async function rss(url: string) {
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 MizanDesk" }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`${r.status}`);
  const x = await r.text();
  return (x.match(/<item[\s\S]*?<\/item>|<entry[\s\S]*?<\/entry>/gi) || []).map((it) => ({
    title: tag(it, "title"), link: tag(it, "link") || (it.match(/<link[^>]*href="([^"]+)"/i)?.[1] ?? ""),
    at: tag(it, "pubDate") || tag(it, "updated") || tag(it, "published"), desc: tag(it, "description") || tag(it, "summary"),
    source: tag(it, "source"), sourceUrl: it.match(/<source[^>]*url="([^"]+)"/i)?.[1] ?? "", traffic: tag(it, "ht:approx_traffic"), news: (it.match(/<ht:news_item_url>([\s\S]*?)<\/ht:news_item_url>/gi) || []).map((m) => unxml(m.replace(/<\/?ht:news_item_url>/g, ""))),
  }));
}
const GN = (q: string) => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}+when:1d&hl=en-US&gl=US&ceid=US:en`;
const OFFICIAL = [
  { source: "UN News", url: "https://news.un.org/feed/subscribe/en/news/all/rss.xml" },
  { source: "IMF", url: "https://www.imf.org/en/News/rss?language=eng" },
  { source: "The White House", url: "https://www.whitehouse.gov/feed/" },
  { source: "African Union", url: "https://au.int/en/rss.xml" },
];
const fresh = (at: string, hours = 36) => { const t = new Date(at).getTime(); return !t || Date.now() - t < hours * 3600e3; };

async function stream1(): Promise<number> {
  const s = settings(); let n = 0;
  const feeds = [
    ...OFFICIAL,
    ...s.leaders.map((l) => ({ source: `Google News · ${l}`, url: GN(`"${l}" said OR statement OR announced`), who: l })),
    ...s.experts.map((l) => ({ source: `Google News · ${l}`, url: GN(`"${l}"`), who: l })),
  ];
  const res = await Promise.allSettled(feeds.map(async (f: any) => ({ f, items: (await rss(f.url)).slice(0, f.who ? 3 : 6) })));
  for (const r of res) {
    if (r.status !== "fulfilled") continue;
    for (const it of r.value.items) {
      if (!it.title || !fresh(it.at)) continue;
      const w = r.value.f.who as string | undefined;
      let src = w ? (it.source || "Google News") : r.value.f.source;
      src = src.split(/\s+[-|–]\s+/)[0].replace(/^Welcome to (the )?/i, "").trim() || src;
      // Google News titles end with " - Publisher"; its description only repeats the title
      let title = it.title; const cut = title.lastIndexOf(" - "); if (w && cut > 20) title = title.slice(0, cut).trim();
      let body = it.desc; if (w || body.replace(/\W/g, "").startsWith(title.replace(/\W/g, "").slice(0, 30))) body = "";
      // the person must be named in the headline (search results also return unrelated stories)
      if (w) { const last = w.toLowerCase().split(" ").filter((x) => x.length > 2).slice(-1)[0] || w.toLowerCase(); if (!title.toLowerCase().includes(last)) continue; }
      const id = insert({ stream: "leaders", title, body, url: it.link, source: src, published_at: it.at ? new Date(it.at).toISOString() : "", created_by: "system", dedupe: `u:${it.link || it.title}`, analysis: r.value.f.who ? { speaker: r.value.f.who } : {} });
      if (id) { n++; log(id, SYSTEM_USER, "ingest", `Stream 1 (${r.value.f.source})`); }
    }
  }
  return n;
}
async function stream3(ctx: Ctx): Promise<number> {
  const trends: { title: string; traffic: string; geo: string; news: string[] }[] = [];
  for (const geo of ["US", "ET"]) {
    try { (await rss(`https://trends.google.com/trending/rss?geo=${geo}`)).slice(0, 12).forEach((t) => trends.push({ title: t.title, traffic: t.traffic, geo, news: t.news.slice(0, 3) })); } catch { /* feed down */ }
  }
  const yt: { title: string; channel: string; url: string; views: string }[] = [];
  const key = (process.env.YOUTUBE_API_KEY || "").trim();
  if (key) {
    for (const region of ["US", "ET"]) {
      try {
        const r = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&chart=mostPopular&videoCategoryId=25&maxResults=10&regionCode=${region}&key=${key}`, { signal: AbortSignal.timeout(15000) });
        const j: any = await r.json();
        (j.items || []).forEach((v: any) => yt.push({ title: v.snippet?.title, channel: v.snippet?.channelTitle, url: `https://www.youtube.com/watch?v=${v.id}`, views: v.statistics?.viewCount }));
      } catch { /* quota / key */ }
    }
  }
  if (!trends.length && !yt.length) return 0;
  // one pass: which trends are NEWS-worthy for Mizan, public mood, audience demand
  let scored: any = {};
  try {
    scored = await ctx.llmJSON("You are a careful news desk analyst. Neutral, factual, no speculation.", `Trending topics (Google Trends) and trending YouTube news videos:
${trends.map((t, i) => `T${i}: ${t.title} [${t.geo}] ${t.traffic}`).join("\n")}
${yt.map((v, i) => `Y${i}: ${v.title} — ${v.channel} (${v.views} views)`).join("\n")}
For each item return: "news" (true if it is a real news/public-interest topic, false for sports scores/celebrity gossip/shopping unless big), "sentiment" (positive|neutral|negative|mixed — the public mood around it), "demand" (1–10 audience demand), "angle" (one neutral sentence: what a news desk should verify/report).
Return JSON: {"items":[{"id":"T0","news":true,"sentiment":"neutral","demand":7,"angle":""}]}`);
  } catch { /* LLM down: keep raw trends */ }
  const m = new Map<string, any>((scored?.items || []).map((x: any) => [String(x.id), x]));
  let n = 0;
  const add = (id: string, title: string, body: string, url: string, source: string, extra: any) => {
    const a = m.get(id) || {};
    if (a.news === false) return;
    const nid = insert({ stream: "trends", kind: "trend", title, body: [a.angle, body].filter(Boolean).join("\n"), url, source, published_at: now(), created_by: "system", dedupe: `t:${title.toLowerCase()}:${new Date().toISOString().slice(0, 10)}`, analysis: { sentiment: a.sentiment || "", demand: Number(a.demand) || 0, ...extra } });
    if (nid) { n++; log(nid, SYSTEM_USER, "ingest", `Stream 3 (${source})`); }
  };
  trends.forEach((t, i) => add(`T${i}`, t.title, t.news.length ? `Related reports: ${t.news.join(" , ")}` : "", t.news[0] || "", `Google Trends ${t.geo}`, { traffic: t.traffic, region: t.geo, related: t.news }));
  yt.forEach((v, i) => add(`Y${i}`, v.title, `YouTube trending · ${v.channel} · ${v.views} views`, v.url, "YouTube trending", { channel: v.channel, views: v.views }));
  return n;
}

// ---------- secondary-source finder ----------
const CREDIBLE = ["reuters.com", "apnews.com", "bbc.co.uk", "bbc.com", "aljazeera.com", "theguardian.com", "nytimes.com", "washingtonpost.com", "cnn.com", "npr.org", "france24.com", "dw.com", "bloomberg.com", "ft.com", "afp.com", "lemonde.fr", "wsj.com", "economist.com", "cbsnews.com", "nbcnews.com", "abcnews.go.com", "politico.com", "axios.com", "voanews.com", "un.org", "africanews.com", "theeastafrican.co.ke", "addisstandard.com", "thereporterethiopia.com", "fanabc.com", "ena.et", "aa.com.tr", "euronews.com", "independent.co.uk", "telegraph.co.uk", "skynews.com", "time.com", "cnbc.com", "forbes.com", "nikkei.com", "scmp.com", "thehindu.com", "abc.net.au"];
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };
const STOP = new Set("the a an and or of to in on for at by with from as is are was were be been has have had it its this that after over into says said say new will would could about amid against than more most".split(" "));
const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9\u00c0-\u024f ]+/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));
export async function findSecondary(it: any) {
  const a = it.analysis || {};
  const primaryHost = host(it.url).includes("news.google.") ? "" : host(it.url);
  const primaryName = String(it.source || "").toLowerCase().replace(/\s+/g, " ").trim();
  const tw = words(it.title);
  const ents = [...(a.entities?.people || []), ...(a.entities?.places || []), ...(a.entities?.organizations || [])].slice(0, 4);
  const queries = [Array.from(tw).slice(0, 9).join(" "), ents.length ? `${ents.join(" ")} ${Array.from(tw).slice(0, 4).join(" ")}` : ""].filter(Boolean);
  const seen = new Set<string>(), out: any[] = [];
  for (const q of queries) {
    let items: any[] = [];
    try { items = await rss(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}+when:7d&hl=en-US&gl=US&ceid=US:en`); } catch { continue; }
    for (const r of items) {
      const cut = r.title.lastIndexOf(" - ");
      const title = cut > 20 ? r.title.slice(0, cut).trim() : r.title;
      const outlet = (r.source || (cut > 20 ? r.title.slice(cut + 3) : "")).trim();
      const h = host(r.sourceUrl);
      // a different outlet only (not the primary source)
      if (!outlet || (primaryHost && h && (h === primaryHost || h.endsWith(`.${primaryHost}`))) || (primaryName && outlet.toLowerCase().replace(/\s+/g, " ").includes(primaryName.split(/[.\s]/)[0]))) continue;
      const key = `${outlet.toLowerCase()}`; if (seen.has(key)) continue;
      const rw = words(title); let inter = 0; tw.forEach((w) => rw.has(w) && inter++);
      const score = inter / Math.max(1, Math.min(tw.size, rw.size));
      if (score < 0.3) continue; // must be the same story
      seen.add(key);
      out.push({ outlet, title, url: r.link, site: h, published: r.at ? new Date(r.at).toISOString() : "", score: +score.toFixed(2), credible: CREDIBLE.some((d) => h === d || h.endsWith(`.${d}`)) });
    }
    if (out.filter((x) => x.credible).length >= 3) break;
  }
  return out.sort((x, y) => Number(y.credible) - Number(x.credible) || y.score - x.score).slice(0, 3);
}

// ---------- pre-analysis ----------
async function analyze(ctx: Ctx, it: any) {
  const a = await ctx.llmJSON("You are a senior fact-checking editor following international journalism standards (accuracy, attribution, fairness, independence). You never add facts. Output JSON only.", `Analyse this item for the verification desk.
Title: ${it.title}
Source: ${it.source} ${it.url}
Published: ${it.published_at}
Text: """${String(it.body).slice(0, 8000)}"""
Return JSON:
{"summary":"2 neutral sentences","entities":{"people":[],"organizations":[],"places":[],"dates":[]},"tags":["max 8 topical tags"],
"claims":["each factual claim that must be checked"],"quotes":["exact quotes in the text, with speaker"],"numbers":["every number/statistic with what it refers to"],
"neutrality_issues":["loaded words, speculation, one-sided framing — empty if none"],"secondary_sources":["what kind of credible second source should confirm the core claim"],
"format":"news|panel","format_reason":"one sentence","balance":"Balanced|Needs Counter-Perspective|Skewed","perspectives":["for a studio panel: 2–4 distinct, fairly stated viewpoints"],"panel_prompts":["3–5 neutral discussion questions"],"background":"3–4 sentences of neutral context"}`);
  return a || {};
}
async function linkCheck(url: string) {
  if (!/^https?:\/\//i.test(url)) return { status: "no link", archive: "" };
  let status = "unreachable";
  try { const r = await fetch(url, { method: "GET", redirect: "follow", headers: { "User-Agent": "Mozilla/5.0 MizanDesk" }, signal: AbortSignal.timeout(15000) }); status = r.ok ? `OK ${r.status}` : `HTTP ${r.status}`; } catch { /* unreachable */ }
  // archived snapshot (Wayback Machine), so the original stays checkable even if it changes or disappears
  let archive = "";
  try {
    const r = await fetch(`https://web.archive.org/save/${url}`, { redirect: "manual", headers: { "User-Agent": "Mozilla/5.0 MizanDesk" }, signal: AbortSignal.timeout(45000) });
    const loc = r.headers.get("location") || r.headers.get("content-location") || "";
    archive = loc ? (loc.startsWith("http") ? loc : `https://web.archive.org${loc}`) : "";
  } catch { /* archive busy */ }
  if (!archive) {
    try { const j: any = await (await fetch(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(15000) })).json(); archive = j?.archived_snapshots?.closest?.url || ""; } catch { /* none */ }
  }
  return { status, archive };
}

// ---------- Amharic translation (for reading; originals stay English) ----------
const AM_SYS = "You are a professional Ethiopian news translator. Translate English news into clear, natural, modern Amharic (Ge'ez script) as used by Ethiopian broadcasters. Keep meaning exact: never add, drop or soften facts. Write people's and place names in Amharic script (e.g. 'ዶናልድ ትራምፕ', 'ዋሽንግተን'); keep digits as digits; keep organisation acronyms (UN, IMF) as they are. Output JSON only.";
function saveAm(id: string, patch: any) {
  const r: any = db.prepare("SELECT am FROM desk_items WHERE id=?").get(id); if (!r) return;
  db.prepare("UPDATE desk_items SET am=? WHERE id=?").run(JSON.stringify({ ...J(r.am || "{}", {}), ...patch }), id);
}
async function translateCards(ctx: Ctx, items: any[]) {
  if (!items.length) return;
  const src = items.map((it, i) => ({ i, title: it.title, summary: String(it.analysis?.summary || it.body || "").slice(0, 420), tags: (it.tags || []).slice(0, 6) }));
  const out = await ctx.llmJSON(AM_SYS, `Translate each item's title, summary (1–2 sentences) and tags into Amharic.
${JSON.stringify(src)}
Return JSON: {"items":[{"i":0,"title":"","summary":"","tags":[""]}]}`);
  for (const t of out?.items || []) {
    const it = items[Number(t.i)]; if (!it || !t.title) continue;
    saveAm(it.id, { title: String(t.title).slice(0, 400), summary: String(t.summary || "").slice(0, 1200), tags: Array.isArray(t.tags) ? t.tags.slice(0, 8).map(String) : [], src: srcHash(it) });
  }
}
async function translateFull(ctx: Ctx, it: any) {
  const a = it.analysis || {};
  const out = await ctx.llmJSON(AM_SYS, `Translate this whole news item into Amharic. Keep paragraph breaks.
${JSON.stringify({ title: it.title, body: String(it.body || "").slice(0, 9000), summary: a.summary || "", claims: a.claims || [], quotes: a.quotes || [], numbers: a.numbers || [], neutrality_issues: a.neutrality_issues || [], background: a.background || "", perspectives: a.perspectives || [], panel_prompts: a.panel_prompts || [], format_reason: a.format_reason || "", secondary_sources: a.secondary_sources || [] })}
Return JSON with the same keys: {"title":"","body":"","summary":"","claims":[],"quotes":[],"numbers":[],"neutrality_issues":[],"background":"","perspectives":[],"panel_prompts":[],"format_reason":"","secondary_sources":[]}`);
  saveAm(it.id, { full: out || {}, fullSrc: srcHash(it), title: out?.title || it.am?.title, src: srcHash(it) });
  return out;
}

// ---------- copy text (handoff to the Amharic / English pages) ----------
function copyTextAm(it: any) {
  const f = it.am?.full || {}, a = it.analysis || {};
  const src = [it.source && `ምንጭ፦ ${it.source}`, it.url && `ሊንክ፦ ${it.url}`, it.published_at && `የወጣበት፦ ${it.published_at}`, it.secondary_url && `ያረጋገጠው፦ ${it.secondary_url}`].filter(Boolean).join("\n");
  if (it.format === "panel") {
    return [`[ስቱዲዮ ፓነል] ${f.title || it.title}`, f.background ? `\nዳራ፦\n${f.background}` : "", f.perspectives?.length ? `\nአመለካከቶች፦\n${f.perspectives.map((p: string) => `• ${p}`).join("\n")}` : "",
      f.panel_prompts?.length ? `\nየውይይት ጥያቄዎች፦\n${f.panel_prompts.map((p: string, i: number) => `${i + 1}. ${p}`).join("\n")}` : "", `\nሚዛን፦ ${it.balance || a.balance || "—"}`, `\n${src}`].join("\n").trim();
  }
  return [`[ዜና] ${f.title || it.title}`, "", String(f.body || f.summary || "").trim(), "", src].join("\n").trim();
}
function copyText(it: any) {
  const a = it.analysis || {};
  const src = [it.source && `Source: ${it.source}`, it.url && `Link: ${it.url}`, it.published_at && `Published: ${it.published_at}`, it.secondary_url && `Confirmed by: ${it.secondary_url}`, it.archive_url && `Archive: ${it.archive_url}`].filter(Boolean).join("\n");
  if (it.format === "panel") {
    return [`[ስቱዲዮ ፓነል / STUDIO PANEL] ${it.title}`, a.background ? `\nBackground:\n${a.background}` : "", a.perspectives?.length ? `\nPerspectives:\n${a.perspectives.map((p: string) => `• ${p}`).join("\n")}` : "",
      a.panel_prompts?.length ? `\nDiscussion questions:\n${a.panel_prompts.map((p: string, i: number) => `${i + 1}. ${p}`).join("\n")}` : "", `\nBalance: ${it.balance || a.balance || "—"}`, `\n${src}`].join("\n").trim();
  }
  return [`[ዜና / NEWS] ${it.title}`, "", String(it.body || a.summary || "").trim(), "", src].join("\n").trim();
}

// ---------- hourly cycle ----------
let lastRun = "";
async function hourly(ctx: Ctx, force = false) {
  const hour = new Date().toISOString().slice(0, 13);
  if (!force && hour === lastRun) return null;
  lastRun = hour;
  const out = { leaders: 0, trends: 0, queued: 0, purged: 0 };
  // verified items → active queue (Uncompleted), every hour
  const ver = db.prepare("SELECT id FROM desk_items WHERE status='Verified'").all() as any[];
  for (const v of ver) { db.prepare("UPDATE desk_items SET status='Uncompleted', queued_at=?, updated_at=? WHERE id=?").run(now(), now(), v.id); log(v.id, SYSTEM_USER, "status Verified → Uncompleted", "hourly queue"); out.queued++; }
  // grace period over → purge (content removed; title + audit trail kept)
  const exp = db.prepare("SELECT id FROM desk_items WHERE status='Published' AND hidden_until<>'' AND hidden_until < ?").all(now()) as any[];
  for (const e of exp) { db.prepare("UPDATE desk_items SET status='Purged', body='', analysis='{}', updated_at=? WHERE id=?").run(now(), e.id); log(e.id, SYSTEM_USER, "auto-purge", `grace period of ${settings().graceHours} h ended`); out.purged++; }
  // old untouched drafts from the automatic streams (2 days) are removed so the desk stays clean
  db.prepare("DELETE FROM desk_items WHERE status='Draft' AND created_by='system' AND created_at < ?").run(new Date(Date.now() - 48 * 3600e3).toISOString());
  try { out.leaders = await stream1(); } catch (e) { console.error("desk stream1", e); }
  try { out.trends = await stream3(ctx); } catch (e) { console.error("desk stream3", e); }
  return out;
}

const ORDER = `CASE priority WHEN 'breaking' THEN 0 ELSE 1 END, CASE format WHEN 'news' THEN 0 WHEN 'panel' THEN 1 ELSE 2 END`;

export function registerDesk(app: Express, ctx: Ctx) {
  try { cleanupV2(); } catch (e) { console.error("desk cleanup", e); }
  setTimeout(() => void hourly(ctx).catch(() => {}), 20000);
  setInterval(() => void hourly(ctx).catch(() => {}), 5 * 60 * 1000);

  app.get("/api/desk/config", (_req, res) => res.json({ editorPin: !!process.env.EDITOR_PIN, auditorPin: !!process.env.AUDITOR_PIN, youtube: !!process.env.YOUTUBE_API_KEY, graceHours: settings().graceHours }));
  app.post("/api/desk/login", (req, res) => {
    const role: Role = req.body?.role === "auditor" ? "auditor" : "editor";
    const name = clean(req.body?.name).slice(0, 40);
    const want = (role === "editor" ? process.env.EDITOR_PIN : process.env.AUDITOR_PIN) || "";
    if (!want) return res.status(400).json({ message: `Set ${role === "editor" ? "EDITOR_PIN" : "AUDITOR_PIN"} in Railway → Variables first.` });
    if (!name) return res.status(400).json({ message: "Write your name." });
    if (!safeEq(String(req.body?.pin || ""), want)) { log("-", { name, role }, "sign-in failed"); return res.status(401).json({ message: "Wrong PIN." }); }
    log("-", { name, role }, "sign-in");
    res.json({ token: token({ name, role }), name, role });
  });
  app.get("/api/desk/me", need(), (req, res) => res.json(who(req)));

  app.get("/api/desk/items", need(), (req, res) => {
    const v = String(req.query.view || "drafts");
    const q: Record<string, string> = {
      drafts: `SELECT * FROM desk_items WHERE status='Draft' AND stream<>'trends' ORDER BY ${ORDER}, created_at DESC LIMIT 200`,
      trends: `SELECT * FROM desk_items WHERE status='Draft' AND stream='trends' ORDER BY created_at DESC LIMIT 100`,
      review: `SELECT * FROM desk_items WHERE status='Under Review' ORDER BY ${ORDER}, updated_at ASC LIMIT 200`,
      verified: `SELECT * FROM desk_items WHERE status='Verified' ORDER BY ${ORDER}, verified_at ASC`,
      queue: `SELECT * FROM desk_items WHERE status='Uncompleted' ORDER BY ${ORDER}, queued_at ASC`,
      archive: `SELECT * FROM desk_items WHERE status IN ('Published','Purged') ORDER BY copied_at DESC LIMIT 100`,
    };
    if (!q[v]) return res.status(400).json({ message: "Unknown view." });
    const items = (db.prepare(q[v]).all() as any[]).map(row).map((r: any) => ({ ...r, copyReady: r.status === "Uncompleted" || (r.status === "Published" && r.hidden_until > now()) }));
    const counts = Object.fromEntries((db.prepare("SELECT status, stream, priority, COUNT(*) n FROM desk_items GROUP BY status, stream, priority").all() as any[]).map((c) => [`${c.status}|${c.stream}|${c.priority}`, c.n]));
    res.json({ items, counts });
  });
  app.get("/api/desk/items/:id", need(), (req, res) => { const it = getItem(String(req.params.id)); if (!it) return res.status(404).json({ message: "Not found." }); res.json(it); });

  // Stream 2: manual editorial input (text, script, video link/file, screenshot)
  app.post("/api/desk/items", need("editor"), async (req, res) => {
    try {
      const b = req.body || {};
      const id = insert({ stream: "manual", kind: clean(b.kind) || "text", title: b.title, body: b.body, url: b.url, source: b.source, published_at: b.published_at, media_url: b.media_url, priority: b.priority, created_by: who(req).name });
      if (!id) return res.status(400).json({ message: "Write a title." });
      log(id, who(req), "create (Draft)", `Stream 2 · ${clean(b.kind) || "text"}`);
      res.json(getItem(id));
    } catch (e) { ctx.fail(res, e); }
  });
  app.post("/api/desk/upload", need("editor"), express.raw({ type: "*/*", limit: "300mb" }), (req, res) => {
    const body = req.body as Buffer, mime = String(req.headers["content-type"] || "");
    if (!body?.length || !/^(image|video)\//.test(mime)) return res.status(400).json({ message: "Choose a screenshot/photo or a video." });
    const name = `desk-${uid()}.${(mime.split("/")[1] || "bin").replace(/[^a-z0-9]/gi, "").slice(0, 5)}`;
    fs.writeFileSync(path.join(ctx.MEDIA, name), body);
    res.json({ url: `/api/media/${name}`, kind: mime.startsWith("video/") ? "video" : "image" });
  });
  // Editors edit Drafts only
  app.patch("/api/desk/items/:id", need("editor"), (req, res) => {
    const it = getItem(String(req.params.id)); if (!it) return res.status(404).json({ message: "Not found." });
    if (it.status !== "Draft") return res.status(409).json({ message: "Only Draft items can be edited." });
    const b = req.body || {}, fields = ["title", "body", "url", "source", "published_at", "secondary_url", "priority", "media_url"] as const;
    const changes: string[] = [];
    for (const f of fields) if (b[f] !== undefined && String(b[f]) !== String(it[f])) {
      const v = f === "priority" ? (b[f] === "breaking" ? "breaking" : "standard") : f === "body" ? String(b[f]).slice(0, 20000) : clean(b[f]);
      db.prepare(`UPDATE desk_items SET ${f}=?, updated_at=? WHERE id=?`).run(v, now(), it.id); changes.push(f);
    }
    if (changes.length) log(it.id, who(req), changes.some((c) => c.includes("url")) ? "edit + source link update" : "edit", `changed: ${changes.join(", ")}`);
    res.json(getItem(it.id));
  });
  app.post("/api/desk/items/:id/submit", need("editor"), (req, res) => {
    const it = getItem(String(req.params.id)); if (!it) return res.status(404).json({ message: "Not found." });
    if (it.status !== "Draft") return res.status(409).json({ message: "Already submitted." });
    db.prepare("UPDATE desk_items SET status='Under Review', updated_at=? WHERE id=?").run(now(), it.id);
    log(it.id, who(req), "status Draft → Under Review", clean(req.body?.note));
    res.json(getItem(it.id));
  });
  app.delete("/api/desk/items/:id", need("editor"), (req, res) => {
    const it = getItem(String(req.params.id)); if (!it) return res.status(404).json({ message: "Not found." });
    if (it.status !== "Draft") return res.status(409).json({ message: "Only Drafts can be discarded." });
    db.prepare("UPDATE desk_items SET status='Purged', body='', analysis='{}', updated_at=? WHERE id=?").run(now(), it.id);
    log(it.id, who(req), "discard draft", clean(req.body?.note));
    res.json({ ok: true });
  });

  // ----- Auditor workspace -----
  app.post("/api/desk/items/:id/analyze", need("auditor"), async (req, res) => {
    try {
      const it = getItem(String(req.params.id)); if (!it) return res.status(404).json({ message: "Not found." });
      const [a, lc] = await Promise.all([analyze(ctx, it), it.url && !it.archive_url ? linkCheck(it.url) : Promise.resolve(null)]);
      const merged = { ...it.analysis, ...a };
      db.prepare("UPDATE desk_items SET analysis=?, tags=?, balance=?, link_status=COALESCE(?, link_status), archive_url=COALESCE(?, archive_url), updated_at=? WHERE id=?")
        .run(JSON.stringify(merged), JSON.stringify(Array.from(new Set([...(it.tags || []), ...((a.tags as string[]) || [])])).slice(0, 14)), clean(a.balance), lc ? lc.status : null, lc && lc.archive ? lc.archive : null, now(), it.id);
      saveAm(it.id, { full: null, fullSrc: "" }); // the analysis changed: its Amharic version is redone on request
      log(it.id, who(req), "deep analysis", lc ? `primary link: ${lc.status}${lc.archive ? " · archived" : ""}` : "");
      res.json(getItem(it.id));
    } catch (e) { ctx.fail(res, e); }
  });
  app.post("/api/desk/items/:id/find-sources", need("auditor"), async (req, res) => {
    try {
      const it = getItem(String(req.params.id)); if (!it) return res.status(404).json({ message: "Not found." });
      const results = await findSecondary(it);
      log(it.id, who(req), "secondary-source search", `${results.length} result(s): ${results.map((r) => r.outlet).join(", ")}`);
      res.json({ results });
    } catch (e) { ctx.fail(res, e); }
  });
  app.post("/api/desk/items/:id/sources", need("auditor"), (req, res) => {
    const it = getItem(String(req.params.id)); if (!it) return res.status(404).json({ message: "Not found." });
    if (it.status !== "Under Review") return res.status(409).json({ message: "Only items under review." });
    const sec = clean(req.body?.secondary_url);
    db.prepare("UPDATE desk_items SET secondary_url=?, updated_at=? WHERE id=?").run(sec, now(), it.id);
    log(it.id, who(req), "source link update", `secondary: ${sec}${req.body?.outlet ? ` (${clean(req.body.outlet)}, selected from search)` : ""}`);
    res.json(getItem(it.id));
  });
  app.post("/api/desk/items/:id/check", need("auditor"), (req, res) => {
    const it = getItem(String(req.params.id)); if (!it) return res.status(404).json({ message: "Not found." });
    if (it.status !== "Under Review") return res.status(409).json({ message: "Only items under review." });
    const k = String(req.body?.key), v = !!req.body?.value;
    if (!(CHECKS as readonly string[]).includes(k)) return res.status(400).json({ message: "Unknown check." });
    if (k === "secondary" && v && !it.secondary_url) return res.status(400).json({ message: "Add the secondary source link first." });
    const cl = { ...it.checklist, [k]: v ? { by: who(req).name, at: now() } : null };
    db.prepare("UPDATE desk_items SET checklist=?, updated_at=? WHERE id=?").run(JSON.stringify(cl), now(), it.id);
    log(it.id, who(req), `checklist ${v ? "signed" : "cleared"}: ${k}`, clean(req.body?.note));
    res.json(getItem(it.id));
  });
  app.post("/api/desk/items/:id/verify", need("auditor"), (req, res) => {
    const it = getItem(String(req.params.id)); if (!it) return res.status(404).json({ message: "Not found." });
    if (it.status !== "Under Review") return res.status(409).json({ message: "Only items under review can be verified." });
    const missing = CHECKS.filter((c) => !it.checklist?.[c]);
    if (missing.length) return res.status(400).json({ message: `All 4 checks are required. Missing: ${missing.join(", ")}` });
    const format = req.body?.format === "panel" ? "panel" : req.body?.format === "news" ? "news" : "";
    if (!format) return res.status(400).json({ message: "Choose ዜና (Daily News) or ስቱዲዮ ፓነል (Studio Panel)." });
    // breaking news goes straight to the active queue; the rest joins it at the next hourly run
    const st = it.priority === "breaking" ? "Uncompleted" : "Verified";
    db.prepare("UPDATE desk_items SET status=?, format=?, verified_at=?, queued_at=?, updated_at=? WHERE id=?").run(st, format, now(), st === "Uncompleted" ? now() : "", now(), it.id);
    log(it.id, who(req), `status Under Review → Verified (${format === "news" ? "ዜና" : "ስቱዲዮ ፓነል"})`, clean(req.body?.note));
    if (st === "Uncompleted") log(it.id, who(req), "status Verified → Uncompleted", "breaking: queued immediately");
    res.json(getItem(it.id));
  });
  app.post("/api/desk/items/:id/return", need("auditor"), (req, res) => {
    const it = getItem(String(req.params.id)); if (!it) return res.status(404).json({ message: "Not found." });
    if (it.status !== "Under Review") return res.status(409).json({ message: "Only items under review." });
    db.prepare("UPDATE desk_items SET status='Draft', checklist='{}', updated_at=? WHERE id=?").run(now(), it.id);
    log(it.id, who(req), "status Under Review → Draft (returned)", clean(req.body?.note));
    res.json(getItem(it.id));
  });

  // ----- Copy (handoff) → Published + hidden; re-copy during the grace period -----
  app.post("/api/desk/items/:id/copy", need(), async (req, res) => {
    let it = getItem(String(req.params.id)); if (!it) return res.status(404).json({ message: "Not found." });
    const grace = settings().graceHours, am = req.body?.lang === "am";
    const ready = it.status === "Uncompleted" || (it.status === "Published" && it.hidden_until > now());
    if (am && ready && !it.am?.full) { try { await translateFull(ctx, it); it = getItem(it.id)!; } catch (e) { return ctx.fail(res, e); } }
    const copyText2 = (x: any) => (am ? copyTextAm(x) : copyText(x));
    if (it.status === "Uncompleted") {
      const until = new Date(Date.now() + grace * 3600e3).toISOString();
      db.prepare("UPDATE desk_items SET status='Published', copied_at=?, hidden_until=?, updated_at=? WHERE id=?").run(now(), until, now(), it.id);
      log(it.id, who(req), "copy → status Uncompleted → Published (hidden)", `${am ? "Amharic" : "English"} · archive until ${until}`);
      return res.json({ text: copyText2(it), item: getItem(it.id) });
    }
    if (it.status === "Published" && it.hidden_until > now()) {
      log(it.id, who(req), "grace-period retrieval (re-copy)", am ? "Amharic" : "English");
      return res.json({ text: copyText2(it), item: it });
    }
    res.status(409).json({ message: "Only verified items in the queue can be copied." });
  });

  // Amharic reading aid: titles/summaries/tags of many cards at once, or one whole item
  app.post("/api/desk/translate", need(), async (req, res) => {
    try {
      const ids: string[] = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(String).slice(0, 15);
      const todo = ids.map(getItem).filter((x: any) => x && !x.am?.title && x.status !== "Purged");
      for (let i = 0; i < todo.length; i += 8) await translateCards(ctx, todo.slice(i, i + 8));
      res.json({ items: ids.map(getItem).filter(Boolean).map((x: any) => ({ id: x.id, am: x.am })) });
    } catch (e) { ctx.fail(res, e); }
  });
  app.post("/api/desk/items/:id/translate", need(), async (req, res) => {
    try {
      const it = getItem(String(req.params.id)); if (!it) return res.status(404).json({ message: "Not found." });
      if (!it.am?.full) await translateFull(ctx, it);
      res.json(getItem(it.id));
    } catch (e) { ctx.fail(res, e); }
  });

  app.get("/api/desk/log", need(), (req, res) => {
    const id = clean(req.query.item);
    const rows = id ? db.prepare("SELECT * FROM desk_log WHERE item_id=? ORDER BY seq ASC").all(id) : db.prepare("SELECT * FROM desk_log ORDER BY seq DESC LIMIT 300").all();
    res.json({ items: rows });
  });
  app.get("/api/desk/log/verify", need("auditor"), (_req, res) => {
    // recompute the hash chain: proves no log line was altered or removed
    let prev = "genesis", ok = true, n = 0;
    for (const r of db.prepare("SELECT * FROM desk_log ORDER BY seq ASC").iterate() as any) {
      const h = crypto.createHash("sha256").update([prev, r.item_id, r.user, r.role, r.at, r.action, r.notes].join("|")).digest("hex");
      if (r.prev_hash !== prev || r.hash !== h) { ok = false; break; }
      prev = r.hash; n++;
    }
    res.json({ ok, entries: n });
  });

  app.get("/api/desk/settings", need(), (_req, res) => res.json(settings()));
  app.post("/api/desk/settings", need("auditor"), (req, res) => {
    const b = req.body || {}, s = settings();
    const list = (x: any, d: string[]) => (Array.isArray(x) ? x.map(clean).filter(Boolean).slice(0, 60) : d);
    const next = { ...s, graceHours: Math.max(1, Math.min(72, Number(b.graceHours) || s.graceHours)), leaders: list(b.leaders, s.leaders), experts: list(b.experts, s.experts), nations: list(b.nations, s.nations), breakingWords: list(b.breakingWords, s.breakingWords) };
    saveSettings(next); log("-", who(req), "settings update", `grace ${next.graceHours} h · ${next.leaders.length} leaders · ${next.experts.length} experts · ${next.nations.length} nations`);
    res.json(next);
  });
  app.post("/api/desk/run", need(), async (req, res) => {
    try { const r = await hourly(ctx, true); log("-", who(req), "manual collection run", JSON.stringify(r)); res.json(r); } catch (e) { ctx.fail(res, e); }
  });
}
