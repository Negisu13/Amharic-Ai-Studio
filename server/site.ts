// "ሚዛን ሚዲያ" public news website (mmizanmedia.com): home, category, article and trust pages rendered on the server
// (so Facebook / Telegram / WhatsApp previews show the real title and photo), articles + photos in PostgreSQL
// (DATABASE_URL — the Railway Postgres service keeps its own volume, so redeploys never lose articles).
// Studios only send DRAFTS; nothing appears on the site until an admin (NEWS_ADMIN_PASSWORD) publishes it.
// Own tables (site_*), own routes; it does not use or change Mizan Reward or Mizan Desk.
import express, { type Express, type Request, type Response, type NextFunction } from "express";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import pg from "pg";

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
CREATE INDEX IF NOT EXISTS site_articles_cat ON site_articles(status, lang, category, published_at DESC);`;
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
const CATS: Record<string, { am: string; en: string; dot: string }> = {
  news: { am: "ዜና", en: "News", dot: "#DC2626" }, politics: { am: "ፖለቲካ", en: "Politics", dot: "#22B8CF" }, economy: { am: "ኢኮኖሚ", en: "Economy", dot: "#D4AF37" },
  sports: { am: "ስፖርት", en: "Sport", dot: "#F2C94C" }, tech: { am: "ቴክኖሎጂ", en: "Tech", dot: "#22B8CF" }, social: { am: "ማኅበራዊ", en: "Society", dot: "#D4AF37" },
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
  about: ["ስለ ሚዛን ሚዲያ", "About Mizan Media"], editorial: ["የአርትዖት መመሪያ", "Editorial guidelines"], privacy: ["የግላዊነት ፖሊሲ", "Privacy policy"], contact: ["ያግኙን", "Contact us"],
  rights: ["መብቱ በሕግ የተጠበቀ ነው", "All rights reserved"], follow: ["ይከተሉን", "Follow us"], published: ["የታተመው", "Published"], updated: ["የተሻሻለው", "Updated"],
};
const t = (k: string, l: L) => (T[k] || [k, k])[l === "en" ? 1 : 0];
const catName = (c: string, l: L) => (CATS[c] ? CATS[c][l] : c);

// ---------- helpers ----------
const esc = (s: any) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const clip = (s: any, n: number) => String(s ?? "").replace(/\u0000/g, "").trim().slice(0, n);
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
  return l === "en" ? `${greg} · ${time} EAT · ${ET_MONTHS[e.month - 1]} ${e.day}, ${e.year} E.C.` : `${et} · ${greg} · ${time}`;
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
type Art = { id: number; status: string; lang: L; category: string; title: string; summary: string; body: string; source_name: string; source_url: string; image_id: number | null; studio_card: boolean; video_url: string; featured: boolean; breaking: boolean; views: number; published_at: string | null; updated_at: string; created_at: string; origin: string };
const rowToArt = (r: any): Art => ({ ...r, id: Number(r.id), views: Number(r.views), image_id: r.image_id == null ? null : Number(r.image_id), published_at: r.published_at ? new Date(r.published_at).toISOString() : null, updated_at: new Date(r.updated_at).toISOString(), created_at: new Date(r.created_at).toISOString() });
const COLS = "id,status,lang,category,title,summary,body,source_name,source_url,image_id,studio_card,video_url,featured,breaking,views,published_at,updated_at,created_at,origin";
async function published(lang: L, opts: { cat?: string; limit?: number; offset?: number; exclude?: number } = {}) {
  if (!dbOk) return [] as Art[];
  const args: any[] = [lang]; let w = "status='published' AND lang=$1";
  if (opts.cat) { args.push(opts.cat); w += ` AND category=$${args.length}`; }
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
    featured: !!b.featured, breaking: !!b.breaking,
  };
}

// ---------- page shell ----------
const CSS = `
:root{--bg:#071426;--card:#0E223D;--card2:#12294a;--gold:#D4AF37;--btn:#F2C94C;--cyan:#22B8CF;--red:#DC2626;--tx:#EEF2F8;--mut:#A9B6C8;--line:rgba(34,184,207,.22)}
html[data-theme=light]{--bg:#F7F5EE;--card:#FFFFFF;--card2:#F1EEE4;--tx:#071426;--mut:#4B5B70;--line:rgba(7,20,38,.14);--gold:#9C7A12}
*{box-sizing:border-box}html,body{margin:0}body{background:var(--bg);color:var(--tx);font-family:"Noto Sans Ethiopic","Inter",system-ui,sans-serif;line-height:1.6;-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration:none}img{max-width:100%;display:block}.wrap{max-width:1160px;margin:0 auto;padding:0 16px}
.ticker{background:var(--red);color:#fff;font-size:14px;overflow:hidden;white-space:nowrap;display:flex;align-items:center}
.ticker b{background:#071426;color:#fff;padding:7px 12px;font-weight:800;letter-spacing:.04em;flex:none;z-index:1}.ticker .tr{display:inline-block;padding-left:100%;animation:tk 45s linear infinite}
.ticker .tr a{margin-right:42px}.ticker .tr a:before{content:"●";margin-right:8px;opacity:.8}.ticker:hover .tr{animation-play-state:paused}@keyframes tk{to{transform:translateX(-100%)}}
@media (prefers-reduced-motion:reduce){.ticker .tr{animation:none;padding-left:12px}}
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
`;
function cardImg(a: Art, base: string) {
  if (a.image_id) return `${base}/i/${a.image_id}.jpg`;
  return `${base}/static/studio.jpg`; // studio card
}
function shell(o: { req: Request; base: string; lang: L; title: string; desc: string; path: string; ogImage?: string; type?: string; body: string; ticker?: Art[]; active?: string; jsonld?: any; nonce: string; noindex?: boolean }) {
  const { base, lang, nonce } = o; const origin = originOf(o.req);
  const url = origin + base + o.path, alt = (l: L) => `${base}${o.path}${o.path.includes("?") ? "&" : "?"}lang=${l}`;
  const og = o.ogImage || `${origin}${base}/static/og.jpg`;
  const tick = (o.ticker || []).length
    ? `<div class="ticker" role="marquee"><b>${t("breaking", lang)}</b><div class="tr">${o.ticker!.map((a) => `<a href="${base}/a/${a.id}">${esc(a.title)}</a>`).join("")}</div></div>` : "";
  const cats = Object.keys(CATS).map((c) => `<a href="${base}/c/${c}"${o.active === c ? ' class="on"' : ""}>${catName(c, lang)}</a>`).join("");
  return `<!doctype html><html lang="${lang}" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(o.title)}</title><meta name="description" content="${esc(o.desc)}"><link rel="canonical" href="${esc(url)}">${o.noindex ? '<meta name="robots" content="noindex">' : ""}
<meta property="og:site_name" content="ሚዛን ሚዲያ · Mizan Media"><meta property="og:type" content="${o.type || "website"}"><meta property="og:title" content="${esc(o.title)}"><meta property="og:description" content="${esc(o.desc)}">
<meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${esc(og)}"><meta property="og:locale" content="${lang === "en" ? "en_US" : "am_ET"}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(o.title)}"><meta name="twitter:description" content="${esc(o.desc)}"><meta name="twitter:image" content="${esc(og)}">
<meta name="theme-color" content="#071426"><link rel="icon" href="${base}/static/favicon.png"><link rel="apple-touch-icon" href="${base}/static/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Noto+Sans+Ethiopic:wght@400;600;800&family=Inter:wght@400;600;800&display=swap" rel="stylesheet">
<script nonce="${nonce}">try{var th=localStorage.getItem("mm_theme");if(th)document.documentElement.dataset.theme=th}catch(e){}</script>
${o.jsonld ? `<script type="application/ld+json">${JSON.stringify(o.jsonld).replace(/</g, "\\u003c")}</script>` : ""}<style>${CSS}</style></head><body>
${tick}<header class="top"><div class="wrap bar"><button class="menu" id="mbtn" aria-label="${t("menu", lang)}" aria-expanded="false">☰</button>
<a class="brand" href="${base}/"><img src="${base}/static/logo.png" alt="ሚዛን ሚዲያ" width="42" height="42"><span>ሚዛን ሚዲያ<small>MIZAN MEDIA</small></span></a><span class="sp"></span>
<div class="hb"><span class="lang"><a href="${alt("am")}"${lang === "am" ? ' class="on"' : ""}>አማ</a><a href="${alt("en")}"${lang === "en" ? ' class="on"' : ""}>EN</a></span>
<button class="pill" id="theme" title="${t("readMode", lang)}" aria-label="${t("readMode", lang)}">◐</button>
<a class="pill gold" href="${LINKS.reward}" target="_blank" rel="noopener">🎁 ${t("reward", lang)}</a><a class="pill" href="${base}/#advertise">${t("advertise", lang)}</a></div></div>
<nav class="cats" id="cats"><div class="wrap"><a href="${base}/"${o.active === "home" ? ' class="on"' : ""}>${t("home", lang)}</a>${cats}<a href="${base}/#advertise">${t("advertise", lang)}</a></div></nav></header>
<main><div class="wrap">${o.body}</div></main>
<footer class="ft"><div class="wrap row"><div><b style="color:var(--gold)">ሚዛን ሚዲያ · Mizan Media</b><br>${t("motto", lang)}<br>© ${new Date().getFullYear()} · ${t("rights", lang)}</div>
<div><a href="${base}/about">${t("about", lang)}</a> · <a href="${base}/editorial">${t("editorial", lang)}</a> · <a href="${base}/privacy">${t("privacy", lang)}</a> · <a href="${base}/contact">${t("contact", lang)}</a><br>
<a href="${LINKS.youtube}" target="_blank" rel="noopener">YouTube</a> · <a href="${LINKS.tiktok}" target="_blank" rel="noopener">TikTok</a> · <a href="${LINKS.telegram}" target="_blank" rel="noopener">Telegram</a> · <a href="${LINKS.facebook}" target="_blank" rel="noopener">Facebook</a> · <a href="mailto:contact@mmizanmedia.com">Email</a></div></div></footer>
<script nonce="${nonce}">(function(){var d=document,b=d.getElementById("mbtn"),c=d.getElementById("cats");b.addEventListener("click",function(){var o=c.classList.toggle("open");b.setAttribute("aria-expanded",o)});
d.getElementById("theme").addEventListener("click",function(){var h=d.documentElement,n=h.dataset.theme==="light"?"dark":"light";h.dataset.theme=n;try{localStorage.setItem("mm_theme",n)}catch(e){}});
try{document.cookie="ml=${lang};path=/;max-age=31536000;samesite=lax"}catch(e){}
var cp=d.getElementById("copy");if(cp)cp.addEventListener("click",function(){var u=cp.getAttribute("data-u");(navigator.clipboard?navigator.clipboard.writeText(u):Promise.reject()).then(function(){cp.textContent=cp.getAttribute("data-ok")},function(){prompt("",u)})});})();</script>
</body></html>`;
}
const cardHtml = (a: Art, base: string, lang: L) => `<a class="card" href="${base}/a/${a.id}"><div class="im"><img src="${cardImg(a, base)}" alt="" loading="lazy"></div><div class="tx">
<span class="chip"><i style="background:${CATS[a.category]?.dot || "#D4AF37"}"></i>${catName(a.category, lang)}</span><h3>${a.breaking ? `<span class="bk">${t("breaking", lang)}</span>` : ""}${esc(a.title)}</h3>
${a.summary ? `<p>${esc(a.summary)}</p>` : ""}<div class="meta">${ago(a.published_at, lang)}${a.source_name ? ` · ${esc(a.source_name)}` : ""}</div></div></a>`;

function homeExtras(base: string, lang: L) {
  return `<section class="band" id="watch"><div class="split"><div class="shot"><img src="${base}/static/studio.jpg" alt="የሚዛን ሚዲያ የዜና ስቱዲዮ" loading="lazy"></div><div>
<div class="kick">የዜና ስቱዲዮ · Our studio</div><h2 style="margin:6px 0">እንደ ቴሌቪዥን፣ በስልክዎ</h2><p class="en">TV-style news, built for TikTok, YouTube Shorts, Instagram Reels and Facebook.</p>
<ul class="pts"><li>ሰበር ዜናና የቀጥታ ርዕሶች ከአጭር፣ ግልጽ ማብራሪያ ጋር<br><span class="en">Breaking news with short, clear context</span></li><li>ምንጭ ያለው፣ ሚዛናዊ መረጃ — የተረጋገጠውን ብቻ<br><span class="en">Sourced, balanced reporting — only what's confirmed</span></li><li>ባለሁለት አቅራቢ የዜና ዴስክና ውይይት<br><span class="en">Two-anchor news desk and discussion</span></li></ul>
<a class="btn" href="${LINKS.youtube}" target="_blank" rel="noopener">${t("watch", lang)}</a></div></div></section>
<section class="band" id="follow"><div class="kick">${t("follow", lang)}</div><h2 style="margin:6px 0 12px">ሚዛን ሚዲያን በ4ቱም መድረኮች ይከተሉ</h2><div class="socials">
<a class="btn ghost" href="${LINKS.youtube}" target="_blank" rel="noopener">▶ YouTube · @MMizanMediaTV</a><a class="btn ghost" href="${LINKS.tiktok}" target="_blank" rel="noopener">♪ TikTok · @.mizanmedia</a>
<a class="btn ghost" href="${LINKS.telegram}" target="_blank" rel="noopener">✈ Telegram · @mmizanmediatv</a><a class="btn ghost" href="${LINKS.facebook}" target="_blank" rel="noopener">f Facebook · ሚዛን ሚዲያ</a>
<a class="btn ghost" href="mailto:contact@mmizanmedia.com">✉ contact@mmizanmedia.com</a></div></section>
<section class="band" id="advertise"><div class="kick">ማስታወቂያ · Advertise with us</div><h2 style="margin:6px 0">ንግድዎን በሚዛን ሚዲያ ያስተዋውቁ</h2><p class="en">Reach an Amharic-speaking audience across TikTok, YouTube, Instagram and Facebook.</p>
<div class="ads"><div><b>በመሃል የሚገባ ማስታወቂያ</b><br><span class="en">3–5 s mid-roll spot inside the newscast</span></div><div><b>የስፖንሰር ካርድ</b><br><span class="en">Sponsor card shown during the video</span></div><div><b>በ4 መድረኮች</b><br><span class="en">One ad, four platforms</span></div></div>
<div class="socials"><a class="btn" href="mailto:media@mmizanmedia.com?subject=%E1%88%9B%E1%88%B5%E1%89%B3%E1%8B%88%E1%89%82%E1%8B%AB%20%2F%20Advertising">✉ media@mmizanmedia.com</a><a class="btn ghost" href="mailto:contact@mmizanmedia.com">contact@mmizanmedia.com</a></div></section>`;
}

// trust pages (Amharic / English)
const PAGES: Record<string, { am: string; en: string }> = {
  about: {
    am: `<h1>ስለ ሚዛን ሚዲያ</h1><p>ሚዛን ሚዲያ ወቅታዊ ዜና፣ ትንታኔና አስተያየት በአማርኛና በእንግሊዝኛ የሚያቀርብ የዲጂታል ሚዲያ ነው። ዜናዎቻችንን በዚህ ድረ-ገጽ፣ በዩቲዩብ፣ በቲክቶክ፣ በቴሌግራምና በፌስቡክ እናደርሳለን።</p><h2>መሪ ቃላችን</h2><p>እውነት • ፍትህ • ሚዛናዊ መረጃ። የተረጋገጠውን ብቻ፣ ምንጩን ጠቅሰን፣ በሚዛናዊነት እናቀርባለን።</p><h2>ምን እናቀርባለን</h2><ul><li>ሰበር ዜናና የዕለት ዜናዎች</li><li>ፖለቲካ፣ ኢኮኖሚ፣ ስፖርት፣ ቴክኖሎጂና ማኅበራዊ ጉዳዮች</li><li>በቴሌቪዥን የዜና ስቱዲዮ ቅርጽ የተዘጋጁ የቪዲዮ ዘገባዎች</li></ul><h2>ያግኙን</h2><p>contact@mmizanmedia.com · ለማስታወቂያ፦ media@mmizanmedia.com</p>`,
    en: `<h1>About Mizan Media</h1><p>Mizan Media is a digital news outlet publishing timely news, analysis and commentary in Amharic and English — on this website and on YouTube, TikTok, Telegram and Facebook.</p><h2>Our motto</h2><p>Truth • Justice • Balanced News. We publish what is confirmed, name our sources and present stories fairly.</p><h2>What we cover</h2><ul><li>Breaking and daily news</li><li>Politics, economy, sport, technology and society</li><li>Video reports produced in a TV news-studio format</li></ul><h2>Contact</h2><p>contact@mmizanmedia.com · Advertising: media@mmizanmedia.com</p>`,
  },
  editorial: {
    am: `<h1>የአርትዖት መመሪያ</h1><h2>1. ትክክለኛነት</h2><p>የምናትመው በታማኝ ምንጭ የተረጋገጠውን መረጃ ብቻ ነው። ቁጥሮች፣ ስሞች፣ ቀናትና ጥቅሶች ከምንጩ ጋር ይመሳከራሉ።</p><h2>2. ምንጭ መጥቀስ</h2><p>እያንዳንዱ ዘገባ ምንጩን በግልጽ ይጠቅሳል (ለምሳሌ «ምንጭ፦ ኢዜአ»)። የሌሎች ሚዲያዎችን ዘገባ ስንጠቅስ ስማቸውን እንገልጻለን።</p><h2>3. ሚዛናዊነት</h2><p>በአከራካሪ ጉዳዮች ላይ የተለያዩ ወገኖችን አቋም እናቀርባለን፤ ዜናን ከአስተያየት እንለያለን።</p><h2>4. የሰው ማረጋገጫ</h2><p>በስቱዲዮችን የሚዘጋጁ ረቂቆች (በAI እገዛ የተዘጋጁትን ጨምሮ) በአርታኢ ሳይታዩና ሳይጸድቁ አይታተሙም።</p><h2>5. እርማት</h2><p>ስህተት ካገኘን በፍጥነት እናርማለን። ስህተት ካዩ በcontact@mmizanmedia.com ያሳውቁን።</p><h2>6. ማስታወቂያ</h2><p>ማስታወቂያና የስፖንሰር ይዘት ከዜና ተለይቶ በግልጽ ምልክት ይደረግበታል።</p>`,
    en: `<h1>Editorial guidelines</h1><h2>1. Accuracy</h2><p>We publish only information confirmed by a reliable source. Numbers, names, dates and quotes are checked against the source.</p><h2>2. Attribution</h2><p>Every story clearly names its source (e.g. "Source: ENA"). When we cite other outlets, we name them.</p><h2>3. Balance</h2><p>On contested issues we present the positions of the different sides, and we keep news separate from opinion.</p><h2>4. Human review</h2><p>Drafts prepared in our studios (including AI-assisted drafts) are never published without an editor's review and approval.</p><h2>5. Corrections</h2><p>When we find an error we correct it promptly. If you spot one, tell us at contact@mmizanmedia.com.</p><h2>6. Advertising</h2><p>Advertising and sponsored content are clearly labelled and kept separate from news.</p>`,
  },
  privacy: {
    am: `<h1>የግላዊነት ፖሊሲ</h1><p>ይህ ፖሊሲ mmizanmedia.com ድረ-ገጽን ሲጎበኙ የሚመለከተውን ይገልጻል።</p><h2>የምንሰበስበው</h2><ul><li>ዜናዎችን ለማንበብ ምንም ምዝገባ ወይም የግል መረጃ አያስፈልግም።</li><li>የአንድ ዜና የንባብ ብዛት በቁጥር ብቻ ይቆጠራል፤ ማንነትዎ አይመዘገብም።</li><li>የመረጡት ቋንቋና የንባብ ቀለም በአሳሽዎ (cookie/localStorage) ብቻ ይቀመጣል።</li></ul><h2>የውጭ አገልግሎቶች</h2><p>በዜናዎች ውስጥ የሚጫወቱ የዩቲዩብ ወይም የቲክቶክ ቪዲዮዎችና የጎግል ፊደላት (fonts) የራሳቸው የግላዊነት ፖሊሲ አላቸው።</p><h2>ሚዛን ሪዋርድ</h2><p>የሚዛን ሪዋርድ ምዝገባ በራሱ ገጽ (reward.mmizanmedia.com) ላይ የተለየ የግላዊነት ማስታወሻ አለው።</p><h2>ያግኙን</h2><p>ጥያቄ ካለዎት፦ contact@mmizanmedia.com</p>`,
    en: `<h1>Privacy policy</h1><p>This policy covers visits to mmizanmedia.com.</p><h2>What we collect</h2><ul><li>No registration or personal information is needed to read our news.</li><li>Story views are counted as a number only; your identity is not recorded.</li><li>Your chosen language and reading mode are stored only in your browser (cookie/localStorage).</li></ul><h2>Third-party services</h2><p>YouTube or TikTok videos embedded in stories and Google Fonts have their own privacy policies.</p><h2>Mizan Reward</h2><p>Mizan Reward registration has its own privacy notice on its page (reward.mmizanmedia.com).</p><h2>Contact</h2><p>Questions: contact@mmizanmedia.com</p>`,
  },
  contact: {
    am: `<h1>ያግኙን</h1><p>ለአስተያየት፣ ለዜና ጥቆማ ወይም ለእርማት፦ <a href="mailto:contact@mmizanmedia.com"><b>contact@mmizanmedia.com</b></a></p><p>ለማስታወቂያና ለስፖንሰርሺፕ፦ <a href="mailto:media@mmizanmedia.com"><b>media@mmizanmedia.com</b></a></p><h2>በማኅበራዊ ሚዲያ</h2><ul><li><a href="${LINKS.youtube}">YouTube · @MMizanMediaTV</a></li><li><a href="${LINKS.tiktok}">TikTok · @.mizanmedia</a></li><li><a href="${LINKS.telegram}">Telegram · @mmizanmediatv</a></li><li><a href="${LINKS.facebook}">Facebook · ሚዛን ሚዲያ / Mizan Media</a></li></ul><p class="en">ሚዛን ሚዲያ በስሙ ገንዘብ ወይም የባንክ መረጃ ፈጽሞ አይጠይቅም።</p>`,
    en: `<h1>Contact us</h1><p>Feedback, news tips or corrections: <a href="mailto:contact@mmizanmedia.com"><b>contact@mmizanmedia.com</b></a></p><p>Advertising and sponsorship: <a href="mailto:media@mmizanmedia.com"><b>media@mmizanmedia.com</b></a></p><h2>Social media</h2><ul><li><a href="${LINKS.youtube}">YouTube · @MMizanMediaTV</a></li><li><a href="${LINKS.tiktok}">TikTok · @.mizanmedia</a></li><li><a href="${LINKS.telegram}">Telegram · @mmizanmediatv</a></li><li><a href="${LINKS.facebook}">Facebook · Mizan Media</a></li></ul><p class="en">Mizan Media never asks for money or bank details in its name.</p>`,
  },
};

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
  R.get("/robots.txt", (req, res) => { res.type("text").send(`User-agent: *\nAllow: /\nDisallow: ${base(req)}/admin\nSitemap: ${originOf(req)}${base(req)}/sitemap.xml\n`); });
  R.get("/sitemap.xml", wrap(async (req, res) => {
    const o = originOf(req) + base(req); const rows = dbOk ? await q("SELECT id, updated_at FROM site_articles WHERE status='published' ORDER BY published_at DESC LIMIT 2000") : [];
    const urls = ["/", ...Object.keys(CATS).map((c) => `/c/${c}`), "/about", "/editorial", "/privacy", "/contact"].map((p) => `<url><loc>${o}${p}</loc></url>`)
      .concat(rows.map((r) => `<url><loc>${o}/a/${r.id}</loc><lastmod>${new Date(r.updated_at).toISOString()}</lastmod></url>`));
    res.type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join("")}</urlset>`);
  }));

  R.get("/", sec, wrap(async (req, res) => {
    const lang = langOf(req), b = base(req);
    const all = await published(lang, { limit: 40 });
    const feat = all.find((a) => a.featured) || all[0];
    const rest = all.filter((a) => a !== feat);
    const top = feat ? `<div class="top-grid"><a class="feat" href="${b}/a/${feat.id}"><div class="im"><img src="${cardImg(feat, b)}" alt=""></div><div class="tx">
<span class="kick">${t("featured", lang)}</span> · <span class="chip"><i style="background:${CATS[feat.category]?.dot}"></i>${catName(feat.category, lang)}</span>
<h1>${feat.breaking ? `<span class="bk">${t("breaking", lang)}</span>` : ""}${esc(feat.title)}</h1>${feat.summary ? `<p>${esc(feat.summary)}</p>` : ""}<div class="meta">${ago(feat.published_at, lang)}${feat.source_name ? ` · ${t("source", lang)}፦ ${esc(feat.source_name)}` : ""}</div></div></a>
<div><div class="h2" style="margin-top:0">${t("latest", lang)}</div><div class="list">${rest.slice(0, 7).map((a) => `<a href="${b}/a/${a.id}"><span class="chip"><i style="background:${CATS[a.category]?.dot}"></i>${catName(a.category, lang)}</span><b>${esc(a.title)}</b><span class="meta">${ago(a.published_at, lang)}</span></a>`).join("") || `<p class="meta">—</p>`}</div></div></div>
${rest.length > 7 ? `<div class="h2">${t("more", lang)}</div><div class="grid">${rest.slice(7, 31).map((a) => cardHtml(a, b, lang)).join("")}</div>` : ""}`
      : `<div class="empty"><span class="live"><i></i>LIVE</span><h1 style="margin:10px 0 6px;color:var(--gold)">ሚዛን ሚዲያ · Mizan Media</h1><p>${t("motto", lang)}</p><p>${t("emptyHome", lang)}</p></div>`;
    html(res, shell({ req, base: b, lang, nonce: nonceOf(res), path: "/", active: "home", ticker: await ticker(lang),
      title: lang === "en" ? "Mizan Media — News, analysis and commentary" : "ሚዛን ሚዲያ · Mizan Media — ዜና፣ ትንታኔና አስተያየት",
      desc: lang === "en" ? "Mizan Media: timely, balanced news in Amharic and English — Truth • Justice • Balanced News." : "ሚዛን ሚዲያ — ወቅታዊ፣ ምንጩ የተጠቀሰና ሚዛናዊ ዜና፣ ትንታኔና አስተያየት በአማርኛ።",
      jsonld: { "@context": "https://schema.org", "@type": "NewsMediaOrganization", name: "ሚዛን ሚዲያ · Mizan Media", url: originOf(req) + b + "/", logo: originOf(req) + b + "/static/logo.png", sameAs: [LINKS.youtube, LINKS.tiktok, LINKS.telegram, LINKS.facebook] },
      body: top + homeExtras(b, lang) }));
  }));

  R.get("/c/:cat", sec, wrap(async (req, res) => {
    const lang = langOf(req), b = base(req), cat = String(req.params.cat);
    if (!CATS[cat]) return notFound(req, res);
    const list = await published(lang, { cat, limit: 60 });
    html(res, shell({ req, base: b, lang, nonce: nonceOf(res), path: `/c/${cat}`, active: cat, ticker: await ticker(lang),
      title: `${catName(cat, lang)} · ሚዛን ሚዲያ`, desc: `${catName(cat, lang)} — ሚዛን ሚዲያ · Mizan Media`,
      body: `<div class="crumb"><a href="${b}/">${t("home", lang)}</a> › ${catName(cat, lang)}</div><div class="h2" style="margin-top:4px">${catName(cat, lang)}</div>
${list.length ? `<div class="grid">${list.map((a) => cardHtml(a, b, lang)).join("")}</div>` : `<div class="empty">${t("empty", lang)}</div>`}` }));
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
    html(res, shell({ req, base: b, lang, nonce: nonceOf(res), path: `/a/${a.id}`, active: a.category, ticker: await ticker(lang), type: "article", ogImage,
      title: `${a.title} · ሚዛን ሚዲያ`, desc,
      jsonld: { "@context": "https://schema.org", "@type": "NewsArticle", headline: a.title.slice(0, 110), description: desc, image: [ogImage], datePublished: a.published_at, dateModified: a.updated_at, inLanguage: lang, mainEntityOfPage: url,
        author: { "@type": "Organization", name: "ሚዛን ሚዲያ · Mizan Media" }, publisher: { "@type": "Organization", name: "ሚዛን ሚዲያ · Mizan Media", logo: { "@type": "ImageObject", url: `${origin}${b}/static/logo.png` } } },
      body: `<article class="story"><div class="crumb"><a href="${b}/">${t("home", lang)}</a> › <a href="${b}/c/news">${t("news", lang)}</a> › <a href="${b}/c/${a.category}">${catName(a.category, lang)}</a></div>
<span class="chip"><i style="background:${CATS[a.category]?.dot}"></i>${catName(a.category, lang)}</span>${a.breaking ? ` <span class="bk">${t("breaking", lang)}</span>` : ""}
<h1>${esc(a.title)}</h1>${a.summary ? `<p class="lede">${esc(a.summary)}</p>` : ""}
<div class="byline"><span>🗓 ${t("published", lang)}፦ ${esc(dates(a.published_at, lang))}</span><span>👁 ${a.views.toLocaleString("en-US")} ${t("views", lang)}</span>${a.source_name ? `<span>📰 ${t("source", lang)}፦ ${esc(a.source_name)}</span>` : ""}</div>
${media}${photo}<div class="body">${paras}</div>
${a.source_name || a.source_url ? `<div class="src"><b>${t("source", lang)}፦</b> ${a.source_url ? `<a href="${esc(a.source_url)}" target="_blank" rel="noopener nofollow" style="color:var(--cyan)">${esc(a.source_name || a.source_url)}</a>` : esc(a.source_name)}</div>` : ""}
<div class="share"><span class="meta" style="margin:0;align-self:center">${t("share", lang)}፦</span><a href="https://www.facebook.com/sharer/sharer.php?u=${enc}" target="_blank" rel="noopener">Facebook</a><a href="https://t.me/share/url?url=${enc}&text=${encT}" target="_blank" rel="noopener">Telegram</a><a href="https://wa.me/?text=${encT}%20${enc}" target="_blank" rel="noopener">WhatsApp</a><button id="copy" data-u="${esc(url)}" data-ok="${t("copied", lang)}">${t("copy", lang)}</button></div></article>
${rel.length + more.length ? `<div class="h2">${t("related", lang)}</div><div class="grid">${rel.concat(more).map((x) => cardHtml(x, b, lang)).join("")}</div>` : ""}` }));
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
<div id="app" class="hide"><div class="row" style="margin-top:14px"><button class="btn small" id="new">+ አዲስ ዜና</button><select id="flt" style="width:auto"><option value="">ሁሉም</option><option value="draft">ረቂቆች (Draft)</option><option value="published">የታተሙ</option></select><span class="meta" id="cnt"></span></div>
<div id="ed" class="it hide"><b id="edt">ዜና አስተካክል</b><input type="hidden" id="f_id"><label>ርዕስ</label><input id="f_title" maxlength="220"><div class="f2"><div><label>ምድብ</label><select id="f_cat"></select></div><div><label>ቋንቋ</label><select id="f_lang"><option value="am">አማርኛ (AM)</option><option value="en">English (EN)</option></select></div></div>
<label>አጭር ማጠቃለያ</label><textarea id="f_sum" style="min-height:70px" maxlength="600"></textarea><label>ሙሉ ጽሑፍ (በየአንቀጹ አዲስ መስመር)</label><textarea id="f_body" style="min-height:220px"></textarea>
<div class="f2"><div><label>የምንጭ ስም (ለምሳሌ ኢዜአ)</label><input id="f_src" maxlength="120"></div><div><label>የምንጭ ሊንክ (አማራጭ)</label><input id="f_srcu" placeholder="https://"></div></div>
<label>የቪዲዮ ሊንክ (YouTube / TikTok / .mp4 — አማራጭ)</label><input id="f_vid" placeholder="https://"><label>ፎቶ</label><div class="row"><input type="file" id="f_file" accept="image/jpeg,image/png,image/webp" style="width:auto"><span class="meta" id="f_img"></span><label style="margin:0"><input type="checkbox" id="f_card" style="width:auto"> የስቱዲዮ ካርድ ተጠቀም</label></div>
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
function edit(a){a=a||{lang:"am",category:"news"};IMG=a.image_id||null;$("ed").classList.remove("hide");$("edt").textContent=a.id?"ዜና አስተካክል #"+a.id:"አዲስ ዜና";$("f_id").value=a.id||"";$("f_title").value=a.title||"";$("f_cat").value=a.category||"news";$("f_lang").value=a.lang||"am";$("f_sum").value=a.summary||"";$("f_body").value=a.body||"";
$("f_src").value=a.source_name||"";$("f_srcu").value=a.source_url||"";$("f_vid").value=a.video_url||"";$("f_card").checked=!!a.studio_card;$("f_feat").checked=!!a.featured;$("f_brk").checked=!!a.breaking;$("f_img").textContent=IMG?"ፎቶ #"+IMG+" ተያይዟል":"";$("f_file").value="";$("emsg").textContent="";window.scrollTo(0,0)}
function save(st){var b={id:$("f_id").value||undefined,title:$("f_title").value,category:$("f_cat").value,lang:$("f_lang").value,summary:$("f_sum").value,body:$("f_body").value,source_name:$("f_src").value,source_url:$("f_srcu").value,video_url:$("f_vid").value,image_id:IMG,studio_card:$("f_card").checked,featured:$("f_feat").checked,breaking:$("f_brk").checked,status:st};
if(st==="published"&&!confirm("ይህ ዜና በድረ-ገጹ ላይ ይታተም?"))return;call("/api/save",b).then(function(){$("ed").classList.add("hide");load()}).catch(function(x){$("emsg").textContent=x.message})}
$("f_file").onchange=function(){var f=this.files[0];if(!f)return;$("f_img").textContent="በመጫን ላይ…";call("/api/image",f,true,f.type).then(function(j){IMG=j.id;$("f_img").textContent="ፎቶ #"+j.id+" ተያይዟል"}).catch(function(x){$("f_img").textContent=x.message})};
$("go").onclick=function(){call("/login",{password:$("pw").value}).then(function(){$("pw").value="";load()}).catch(function(x){$("lerr").textContent=x.message})};$("pw").onkeydown=function(e){if(e.key==="Enter")$("go").click()};
$("out").onclick=function(){call("/logout",{}).then(function(){show(false)})};$("new").onclick=function(){edit()};$("flt").onchange=render;$("s_draft").onclick=function(){save("draft")};$("s_pub").onclick=function(){save("published")};$("s_x").onclick=function(){$("ed").classList.add("hide")};
${configured ? "load();" : ""}})();</script></body></html>`;
}
