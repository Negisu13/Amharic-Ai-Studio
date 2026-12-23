// "ሚዛን ሚዲያ" public news website (mmizanmedia.com): home, category, article and trust pages rendered on the server
// (so Facebook / Telegram / WhatsApp previews show the real title and photo), articles + photos in PostgreSQL
// (DATABASE_URL — the Railway Postgres service keeps its own volume, so redeploys never lose articles).
// Studios only send DRAFTS; nothing appears on the site until an admin (NEWS_ADMIN_PASSWORD) publishes it.
// Own tables (site_*), own routes; it does not use or change Mizan Reward or Mizan Desk.
import express, { type Express, type Request, type Response, type NextFunction } from "express";
import { screen } from "./complianceGate";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import pg from "pg";
import { readArticle, wordCount, inventedNumbers, decodeEntities } from "./articleReader";

// ---------- PostgreSQL ----------
const DB_URL = process.env.SITE_DATABASE_URL || process.env.DATABASE_URL || "";
function poolConfig(url: string): pg.PoolConfig {
  const u = new URL(url); const host = u.hostname;
  const local = host === "localhost" || host === "127.0.0.1" || host.endsWith(".railway.internal");
  u.searchParams.delete("sslmode");
  return { connectionString: u.toString(), max: 4, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000, ssl: local ? undefined : { rejectUnauthorized: false } };
}
const pool = DB_URL ? new pg.Pool(poolConfig(DB_URL)) : null;
pool?.on("error", (e) => console.error("[site] postgres:", e.message));
const q = async (sql: string, args: any[] = []) => (await pool!.query(sql, args)).rows as any[];
const one = async (sql: string, args: any[] = []) => (await q(sql, args))[0];
const SCHEMA = `
CREATE TABLE IF NOT EXISTS site_images (id BIGSERIAL PRIMARY KEY, mime TEXT NOT NULL, data BYTEA NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS site_articles (
  id BIGSERIAL PRIMARY KEY, status TEXT NOT NULL DEFAULT 'draft', lang TEXT NOT NULL DEFAULT 'am', category TEXT NOT NULL DEFAULT 'news',
  title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', source_name TEXT NOT NULL DEFAULT '', source_url TEXT NOT NULL DEFAULT '',
  image_id BIGINT, studio_card BOOLEAN NOT NULL DEFAULT false, video_url TEXT NOT NULL DEFAULT '', featured BOOLEAN NOT NULL DEFAULT false, breaking BOOLEAN NOT NULL DEFAULT false,
  views BIGINT NOT NULL DEFAULT 0, origin TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), published_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS site_articles_pub ON site_articles(status, lang, published_at DESC);
CREATE INDEX IF NOT EXISTS site_articles_cat ON site_articles(status, lang, category, published_at DESC);
ALTER TABLE site_articles ADD COLUMN IF NOT EXISTS region TEXT NOT NULL DEFAULT '';
ALTER TABLE site_articles ADD COLUMN IF NOT EXISTS source_title TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS site_kv (k TEXT PRIMARY KEY, v JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
ALTER TABLE site_articles ADD COLUMN IF NOT EXISTS takeaways JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE site_articles ADD COLUMN IF NOT EXISTS why TEXT NOT NULL DEFAULT '';
ALTER TABLE site_articles ADD COLUMN IF NOT EXISTS persp JSONB;
ALTER TABLE site_articles ADD COLUMN IF NOT EXISTS poll JSONB;
CREATE TABLE IF NOT EXISTS site_poll_votes (article_id BIGINT NOT NULL, device TEXT NOT NULL, choice INT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (article_id, device));`;
let dbOk = false;
const ready: Promise<void> = (async () => {
  if (!pool) { console.error("[site] DATABASE_URL is not set — the news website shows no articles until PostgreSQL is connected."); return; }
  for (let i = 0; i < 20; i++) {
    try { await pool.query(SCHEMA); dbOk = true; break; }
    catch (e: any) { console.error(`[site] postgres not ready (${e.message}) — retry ${i + 1}/20`); await new Promise((r) => setTimeout(r, 3000)); }
  }
})();
// photos uploaded but never attached to an article are removed after a day
const sweep = () => dbOk && q("DELETE FROM site_images i WHERE i.created_at < now() - interval '1 day' AND NOT EXISTS (SELECT 1 FROM site_articles a WHERE a.image_id = i.id)").catch(() => {});
setInterval(sweep, 3 * 3600_000).unref();

// ---------- brand, categories, texts ----------
const LINKS = {
  youtube: "https://www.youtube.com/@MMizanMediaTV", tiktok: "https://www.tiktok.com/@.mizanmedia", telegram: "https://t.me/mmizanmediatv",
  facebook: "https://www.facebook.com/profile.php?id=61597733850841", reward: "https://reward.mmizanmedia.com",
};
// categories: "news" stays valid for older stories (general news); the bar shows the sections of each language
const CATS: Record<string, { am: string; en: string; dot: string }> = {
  ethiopia: { am: "ኢትዮጵያ", en: "Ethiopia & Africa", dot: "#22B8CF" }, world: { am: "ዓለም", en: "World", dot: "#D4AF37" }, us: { am: "አሜሪካ", en: "U.S.", dot: "#22B8CF" },
  politics: { am: "ፖለቲካ", en: "Politics", dot: "#22B8CF" }, economy: { am: "ኢኮኖሚ", en: "Business", dot: "#D4AF37" }, tech: { am: "ቴክኖሎጂ", en: "Tech & AI", dot: "#22B8CF" },
  sports: { am: "ስፖርት", en: "Sports", dot: "#F2C94C" }, social: { am: "ማኅበራዊ", en: "Health & Society", dot: "#D4AF37" },
  viral: { am: "ቫይራል እና መዝናኛ", en: "Viral & Entertainment", dot: "#F2C94C" }, diaspora: { am: "ዲያስፖራ", en: "Diaspora", dot: "#22B8CF" }, news: { am: "ዜና", en: "News", dot: "#DC2626" },
};
const BAR: Record<"am" | "en", string[]> = { en: ["ethiopia", "world", "us", "politics", "economy", "tech", "sports", "viral", "diaspora", "social"], am: ["ethiopia", "world", "politics", "economy", "tech", "sports", "viral", "diaspora", "social"] };
const REGIONS: Record<string, { am: string; en: string }> = {
  ethiopia: { am: "ኢትዮጵያ", en: "Ethiopia" }, "east-africa": { am: "ምሥራቅ አፍሪካ", en: "East Africa" }, africa: { am: "አፍሪካ", en: "Africa" }, us: { am: "አሜሪካ", en: "U.S." },
  "middle-east": { am: "መካከለኛው ምሥራቅ", en: "Middle East" }, europe: { am: "አውሮፓ", en: "Europe" }, global: { am: "ዓለም አቀፍ", en: "Global" },
};
type L = "am" | "en";
const T: Record<string, [string, string]> = {
  brand: ["ሚዛን ሚዲያ", "Mizan Media"], motto: ["እውነት • ፍትህ • ሚዛናዊ መረጃ", "Truth • Justice • Balanced News"], home: ["ዋና ገጽ", "Home"], news: ["ዜና", "News"],
  breaking: ["ሰበር", "BREAKING"], latest: ["የቅርብ ጊዜ ዜናዎች", "Latest news"], featured: ["ዋና ዜና", "Top story"], more: ["ተጨማሪ ዜናዎች", "More news"],
  reward: ["ሚዛን ሪዋርድ", "Mizan Reward"], advertise: ["ያስተዋውቁ", "Advertise"], menu: ["ምድቦች", "Sections"], source: ["ምንጭ", "Source"], views: ["ንባብ", "views"],
  related: ["ተዛማጅ ዜናዎች", "Related news"], share: ["ያጋሩ", "Share"], copy: ["ሊንክ ቅዳ", "Copy link"], copied: ["ተቀድቷል ✓", "Copied ✓"],
  empty: ["በዚህ ክፍል የታተመ ዜና ገና የለም — በቅርቡ ይጠብቁን።", "No stories published in this section yet — check back soon."],
  emptyHome: ["ዜናዎች በቅርቡ እዚህ ይታተማሉ። እስከዚያው በማኅበራዊ ሚዲያ ገጾቻችን ይከታተሉን።", "Stories will be published here soon. Meanwhile, follow us on social media."],
  readMode: ["የንባብ ቀለም", "Reading mode"], watch: ["▶ YouTube ላይ ይመልከቱ", "▶ Watch on YouTube"], notFound: ["ገጹ አልተገኘም", "Page not found"],
  about: ["ስለ ሚዛን ሚዲያ", "About Mizan Media"], editorial: ["የአርትዖት መመሪያ", "Editorial Guidelines"], privacy: ["የግላዊነት ፖሊሲ", "Privacy Policy"], contact: ["ያግኙን", "Contact Us"],
  rights: ["መብቱ በሕግ የተጠበቀ ነው", "All rights reserved"], follow: ["ይከተሉን", "Follow us"], published: ["የታተመው", "Published"], updated: ["የተሻሻለው", "Updated"],
  top: ["ዋና ዜና", "Top Stories"], video: ["ቪዲዮ", "Video"], search: ["ፈልግ", "Search"], searchPh: ["ሚዛን ሚዲያን ይፈልጉ…", "Search Mizan Media..."], results: ["የፍለጋ ውጤቶች", "Search results"],
  noResults: ["ምንም ውጤት አልተገኘም።", "No results found."], trending: ["🔥 በብዛት የተነበቡ", "🔥 Trending / Most Read"], viewAll: ["ሁሉንም ይመልከቱ →", "View All →"], readMin: ["ደቂቃ ንባብ", "min read"],
  topics: ["ርዕሶች", "Topics"], regions: ["አካባቢዎች", "Regions"], programs: ["ፕሮግራሞችና ቪዲዮ", "Programs & Video"], company: ["ስለ እኛ", "Company"], studio: ["ይመልከቱ · ሚዛን ስቱዲዮ", "Watch / Mizan Studio"],
  explainers: ["ማብራሪያዎች", "Explainers"], tips: ["ዜና ይጠቁሙን", "Share News Tips"], terms: ["የአጠቃቀም ደንብ", "Terms of Use"], adWith: ["ከእኛ ጋር ያስተዋውቁ", "Advertise with Us"],
  cookie: ["ይህ ድረ-ገጽ ቋንቋና የንባብ ቀለም ለማስታወስ ብቻ cookie ይጠቀማል።", "This site uses cookies only to remember your language and reading mode."], accept: ["እሺ", "OK"],
  sponsor: ["የስፖንሰር ቦታ", "Sponsored"], sponsorTx: ["ንግድዎን እዚህ ያስተዋውቁ — media@mmizanmedia.com", "Advertise your business here — media@mmizanmedia.com"], moreIn: ["ተጨማሪ", "More in"],
  swipe: ["⚡ ፈጣን", "⚡ Swipe"], brevity: ["⏱ በ15 ሰከንድ ጨርሰው", "⏱ The 15-second read"], why: ["ለምን አስፈላጊ ሆነ?", "Why it matters"], listen: ["🎧 አድምጥ", "🎧 Listen"], pause: ["⏸ አቁም", "⏸ Pause"],
  storyCard: ["📸 እንደ ካርድ አጋራ", "📸 Share as Story Card"], readFull: ["ሙሉውን አንብብ", "Read full story"], balance: ["⚖️ ሚዛን ላይ አስቀምጠው", "⚖️ The Mizan Balance"],
  poll: ["📊 የእርስዎ አስተያየት", "📊 Live Poll"], voted: ["ስለመረጡ እናመሰግናለን", "Thanks for voting"], votes: ["ድምፅ", "votes"], top5: ["🎧 የዕለቱ 5 ዋና ዜናዎች በ2 ደቂቃ", "🎧 Today's Top 5 in 2 Minutes"],
  quiz: ["🧠 የሳምንቱ 5 ጥያቄዎች", "🧠 Weekly News Quiz"], quizNone: ["የዚህ ሳምንት ጥያቄዎች በቅርቡ ይዘጋጃሉ።", "This week's quiz is being prepared — check back soon."], score: ["ውጤትዎ", "Your score"],
  tryReward: ["🎁 ወደ ሚዛን ሪዋርድ", "🎁 Go to Mizan Reward"], next: ["ቀጣይ", "Next"], shareScore: ["ውጤቱን አጋራ", "Share your score"], again: ["እንደገና", "Try again"],
};
const t = (k: string, l: L) => (T[k] || [k, k])[l === "en" ? 1 : 0];
const catName = (c: string, l: L) => (CATS[c] ? CATS[c][l] : c);
const readMin = (s: string) => Math.max(1, Math.round(s.trim().split(/\s+/).length / 200));

// ---------- helpers ----------
const esc = (s: any) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const clip = (s: any, n: number) => String(s ?? "").replace(/\u0000/g, "").trim().slice(0, n);
const ET_MONTHS_EN = ["Meskerem", "Tikimt", "Hidar", "Tahsas", "Tir", "Yekatit", "Megabit", "Miyazya", "Ginbot", "Sene", "Hamle", "Nehase", "Pagume"];
const ET_MONTHS = ["መስከረም", "ጥቅምት", "ኅዳር", "ታኅሣሥ", "ጥር", "የካቲት", "መጋቢት", "ሚያዝያ", "ግንቦት", "ሰኔ", "ሐምሌ", "ነሐሴ", "ጳጉሜ"];
const ET_DAYS = ["እሑድ", "ሰኞ", "ማክሰኞ", "ረቡዕ", "ሐሙስ", "ዓርብ", "ቅዳሜ"];
/** Gregorian date (seen in Addis Ababa, UTC+3) → Ethiopian calendar day, month, year */
export function ethiopian(d: Date) {
  const a = new Date(d.getTime() + 3 * 3600_000);
  const y = a.getUTCFullYear(), m = a.getUTCMonth() + 1, day = a.getUTCDate();
  const A = Math.floor((14 - m) / 12), Y = y + 4800 - A, M = m + 12 * A - 3;
  const jdn = day + Math.floor((153 * M + 2) / 5) + 365 * Y + Math.floor(Y / 4) - Math.floor(Y / 100) + Math.floor(Y / 400) - 32045;
  const r = (jdn - 1723856) % 1461, n = (r % 365) + 365 * Math.floor(r / 1460);
  const ey = 4 * Math.floor((jdn - 1723856) / 1461) + Math.floor(r / 365) - Math.floor(r / 1460);
  return { day: (n % 30) + 1, month: Math.floor(n / 30) + 1, year: ey, wd: a.getUTCDay(), hh: a.getUTCHours(), mm: a.getUTCMinutes() };
}
function dates(iso: any, l: L) {
  const d = new Date(iso); if (isNaN(+d)) return "";
  const e = ethiopian(d);
  const greg = d.toLocaleDateString(l === "en" ? "en-GB" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Addis_Ababa" });
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Addis_Ababa" });
  const et = `${ET_DAYS[e.wd]}፣ ${ET_MONTHS[e.month - 1]} ${e.day} ቀን ${e.year} ዓ.ም.`;
  return l === "en" ? `${greg} · ${time} EAT · ${ET_MONTHS_EN[e.month - 1]} ${e.day}, ${e.year} E.C.` : `${et} · ${greg} · ${time}`;
}
const ago = (iso: any, l: L) => {
  const s = Math.max(0, (Date.now() - +new Date(iso)) / 1000);
  if (s < 3600) { const m = Math.max(1, Math.round(s / 60)); return l === "en" ? `${m} min ago` : `ከ${m} ደቂቃ በፊት`; }
  if (s < 86400) { const h = Math.round(s / 3600); return l === "en" ? `${h} h ago` : `ከ${h} ሰዓት በፊት`; }
  const d = Math.round(s / 86400); return d <= 7 ? (l === "en" ? `${d} d ago` : `ከ${d} ቀን በፊት`) : dates(iso, l).split(" · ")[l === "en" ? 0 : 1];
};
function videoEmbed(url: string): { kind: "yt" | "tt" | "file" | "link"; src: string } | null {
  if (!url) return null;
  let u: URL; try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const h = u.hostname.replace(/^www\.|^m\./, "");
  let id = "";
  if (h === "youtu.be") id = u.pathname.slice(1);
  else if (h.endsWith("youtube.com")) id = u.searchParams.get("v") || (u.pathname.match(/^\/(shorts|embed|live)\/([\w-]{6,})/) || [])[2] || "";
  if (/^[\w-]{6,20}$/.test(id)) return { kind: "yt", src: `https://www.youtube-nocookie.com/embed/${id}` };
  if (h.endsWith("tiktok.com")) { const v = (u.pathname.match(/\/video\/(\d{8,25})/) || [])[1]; return v ? { kind: "tt", src: `https://www.tiktok.com/embed/v2/${v}` } : { kind: "link", src: u.toString() }; }
  if (/\.(mp4|webm|m4v)$/i.test(u.pathname)) return { kind: "file", src: u.toString() };
  return { kind: "link", src: u.toString() };
}
const isBot = (req: Request) => /bot|crawl|spider|slurp|facebookexternalhit|whatsapp|telegram|preview|embedly|discord|skype|curl|wget|python|headless/i.test(String(req.headers["user-agent"] || ""));
const hostOf = (req: Request) => String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim().toLowerCase();
const SITE_HOSTS = (process.env.SITE_HOSTS || "mmizanmedia.com,www.mmizanmedia.com,news.mmizanmedia.com").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
const isSiteHost = (req: Request) => SITE_HOSTS.includes(hostOf(req).replace(/:\d+$/, ""));
const originOf = (req: Request) => `${String(req.headers["x-forwarded-proto"] || req.protocol || "https").split(",")[0]}://${hostOf(req)}`;
const langOf = (req: Request): L => {
  const qv = String(req.query.lang || ""); if (qv === "en" || qv === "am") return qv;
  const c = String(req.headers.cookie || "").match(/(?:^|;\s*)ml=(am|en)/); return (c?.[1] as L) || "am";
};
// rate limits (per IP, in memory)
const hits = new Map<string, number[]>();
function limited(key: string, max: number, windowMs: number) {
  const now = Date.now(), arr = (hits.get(key) || []).filter((x) => now - x < windowMs);
  arr.push(now); hits.set(key, arr); if (hits.size > 5000) hits.clear();
  return arr.length > max;
}
const ipOf = (req: Request) => String(req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();

// ---------- admin session (HMAC cookie; secret derived from NEWS_ADMIN_PASSWORD) ----------
const ADMIN_PW = process.env.NEWS_ADMIN_PASSWORD || "";
const KEY = crypto.createHash("sha256").update("mizan-site:" + ADMIN_PW).digest();
const sign = (v: string) => crypto.createHmac("sha256", KEY).update(v).digest("base64url");
const makeSession = () => { const exp = String(Date.now() + 12 * 3600_000); return `${exp}.${sign(exp)}`; };
function isAdmin(req: Request) {
  if (!ADMIN_PW) return false;
  const c = String(req.headers.cookie || "").match(/(?:^|;\s*)ms_s=([^;]+)/)?.[1] || "";
  const [exp, sig] = c.split("."); if (!exp || !sig || Number(exp) < Date.now()) return false;
  const want = sign(exp); return want.length === sig.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig));
}
const pwOk = (pw: string) => { if (!ADMIN_PW) return false; const a = crypto.createHash("sha256").update(pw).digest(), b = crypto.createHash("sha256").update(ADMIN_PW).digest(); return crypto.timingSafeEqual(a, b); };

// ---------- article data ----------
type Art = { id: number; status: string; lang: L; category: string; title: string; summary: string; body: string; source_name: string; source_url: string; image_id: number | null; studio_card: boolean; video_url: string; featured: boolean; breaking: boolean; views: number; published_at: string | null; updated_at: string; created_at: string; origin: string; region: string; source_title: string; takeaways: string[]; why: string; persp: { a: { label: string; text: string }; b: { label: string; text: string } } | null; poll: { q: string; opts: string[] } | null };
const rowToArt = (r: any): Art => ({ ...r, takeaways: Array.isArray(r.takeaways) ? r.takeaways : [], why: r.why || "", persp: r.persp && r.persp.a && r.persp.b ? r.persp : null, poll: r.poll && r.poll.q && Array.isArray(r.poll.opts) && r.poll.opts.length >= 2 ? r.poll : null, id: Number(r.id), views: Number(r.views), image_id: r.image_id == null ? null : Number(r.image_id), published_at: r.published_at ? new Date(r.published_at).toISOString() : null, updated_at: new Date(r.updated_at).toISOString(), created_at: new Date(r.created_at).toISOString() });
const COLS = "id,status,lang,category,title,summary,body,source_name,source_url,image_id,studio_card,video_url,featured,breaking,views,published_at,updated_at,created_at,origin,region,source_title,takeaways,why,persp,poll";
async function published(lang: L, opts: { cat?: string; limit?: number; offset?: number; exclude?: number; region?: string; video?: boolean } = {}) {
  if (!dbOk) return [] as Art[];
  const args: any[] = [lang]; let w = "status='published' AND lang=$1";
  if (opts.cat) { args.push(opts.cat); w += ` AND category=$${args.length}`; }
  if (opts.region) { args.push(opts.region); w += ` AND region=$${args.length}`; }
  if (opts.video) w += " AND video_url<>''";
  if (opts.exclude) { args.push(opts.exclude); w += ` AND id<>$${args.length}`; }
  args.push(opts.limit || 20, opts.offset || 0);
  return (await q(`SELECT ${COLS} FROM site_articles WHERE ${w} ORDER BY published_at DESC LIMIT $${args.length - 1} OFFSET $${args.length}`, args)).map(rowToArt);
}
function cleanInput(b: any, prev?: Art) {
  const cat = CATS[String(b.category)] ? String(b.category) : prev?.category || "news";
  const lang: L = b.lang === "en" ? "en" : b.lang === "am" ? "am" : prev?.lang || "am";
  const url = (v: any) => { const s = clip(v, 500); try { return s && new URL(s).protocol === "https:" ? s : ""; } catch { return ""; } };
  return {
    title: clip(b.title, 220) || prev?.title || "", summary: clip(b.summary, 600), body: clip(b.body, 40000), category: cat, lang,
    source_name: clip(b.source_name, 120), source_url: url(b.source_url), video_url: url(b.video_url),
    image_id: b.image_id == null || b.image_id === "" ? null : Number(b.image_id) || null, studio_card: !!b.studio_card,
    featured: !!b.featured, breaking: !!b.breaking, region: REGIONS[String(b.region)] ? String(b.region) : prev?.region || "",
  };
}

/** Smart Brevity / Balance / Poll fields (admin form or Auto-Pilot) */
function cleanExtras(b: any) {
  const lines = (v: any, n: number, len: number) => (Array.isArray(v) ? v : String(v || "").split(/\n+/)).map((x: any) => clip(x, len)).filter(Boolean).slice(0, n);
  const takeaways = lines(b.takeaways, 3, 200), why = clip(b.why, 300);
  const pa = b.persp?.a || {}, pb = b.persp?.b || {};
  const persp = clip(pa.text, 400) && clip(pb.text, 400) ? { a: { label: clip(pa.label, 60) || "A", text: clip(pa.text, 400) }, b: { label: clip(pb.label, 60) || "B", text: clip(pb.text, 400) } } : null;
  const opts = lines(b.poll?.opts, 3, 80), pq = clip(b.poll?.q, 160);
  const poll = pq && opts.length >= 2 ? { q: pq, opts } : null;
  return { takeaways, why, persp, poll };
}
/** box shown when an article has no stored takeaways: first sentence of the first paragraphs + the summary */
function autoBrevity(a: Art): { takeaways: string[]; why: string } {
  if (a.takeaways.length) return { takeaways: a.takeaways, why: a.why };
  const first = (p: string) => (p.match(/^[\s\S]*?[.።!?](?=\s|$)/) || [p])[0].trim();
  const paras = a.body.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const sents = (p: string) => p.match(/[^.።!?]+[.።!?]+(?=\s|$)|[^.።!?]+$/g) || [p];
  const pool = [...paras.map(first), ...paras.flatMap((p) => sents(p).slice(1))].map((s) => s.trim());
  const tk: string[] = []; for (const s of pool) { if (tk.length >= 3) break; if (s.length > 20 && s.length < 260 && !tk.includes(s)) tk.push(s); }
  return { takeaways: tk, why: a.why };
}

// ---------- live utility strip: dates + USD/ETB, EUR/ETB (open.er-api.com, refreshed every 6 h, last value kept) ----------
let FX: { usd: number; eur: number; at: string } | null = null;
async function refreshFx() {
  try {
    const r = await fetch("https://open.er-api.com/v6/latest/USD", { signal: AbortSignal.timeout(10_000) });
    const j: any = await r.json(); const etb = Number(j?.rates?.ETB), eur = Number(j?.rates?.EUR);
    if (j?.result === "success" && etb > 0 && eur > 0) { FX = { usd: etb, eur: etb / eur, at: new Date().toISOString() }; if (dbOk) void kvSet("fx", FX).catch(() => {}); }
  } catch { /* keep the last value */ }
}
void ready.then(async () => { if (!FX && dbOk) { try { const r = await one("SELECT v FROM site_kv WHERE k='fx'"); if (r?.v?.usd) FX = r.v; } catch { /* none yet */ } } await refreshFx(); });
setInterval(refreshFx, 6 * 3600_000).unref();
function utilStrip(lang: L) {
  const now = new Date(), e = ethiopian(now);
  const greg = now.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Addis_Ababa" });
  const et = `${ET_DAYS[e.wd]}፣ ${ET_MONTHS[e.month - 1]} ${e.day} ቀን ${e.year} ዓ.ም.`;
  const fx = FX ? `<span>💵 USD/ETB <b>${FX.usd.toFixed(2)}</b></span><span>💶 EUR/ETB <b>${FX.eur.toFixed(2)}</b></span>` : "";
  const shortG = now.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "Africa/Addis_Ababa" }), shortE = `${ET_MONTHS[e.month - 1]} ${e.day}`;
  const long = lang === "en" ? `<span class="lg">📅 ${greg}</span><span class="lg">${et}</span>` : `<span class="lg">📅 ${et}</span><span class="lg">${greg}</span>`;
  const short = `<span class="sm">📅 ${lang === "en" ? `${shortG} · ${shortE}` : `${shortE} · ${shortG}`}</span>`;
  return `<div class="ustrip"><div class="wrap">${long}${short}${fx}</div></div>`;
}

// shared browser code: 🎧 listen (Web Speech API), 📸 9:16 story card (canvas), 📊 poll, ⚡ swipe actions
const CLIENT_JS = `
function MZvoice(l){try{var vs=speechSynthesis.getVoices();for(var i=0;i<vs.length;i++)if((vs[i].lang||"").toLowerCase().indexOf(l)===0)return vs[i]}catch(e){}return null}
var MZs={on:false,btn:null};
function MZstop(){try{speechSynthesis.cancel()}catch(e){}MZs.on=false;if(MZs.btn){MZs.btn.textContent=MZs.btn.getAttribute("data-label");MZs.btn=null}}
function MZspeak(parts,lang,btn,rate){if(!window.speechSynthesis)return;if(MZs.on&&MZs.btn===btn){MZstop();return}MZstop();MZs.on=true;MZs.btn=btn;if(btn)btn.textContent=btn.getAttribute("data-stop");var i=0;
function nx(){if(!MZs.on)return;if(i>=parts.length){MZstop();return}var u=new SpeechSynthesisUtterance(parts[i++]);u.lang=lang==="am"?"am-ET":"en-US";var v=MZvoice(lang==="am"?"am":"en");if(v)u.voice=v;u.rate=rate||1;u.onend=nx;u.onerror=nx;speechSynthesis.speak(u)}nx()}
function MZwrap(x,s,w){var words=s.split(/\\s+/),lines=[],cur="";for(var i=0;i<words.length;i++){var tt=cur?cur+" "+words[i]:words[i];if(x.measureText(tt).width>w&&cur){lines.push(cur);cur=words[i]}else cur=tt}if(cur)lines.push(cur);return lines}
function MZcard(o,btn){var c=document.createElement("canvas");c.width=1080;c.height=1920;var x=c.getContext("2d");var F='"Noto Sans Ethiopic","Inter",sans-serif';
var go=function(img,logo){var g=x.createLinearGradient(0,0,0,1920);g.addColorStop(0,"#0E223D");g.addColorStop(1,"#071426");x.fillStyle=g;x.fillRect(0,0,1080,1920);
if(logo)x.drawImage(logo,70,70,120,120);x.fillStyle="#D4AF37";x.font="800 54px "+F;x.fillText("ሚዛን ሚዲያ",215,130);x.fillStyle="#A9B6C8";x.font="700 30px "+F;x.fillText("MIZAN MEDIA",217,178);
if(img){var r=Math.max(1080/img.width,760/img.height),w=img.width*r,h=img.height*r;x.save();x.beginPath();x.rect(0,250,1080,760);x.clip();x.drawImage(img,(1080-w)/2,250+(760-h)/2,w,h);x.restore()}
x.fillStyle="#D4AF37";x.fillRect(0,1010,1080,8);var y=1090;x.font="800 34px "+F;var cw=x.measureText(o.cat).width+48;x.fillStyle="#22B8CF";x.fillRect(70,y-44,cw,62);x.fillStyle="#071426";x.fillText(o.cat,94,y);
y+=110;x.fillStyle="#FFFFFF";x.font="800 70px "+F;var tl=MZwrap(x,o.title,940).slice(0,6);for(var i=0;i<tl.length;i++){x.fillText(tl[i],70,y);y+=88}
if(o.point){y+=30;x.fillStyle="#F2C94C";x.fillRect(70,y-36,8,46);x.fillStyle="#D5DEEA";x.font="600 40px "+F;var pl=MZwrap(x,o.point,900).slice(0,4);for(var j=0;j<pl.length;j++){x.fillText(pl[j],100,y);y+=56}}
x.fillStyle="#D4AF37";x.fillRect(70,1770,940,4);x.fillStyle="#F2C94C";x.font="800 46px "+F;x.fillText("mmizanmedia.com",70,1850);
c.toBlob(function(b){if(!b)return;var name="mizan-media-story.png";var f;try{f=new File([b],name,{type:"image/png"})}catch(e){}
if(f&&navigator.canShare&&navigator.canShare({files:[f]})){navigator.share({files:[f],title:o.title,text:o.title+" — mmizanmedia.com"}).catch(function(){})}
else{var a=document.createElement("a");a.href=URL.createObjectURL(b);a.download=name;document.body.appendChild(a);a.click();setTimeout(function(){URL.revokeObjectURL(a.href);a.remove()},2000)}
if(btn)btn.textContent=btn.getAttribute("data-label")},"image/png")};
if(btn){btn.setAttribute("data-label",btn.getAttribute("data-label")||btn.textContent);btn.textContent="⏳"}
var load=function(src){return new Promise(function(res){if(!src)return res(null);var i=new Image();i.onload=function(){res(i)};i.onerror=function(){res(null)};i.src=src})};
var fonts=document.fonts&&document.fonts.load?Promise.all([document.fonts.load("800 70px \\"Noto Sans Ethiopic\\""),document.fonts.load("600 40px \\"Noto Sans Ethiopic\\"")]).catch(function(){}):Promise.resolve();
Promise.all([load(o.img),load(window.MZB+"/static/logo.png"),fonts]).then(function(r){go(r[0],r[1])})}
function MZpoll(box){var id=box.getAttribute("data-id"),k="mm_poll_"+id,dev;try{dev=localStorage.getItem("mm_dev");if(!dev){dev=Math.random().toString(36).slice(2)+Date.now().toString(36);localStorage.setItem("mm_dev",dev)}}catch(e){dev="x"+Math.random().toString(36).slice(2)}
var show=function(counts,mine){var tot=counts.reduce(function(a,b){return a+b},0)||1;var bs=box.querySelectorAll("button.o");for(var i=0;i<bs.length;i++){var pc=Math.round(counts[i]*100/tot);bs[i].querySelector(".bar").style.width=pc+"%";bs[i].querySelector(".pc").textContent=pc+"%";bs[i].disabled=true;if(i===mine)bs[i].classList.add("me")}
box.querySelector(".tot").textContent=counts.reduce(function(a,b){return a+b},0)+" "+box.getAttribute("data-votes")+" · "+box.getAttribute("data-thanks")};
var counts=JSON.parse(box.getAttribute("data-counts")||"[]"),m=null;try{m=localStorage.getItem(k)}catch(e){}if(m!==null)show(counts,Number(m));
var bs=box.querySelectorAll("button.o");for(var i=0;i<bs.length;i++)(function(i){bs[i].addEventListener("click",function(){fetch(window.MZB+"/poll/"+id,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({choice:i,device:dev})}).then(function(r){return r.json()}).then(function(j){if(j&&j.counts){try{localStorage.setItem(k,String(j.mine))}catch(e){}show(j.counts,j.mine)}}).catch(function(){})})})(i)}
function MZinit(){var d=document;var data=d.getElementById("mzdata");var D=data?JSON.parse(data.textContent):null;var canSpeak=!!window.speechSynthesis;
var hideNoVoice=function(){var ls=d.querySelectorAll("[data-say]");for(var i=0;i<ls.length;i++){var l=ls[i].getAttribute("data-lang");if(!canSpeak||(l==="am"&&!MZvoice("am")))ls[i].style.display="none";else ls[i].style.display=""}};
if(canSpeak){hideNoVoice();try{speechSynthesis.onvoiceschanged=hideNoVoice}catch(e){}}else hideNoVoice();
var ss=d.querySelectorAll("[data-say]");for(var i=0;i<ss.length;i++)(function(b){b.setAttribute("data-label",b.textContent);b.addEventListener("click",function(){var r=Number(b.getAttribute("data-rate")||1);MZspeak(JSON.parse(b.getAttribute("data-say")),b.getAttribute("data-lang"),b,r)})})(ss[i]);
var sp=d.getElementById("speed");if(sp)sp.addEventListener("click",function(){var r=sp.textContent==="1x"?1.25:1;sp.textContent=r===1?"1x":"1.25x";var lb=d.getElementById("listen");if(lb){lb.setAttribute("data-rate",r);if(MZs.on){MZstop();lb.click()}}});
var cs=d.querySelectorAll("[data-card]");for(var j=0;j<cs.length;j++)(function(b){b.addEventListener("click",function(){MZcard(JSON.parse(b.getAttribute("data-card")),b)})})(cs[j]);
var sh=d.querySelectorAll("[data-share]");for(var k=0;k<sh.length;k++)(function(b){b.addEventListener("click",function(){var u=b.getAttribute("data-share"),tt=b.getAttribute("data-title")||"";if(navigator.share)navigator.share({title:tt,text:tt,url:u}).catch(function(){});else window.open("https://wa.me/?text="+encodeURIComponent(tt+" "+u),"_blank")})})(sh[k]);
var ps=d.querySelectorAll(".poll[data-id]");for(var p=0;p<ps.length;p++)MZpoll(ps[p]);
if(/[?&]card=1/.test(location.search)){var cb=d.querySelector("[data-card]");if(cb)setTimeout(function(){cb.click()},400)}}
`;

// ---------- page shell ----------
const CSS = `
:root{--bg:#071426;--card:#0E223D;--card2:#12294a;--gold:#D4AF37;--btn:#F2C94C;--cyan:#22B8CF;--red:#DC2626;--tx:#EEF2F8;--mut:#A9B6C8;--line:rgba(34,184,207,.22)}
html[data-theme=light]{--bg:#F7F5EE;--card:#FFFFFF;--card2:#F1EEE4;--tx:#071426;--mut:#4B5B70;--line:rgba(7,20,38,.14);--gold:#9C7A12}
*{box-sizing:border-box}html,body{margin:0}body{background:var(--bg);color:var(--tx);font-family:"Noto Sans Ethiopic","Inter",system-ui,sans-serif;line-height:1.6;-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration:none}img{max-width:100%;display:block}.wrap{max-width:1160px;margin:0 auto;padding:0 16px}
.ticker{background:var(--red);color:#fff;font-size:14px;overflow:hidden;white-space:nowrap;display:flex;align-items:center}
.ticker b{background:#071426;color:#fff;padding:7px 12px;font-weight:800;letter-spacing:.04em;flex:none;z-index:1}.ticker .vw{overflow:hidden;flex:1;min-width:0}.ticker .tr{display:inline-flex;white-space:nowrap;padding-left:14px;animation:tk var(--tk,45s) linear infinite;will-change:transform}
.ticker .tr a{margin-right:42px}.ticker .tr a:before{content:"●";margin-right:8px;opacity:.8}.ticker:hover .tr{animation-play-state:paused}@keyframes tk{from{transform:translateX(0)}to{transform:translateX(-50%)}}
@media (prefers-reduced-motion:reduce){.ticker .tr{animation:none}.ticker .tr .dup{display:none}}
header.top{position:sticky;top:0;z-index:20;background:color-mix(in srgb,var(--bg) 92%,transparent);backdrop-filter:blur(10px);border-bottom:1px solid var(--line)}
.bar{display:flex;align-items:center;gap:10px;min-height:62px}.brand{display:flex;align-items:center;gap:10px;font-weight:800;font-size:18px;color:var(--gold);white-space:nowrap}@media (max-width:520px){.brand{font-size:15px}.brand small{font-size:9px;letter-spacing:.14em}.brand img{width:36px;height:36px}.pill{padding:5px 10px;font-size:12px}}
.brand img{width:42px;height:42px;border-radius:50%}.brand small{display:block;font-size:10px;letter-spacing:.24em;color:var(--mut);font-weight:600}
.sp{flex:1}.hb{display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end}
.pill{border:1px solid var(--line);border-radius:999px;padding:6px 12px;font-size:13px;font-weight:600;background:var(--card);cursor:pointer;color:var(--tx)}
.pill.gold{background:var(--btn);color:#071426;border-color:var(--btn)}.pill.on{border-color:var(--cyan);color:var(--cyan)}
.lang{display:inline-flex;border:1px solid var(--line);border-radius:999px;overflow:hidden}.lang a{padding:6px 10px;font-size:13px;font-weight:700}.lang a.on{background:var(--gold);color:#071426}
.menu{border:1px solid var(--line);background:var(--card);color:var(--tx);border-radius:10px;width:40px;height:38px;font-size:20px;cursor:pointer}
nav.cats{border-top:1px solid var(--line)}nav.cats .wrap{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none}nav.cats a{padding:10px 12px;font-weight:700;font-size:14.5px;white-space:nowrap;border-bottom:3px solid transparent}
nav.cats a.on,nav.cats a:hover{border-color:var(--gold);color:var(--gold)}@media (max-width:760px){nav.cats{display:none}nav.cats.open{display:block}nav.cats .wrap{flex-direction:column}.hide-sm{display:none}}
main{padding:20px 0 10px}.kick{color:var(--cyan);font-size:12.5px;font-weight:800;letter-spacing:.08em;text-transform:uppercase}
.h2{font-size:22px;margin:22px 0 12px;display:flex;align-items:center;gap:10px}.h2:before{content:"";width:6px;height:22px;background:var(--gold);border-radius:3px}
.top-grid{display:grid;grid-template-columns:1.6fr 1fr;gap:18px}@media (max-width:900px){.top-grid{grid-template-columns:1fr}}
.feat{background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:hidden}.feat .im{aspect-ratio:16/9;background:#0b1b33;overflow:hidden}.feat .im img{width:100%;height:100%;object-fit:cover}
.feat .tx{padding:16px 18px 18px}.feat h1{font-size:clamp(22px,3.2vw,32px);line-height:1.3;margin:6px 0 8px}.feat p{color:var(--mut);margin:0}
.chip{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:800;color:var(--gold)}.chip i{width:8px;height:8px;border-radius:50%;display:inline-block}
.meta{font-size:12.5px;color:var(--mut);margin-top:8px}.bk{background:var(--red);color:#fff;border-radius:6px;padding:1px 7px;font-size:11px;font-weight:800;margin-right:6px}
.list{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:6px 14px}.list a{display:block;padding:12px 0;border-bottom:1px solid var(--line)}.list a:last-child{border:0}
.list b{display:block;font-size:15.5px;line-height:1.4}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden;display:flex;flex-direction:column}.card .im{aspect-ratio:16/9;background:#0b1b33;overflow:hidden}.card .im img{width:100%;height:100%;object-fit:cover}
.card .tx{padding:12px 14px 14px}.card h3{font-size:16.5px;line-height:1.4;margin:6px 0}.card p{color:var(--mut);font-size:14px;margin:0;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.empty{background:var(--card);border:1px dashed var(--line);border-radius:14px;padding:28px;text-align:center;color:var(--mut)}
.band{margin-top:34px;padding:30px 0;border-top:1px solid var(--line)}.split{display:grid;grid-template-columns:1fr 1.2fr;gap:26px;align-items:center}@media (max-width:820px){.split{grid-template-columns:1fr}}
.shot{border-radius:16px;overflow:hidden;border:1px solid var(--line);max-height:520px}.shot img{width:100%;height:100%;object-fit:cover}
.pts{padding-left:18px}.pts li{margin:8px 0}.en{color:var(--mut);font-size:13.5px}
.btn{display:inline-flex;align-items:center;gap:8px;padding:11px 16px;border-radius:12px;font-weight:700;background:var(--btn);color:#071426;border:0;cursor:pointer}
.btn.ghost{background:transparent;color:var(--tx);border:1px solid var(--line)}.socials{display:flex;gap:10px;flex-wrap:wrap}
.ads{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin:14px 0}.ads div{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px}
footer.ft{margin-top:30px;border-top:1px solid var(--line);padding:24px 0 34px;font-size:14px;color:var(--mut)}footer .row{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}footer a{color:var(--tx)}footer a:hover{color:var(--gold)}
.crumb{font-size:13px;color:var(--mut);margin-bottom:10px}.crumb a{color:var(--cyan)}
article.story{max-width:780px;margin:0 auto}article.story h1{font-size:clamp(26px,4vw,40px);line-height:1.25;margin:8px 0 10px}.lede{font-size:18px;color:var(--mut);margin:0 0 12px}
.byline{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;font-size:13px;color:var(--mut);border-top:1px solid var(--line);border-bottom:1px solid var(--line);padding:10px 0;margin:12px 0 16px}
.media{border-radius:14px;overflow:hidden;border:1px solid var(--line);background:#000;margin:0 0 18px}.media iframe,.media video{width:100%;aspect-ratio:16/9;border:0;display:block}.media.tt iframe{aspect-ratio:9/16;max-height:740px}
.photo{border-radius:14px;overflow:hidden;border:1px solid var(--line);margin:0 0 18px;background:var(--card)}.photo img{width:100%;max-height:520px;object-fit:cover}
.body{font-size:18px;line-height:1.85}.body p{margin:0 0 16px}.src{background:var(--card);border-left:4px solid var(--gold);border-radius:8px;padding:10px 14px;margin:18px 0;font-size:14.5px}
.share{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0}.share a,.share button{font:inherit;font-size:13px;font-weight:700;padding:8px 12px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--tx);cursor:pointer}
.page{max-width:780px;margin:0 auto}.page h1{font-size:30px}.page h2{font-size:19px;margin-top:22px;color:var(--gold)}.page p,.page li{font-size:16px}
.live{display:inline-flex;align-items:center;gap:6px;background:var(--red);color:#fff;font-weight:800;font-size:11px;border-radius:6px;padding:2px 8px}.live i{width:7px;height:7px;border-radius:50%;background:#fff;animation:bl 1.2s infinite}@keyframes bl{50%{opacity:.25}}
/* v2: header, sticky sections bar, drawer, BBC-style home */
.icon{border:1px solid var(--line);background:var(--card);color:var(--tx);border-radius:10px;min-width:38px;height:38px;font-size:17px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0 9px}
.livebtn{display:inline-flex;align-items:center;gap:6px;background:var(--red);color:#fff;font-weight:800;font-size:12.5px;border-radius:999px;padding:6px 11px}.livebtn i{width:7px;height:7px;border-radius:50%;background:#fff;animation:bl 1.2s infinite}
@media (max-width:640px){.hb .pill.gold,.hb .theme-d{display:none}.bar{gap:6px}.hb{gap:6px;flex-wrap:nowrap}.livebtn{padding:5px 9px;font-size:11.5px}}
@media (max-width:430px){.brand>span{display:none}.icon{min-width:34px;height:34px;padding:0 7px}}

nav.secbar{position:relative;z-index:19;background:var(--card);border-bottom:1px solid var(--line)}nav.secbar .wrap{display:flex;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}nav.secbar .wrap::-webkit-scrollbar{display:none}
nav.secbar a{padding:11px 13px;font-weight:700;font-size:14px;white-space:nowrap;border-bottom:3px solid transparent;color:var(--mut)}nav.secbar a.on{border-color:var(--gold);color:var(--tx)}@media (hover:hover){nav.secbar a:hover{color:var(--tx)}}
.drawer{position:fixed;inset:0;z-index:50;display:none}.drawer.open{display:block}.drawer .bg{position:absolute;inset:0;background:rgba(0,0,0,.55)}
.drawer .pn{position:absolute;left:0;top:0;bottom:0;width:min(380px,88vw);background:var(--bg);border-right:1px solid var(--line);overflow-y:auto;padding:16px}
.drawer form{display:flex;gap:6px;margin:10px 0 14px}.drawer input{flex:1;font:inherit;padding:10px 12px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--tx)}
.drawer details{border-top:1px solid var(--line);padding:6px 0}.drawer summary{cursor:pointer;font-weight:800;padding:10px 2px;list-style:none;display:flex;justify-content:space-between}.drawer summary:after{content:"＋";color:var(--gold)}.drawer details[open] summary:after{content:"－"}
.drawer .cols{display:grid;grid-template-columns:1fr 1fr;gap:2px 12px;padding-bottom:8px}.drawer .cols a,.drawer .one a{display:block;padding:7px 2px;font-size:14.5px}.drawer .cols a:hover,.drawer .one a:hover{color:var(--gold)}
.hero{display:flex;flex-direction:column;justify-content:flex-end;position:relative;border-radius:16px;overflow:hidden;border:1px solid var(--line);background:#0b1b33;min-height:min(56vw,520px)}.hero img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.hero .ov{position:relative;padding:64px 20px 18px;background:linear-gradient(to top,rgba(7,20,38,.95) 0%,rgba(7,20,38,.72) 55%,rgba(7,20,38,.35) 100%)}.hero .ov .chip{display:inline-flex;background:rgba(7,20,38,.8);padding:3px 10px;border-radius:999px;border:1px solid rgba(242,201,76,.35)}@media (max-width:640px){.hero{min-height:300px}.hero .ov{padding:56px 16px 16px}.hero h1{font-size:23px}}.hero h1{color:#fff;font-size:clamp(22px,3.6vw,38px);line-height:1.22;margin:8px 0 6px}.hero p{color:#d5deea;margin:0;max-width:760px}.hero .meta{color:#c2cede}
.g2{display:grid;grid-template-columns:repeat(2,1fr);gap:14px;margin-top:16px}@media (min-width:900px){.g2{grid-template-columns:repeat(3,1fr)}}
.g2 .card h3{font-size:15px}.g2 .card p{display:none}@media (min-width:700px){.g2 .card p{display:-webkit-box}}
.cols2{display:grid;grid-template-columns:1.7fr 1fr;gap:20px}@media (max-width:900px){.cols2{grid-template-columns:1fr}}
.trend{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:6px 14px}.trend a{display:flex;gap:12px;padding:11px 0;border-bottom:1px solid var(--line);align-items:flex-start}.trend a:last-child{border:0}
.trend .n{font-size:26px;font-weight:800;color:var(--gold);line-height:1;min-width:26px}.trend b{font-size:15px;line-height:1.4}
.blk{margin-top:8px}.blk .hd{display:flex;justify-content:space-between;align-items:center}.blk .hd a.va{color:var(--cyan);font-weight:700;font-size:13.5px}
.rows a{display:grid;grid-template-columns:120px 1fr;gap:12px;padding:10px 0;border-bottom:1px solid var(--line);align-items:center}.rows a:last-child{border:0}.rows img{width:120px;aspect-ratio:16/10;object-fit:cover;border-radius:10px}
.rows b{font-size:15px;line-height:1.4;display:block}@media (max-width:520px){.rows a{grid-template-columns:96px 1fr}.rows img{width:96px}}
.sponsor{margin:26px 0;border:1px dashed var(--line);border-radius:14px;padding:16px;text-align:center;color:var(--mut);font-size:14px}.sponsor b{display:block;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--gold);margin-bottom:4px}
.cbar{position:fixed;left:12px;right:12px;bottom:12px;z-index:40;max-width:640px;margin:0 auto;background:var(--card);border:1px solid var(--gold);border-radius:14px;padding:10px 12px;display:none;gap:10px;align-items:center;font-size:13.5px;box-shadow:0 8px 30px rgba(0,0,0,.35)}.cbar.show{display:flex}.cbar span{flex:1}
.share a.x{font-weight:800}@media (max-width:560px){.share{display:grid;grid-template-columns:repeat(5,1fr);gap:6px}.share>.meta{grid-column:1/-1}.share a,.share button{padding:9px 2px;font-size:12px;text-align:center;white-space:nowrap;justify-content:center}}.cardimg{position:relative}.cardimg .brandtx{position:absolute;inset:auto 0 0 0;padding:8px 10px;font-weight:800;font-size:13px;color:#fff;background:linear-gradient(transparent,rgba(7,20,38,.85))}
.ustrip{background:var(--bg);border-bottom:1px solid var(--line);font-size:12.5px;color:var(--mut)}.ustrip .wrap{display:flex;gap:14px;overflow-x:auto;white-space:nowrap;padding-top:5px;padding-bottom:5px;scrollbar-width:none}.ustrip b{color:var(--gold)}.ustrip .sm{display:none}@media (max-width:560px){.ustrip .lg{display:none}.ustrip .sm{display:inline}.ustrip .wrap{gap:12px}}
.brev{border:2px solid var(--gold);border-radius:14px;padding:12px 16px;margin:0 0 18px;background:var(--card)}.brev h3{margin:0 0 6px;font-size:15px;color:var(--gold)}.brev ul{margin:0;padding-left:20px}.brev li{margin:5px 0;font-size:16px}.brev .why{margin-top:8px;font-size:15px}.brev .why b{color:var(--cyan)}
.tools{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 14px}.tools button,.tools a{font:inherit;font-size:13.5px;font-weight:700;padding:8px 12px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--tx);cursor:pointer}.tools .gold{background:var(--btn);color:#071426;border-color:var(--btn)}
.bal{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:18px 0}.bal>div{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px}.bal b{display:block;color:var(--cyan);font-size:13px;margin-bottom:4px}.bal>div+div b{color:var(--gold)}@media (max-width:560px){.bal{grid-template-columns:1fr}}
.poll{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px;margin:18px 0}.poll h3{margin:0 0 10px;font-size:16px}.poll button.o{display:block;width:100%;text-align:left;font:inherit;padding:10px 12px;margin:6px 0;border-radius:10px;border:1px solid var(--line);background:var(--card2);color:var(--tx);cursor:pointer;position:relative;overflow:hidden}
.poll button.o .bar{position:absolute;left:0;top:0;bottom:0;background:color-mix(in srgb,var(--cyan) 28%,transparent);width:0;transition:width .5s}.poll button.o span{position:relative}.poll button.o.me{border-color:var(--gold)}.poll .pc{float:right;font-weight:800;position:relative}
.top5{display:flex;align-items:center;justify-content:space-between;gap:10px;background:var(--card);border:1px solid var(--gold);border-radius:14px;padding:10px 14px;margin:0 0 14px;cursor:pointer;font-weight:800;color:var(--tx);width:100%;font-family:inherit;font-size:15px}.top5 small{color:var(--mut);font-weight:600}
.swp{height:calc(100svh - 150px);overflow-y:auto;scroll-snap-type:y mandatory;border-radius:16px;margin:-10px -16px 0}.swp section{height:calc(100svh - 150px);scroll-snap-align:start;position:relative;display:flex;flex-direction:column;justify-content:flex-end;background:#0b1b33 center/cover no-repeat;color:#fff}
.swp section .sh{background:linear-gradient(transparent,rgba(7,20,38,.95) 40%);padding:28px 18px 18px}.swp h2{font-size:24px;line-height:1.25;margin:8px 0}.swp p{color:#d5deea;margin:0 0 12px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.swp .act{display:grid;grid-template-columns:1fr 1fr;gap:8px}.swp .act a,.swp .act button{text-align:center;white-space:nowrap}.swp .act a,.swp .act button{font:inherit;font-size:13.5px;font-weight:700;padding:9px 12px;border-radius:10px;border:1px solid rgba(255,255,255,.25);background:rgba(14,34,61,.85);color:#fff;cursor:pointer}.swp .act .gold{background:var(--btn);color:#071426;border-color:var(--btn)}
.qz{max-width:680px;margin:0 auto}.qz .q{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;margin:12px 0}.qz .q h3{margin:0 0 10px;font-size:17px}.qz button.o{display:block;width:100%;text-align:left;font:inherit;padding:10px 12px;margin:6px 0;border-radius:10px;border:1px solid var(--line);background:var(--card2);color:var(--tx);cursor:pointer}
.qz button.o.ok{border-color:#5ee0a8;background:color-mix(in srgb,#5ee0a8 18%,var(--card2))}.qz button.o.no{border-color:var(--red)}.qz .res{text-align:center;border:2px solid var(--gold);border-radius:16px;padding:22px;background:var(--card)}.qz .res .big{font-size:48px;font-weight:800;color:var(--gold)}
.srch{display:flex;gap:8px;margin:4px 0 16px}.srch input{flex:1;font:inherit;padding:11px 12px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--tx)}
`;
/** photo if the story has one; otherwise a per-category Mizan Media editorial card (the studio photo is kept for the hero and video stories) */
function cardImg(a: Art, base: string, opts: { hero?: boolean } = {}) {
  if (a.image_id) return `${base}/i/${a.image_id}.jpg`;
  if (opts.hero || a.video_url) return `${base}/static/studio.jpg`;
  return `${base}/card/${a.id}.svg?v=${encodeURIComponent(String(a.updated_at || "").slice(0, 19))}`;
}
const CARD_STYLE: Record<string, { c1: string; c2: string; acc: string; icon: string; pat: "rings" | "grid" | "diag" | "waves" | "dots" | "bars" }> = {
  ethiopia: { c1: "#0E3B2E", c2: "#071426", acc: "#F2C94C", icon: "🌍", pat: "rings" },
  world: { c1: "#0E2A52", c2: "#071426", acc: "#22B8CF", icon: "🌐", pat: "grid" },
  us: { c1: "#2A1A4A", c2: "#071426", acc: "#9DB4FF", icon: "🇺🇸", pat: "diag" },
  politics: { c1: "#3A1420", c2: "#071426", acc: "#F2C94C", icon: "🏛️", pat: "bars" },
  economy: { c1: "#3B2E0A", c2: "#071426", acc: "#F2C94C", icon: "📈", pat: "bars" },
  tech: { c1: "#062F3A", c2: "#071426", acc: "#22B8CF", icon: "💡", pat: "grid" },
  sports: { c1: "#0B3A1C", c2: "#071426", acc: "#5EE0A8", icon: "⚽", pat: "diag" },
  social: { c1: "#123A3A", c2: "#071426", acc: "#7FE3D8", icon: "🤝", pat: "waves" },
  viral: { c1: "#4A1240", c2: "#160A26", acc: "#F2C94C", icon: "🔥", pat: "dots" },
  diaspora: { c1: "#0E2F4A", c2: "#071426", acc: "#F2C94C", icon: "✈️", pat: "waves" },
  news: { c1: "#0E223D", c2: "#071426", acc: "#D4AF37", icon: "📰", pat: "rings" },
};
// clean 48×48 line icons (no emoji: emoji render with white boxes on some phones)
const ICONS: Record<string, string> = {
  ethiopia: `<circle cx="24" cy="24" r="18"/><path d="M6 24h36M24 6c6 6 6 30 0 36M24 6c-6 6-6 30 0 36"/>`,
  world: `<circle cx="24" cy="24" r="18"/><path d="M8 17h32M8 31h32M24 6c7 7 7 29 0 36M24 6c-7 7-7 29 0 36"/>`,
  us: `<path d="M10 42V8"/><path d="M10 10h26l-5 8 5 8H10"/>`,
  politics: `<path d="M6 40h36M9 34h30M24 6 7 16h34z"/><path d="M12 18v14M20 18v14M28 18v14M36 18v14"/>`,
  economy: `<path d="M6 40h36"/><path d="M8 32l10-10 7 7 15-15"/><path d="M32 14h8v8"/>`,
  tech: `<rect x="12" y="12" width="24" height="24" rx="4"/><path d="M18 6v6M24 6v6M30 6v6M18 36v6M24 36v6M30 36v6M6 18h6M6 24h6M6 30h6M36 18h6M36 24h6M36 30h6"/><rect x="19" y="19" width="10" height="10" rx="2"/>`,
  sports: `<circle cx="24" cy="24" r="18"/><path d="M24 15l8 6-3 9h-10l-3-9z"/><path d="M24 6v9M32 21l9-3M29 30l5 8M19 30l-5 8M16 21l-9-3"/>`,
  social: `<path d="M24 41s-15-9-15-20a8 8 0 0 1 15-4 8 8 0 0 1 15 4c0 11-15 20-15 20z"/><path d="M17 24h5l2-4 3 8 2-4h5"/>`,
  viral: `<path d="M24 42c-8 0-13-6-13-13 0-8 7-11 8-19 4 3 7 7 7 11 2-2 3-4 3-6 5 4 8 9 8 14 0 7-5 13-13 13z"/>`,
  diaspora: `<path d="M42 10 6 24l14 4 4 14 6-10 8 6z"/><path d="M20 28 42 10"/>`,
  news: `<rect x="7" y="9" width="34" height="30" rx="3"/><path d="M13 17h22M13 24h22M13 31h14"/>`,
};
let LOGO_DATA = "";
function logoData() {
  if (LOGO_DATA) return LOGO_DATA;
  for (const d of [path.resolve(process.cwd(), "dist/public/site"), path.resolve(process.cwd(), "client/public/site")]) {
    try { LOGO_DATA = "data:image/png;base64," + fs.readFileSync(path.join(d, "logo-96.png")).toString("base64"); return LOGO_DATA; } catch { /* next */ }
  }
  return "";
}
function wrapLines(s: string, max: number, n: number) {
  const words = s.split(/\s+/).filter(Boolean), out: string[] = []; let cur = "";
  for (const w of words) { const tt = cur ? cur + " " + w : w; if (tt.length > max && cur) { out.push(cur); cur = w; } else cur = tt; if (out.length === n) break; }
  if (out.length < n && cur) out.push(cur);
  if (out.join(" ").length < s.trim().length && out.length) out[out.length - 1] = out[out.length - 1].replace(/[\s.,;:፣።-]*$/, "") + "…";
  return out.slice(0, n);
}
function brandCardSvg(a: Art): string {
  const st = CARD_STYLE[a.category] || CARD_STYLE.news, am = a.lang === "am";
  let h = 0; for (const ch of String(a.id) + a.title) h = (h * 31 + ch.charCodeAt(0)) >>> 0; // per-story variation
  const rx = 760 + (h % 300), ry = 80 + ((h >> 8) % 220);
  const pats: Record<string, string> = {
    rings: [0, 1, 2, 3, 4].map((i) => `<circle cx="${rx}" cy="${ry}" r="${110 + i * 85}" fill="none" stroke="${st.acc}" stroke-opacity="${0.22 - i * 0.035}" stroke-width="3"/>`).join(""),
    grid: Array.from({ length: 14 }, (_, i) => `<line x1="${560 + i * 50}" y1="0" x2="${560 + i * 50}" y2="675" stroke="${st.acc}" stroke-opacity=".10"/><line x1="560" y1="${i * 50}" x2="1200" y2="${i * 50}" stroke="${st.acc}" stroke-opacity=".10"/>`).join("") + `<circle cx="${rx}" cy="${ry + 120}" r="90" fill="${st.acc}" fill-opacity=".10"/>`,
    diag: Array.from({ length: 16 }, (_, i) => `<line x1="${520 + i * 60}" y1="0" x2="${220 + i * 60}" y2="675" stroke="${st.acc}" stroke-opacity="${i % 3 ? 0.08 : 0.2}" stroke-width="${i % 3 ? 2 : 6}"/>`).join(""),
    waves: Array.from({ length: 7 }, (_, i) => `<path d="M0 ${120 + i * 70} Q 300 ${60 + i * 70 + (h % 40)} 600 ${120 + i * 70} T 1200 ${120 + i * 70}" fill="none" stroke="${st.acc}" stroke-opacity="${0.16 - i * 0.015}" stroke-width="3"/>`).join(""),
    dots: Array.from({ length: 90 }, (_, i) => `<circle cx="${620 + (i % 10) * 60}" cy="${30 + Math.floor(i / 10) * 60}" r="${4 + ((h >> (i % 16)) & 3) * 2}" fill="${st.acc}" fill-opacity=".16"/>`).join(""),
    bars: Array.from({ length: 9 }, (_, i) => { const bh = 70 + i * 26 + (((h >> i) & 7) * 12); return `<rect x="${640 + i * 56}" y="${430 - bh}" width="36" height="${bh}" rx="6" fill="${st.acc}" fill-opacity="${0.16 + (i % 3) * 0.05}"/>`; }).join(""),
  };
  const font = `'Noto Sans Ethiopic','Inter','Segoe UI',Arial,sans-serif`, logo = logoData();
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 675" width="1200" height="675" role="img" aria-label="${esc(a.title)}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${st.c1}"/><stop offset="1" stop-color="${st.c2}"/></linearGradient>
<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#071426" stop-opacity="0"/><stop offset="1" stop-color="#071426" stop-opacity=".75"/></linearGradient></defs>
<rect width="1200" height="675" fill="url(#g)"/>${pats[st.pat]}<rect y="300" width="1200" height="375" fill="url(#s)"/>
<rect x="0" y="0" width="12" height="675" fill="${st.acc}"/>
<g transform="translate(${430 + (h % 40) - 20},${180 + ((h >> 6) % 30)}) scale(7)" fill="none" stroke="${st.acc}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" opacity=".95">${ICONS[a.category] || ICONS.news}</g>
<rect x="64" y="64" rx="22" height="44" width="${catName(a.category, a.lang).length * (am ? 26 : 17) + 48}" fill="${st.acc}"/>
<text x="88" y="95" font-family="${font}" font-size="24" font-weight="800" fill="#071426">${esc(catName(a.category, a.lang))}</text>
<rect x="64" y="574" width="1072" height="2" fill="${st.acc}" fill-opacity=".55"/>
${logo ? `<image href="${logo}" x="64" y="592" width="52" height="52"/>` : ""}<text x="${logo ? 128 : 64}" y="628" font-family="${font}" font-size="28" font-weight="800" fill="#D4AF37">ሚዛን ሚዲያ</text>
<text x="1136" y="628" font-family="${font}" font-size="24" font-weight="700" fill="#F2C94C" text-anchor="end">mmizanmedia.com</text></svg>`;
}
function shell(o: { req: Request; base: string; lang: L; title: string; desc: string; path: string; ogImage?: string; type?: string; body: string; ticker?: Art[]; active?: string; jsonld?: any; nonce: string; noindex?: boolean }) {
  const { base, lang, nonce } = o; const origin = originOf(o.req);
  const url = origin + base + o.path, alt = (l: L) => `${base}${o.path}${o.path.includes("?") ? "&" : "?"}lang=${l}`;
  const og = o.ogImage || `${origin}${base}/static/og.jpg`;
  const tick = (o.ticker || []).length
    ? `<div class="ticker" role="marquee"><b>${t("breaking", lang)}</b><div class="vw"><div class="tr" style="--tk:${Math.max(20, o.ticker!.reduce((n, a) => n + a.title.length, 0) * 0.32).toFixed(0)}s">${[0, 1].map((k) => `<span${k ? ' class="dup" aria-hidden="true"' : ""}>${o.ticker!.map((a) => `<a href="${base}/a/${a.id}"${k ? ' tabindex="-1"' : ""}>${esc(a.title)}</a>`).join("")}</span>`).join("")}</div></div></div>` : "";
  const on = (k: string) => (o.active === k ? ' class="on"' : "");
  const bar = `<a href="${base}/"${on("home")}>${t("top", lang)}</a><a href="${base}/swipe"${on("swipe")}>${t("swipe", lang)}</a><a href="${base}/quiz"${on("quiz")}>${lang === "en" ? "🧠 Quiz" : "🧠 ጥያቄዎች"}</a>${BAR[lang].map((c) => `<a href="${base}/c/${c}"${on(c)}>${catName(c, lang)}</a>`).join("")}<a href="${base}/video"${on("video")}>${t("video", lang)}</a>`;
  const topics = `<a href="${base}/">${t("top", lang)}</a>` + BAR[lang].map((c) => `<a href="${base}/c/${c}">${catName(c, lang)}</a>`).join("") + `<a href="${base}/video">${t("video", lang)}</a>`;
  const regions = Object.keys(REGIONS).map((r) => `<a href="${base}/r/${r}">${REGIONS[r][lang]}</a>`).join("");
  return `<!doctype html><html lang="${lang}" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(o.title)}</title><meta name="description" content="${esc(o.desc)}"><link rel="canonical" href="${esc(url)}">${o.noindex ? '<meta name="robots" content="noindex">' : ""}
<meta property="og:site_name" content="ሚዛን ሚዲያ · Mizan Media"><meta property="og:type" content="${o.type || "website"}"><meta property="og:title" content="${esc(o.title)}"><meta property="og:description" content="${esc(o.desc)}">
<meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${esc(og)}"><meta property="og:locale" content="${lang === "en" ? "en_US" : "am_ET"}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(o.title)}"><meta name="twitter:description" content="${esc(o.desc)}"><meta name="twitter:image" content="${esc(og)}">
<meta name="theme-color" content="#071426"><link rel="icon" href="${base}/static/favicon.png"><link rel="apple-touch-icon" href="${base}/static/apple-touch-icon.png">
<link rel="alternate" type="application/rss+xml" title="Mizan Media" href="${base}/rss.xml?lang=${lang}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Noto+Sans+Ethiopic:wght@400;600;800&family=Inter:wght@400;600;800&display=swap" rel="stylesheet">
<script nonce="${nonce}">try{var th=localStorage.getItem("mm_theme");if(th)document.documentElement.dataset.theme=th}catch(e){}</script>
${o.jsonld ? `<script type="application/ld+json">${JSON.stringify(o.jsonld).replace(/</g, "\\u003c")}</script>` : ""}<style>${CSS}</style></head><body>
${tick}<header class="top"><div class="wrap bar"><button class="icon" id="mbtn" aria-label="Menu" aria-expanded="false">☰</button>
<a class="brand" href="${base}/"><img src="${base}/static/logo.png" alt="ሚዛን ሚዲያ" width="42" height="42"><span>ሚዛን ሚዲያ<small>MIZAN MEDIA</small></span></a><span class="sp"></span>
<div class="hb"><a class="livebtn" href="${base}/video"><i></i>LIVE</a><button class="icon" id="sbtn" aria-label="${t("search", lang)}">🔍</button>
<span class="lang"><a href="${alt("en")}"${lang === "en" ? ' class="on"' : ""}>EN</a><a href="${alt("am")}"${lang === "am" ? ' class="on"' : ""}>አማ</a></span>
<button class="icon theme-d" id="theme" title="${t("readMode", lang)}" aria-label="${t("readMode", lang)}">◐</button>
<a class="pill gold" href="${LINKS.reward}" target="_blank" rel="noopener">🎁 ${t("reward", lang)}</a></div></div>
<nav class="secbar" aria-label="${t("menu", lang)}"><div class="wrap">${bar}</div></nav></header>${utilStrip(lang)}
<div class="drawer" id="drw" aria-hidden="true"><div class="bg" id="dbg"></div><div class="pn"><div class="row" style="display:flex;justify-content:space-between;align-items:center"><a class="brand" href="${base}/"><img src="${base}/static/logo.png" alt="" width="36" height="36"><span>ሚዛን ሚዲያ<small>MIZAN MEDIA</small></span></a><button class="icon" id="dx" aria-label="Close">✕</button></div>
<form action="${base}/search" method="get" role="search"><input type="search" name="q" id="dq" placeholder="${t("searchPh", lang)}" aria-label="${t("search", lang)}"><button class="btn" type="submit">🔍</button></form>
<details open><summary>${t("topics", lang)}</summary><div class="cols">${topics}</div></details>
<details><summary>${t("regions", lang)}</summary><div class="cols">${regions}</div></details>
<details><summary>${t("programs", lang)}</summary><div class="one"><a href="${base}/swipe">${t("swipe", lang)}</a><a href="${base}/quiz">${t("quiz", lang)}</a><a href="${base}/video">${t("studio", lang)}</a><a href="${LINKS.youtube}" target="_blank" rel="noopener">${t("explainers", lang)} · YouTube</a><a href="${LINKS.reward}" target="_blank" rel="noopener">🎁 ${t("reward", lang)}</a></div></details>
<details><summary>${t("company", lang)}</summary><div class="one"><a href="${base}/about">${t("about", lang)}</a><a href="${base}/#advertise">${t("adWith", lang)}</a><a href="${base}/contact">${t("tips", lang)}</a><a href="${base}/editorial">${t("editorial", lang)}</a><a href="${base}/contact">${t("contact", lang)}</a><a href="${base}/privacy">${t("privacy", lang)}</a><a href="${base}/terms">${t("terms", lang)}</a></div></details>
<div class="row" style="display:flex;gap:8px;margin-top:14px"><span class="lang"><a href="${alt("en")}"${lang === "en" ? ' class="on"' : ""}>EN</a><a href="${alt("am")}"${lang === "am" ? ' class="on"' : ""}>አማ</a></span><button class="icon" id="theme2">◐ ${t("readMode", lang)}</button></div></div></div>
<main><div class="wrap">${o.body}</div></main>
<footer class="ft"><div class="wrap row"><div><b style="color:var(--gold)">ሚዛን ሚዲያ · Mizan Media</b><br>${t("motto", lang)}<br>© ${new Date().getFullYear()} · ${t("rights", lang)}</div>
<div><a href="${base}/about">${t("about", lang)}</a> · <a href="${base}/editorial">${t("editorial", lang)}</a> · <a href="${base}/privacy">${t("privacy", lang)}</a> · <a href="${base}/terms">${t("terms", lang)}</a> · <a href="${base}/contact">${t("contact", lang)}</a> · <a href="${base}/rss.xml?lang=${lang}">RSS</a><br>
<a href="${LINKS.youtube}" target="_blank" rel="noopener">YouTube</a> · <a href="${LINKS.tiktok}" target="_blank" rel="noopener">TikTok</a> · <a href="${LINKS.telegram}" target="_blank" rel="noopener">Telegram</a> · <a href="${LINKS.facebook}" target="_blank" rel="noopener">Facebook</a> · <a href="mailto:contact@mmizanmedia.com">Email</a></div></div></footer>
<div class="cbar" id="cbar" role="dialog" aria-label="Cookies"><span>${t("cookie", lang)} <a href="${base}/privacy" style="color:var(--cyan)">${t("privacy", lang)}</a></span><button class="btn" id="cok" style="padding:7px 14px">${t("accept", lang)}</button></div>
<script nonce="${nonce}">${CLIENT_JS}</script>
<script nonce="${nonce}">(function(){var d=document,dr=d.getElementById("drw"),mb=d.getElementById("mbtn");function op(f){dr.classList.add("open");dr.setAttribute("aria-hidden","false");mb.setAttribute("aria-expanded","true");if(f)setTimeout(function(){d.getElementById("dq").focus()},50)}function cl(){dr.classList.remove("open");dr.setAttribute("aria-hidden","true");mb.setAttribute("aria-expanded","false")}
mb.addEventListener("click",function(){op(false)});d.getElementById("sbtn").addEventListener("click",function(){op(true)});d.getElementById("dx").addEventListener("click",cl);d.getElementById("dbg").addEventListener("click",cl);d.addEventListener("keydown",function(e){if(e.key==="Escape")cl()});
function tg(){var h=d.documentElement,n=h.dataset.theme==="light"?"dark":"light";h.dataset.theme=n;try{localStorage.setItem("mm_theme",n)}catch(e){}}d.getElementById("theme").addEventListener("click",tg);d.getElementById("theme2").addEventListener("click",tg);
try{document.cookie="ml=${lang};path=/;max-age=31536000;samesite=lax"}catch(e){}
var cb=d.getElementById("cbar");try{if(!localStorage.getItem("mm_ck"))cb.classList.add("show")}catch(e){}d.getElementById("cok").addEventListener("click",function(){cb.classList.remove("show");try{localStorage.setItem("mm_ck","1")}catch(e){}});
window.MZB=${JSON.stringify(base)};MZinit();
var sb=d.querySelector("nav.secbar .wrap"),so=sb&&sb.querySelector("a.on");if(so&&sb.scrollWidth>sb.clientWidth){sb.scrollLeft=Math.max(0,so.offsetLeft-(sb.clientWidth-so.offsetWidth)/2)}
var cp=d.getElementById("copy");if(cp)cp.addEventListener("click",function(){var u=cp.getAttribute("data-u");(navigator.clipboard?navigator.clipboard.writeText(u):Promise.reject()).then(function(){cp.textContent=cp.getAttribute("data-ok")},function(){prompt("",u)})});})();</script>
</body></html>`;
}
const cardHtml = (a: Art, base: string, lang: L) => `<a class="card" href="${base}/a/${a.id}"><div class="im"><img src="${cardImg(a, base)}" alt="" loading="lazy"></div><div class="tx">
<span class="chip"><i style="background:${CATS[a.category]?.dot || "#D4AF37"}"></i>${catName(a.category, lang)}</span><h3>${a.breaking ? `<span class="bk">${t("breaking", lang)}</span>` : ""}${esc(a.title)}</h3>
${a.summary ? `<p>${esc(a.summary)}</p>` : ""}<div class="meta">${ago(a.published_at, lang)}${a.source_name ? ` · ${esc(a.source_name)}` : ""}</div></div></a>`;

function homeExtras(base: string, lang: L) {
  const en = lang === "en";
  const X = en ? {
    kick: "Our studio", h: "TV-style news, on your phone", p: "Built for TikTok, YouTube Shorts, Instagram Reels and Facebook.",
    pts: ["Breaking news with short, clear context", "Sourced, balanced reporting — only what's confirmed", "Two-anchor news desk and discussion"],
    fh: "Follow Mizan Media on all four platforms", ak: "Advertise with us", ah: "Advertise your business with Mizan Media",
    ap: "Reach English- and Amharic-speaking readers and viewers across our website, TikTok, YouTube, Instagram and Facebook.",
    ads: [["Mid-roll spot", "3–5 s spot inside the newscast"], ["Sponsor card", "Shown during the video"], ["Four platforms", "One ad, four platforms"]], fb: "Mizan Media", alt: "Mizan Media news studio",
  } : {
    kick: "የዜና ስቱዲዮ", h: "እንደ ቴሌቪዥን፣ በስልክዎ", p: "ለቲክቶክ፣ ለዩቲዩብ ሾርትስ፣ ለኢንስታግራም ሪልስና ለፌስቡክ የተዘጋጀ።",
    pts: ["ሰበር ዜናና የቀጥታ ርዕሶች ከአጭር፣ ግልጽ ማብራሪያ ጋር", "ምንጭ ያለው፣ ሚዛናዊ መረጃ — የተረጋገጠውን ብቻ", "ባለሁለት አቅራቢ የዜና ዴስክና ውይይት"],
    fh: "ሚዛን ሚዲያን በ4ቱም መድረኮች ይከተሉ", ak: "ማስታወቂያ", ah: "ንግድዎን በሚዛን ሚዲያ ያስተዋውቁ",
    ap: "በድረ-ገጻችን፣ በቲክቶክ፣ በዩቲዩብ፣ በኢንስታግራምና በፌስቡክ ላይ የአማርኛና የእንግሊዝኛ አንባቢዎችንና ተመልካቾችን ይድረሱ።",
    ads: [["በመሃል የሚገባ ማስታወቂያ", "በዜና ፕሮግራሙ ውስጥ ከ3–5 ሰከንድ"], ["የስፖንሰር ካርድ", "በቪዲዮው ውስጥ የሚታይ"], ["በ4 መድረኮች", "አንድ ማስታወቂያ፣ አራት መድረኮች"]], fb: "ሚዛን ሚዲያ", alt: "የሚዛን ሚዲያ የዜና ስቱዲዮ",
  };
  return `<section class="band" id="watch"><div class="split"><div class="shot"><img src="${base}/static/studio.jpg" alt="${X.alt}" loading="lazy"></div><div>
<div class="kick">${X.kick}</div><h2 style="margin:6px 0">${X.h}</h2><p class="en">${X.p}</p>
<ul class="pts">${X.pts.map((s) => `<li>${s}</li>`).join("")}</ul>
<a class="btn" href="${LINKS.youtube}" target="_blank" rel="noopener">${t("watch", lang)}</a></div></div></section>
<section class="band" id="follow"><div class="kick">${t("follow", lang)}</div><h2 style="margin:6px 0 12px">${X.fh}</h2><div class="socials">
<a class="btn ghost" href="${LINKS.youtube}" target="_blank" rel="noopener">▶ YouTube · @MMizanMediaTV</a><a class="btn ghost" href="${LINKS.tiktok}" target="_blank" rel="noopener">♪ TikTok · @.mizanmedia</a>
<a class="btn ghost" href="${LINKS.telegram}" target="_blank" rel="noopener">✈ Telegram · @mmizanmediatv</a><a class="btn ghost" href="${LINKS.facebook}" target="_blank" rel="noopener">f Facebook · ${X.fb}</a>
<a class="btn ghost" href="mailto:contact@mmizanmedia.com">✉ contact@mmizanmedia.com</a></div></section>
<section class="band" id="advertise"><div class="kick">${X.ak}</div><h2 style="margin:6px 0">${X.ah}</h2><p class="en">${X.ap}</p>
<div class="ads">${X.ads.map(([a, b]) => `<div><b>${a}</b><br><span class="en">${b}</span></div>`).join("")}</div>
<div class="socials"><a class="btn" href="mailto:media@mmizanmedia.com?subject=Advertising">✉ media@mmizanmedia.com</a><a class="btn ghost" href="mailto:contact@mmizanmedia.com">contact@mmizanmedia.com</a></div></section>`;
}

// trust pages (Amharic / English)
const PAGES: Record<string, { am: string; en: string }> = {
  about: {
    am: `<h1>ስለ ሚዛን ሚዲያ</h1><p>ሚዛን ሚዲያ ወቅታዊ ዜና፣ ትንታኔና አስተያየት በአማርኛና በእንግሊዝኛ የሚያቀርብ የዲጂታል ሚዲያ ነው። ዜናዎቻችንን በዚህ ድረ-ገጽ፣ በዩቲዩብ፣ በቲክቶክ፣ በቴሌግራምና በፌስቡክ እናደርሳለን።</p><h2>መሪ ቃላችን</h2><p>እውነት • ፍትህ • ሚዛናዊ መረጃ። የተረጋገጠውን ብቻ፣ ምንጩን ጠቅሰን፣ በሚዛናዊነት እናቀርባለን።</p><h2>ምን እናቀርባለን</h2><ul><li>ሰበር ዜናና የዕለት ዜናዎች</li><li>ፖለቲካ፣ ኢኮኖሚ፣ ስፖርት፣ ቴክኖሎጂና ማኅበራዊ ጉዳዮች</li><li>በቴሌቪዥን የዜና ስቱዲዮ ቅርጽ የተዘጋጁ የቪዲዮ ዘገባዎች</li></ul><h2>ያግኙን</h2><p>contact@mmizanmedia.com · ለማስታወቂያ፦ media@mmizanmedia.com</p>`,
    en: `<h1>About Mizan Media</h1><p>Mizan Media is a digital news outlet publishing timely news, analysis and commentary in Amharic and English — on this website and on YouTube, TikTok, Telegram and Facebook.</p><h2>Our motto</h2><p>Truth • Justice • Balanced News. We publish what is confirmed, name our sources and present stories fairly.</p><h2>What we cover</h2><ul><li>Breaking and daily news</li><li>Politics, economy, sport, technology and society</li><li>Video reports produced in a TV news-studio format</li></ul><h2>Contact</h2><p>contact@mmizanmedia.com · Advertising: media@mmizanmedia.com</p>`,
  },
  editorial: {
    am: `<h1>የአርትዖት መመሪያ</h1><h2>1. ትክክለኛነት</h2><p>የምናትመው በታማኝ ምንጭ የተረጋገጠውን መረጃ ብቻ ነው። ቁጥሮች፣ ስሞች፣ ቀናትና ጥቅሶች ከምንጩ ጋር ይመሳከራሉ።</p><h2>2. ምንጭ መጥቀስ</h2><p>እያንዳንዱ ዘገባ ምንጩን በግልጽ ይጠቅሳል (ለምሳሌ «ምንጭ፦ ኢዜአ»)። የሌሎች ሚዲያዎችን ዘገባ ስንጠቅስ ስማቸውን እንገልጻለን።</p><h2>3. ሚዛናዊነት</h2><p>በአከራካሪ ጉዳዮች ላይ የተለያዩ ወገኖችን አቋም እናቀርባለን፤ ዜናን ከአስተያየት እንለያለን።</p><h2>4. የሰው ማረጋገጫ</h2><p>የአማርኛ ዜናዎች (በAI እገዛ የተዘጋጁትን ጨምሮ) በአርታኢ ሳይታዩና ሳይጸድቁ አይታተሙም። የእንግሊዝኛው ክፍል ከታመኑ ዓለም አቀፍ ምንጮች የተወሰዱ አጫጭር ዜናዎችን በራሱ ቃላት እንደገና ጽፎ፣ ምንጩን ጠቅሶና በኮድ የጥራት ፍተሻ አሳልፎ በራስ-ሰር ያትማል፤ አርታኢዎቻችን በማንኛውም ጊዜ ያርሙታል ወይም ያወርዱታል።</p><h2>5. እርማት</h2><p>ስህተት ካገኘን በፍጥነት እናርማለን። ስህተት ካዩ በcontact@mmizanmedia.com ያሳውቁን።</p><h2>6. ማስታወቂያ</h2><p>ማስታወቂያና የስፖንሰር ይዘት ከዜና ተለይቶ በግልጽ ምልክት ይደረግበታል።</p>`,
    en: `<h1>Editorial guidelines</h1><h2>1. Accuracy</h2><p>We publish only information confirmed by a reliable source. Numbers, names, dates and quotes are checked against the source.</p><h2>2. Attribution</h2><p>Every story clearly names its source (e.g. "Source: ENA"). When we cite other outlets, we name them.</p><h2>3. Balance</h2><p>On contested issues we present the positions of the different sides, and we keep news separate from opinion.</p><h2>4. Human review and automation</h2><p>Amharic stories (including AI-assisted drafts) are never published without an editor's review and approval. Our English desk also publishes short briefs automatically: each is rewritten in our own words from a named, trusted source and must pass automated quality checks (no invented figures or names, full headline and summary); our editors can correct or remove any of them at any time.</p><h2>5. Corrections</h2><p>When we find an error we correct it promptly. If you spot one, tell us at contact@mmizanmedia.com.</p><h2>6. Advertising</h2><p>Advertising and sponsored content are clearly labelled and kept separate from news.</p>`,
  },
  privacy: {
    am: `<h1>የግላዊነት ፖሊሲ</h1><p>ይህ ፖሊሲ mmizanmedia.com ድረ-ገጽን ሲጎበኙ የሚመለከተውን ይገልጻል።</p><h2>የምንሰበስበው</h2><ul><li>ዜናዎችን ለማንበብ ምንም ምዝገባ ወይም የግል መረጃ አያስፈልግም።</li><li>የአንድ ዜና የንባብ ብዛት በቁጥር ብቻ ይቆጠራል፤ ማንነትዎ አይመዘገብም።</li><li>የመረጡት ቋንቋና የንባብ ቀለም በአሳሽዎ (cookie/localStorage) ብቻ ይቀመጣል።</li></ul><h2>የውጭ አገልግሎቶች</h2><p>በዜናዎች ውስጥ የሚጫወቱ የዩቲዩብ ወይም የቲክቶክ ቪዲዮዎችና የጎግል ፊደላት (fonts) የራሳቸው የግላዊነት ፖሊሲ አላቸው።</p><h2>ሚዛን ሪዋርድ</h2><p>የሚዛን ሪዋርድ ምዝገባ በራሱ ገጽ (reward.mmizanmedia.com) ላይ የተለየ የግላዊነት ማስታወሻ አለው።</p><h2>ያግኙን</h2><p>ጥያቄ ካለዎት፦ contact@mmizanmedia.com</p>`,
    en: `<h1>Privacy policy</h1><p>This policy covers visits to mmizanmedia.com.</p><h2>What we collect</h2><ul><li>No registration or personal information is needed to read our news.</li><li>Story views are counted as a number only; your identity is not recorded.</li><li>Your chosen language and reading mode are stored only in your browser (cookie/localStorage).</li></ul><h2>Third-party services</h2><p>YouTube or TikTok videos embedded in stories and Google Fonts have their own privacy policies.</p><h2>Mizan Reward</h2><p>Mizan Reward registration has its own privacy notice on its page (reward.mmizanmedia.com).</p><h2>Contact</h2><p>Questions: contact@mmizanmedia.com</p>`,
  },
  terms: {
    am: `<h1>የአጠቃቀም ደንብ</h1><p>mmizanmedia.com ን በመጠቀምዎ እነዚህን ደንቦች ይቀበላሉ።</p><h2>ይዘት</h2><p>ዜናዎቻችን ለሁሉም በነጻ ይቀርባሉ፤ ምንም የክፍያ መዝጊያ የለም። ዜናዎቻችንን ሊንኩን በማጋራት በነጻ ማሰራጨት ይችላሉ፤ ሙሉ ጽሑፉን ሲጠቀሙ ሚዛን ሚዲያን ምንጭ አድርገው ይጥቀሱ።</p><h2>ምንጮች</h2><p>የሌሎች ሚዲያዎችን ዘገባ መሠረት ያደረጉ ዜናዎች ምንጫቸውን በግልጽ ይጠቅሳሉ፤ ጽሑፉ በራሳችን ቃላት ተዘጋጅቷል።</p><h2>ኃላፊነት</h2><p>መረጃውን ለማረጋገጥ ጥረት እናደርጋለን፤ ስህተት ካገኙ በcontact@mmizanmedia.com ያሳውቁን።</p>`,
    en: `<h1>Terms of Use</h1><p>By using mmizanmedia.com you accept these terms.</p><h2>Content</h2><p>Our news is free for everyone — no paywall. You may share our stories freely by link; when quoting a full story, credit Mizan Media as the source.</p><h2>Sources</h2><p>Stories based on other outlets' reporting clearly name their source and are written in our own words.</p><h2>Responsibility</h2><p>We work to verify what we publish; if you spot an error, tell us at contact@mmizanmedia.com.</p>`,
  },
  contact: {
    am: `<h1>ያግኙን</h1><p>ለአስተያየት፣ ለዜና ጥቆማ ወይም ለእርማት፦ <a href="mailto:contact@mmizanmedia.com"><b>contact@mmizanmedia.com</b></a></p><p>ለማስታወቂያና ለስፖንሰርሺፕ፦ <a href="mailto:media@mmizanmedia.com"><b>media@mmizanmedia.com</b></a></p><h2>በማኅበራዊ ሚዲያ</h2><ul><li><a href="${LINKS.youtube}">YouTube · @MMizanMediaTV</a></li><li><a href="${LINKS.tiktok}">TikTok · @.mizanmedia</a></li><li><a href="${LINKS.telegram}">Telegram · @mmizanmediatv</a></li><li><a href="${LINKS.facebook}">Facebook · ሚዛን ሚዲያ / Mizan Media</a></li></ul><p class="en">ሚዛን ሚዲያ በስሙ ገንዘብ ወይም የባንክ መረጃ ፈጽሞ አይጠይቅም።</p>`,
    en: `<h1>Contact us</h1><p>Feedback, news tips or corrections: <a href="mailto:contact@mmizanmedia.com"><b>contact@mmizanmedia.com</b></a></p><p>Advertising and sponsorship: <a href="mailto:media@mmizanmedia.com"><b>media@mmizanmedia.com</b></a></p><h2>Social media</h2><ul><li><a href="${LINKS.youtube}">YouTube · @MMizanMediaTV</a></li><li><a href="${LINKS.tiktok}">TikTok · @.mizanmedia</a></li><li><a href="${LINKS.telegram}">Telegram · @mmizanmediatv</a></li><li><a href="${LINKS.facebook}">Facebook · Mizan Media</a></li></ul><p class="en">Mizan Media never asks for money or bank details in its name.</p>`,
  },
};

// ---------- 🤖 English Auto-Pilot (lang = 'en' ONLY — it never writes or publishes Amharic) ----------
type AI = { llmJSON: (system: string, prompt: string) => Promise<any> };
let AIH: AI | null = null;
/** called by server/routes.ts once the text model is available */
export function setSiteAI(a: AI) { AIH = a; }
type ApCfg = { on: boolean; every: number; perRun: number; perDay: number };
type ApLog = { at: string; trigger: string; fetched: number; checked: number; published: number; skipped: number; error?: string; items: { title: string; id?: number; cat?: string; why?: string; source: string }[] };
const AP_DEFAULT: ApCfg = { on: true, every: 2, perRun: 3, perDay: 12 };
const AP_FEEDS: { name: string; url: string; cat: string; region: string }[] = [
  { name: "Capital Ethiopia", url: "https://capitalethiopia.com/feed/", cat: "ethiopia", region: "ethiopia" },
  { name: "Ethiopian Monitor", url: "https://ethiopianmonitor.com/feed/", cat: "ethiopia", region: "ethiopia" },
  { name: "Addis Standard", url: "https://addisstandard.com/feed/", cat: "ethiopia", region: "ethiopia" },
  { name: "ENA", url: "https://news.google.com/rss/search?q=site:ena.et/web/eng+when:2d&hl=en-US&gl=US&ceid=US:en", cat: "ethiopia", region: "ethiopia" },
  { name: "BBC News", url: "https://feeds.bbci.co.uk/news/world/africa/rss.xml", cat: "ethiopia", region: "africa" },
  { name: "BBC News", url: "https://feeds.bbci.co.uk/news/world/rss.xml", cat: "world", region: "global" },
  { name: "Al Jazeera", url: "https://www.aljazeera.com/xml/rss/all.xml", cat: "world", region: "global" },
  { name: "NPR", url: "https://feeds.npr.org/1003/rss.xml", cat: "us", region: "us" },
  { name: "NPR", url: "https://feeds.npr.org/1006/rss.xml", cat: "economy", region: "us" },
  { name: "TechCrunch", url: "https://techcrunch.com/feed/", cat: "tech", region: "global" },
  { name: "BBC Sport", url: "https://feeds.bbci.co.uk/sport/rss.xml", cat: "sports", region: "global" },
  { name: "ESPN", url: "https://www.espn.com/espn/rss/news", cat: "sports", region: "us" },
  { name: "NPR", url: "https://feeds.npr.org/1014/rss.xml", cat: "politics", region: "us" },
  { name: "BBC News", url: "https://feeds.bbci.co.uk/news/politics/rss.xml", cat: "politics", region: "europe" },
  { name: "BBC News", url: "https://feeds.bbci.co.uk/news/health/rss.xml", cat: "social", region: "global" },
  { name: "NPR", url: "https://feeds.npr.org/1128/rss.xml", cat: "social", region: "us" },
  { name: "BBC News", url: "https://feeds.bbci.co.uk/news/technology/rss.xml", cat: "tech", region: "global" },
  // Viral & Entertainment + Diaspora
  { name: "BBC News", url: "https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml", cat: "viral", region: "global" },
  { name: "Africanews", url: "https://www.africanews.com/feed/rss?themes=culture", cat: "viral", region: "africa" },
  { name: "AllAfrica", url: "https://news.google.com/rss/search?hl=en-US&gl=US&ceid=US:en&q=site:allafrica.com+(music+OR+film+OR+festival+OR+artist+OR+viral)+when:3d", cat: "viral", region: "africa" },
  { name: "AllAfrica", url: "https://news.google.com/rss/search?hl=en-US&gl=US&ceid=US:en&q=site:allafrica.com+diaspora+when:5d", cat: "diaspora", region: "africa" },
  { name: "Ethiopian diaspora news", url: "https://news.google.com/rss/search?hl=en-US&gl=US&ceid=US:en&q=%22Ethiopian+diaspora%22+OR+%22Ethiopian-American%22+OR+%22Ethiopian+community%22+when:7d", cat: "diaspora", region: "ethiopia" },
];
const kvGet = async <T>(k: string, d: T): Promise<T> => { try { const r = dbOk ? await one("SELECT v FROM site_kv WHERE k=$1", [k]) : null; return r ? (r.v as T) : d; } catch { return d; } };
const kvSet = (k: string, v: any) => q("INSERT INTO site_kv(k,v,updated_at) VALUES ($1,$2,now()) ON CONFLICT (k) DO UPDATE SET v=$2, updated_at=now()", [k, JSON.stringify(v)]);
const apCfg = async (): Promise<ApCfg> => ({ ...AP_DEFAULT, ...(await kvGet<Partial<ApCfg>>("ap_cfg", {})) });
const apTok = (s: string) => Array.from(new Set(decodeEntities(s).toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 3)));
const apSim = (a: string, b: string) => { const A = apTok(a), B = new Set(apTok(b)); const n = A.filter((w) => B.has(w)).length; return A.length && B.size ? n / (A.length + B.size - n) : 0; };
const stripTags = (h: string) => decodeEntities(decodeEntities(h.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<\/(p|div|h\d|li)>/gi, "\n").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " "))).replace(/[ \t\u00a0]+/g, " ").replace(/\n\s*/g, "\n\n").trim();
async function apFeed(f: (typeof AP_FEEDS)[number]) {
  try {
    const r = await fetch(f.url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; MizanMediaNews/1.0; +https://mmizanmedia.com)" }, signal: AbortSignal.timeout(12_000) });
    const xml = (await r.text()).slice(0, 3_000_000);
    return Array.from(xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/g)).slice(0, 15).map((m) => {
      const g = (tag: string) => (m[1].match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`)) || [])[1] || "";
      const title = stripTags(g("title")).replace(/\s+[-–|]\s+(ENA|Ethiopian News Agency)[^-–|]*$/i, "").trim();
      const pub = new Date(stripTags(g("pubDate")) || stripTags(g("dc:date")) || Date.now());
      return { feed: f, title, link: stripTags(g("link")).replace(/^http:\/\//, "https://"), at: isNaN(+pub) ? new Date() : pub, rss: stripTags(g("content:encoded")) };
    }).filter((x) => x.title.length > 20 && /^https:\/\//.test(x.link));
  } catch { return []; }
}
const AP_SYS = "You are a senior editor at Mizan Media, a balanced international news outlet. You write clear, neutral, professional English news in your own words. You never invent facts.";
const AP_ALLOW = new Set("mizan media source according however meanwhile separately also additionally officials the this that these those they their it its in on at for with after before while when where which who what monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december africa african ethiopia ethiopian world government president minister ministry report reports".split(" "));
function apChecks(o: any, src: string): string[] {
  const p: string[] = [];
  const paras: string[] = Array.isArray(o?.paragraphs) ? o.paragraphs.map((x: any) => String(x || "").trim()).filter(Boolean) : [];
  const title = String(o?.title || "").trim(), summary = String(o?.summary || "").trim(), all = [title, summary, ...paras].join("\n");
  if (/[\u1200-\u139F]/.test(all)) p.push("contains Amharic/Ge'ez letters — English only");
  if (title.length < 20 || title.length > 140) p.push("headline must be 20–140 characters");
  if (summary.length < 50 || summary.length > 400) p.push("summary must be 1–2 sentences (50–400 characters)");
  if (paras.length < 3 || paras.length > 6) p.push("the story must have 3–5 paragraphs");
  const w = wordCount(paras.join(" ")); if (w < 110 || w > 900) p.push(`story length ${w} words — write 150–500 words`);
  const inv = inventedNumbers(all, src); if (inv.length) p.push(`numbers not in the source: ${inv.slice(0, 6).join(", ")}`);
  const lsrc = src.toLowerCase();
  const names = Array.from(new Set((all.match(/\b[A-Z][a-zA-Z'’-]{3,}\b/g) || []).filter((n) => !AP_ALLOW.has(n.toLowerCase()) && !lsrc.includes(n.toLowerCase().replace(/['’]s$/, "")))));
  if (names.length > 2) p.push(`names/words not in the source: ${names.slice(0, 6).join(", ")}`);
  // copyright: no long passages copied word for word (quoted statements excepted)
  const norm = (s: string) => s.toLowerCase().replace(/[“"][^”"]{0,400}[”"]/g, " ").replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  const S = new Set<string>(); const sw = norm(src); for (let i = 0; i + 10 <= sw.length; i++) S.add(sw.slice(i, i + 10).join(" "));
  const ow = norm(paras.join(" ")); let shared = 0; for (let i = 0; i + 10 <= ow.length; i++) if (S.has(ow.slice(i, i + 10).join(" "))) shared++;
  if (shared > 3) p.push("several passages are copied word for word from the source — rewrite them in your own words");
  if (!CATS[String(o?.category)] || o?.category === "news") p.push("category must be one of the listed keys");
  if (!REGIONS[String(o?.region)]) p.push("region must be one of the listed keys");
  const tk: string[] = Array.isArray(o?.takeaways) ? o.takeaways.map((x: any) => String(x || "").trim()).filter(Boolean) : [];
  if (tk.length !== 3) p.push("give exactly 3 takeaways");
  const twc = tk.map((x) => x.split(/\s+/).length); if (twc.some((n) => n > 16 || n < 5)) p.push(`each takeaway must be 8–15 words (yours: ${twc.join(", ")})`);
  const pj = paras.join(" ").toLowerCase(); if (tk.some((x) => x.length > 40 && pj.includes(x.toLowerCase().replace(/[.!]$/, "")))) p.push("takeaways must be rewritten, not copied from the paragraphs");
  if (String(o?.why || "").split(/\s+/).length > 26) p.push("\"why\" must be one short sentence (under 22 words)");
  if (!String(o?.why || "").trim()) p.push("give a one-sentence \"why\"");
  const extra = [...tk, String(o?.why || ""), JSON.stringify(o?.perspectives || ""), JSON.stringify(o?.poll || "")].join("\n");
  if (/[\u1200-\u139F]/.test(extra)) p.push("takeaways/why/poll must be English only");
  const inv2 = inventedNumbers([...tk, String(o?.why || ""), JSON.stringify(o?.perspectives || "")].join("\n"), src); if (inv2.length) p.push(`numbers not in the source (takeaways/why/perspectives): ${inv2.slice(0, 6).join(", ")}`);
  return p;
}
// topic beats geography: an Ethiopian bank / tech / sport story goes to Business / Tech & AI / Sports (its region stays "ethiopia")
const TOPIC_RX: [string, RegExp][] = [
  ["economy", /\b(econom\w*|banks?|banking|bonds?|eurobond|debt|loans?|forex|foreign exchange|currency|birr|inflation|markets?|stocks?|shares|invest\w*|budget|tax\w*|tariffs?|trade|exports?|imports?|revenue|imf|world bank|financ\w*|business|compan(y|ies)|gdp|auction|bids?|exchange rate|profits?)\b/gi],
  ["tech", /\b(tech\w*|digital|internet|telecom\w*|software|cyber\w*|satellite|AI|artificial intelligence|startups?|smartphones?|chips?|semiconductor\w*|data cent(er|re)s?)\b/g],
  ["sports", /\b(sports?|football|soccer|league|marathon|athlet\w*|olympic\w*|tournament|fifa|caf|nba|nfl|tennis|championship|world cup|goals?|coach)\b/gi],
];
/** the topic must lead the story (≥2 hits in headline + summary) and hold overall (≥3) — a passing mention of "inflation" in a diplomacy story is not enough */
function topicCategory(cat: string, text: string, lead = ""): string {
  if (!["ethiopia", "world", "us"].includes(cat)) return cat;
  const score = (s: string, rx: RegExp) => (s.match(rx) || []).length;
  const best = TOPIC_RX.map(([k, rx]) => [k, score(text, rx), score(lead, rx)] as [string, number, number]).sort((a, b) => b[2] - a[2] || b[1] - a[1])[0];
  return best[2] >= 2 && best[1] >= 3 ? best[0] : cat;
}
const regionHome = (region: string) => (region === "us" ? "us" : ["ethiopia", "east-africa", "africa"].includes(region) ? "ethiopia" : "world");
// one-time tidy of Auto-Pilot stories published before this rule
void ready.then(async () => {
  if (!dbOk) return;
  try {
    // once: undo moves made by the first (too loose) version of the rule
    if (!(await kvGet<boolean>("topic_tidy2", false))) {
      for (const r of await q("SELECT id, category, region, title, summary, body FROM site_articles WHERE origin='autopilot' AND category IN ('economy','tech','sports') AND created_at < now()")) {
        const home = regionHome(r.region), c = topicCategory(home, `${r.title} ${r.summary} ${r.body}`, `${r.title} ${r.summary}`);
        if (c !== r.category) await q("UPDATE site_articles SET category=$1 WHERE id=$2", [c, r.id]);
      }
      await kvSet("topic_tidy2", true);
    }
    for (const r of await q("SELECT id, category, title, summary, body FROM site_articles WHERE origin='autopilot' AND category IN ('ethiopia','world','us')")) {
      const c = topicCategory(r.category, `${r.title} ${r.summary} ${r.body}`, `${r.title} ${r.summary}`); if (c !== r.category) await q("UPDATE site_articles SET category=$1 WHERE id=$2", [c, r.id]); }
  } catch { /* next start */ }
});
let apBusy = false;
async function apRun(trigger: string): Promise<ApLog> {
  const log: ApLog = { at: new Date().toISOString(), trigger, fetched: 0, checked: 0, published: 0, skipped: 0, items: [] };
  if (apBusy) return { ...log, error: "already running" };
  apBusy = true;
  try {
    if (!dbOk) throw new Error("database not connected");
    if (!AIH) throw new Error("text model not ready");
    const cfg = await apCfg();
    const today = Number((await one("SELECT COUNT(*)::int AS n FROM site_articles WHERE origin='autopilot' AND created_at > now() - interval '24 hours'")).n);
    const room = Math.max(0, Math.min(cfg.perRun, cfg.perDay - today));
    if (!room) throw new Error(`daily limit reached (${cfg.perDay})`);
    const recent = await q("SELECT source_url, source_title, title FROM site_articles WHERE lang='en' AND created_at > now() - interval '5 days'");
    const lists = await Promise.all(AP_FEEDS.map(apFeed));
    log.fetched = lists.reduce((n, l) => n + l.length, 0);
    const fresh = (x: { at: Date }) => Date.now() - +x.at < 36 * 3600_000;
    // round-robin across sources, newest first; never the same story twice (URL or headline)
    const picked: (typeof lists)[number] = [];
    const queues = lists.map((l) => l.filter(fresh).sort((a, b) => +b.at - +a.at));
    for (let i = 0; i < 15; i++) for (const qu of queues) { const x = qu[i]; if (!x) continue;
      if (recent.some((r: any) => r.source_url === x.link || apSim(x.title, r.source_title || r.title) >= 0.5)) continue;
      if (picked.some((y) => apSim(x.title, y.title) >= 0.5)) continue;
      picked.push(x); }
    // empty / thin sections first: one candidate per hinted section, emptiest section first, then everything else
    const have: Record<string, number> = {};
    for (const r of await q("SELECT category, COUNT(*)::int AS n FROM site_articles WHERE status='published' AND lang='en' GROUP BY category")) have[r.category] = Number(r.n);
    const firsts: typeof picked = [], used = new Set<string>();
    for (const x of [...picked].sort((a, b) => (have[a.feed.cat] || 0) - (have[b.feed.cat] || 0))) if (!used.has(x.feed.cat)) { used.add(x.feed.cat); firsts.push(x); }
    const ordered = [...firsts.sort((a, b) => (have[a.feed.cat] || 0) - (have[b.feed.cat] || 0)), ...picked.filter((x) => !firsts.includes(x))];
    const cats = Object.keys(CATS).filter((c) => c !== "news").map((c) => `${c} (${CATS[c].en})`).join(", "), regs = Object.keys(REGIONS).join(", ");
    for (const c of ordered.slice(0, 16)) {
      if (log.published >= room) break;
      log.checked++;
      const r = await readArticle(c.link, c.rss);
      if (r.words < 150) { log.skipped++; log.items.push({ title: c.title, source: c.feed.name, why: `no full text (${r.words} words)` }); continue; }
      const src = `${c.title}\n${r.text.slice(0, 9000)}`;
      const prompt = `Rewrite this news report as an original Mizan Media English news story.
SOURCE (${c.feed.name}):
${src}
=== END ===
Rules: report ONLY facts in the source — every number, name, title, place and date exactly as in the source; no outside background, no guesses, no opinion. Write in your OWN words and sentence structure — never copy sentences (short direct quotes of officials may stay in quotation marks). Neutral, clear, professional; attribute claims ("according to ${c.feed.name}", "officials said"). 3–5 paragraphs of 2–4 sentences, 150–450 words in total. Headline: factual, 20–110 characters, no clickbait. Summary: 1–2 sentences.
Choose "category" by TOPIC first, from: ${cats}. Entertainment, music, film, celebrities, culture and viral/trending human-interest stories = "viral"; stories mainly about Ethiopians or Africans living abroad and their communities (diaspora) = "diaspora". Business, markets, banks, currency, debt, trade and finance = "economy"; technology, telecom, internet and AI = "tech"; sport = "sports"; health, education and society = "social" — even when the story is about Ethiopia or Africa. Use "ethiopia" only for other Ethiopia/Africa news (politics, security, government, diplomacy, general news), "us" for other U.S. domestic news, "world" for other international news. The source section suggests "${c.feed.cat}".
Choose "region" from: ${regs} — the place the story is about (an Ethiopian bank story is category "economy" with region "ethiopia").
"breaking": true only for a major, urgent event (disaster, war escalation, head-of-state change); otherwise false.
Also write, from the same source facts only:
"takeaways": exactly 3 punchy key points, each 8–15 words, written fresh (NOT copied from your paragraphs), starting with the key fact;
"why": ONE short sentence (under 22 words) — why this matters to readers;
"perspectives": ONLY if the source itself reports two different sides/positions, {"a":{"label":"short side name","text":"that side's position, 1–2 sentences"},"b":{...}} — otherwise null (never invent a side);
"poll": one short neutral reader question about the story with 2–3 short answer options, e.g. {"q":"...","options":["...","..."]} (no loaded or offensive wording).
Return JSON: {"title":"...","summary":"...","paragraphs":["...","...","..."],"category":"...","region":"...","breaking":false,"takeaways":["...","...","..."],"why":"...","perspectives":null,"poll":{"q":"...","options":["...","..."]}}`;
      try {
        let o = await AIH.llmJSON(AP_SYS, prompt), bad = apChecks(o, src);
        if (bad.length) { o = await AIH.llmJSON(AP_SYS, `${prompt}\n\nYour previous draft failed these checks — fix every one:\n- ${bad.join("\n- ")}`); bad = apChecks(o, src); }
        if (bad.length) { log.skipped++; log.items.push({ title: c.title, source: c.feed.name, why: bad.join("; ").slice(0, 200) }); continue; }
        const paras = o.paragraphs.map((x: any) => String(x).trim()).filter(Boolean);
        o.category = topicCategory(String(o.category), `${o.title} ${o.summary} ${paras.join(" ")}`, `${o.title} ${o.summary}`);
        const ex = cleanExtras({ takeaways: o.takeaways, why: o.why, persp: o.perspectives, poll: o.poll ? { q: o.poll.q, opts: o.poll.options } : null });
        // Mizan Heal Patrol: every Auto-Pilot story passes the same TikTok · YouTube · Facebook gate (stored in the audit log); blocked = not published
        const cg = await screen({ module: "auto_pilot", ref: clip(r.url || c.link, 120), lang: "en", title: String(o.title), caption: String(o.summary), hook: "", script: paras.join("\n"),
          source: { name: c.feed.name, url: r.url || c.link, at: c.at.toISOString() }, aigc: { uses_ai: true, labeled: true }, commercial: { disclosed: false } });
        if (!cg.publish_allowed) { log.skipped++; log.items.push({ title: c.title, source: c.feed.name, why: `Heal Patrol #${cg.audit_id}: ` + cg.rules.filter((x) => x.blocking).map((x) => `${x.platform} ${x.rule_id} ${x.reason}`).join("; ").slice(0, 180) }); continue; }
        const row = await one(`INSERT INTO site_articles(status,lang,category,region,title,summary,body,source_name,source_url,source_title,studio_card,breaking,origin,published_at,takeaways,why,persp,poll)
          VALUES ('published','en',$1,$2,$3,$4,$5,$6,$7,$8,true,$9,'autopilot',now(),$10,$11,$12,$13) RETURNING id`,
          [o.category, o.region, clip(o.title, 220), clip(o.summary, 600), clip(paras.join("\n"), 40000), c.feed.name, clip(r.url || c.link, 500), clip(c.title, 300), !!o.breaking, JSON.stringify(ex.takeaways), ex.why, ex.persp ? JSON.stringify(ex.persp) : null, ex.poll ? JSON.stringify(ex.poll) : null]);
        log.published++; log.items.push({ title: String(o.title), id: Number(row.id), cat: String(o.category), source: c.feed.name });
      } catch (e: any) { log.skipped++; log.items.push({ title: c.title, source: c.feed.name, why: `writer error: ${String(e?.message || e).slice(0, 120)}` }); }
    }
  } catch (e: any) { log.error = String(e?.message || e).slice(0, 200); }
  finally {
    apBusy = false;
    try { const prev = await kvGet<ApLog[]>("ap_log", []); await kvSet("ap_log", [log, ...prev].slice(0, 15)); } catch { /* db down */ }
  }
  return log;
}
// 🧠 weekly quiz: 5 multiple-choice questions from this week's English stories
type Quiz = { at: string; questions: { q: string; opts: string[]; a: number; id?: number }[] };
async function buildQuiz(): Promise<Quiz> {
  if (!dbOk) throw new Error("database not connected");
  if (!AIH) throw new Error("text model not ready");
  const rows = await q("SELECT id, title, summary, body FROM site_articles WHERE status='published' AND lang='en' AND published_at > now() - interval '7 days' ORDER BY views DESC, published_at DESC LIMIT 12");
  if (rows.length < 3) throw new Error("not enough English stories this week (need 3+)");
  const src = rows.map((r: any) => `[#${r.id}] ${r.title}\n${r.summary}\n${String(r.body).slice(0, 900)}`).join("\n\n");
  const distinct = rows.length >= 5;
  const prompt = `From these news stories published this week, write a 5-question multiple-choice news quiz.${distinct ? " Use FIVE DIFFERENT stories — exactly one question per story (five different [#id]s)." : ""} Each question tests ONE clear fact stated in a story (no trick questions, no opinions, nothing graphic). 3 options each, exactly one correct; wrong options plausible but clearly wrong per the story.
STORIES:
${src}
Return JSON: {"questions":[{"q":"...","options":["...","...","..."],"answer":0,"story":123}]}  ("answer" = index of the correct option; "story" = the [#id] it comes from)`;
  const ids = new Set(rows.map((r: any) => Number(r.id)));
  const parse = (o: any) => (Array.isArray(o?.questions) ? o.questions : []).map((x: any) => {
    const opts = (Array.isArray(x?.options) ? x.options : []).map((s: any) => clip(s, 120)).filter(Boolean).slice(0, 4);
    const a = Number(x?.answer), id = Number(x?.story);
    return { q: clip(x?.q, 220), opts, a, id: ids.has(id) ? id : undefined };
  }).filter((x: any) => x.q && x.opts.length >= 2 && x.a >= 0 && x.a < x.opts.length && !/[\u1200-\u139F]/.test(x.q + x.opts.join("")));
  const oneEach = (l: any[]) => { const seen = new Set<number>(); return l.filter((x) => (x.id && !seen.has(x.id) ? (seen.add(x.id), true) : false)); };
  let qs = parse(await AIH.llmJSON(AP_SYS, prompt));
  if (distinct && oneEach(qs).length < 5) { const again = parse(await AIH.llmJSON(AP_SYS, prompt + "\nIMPORTANT: your previous answer reused a story. Every question must come from a different [#id].")); if (oneEach(again).length > oneEach(qs).length) qs = again; }
  if (distinct) { const u = oneEach(qs); qs = u.length >= 3 ? u : qs; }
  qs = qs.slice(0, 5);
  if (qs.length < 3) throw new Error("quiz writer returned too few valid questions");
  const quiz: Quiz = { at: new Date().toISOString(), questions: qs };
  await kvSet("quiz_en", quiz);
  return quiz;
}
// refresh the quiz once a week (checked every 6 hours)
setInterval(async () => { try { if (!dbOk || !AIH) return; const qz = await kvGet<Quiz | null>("quiz_en", null); if (!qz || Date.now() - +new Date(qz.at) > 7 * 86400_000) await buildQuiz(); } catch { /* next time */ } }, 6 * 3600_000).unref();
setTimeout(async () => { try { if (dbOk && AIH && !(await kvGet<Quiz | null>("quiz_en", null))) await buildQuiz(); } catch { /* later */ } }, 6 * 60_000).unref();

// scheduler: checks every 5 minutes whether a run is due (first run a few minutes after start)
setTimeout(() => {
  const tick = async () => {
    try { if (!dbOk || !AIH || apBusy) return; const cfg = await apCfg(); if (!cfg.on) return;
      const last = (await kvGet<ApLog[]>("ap_log", []))[0]; if (last && Date.now() - +new Date(last.at) < cfg.every * 3600_000) return;
      await apRun("schedule"); } catch (e: any) { console.error("[site] autopilot:", e?.message || e); }
  };
  void tick(); setInterval(tick, 5 * 60_000).unref();
}, 3 * 60_000).unref();

// ---------- routes ----------
export function registerSite(app: Express) {
  const PUB = [path.resolve(process.cwd(), "dist/public/site"), path.resolve(process.cwd(), "client/public/site")].find((d) => fs.existsSync(d)) || "";
  const R = express.Router();
  const nonceOf = (res: Response) => res.locals.nonce as string;
  const sec = (_req: Request, res: Response, next: NextFunction) => {
    const nonce = crypto.randomBytes(16).toString("base64"); res.locals.nonce = nonce;
    res.removeHeader("X-Powered-By");
    res.setHeader("Content-Security-Policy", `default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'nonce-${nonce}'; frame-src https://www.youtube-nocookie.com https://www.tiktok.com; media-src 'self' https:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'`);
    res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin"); res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    next();
  };
  const wrap = (fn: (req: Request, res: Response) => Promise<any>) => async (req: Request, res: Response) => {
    try { await ready; await fn(req, res); } catch (e: any) { console.error("[site]", e?.message || e); if (!res.headersSent) res.status(500).type("text").send("Temporarily unavailable"); }
  };
  const html = (res: Response, s: string, code = 200, cache = "public, max-age=60") => { res.status(code).setHeader("Cache-Control", cache); res.type("html").send(s); };
  const base = (req: Request) => req.baseUrl || "";
  const ticker = async (lang: L) => {
    if (!dbOk) return [] as Art[];
    const b = (await q(`SELECT ${COLS} FROM site_articles WHERE status='published' AND lang=$1 AND breaking ORDER BY published_at DESC LIMIT 8`, [lang])).map(rowToArt);
    return b.length ? b : await published(lang, { limit: 8 });
  };

  if (PUB) R.use("/static", express.static(PUB, { maxAge: "7d", fallthrough: false, index: false, dotfiles: "deny" }));
  R.get("/i/:id.jpg", wrap(async (req, res) => {
    const r = dbOk ? await one("SELECT mime, data FROM site_images WHERE id=$1", [Number(req.params.id) || 0]) : null;
    if (!r) return res.status(404).end();
    res.setHeader("Cache-Control", "public, max-age=2592000, immutable"); res.setHeader("X-Content-Type-Options", "nosniff"); res.type(r.mime).send(r.data);
  }));
  R.get("/robots.txt", (req, res) => { res.type("text").send(`User-agent: *\nAllow: /\nDisallow: ${base(req)}/admin\nDisallow: ${base(req)}/search\nSitemap: ${originOf(req)}${base(req)}/sitemap.xml\n`); });
  R.get("/sitemap.xml", wrap(async (req, res) => {
    const o = originOf(req) + base(req); const rows = dbOk ? await q("SELECT id, updated_at FROM site_articles WHERE status='published' ORDER BY published_at DESC LIMIT 2000") : [];
    const urls = ["/", ...Object.keys(CATS).map((c) => `/c/${c}`), "/video", "/swipe", "/quiz", ...Object.keys(REGIONS).map((r) => `/r/${r}`), "/about", "/editorial", "/privacy", "/terms", "/contact"].map((p) => `<url><loc>${o}${p}</loc></url>`)
      .concat(rows.map((r) => `<url><loc>${o}/a/${r.id}</loc><lastmod>${new Date(r.updated_at).toISOString()}</lastmod></url>`));
    res.type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join("")}</urlset>`);
  }));

  const trending = async (lang: L, exclude: number[] = []) => {
    if (!dbOk) return [] as Art[];
    const r = (await q(`SELECT ${COLS} FROM site_articles WHERE status='published' AND lang=$1 AND published_at > now() - interval '7 days' ORDER BY views DESC, published_at DESC LIMIT 12`, [lang])).map(rowToArt);
    return r.filter((a) => !exclude.includes(a.id)).slice(0, 5);
  };
  const rowHtml = (a: Art, b: string, lang: L) => `<a href="${b}/a/${a.id}"><img src="${cardImg(a, b)}" alt="" loading="lazy"><span>${a.breaking ? `<span class="bk">${t("breaking", lang)}</span>` : ""}<b>${esc(a.title)}</b><span class="meta">${ago(a.published_at, lang)}${a.source_name ? ` · ${esc(a.source_name)}` : ""}</span></span></a>`;
  const trendHtml = (list: Art[], b: string, lang: L) => list.length ? `<div class="h2">${t("trending", lang)}</div><div class="trend">${list.map((a, i) => `<a href="${b}/a/${a.id}"><span class="n">${i + 1}</span><span><b>${esc(a.title)}</b><span class="meta" style="display:block">${catName(a.category, lang)} · ${ago(a.published_at, lang)}</span></span></a>`).join("")}</div>` : "";
  const sponsor = (lang: L) => `<div class="sponsor"><b>${t("sponsor", lang)}</b>${t("sponsorTx", lang)}</div>`;

  R.get("/", sec, wrap(async (req, res) => {
    const lang = langOf(req), b = base(req);
    const all = await published(lang, { limit: 40 });
    const feat = all.find((a) => a.featured) || all[0];
    const rest = all.filter((a) => a !== feat);
    let top = "";
    if (feat) {
      const grid = rest.slice(0, 6), shown = [feat.id, ...grid.map((a) => a.id)];
      const tr = await trending(lang);
      const blockCats = ["ethiopia", "world", "economy", "tech", "sports", "viral", "diaspora"];
      const blocks = (await Promise.all(blockCats.map(async (c) => ({ c, list: (await published(lang, { cat: c, limit: 6 })).filter((a) => !shown.includes(a.id)).slice(0, 4) }))))
        .filter((x) => x.list.length).map((x) => `<section class="blk"><div class="hd"><div class="h2">${catName(x.c, lang)}</div><a class="va" href="${b}/c/${x.c}">${t("viewAll", lang)}</a></div><div class="rows">${x.list.map((a) => rowHtml(a, b, lang)).join("")}</div></section>`).join("");
      const t5 = all.slice(0, 5), parts = [lang === "en" ? "Mizan Media. Today's top five stories." : "ሚዛን ሚዲያ። የዕለቱ አምስት ዋና ዜናዎች።", ...t5.flatMap((a, i) => [`${i + 1}. ${a.title}.`, a.summary])].filter(Boolean);
      top = `<button class="top5" data-say="${esc(JSON.stringify(parts))}" data-lang="${lang}" data-stop="⏸ ${t("top5", lang).replace(/^🎧\s*/, "")}">${t("top5", lang)} <small>▶</small></button><a class="hero" href="${b}/a/${feat.id}"><img src="${cardImg(feat, b, { hero: true })}" alt=""><div class="ov"><span class="chip"><i style="background:${CATS[feat.category]?.dot}"></i>${catName(feat.category, lang)}</span>${feat.breaking ? ` <span class="live"><i></i>LIVE · ${t("breaking", lang)}</span>` : ""}
<h1>${esc(feat.title)}</h1>${feat.summary ? `<p>${esc(feat.summary)}</p>` : ""}<div class="meta">${ago(feat.published_at, lang)}${feat.source_name ? ` · ${t("source", lang)}${lang === "en" ? ":" : "፦"} ${esc(feat.source_name)}` : ""}</div></div></a>
${grid.length ? `<div class="g2">${grid.map((a) => cardHtml(a, b, lang)).join("")}</div>` : ""}
<div class="cols2"><div>${blocks || ""}</div><aside>${trendHtml(tr, b, lang)}${sponsor(lang)}</aside></div>`;
    } else top = `<div class="empty"><span class="live"><i></i>LIVE</span><h1 style="margin:10px 0 6px;color:var(--gold)">ሚዛን ሚዲያ · Mizan Media</h1><p>${t("motto", lang)}</p><p>${t("emptyHome", lang)}</p></div>`;
    html(res, shell({ req, base: b, lang, nonce: nonceOf(res), path: "/", active: "home", ticker: await ticker(lang),
      title: lang === "en" ? "Mizan Media — News, analysis and commentary" : "ሚዛን ሚዲያ · Mizan Media — ዜና፣ ትንታኔና አስተያየት",
      desc: lang === "en" ? "Mizan Media: timely, balanced news from Ethiopia, Africa and the world — Truth • Justice • Balanced News." : "ሚዛን ሚዲያ — ወቅታዊ፣ ምንጩ የተጠቀሰና ሚዛናዊ ዜና፣ ትንታኔና አስተያየት በአማርኛ።",
      jsonld: { "@context": "https://schema.org", "@type": "NewsMediaOrganization", name: "ሚዛን ሚዲያ · Mizan Media", url: originOf(req) + b + "/", logo: originOf(req) + b + "/static/logo.png", sameAs: [LINKS.youtube, LINKS.tiktok, LINKS.telegram, LINKS.facebook] },
      body: top + homeExtras(b, lang) }));
  }));

  const listPage = async (req: Request, res: Response, o: { path: string; active?: string; heading: string; list: Art[]; extra?: string; noindex?: boolean }) => {
    const lang = langOf(req), b = base(req);
    html(res, shell({ req, base: b, lang, nonce: nonceOf(res), path: o.path, active: o.active, ticker: await ticker(lang), noindex: o.noindex,
      title: `${o.heading} · ሚዛን ሚዲያ`, desc: `${o.heading} — ሚዛን ሚዲያ · Mizan Media`,
      body: `<div class="crumb"><a href="${b}/">${t("home", lang)}</a> › ${esc(o.heading)}</div>${o.extra || ""}<div class="h2" style="margin-top:4px">${esc(o.heading)}</div>
${o.list.length ? `<div class="grid">${o.list.map((a) => cardHtml(a, b, lang)).join("")}</div>` : `<div class="empty">${t(o.path.startsWith("/search") ? "noResults" : "empty", lang)}</div>`}` }));
  };
  R.get("/video", sec, wrap(async (req, res) => { const lang = langOf(req); await listPage(req, res, { path: "/video", active: "video", heading: t("video", lang), list: await published(lang, { video: true, limit: 60 }),
    extra: `<a class="btn" href="${LINKS.youtube}" target="_blank" rel="noopener" style="margin:6px 0 4px">▶ YouTube · @MMizanMediaTV</a>` }); }));
  R.get("/r/:region", sec, wrap(async (req, res) => { const lang = langOf(req), r = String(req.params.region); if (!REGIONS[r]) return notFound(req, res);
    await listPage(req, res, { path: `/r/${r}`, heading: REGIONS[r][lang], list: await published(lang, { region: r, limit: 60 }) }); }));
  R.get("/search", sec, wrap(async (req, res) => {
    const lang = langOf(req), b = base(req), s = clip(req.query.q, 80);
    const words = s.split(/\s+/).filter((w) => w.length > 1).slice(0, 5);
    let list: Art[] = [];
    if (words.length && dbOk) {
      const args: any[] = [lang]; const conds = words.map((w) => { args.push(`%${w.replace(/[%_\\]/g, "\\$&")}%`); const i = args.length; return `(title ILIKE $${i} OR summary ILIKE $${i} OR body ILIKE $${i})`; });
      list = (await q(`SELECT ${COLS} FROM site_articles WHERE status='published' AND lang=$1 AND ${conds.join(" AND ")} ORDER BY (title ILIKE $2) DESC, published_at DESC LIMIT 40`, args)).map(rowToArt);
    }
    await listPage(req, res, { path: `/search?q=${encodeURIComponent(s)}`, heading: s ? `${t("results", lang)}: “${s}”` : t("search", lang), list, noindex: true,
      extra: `<form class="srch" action="${b}/search" method="get" role="search"><input type="search" name="q" value="${esc(s)}" placeholder="${t("searchPh", lang)}" aria-label="${t("search", lang)}"><button class="btn" type="submit">🔍</button></form>` });
  }));
  R.get("/rss.xml", wrap(async (req, res) => {
    const lang: L = req.query.lang === "am" ? "am" : req.query.lang === "en" ? "en" : langOf(req), o = originOf(req) + base(req);
    const list = await published(lang, { limit: 50 });
    const x = (s: string) => esc(s);
    res.setHeader("Cache-Control", "public, max-age=300");
    res.type("application/rss+xml").send(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>${lang === "en" ? "Mizan Media" : "ሚዛን ሚዲያ"}</title><link>${o}/</link><description>${x(t("motto", lang))}</description><language>${lang === "en" ? "en" : "am"}</language><atom:link href="${o}/rss.xml?lang=${lang}" rel="self" type="application/rss+xml"/>
${list.map((a) => `<item><title>${x(a.title)}</title><link>${o}/a/${a.id}</link><guid isPermaLink="true">${o}/a/${a.id}</guid><pubDate>${new Date(a.published_at || a.created_at).toUTCString()}</pubDate><category>${x(catName(a.category, lang))}</category><description>${x(a.summary || a.body.slice(0, 300))}</description></item>`).join("\n")}</channel></rss>`);
  }));

  R.get("/card/:id.svg", wrap(async (req, res) => {
    const id = Number(req.params.id) || 0;
    const r = dbOk && id ? await one(`SELECT ${COLS} FROM site_articles WHERE id=$1 AND status='published'`, [id]) : null;
    if (!r) return res.status(404).end();
    res.setHeader("Content-Type", "image/svg+xml; charset=utf-8"); res.setHeader("Cache-Control", "public, max-age=86400"); res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; img-src data:; style-src 'unsafe-inline'");
    res.send(brandCardSvg(rowToArt(r)));
  }));
  R.get("/c/:cat", sec, wrap(async (req, res) => {
    const lang = langOf(req), b = base(req), cat = String(req.params.cat);
    if (!CATS[cat]) return notFound(req, res);
    const list = await published(lang, { cat, limit: 60 });
    html(res, shell({ req, base: b, lang, nonce: nonceOf(res), path: `/c/${cat}`, active: cat, ticker: await ticker(lang),
      title: `${catName(cat, lang)} · ሚዛን ሚዲያ`, desc: `${catName(cat, lang)} — ሚዛን ሚዲያ · Mizan Media`,
      body: `<div class="crumb"><a href="${b}/">${t("home", lang)}</a> › ${catName(cat, lang)}</div><div class="h2" style="margin-top:4px">${catName(cat, lang)}</div>
${list.length ? `<div class="grid">${list.map((a) => cardHtml(a, b, lang)).join("")}</div>` : await emptyCat()}` }));
    async function emptyCat() {
      const other: L = lang === "am" ? "en" : "am";
      const n = Number((await one("SELECT COUNT(*)::int AS n FROM site_articles WHERE status='published' AND lang=$1 AND category=$2", [other, cat]))?.n || 0);
      const recent = await published(lang, { limit: 6 });
      const btn = n ? `<p style="margin:14px 0 0"><a class="btn" href="${b}/c/${cat}?lang=${other}">${lang === "am" ? `የእንግሊዝኛ ዜናዎችን ይመልከቱ (${n}) →` : `See Amharic stories (${n}) →`}</a></p>` : "";
      return `<div class="empty">${t("empty", lang)}${btn}</div>${recent.length ? `<div class="h2">${lang === "am" ? "የቅርብ ጊዜ ዜናዎች" : "Latest stories"}</div><div class="grid">${recent.map((a) => cardHtml(a, b, lang)).join("")}</div>` : ""}`;
    }
  }));

  R.get("/a/:id", sec, wrap(async (req, res) => {
    const b = base(req), id = Number(String(req.params.id).match(/^\d+/)?.[0] || 0);
    const r = dbOk && id ? await one(`SELECT ${COLS} FROM site_articles WHERE id=$1 AND status='published'`, [id]) : null;
    if (!r) return notFound(req, res);
    const a = rowToArt(r), lang = a.lang;
    if (!isBot(req)) { void q("UPDATE site_articles SET views=views+1 WHERE id=$1", [a.id]).catch(() => {}); a.views++; }
    const origin = originOf(req), url = `${origin}${b}/a/${a.id}`;
    const v = videoEmbed(a.video_url);
    const media = v?.kind === "yt" ? `<div class="media"><iframe src="${v.src}" title="${esc(a.title)}" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe></div>`
      : v?.kind === "tt" ? `<div class="media tt"><iframe src="${v.src}" title="${esc(a.title)}" allow="encrypted-media; fullscreen" allowfullscreen loading="lazy"></iframe></div>`
      : v?.kind === "file" ? `<div class="media"><video src="${esc(v.src)}" controls playsinline preload="metadata"${a.image_id ? ` poster="${b}/i/${a.image_id}.jpg"` : ""}></video></div>` : "";
    const photo = !media || a.image_id ? (a.image_id || a.studio_card ? `<figure class="photo" style="margin:0 0 18px"><img src="${cardImg(a, b)}" alt="${esc(a.title)}"></figure>` : "") : "";
    const paras = a.body.split(/\n{1,}/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join("");
    const rel = (await published(lang, { cat: a.category, limit: 4, exclude: a.id }));
    const more = rel.length < 4 ? (await published(lang, { limit: 8, exclude: a.id })).filter((x) => !rel.some((y) => y.id === x.id)).slice(0, 4 - rel.length) : [];
    const enc = encodeURIComponent(url), encT = encodeURIComponent(a.title);
    const desc = a.summary || a.body.slice(0, 200);
    const ogImage = a.image_id ? `${origin}${b}/i/${a.image_id}.jpg` : `${origin}${b}/static/og.jpg`;
    const brev = autoBrevity(a), colon = lang === "en" ? ":" : "፦";
    const say = JSON.stringify([a.title, a.summary, ...a.body.split(/\n+/)].map((s) => s.trim()).filter(Boolean));
    const card = JSON.stringify({ title: a.title, cat: catName(a.category, lang), point: brev.takeaways[0] || a.summary.slice(0, 180), img: cardImg(a, b) });
    const brevBox = brev.takeaways.length ? `<div class="brev"><h3>${t("brevity", lang)}</h3><ul>${brev.takeaways.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>${brev.why ? `<div class="why"><b>${t("why", lang)}${colon}</b> ${esc(brev.why)}</div>` : ""}</div>` : "";
    const tools = `<div class="tools"><button id="listen" data-say="${esc(say)}" data-lang="${lang}" data-stop="${t("pause", lang)}">${t("listen", lang)}</button><button id="speed" data-say-speed>1x</button><button class="gold" data-card="${esc(card)}">${t("storyCard", lang)}</button></div>`;
    const bal = a.persp ? `<div class="h2">${t("balance", lang)}</div><div class="bal"><div><b>${esc(a.persp.a.label)}</b>${esc(a.persp.a.text)}</div><div><b>${esc(a.persp.b.label)}</b>${esc(a.persp.b.text)}</div></div>` : "";
    let pollBox = "";
    if (a.poll) {
      const counts = a.poll.opts.map(() => 0);
      for (const r of await q("SELECT choice, COUNT(*)::int AS n FROM site_poll_votes WHERE article_id=$1 GROUP BY choice", [a.id])) if (counts[r.choice] !== undefined) counts[r.choice] = Number(r.n);
      pollBox = `<div class="poll" data-id="${a.id}" data-counts="${esc(JSON.stringify(counts))}" data-votes="${t("votes", lang)}" data-thanks="${t("voted", lang)}"><h3>${t("poll", lang)}${colon} ${esc(a.poll.q)}</h3>${a.poll.opts.map((o) => `<button class="o"><span class="bar"></span><span>${esc(o)}</span><span class="pc"></span></button>`).join("")}<div class="meta tot"></div></div>`;
    }
    html(res, shell({ req, base: b, lang, nonce: nonceOf(res), path: `/a/${a.id}`, active: a.category, ticker: await ticker(lang), type: "article", ogImage,
      title: `${a.title} · ሚዛን ሚዲያ`, desc,
      jsonld: { "@context": "https://schema.org", "@type": "NewsArticle", headline: a.title.slice(0, 110), description: desc, image: [ogImage], datePublished: a.published_at, dateModified: a.updated_at, inLanguage: lang, mainEntityOfPage: url, articleSection: catName(a.category, lang), isAccessibleForFree: true, ...(a.source_name ? { isBasedOn: a.source_url || a.source_name } : {}),
        author: { "@type": "Organization", name: "ሚዛን ሚዲያ · Mizan Media" }, publisher: { "@type": "Organization", name: "ሚዛን ሚዲያ · Mizan Media", logo: { "@type": "ImageObject", url: `${origin}${b}/static/logo.png` } } },
      body: `<article class="story"><div class="crumb"><a href="${b}/">${t("home", lang)}</a> › <a href="${b}/c/${a.category}">${catName(a.category, lang)}</a></div>
<span class="chip"><i style="background:${CATS[a.category]?.dot}"></i>${catName(a.category, lang)}</span>${a.breaking ? ` <span class="bk">${t("breaking", lang)}</span>` : ""}
<h1>${esc(a.title)}</h1>${a.summary ? `<p class="lede">${esc(a.summary)}</p>` : ""}
<div class="byline"><span>🗓 ${t("published", lang)}${lang === "en" ? ":" : "፦"} ${esc(dates(a.published_at, lang))}</span><span>⏱ ${readMin(a.body)} ${t("readMin", lang)}</span><span>👁 ${a.views.toLocaleString("en-US")} ${lang === "en" && a.views === 1 ? "view" : t("views", lang)}</span>${a.source_name ? `<span>📰 ${t("source", lang)}${lang === "en" ? ":" : "፦"} ${esc(a.source_name)}</span>` : ""}</div>
${tools}${brevBox}${media}${photo}<div class="body">${paras}</div>${bal}${pollBox}
${a.source_name || a.source_url ? `<div class="src"><b>${t("source", lang)}${lang === "en" ? ":" : "፦"}</b> ${a.source_url ? `<a href="${esc(a.source_url)}" target="_blank" rel="noopener nofollow" style="color:var(--cyan)">${esc(a.source_name || a.source_url)}</a>` : esc(a.source_name)}</div>` : ""}
<div class="share"><span class="meta" style="margin:0;align-self:center">${t("share", lang)}${lang === "en" ? ":" : "፦"}</span><a href="https://www.facebook.com/sharer/sharer.php?u=${enc}" target="_blank" rel="noopener">Facebook</a><a href="https://t.me/share/url?url=${enc}&text=${encT}" target="_blank" rel="noopener">Telegram</a><a href="https://wa.me/?text=${encT}%20${enc}" target="_blank" rel="noopener">WhatsApp</a><a class="x" href="https://twitter.com/intent/tweet?url=${enc}&text=${encT}" target="_blank" rel="noopener">X</a><button id="copy" data-u="${esc(url)}" data-ok="${t("copied", lang)}">${t("copy", lang)}</button></div></article>
${rel.length + more.length ? `<div class="h2">${t("related", lang)}</div><div class="grid">${rel.concat(more).map((x) => cardHtml(x, b, lang)).join("")}</div>` : ""}
<div style="max-width:780px;margin:0 auto">${trendHtml(await trending(lang, [a.id]), b, lang)}</div>` }));
  }));

  R.post("/poll/:id", express.json({ limit: "1kb" }), wrap(async (req, res) => {
    const id = Number(req.params.id) || 0, choice = Number(req.body?.choice), dev = String(req.body?.device || "").replace(/[^a-z0-9]/gi, "").slice(0, 64);
    if (!dbOk || !id || dev.length < 6) return res.status(400).json({ message: "bad request" });
    if (limited("poll:" + ipOf(req), 60, 3600_000)) return res.status(429).json({ message: "too many votes" });
    const r = await one("SELECT poll FROM site_articles WHERE id=$1 AND status='published'", [id]);
    const opts = r?.poll?.opts; if (!Array.isArray(opts) || !(choice >= 0 && choice < opts.length)) return res.status(400).json({ message: "bad choice" });
    await q("INSERT INTO site_poll_votes(article_id, device, choice) VALUES ($1,$2,$3) ON CONFLICT (article_id, device) DO NOTHING", [id, dev, choice]);
    const mine = Number((await one("SELECT choice FROM site_poll_votes WHERE article_id=$1 AND device=$2", [id, dev]))?.choice ?? choice);
    const counts = opts.map(() => 0); for (const x of await q("SELECT choice, COUNT(*)::int AS n FROM site_poll_votes WHERE article_id=$1 GROUP BY choice", [id])) if (counts[x.choice] !== undefined) counts[x.choice] = Number(x.n);
    res.setHeader("Cache-Control", "no-store"); res.json({ counts, mine });
  }));

  // ⚡ swipe feed
  R.get("/swipe", sec, wrap(async (req, res) => {
    const lang = langOf(req), b = base(req), list = await published(lang, { limit: 30 });
    const secs = list.map((a) => { const sum = a.summary || a.body.slice(0, 220); const card = JSON.stringify({ title: a.title, cat: catName(a.category, lang), point: autoBrevity(a).takeaways[0] || sum.slice(0, 180), img: cardImg(a, b) });
      return `<section style="background-image:url('${cardImg(a, b)}')"><div class="sh"><span class="chip" style="color:#F2C94C"><i style="background:${CATS[a.category]?.dot}"></i>${catName(a.category, lang)}</span>${a.breaking ? ` <span class="live"><i></i>LIVE</span>` : ""}
<h2>${esc(a.title)}</h2><p>${esc(sum)}</p><div class="meta" style="color:#c2cede;margin-bottom:10px">${ago(a.published_at, lang)}${a.source_name ? ` · ${esc(a.source_name)}` : ""}</div>
<div class="act"><a class="gold" href="${b}/a/${a.id}">${t("readFull", lang)}</a><button data-card="${esc(card)}">📸 Story Card</button><button data-say="${esc(JSON.stringify([a.title, sum]))}" data-lang="${lang}" data-stop="${t("pause", lang)}">${t("listen", lang)}</button><button data-share="${esc(originOf(req) + b + "/a/" + a.id)}" data-title="${esc(a.title)}">↗ ${t("share", lang)}</button></div></div></section>`; }).join("");
    html(res, shell({ req, base: b, lang, nonce: nonceOf(res), path: "/swipe", active: "swipe", title: `${t("swipe", lang)} · ሚዛን ሚዲያ`, desc: lang === "en" ? "Swipe through today's news — Mizan Media" : "የዕለቱን ዜናዎች በፍጥነት ያንሸራትቱ — ሚዛን ሚዲያ",
      body: list.length ? `<div class="swp">${secs}</div>` : `<div class="empty">${t("emptyHome", lang)}</div>` }), 200, "public, max-age=60");
  }));

  // 🧠 weekly quiz (built from the week's English stories)
  R.get("/quiz", sec, wrap(async (req, res) => {
    const lang = langOf(req), b = base(req), qz = await kvGet<Quiz | null>("quiz_en", null);
    const body = qz && qz.questions?.length ? `<div class="qz"><div class="h2">${t("quiz", lang)}</div><p class="meta">${lang === "en" ? "Five questions from this week's Mizan Media stories." : "ከዚህ ሳምንት የሚዛን ሚዲያ የእንግሊዝኛ ዜናዎች የተዘጋጁ 5 ጥያቄዎች።"}</p>
<script type="application/json" id="qzdata">${JSON.stringify(qz.questions).replace(/</g, "\\u003c")}</script><div id="qzq"></div><div id="qzr" class="res" style="display:none"><div class="meta">${t("score", lang)}</div><div class="big" id="qzs"></div><b>Mizan Media Weekly Quiz</b>
<div class="tools" style="justify-content:center;margin-top:14px"><button class="gold" id="qzcard">📸 ${t("shareScore", lang)}</button><button id="qzsh">↗ ${t("share", lang)}</button><a class="gold" href="${LINKS.reward}" target="_blank" rel="noopener">${t("tryReward", lang)}</a><button id="qzag">${t("again", lang)}</button></div></div></div>
<script nonce="${nonceOf(res)}">(function(){var Q=JSON.parse(document.getElementById("qzdata").textContent),box=document.getElementById("qzq"),sc=0,done=0;function el(t,x,c){var e=document.createElement(t);if(x!=null)e.textContent=x;if(c)e.className=c;return e}
function draw(){box.textContent="";sc=0;done=0;document.getElementById("qzr").style.display="none";Q.forEach(function(q,n){var d=el("div",null,"q");d.appendChild(el("h3",(n+1)+". "+q.q));q.opts.forEach(function(o,i){var bt=el("button",o,"o");bt.onclick=function(){if(d.dataset.done)return;d.dataset.done="1";done++;if(i===q.a){sc++;bt.classList.add("ok")}else{bt.classList.add("no");d.querySelectorAll("button.o")[q.a].classList.add("ok")}
if(q.id){var a=el("a","→ "+${JSON.stringify(lang === "en" ? "Read the story" : "ዜናውን ያንብቡ")});a.href=${JSON.stringify(b)}+"/a/"+q.id;a.style.color="var(--cyan)";a.style.fontSize="13px";d.appendChild(a)}if(done===Q.length)fin()};d.appendChild(bt)});box.appendChild(d)})}
function fin(){var r=document.getElementById("qzr");document.getElementById("qzs").textContent=sc+"/"+Q.length;r.style.display="";r.scrollIntoView({behavior:"smooth"})}
var txt=function(){return sc+"/"+Q.length+" — Mizan Media Weekly Quiz"};document.getElementById("qzcard").onclick=function(){MZcard({title:txt(),cat:"🧠 QUIZ",point:${JSON.stringify(lang === "en" ? "Test your news knowledge at mmizanmedia.com/quiz" : "የዜና እውቀትዎን በmmizanmedia.com/quiz ይፈትኑ")},img:null},this)};
document.getElementById("qzsh").onclick=function(){var u=location.origin+${JSON.stringify(b)}+"/quiz";if(navigator.share)navigator.share({title:txt(),text:txt(),url:u}).catch(function(){});else window.open("https://wa.me/?text="+encodeURIComponent(txt()+" "+u),"_blank")};
document.getElementById("qzag").onclick=function(){draw();window.scrollTo(0,0)};draw()})();</script>` : `<div class="empty">${t("quizNone", lang)}</div>`;
    html(res, shell({ req, base: b, lang, nonce: nonceOf(res), path: "/quiz", active: "quiz", title: `${t("quiz", lang)} · ሚዛን ሚዲያ`, desc: "Mizan Media Weekly News Quiz — 5 questions from this week's news.", body }), 200, "public, max-age=300");
  }));

  for (const p of Object.keys(PAGES)) {
    R.get(`/${p}`, sec, wrap(async (req, res) => {
      const lang = langOf(req), b = base(req);
      html(res, shell({ req, base: b, lang, nonce: nonceOf(res), path: `/${p}`, ticker: await ticker(lang), title: `${t(p, lang)} · ሚዛን ሚዲያ`, desc: `${t(p, lang)} — ሚዛን ሚዲያ · Mizan Media`,
        body: `<div class="crumb"><a href="${b}/">${t("home", lang)}</a> › ${t(p, lang)}</div><div class="page">${PAGES[p][lang]}</div>` }), 200, "public, max-age=300");
    }));
  }

  // ---------- admin (approve / edit / delete) ----------
  R.get("/admin", sec, (req, res) => { res.setHeader("X-Robots-Tag", "noindex"); html(res, adminPage(base(req), nonceOf(res), !!ADMIN_PW), 200, "no-store"); });
  R.post("/admin/login", express.json({ limit: "4kb" }), (req, res) => {
    if (!ADMIN_PW) return res.status(503).json({ message: "NEWS_ADMIN_PASSWORD በRailway Variables ውስጥ አልተቀመጠም።" });
    if (limited("login:" + ipOf(req), 8, 15 * 60_000)) return res.status(429).json({ message: "ብዙ ሙከራ — ከ15 ደቂቃ በኋላ ይሞክሩ።" });
    if (!pwOk(String(req.body?.password || ""))) return res.status(401).json({ message: "የይለፍ ቃሉ ትክክል አይደለም።" });
    res.setHeader("Set-Cookie", `ms_s=${makeSession()}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=43200`); res.json({ ok: true });
  });
  R.post("/admin/logout", (_req, res) => { res.setHeader("Set-Cookie", "ms_s=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0"); res.json({ ok: true }); });
  const need = (req: Request, res: Response, next: NextFunction) => {
    if (!isAdmin(req)) return res.status(401).json({ message: "እባክዎ እንደገና ይግቡ።" });
    const o = req.headers.origin; if (req.method !== "GET" && o && (() => { try { return new URL(String(o)).host !== hostOf(req); } catch { return true; } })()) return res.status(403).json({ message: "forbidden" });
    res.setHeader("Cache-Control", "no-store"); next();
  };
  R.get("/admin/api/list", need, wrap(async (_req, res) => {
    const rows = dbOk ? (await q(`SELECT ${COLS} FROM site_articles ORDER BY (status='draft') DESC, COALESCE(published_at, created_at) DESC LIMIT 300`)).map(rowToArt) : [];
    res.json({ items: rows, db: dbOk, cats: Object.fromEntries(Object.entries(CATS).map(([k, v]) => [k, v.am + " · " + v.en])) });
  }));
  R.post("/admin/api/save", need, express.json({ limit: "200kb" }), wrap(async (req, res) => {
    if (!dbOk) return res.status(503).json({ message: "ዳታቤዝ አልተገናኘም።" });
    const b = req.body || {}, id = Number(b.id) || 0;
    const prev = id ? await one(`SELECT ${COLS} FROM site_articles WHERE id=$1`, [id]) : null;
    const c = cleanInput(b, prev ? rowToArt(prev) : undefined);
    if (!c.title) return res.status(400).json({ message: "ርዕስ ያስፈልጋል።" });
    const status = b.status === "published" ? "published" : b.status === "draft" ? "draft" : prev?.status || "draft";
    const vals = [c.title, c.summary, c.body, c.category, c.lang, c.source_name, c.source_url, c.video_url, c.image_id, c.studio_card, c.featured, c.breaking, status];
    let row;
    if (prev) row = await one(`UPDATE site_articles SET title=$1,summary=$2,body=$3,category=$4,lang=$5,source_name=$6,source_url=$7,video_url=$8,image_id=$9,studio_card=$10,featured=$11,breaking=$12,status=$13,updated_at=now(),published_at=CASE WHEN $13='published' THEN COALESCE(published_at, now()) ELSE published_at END WHERE id=$14 RETURNING id,status`, [...vals, id]);
    else row = await one(`INSERT INTO site_articles(title,summary,body,category,lang,source_name,source_url,video_url,image_id,studio_card,featured,breaking,status,origin,published_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'admin',CASE WHEN $13='published' THEN now() END) RETURNING id,status`, vals);
    if (b.extras) { const ex = cleanExtras(b.extras); await q("UPDATE site_articles SET takeaways=$1, why=$2, persp=$3, poll=$4 WHERE id=$5", [JSON.stringify(ex.takeaways), ex.why, ex.persp ? JSON.stringify(ex.persp) : null, ex.poll ? JSON.stringify(ex.poll) : null, row.id]); }
    if (c.featured) await q("UPDATE site_articles SET featured=false WHERE id<>$1 AND lang=$2 AND featured", [row.id, c.lang]); // one top story per language
    res.json({ ok: true, id: Number(row.id), status: row.status });
  }));
  R.post("/admin/api/status", need, express.json({ limit: "4kb" }), wrap(async (req, res) => {
    const id = Number(req.body?.id) || 0, st = req.body?.status === "published" ? "published" : "draft";
    const r = await one("UPDATE site_articles SET status=$1, updated_at=now(), published_at=CASE WHEN $1='published' THEN COALESCE(published_at, now()) ELSE published_at END WHERE id=$2 RETURNING id", [st, id]);
    if (!r) return res.status(404).json({ message: "አልተገኘም።" }); res.json({ ok: true });
  }));
  R.post("/admin/api/delete", need, express.json({ limit: "4kb" }), wrap(async (req, res) => {
    const id = Number(req.body?.id) || 0;
    const r = await one("DELETE FROM site_articles WHERE id=$1 RETURNING image_id", [id]);
    if (!r) return res.status(404).json({ message: "አልተገኘም።" });
    if (r.image_id) await q("DELETE FROM site_images WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM site_articles WHERE image_id=$1)", [r.image_id]);
    res.json({ ok: true });
  }));
  R.get("/admin/api/autopilot", need, wrap(async (_req, res) => { res.json({ cfg: await apCfg(), log: await kvGet<ApLog[]>("ap_log", []), busy: apBusy, feeds: AP_FEEDS.map((f) => f.name) }); }));
  R.post("/admin/api/autopilot", need, express.json({ limit: "4kb" }), wrap(async (req, res) => {
    const b = req.body || {}, cur = await apCfg();
    const cfg: ApCfg = { on: b.on === undefined ? cur.on : !!b.on, every: [1, 2, 3, 6].includes(Number(b.every)) ? Number(b.every) : cur.every,
      perRun: Math.min(3, Math.max(1, Number(b.perRun) || cur.perRun)), perDay: Math.min(48, Math.max(1, Number(b.perDay) || cur.perDay)) };
    await kvSet("ap_cfg", cfg); res.json({ ok: true, cfg });
  }));
  R.post("/admin/api/quiz", need, wrap(async (_req, res) => { try { const qz = await buildQuiz(); res.json({ ok: true, n: qz.questions.length }); } catch (e: any) { res.status(400).json({ message: String(e?.message || e) }); } }));
  R.post("/admin/api/autopilot/run", need, wrap(async (_req, res) => { if (apBusy) return res.json({ ok: true, busy: true }); void apRun("manual"); res.json({ ok: true, started: true }); }));
  const imageUpload = async (req: Request, res: Response) => {
    if (!dbOk) return res.status(503).json({ message: "ዳታቤዝ አልተገናኘም።" });
    const buf = req.body as Buffer; const mime = String(req.headers["content-type"] || "").split(";")[0];
    if (!Buffer.isBuffer(buf) || buf.length < 200) return res.status(400).json({ message: "ፎቶው አልደረሰም።" });
    const magic = buf.subarray(0, 12).toString("hex");
    const okType = (mime === "image/jpeg" && magic.startsWith("ffd8ff")) || (mime === "image/png" && magic.startsWith("89504e47")) || (mime === "image/webp" && buf.subarray(8, 12).toString() === "WEBP");
    if (!okType) return res.status(400).json({ message: "JPG፣ PNG ወይም WEBP ፎቶ ብቻ።" });
    const r = await one("INSERT INTO site_images(mime, data) VALUES ($1,$2) RETURNING id", [mime, buf]);
    res.json({ ok: true, id: Number(r.id) });
  };
  const rawImg = express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "4mb" });
  R.post("/admin/api/image", need, rawImg, wrap(imageUpload));

  // unknown paths on the website
  async function notFound(req: Request, res: Response) {
    const lang = langOf(req), b = base(req); if (!res.locals.nonce) res.locals.nonce = crypto.randomBytes(16).toString("base64");
    html(res, shell({ req, base: b, lang, nonce: nonceOf(res), path: req.path, noindex: true, title: `${t("notFound", lang)} · ሚዛን ሚዲያ`, desc: t("notFound", lang),
      body: `<div class="empty"><h1 style="color:var(--gold)">404</h1><p>${t("notFound", lang)}</p><a class="btn" href="${b}/">${t("home", lang)}</a></div>` }), 404, "no-store");
  }

  // ---------- studio → draft (no publishing without the admin) ----------
  app.post("/api/site/image", (req, res, next) => (limited("img:" + ipOf(req), 30, 3600_000) ? res.status(429).json({ message: "ብዙ ፎቶ — ከአንድ ሰዓት በኋላ ይሞክሩ።" }) : next()), rawImg, wrap(imageUpload));
  app.post("/api/site/draft", wrap(async (req, res) => {
    if (!dbOk) return res.status(503).json({ message: "ዳታቤዝ አልተገናኘም።" });
    if (limited("draft:" + ipOf(req), 30, 3600_000)) return res.status(429).json({ message: "ብዙ ረቂቅ — ከአንድ ሰዓት በኋላ ይሞክሩ።" });
    const pending = Number((await one("SELECT COUNT(*)::int AS n FROM site_articles WHERE status='draft'")).n);
    if (pending >= 300) return res.status(429).json({ message: "ብዙ ያልጸደቁ ረቂቆች አሉ — መጀመሪያ በአድሚን ገጹ ያጽዱ።" });
    const c = cleanInput(req.body || {});
    if (!c.title || c.title.length < 4) return res.status(400).json({ message: "ርዕስ ያስፈልጋል።" });
    if (c.image_id && !(await one("SELECT 1 FROM site_images WHERE id=$1", [c.image_id]))) c.image_id = null;
    const r = await one(`INSERT INTO site_articles(title,summary,body,category,lang,source_name,source_url,video_url,image_id,studio_card,status,origin) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'draft',$11) RETURNING id`,
      [c.title, c.summary, c.body, c.category, c.lang, c.source_name, c.source_url, c.video_url, c.image_id, c.studio_card || !c.image_id, clip(req.body?.origin, 20) || "studio"]);
    if (req.body?.extras) { const ex = cleanExtras({ takeaways: req.body.extras.takeaways, why: req.body.extras.why }); if (ex.takeaways.length || ex.why) await q("UPDATE site_articles SET takeaways=$1, why=$2 WHERE id=$3", [JSON.stringify(ex.takeaways), ex.why, r.id]); }
    res.json({ ok: true, id: Number(r.id), status: "draft", admin: "/site/admin" });
  }));

  // mount: the website's own domain at the root, and /site on any other host (preview on the Railway address)
  const lastHandler = (req: Request, res: Response) => { if (!res.locals.nonce) res.locals.nonce = crypto.randomBytes(16).toString("base64"); void notFound(req, res); };
  app.use((req, res, next) => {
    if (!isSiteHost(req)) return next();
    if (req.path.startsWith("/api/") || /^\/tiktok[A-Za-z0-9]{16,64}\.txt$/.test(req.path)) return next(); // drafts API + TikTok domain verification
    if (hostOf(req).startsWith("www.") && (req.method === "GET" || req.method === "HEAD")) return res.redirect(301, `https://${hostOf(req).slice(4)}${req.originalUrl}`);
    R(req, res, () => lastHandler(req, res));
  });
  app.use("/site", R, lastHandler);
}

// ---------- admin page ----------
function adminPage(base: string, nonce: string, configured: boolean) {
  return `<!doctype html><html lang="am"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>ሚዛን ሚዲያ · የድረ-ገጽ አድሚን</title>
<style>${CSS}
.adm{max-width:980px;margin:0 auto;padding:16px}.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}input,select,textarea{width:100%;font:inherit;padding:9px 10px;border-radius:10px;border:1px solid var(--line);background:var(--card2);color:var(--tx)}
textarea{min-height:120px}label{display:block;font-size:13px;color:var(--mut);margin-top:8px}.it{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px;margin:10px 0}
.st{font-size:11px;font-weight:800;border-radius:6px;padding:2px 8px}.st.draft{background:#3b3214;color:var(--btn)}.st.published{background:#0d3b2a;color:#5ee0a8}.danger{background:#7f1d1d!important;color:#fff!important}
.f2{display:grid;grid-template-columns:1fr 1fr;gap:10px}@media(max-width:640px){.f2{grid-template-columns:1fr}}.hide{display:none}.small{padding:7px 11px;font-size:13px}
</style></head><body><div class="adm"><div class="row" style="justify-content:space-between"><a class="brand" href="${base}/"><img src="${base}/static/logo.png" alt="" width="40" height="40"><span>ሚዛን ሚዲያ<small>WEBSITE ADMIN</small></span></a><button class="btn ghost small hide" id="out">ውጣ</button></div>
${configured ? "" : `<div class="empty" style="margin-top:16px">በRailway → Variables ውስጥ <b>NEWS_ADMIN_PASSWORD</b> ያስገቡ፤ ከዚያ ይህ ገጽ ይከፈታል።</div>`}
<div id="login" class="it${configured ? "" : " hide"}" style="max-width:380px;margin:30px auto"><b>የአድሚን መግቢያ</b><label>የይለፍ ቃል</label><input type="password" id="pw" autocomplete="current-password"><div style="margin-top:10px"><button class="btn" id="go">ግባ</button></div><p class="meta" id="lerr"></p></div>
<div id="app" class="hide">
<div class="it" id="ap" style="border-color:var(--cyan)"><div class="row" style="justify-content:space-between"><b>🤖 English Auto-Pilot</b><span class="meta" id="ap_st"></span></div>
<p class="meta" style="margin:4px 0 8px">የእንግሊዝኛ ዜናዎችን ብቻ ከታመኑ ምንጮች በራሱ ቃላት ጽፎ ያትማል። የአማርኛ ዜና በፍጹም አያትምም።</p>
<div class="row"><label style="margin:0"><input type="checkbox" id="ap_on" style="width:auto"> ON</label><label style="margin:0">በየ <select id="ap_every" style="width:auto"><option value="1">1</option><option value="2">2</option><option value="3">3</option><option value="6">6</option></select> ሰዓቱ</label>
<label style="margin:0">በአንድ ዙር <select id="ap_run" style="width:auto"><option>1</option><option>2</option><option>3</option></select></label><label style="margin:0">በቀን እስከ <input id="ap_day" type="number" min="1" max="48" style="width:70px"></label>
<button class="btn small" id="ap_save">አስቀምጥ</button><button class="btn ghost small" id="ap_go">▶ Run Now (አሁን አስኪድ)</button><button class="btn ghost small" id="qz_go">🧠 Refresh Quiz</button></div><div id="ap_log" style="margin-top:8px"></div></div>
<div class="row" style="margin-top:14px"><button class="btn small" id="new">+ አዲስ ዜና</button><select id="flt" style="width:auto"><option value="">ሁሉም</option><option value="draft">ረቂቆች (Draft)</option><option value="published">የታተሙ</option></select><span class="meta" id="cnt"></span></div>
<div id="ed" class="it hide"><b id="edt">ዜና አስተካክል</b><input type="hidden" id="f_id"><label>ርዕስ</label><input id="f_title" maxlength="220"><div class="f2"><div><label>ምድብ</label><select id="f_cat"></select></div><div><label>ቋንቋ</label><select id="f_lang"><option value="am">አማርኛ (AM)</option><option value="en">English (EN)</option></select></div></div>
<label>አጭር ማጠቃለያ</label><textarea id="f_sum" style="min-height:70px" maxlength="600"></textarea><label>ሙሉ ጽሑፍ (በየአንቀጹ አዲስ መስመር)</label><textarea id="f_body" style="min-height:220px"></textarea>
<div class="f2"><div><label>የምንጭ ስም (ለምሳሌ ኢዜአ)</label><input id="f_src" maxlength="120"></div><div><label>የምንጭ ሊንክ (አማራጭ)</label><input id="f_srcu" placeholder="https://"></div></div>
<label>የቪዲዮ ሊንክ (YouTube / TikTok / .mp4 — አማራጭ)</label><input id="f_vid" placeholder="https://"><label>ፎቶ</label><div class="row"><input type="file" id="f_file" accept="image/jpeg,image/png,image/webp" style="width:auto"><span class="meta" id="f_img"></span><label style="margin:0"><input type="checkbox" id="f_card" style="width:auto"> የስቱዲዮ ካርድ ተጠቀም</label></div>
<div class="it" style="border-color:var(--gold);margin:10px 0"><b>⏱ በ15 ሰከንድ ጨርሰው · ⚖️ ሚዛን · 📊 Poll (አማራጭ)</b>
<label>3 ዋና ነጥቦች (በየመስመሩ አንድ — ባዶ ከሆነ ከዜናው በራሱ)</label><textarea id="x_tk" style="min-height:70px"></textarea><label>ለምን አስፈላጊ ሆነ? / Why it matters (1 ዓረፍተ ነገር)</label><input id="x_why" maxlength="300">
<div class="f2"><div><label>ወገን A — ስም</label><input id="x_al" maxlength="60"><label>ወገን A — አቋም</label><textarea id="x_at" style="min-height:60px"></textarea></div><div><label>ወገን B — ስም</label><input id="x_bl" maxlength="60"><label>ወገን B — አቋም</label><textarea id="x_bt" style="min-height:60px"></textarea></div></div>
<label>Poll ጥያቄ</label><input id="x_pq" maxlength="160"><label>አማራጮች (2–3፣ በየመስመሩ አንድ)</label><textarea id="x_po" style="min-height:60px"></textarea></div>
<div class="row" style="margin-top:8px"><label style="margin:0"><input type="checkbox" id="f_feat" style="width:auto"> ዋና ዜና (Featured)</label><label style="margin:0"><input type="checkbox" id="f_brk" style="width:auto"> ሰበር ዜና (ቲከር)</label></div>
<div class="row" style="margin-top:12px"><button class="btn small" id="s_draft">ረቂቅ አስቀምጥ</button><button class="btn small" id="s_pub" style="background:#5ee0a8">አትም (Publish)</button><button class="btn ghost small" id="s_x">ዝጋ</button></div><p class="meta" id="emsg"></p></div>
<div id="list"></div></div></div>
<script nonce="${nonce}">(function(){var B=${JSON.stringify(base)},$=function(i){return document.getElementById(i)},D={items:[],cats:{}},IMG=null;
function call(p,b,raw,type){return fetch(B+"/admin"+p,{method:b===undefined?"GET":"POST",headers:raw?{"Content-Type":type}:{"Content-Type":"application/json"},body:b===undefined?undefined:raw?b:JSON.stringify(b),credentials:"same-origin"}).then(function(r){return r.json().catch(function(){return{}}).then(function(j){if(!r.ok)throw new Error(j.message||("HTTP "+r.status));return j})})}
function el(t,txt,a){var e=document.createElement(t);if(txt!=null)e.textContent=txt;if(a)for(var k in a)e.setAttribute(k,a[k]);return e}
function show(on){$("login").classList.toggle("hide",on);$("app").classList.toggle("hide",!on);$("out").classList.toggle("hide",!on)}
function load(){return call("/api/list").then(function(d){D=d;show(true);var s=$("f_cat");s.textContent="";for(var k in d.cats)s.appendChild(el("option",d.cats[k],{value:k}));render()}).catch(function(e){show(false);if(!/ይግቡ/.test(e.message))$("lerr").textContent=e.message})}
function render(){var f=$("flt").value,L=$("list");L.textContent="";var it=D.items.filter(function(a){return!f||a.status===f});$("cnt").textContent=it.length+" ዜናዎች · "+D.items.filter(function(a){return a.status==="draft"}).length+" ረቂቅ";
it.forEach(function(a){var c=el("div",null,{class:"it"});var h=el("div",null,{class:"row"});h.appendChild(el("span",a.status==="published"?"የታተመ":"ረቂቅ",{class:"st "+a.status}));h.appendChild(el("span",(D.cats[a.category]||a.category)+" · "+a.lang.toUpperCase()+(a.origin?" · "+a.origin:"")+(a.status==="published"?" · 👁 "+a.views:""),{class:"meta"}));c.appendChild(h);
c.appendChild(el("b",a.title));if(a.summary)c.appendChild(el("p",a.summary,{class:"meta"}));var r=el("div",null,{class:"row"});
var e=el("button","አስተካክል",{class:"btn ghost small"});e.onclick=function(){edit(a)};r.appendChild(e);
if(a.status==="published"){var v=el("a","ይመልከቱ ↗",{class:"btn ghost small",href:B+"/a/"+a.id,target:"_blank"});r.appendChild(v);var u=el("button","ከድረ-ገጹ አውርድ",{class:"btn ghost small"});u.onclick=function(){call("/api/status",{id:a.id,status:"draft"}).then(load).catch(function(x){alert(x.message)})};r.appendChild(u)}
else{var p=el("button","አትም",{class:"btn small"});p.onclick=function(){if(confirm("ይህ ዜና በድረ-ገጹ ላይ ይታተም?"))call("/api/status",{id:a.id,status:"published"}).then(load).catch(function(x){alert(x.message)})};r.appendChild(p)}
var d=el("button","ሰርዝ",{class:"btn small danger"});d.onclick=function(){if(confirm("ይህ ዜና ሙሉ በሙሉ ይሰረዝ? መመለስ አይቻልም።"))call("/api/delete",{id:a.id}).then(load).catch(function(x){alert(x.message)})};r.appendChild(d);c.appendChild(r);L.appendChild(c)})}
function edit(a){a=a||{lang:"am",category:"news"};IMG=a.image_id||null;var NL=String.fromCharCode(10),P=a.persp||{a:{},b:{}},Q=a.poll||{opts:[]};$("x_tk").value=(a.takeaways||[]).join(NL);$("x_why").value=a.why||"";$("x_al").value=P.a.label||"";$("x_at").value=P.a.text||"";$("x_bl").value=P.b.label||"";$("x_bt").value=P.b.text||"";$("x_pq").value=Q.q||"";$("x_po").value=(Q.opts||[]).join(NL);$("ed").classList.remove("hide");$("edt").textContent=a.id?"ዜና አስተካክል #"+a.id:"አዲስ ዜና";$("f_id").value=a.id||"";$("f_title").value=a.title||"";$("f_cat").value=a.category||"news";$("f_lang").value=a.lang||"am";$("f_sum").value=a.summary||"";$("f_body").value=a.body||"";
$("f_src").value=a.source_name||"";$("f_srcu").value=a.source_url||"";$("f_vid").value=a.video_url||"";$("f_card").checked=!!a.studio_card;$("f_feat").checked=!!a.featured;$("f_brk").checked=!!a.breaking;$("f_img").textContent=IMG?"ፎቶ #"+IMG+" ተያይዟል":"";$("f_file").value="";$("emsg").textContent="";window.scrollTo(0,0)}
function save(st){var b={id:$("f_id").value||undefined,title:$("f_title").value,category:$("f_cat").value,lang:$("f_lang").value,summary:$("f_sum").value,body:$("f_body").value,source_name:$("f_src").value,source_url:$("f_srcu").value,video_url:$("f_vid").value,image_id:IMG,studio_card:$("f_card").checked,featured:$("f_feat").checked,breaking:$("f_brk").checked,status:st,extras:{takeaways:$("x_tk").value,why:$("x_why").value,persp:{a:{label:$("x_al").value,text:$("x_at").value},b:{label:$("x_bl").value,text:$("x_bt").value}},poll:{q:$("x_pq").value,opts:$("x_po").value}}};
if(st==="published"&&!confirm("ይህ ዜና በድረ-ገጹ ላይ ይታተም?"))return;call("/api/save",b).then(function(){$("ed").classList.add("hide");load()}).catch(function(x){$("emsg").textContent=x.message})}
$("f_file").onchange=function(){var f=this.files[0];if(!f)return;$("f_img").textContent="በመጫን ላይ…";call("/api/image",f,true,f.type).then(function(j){IMG=j.id;$("f_img").textContent="ፎቶ #"+j.id+" ተያይዟል"}).catch(function(x){$("f_img").textContent=x.message})};
$("go").onclick=function(){call("/login",{password:$("pw").value}).then(function(){$("pw").value="";load()}).catch(function(x){$("lerr").textContent=x.message})};$("pw").onkeydown=function(e){if(e.key==="Enter")$("go").click()};
$("out").onclick=function(){call("/logout",{}).then(function(){show(false)})};$("new").onclick=function(){edit()};$("flt").onchange=render;$("s_draft").onclick=function(){save("draft")};$("s_pub").onclick=function(){save("published")};$("s_x").onclick=function(){$("ed").classList.add("hide")};
function apLoad(){call("/api/autopilot").then(function(d){$("ap_on").checked=d.cfg.on;$("ap_every").value=String(d.cfg.every);$("ap_run").value=String(d.cfg.perRun);$("ap_day").value=d.cfg.perDay;$("ap_st").textContent=d.busy?"⏳ እየሠራ ነው…":(d.cfg.on?"🟢 ON":"⚪ OFF");
var L=$("ap_log");L.textContent="";(d.log||[]).slice(0,6).forEach(function(g){var c=el("div",null,{class:"meta",style:"border-top:1px solid var(--line);padding:6px 0"});c.appendChild(el("b",new Date(g.at).toLocaleString()+" · "+(g.trigger==="manual"?"በእጅ":"በሰዓት")+" — ተሳቡ "+g.fetched+" · ተፈተሹ "+g.checked+" · ታተሙ "+g.published+" · ታለፉ "+g.skipped+(g.error?" · ⚠ "+g.error:"")));
(g.items||[]).forEach(function(i){var r=el("div",(i.id?"✅ ":"⏭ ")+"["+i.source+"] "+i.title+(i.cat?" → "+i.cat:"")+(i.why?" — "+i.why:""));if(i.id){var a=el("a"," ↗",{href:B+"/a/"+i.id,target:"_blank",style:"color:var(--cyan)"});r.appendChild(a)}c.appendChild(r)});L.appendChild(c)});if(d.busy)setTimeout(function(){apLoad();load()},8000)}).catch(function(){})}
$("ap_save").onclick=function(){call("/api/autopilot",{on:$("ap_on").checked,every:$("ap_every").value,perRun:$("ap_run").value,perDay:$("ap_day").value}).then(apLoad).catch(function(x){alert(x.message)})};
$("qz_go").onclick=function(){var b=this;b.textContent="⏳ …";call("/api/quiz",{}).then(function(j){b.textContent="🧠 Refresh Quiz";alert("✅ "+j.n+" ጥያቄዎች ተዘጋጁ — /quiz")}).catch(function(x){b.textContent="🧠 Refresh Quiz";alert(x.message)})};
$("ap_go").onclick=function(){call("/api/autopilot/run",{}).then(function(){$("ap_st").textContent="⏳ እየሠራ ነው…";setTimeout(apLoad,4000)}).catch(function(x){alert(x.message)})};
var _load=load;load=function(){return _load().then(apLoad)};
${configured ? "load();" : ""}})();</script></body></html>`;
}
