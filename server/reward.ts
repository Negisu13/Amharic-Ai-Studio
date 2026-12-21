// "Mizan Reward / ሚዛን ሪዋርድ" — standalone giveaway module: public registration page (/reward), ticket numbers,
// registration closed by the admin once all 4 platforms reach 100,000 followers, a provably-fair live draw (1st, 2nd, 3rd prize) and a hidden admin dashboard.
// Own database (reward.db), own routes, own security headers. It does not use or change the Amharic page, the English
// page or Mizan Desk. Admin data is served outside /api so it never appears in the request log.
import type { Express, Request, Response, NextFunction } from "express";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import Database from "better-sqlite3";

type Ctx = { fail: (res: any, e: unknown) => void };
const DATA_DIR = process.env.DATA_DIR || ".";
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, "reward.db"));
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS participants (
  ticket_number INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL, phone_number TEXT NOT NULL UNIQUE, gender TEXT, age_group TEXT, location TEXT,
  profile_url TEXT NOT NULL UNIQUE, timestamp TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  is_winner INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', ip_hash TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS lottery_state (
  id INTEGER PRIMARY KEY CHECK (id = 1), target_count INTEGER NOT NULL DEFAULT 300, lottery_drawn INTEGER NOT NULL DEFAULT 0,
  winner_ticket_number INTEGER REFERENCES participants(ticket_number), backup1 INTEGER, backup2 INTEGER,
  registration_open INTEGER NOT NULL DEFAULT 1, frozen_at TEXT, seed TEXT, commitment TEXT, drawn_at TEXT, picks TEXT NOT NULL DEFAULT '[]', list_hash TEXT
);
INSERT OR IGNORE INTO lottery_state(id) VALUES (1);
CREATE TABLE IF NOT EXISTS reward_settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reward_log (seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, action TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '');
CREATE TRIGGER IF NOT EXISTS reward_log_ro_u BEFORE UPDATE ON reward_log BEGIN SELECT RAISE(ABORT, 'append-only'); END;
`);
const now = () => new Date().toISOString();
const J = (s: string, d: any) => { try { return JSON.parse(s); } catch { return d; } };
const rlog = (action: string, notes = "") => db.prepare("INSERT INTO reward_log(at,action,notes) VALUES (?,?,?)").run(now(), action, notes.slice(0, 1000));

const SETTINGS_V = 2; // v2: 3-tier prize, 4-platform draw condition, global eligibility
const DEFAULTS = {
  title: "ሚዛን ሪዋርድ", prize: "180,000 ብር",
  tagline: "ሚዛን ሚዲያን በ4ቱም መድረኮች ይከተሉ፣ ይመዝገቡ፣ የ180,000 ብር (ወይም $1,000) ሽልማት ዕጣ ተሳታፊ ይሁኑ!",
  links: { facebook: "https://www.facebook.com/profile.php?id=61597733850841", tiktok: "https://www.tiktok.com/@.mizanmedia", youtube: "https://www.youtube.com/@MMizanMedia", telegram: "https://t.me/mmizanmediatv" },
  rules: [
    "ማንም ሰው ከየትኛውም የዓለም ክፍል (በኢትዮጵያ ውስጥም ሆነ ከኢትዮጵያ ውጭ) መሳተፍ ይችላል። ዕድሜው 18 ዓመትና ከዚያ በላይ መሆን አለበት።",
    "ሚዛን ሚዲያ ለዚህ ሽልማት ማንኛውንም ዓይነት ገንዘብ፣ ክፍያ ወይም የባንክ ሚስጥር ቁጥር ፈጽሞ አይጠይቅም፣ አይቀበልምም! የተሳታፊዎች ብቸኛ ሥራ 4ቱን መድረኮቻችንን (ፌስቡክ፣ ቲክቶክ፣ ዩቲዩብ እና ቴሌግራም) Follow/Join ማድረግ ብቻ ነው። በሚዛን ሚዲያ ስም ገንዘብ ከሚጠይቁ አጭበርባሪዎች ይጠንቀቁ!",
    "አራቱንም መድረኮች (ፌስቡክ፣ ቲክቶክ፣ ዩቲዩብ እና ቴሌግራም) መከተል (Follow/Join) ግዴታ ነው።",
    "ዕጣው የሚወጣው አራቱም መድረኮች እያንዳንዳቸው 100,000 ተከታይ ሲሞሉ ብቻ ነው። 3ቱ ሞልተው 1ዱ ካልሞላ፣ የቀረው 100,000 እስኪሞላ ድረስ ይጠበቃል። የቀጥታ ስርጭቱ (Live) ቀንና ሰዓት በቴሌግራም ቻናላችን ይገለጻል።",
    "አሸናፊ ሆኖ የተገኘ ሰው አራቱንም መድረኮች Follow እና Join አድርጎ መገኘት አለበት (በስክሪንሾትና በሕጋዊ መታወቂያ ይረጋገጣል)። ይህንን ሳያሟላ ከተገኘ ወይም በ48 ሰዓት ውስጥ ምላሽ ካልሰጠ፣ ሽልማቱ (ብሩ ወይም ዶላሩ) ወደ ሚዛን ሚዲያ ተመላሽ ይሆናል እንጂ ቀጥሎ ለወጣም ሆነ ለሌላ ሰው አይተላለፍም።",
    "አሸናፊዎች የሚገናኙት በሚዛን ሚዲያ ይፋዊ አድራሻ ብቻ ሲሆን፣ ሽልማቱ በኢትዮጵያ ውስጥ ላሉ በባንክ/ቴሌብር፣ ከኢትዮጵያ ውጭ ላሉ ደግሞ በዓለም አቀፍ የገንዘብ ማስተላለፊያ (Bank/Zelle/PayPal/Wise) ይሰጣል።",
    "አንድ ሰው (አንድ የፌስቡክ ፕሮፋይል እና አንድ ስልክ ቁጥር) አንድ ቲኬት ብቻ ያገኛል። ሐሰተኛ መረጃ የሰጠ ይሰረዛል።",
  ],
  privacy: "ያስገቡት መረጃ (ስም፣ ስልክ፣ የፌስቡክ ፕሮፋይል) ለዚህ ዕጣ እና አሸናፊዎችን ለማግኘት ብቻ ይውላል፤ ለሌላ አካል አይሰጥም፤ ዕጣው ከተጠናቀቀ በኋላ ይሰረዛል።",
};
type Settings = typeof DEFAULTS;
const settings = (): Settings => {
  const r = db.prepare("SELECT v FROM reward_settings WHERE k='main'").get() as any; const s: any = r ? J(r.v, {}) : {};
  // settings saved before v2 still carry the old 100,000 ብር / 300-participant texts: keep only title, privacy and links from them
  const base = s.v === SETTINGS_V ? { ...DEFAULTS, ...s } : { ...DEFAULTS, title: s.title || DEFAULTS.title };
  const links: any = { ...DEFAULTS.links }; for (const k of Object.keys(links)) if (s.links?.[k] && /^https:\/\//.test(s.links[k]) && !/^https:\/\/(www\.)?facebook\.com\/?$/.test(s.links[k])) links[k] = s.links[k];
  return { ...base, links };
};
const saveSettings = (s: Settings) => db.prepare("INSERT INTO reward_settings(k,v) VALUES('main',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(JSON.stringify({ ...s, v: SETTINGS_V }));
const forfeits = () => { const r = db.prepare("SELECT v FROM reward_settings WHERE k='forfeits'").get() as any; return (r ? J(r.v, []) : []) as number[]; };
const state = () => db.prepare("SELECT * FROM lottery_state WHERE id=1").get() as any;
const count = () => (db.prepare("SELECT COUNT(*) n FROM participants WHERE status='active'").get() as any).n as number;

// ---------- validation ----------
// letters (Ethiopic, Latin, Arabic…), spaces, dot, apostrophe, hyphen — no digits or symbols
const NAME_RE = new RegExp("^[\\p{L}\\p{M}][\\p{L}\\p{M} .'\u2019-]{1,58}[\\p{L}\\p{M}.]$", "u");
/** Ethiopian numbers (09…/07…/+251…) or any international number written with its country code (+1…, +44…, 00…) → E.164 */
function normPhone(raw: string) {
  let d = String(raw || "").trim().replace(/[^\d+]/g, "");
  const intl = d.startsWith("+") || d.startsWith("00");
  d = d.replace(/^\+/, "").replace(/^00/, "");
  if (/^251[79]\d{8}$/.test(d)) return `+${d}`;
  if (!intl) return /^0?[79]\d{8}$/.test(d) ? `+251${d.replace(/^0/, "")}` : "";
  return /^[1-9]\d{7,14}$/.test(d) && !d.startsWith("251") ? `+${d}` : "";
}
function normProfile(raw: string) {
  const s = String(raw || "").trim();
  let u: URL; try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return ""; }
  if (!/(^|\.)(facebook\.com|fb\.com|fb\.me)$/i.test(u.hostname)) return "";
  const id = u.searchParams.get("id");
  if (/profile\.php$/i.test(u.pathname) && id && /^\d{5,20}$/.test(id)) return `facebook.com/profile.php?id=${id}`;
  const seg = u.pathname.split("/").filter(Boolean);
  if (seg[0] === "share" || seg[0] === "people") return `facebook.com/${seg.join("/").toLowerCase()}`.slice(0, 200);
  const name = (seg[0] || "").toLowerCase();
  return /^[a-z0-9.]{3,80}$/.test(name) && !["home.php", "login", "watch", "groups", "pages", "events"].includes(name) ? `facebook.com/${name}` : "";
}
const clip = (s: any, n: number) => String(s ?? "").replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, n);
const GENDERS = ["ወንድ", "ሴት", "አልተገለጸም"], AGES = ["18-24", "25-34", "35-44", "45-54", "55+"];
function maskPhone(p: string) { const d = p.startsWith("+251") ? p.replace(/^\+251/, "0") : p; return `${d.slice(0, d.startsWith("+") ? 5 : 4)}***${d.slice(-3)}`; }
function maskName(n: string) { const w = n.split(/\s+/).filter(Boolean); return w.length > 1 ? `${w[0]} ${Array.from(w[1])[0]}.` : w[0] || ""; }

// ---------- request protection ----------
const ipOf = (req: Request) => String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
const ipHash = (ip: string) => crypto.createHash("sha256").update(`${ip}|${process.env.REWARD_SECRET || "mizan-reward"}`).digest("hex").slice(0, 16);
const hits = new Map<string, number[]>();
function limited(key: string, max: number, windowMs: number) {
  const t = Date.now(), arr = (hits.get(key) || []).filter((x) => t - x < windowMs); arr.push(t); hits.set(key, arr);
  if (hits.size > 20000) hits.clear();
  return arr.length > max;
}
function headers(nonce: string, extraScript = "") {
  return (_req: Request, res: Response) => {
    res.removeHeader("X-Powered-By");
    res.setHeader("Content-Security-Policy", `default-src 'self'; script-src 'nonce-${nonce}' ${extraScript}; style-src 'self' 'nonce-${nonce}'; style-src-attr 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src https://challenges.cloudflare.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'`);
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    res.setHeader("X-Frame-Options", "DENY"); res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer"); res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    res.setHeader("Cache-Control", "no-store");
  };
}
function sameOrigin(req: Request) {
  const o = String(req.headers.origin || req.headers.referer || "");
  if (!o) return false;
  try { return new URL(o).host === String(req.headers["x-forwarded-host"] || req.headers.host); } catch { return false; }
}
function guard(req: Request, res: Response, next: NextFunction) {
  res.removeHeader("X-Powered-By"); res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && !sameOrigin(req)) return res.status(403).json({ message: "ጥያቄው አልተፈቀደም።" });
  if (limited(`r:${ipOf(req)}`, 10, 60_000)) return res.status(429).json({ message: "በጣም ብዙ ሙከራ — ከአንድ ደቂቃ በኋላ ይሞክሩ።" });
  next();
}

// ---------- admin session (signed HttpOnly cookie), brute-force lock ----------
const SECRET = crypto.createHash("sha256").update(`${process.env.REWARD_SECRET || ""}|${process.env.REWARD_ADMIN_PASSWORD || ""}|reward`).digest();
const sign = (p: string) => crypto.createHmac("sha256", SECRET).update(p).digest("base64url");
const fails = new Map<string, { n: number; until: number }>();
function adminOk(req: Request) {
  const c = String(req.headers.cookie || "").split(/;\s*/).find((x) => x.startsWith("mr_s="));
  if (!c) return false;
  const [p, s] = c.slice(5).split(".");
  if (!p || !s || sign(p) !== s) return false;
  const exp = Number(Buffer.from(p, "base64url").toString()); return exp > Date.now();
}

// ---------- provably-fair draw ----------
/** picks from the frozen ticket list with HMAC-SHA256(seed, "pick-k"); anyone can recompute it once the seed is revealed */
function drawPicks(seedHex: string, tickets: number[], n: number) {
  const left = tickets.slice(), picks: number[] = [];
  for (let k = 0; k < n && left.length; k++) {
    const h = crypto.createHmac("sha256", Buffer.from(seedHex, "hex")).update(`pick-${k}`).digest("hex");
    const i = Number(BigInt(`0x${h}`) % BigInt(left.length));
    picks.push(left.splice(i, 1)[0]);
  }
  return picks;
}
const frozenTickets = () => (db.prepare("SELECT ticket_number FROM participants WHERE status='active' ORDER BY ticket_number").all() as any[]).map((r) => r.ticket_number as number);
function freeze(reason: string) {
  const st = state(); if (st.frozen_at) return;
  const seed = crypto.randomBytes(32).toString("hex"), commitment = crypto.createHash("sha256").update(seed).digest("hex");
  const listHash = crypto.createHash("sha256").update(frozenTickets().join(",")).digest("hex");
  db.prepare("UPDATE lottery_state SET registration_open=0, frozen_at=?, seed=?, commitment=?, list_hash=? WHERE id=1").run(now(), seed, commitment, listHash);
  rlog("registration frozen", `${reason}; commitment ${commitment}`);
  void notifyAdmin(`ሚዛን ሪዋርድ፦ ምዝገባ ተዘግቷል (${count()} ተሳታፊዎች)። ዕጣውን በቀጥታ ስርጭት ማውጣት ይችላሉ።`);
}
async function notifyAdmin(text: string) {
  const tok = process.env.REWARD_TELEGRAM_BOT_TOKEN, chat = process.env.REWARD_TELEGRAM_CHAT_ID;
  if (!tok || !chat) return;
  try { await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: chat, text }), signal: AbortSignal.timeout(10000) }); } catch { /* best effort */ }
}
function publicState() {
  const st = state(), s = settings(), n = count();
  const out: any = { title: s.title, prize: s.prize, tagline: s.tagline, links: s.links, rules: s.rules, privacy: s.privacy, count: n, open: !!st.registration_open && !st.frozen_at, frozen: !!st.frozen_at, commitment: st.commitment || "", drawn: !!st.lottery_drawn };
  if (st.frozen_at) out.list = (db.prepare("SELECT ticket_number, full_name, phone_number FROM participants WHERE status='active' ORDER BY ticket_number").all() as any[]).map((p) => ({ t: p.ticket_number, n: maskName(p.full_name), p: maskPhone(p.phone_number) }));
  if (st.lottery_drawn) {
    const picks = J(st.picks, []) as number[];
    const who = (t: number) => { const p = db.prepare("SELECT full_name, phone_number FROM participants WHERE ticket_number=?").get(t) as any; return p ? { t, n: maskName(p.full_name), p: maskPhone(p.phone_number) } : { t }; };
    const ff = forfeits();
    out.result = { winners: picks.slice(0, 3).map((t, i) => ({ ...who(t), place: i + 1, forfeited: ff.includes(t) })), seed: st.seed, listHash: st.list_hash, drawnAt: st.drawn_at };
  }
  return out;
}

export function registerReward(app: Express, ctx: Ctx) {
  const ADMIN = "/" + String(process.env.REWARD_ADMIN_PATH || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  const adminOn = ADMIN.length >= 13 && !!process.env.REWARD_ADMIN_PASSWORD; // path of 12+ characters, set in Railway
  const TS_SITE = process.env.TURNSTILE_SITE_KEY || "", TS_SECRET = process.env.TURNSTILE_SECRET || "";
  const PUB = [path.resolve(process.cwd(), "dist/public"), path.resolve(process.cwd(), "client/public")].find((d) => fs.existsSync(path.join(d, "reward"))) || "";

  // ----- reward.<domain> host: show only the giveaway (studio pages redirect to /reward) -----
  app.use((req, res, next) => {
    const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").toLowerCase();
    if (!host.startsWith("reward.")) return next();
    const p = req.path;
    if (p === "/reward" || p.startsWith("/reward/") || p.startsWith("/api/") || (adminOn && (p === ADMIN || p.startsWith(ADMIN + "/")))) return next();
    if (req.method === "GET" || req.method === "HEAD") return res.redirect(302, "/reward");
    next();
  });

  // ----- public page -----
  app.get(["/reward", "/reward/"], (req, res) => {
    const nonce = crypto.randomBytes(16).toString("base64");
    headers(nonce, TS_SITE ? "https://challenges.cloudflare.com" : "")(req, res);
    res.type("html").send(publicPage(nonce, TS_SITE));
  });
  app.get("/reward/logo.png", (_req, res) => { res.removeHeader("X-Powered-By"); res.setHeader("Cache-Control", "public, max-age=86400"); res.setHeader("X-Content-Type-Options", "nosniff"); PUB ? res.sendFile(path.join(PUB, "reward", "logo.png")) : res.status(404).end(); });
  app.get("/api/reward/state", guard, (_req, res) => { try { res.json(publicState()); } catch { res.status(500).json({ message: "አገልግሎቱ ለጊዜው አይገኝም።" }); } });
  app.post("/api/reward/register", guard, async (req, res) => {
    try {
      const b = req.body || {};
      if (b.website) return res.status(400).json({ message: "ምዝገባው አልተሳካም።" }); // honeypot (bots fill hidden fields)
      if (TS_SECRET) {
        const v: any = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: new URLSearchParams({ secret: TS_SECRET, response: String(b.ts || ""), remoteip: ipOf(req) }), signal: AbortSignal.timeout(10000) }).then((r) => r.json()).catch(() => ({ success: false }));
        if (!v.success) return res.status(400).json({ message: "የሰው መሆንዎ ማረጋገጫ አልተሳካም — ገጹን አድሰው እንደገና ይሞክሩ።" });
      }
      const name = clip(b.full_name, 60), phone = normPhone(b.phone_number), profile = normProfile(b.profile_url);
      if (!NAME_RE.test(name) || name.split(/\s+/).length < 2) return res.status(400).json({ message: "ሙሉ ስምዎን (ስም እና የአባት ስም) በትክክል ይጻፉ።" });
      if (!phone) return res.status(400).json({ message: "ትክክለኛ ስልክ ቁጥር ያስገቡ — በኢትዮጵያ 09…/07… (ለምሳሌ 0912345678)፣ ከውጭ ሀገር ደግሞ ከአገር ኮድ ጋር (ለምሳሌ +1 480 555 1234)።" });
      if (!profile) return res.status(400).json({ message: "የፌስቡክ ፕሮፋይል ሊንክዎን ያስገቡ (ለምሳሌ facebook.com/your.name)።" });
      if (!(b.c1 && b.c2 && b.c3 && b.c4 && b.c5)) return res.status(400).json({ message: "አምስቱንም ማረጋገጫዎች ምልክት ያድርጉ።" });
      const gender = GENDERS.includes(b.gender) ? b.gender : null, age = AGES.includes(b.age_group) ? b.age_group : null, loc = clip(b.location, 40) || null;
      const result = db.transaction(() => {
        const ex = db.prepare("SELECT ticket_number FROM participants WHERE profile_url=? OR phone_number=?").get(profile, phone) as any;
        if (ex) return { existing: true, ticket: ex.ticket_number };
        const st = state();
        if (!st.registration_open || st.frozen_at) return { closed: true };
        const r = db.prepare("INSERT INTO participants(full_name, phone_number, gender, age_group, location, profile_url, ip_hash) VALUES (?,?,?,?,?,?,?)").run(name, phone, gender, age, loc, profile, ipHash(ipOf(req)));
        return { ticket: Number(r.lastInsertRowid) };
      })();
      if ((result as any).closed) return res.status(409).json({ message: "ምዝገባው ተዘግቷል — ዕጣው በቀጥታ ስርጭት ይወጣል።" });
      res.json({ ticket: (result as any).ticket, existing: !!(result as any).existing, name: maskName(name) });
    } catch { res.status(500).json({ message: "ምዝገባው አልተሳካም — እንደገና ይሞክሩ።" }); }
  });

  if (!adminOn) return; // no admin until REWARD_ADMIN_PATH (12+ characters) and REWARD_ADMIN_PASSWORD are set

  // ----- hidden admin -----
  const A = ADMIN;
  const need = (req: Request, res: Response, next: NextFunction) => {
    res.removeHeader("X-Powered-By"); res.setHeader("Cache-Control", "no-store"); res.setHeader("X-Robots-Tag", "noindex");
    if (!adminOk(req)) return res.status(401).json({ message: "ይግቡ" });
    if (req.method !== "GET" && !sameOrigin(req)) return res.status(403).json({ message: "forbidden" });
    next();
  };
  app.get(A, (req, res) => { const nonce = crypto.randomBytes(16).toString("base64"); headers(nonce)(req, res); res.setHeader("X-Robots-Tag", "noindex"); res.type("html").send(adminPage(nonce, A)); });
  app.post(`${A}/login`, (req, res) => {
    res.removeHeader("X-Powered-By"); res.setHeader("Cache-Control", "no-store");
    const ip = ipOf(req), f = fails.get(ip);
    if (f && f.until > Date.now()) return res.status(429).json({ message: "ብዙ የተሳሳቱ ሙከራዎች — ይህ አድራሻ ለ30 ደቂቃ ተዘግቷል።" });
    if (!sameOrigin(req)) return res.status(403).json({ message: "forbidden" });
    const want = Buffer.from(String(process.env.REWARD_ADMIN_PASSWORD)), got = Buffer.from(String(req.body?.password || ""));
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) {
      const n = (f && f.until < Date.now() && f.n >= 5 ? 0 : f?.n || 0) + 1;
      fails.set(ip, { n, until: n >= 5 ? Date.now() + 30 * 60_000 : 0 });
      rlog("admin sign-in failed", ipHash(ip));
      return res.status(401).json({ message: n >= 5 ? "ብዙ የተሳሳቱ ሙከራዎች — ለ30 ደቂቃ ተዘግቷል።" : "የተሳሳተ የይለፍ ቃል።" });
    }
    fails.delete(ip);
    const p = Buffer.from(String(Date.now() + 12 * 3600_000)).toString("base64url");
    const secure = String(req.headers["x-forwarded-proto"] || "").includes("https") ? "; Secure" : "";
    res.setHeader("Set-Cookie", `mr_s=${p}.${sign(p)}; HttpOnly; SameSite=Strict; Path=${A}; Max-Age=43200${secure}`);
    rlog("admin sign-in", ipHash(ip)); res.json({ ok: true });
  });
  app.post(`${A}/logout`, need, (_req, res) => { res.setHeader("Set-Cookie", `mr_s=; HttpOnly; SameSite=Strict; Path=${A}; Max-Age=0`); res.json({ ok: true }); });
  app.get(`${A}/data`, need, (_req, res) => {
    const rows = db.prepare("SELECT * FROM participants ORDER BY ticket_number").all() as any[];
    const st = state(), by = (k: string) => rows.reduce((m: any, r) => { const v = r[k] || "አልተገለጸም"; m[v] = (m[v] || 0) + 1; return m; }, {});
    const daily = rows.reduce((m: any, r) => { const d = String(r.timestamp).slice(0, 10); m[d] = (m[d] || 0) + 1; return m; }, {});
    res.json({ rows, state: { ...st, seed: st.lottery_drawn ? st.seed : undefined }, settings: settings(), forfeits: forfeits(), stats: { total: rows.filter((r) => r.status === "active").length, gender: by("gender"), age: by("age_group"), location: by("location"), daily } });
  });
  app.get(`${A}/export.csv`, need, (_req, res) => {
    const rows = db.prepare("SELECT * FROM participants ORDER BY ticket_number").all() as any[];
    const esc = (v: any) => `"${String(v ?? "").replace(/"/g, '""').replace(/^[=+\-@]/, "'$&")}"`;
    const csv = "\ufeff" + ["ticket_number,full_name,phone_number,gender,age_group,location,profile_url,timestamp,is_winner,status", ...rows.map((r) => [r.ticket_number, r.full_name, r.phone_number, r.gender, r.age_group, r.location, r.profile_url, r.timestamp, r.is_winner, r.status].map(esc).join(","))].join("\r\n");
    rlog("export csv", `${rows.length} rows`);
    res.setHeader("Content-Type", "text/csv; charset=utf-8"); res.setHeader("Content-Disposition", `attachment; filename="mizan-reward-${now().slice(0, 10)}.csv"`); res.send(csv);
  });
  app.post(`${A}/settings`, need, (req, res) => {
    const b = req.body || {}, s = settings();
    const link = (v: any, d: string) => { const x = clip(v, 200); return !x ? "" : /^https:\/\//i.test(x) ? x : d; };
    const next: Settings = { ...s, title: clip(b.title, 60) || s.title, prize: clip(b.prize, 40) || s.prize, tagline: clip(b.tagline, 200) || s.tagline,
      links: { facebook: link(b.links?.facebook, s.links.facebook), tiktok: link(b.links?.tiktok, s.links.tiktok), telegram: link(b.links?.telegram, s.links.telegram), youtube: link(b.links?.youtube, s.links.youtube) },
      rules: Array.isArray(b.rules) ? b.rules.map((x: any) => clip(x, 300)).filter(Boolean).slice(0, 20) : s.rules, privacy: clip(b.privacy, 600) || s.privacy };
    saveSettings(next);
    const st = state();
    if (!st.frozen_at && Number(b.target) >= 2 && Number(b.target) <= 1_000_000) db.prepare("UPDATE lottery_state SET target_count=? WHERE id=1").run(Math.floor(Number(b.target)));
    if (!st.frozen_at && typeof b.open === "boolean") db.prepare("UPDATE lottery_state SET registration_open=? WHERE id=1").run(b.open ? 1 : 0);
    rlog("settings", `target ${state().target_count} · open ${state().registration_open}`);
    res.json({ ok: true });
  });
  app.post(`${A}/freeze`, need, (_req, res) => { if (count() < 3) return res.status(400).json({ message: "ቢያንስ 3 ተሳታፊዎች ያስፈልጋሉ።" }); freeze("closed by admin (all 4 platforms at 100,000)"); res.json({ ok: true }); });
  app.post(`${A}/participant/:t`, need, (req, res) => {
    const t = Number(req.params.t), st = state();
    if (st.frozen_at) return res.status(409).json({ message: "ምዝገባው ከተዘጋ በኋላ ተሳታፊ መቀየር አይቻልም (ዝርዝሩ ይፋ ሆኗል)።" });
    const status = req.body?.status === "removed" ? "removed" : "active";
    db.prepare("UPDATE participants SET status=? WHERE ticket_number=?").run(status, t); rlog(`participant ${status}`, `#${t} ${clip(req.body?.reason, 200)}`); res.json({ ok: true });
  });
  // live draw: 1st, 2nd and 3rd prize from the frozen list, with the seed committed (hash published) before the draw
  app.post(`${A}/draw`, need, (_req, res) => {
    const st = state();
    if (!st.frozen_at) return res.status(400).json({ message: "መጀመሪያ ምዝገባውን ይዝጉ።" });
    if (st.lottery_drawn) return res.json(publicState());
    const tickets = frozenTickets();
    if (crypto.createHash("sha256").update(tickets.join(",")).digest("hex") !== st.list_hash) return res.status(409).json({ message: "ዝርዝሩ ከተዘጋ በኋላ ተቀይሯል — ዕጣ አይወጣም።" });
    const picks = drawPicks(st.seed, tickets, Math.min(tickets.length, 3)); // 1st, 2nd, 3rd prize — no backups
    db.transaction(() => {
      db.prepare("UPDATE lottery_state SET lottery_drawn=1, drawn_at=?, picks=?, winner_ticket_number=?, backup1=?, backup2=? WHERE id=1").run(now(), JSON.stringify(picks), picks[0], picks[1] ?? null, picks[2] ?? null);
      for (const t of picks) db.prepare("UPDATE participants SET is_winner=1 WHERE ticket_number=?").run(t);
    })();
    rlog("draw", `1st #${picks[0]} · 2nd #${picks[1]} · 3rd #${picks[2]} · seed ${st.seed}`);
    void notifyAdmin(`ሚዛን ሪዋርድ፦ ዕጣው ወጥቷል። 1ኛ ቲኬት #${picks[0]}፣ 2ኛ #${picks[1]}፣ 3ኛ #${picks[2]}።`);
    res.json(publicState());
  });
  // winner not verified (no reply in 48 h / not following all 4 / no ID) → that prize returns to Mizan Media; it is NOT passed on
  app.post(`${A}/disqualify`, need, (req, res) => {
    const st = state(); if (!st.lottery_drawn) return res.status(400).json({ message: "ዕጣው ገና አልወጣም።" });
    const picks = J(st.picks, []) as number[], place = Math.floor(Number(req.body?.place)), t = picks[place - 1];
    if (!(place >= 1 && place <= 3) || !t) return res.status(400).json({ message: "ደረጃውን (1፣ 2 ወይም 3) ይምረጡ።" });
    const ff = forfeits(); if (ff.includes(t)) return res.json({ ok: true });
    db.transaction(() => {
      db.prepare("INSERT INTO reward_settings(k,v) VALUES('forfeits',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(JSON.stringify([...ff, t]));
      db.prepare("UPDATE participants SET is_winner=0 WHERE ticket_number=?").run(t);
    })();
    rlog("prize forfeited", `${place} place #${t} → returned to Mizan Media: ${clip(req.body?.reason, 300)}`); res.json({ ok: true, place, ticket: t });
  });
  app.get(`${A}/log`, need, (_req, res) => res.json({ items: db.prepare("SELECT * FROM reward_log ORDER BY seq DESC LIMIT 300").all() }));
  // end of campaign: erase personal data (keeps the anonymous draw record)
  app.post(`${A}/erase`, need, (req, res) => {
    if (req.body?.confirm !== "ERASE") return res.status(400).json({ message: "ለማረጋገጥ ERASE ብለው ይጻፉ።" });
    const n = count();
    db.transaction(() => {
      db.prepare("DELETE FROM participants").run();
      db.prepare("DELETE FROM sqlite_sequence WHERE name='participants'").run();
      db.prepare("DELETE FROM reward_settings WHERE k='forfeits'").run();
      db.prepare("UPDATE lottery_state SET lottery_drawn=0, winner_ticket_number=NULL, backup1=NULL, backup2=NULL, registration_open=1, frozen_at=NULL, seed=NULL, commitment=NULL, drawn_at=NULL, picks='[]', list_hash=NULL WHERE id=1").run();
    })();
    rlog("campaign erased", `${n} participants removed; new round ready`); res.json({ ok: true });
  });
}

// ====================================================================== pages
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const BASE_CSS = `
*{box-sizing:border-box;margin:0;padding:0}html,body{background:#060d1a;color:#f4efe2;font-family:"Noto Sans Ethiopic","Nyala","Abyssinica SIL",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
a{color:#f3c75b}button{font:inherit;cursor:pointer}
.gold{background:linear-gradient(135deg,#fff1b8,#e0b53a 45%,#9c7417);-webkit-background-clip:text;background-clip:text;color:transparent}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:.5rem;border:0;border-radius:14px;padding:15px 22px;font-weight:800;font-size:17px;color:#1b1406;background:linear-gradient(135deg,#ffe48a,#e0b53a 55%,#b88a1d);box-shadow:0 10px 30px -8px rgba(224,181,58,.55);transition:transform .15s}
.btn:active{transform:scale(.98)}.btn[disabled]{opacity:.45}
.card{background:linear-gradient(180deg,rgba(20,38,72,.92),rgba(9,18,36,.95));border:1px solid rgba(224,181,58,.28);border-radius:20px;padding:18px}
input,select{width:100%;padding:14px;border-radius:12px;border:1px solid rgba(224,181,58,.35);background:#0b1730;color:#fff;font-size:16px}
label{font-size:13px;color:#cfc4a6}.muted{color:#a9a290;font-size:13px}`;

function publicPage(nonce: string, tsSite: string) {
  return `<!doctype html><html lang="am"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>ሚዛን ሪዋርድ · Mizan Reward</title><meta name="theme-color" content="#060d1a"><meta name="robots" content="index,follow">
<link rel="icon" href="/reward/logo.png"><meta property="og:title" content="ሚዛን ሪዋርድ · Mizan Reward"><meta property="og:image" content="/reward/logo.png">
<style nonce="${nonce}">${BASE_CSS}
.wrap{max-width:520px;margin:0 auto;padding:22px 18px 60px}
.hero{text-align:center;padding:18px 0 8px;position:relative}
.hero:before{content:"";position:absolute;inset:-40px -20px auto;height:360px;background:radial-gradient(closest-side,rgba(224,181,58,.22),transparent 70%);z-index:-1}
.logo{width:150px;height:150px;border-radius:50%;box-shadow:0 0 0 3px rgba(224,181,58,.35),0 20px 60px -10px rgba(224,181,58,.45);animation:float 6s ease-in-out infinite}
@keyframes float{50%{transform:translateY(-6px)}}
h1{font-size:34px;margin:14px 0 2px;letter-spacing:.5px}.sub{font-size:13px;letter-spacing:4px;color:#e0b53a;text-transform:uppercase}
.prize{margin:18px 0 0;font-size:44px;font-weight:900;line-height:1.1}.prize small{display:block;font-size:14px;font-weight:700;color:#ddd3b8;margin-top:4px}
.usd{font-size:26px;font-weight:900;margin-top:10px}.usd small{font-size:13px;color:#ddd3b8;font-weight:700}.tag{color:#ddd3b8;font-size:15px;line-height:1.6;margin-top:12px}
.tiers{display:grid;gap:8px;margin-top:12px}.tier{display:flex;align-items:center;gap:12px;padding:12px;border-radius:14px;background:#0b1730;border:1px solid rgba(224,181,58,.25)}
.tier .m{font-size:26px;flex:none}.tier b{font-size:18px}.tier .muted{display:block}.t1{border-color:#e0b53a;background:linear-gradient(135deg,#2a2008,#0b1730)}
.plat{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px}.plat div{padding:10px;border-radius:12px;background:#0b1730;border:1px solid rgba(224,181,58,.2);text-align:center;font-size:13px}.plat b{display:block;font-size:17px}
.warn{margin-top:14px;padding:14px;border-radius:14px;background:linear-gradient(135deg,#3a0d0d,#1a0a0a);border:2px solid #ff5a5a;font-size:14px;line-height:1.6}.warn b{color:#ff9a9a;display:block;font-size:16px;margin-bottom:4px}
.links a.fb{background:#1877F2;border-color:#1877F2}.links a.tt{background:#111;border-color:#333}.links a.yt{background:#e00030;border-color:#e00030}.links a.tg{background:#229ED9;border-color:#229ED9}
.bar{height:12px;border-radius:99px;background:#122444;overflow:hidden;margin:10px 0 6px;border:1px solid rgba(224,181,58,.25)}
.bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#b88a1d,#ffe48a);transition:width 1.2s cubic-bezier(.2,.8,.2,1)}
.row{display:flex;justify-content:space-between;font-size:14px}.steps{display:grid;gap:10px;margin-top:16px}
.step{display:flex;gap:12px;align-items:center}.num{width:30px;height:30px;border-radius:50%;display:grid;place-items:center;background:#e0b53a;color:#1b1406;font-weight:900;flex:none}
.links{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px}.links a{text-align:center;padding:11px;border-radius:12px;border:1px solid rgba(224,181,58,.35);text-decoration:none;color:#f4efe2;font-weight:700;font-size:14px;background:#0b1730}
.ov{position:fixed;inset:0;background:rgba(3,7,15,.86);backdrop-filter:blur(6px);display:none;z-index:9;overflow:auto}.ov.on{display:block;animation:fade .25s}
@keyframes fade{from{opacity:0}}.sheet{max-width:520px;margin:0 auto;min-height:100%;padding:20px 18px 40px;background:#081224}
.x{float:right;background:none;border:0;color:#f4efe2;font-size:28px;line-height:1}.f{display:grid;gap:12px;margin-top:14px}
.chk{display:flex;gap:10px;align-items:flex-start;padding:12px;border-radius:12px;background:#0b1730;border:1px solid rgba(224,181,58,.2)}.chk input{width:22px;height:22px;flex:none;margin-top:2px;accent-color:#e0b53a}
.chk span{font-size:14px;line-height:1.5}.err{color:#ff8a8a;font-size:14px;min-height:20px}.hp{position:absolute;left:-9999px;height:0;overflow:hidden}
.ticket{margin-top:18px;text-align:center;padding:26px 16px;border-radius:22px;background:linear-gradient(135deg,#1c3566,#0b1730);border:2px dashed #e0b53a}
.ticket b{display:block;font-size:56px;margin:6px 0}.list{max-height:340px;overflow:auto;font-size:13px;font-family:ui-monospace,monospace}.list div{padding:6px 0;border-bottom:1px solid rgba(255,255,255,.06)}
.win{font-size:30px;font-weight:900}.rules li{margin:0 0 8px 18px;line-height:1.55;font-size:14px}footer{text-align:center;margin-top:28px}
</style></head><body><div class="wrap">
<section class="hero"><img class="logo" src="/reward/logo.png" alt="Mizan Reward" width="150" height="150">
<h1 class="gold" id="title">ሚዛን ሪዋርድ</h1><div class="sub">Mizan Reward</div>
<div class="prize gold">180,000 ብር<small>ለኢትዮጵያ ውስጥ</small></div><div class="usd gold">$1,000 <small>ለውጭ ሀገር</small></div><p class="tag" id="tagline"></p></section>
<div class="card" style="margin-top:18px"><b>🏆 የሽልማት ደረጃዎች</b><div class="tiers">
<div class="tier t1"><span class="m">🥇</span><div><b class="gold">1ኛ አሸናፊ፦ 100,000 ብር</b><span class="muted">ወይም $555.55</span></div></div>
<div class="tier"><span class="m">🥈</span><div><b>2ኛ አሸናፊ፦ 50,000 ብር</b><span class="muted">ወይም $277.77</span></div></div>
<div class="tier"><span class="m">🥉</span><div><b>3ኛ አሸናፊ፦ 30,000 ብር</b><span class="muted">ወይም $166.68</span></div></div></div>
<div style="margin-top:16px;text-align:center"><button class="btn" id="open" style="width:100%">🎟️ አሁኑኑ ይመዝገቡ</button></div><div class="muted" id="statusline" style="text-align:center;margin-top:8px">ምዝገባ ክፍት ነው</div></div>
<div class="warn"><b>⚠️ ተሳትፎው ሙሉ በሙሉ ነፃ ነው</b>ሚዛን ሚዲያ ለዚህ ሽልማት ማንኛውንም ዓይነት ገንዘብ፣ ክፍያ ወይም የባንክ ሚስጥር ቁጥር ፈጽሞ አይጠይቅም፣ አይቀበልምም! የተሳታፊዎች ብቸኛ ሥራ 4ቱን መድረኮቻችንን (ፌስቡክ፣ ቲክቶክ፣ ዩቲዩብ እና ቴሌግራም) Follow/Join ማድረግ ብቻ ነው። በሚዛን ሚዲያ ስም ገንዘብ ከሚጠይቁ አጭበርባሪዎች ይጠንቀቁ!</div>
<div class="card" style="margin-top:14px"><b>🗓️ ዕጣው የት እና መቼ ይወጣል?</b>
<p style="margin-top:8px;line-height:1.6;font-size:14px"><b class="gold">📍 የት፦</b> በሚዛን ሚዲያ ይፋዊ ገጾች ላይ በቀጥታ ስርጭት (Live) በሁሉም ፊት ይወጣል።</p>
<p style="margin-top:6px;line-height:1.6;font-size:14px"><b class="gold">⏰ መቼ፦</b> ዕጣው የሚወጣው አራቱም የሚዛን ሚዲያ መድረኮች <b class="gold">እያንዳንዳቸው 100,000 ተከታይ</b> ሲሞሉ ብቻ ነው። 3ቱ ሞልተው 1ዱ ካልሞላ፣ የቀረው 100,000 እስኪሞላ ድረስ ይጠበቃል። የቀጥታ ስርጭቱ ቀንና ሰዓት በቴሌግራም ቻናላችን እና በማኅበራዊ ሚዲያ ገጾቻችን ይገለጻል።</p>
<div class="plat"><div><b>ፌስቡክ</b>100,000</div><div><b>ቲክቶክ</b>100,000</div><div><b>ዩቲዩብ</b>100,000</div><div><b>ቴሌግራም</b>100,000</div></div>
<p class="muted" style="margin-top:12px;line-height:1.6">ℹ️ ለማንኛውም መረጃ በማኅበራዊ ሚዲያ ገጾቻችን (ፌስቡክ፣ ቲክቶክ፣ ዩቲዩብ እና ቴሌግራም) እንለጥፋለን — ይከታተሉን።</p></div>
<div class="card" style="margin-top:14px"><b>እንዴት ይሳተፋሉ?</b><div class="steps">
<div class="step"><span class="num">1</span><span>አራቱንም የሚዛን ሚዲያ መድረኮች ይከተሉ (Follow/Join)</span></div><div class="step"><span class="num">2</span><span>ስምዎን እና ስልክዎን ያስገቡ</span></div><div class="step"><span class="num">3</span><span>የዕጣ ቲኬት ቁጥርዎን ይቀበሉ — ዕጣው 4ቱም መድረኮች 100,000 ሲሞሉ በቀጥታ ስርጭት ይወጣል</span></div></div>
<div class="links" id="links"></div></div>
<div class="card" id="resultCard" style="margin-top:14px;display:none"></div>
<div class="card" id="listCard" style="margin-top:14px;display:none"><b>የተሳታፊዎች ዝርዝር</b><p class="muted" style="margin:6px 0">ምዝገባ ተዘግቷል። ዕጣው ፍትሐዊ መሆኑን ለማረጋገጥ ይህ ቁጥር (commitment) ከዕጣው በፊት ይፋ ሆኗል፦ <code id="commit" style="word-break:break-all"></code></p><div class="list" id="list"></div></div>
<div class="card" style="margin-top:14px"><b>ሕጎችና መመሪያዎች</b><ol class="rules" id="rules" style="margin-top:10px"></ol><p class="muted" id="privacy"></p></div>
<footer class="muted">© ሚዛን ሚዲያ · Mizan Media</footer></div>
<div class="ov" id="ov" role="dialog" aria-modal="true"><div class="sheet"><button class="x" id="close" aria-label="ዝጋ">×</button><h2 class="gold">ምዝገባ</h2><p class="muted">ሁሉም መረጃ በሚስጥር ይያዛል።</p>
<form class="f" id="form" autocomplete="on" novalidate>
<div><label>ሙሉ ስም *</label><input name="full_name" maxlength="60" required placeholder="ለምሳሌ አበበ ከበደ" autocomplete="name"></div>
<div><label>ስልክ ቁጥር *</label><input name="phone_number" inputmode="tel" maxlength="22" required placeholder="0912345678 ወይም +1 480 555 1234" autocomplete="tel"><div class="muted" style="margin-top:4px">ከኢትዮጵያ ውጭ ከሆኑ ከአገር ኮድ ጋር ይጻፉ (+1፣ +44፣ +971…)</div></div>
<div><label>የፌስቡክ ፕሮፋይል ሊንክ *</label><input name="profile_url" inputmode="url" maxlength="200" required placeholder="facebook.com/your.name"></div>
<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><div><label>ጾታ</label><select name="gender"><option value="">—</option><option>ወንድ</option><option>ሴት</option><option>አልተገለጸም</option></select></div>
<div><label>የእድሜ ክልል</label><select name="age_group"><option value="">—</option><option>18-24</option><option>25-34</option><option>35-44</option><option>45-54</option><option>55+</option></select></div></div>
<div><label>ከተማ / አካባቢ</label><input name="location" maxlength="40" placeholder="ለምሳሌ አዲስ አበባ"></div>
<div class="hp" aria-hidden="true"><input name="website" tabindex="-1" autocomplete="off"></div>
<label class="chk"><input type="checkbox" name="c1"><span>የፌስቡክ ገጹን መከተሌን አረጋግጣለሁ — <a id="lfb" target="_blank" rel="noopener">ገጹን ይከተሉ</a></span></label>
<label class="chk"><input type="checkbox" name="c2"><span>የቲክቶክ አካውንቱን መከተሌን አረጋግጣለሁ — <a id="ltt" target="_blank" rel="noopener">ቲክቶክ</a></span></label>
<label class="chk"><input type="checkbox" name="c3"><span>የዩቲዩብ ቻናሉን መከተሌን አረጋግጣለሁ — <a id="lyt" target="_blank" rel="noopener">ዩቲዩብ</a></span></label>
<label class="chk"><input type="checkbox" name="c4"><span>የቴሌግራም ቻናሉን መቀላቀሌን አረጋግጣለሁ — <a id="ltg" target="_blank" rel="noopener">ቴሌግራም</a></span></label>
<label class="chk"><input type="checkbox" name="c5"><span>ህጎቹን አንብቤ መስፈርቶቹን ማሟላቴን፣ ዕድሜዬ 18 እና ከዚያ በላይ መሆኑን አረጋግጣለሁ።</span></label>
${tsSite ? `<div class="cf-turnstile" data-sitekey="${esc(tsSite)}" data-theme="dark"></div>` : ""}
<div class="err" id="err"></div><button class="btn" id="submit" type="submit" disabled>ተመዝገብ</button></form><div id="done"></div></div></div>
${tsSite ? `<script nonce="${nonce}" src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>` : ""}
<script nonce="${nonce}">(()=>{const $=i=>document.getElementById(i),f=$("form"),ov=$("ov");let S=null;const t=s=>document.createTextNode(s);
const el=(tag,txt,attrs)=>{const e=document.createElement(tag);if(txt!=null)e.textContent=txt;if(attrs)for(const k in attrs)e.setAttribute(k,attrs[k]);return e};
function render(s){S=s;$("title").textContent=s.title;$("tagline").textContent=s.tagline;
$("statusline").textContent=s.drawn?"ዕጣው ወጥቷል":s.frozen?"ምዝገባ ተዘግቷል — ዕጣው በቀጥታ ስርጭት ይወጣል":s.open?"ምዝገባ ክፍት ነው":"ምዝገባ ለጊዜው ቆሟል";
$("open").disabled=!s.open;const L=$("links");L.textContent="";[["ፌስቡክ","Facebook",s.links.facebook,"fb"],["ቲክቶክ","TikTok",s.links.tiktok,"tt"],["ዩቲዩብ","YouTube",s.links.youtube,"yt"],["ቴሌግራም","Telegram",s.links.telegram,"tg"]].forEach(([n,e,u,c])=>{if(u&&/^https:/.test(u))L.appendChild(el("a",n+" · "+e,{href:u,target:"_blank",rel:"noopener",class:c}))});
const set=(id,u)=>{const a=$(id);if(u&&/^https:/.test(u))a.href=u;else a.removeAttribute("href")};set("lfb",s.links.facebook);set("ltt",s.links.tiktok);set("lyt",s.links.youtube);set("ltg",s.links.telegram);
const R=$("rules");R.textContent="";s.rules.forEach(r=>R.appendChild(el("li",r)));$("privacy").textContent=s.privacy;
if(s.frozen&&s.list){$("listCard").style.display="";$("commit").textContent=s.commitment;const li=$("list");li.textContent="";s.list.forEach(p=>li.appendChild(el("div",(p.p||"")+" | "+p.n+" | ቲኬት #"+String(p.t).padStart(3,"0"))))}
if(s.result){const c=$("resultCard");c.style.display="";c.textContent="";c.appendChild(el("b","🏆 አሸናፊዎች"));const M=["🥇 1ኛ · 100,000 ብር / $555.55","🥈 2ኛ · 50,000 ብር / $277.77","🥉 3ኛ · 30,000 ብር / $166.68"];
s.result.winners.forEach(w=>{const d=el("div",null,{class:"tier"+(w.place===1?" t1":""),style:"margin-top:8px"});d.appendChild(el("div",M[w.place-1],{class:"muted"}));d.appendChild(el("div","ቲኬት #"+String(w.t).padStart(3,"0")+" · "+(w.n||""),{class:"win gold",style:"font-size:22px"}));if(w.forfeited)d.appendChild(el("div","ሽልማቱ ወደ ሚዛን ሚዲያ ተመላሽ ሆኗል (መስፈርቱ አልተሟላም)",{class:"muted"}));const box=el("div");box.appendChild(d.firstChild);while(d.firstChild)box.appendChild(d.firstChild);d.appendChild(box);c.appendChild(d)});
c.appendChild(el("p","ማረጋገጫ፦ seed = "+s.result.seed+" (SHA-256 = commitment)። ምርጫ k = HMAC-SHA256(seed, \\"pick-k\\") mod ቀሪ ቲኬቶች ብዛት።",{class:"muted",style:"word-break:break-all;margin-top:8px"}))}}
async function load(){try{const r=await fetch("/api/reward/state",{credentials:"same-origin"});if(r.ok)render(await r.json())}catch(e){}}
load();setInterval(load,30000);
$("open").onclick=()=>{ov.classList.add("on");document.body.style.overflow="hidden"};$("close").onclick=()=>{ov.classList.remove("on");document.body.style.overflow=""};
const chk=()=>{$("submit").disabled=!["c1","c2","c3","c4","c5"].every(n=>f[n].checked)};f.addEventListener("change",chk);
f.onsubmit=async e=>{e.preventDefault();$("err").textContent="";const b=$("submit");b.disabled=true;b.textContent="በመመዝገብ ላይ…";
const d=Object.fromEntries(new FormData(f).entries());["c1","c2","c3","c4","c5"].forEach(n=>d[n]=f[n].checked);const ts=f.querySelector("[name='cf-turnstile-response']");if(ts)d.ts=ts.value;
try{const r=await fetch("/api/reward/register",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(d),credentials:"same-origin"});const j=await r.json().catch(()=>({}));
if(!r.ok)throw new Error(j.message||"ምዝገባው አልተሳካም");f.style.display="none";const o=$("done");o.textContent="";const k=el("div",null,{class:"ticket"});
k.appendChild(el("div",j.existing?"ቀድመው ተመዝግበዋል — የእርስዎ ቲኬት፦":"እንኳን ደስ አለዎት "+(j.name||"")+"! የእርስዎ የዕጣ ቲኬት ቁጥር፦"));k.appendChild(el("b","#"+String(j.ticket).padStart(3,"0"),{class:"gold"}));
k.appendChild(el("div","ይህንን ገጽ በስክሪንሾት ያስቀምጡ። አራቱም መድረኮች 100,000 ተከታይ ሲሞሉ ዕጣው በቀጥታ ስርጭት ይወጣል፤ ቀኑ በቴሌግራም ይገለጻል።",{class:"muted"}));o.appendChild(k);load()}
catch(err){$("err").textContent=err.message;b.textContent="ተመዝገብ";chk()}}})();</script></body></html>`;
}

function adminPage(nonce: string, A: string) {
  return `<!doctype html><html lang="am"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>·</title>
<style nonce="${nonce}">${BASE_CSS}
.wrap{max-width:1100px;margin:0 auto;padding:16px}.grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(240px,1fr))}
.k{font-size:34px;font-weight:900}table{width:100%;border-collapse:collapse;font-size:13px}td,th{padding:7px;border-bottom:1px solid rgba(255,255,255,.08);text-align:left}
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0}.tabs button{padding:9px 14px;border-radius:99px;border:1px solid rgba(224,181,58,.4);background:#0b1730;color:#f4efe2}.tabs button.on{background:#e0b53a;color:#1b1406;font-weight:800}
.hide{display:none}.small{padding:8px 12px;font-size:14px;border-radius:10px}.danger{background:#7a1d1d;color:#fff;box-shadow:none}textarea{width:100%;min-height:160px;padding:12px;border-radius:12px;background:#0b1730;color:#fff;border:1px solid rgba(224,181,58,.35);font:inherit}
#live{position:fixed;inset:0;background:radial-gradient(circle at 50% 35%,#1c3566,#05090f 70%);display:none;z-index:9;text-align:center;padding-top:6vh}#live.on{display:block}
#live img{width:22vmin;border-radius:50%}#roll{font-size:16vmin;font-weight:900;margin-top:3vh;font-variant-numeric:tabular-nums}#wname{font-size:6vmin;margin-top:1vh}#backs{font-size:3.6vmin;color:#cfc4a6;margin-top:3vh}
</style></head><body><div class="wrap">
<div id="login" class="card" style="max-width:380px;margin:12vh auto"><h2 class="gold">ሚዛን ሪዋርድ · አስተዳዳሪ</h2><div class="f" style="display:grid;gap:10px;margin-top:12px"><input id="pw" type="password" placeholder="የይለፍ ቃል" autocomplete="current-password"><button class="btn" id="go">ግባ</button><div id="lerr" class="muted"></div></div></div>
<div id="app" class="hide"><div style="display:flex;align-items:center;gap:10px"><img src="/reward/logo.png" width="44" height="44" style="border-radius:50%"><h2 class="gold" style="flex:1">ሚዛን ሪዋርድ · ዳሽቦርድ</h2><button class="btn small" id="out">ውጣ</button></div>
<div class="tabs" id="tabs"><button data-t="dash" class="on">ዳሽቦርድ</button><button data-t="people">ተሳታፊዎች</button><button data-t="draw">ዕጣ</button><button data-t="set">ቅንብሮች</button><button data-t="log">ታሪክ</button></div>
<section id="t-dash"><div class="grid"><div class="card"><div class="muted">ጠቅላላ ተሳታፊዎች</div><div class="k gold" id="total">0</div><div class="muted" id="tgt"></div></div><div class="card"><div class="muted">ሁኔታ</div><div class="k" id="st" style="font-size:22px"></div></div></div>
<div class="grid" style="margin-top:12px"><div class="card"><b>ጾታ</b><div id="gpie"></div></div><div class="card"><b>የእድሜ ክልል</b><div id="ages"></div></div><div class="card"><b>አካባቢ (ከፍተኛ 8)</b><div id="locs"></div></div></div>
<div class="card" style="margin-top:12px"><b>የዕለት ምዝገባ</b><div id="daily"></div></div></section>
<section id="t-people" class="hide"><div class="card"><div style="display:flex;gap:8px;flex-wrap:wrap"><input id="q" placeholder="ፈልግ (ስም፣ ስልክ፣ ቲኬት)" style="flex:1;min-width:200px"><select id="fs" style="width:auto"><option value="">ሁሉም</option><option value="active">active</option><option value="removed">removed</option><option value="disqualified">disqualified</option></select><a class="btn small" id="csv">CSV / Excel አውርድ</a></div>
<div style="overflow:auto;margin-top:10px"><table><thead><tr><th>#</th><th>ስም</th><th>ስልክ</th><th>ፌስቡክ</th><th>ጾታ</th><th>እድሜ</th><th>አካባቢ</th><th>ሰዓት (UTC)</th><th>ሁኔታ</th><th></th></tr></thead><tbody id="tb"></tbody></table></div></div></section>
<section id="t-draw" class="hide"><div class="card"><p id="dinfo" class="muted"></p><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button class="btn small" id="freeze">ምዝገባውን አሁን ዝጋ</button><button class="btn" id="livebtn">🎥 የቀጥታ ስርጭት ዕጣ ጀምር</button><button class="btn small danger" id="disq">ሽልማት ሰርዝ → ወደ ሚዛን ሚዲያ ተመላሽ</button></div><div id="dres" style="margin-top:14px"></div></div></section>
<section id="t-set" class="hide"><div class="card" style="display:grid;gap:10px"><label>ርዕስ<input id="s_title"></label><label>ሽልማት<input id="s_prize"></label><label>መግለጫ<input id="s_tag"></label>
<label><input type="checkbox" id="s_open" style="width:auto"> ምዝገባ ክፍት</label><label>Facebook<input id="s_fb"></label><label>TikTok<input id="s_tt"></label><label>Telegram<input id="s_tg"></label><label>YouTube<input id="s_yt"></label>
<label>ህጎች (በየመስመሩ አንድ)<textarea id="s_rules"></textarea></label><label>የግላዊነት ማስታወሻ<textarea id="s_priv" style="min-height:80px"></textarea></label><button class="btn" id="save">አስቀምጥ</button>
<hr style="border-color:rgba(255,255,255,.1);margin:10px 0"><b>ዘመቻው ሲያልቅ (ሽልማቱ ከተከፈለ በኋላ)</b><p class="muted">ሁሉንም የተሳታፊዎች የግል መረጃ ይሰርዛል፤ አዲስ ዙር ይጀምራል።</p><input id="erasec" placeholder="ERASE ብለው ይጻፉ"><button class="btn small danger" id="erase">መረጃውን ሰርዝ</button></div></section>
<section id="t-log" class="hide"><div class="card"><table><tbody id="lg"></tbody></table></div></section></div></div>
<div id="live"><img src="/reward/logo.png" alt=""><div class="gold" style="font-size:5vmin;font-weight:900;margin-top:2vh">ሚዛን ሪዋርድ · ዕጣ</div><div id="roll" class="gold">#000</div><div id="wname"></div><div id="backs"></div><button class="btn small" id="lclose" style="position:fixed;top:12px;right:12px">×</button></div>
<script nonce="${nonce}">(()=>{const A=${JSON.stringify(A)},$=i=>document.getElementById(i);let D=null;
const el=(tag,txt,attrs)=>{const e=document.createElement(tag);if(txt!=null)e.textContent=txt;if(attrs)for(const k in attrs)e.setAttribute(k,attrs[k]);return e};
const call=async(p,body)=>{const r=await fetch(A+p,{method:body?"POST":"GET",headers:body?{"Content-Type":"application/json"}:{},body:body?JSON.stringify(body):undefined,credentials:"same-origin"});const j=await r.json().catch(()=>({}));if(r.status===401){$("app").classList.add("hide");$("login").classList.remove("hide")}if(!r.ok)throw new Error(j.message||r.status);return j};
const pad=n=>"#"+String(n).padStart(3,"0");
function bars(box,obj,max){box.textContent="";const tot=Object.values(obj).reduce((a,b)=>a+b,0)||1;Object.entries(obj).sort((a,b)=>b[1]-a[1]).slice(0,max||8).forEach(([k,v])=>{const r=el("div",null,{style:"margin:6px 0"});r.appendChild(el("div",k+" · "+v+" ("+Math.round(100*v/tot)+"%)",{class:"muted"}));const b=el("div",null,{style:"height:10px;border-radius:9px;background:#122444"});b.appendChild(el("div",null,{style:"height:100%;border-radius:9px;background:linear-gradient(90deg,#b88a1d,#ffe48a);width:"+(100*v/tot)+"%"}));r.appendChild(b);box.appendChild(r)})}
function pie(box,obj){box.textContent="";const tot=Object.values(obj).reduce((a,b)=>a+b,0);if(!tot){box.appendChild(el("p","—",{class:"muted"}));return}const C=["#e0b53a","#4aa3ff","#9aa3b5","#e05a7a"];let a0=-Math.PI/2;const ns="http://www.w3.org/2000/svg",s=document.createElementNS(ns,"svg");s.setAttribute("viewBox","0 0 120 120");s.setAttribute("width","150");
Object.entries(obj).forEach(([k,v],i)=>{const a1=a0+2*Math.PI*v/tot,x0=60+50*Math.cos(a0),y0=60+50*Math.sin(a0),x1=60+50*Math.cos(a1),y1=60+50*Math.sin(a1),p=document.createElementNS(ns,"path");p.setAttribute("d",v===tot?"M60 10a50 50 0 1 0 .01 0Z":"M60 60L"+x0+" "+y0+"A50 50 0 "+(a1-a0>Math.PI?1:0)+" 1 "+x1+" "+y1+"Z");p.setAttribute("fill",C[i%4]);s.appendChild(p);a0=a1});box.appendChild(s);
Object.entries(obj).forEach(([k,v],i)=>box.appendChild(el("div","● "+k+" · "+v,{style:"color:"+C[i%4]+";font-size:13px"})))}
function render(){const d=D,s=d.state;$("total").textContent=d.stats.total;$("tgt").textContent="ዕጣ፦ 4ቱም መድረኮች 100,000 ሲሞሉ";$("st").textContent=s.lottery_drawn?"ዕጣ ወጥቷል":s.frozen_at?"ምዝገባ ተዘግቷል":s.registration_open?"ምዝገባ ክፍት":"ቆሟል";
pie($("gpie"),d.stats.gender);bars($("ages"),d.stats.age);bars($("locs"),d.stats.location,8);bars($("daily"),d.stats.daily,60);
const q=$("q").value.trim().toLowerCase(),fs=$("fs").value,tb=$("tb");tb.textContent="";d.rows.filter(r=>(!fs||r.status===fs)&&(!q||(r.full_name+" "+r.phone_number+" "+r.ticket_number+" "+r.profile_url).toLowerCase().includes(q))).forEach(r=>{const tr=el("tr");
[pad(r.ticket_number)+(r.is_winner?" 🏆":""),r.full_name,r.phone_number].forEach(x=>tr.appendChild(el("td",x)));const td=el("td");const a=el("a","ፕሮፋይል",{href:"https://www."+r.profile_url,target:"_blank",rel:"noopener noreferrer"});td.appendChild(a);tr.appendChild(td);
[r.gender||"",r.age_group||"",r.location||"",String(r.timestamp).replace("T"," ").slice(0,19),r.status].forEach(x=>tr.appendChild(el("td",x)));const tdb=el("td");if(!s.frozen_at){const b=el("button",r.status==="active"?"አስወግድ":"መልስ",{class:"btn small"});b.onclick=async()=>{const why=r.status==="active"?prompt("ምክንያት?"):"";if(why===null)return;await call("/participant/"+r.ticket_number,{status:r.status==="active"?"removed":"active",reason:why});load()};tdb.appendChild(b)}tr.appendChild(tdb);tb.appendChild(tr)});
$("dinfo").textContent=s.frozen_at?"ምዝገባ የተዘጋው፦ "+s.frozen_at+" · commitment፦ "+s.commitment:"ምዝገባ ገና ክፍት ነው ("+d.stats.total+" ተሳታፊዎች)። 4ቱም መድረኮች (ፌስቡክ፣ ቲክቶክ፣ ዩቲዩብ፣ ቴሌግራም) እያንዳንዳቸው 100,000 ሲሞሉ ብቻ 'ምዝገባውን አሁን ዝጋ' ይጫኑ፤ ከዚያ ዕጣውን በቀጥታ ስርጭት ያውጡ።";
$("freeze").disabled=!!s.frozen_at;$("livebtn").disabled=!s.frozen_at;$("disq").disabled=!s.lottery_drawn;const R=$("dres");R.textContent="";
if(s.lottery_drawn){const p=JSON.parse(s.picks||"[]"),ff=d.forfeits||[];["🥇 1ኛ","🥈 2ኛ","🥉 3ኛ"].forEach((m,i)=>{if(p[i])R.appendChild(el("div",m+"፦ "+pad(p[i])+(ff.includes(p[i])?" — ተመላሽ ሆኗል":""),{class:"gold",style:"font-size:22px;font-weight:900"}))});R.appendChild(el("div","seed፦ "+(s.seed||""),{class:"muted",style:"word-break:break-all"}))}
const st=d.settings;$("s_title").value=st.title;$("s_prize").value=st.prize;$("s_tag").value=st.tagline;$("s_open").checked=!!s.registration_open;$("s_fb").value=st.links.facebook||"";$("s_tt").value=st.links.tiktok||"";$("s_tg").value=st.links.telegram||"";$("s_yt").value=st.links.youtube||"";$("s_rules").value=st.rules.join("\\n");$("s_priv").value=st.privacy}
async function load(){D=await call("/data");$("login").classList.add("hide");$("app").classList.remove("hide");render()}
$("go").onclick=async()=>{$("lerr").textContent="";try{await call("/login",{password:$("pw").value});$("pw").value="";load()}catch(e){$("lerr").textContent=e.message}};$("pw").onkeydown=e=>{if(e.key==="Enter")$("go").click()};
$("out").onclick=async()=>{await call("/logout",{}).catch(()=>{});location.reload()};$("csv").href=A+"/export.csv";
document.querySelectorAll("#tabs button").forEach(b=>b.onclick=async()=>{document.querySelectorAll("#tabs button").forEach(x=>x.classList.toggle("on",x===b));["dash","people","draw","set","log"].forEach(t=>$("t-"+t).classList.toggle("hide",t!==b.dataset.t));if(b.dataset.t==="log"){const j=await call("/log");const lg=$("lg");lg.textContent="";j.items.forEach(l=>{const tr=el("tr");[String(l.at).replace("T"," ").slice(0,19),l.action,l.notes].forEach(x=>tr.appendChild(el("td",x)));lg.appendChild(tr)})}});
$("q").oninput=render;$("fs").onchange=render;
$("save").onclick=async()=>{try{await call("/settings",{title:$("s_title").value,prize:$("s_prize").value,tagline:$("s_tag").value,open:$("s_open").checked,links:{facebook:$("s_fb").value,tiktok:$("s_tt").value,telegram:$("s_tg").value,youtube:$("s_yt").value},rules:$("s_rules").value.split("\\n"),privacy:$("s_priv").value});alert("ተቀምጧል");load()}catch(e){alert(e.message)}};
$("freeze").onclick=async()=>{if(!confirm("ምዝገባውን አሁን መዝጋት? ከዚያ በኋላ ማንም መመዝገብ አይችልም።"))return;try{await call("/freeze",{});load()}catch(e){alert(e.message)}};
$("disq").onclick=async()=>{const place=prompt("የትኛው ደረጃ? 1፣ 2 ወይም 3 ይጻፉ");if(!place)return;const why=prompt("ለምን? (ለምሳሌ፦ በ48 ሰዓት ምላሽ አልሰጠም / 4ቱንም አልተከተለም)");if(!why)return;if(!confirm(place+"ኛ ሽልማት ወደ ሚዛን ሚዲያ ተመላሽ ይሆናል፤ ለሌላ ሰው አይተላለፍም። እርግጠኛ ነዎት?"))return;try{await call("/disqualify",{place:Number(place),reason:why});alert("ተመዝግቧል");load()}catch(e){alert(e.message)}};
$("erase").onclick=async()=>{if(!confirm("ሁሉንም የተሳታፊዎች መረጃ በቋሚነት መሰረዝ?"))return;try{await call("/erase",{confirm:$("erasec").value});alert("ተሰርዟል");load()}catch(e){alert(e.message)}};
$("lclose").onclick=()=>$("live").classList.remove("on");
$("livebtn").onclick=async()=>{if(!D.state.lottery_drawn&&!confirm("ዕጣውን አሁን ማውጣት? (አንድ ጊዜ ብቻ ይወጣል)"))return;const L=$("live");L.classList.add("on");$("wname").textContent="";$("backs").textContent="";
let res;try{res=await call("/draw",{})}catch(e){alert(e.message);L.classList.remove("on");return}const pool=(res.list||[]).map(x=>x.t);const roll=$("roll");
const W=res.result.winners||[],M=["🥇 1ኛ · 100,000 ብር / $555.55","🥈 2ኛ · 50,000 ብር / $277.77","🥉 3ኛ · 30,000 ብር / $166.68"],done=[];
const reveal=k=>{const w=W[k];if(!w){load();return}let t0=performance.now();$("wname").textContent=M[w.place-1]+" …";
const spin=()=>{const e=performance.now()-t0,speed=Math.max(40,40+e/20);if(e<6000){roll.textContent=pad(pool[Math.floor(Math.random()*pool.length)]||0);setTimeout(spin,speed)}else{roll.textContent=pad(w.t);$("wname").textContent=M[w.place-1]+"  ·  "+(w.n||"")+"  ·  "+(w.p||"");
done.unshift(M[w.place-1].split(" · ")[0]+" "+pad(w.t)+" "+(w.n||""));$("backs").textContent=done.join("   ·   ");setTimeout(()=>reveal(k-1),4000)}};spin()};reveal(W.length-1)};
load().catch(()=>{})})();</script></body></html>`;
}
