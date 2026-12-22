// "Mizan Reward / ሚዛን ሪዋርድ" — standalone giveaway module: public registration page (/reward), random ticket codes (MZ-XXXX-XXXX),
// registration closed by the admin once all 4 platforms reach 100,000 followers, a provably-fair live draw (1st, 2nd, 3rd prize) and a hidden admin dashboard.
// All registrations live ONLY in PostgreSQL (DATABASE_URL — Railway Postgres or Supabase): nothing is kept in server memory or local files,
// so restarts and redeploys never lose data. Own tables (reward_*), own routes, own security headers; it does not use or change the
// Amharic page, the English page or Mizan Desk. Admin data is served outside /api so it never appears in the request log.
import type { Express, Request, Response, NextFunction } from "express";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import pg from "pg";

type Ctx = { fail: (res: any, e: unknown) => void };
const now = () => new Date().toISOString();
const J = (s: any, d: any) => { if (s && typeof s === "object") return s; try { return JSON.parse(s); } catch { return d; } };

// ---------- PostgreSQL ----------
const DB_URL = process.env.REWARD_DATABASE_URL || process.env.DATABASE_URL || "";
function poolConfig(url: string): pg.PoolConfig {
  const u = new URL(url); const host = u.hostname;
  const local = host === "localhost" || host === "127.0.0.1" || host.endsWith(".railway.internal");
  u.searchParams.delete("sslmode");
  return { connectionString: u.toString(), max: 6, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000, ssl: local ? undefined : { rejectUnauthorized: false } };
}
const pool = DB_URL ? new pg.Pool(poolConfig(DB_URL)) : null;
pool?.on("error", (e) => console.error("[reward] postgres:", e.message));
const q = async (sql: string, args: any[] = []) => (await pool!.query(sql, args)).rows as any[];
const one = async (sql: string, args: any[] = []) => (await q(sql, args))[0];
async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool!.connect();
  try { await c.query("BEGIN"); const r = await fn(c); await c.query("COMMIT"); return r; }
  catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
  finally { c.release(); }
}
const SCHEMA = `
CREATE TABLE IF NOT EXISTS reward_participants (
  ticket_number BIGSERIAL PRIMARY KEY,
  ticket_code TEXT NOT NULL,
  full_name TEXT NOT NULL, phone_number TEXT NOT NULL, gender TEXT, age_group TEXT, location TEXT, profile_url TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), is_winner BOOLEAN NOT NULL DEFAULT false, status TEXT NOT NULL DEFAULT 'active',
  ip_hash TEXT NOT NULL DEFAULT '', dev_hash TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS reward_participants_code_uq ON reward_participants(ticket_code);
CREATE UNIQUE INDEX IF NOT EXISTS reward_participants_phone_uq ON reward_participants(phone_number);
CREATE UNIQUE INDEX IF NOT EXISTS reward_participants_profile_uq ON reward_participants(profile_url);
CREATE INDEX IF NOT EXISTS reward_participants_ip ON reward_participants(ip_hash);
CREATE INDEX IF NOT EXISTS reward_participants_dev ON reward_participants(dev_hash);
CREATE TABLE IF NOT EXISTS reward_state (
  id INT PRIMARY KEY CHECK (id = 1), registration_open BOOLEAN NOT NULL DEFAULT true, frozen_at TIMESTAMPTZ, seed TEXT, commitment TEXT, list_hash TEXT,
  lottery_drawn BOOLEAN NOT NULL DEFAULT false, drawn_at TIMESTAMPTZ, picks JSONB NOT NULL DEFAULT '[]', winner_ticket_number BIGINT, backup1 BIGINT, backup2 BIGINT
);
INSERT INTO reward_state(id) VALUES (1) ON CONFLICT (id) DO NOTHING;
CREATE TABLE IF NOT EXISTS reward_kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reward_log (seq BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(), action TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '');
CREATE OR REPLACE FUNCTION reward_log_ro() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'reward_log is append-only'; END $$;
DROP TRIGGER IF EXISTS reward_log_ro_u ON reward_log;
CREATE TRIGGER reward_log_ro_u BEFORE UPDATE ON reward_log FOR EACH ROW EXECUTE FUNCTION reward_log_ro();`;
let dbOk = false;
const ready: Promise<void> = (async () => {
  if (!pool) { console.error("[reward] DATABASE_URL is not set — registration is disabled until a PostgreSQL database is connected."); return; }
  for (let i = 0; i < 20; i++) {
    try { await pool.query(SCHEMA); dbOk = true; break; }
    catch (e: any) { console.error(`[reward] postgres not ready (${e.message}) — retry ${i + 1}/20`); await new Promise((r) => setTimeout(r, 3000)); }
  }
  if (dbOk) await importOldSqlite().catch((e) => console.error("[reward] sqlite import:", e.message));
})();
const rlog = (action: string, notes = "") => q("INSERT INTO reward_log(action, notes) VALUES ($1,$2)", [action, notes.slice(0, 1000)]).catch(() => {});

// ---------- ticket codes: random, unguessable, unique (DB index) ----------
const CODE_ABC = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // no 0/O/1/I
function newCode() { const b = crypto.randomBytes(8); let s = ""; for (let i = 0; i < 8; i++) s += CODE_ABC[b[i] % 32]; return `MZ-${s.slice(0, 4)}-${s.slice(4)}`; }

const SETTINGS_V = 3; // v2: 3-tier prize, 4-platform draw; v3: registration-close note, tier promotion (rule 5), right to modify (rule 8)
const DEFAULTS = {
  title: "ሚዛን ሪዋርድ", prize: "180,000 ብር",
  tagline: "ሚዛን ሚዲያን በ4ቱም መድረኮች ይከተሉ፣ ይመዝገቡ፣ የ180,000 ብር (ወይም $1,000) ሽልማት ዕጣ ተሳታፊ ይሁኑ!",
  links: { facebook: "https://www.facebook.com/profile.php?id=61597733850841", tiktok: "https://www.tiktok.com/@.mizanmedia", youtube: "https://www.youtube.com/@MMizanMedia", telegram: "https://t.me/mmizanmediatv" },
  rules: [
    "ማንም ሰው ከየትኛውም የዓለም ክፍል (በኢትዮጵያ ውስጥም ሆነ ከኢትዮጵያ ውጭ) መሳተፍ ይችላል። ዕድሜው 18 ዓመትና ከዚያ በላይ መሆን አለበት።",
    "ሚዛን ሚዲያ ለዚህ ሽልማት ማንኛውንም ዓይነት ገንዘብ፣ ክፍያ ወይም የባንክ ሚስጥር ቁጥር ፈጽሞ አይጠይቅም፣ አይቀበልምም! የተሳታፊዎች ብቸኛ ሥራ 4ቱን መድረኮቻችንን (ፌስቡክ፣ ቲክቶክ፣ ዩቲዩብ እና ቴሌግራም) Follow/Join ማድረግ ብቻ ነው። በሚዛን ሚዲያ ስም ገንዘብ ከሚጠይቁ አጭበርባሪዎች ይጠንቀቁ!",
    "አራቱንም መድረኮች (ፌስቡክ፣ ቲክቶክ፣ ዩቲዩብ እና ቴሌግራም) መከተል (Follow/Join) ግዴታ ነው።",
    "ዕጣው የሚወጣው አራቱም መድረኮች እያንዳንዳቸው 100,000 ተከታይ ሲሞሉ ብቻ ነው። 3ቱ ሞልተው 1ዱ ካልሞላ፣ የቀረው 100,000 እስኪሞላ ድረስ ይጠበቃል። የቀጥታ ስርጭቱ (Live) ቀንና ሰዓት በቴሌግራም ቻናላችን ይገለጻል። ምዝገባው ከቀጥታ ስርጭቱ በፊት ይዘጋል።",
    "አሸናፊ ሆኖ የተገኘ ሰው አራቱንም መድረኮች Follow እና Join አድርጎ መገኘት አለበት (በስክሪንሾትና በሕጋዊ መታወቂያ ይረጋገጣል)። ይህንን ሳያሟላ ከተገኘ ወይም በ48 ሰዓት ውስጥ ምላሽ ካልሰጠ፣ ከእርሱ በታች ያሉ አሸናፊዎች ወደ ላይ ያድጋሉ (ለምሳሌ 1ኛው ቢሰረዝ 2ኛው ወደ 1ኛ፣ 3ኛው ወደ 2ኛ ያድጋል)፣ ተጠባባቂውም 3ኛውን ቦታ ይይዛል። ክፍያ የሚፈጸመው የማረጋገጫው ሂደት ከተጠናቀቀ በኋላ ነው።",
    "አሸናፊዎች የሚገናኙት በሚዛን ሚዲያ ይፋዊ አድራሻ ብቻ ሲሆን፣ ሽልማቱ በኢትዮጵያ ውስጥ ላሉ በባንክ/ቴሌብር፣ ከኢትዮጵያ ውጭ ላሉ ደግሞ በዓለም አቀፍ የገንዘብ ማስተላለፊያ (Bank/Zelle/PayPal/Wise) ይሰጣል።",
    "አንድ ሰው (አንድ የፌስቡክ ፕሮፋይል እና አንድ ስልክ ቁጥር) አንድ ቲኬት ብቻ ያገኛል። ሐሰተኛ መረጃ የሰጠ ይሰረዛል።",
    "ሚዛን ሚዲያ አስፈላጊ ሆኖ ሲገኝ ዕጣውን የመቀየር፣ የማራዘም ወይም የማቋረጥ መብት አለው፤ ማንኛውም ለውጥ በይፋዊ ገጾቻችን ይገለጻል።",
  ],
  privacy: "ያስገቡት መረጃ (ስም፣ ስልክ፣ የፌስቡክ ፕሮፋይል) ለዚህ ዕጣ እና አሸናፊዎችን ለማግኘት ብቻ ይውላል፤ ለሌላ አካል አይሰጥም፤ ዕጣው ከተጠናቀቀ በኋላ ይሰረዛል።",
};
// English version of the public texts (shown when a visitor switches the page to EN)
const EN = {
  tagline: "Follow Mizan Media on all 4 platforms, register, and enter the draw for 180,000 ETB (or $1,000) in prizes!",
  rules: [
    "Anyone from anywhere in the world (inside or outside Ethiopia) can participate. Participants must be 18 years of age or older.",
    "Mizan Media will NEVER ask for or accept any money, payment, or bank PIN/password for this giveaway! The only thing participants need to do is follow/join our 4 platforms (Facebook, TikTok, YouTube and Telegram). Beware of scammers asking for money in Mizan Media's name!",
    "Following/joining all four platforms (Facebook, TikTok, YouTube and Telegram) is mandatory.",
    "The draw will take place only when all four platforms each reach 100,000 followers. If 3 platforms reach 100,000 and 1 has not, we will wait until the remaining one also reaches 100,000. The date and time of the live draw will be announced on our Telegram channel. Registration closes before the live draw begins.",
    "Winners must prove they followed/joined all 4 platforms (verified via screenshot and valid ID). If a winner fails verification or does not respond within 48 hours, lower-ranked winners move up one tier (e.g., if 1st is disqualified, 2nd moves to 1st and 3rd moves to 2nd), and the next backup ticket drawn takes 3rd place. Prizes are paid out only after verification is complete.",
    "Winners will be contacted only through Mizan Media's official channels. Prizes are paid by bank transfer/telebirr for winners in Ethiopia, and by international money transfer (Bank/Zelle/PayPal/Wise) for winners outside Ethiopia.",
    "One person (one Facebook profile and one phone number) gets one ticket only. Anyone who gives false information will be disqualified.",
    "Mizan Media reserves the right to modify, postpone, or cancel this giveaway if necessary; any changes will be announced on our official pages.",
  ],
  privacy: "The information you submit (name, phone, Facebook profile) is used only for this giveaway and to contact the winners; it is not shared with anyone else and is deleted after the giveaway ends.",
};
type Settings = typeof DEFAULTS;

const settings = async (): Promise<Settings> => {
  const r = await one("SELECT v FROM reward_kv WHERE k='main'"); const s: any = r ? J(r.v, {}) : {};
  // settings saved before v3 still carry older texts: keep only title, privacy and links from them
  const base = s.v === SETTINGS_V ? { ...DEFAULTS, ...s } : { ...DEFAULTS, title: s.title || DEFAULTS.title };
  const links: any = { ...DEFAULTS.links }; for (const k of Object.keys(links)) if (s.links?.[k] && /^https:\/\//.test(s.links[k]) && !/^https:\/\/(www\.)?facebook\.com\/?$/.test(s.links[k])) links[k] = s.links[k];
  return { ...base, links };
};
const kvSet = (k: string, v: string, c?: pg.PoolClient) => (c || pool!).query("INSERT INTO reward_kv(k,v) VALUES ($1,$2) ON CONFLICT (k) DO UPDATE SET v=EXCLUDED.v", [k, v]);
const saveSettings = (s: Settings) => kvSet("main", JSON.stringify({ ...s, v: SETTINGS_V }));
/** current 1st/2nd/3rd: the drawn order minus disqualified tickets — so lower places move up and the next backup fills 3rd */
const standing = (picks: number[], dq: number[]) => { const live = picks.filter((t) => !dq.includes(t)); return { winners: live.slice(0, 3), backups: live.slice(3) }; };
const forfeits = async () => { const r = await one("SELECT v FROM reward_kv WHERE k='forfeits'"); return (r ? J(r.v, []) : []).map(Number) as number[]; };
/** "::" (two colons typed in place of the Ethiopic full stop) → "።", and "።::" / "።።" → "።" */
const fixStops = (t: string) => String(t || "").replace(/።\s*(::|።)+/g, "።").replace(/\s*::/g, "።");
const showCount = async () => (await one("SELECT v FROM reward_kv WHERE k='show_count'"))?.v === "1";
const state = async () => { const s = await one("SELECT * FROM reward_state WHERE id=1"); return { ...s, picks: (s.picks || []).map(Number), frozen_at: s.frozen_at ? new Date(s.frozen_at).toISOString() : null, drawn_at: s.drawn_at ? new Date(s.drawn_at).toISOString() : null }; };
const count = async () => Number((await one("SELECT COUNT(*)::int AS n FROM reward_participants WHERE status='active'")).n);

// ---------- validation ----------
// letters (Ethiopic, Latin, Arabic…), spaces, dot, apostrophe, hyphen — no digits or symbols
const NAME_RE = new RegExp("^[\\p{L}\\p{M}][\\p{L}\\p{M} .'\u2019-]{1,58}[\\p{L}\\p{M}.]$", "u");
/** Ethiopian numbers (09…/07…/+251…) or any international number written with its country code (+1…, +44…, 00…) → E.164 */
function normPhone(raw: string) {
  let d = String(raw || "").trim().replace(/[^\d+]/g, "");
  const intl = d.startsWith("+") || d.startsWith("00");
  d = d.replace(/^\+/, "").replace(/^00/, "");
  if (/^2510?[79]\d{8}$/.test(d)) return `+251${d.slice(-9)}`; // 251911…, +251911…, +2510911… → one number
  if (!intl && /^0?[79]\d{8}$/.test(d)) return `+251${d.slice(-9)}`; // 0911… / 911… (Ethiopia)
  if (d.startsWith("251")) return "";
  if (intl) return /^[1-9]\d{7,14}$/.test(d) ? `+${d}` : "";
  return /^[1-9]\d{10,14}$/.test(d) ? `+${d}` : ""; // international written without "+" (country code + number, 11–15 digits)
}
function normProfile(raw: string) {
  const s = String(raw || "").trim();
  let u: URL; try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return ""; }
  if (!/(^|\.)(facebook\.com|fb\.com|fb\.me)$/i.test(u.hostname)) return ""; // www./m./mbasic./web. all accepted; the host is dropped below
  const id = u.searchParams.get("id");
  if (/profile\.php\/?$/i.test(u.pathname)) return id && /^\d{5,20}$/.test(id) ? `facebook.com/profile.php?id=${id}` : ""; // keep only ?id= (drops mibextid, ref, rdid…)
  const seg = u.pathname.split("/").filter(Boolean);
  if (seg[0] === "share" || seg[0] === "people") return `facebook.com/${seg.join("/").toLowerCase()}`.slice(0, 200);
  const name = (seg[0] || "").toLowerCase();
  return /^[a-z0-9.]{3,80}$/.test(name) && !["home.php", "login", "watch", "groups", "pages", "events"].includes(name) ? `facebook.com/${name}` : "";
}
const clip = (s: any, n: number) => String(s ?? "").replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, n);
const DUP_MSG = "ይህ ስልክ ቁጥር ወይም የፌስቡክ ፕሮፋይል ቀድሞ ተመዝግቧል። አንድ ሰው አንድ ጊዜ ብቻ መመዝገብ ይችላል።";
const GENDERS = ["ወንድ", "ሴት", "አልተገለጸም"], AGES = ["18-24", "25-34", "35-44", "45-54", "55+"];
function maskPhone(p: string) { const d = p.startsWith("+251") ? p.replace(/^\+251/, "0") : p; return `${d.slice(0, d.startsWith("+") ? 5 : 4)}***${d.slice(-3)}`; }
function maskName(n: string) { const w = n.split(/\s+/).filter(Boolean); return w.length > 1 ? `${w[0]} ${Array.from(w[1])[0]}.` : w[0] || ""; }

// one-time: registrations saved in the old local SQLite file (reward.db) are copied into PostgreSQL, with new random codes
async function importOldSqlite() {
  const file = path.join(process.env.DATA_DIR || ".", "reward.db");
  if (!fs.existsSync(file) || (await one("SELECT 1 FROM reward_kv WHERE k='sqlite_imported'"))) return;
  const { default: Database } = await import("better-sqlite3");
  const old = new Database(file, { readonly: true, fileMustExist: true });
  let rows: any[] = []; try { rows = old.prepare("SELECT * FROM participants ORDER BY ticket_number").all() as any[]; } catch { rows = []; }
  let n = 0;
  await tx(async (c) => {
    for (const r of rows) {
      const ph = normPhone(r.phone_number) || r.phone_number, pr = normProfile(r.profile_url) || r.profile_url;
      const ins = await c.query("INSERT INTO reward_participants(ticket_code, full_name, phone_number, gender, age_group, location, profile_url, created_at, status, ip_hash, dev_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING",
        [newCode(), r.full_name, ph, r.gender, r.age_group, r.location, pr, r.timestamp || now(), r.status || "active", r.ip_hash || "", r.dev_hash || ""]);
      n += ins.rowCount || 0;
    }
    try { const s = old.prepare("SELECT v FROM reward_settings WHERE k='main'").get() as any; if (s && !(await c.query("SELECT 1 FROM reward_kv WHERE k='main'")).rowCount) await kvSet("main", s.v, c); } catch { /* no settings */ }
    await kvSet("sqlite_imported", now(), c);
  });
  old.close();
  if (n) { console.log(`[reward] imported ${n} registrations from reward.db into PostgreSQL`); await rlog("import", `${n} registrations copied from the old reward.db`); }
}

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
  if (req.method !== "GET" && !sameOrigin(req)) return res.status(403).json({ message: "ጥያቄው አልተፈቀደም።", code: "forbidden" });
  if (limited(`r:${ipOf(req)}`, 10, 60_000)) return res.status(429).json({ message: "በጣም ብዙ ሙከራ — ከአንድ ደቂቃ በኋላ ይሞክሩ።", code: "rate" });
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
const frozenTickets = async (c?: pg.PoolClient) => ((await (c || pool!).query("SELECT ticket_number FROM reward_participants WHERE status='active' ORDER BY ticket_number")).rows as any[]).map((r) => Number(r.ticket_number));
async function freeze(reason: string) {
  const res = await tx(async (c) => {
    const st = (await c.query("SELECT frozen_at FROM reward_state WHERE id=1 FOR UPDATE")).rows[0]; if (st.frozen_at) return null;
    const seed = crypto.randomBytes(32).toString("hex"), commitment = crypto.createHash("sha256").update(seed).digest("hex");
    const listHash = crypto.createHash("sha256").update((await frozenTickets(c)).join(",")).digest("hex");
    await c.query("UPDATE reward_state SET registration_open=false, frozen_at=now(), seed=$1, commitment=$2, list_hash=$3 WHERE id=1", [seed, commitment, listHash]);
    return commitment;
  });
  if (!res) return;
  await rlog("registration frozen", `${reason}; commitment ${res}`);
  void notifyAdmin(`ሚዛን ሪዋርድ፦ ምዝገባ ተዘግቷል (${await count()} ተሳታፊዎች)። ዕጣውን በቀጥታ ስርጭት ማውጣት ይችላሉ።`);
}
async function notifyAdmin(text: string) {
  const tok = process.env.REWARD_TELEGRAM_BOT_TOKEN, chat = process.env.REWARD_TELEGRAM_CHAT_ID;
  if (!tok || !chat) return;
  try { await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: chat, text }), signal: AbortSignal.timeout(10000) }); } catch { /* best effort */ }
}
async function publicState() {
  const st = await state(), s = await settings(), n = await count();
  const shown = await showCount();
  const out: any = { title: s.title, prize: s.prize, tagline: fixStops(s.tagline), links: s.links, rules: s.rules.map(fixStops), privacy: fixStops(s.privacy), en: EN, count: shown ? n : null, showCount: shown, db: dbOk, open: !!st.registration_open && !st.frozen_at && dbOk, frozen: !!st.frozen_at, commitment: st.commitment || "", drawn: !!st.lottery_drawn };
  if (st.frozen_at) out.list = (await q("SELECT ticket_number, ticket_code, full_name, phone_number FROM reward_participants WHERE status='active' ORDER BY ticket_number")).map((p) => ({ t: Number(p.ticket_number), c: p.ticket_code, n: maskName(p.full_name), p: maskPhone(p.phone_number) }));
  if (st.lottery_drawn) {
    const picks = st.picks as number[], ff = await forfeits(), sd = standing(picks, ff);
    const ids = Array.from(new Set([...sd.winners, ...ff, ...sd.backups.slice(0, 3)]));
    const people = new Map((await q("SELECT ticket_number, ticket_code, full_name, phone_number FROM reward_participants WHERE ticket_number = ANY($1::bigint[])", [ids])).map((p) => [Number(p.ticket_number), p]));
    const who = (t: number) => { const p = people.get(t); return p ? { t, c: p.ticket_code, n: maskName(p.full_name), p: maskPhone(p.phone_number) } : { t, c: "" }; };
    out.result = { winners: sd.winners.map((t, i) => ({ ...who(t), place: i + 1 })), disqualified: ff.map(who), backups: sd.backups.slice(0, 3).map(who), seed: st.seed, listHash: st.list_hash, drawnAt: st.drawn_at };
  }
  return out;
}
const isUnique = (e: any) => e?.code === "23505";

export function registerReward(app: Express, ctx: Ctx) {
  const ADMIN = "/" + String(process.env.REWARD_ADMIN_PATH || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  const adminOn = ADMIN.length >= 13 && !!process.env.REWARD_ADMIN_PASSWORD; // path of 12+ characters, set in Railway
  const TS_SITE = process.env.TURNSTILE_SITE_KEY || "", TS_SECRET = process.env.TURNSTILE_SECRET || "";
  const PUB = [path.resolve(process.cwd(), "dist/public"), path.resolve(process.cwd(), "client/public")].find((d) => fs.existsSync(path.join(d, "reward"))) || "";
  const wrap = (fn: (req: Request, res: Response) => Promise<any>) => async (req: Request, res: Response) => { try { await ready; await fn(req, res); } catch (e: any) { console.error("[reward]", e?.message || e); if (!res.headersSent) res.status(500).json({ message: "አገልግሎቱ ለጊዜው አይገኝም — እንደገና ይሞክሩ።", code: "server" }); } };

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
  app.get("/api/reward/state", guard, wrap(async (_req, res) => { if (!dbOk) return res.json({ ...(await fallbackState()), db: false }); res.json(await publicState()); }));
  app.post("/api/reward/register", guard, wrap(async (req, res) => {
    const b = req.body || {};
    if (!dbOk) return res.status(503).json({ message: "ምዝገባው ለጊዜው አይገኝም — እባክዎ ትንሽ ቆይተው ይሞክሩ።", code: "nodb" });
    if (b.website) return res.status(400).json({ message: "ምዝገባው አልተሳካም።", code: "fail" }); // honeypot (bots fill hidden fields)
    if (TS_SECRET) {
      const v: any = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: new URLSearchParams({ secret: TS_SECRET, response: String(b.ts || ""), remoteip: ipOf(req) }), signal: AbortSignal.timeout(10000) }).then((r) => r.json()).catch(() => ({ success: false }));
      if (!v.success) return res.status(400).json({ message: "የሰው መሆንዎ ማረጋገጫ አልተሳካም — ገጹን አድሰው እንደገና ይሞክሩ።", code: "captcha" });
    }
    const name = clip(b.full_name, 60), phone = normPhone(b.phone_number), profile = normProfile(b.profile_url);
    if (!NAME_RE.test(name) || name.split(/\s+/).length < 2) return res.status(400).json({ message: "ሙሉ ስምዎን (ስም እና የአባት ስም) በትክክል ይጻፉ።", code: "name" });
    if (!phone) return res.status(400).json({ message: "ትክክለኛ ስልክ ቁጥር ያስገቡ — በኢትዮጵያ 09…/07… (ለምሳሌ 0912345678)፣ ከውጭ ሀገር ደግሞ ከአገር ኮድ ጋር (ለምሳሌ +1 480 555 1234)።", code: "phone" });
    if (!profile) return res.status(400).json({ message: "የፌስቡክ ፕሮፋይል ሊንክዎን ያስገቡ (ለምሳሌ facebook.com/your.name)።", code: "profile" });
    if (!(b.c1 && b.c2 && b.c3 && b.c4 && b.c5)) return res.status(400).json({ message: "አምስቱንም ማረጋገጫዎች ምልክት ያድርጉ።", code: "checks" });
    const gender = GENDERS.includes(b.gender) ? b.gender : null, age = AGES.includes(b.age_group) ? b.age_group : null, loc = clip(b.location, 40) || null;
    const dev = /^[A-Za-z0-9-]{16,64}$/.test(String(b.dev || "")) ? ipHash(`dev:${b.dev}`) : "";
    // one transaction: the state row is share-locked (closing registration waits for it), and the UNIQUE indexes on the normalised
    // phone, the normalised Facebook link and the ticket code make duplicates impossible even with double-clicks or parallel requests
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const r = await tx(async (c) => {
          const st = (await c.query("SELECT registration_open, frozen_at FROM reward_state WHERE id=1 FOR SHARE")).rows[0];
          if (!st.registration_open || st.frozen_at) return { closed: true } as any;
          const ins = await c.query("INSERT INTO reward_participants(ticket_code, full_name, phone_number, gender, age_group, location, profile_url, ip_hash, dev_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ticket_code, created_at",
            [newCode(), name, phone, gender, age, loc, profile, ipHash(ipOf(req)), dev]);
          return ins.rows[0];
        });
        if (r.closed) return res.status(409).json({ message: "ምዝገባው ተዘግቷል — ዕጣው በቀጥታ ስርጭት ይወጣል።", code: "closed" });
        return res.json({ code: r.ticket_code, at: new Date(r.created_at).toISOString(), name: maskName(name) });
      } catch (e: any) {
        if (isUnique(e) && String(e.constraint || "").includes("code")) continue; // astronomically rare code collision: draw a new code
        if (isUnique(e)) return res.status(409).json({ message: DUP_MSG, code: "dup" });
        throw e;
      }
    }
    res.status(500).json({ message: "ምዝገባው አልተሳካም — እንደገና ይሞክሩ።", code: "server" });
  }));

  if (!adminOn) return; // no admin until REWARD_ADMIN_PATH (12+ characters) and REWARD_ADMIN_PASSWORD are set

  // ----- hidden admin -----
  const A = ADMIN;
  const need = (req: Request, res: Response, next: NextFunction) => {
    res.removeHeader("X-Powered-By"); res.setHeader("Cache-Control", "no-store"); res.setHeader("X-Robots-Tag", "noindex");
    if (!adminOk(req)) return res.status(401).json({ message: "ይግቡ" });
    if (req.method !== "GET" && !sameOrigin(req)) return res.status(403).json({ message: "forbidden" });
    if (!dbOk) return res.status(503).json({ message: "PostgreSQL ዳታቤዝ አልተገናኘም — በRailway ውስጥ DATABASE_URL ያስገቡ።" });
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
      void rlog("admin sign-in failed", ipHash(ip));
      return res.status(401).json({ message: n >= 5 ? "ብዙ የተሳሳቱ ሙከራዎች — ለ30 ደቂቃ ተዘግቷል።" : "የተሳሳተ የይለፍ ቃል።" });
    }
    fails.delete(ip);
    const p = Buffer.from(String(Date.now() + 12 * 3600_000)).toString("base64url");
    const secure = String(req.headers["x-forwarded-proto"] || "").includes("https") ? "; Secure" : "";
    res.setHeader("Set-Cookie", `mr_s=${p}.${sign(p)}; HttpOnly; SameSite=Strict; Path=${A}; Max-Age=43200${secure}`);
    void rlog("admin sign-in", ipHash(ip)); res.json({ ok: true });
  });
  app.post(`${A}/logout`, need, (_req, res) => { res.setHeader("Set-Cookie", `mr_s=; HttpOnly; SameSite=Strict; Path=${A}; Max-Age=0`); res.json({ ok: true }); });
  const allRows = async () => (await q("SELECT * FROM reward_participants ORDER BY ticket_number")).map((r) => ({ ...r, ticket_number: Number(r.ticket_number), timestamp: new Date(r.created_at).toISOString(), is_winner: r.is_winner ? 1 : 0 }));
  app.get(`${A}/data`, need, wrap(async (_req, res) => {
    const rows: any[] = await allRows();
    const st = await state(), by = (k: string) => rows.reduce((m: any, r) => { const v = r[k] || "አልተገለጸም"; m[v] = (m[v] || 0) + 1; return m; }, {});
    const daily = rows.reduce((m: any, r) => { const d = String(r.timestamp).slice(0, 10); m[d] = (m[d] || 0) + 1; return m; }, {});
    const ipN: any = {}, devN: any = {}; for (const r of rows) { if (r.ip_hash) ipN[r.ip_hash] = (ipN[r.ip_hash] || 0) + 1; if (r.dev_hash) devN[r.dev_hash] = (devN[r.dev_hash] || 0) + 1; }
    const codes: any = {};
    for (const r of rows) { codes[r.ticket_number] = r.ticket_code; r.same_ip = r.ip_hash ? ipN[r.ip_hash] : 0; r.same_dev = r.dev_hash ? devN[r.dev_hash] : 0; r.flag = r.same_ip > 1 || r.same_dev > 1; r.net = r.ip_hash.slice(0, 6); delete r.ip_hash; delete r.dev_hash; delete r.created_at; }
    res.json({ rows, codes, state: { ...st, picks: JSON.stringify(st.picks), registration_open: st.registration_open ? 1 : 0, lottery_drawn: st.lottery_drawn ? 1 : 0, seed: st.lottery_drawn ? st.seed : undefined }, settings: await settings(), showCount: await showCount(), forfeits: await forfeits(), stats: { flagged: rows.filter((r) => r.flag).length, total: rows.filter((r) => r.status === "active").length, gender: by("gender"), age: by("age_group"), location: by("location"), daily } });
  }));
  app.get(`${A}/export.csv`, need, wrap(async (_req, res) => {
    const rows: any[] = await allRows();
    const esc = (v: any) => `"${String(v ?? "").replace(/"/g, '""').replace(/^[=+\-@]/, "'$&")}"`;
    const ipN: any = {}, devN: any = {}; for (const r of rows) { if (r.ip_hash) ipN[r.ip_hash] = (ipN[r.ip_hash] || 0) + 1; if (r.dev_hash) devN[r.dev_hash] = (devN[r.dev_hash] || 0) + 1; }
    const csv = "\ufeff" + ["ticket_code,full_name,phone_number,gender,age_group,location,profile_url,registered_at_utc,is_winner,status,same_network,same_device", ...rows.map((r) => [r.ticket_code, r.full_name, r.phone_number, r.gender, r.age_group, r.location, r.profile_url, r.timestamp, r.is_winner, r.status, r.ip_hash ? ipN[r.ip_hash] : 0, r.dev_hash ? devN[r.dev_hash] : 0].map(esc).join(","))].join("\r\n");
    void rlog("export csv", `${rows.length} rows`);
    res.setHeader("Content-Type", "text/csv; charset=utf-8"); res.setHeader("Content-Disposition", `attachment; filename="mizan-reward-${now().slice(0, 10)}.csv"`); res.send(csv);
  }));
  app.post(`${A}/settings`, need, wrap(async (req, res) => {
    const b = req.body || {}, s = await settings();
    const link = (v: any, d: string) => { const x = clip(v, 200); return !x ? "" : /^https:\/\//i.test(x) ? x : d; };
    const next: Settings = { ...s, title: clip(b.title, 60) || s.title, prize: clip(b.prize, 40) || s.prize, tagline: clip(b.tagline, 200) || s.tagline,
      links: { facebook: link(b.links?.facebook, s.links.facebook), tiktok: link(b.links?.tiktok, s.links.tiktok), telegram: link(b.links?.telegram, s.links.telegram), youtube: link(b.links?.youtube, s.links.youtube) },
      rules: Array.isArray(b.rules) ? b.rules.map((x: any) => fixStops(clip(x, 300))).filter(Boolean).slice(0, 20) : s.rules, privacy: fixStops(clip(b.privacy, 600)) || s.privacy };
    await saveSettings(next);
    if (typeof b.showCount === "boolean") await kvSet("show_count", b.showCount ? "1" : "0");
    const st = await state();
    if (!st.frozen_at && typeof b.open === "boolean") await q("UPDATE reward_state SET registration_open=$1 WHERE id=1", [b.open]);
    void rlog("settings", `open ${(await state()).registration_open}, public count ${(await showCount()) ? "on" : "off"}`);
    res.json({ ok: true });
  }));
  app.post(`${A}/freeze`, need, wrap(async (_req, res) => { if ((await count()) < 3) return res.status(400).json({ message: "ቢያንስ 3 ተሳታፊዎች ያስፈልጋሉ።" }); await freeze("closed by admin (all 4 platforms at 100,000)"); res.json({ ok: true }); }));
  app.post(`${A}/participant/:t`, need, wrap(async (req, res) => {
    const t = Number(req.params.t), st = await state();
    if (st.frozen_at) return res.status(409).json({ message: "ምዝገባው ከተዘጋ በኋላ ተሳታፊ መቀየር አይቻልም (ዝርዝሩ ይፋ ሆኗል)።" });
    const status = req.body?.status === "removed" ? "removed" : "active";
    const r = await one("UPDATE reward_participants SET status=$1 WHERE ticket_number=$2 RETURNING ticket_code", [status, t]);
    void rlog(`participant ${status}`, `${r?.ticket_code || t} ${clip(req.body?.reason, 200)}`); res.json({ ok: true });
  }));
  const codeOf = async (ids: number[]) => new Map((await q("SELECT ticket_number, ticket_code FROM reward_participants WHERE ticket_number = ANY($1::bigint[])", [ids])).map((r) => [Number(r.ticket_number), r.ticket_code as string]));
  // live draw: 1st, 2nd, 3rd, then backups in order, from the frozen list, with the seed committed (hash published) before the draw
  app.post(`${A}/draw`, need, wrap(async (_req, res) => {
    const out = await tx(async (c) => {
      const st = (await c.query("SELECT * FROM reward_state WHERE id=1 FOR UPDATE")).rows[0];
      if (!st.frozen_at) return { err: "መጀመሪያ ምዝገባውን ይዝጉ።" };
      if (st.lottery_drawn) return { already: true };
      const tickets = await frozenTickets(c);
      if (crypto.createHash("sha256").update(tickets.join(",")).digest("hex") !== st.list_hash) return { err: "ዝርዝሩ ከተዘጋ በኋላ ተቀይሯል — ዕጣ አይወጣም።", code: 409 };
      const picks = drawPicks(st.seed, tickets, Math.min(tickets.length, 30));
      await c.query("UPDATE reward_state SET lottery_drawn=true, drawn_at=now(), picks=$1::jsonb, winner_ticket_number=$2, backup1=$3, backup2=$4 WHERE id=1", [JSON.stringify(picks), picks[0], picks[1] ?? null, picks[2] ?? null]);
      await c.query("UPDATE reward_participants SET is_winner=true WHERE ticket_number = ANY($1::bigint[])", [picks.slice(0, 3)]);
      return { picks, seed: st.seed };
    });
    if ((out as any).err) return res.status((out as any).code || 400).json({ message: (out as any).err });
    if ((out as any).picks) {
      const p = (out as any).picks as number[], cm = await codeOf(p);
      void rlog("draw", `1st ${cm.get(p[0])} · 2nd ${cm.get(p[1])} · 3rd ${cm.get(p[2])} · backups ${p.slice(3).map((t) => cm.get(t)).join(" ")} · seed ${(out as any).seed}`);
      void notifyAdmin(`ሚዛን ሪዋርድ፦ ዕጣው ወጥቷል። 1ኛ ${cm.get(p[0])}፣ 2ኛ ${cm.get(p[1]) ?? "-"}፣ 3ኛ ${cm.get(p[2]) ?? "-"}።`);
    }
    res.json(await publicState());
  }));
  // winner not verified (no reply in 48 h / not following all 4 / no ID) → removed; lower places move up one tier and the next backup takes 3rd
  app.post(`${A}/disqualify`, need, wrap(async (req, res) => {
    const st = await state(); if (!st.lottery_drawn) return res.status(400).json({ message: "ዕጣው ገና አልወጣም።" });
    const picks = st.picks as number[], ff = await forfeits(), cur = standing(picks, ff).winners, place = Math.floor(Number(req.body?.place)), t = cur[place - 1];
    if (!(place >= 1 && place <= 3) || !t) return res.status(400).json({ message: "ደረጃውን (1፣ 2 ወይም 3) ይምረጡ።" });
    const next = standing(picks, [...ff, t]).winners;
    await tx(async (c) => {
      await kvSet("forfeits", JSON.stringify([...ff, t]), c);
      await c.query("UPDATE reward_participants SET is_winner=false WHERE ticket_number=$1", [t]);
      await c.query("UPDATE reward_participants SET is_winner=true WHERE ticket_number = ANY($1::bigint[])", [next]);
      await c.query("UPDATE reward_state SET winner_ticket_number=$1, backup1=$2, backup2=$3 WHERE id=1", [next[0] ?? null, next[1] ?? null, next[2] ?? null]);
    });
    const cm = await codeOf([t, ...next]);
    void rlog("winner disqualified", `${place} place ${cm.get(t)}: ${clip(req.body?.reason, 300)} → now 1st ${cm.get(next[0]) ?? "-"} · 2nd ${cm.get(next[1]) ?? "-"} · 3rd ${cm.get(next[2]) ?? "-"}`);
    void notifyAdmin(`ሚዛን ሪዋርድ፦ ${place}ኛ ${cm.get(t)} ተሰርዟል። አሁን 1ኛ ${cm.get(next[0]) ?? "-"}፣ 2ኛ ${cm.get(next[1]) ?? "-"}፣ 3ኛ ${cm.get(next[2]) ?? "-"}።`);
    res.json({ ok: true, place, ticket: t, winners: next, codes: Object.fromEntries(cm) });
  }));
  app.get(`${A}/log`, need, wrap(async (_req, res) => res.json({ items: (await q("SELECT seq, at, action, notes FROM reward_log ORDER BY seq DESC LIMIT 300")).map((r) => ({ ...r, at: new Date(r.at).toISOString() })) })));
  // end of campaign: erase personal data (keeps the log)
  app.post(`${A}/erase`, need, wrap(async (req, res) => {
    if (req.body?.confirm !== "ERASE") return res.status(400).json({ message: "ለማረጋገጥ ERASE ብለው ይጻፉ።" });
    const n = await count();
    await tx(async (c) => {
      await c.query("DELETE FROM reward_participants");
      await c.query("DELETE FROM reward_kv WHERE k='forfeits'");
      await c.query("UPDATE reward_state SET lottery_drawn=false, winner_ticket_number=NULL, backup1=NULL, backup2=NULL, registration_open=true, frozen_at=NULL, seed=NULL, commitment=NULL, drawn_at=NULL, picks='[]'::jsonb, list_hash=NULL WHERE id=1");
    });
    void rlog("campaign erased", `${n} participants removed; new round ready`); res.json({ ok: true });
  }));
}
/** shown only while no database is connected: the page still explains the giveaway, registration stays off */
async function fallbackState() { const s = DEFAULTS; return { title: s.title, prize: s.prize, tagline: s.tagline, links: s.links, rules: s.rules, privacy: s.privacy, en: EN, count: null, showCount: false, open: false, frozen: false, commitment: "", drawn: false }; }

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
.tk{position:relative;margin-top:18px;border-radius:20px;overflow:hidden;color:#f4efe2;background-color:#07142b;background-image:radial-gradient(ellipse at 50% -20%,rgba(224,181,58,.28),transparent 60%),url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='60' viewBox='0 0 120 60'%3E%3Cg fill='none' stroke='%23e0b53a' stroke-opacity='.13' stroke-width='.7'%3E%3Cpath d='M0 30 Q15 5 30 30 T60 30 T90 30 T120 30'/%3E%3Cpath d='M0 30 Q15 55 30 30 T60 30 T90 30 T120 30'/%3E%3Cpath d='M0 15 Q15 0 30 15 T60 15 T90 15 T120 15'/%3E%3Cpath d='M0 45 Q15 60 30 45 T60 45 T90 45 T120 45'/%3E%3C/g%3E%3Ctext x='4' y='58' font-size='4.2' font-family='monospace' fill='%23e0b53a' fill-opacity='.16'%3EMIZAN MEDIA OFFICIAL TICKET MIZAN REWARD%3C/text%3E%3C/svg%3E"),repeating-radial-gradient(circle at 50% 120%,rgba(224,181,58,.06) 0 1px,transparent 1px 7px),linear-gradient(160deg,#0d2150,#06101f 70%);border:1.5px solid #e0b53a;box-shadow:0 0 0 4px #07142b,0 0 0 5px rgba(224,181,58,.55),0 24px 60px -20px rgba(224,181,58,.45)}
.tk:before{content:"";position:absolute;inset:0;background:url(/reward/logo.png) center 62%/62% no-repeat;opacity:.05;pointer-events:none}
.tk-top{display:flex;align-items:center;gap:10px;padding:14px 14px 10px;background:linear-gradient(90deg,rgba(224,181,58,.18),rgba(224,181,58,.02));border-bottom:1px solid rgba(224,181,58,.35)}
.tk-top img{width:48px;height:48px;flex:none}.tk-brand b{display:block;font-size:15px;letter-spacing:.3px}.tk-brand small{display:block;font-size:11px;color:#e9d9a8;margin-top:2px}
.tk-badge{margin-left:auto;text-align:center;font-size:9.5px;font-weight:900;letter-spacing:1px;color:#1b1406;background:linear-gradient(135deg,#ffe48a,#e0b53a 55%,#b88a1d);border-radius:8px;padding:5px 7px;line-height:1.25}
.tk-msg{padding:14px 16px 4px;text-align:center;font-size:14px;line-height:1.5}
.tk-div{position:relative;margin:12px 0;border-top:2px dashed #e0b53a;opacity:.85}.tk-div:before,.tk-div:after{content:"";position:absolute;top:-12px;width:22px;height:22px;border-radius:50%;background:#060d1a;border:1.5px solid #e0b53a}.tk-div:before{left:-12px}.tk-div:after{right:-12px}
.tk-lbl{text-align:center;font-size:11px;letter-spacing:2px;color:#cdbb85}.tk-code{text-align:center;font:900 30px/1.2 ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;letter-spacing:2px;margin:6px 0 2px}
.tk-grid{display:grid;grid-template-columns:1fr 1.4fr;gap:10px;padding:10px 16px 2px}.tk-grid span{display:block;font-size:11px;color:#cdbb85}.tk-grid b{display:block;font-size:14px;margin-top:2px}.tk-grid small{display:block;font-size:11.5px;color:#d9d0b8;margin-top:2px}
.tk-note{padding:0 16px;text-align:center;font-size:12.5px;color:#d9d0b8;line-height:1.5}.tk-close{margin:12px 14px 14px;padding:12px;border-radius:12px;background:rgba(224,181,58,.1);border:1px solid rgba(224,181,58,.35);text-align:center;font-size:13.5px;line-height:1.55}.tk-close i{display:block;font-style:normal;color:#e9d9a8;font-size:12px;margin-top:4px}
.cnt{text-align:center;margin-top:6px;font-size:14px;color:#e9d9a8}
.ticket b{display:block;font-size:56px;margin:6px 0}.list{max-height:340px;overflow:auto;font-size:13px;font-family:ui-monospace,monospace}.list div{padding:6px 0;border-bottom:1px solid rgba(255,255,255,.06)}
.win{font-size:30px;font-weight:900}.rules li{margin:0 0 8px 18px;line-height:1.55;font-size:14px}footer{text-align:center;margin-top:28px}
.topbar{background:#040a15;border-bottom:1px solid rgba(224,181,58,.25);padding:8px 14px;display:flex;justify-content:flex-end}
.langsw{position:static;display:flex;align-items:center;gap:2px;padding:4px;border-radius:999px;background:rgba(8,18,36,.9);border:1px solid rgba(224,181,58,.45);backdrop-filter:blur(6px);font-size:13px}
.langsw button{background:none;border:0;color:#cfc4a6;font-weight:800;padding:6px 10px;border-radius:999px;cursor:pointer;font-family:inherit}.langsw button.on{background:#e0b53a;color:#1b1406}.langsw span{color:#6d6656}
.legal{margin-top:12px;padding-top:12px;border-top:1px solid rgba(224,181,58,.2);font-size:13px;color:#cfc4a6;line-height:1.55}.legal p{margin:0 0 6px}
</style></head><body><div class="topbar"><div class="langsw" role="group" aria-label="Language"><button type="button" id="l_am" class="on">አማርኛ</button><span>|</span><button type="button" id="l_en">EN</button></div></div><div class="wrap">
<section class="hero"><img class="logo" src="/reward/logo.png" alt="Mizan Reward" width="150" height="150">
<h1 class="gold" id="title">ሚዛን ሪዋርድ</h1><div class="sub" data-i="sub">Mizan Reward</div>
<div class="prize gold">180,000 <span data-i="etb">ብር</span><small data-i="inEt">ለኢትዮጵያ ውስጥ</small></div><div class="usd gold">$1,000 <small data-i="outEt">ለውጭ ሀገር</small></div><p class="tag" id="tagline"></p></section>
<div class="card" style="margin-top:18px"><b data-i="tiers">🏆 የሽልማት ደረጃዎች</b><div class="tiers">
<div class="tier t1"><span class="m">🥇</span><div><b class="gold" data-i="p1">1ኛ አሸናፊ፦ 100,000 ብር</b><span class="muted" data-i="o1">ወይም $555.55</span></div></div>
<div class="tier"><span class="m">🥈</span><div><b data-i="p2">2ኛ አሸናፊ፦ 50,000 ብር</b><span class="muted" data-i="o2">ወይም $277.77</span></div></div>
<div class="tier"><span class="m">🥉</span><div><b data-i="p3">3ኛ አሸናፊ፦ 30,000 ብር</b><span class="muted" data-i="o3">ወይም $166.68</span></div></div></div>
<div style="margin-top:16px;text-align:center"><button class="btn" id="open" style="width:100%" data-i="reg">🎟️ አሁኑኑ ይመዝገቡ</button></div><div class="muted" id="statusline" style="text-align:center;margin-top:8px"></div><div class="cnt" id="cnt"></div></div>
<div class="warn"><b data-i="wT">⚠️ ተሳትፎው ሙሉ በሙሉ ነፃ ነው</b><span data-i="wB">ሚዛን ሚዲያ ለዚህ ሽልማት ማንኛውንም ዓይነት ገንዘብ፣ ክፍያ ወይም የባንክ ሚስጥር ቁጥር ፈጽሞ አይጠይቅም፣ አይቀበልምም! የተሳታፊዎች ብቸኛ ሥራ 4ቱን መድረኮቻችንን (ፌስቡክ፣ ቲክቶክ፣ ዩቲዩብ እና ቴሌግራም) Follow/Join ማድረግ ብቻ ነው። በሚዛን ሚዲያ ስም ገንዘብ ከሚጠይቁ አጭበርባሪዎች ይጠንቀቁ!</span></div>
<div class="card" style="margin-top:14px"><b data-i="whT">🗓️ ዕጣው የት እና መቼ ይወጣል?</b>
<p style="margin-top:8px;line-height:1.6;font-size:14px" data-h="whW"></p>
<p style="margin-top:6px;line-height:1.6;font-size:14px" data-h="whN"></p>
<div class="plat"><div><b data-i="fb">ፌስቡክ</b>100,000</div><div><b data-i="tt">ቲክቶክ</b>100,000</div><div><b data-i="yt">ዩቲዩብ</b>100,000</div><div><b data-i="tg">ቴሌግራም</b>100,000</div></div>
<p class="muted" style="margin-top:12px;line-height:1.6" data-i="info">ℹ️ ለማንኛውም መረጃ በማኅበራዊ ሚዲያ ገጾቻችን (ፌስቡክ፣ ቲክቶክ፣ ዩቲዩብ እና ቴሌግራም) እንለጥፋለን — ይከታተሉን።</p></div>
<div class="card" style="margin-top:14px"><b data-i="howT">እንዴት ይሳተፋሉ?</b><div class="steps">
<div class="step"><span class="num">1</span><span data-i="s1">አራቱንም የሚዛን ሚዲያ መድረኮች ይከተሉ (Follow/Join)</span></div><div class="step"><span class="num">2</span><span data-i="s2">ስምዎን እና ስልክዎን ያስገቡ</span></div><div class="step"><span class="num">3</span><span data-i="s3">የዕጣ ቲኬት ቁጥርዎን ይቀበሉ — ዕጣው 4ቱም መድረኮች 100,000 ሲሞሉ በቀጥታ ስርጭት ይወጣል</span></div></div>
<div class="links" id="links"></div></div>
<div class="card" id="resultCard" style="margin-top:14px;display:none"></div>
<div class="card" id="listCard" style="margin-top:14px;display:none"><b data-i="listT">የተሳታፊዎች ዝርዝር</b><p class="muted" style="margin:6px 0"><span data-i="listP">ምዝገባ ተዘግቷል። ዕጣው ፍትሐዊ መሆኑን ለማረጋገጥ ይህ ቁጥር (commitment) ከዕጣው በፊት ይፋ ሆኗል፦</span> <code id="commit" style="word-break:break-all"></code></p><div class="list" id="list"></div></div>
<div class="card" style="margin-top:14px"><b data-i="rulesT">ሕጎችና መመሪያዎች</b><ol class="rules" id="rules" style="margin-top:10px"></ol>
<div class="legal"><p data-i="lg1">ይህ ሽልማት በሕግ በተከለከለባቸው ሀገራት ወይም አካባቢዎች አይሰራም (Void where prohibited by law)።</p><p data-i="lg2">ይህ ሽልማት በፌስቡክ፣ ቲክቶክ፣ ዩቲዩብ ወይም ቴሌግራም የተደገፈ፣ የተዘጋጀ ወይም የሚተዳደር አይደለም።</p></div>
<p class="muted" id="privacy"></p></div>
<footer class="muted">© ሚዛን ሚዲያ · Mizan Media</footer></div>
<div class="ov" id="ov" role="dialog" aria-modal="true"><div class="sheet"><button class="x" id="close" aria-label="×">×</button><h2 class="gold" data-i="fT">ምዝገባ</h2><p class="muted" data-i="fS">ሁሉም መረጃ በሚስጥር ይያዛል።</p>
<form class="f" id="form" autocomplete="on" novalidate>
<div><label data-i="lName">ሙሉ ስም *</label><input name="full_name" maxlength="60" required data-p="pName" autocomplete="name"></div>
<div><label data-i="lPhone">ስልክ ቁጥር *</label><input name="phone_number" inputmode="tel" maxlength="22" required data-p="pPhone" autocomplete="tel"><div class="muted" style="margin-top:4px" data-i="hPhone">ከኢትዮጵያ ውጭ ከሆኑ ከአገር ኮድ ጋር ይጻፉ (+1፣ +44፣ +971…)</div></div>
<div><label data-i="lFb">የፌስቡክ ፕሮፋይል ሊንክ *</label><input name="profile_url" inputmode="url" maxlength="200" required placeholder="facebook.com/your.name"></div>
<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><div><label data-i="lGender">ጾታ</label><select name="gender"><option value="">—</option><option value="ወንድ" data-i="gM">ወንድ</option><option value="ሴት" data-i="gF">ሴት</option><option value="አልተገለጸም" data-i="gN">አልተገለጸም</option></select></div>
<div><label data-i="lAge">የእድሜ ክልል</label><select name="age_group"><option value="">—</option><option>18-24</option><option>25-34</option><option>35-44</option><option>45-54</option><option>55+</option></select></div></div>
<div><label data-i="lLoc">ከተማ / አካባቢ</label><input name="location" maxlength="40" data-p="pLoc"></div>
<div class="hp" aria-hidden="true"><input name="website" tabindex="-1" autocomplete="off"></div>
<label class="chk"><input type="checkbox" name="c1"><span><span data-i="c1">የፌስቡክ ገጹን መከተሌን አረጋግጣለሁ</span> — <a id="lfb" target="_blank" rel="noopener" data-i="c1a">ገጹን ይከተሉ</a></span></label>
<label class="chk"><input type="checkbox" name="c2"><span><span data-i="c2">የቲክቶክ አካውንቱን መከተሌን አረጋግጣለሁ</span> — <a id="ltt" target="_blank" rel="noopener" data-i="tt">ቲክቶክ</a></span></label>
<label class="chk"><input type="checkbox" name="c3"><span><span data-i="c3">የዩቲዩብ ቻናሉን መከተሌን አረጋግጣለሁ</span> — <a id="lyt" target="_blank" rel="noopener" data-i="yt">ዩቲዩብ</a></span></label>
<label class="chk"><input type="checkbox" name="c4"><span><span data-i="c4">የቴሌግራም ቻናሉን መቀላቀሌን አረጋግጣለሁ</span> — <a id="ltg" target="_blank" rel="noopener" data-i="tg">ቴሌግራም</a></span></label>
<label class="chk"><input type="checkbox" name="c5"><span data-i="c5">ህጎቹን አንብቤ መስፈርቶቹን ማሟላቴን፣ ዕድሜዬ 18 እና ከዚያ በላይ መሆኑን አረጋግጣለሁ።</span></label>
${tsSite ? `<div class="cf-turnstile" data-sitekey="${esc(tsSite)}" data-theme="dark"></div>` : ""}
<div class="err" id="err"></div><button class="btn" id="submit" type="submit" disabled data-i="sub2">ተመዝገብ</button></form><div id="done"></div></div></div>
${tsSite ? `<script nonce="${nonce}" src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>` : ""}
<script nonce="${nonce}">(()=>{const $=i=>document.getElementById(i),f=$("form"),ov=$("ov");let S=null,LANG="am",TK=null;
const el=(tag,txt,attrs)=>{const e=document.createElement(tag);if(txt!=null)e.textContent=txt;if(attrs)for(const k in attrs)e.setAttribute(k,attrs[k]);return e};
const T={sub:["Mizan Reward","Mizan Media Giveaway"],etb:["ብር","ETB"],inEt:["ለኢትዮጵያ ውስጥ","for participants in Ethiopia"],outEt:["ለውጭ ሀገር","for participants outside Ethiopia"],
tiers:["🏆 የሽልማት ደረጃዎች","🏆 Prize tiers"],p1:["1ኛ አሸናፊ፦ 100,000 ብር","1st prize: 100,000 ETB"],p2:["2ኛ አሸናፊ፦ 50,000 ብር","2nd prize: 50,000 ETB"],p3:["3ኛ አሸናፊ፦ 30,000 ብር","3rd prize: 30,000 ETB"],
o1:["ወይም $555.55","or $555.55"],o2:["ወይም $277.77","or $277.77"],o3:["ወይም $166.68","or $166.68"],reg:["🎟️ አሁኑኑ ይመዝገቡ","🎟️ Register now"],
wT:["⚠️ ተሳትፎው ሙሉ በሙሉ ነፃ ነው","⚠️ Participation is completely free"],
wB:["ሚዛን ሚዲያ ለዚህ ሽልማት ማንኛውንም ዓይነት ገንዘብ፣ ክፍያ ወይም የባንክ ሚስጥር ቁጥር ፈጽሞ አይጠይቅም፣ አይቀበልምም! የተሳታፊዎች ብቸኛ ሥራ 4ቱን መድረኮቻችንን (ፌስቡክ፣ ቲክቶክ፣ ዩቲዩብ እና ቴሌግራም) Follow/Join ማድረግ ብቻ ነው። በሚዛን ሚዲያ ስም ገንዘብ ከሚጠይቁ አጭበርባሪዎች ይጠንቀቁ!","Mizan Media will NEVER ask for or accept any money, payment, or bank PIN/password for this giveaway! The only thing participants need to do is follow/join our 4 platforms (Facebook, TikTok, YouTube and Telegram). Beware of scammers asking for money in Mizan Media's name!"],
whT:["🗓️ ዕጣው የት እና መቼ ይወጣል?","🗓️ Where and when is the draw?"],
whW:['<b class="gold">📍 የት፦</b> በሚዛን ሚዲያ ይፋዊ ገጾች ላይ በቀጥታ ስርጭት (Live) በሁሉም ፊት ይወጣል።','<b class="gold">📍 Where:</b> Live on Mizan Media\\'s official pages, in front of everyone.'],
whN:['<b class="gold">⏰ መቼ፦</b> ዕጣው የሚወጣው አራቱም የሚዛን ሚዲያ መድረኮች <b class="gold">እያንዳንዳቸው 100,000 ተከታይ</b> ሲሞሉ ብቻ ነው። 3ቱ ሞልተው 1ዱ ካልሞላ፣ የቀረው 100,000 እስኪሞላ ድረስ ይጠበቃል። የቀጥታ ስርጭቱ ቀንና ሰዓት በቴሌግራም ቻናላችን እና በማኅበራዊ ሚዲያ ገጾቻችን ይገለጻል።','<b class="gold">⏰ When:</b> The draw takes place only when all 4 Mizan Media platforms <b class="gold">each reach 100,000 followers</b>. If 3 platforms reach 100,000 and 1 has not, we will wait until the 4th also reaches 100,000. The date and time of the live draw will be announced on our Telegram channel and social media pages.'],
fb:["ፌስቡክ","Facebook"],tt:["ቲክቶክ","TikTok"],yt:["ዩቲዩብ","YouTube"],tg:["ቴሌግራም","Telegram"],
info:["ℹ️ ለማንኛውም መረጃ በማኅበራዊ ሚዲያ ገጾቻችን (ፌስቡክ፣ ቲክቶክ፣ ዩቲዩብ እና ቴሌግራም) እንለጥፋለን — ይከታተሉን።","ℹ️ We will post all updates on our social media pages (Facebook, TikTok, YouTube and Telegram) — stay tuned."],
howT:["እንዴት ይሳተፋሉ?","How to participate"],s1:["አራቱንም የሚዛን ሚዲያ መድረኮች ይከተሉ (Follow/Join)","Follow/join all 4 Mizan Media platforms"],s2:["ስምዎን እና ስልክዎን ያስገቡ","Enter your name and phone number"],
s3:["የዕጣ ቲኬት ቁጥርዎን ይቀበሉ — ዕጣው 4ቱም መድረኮች 100,000 ሲሞሉ በቀጥታ ስርጭት ይወጣል","Get your ticket number — the live draw happens once all 4 platforms reach 100,000"],
listT:["የተሳታፊዎች ዝርዝር","Participant list"],listP:["ምዝገባ ተዘግቷል። ዕጣው ፍትሐዊ መሆኑን ለማረጋገጥ ይህ ቁጥር (commitment) ከዕጣው በፊት ይፋ ሆኗል፦","Registration is closed. To prove the draw is fair, this number (commitment) was published before the draw:"],
rulesT:["ሕጎችና መመሪያዎች","Rules & Guidelines"],lg1:["ይህ ሽልማት በሕግ በተከለከለባቸው ሀገራት ወይም አካባቢዎች አይሰራም (Void where prohibited by law)።","Void where prohibited by law."],
lg2:["ይህ ሽልማት በፌስቡክ፣ ቲክቶክ፣ ዩቲዩብ ወይም ቴሌግራም የተደገፈ፣ የተዘጋጀ ወይም የሚተዳደር አይደለም።","This giveaway is in no way sponsored, endorsed, administered by, or associated with Facebook, TikTok, YouTube, or Telegram."],
fT:["ምዝገባ","Registration"],fS:["ሁሉም መረጃ በሚስጥር ይያዛል።","All information is kept confidential."],lName:["ሙሉ ስም *","Full name *"],pName:["ለምሳሌ አበበ ከበደ","e.g. Abebe Kebede"],
lPhone:["ስልክ ቁጥር *","Phone number *"],pPhone:["0912345678 ወይም +1 480 555 1234","0912345678 or +1 480 555 1234"],hPhone:["ከኢትዮጵያ ውጭ ከሆኑ ከአገር ኮድ ጋር ይጻፉ (+1፣ +44፣ +971…)","Outside Ethiopia? Include your country code (+1, +44, +971…)"],
lFb:["የፌስቡክ ፕሮፋይል ሊንክ *","Facebook profile link *"],lGender:["ጾታ","Gender"],gM:["ወንድ","Male"],gF:["ሴት","Female"],gN:["አልተገለጸም","Prefer not to say"],lAge:["የእድሜ ክልል","Age range"],
lLoc:["ከተማ / አካባቢ","City / area"],pLoc:["ለምሳሌ አዲስ አበባ","e.g. Addis Ababa or Washington DC"],
c1:["የፌስቡክ ገጹን መከተሌን አረጋግጣለሁ","I confirm I follow the Facebook page"],c1a:["ገጹን ይከተሉ","Follow the page"],c2:["የቲክቶክ አካውንቱን መከተሌን አረጋግጣለሁ","I confirm I follow the TikTok account"],
c3:["የዩቲዩብ ቻናሉን መከተሌን አረጋግጣለሁ","I confirm I subscribe to the YouTube channel"],c4:["የቴሌግራም ቻናሉን መቀላቀሌን አረጋግጣለሁ","I confirm I joined the Telegram channel"],
c5:["ህጎቹን አንብቤ መስፈርቶቹን ማሟላቴን፣ ዕድሜዬ 18 እና ከዚያ በላይ መሆኑን አረጋግጣለሁ።","I have read the rules, I meet the requirements, and I am 18 years of age or older."],
sub2:["ተመዝገብ","Register"],busy:["በመመዝገብ ላይ…","Registering…"],
stOpen:["ምዝገባ ክፍት ነው","Registration is open"],stFrozen:["ምዝገባ ተዘግቷል — ዕጣው በቀጥታ ስርጭት ይወጣል","Registration is closed — the draw will be held live"],stDrawn:["ዕጣው ወጥቷል","The draw has taken place"],stPaused:["ምዝገባ ለጊዜው ቆሟል","Registration is paused"],
winT:["🏆 አሸናፊዎች","🏆 Winners"],w1:["🥇 1ኛ · 100,000 ብር / $555.55","🥇 1st · 100,000 ETB / $555.55"],w2:["🥈 2ኛ · 50,000 ብር / $277.77","🥈 2nd · 50,000 ETB / $277.77"],w3:["🥉 3ኛ · 30,000 ብር / $166.68","🥉 3rd · 30,000 ETB / $166.68"],
ticket:["ቲኬት","Ticket"],dq:["የተሰረዙ (መስፈርቱን ያላሟሉ)፦ ","Disqualified (requirements not met): "],bk:["ቀጣይ ተጠባባቂዎች (በቅደም ተከተል)፦ ","Next backups (in order): "],
proof:["ማረጋገጫ፦ seed = {s} (SHA-256 = commitment)። ምርጫ k = HMAC-SHA256(seed, \\"pick-k\\") mod ቀሪ ቲኬቶች ብዛት።","Verification: seed = {s} (SHA-256 = commitment). Pick k = HMAC-SHA256(seed, \\"pick-k\\") mod the number of remaining tickets."],
tkOld:["ቀድመው ተመዝግበዋል — ይህ የእርስዎ ቲኬት ነው።","You are already registered — this is your ticket."],tkNew:["እንኳን ደስ አለዎት {n}! ምዝገባዎ ተሳክቷል።","Congratulations {n}! Your registration is complete."],
mine:["🎟️ የእርስዎ ቲኬት፦ {t}","🎟️ Your ticket: {t}"],cnt:["👥 ተመዝጋቢዎች፦ {n}","👥 Registered: {n}"],brand:["ሚዛን ሚዲያ • Mizan Media","Mizan Media • ሚዛን ሚዲያ"],motto:["እውነት • ፍትህ • ሚዛናዊ መረጃ","Truth • Justice • Balanced News"],badge:["ሚዛን ሪዋርድ<br>ይፋዊ ቲኬት","MIZAN REWARD<br>OFFICIAL TICKET"],
codeL:["የቲኬት ኮድ · TICKET CODE","TICKET CODE · የቲኬት ኮድ"],nameL:["ስም","Name"],atL:["የተመዘገቡበት ቀንና ሰዓት","Registered on"],
close:["ስለተሳተፉ ከልብ እናመሰግናለን! መልካም ዕድል ይሁንልዎ። 🍀","Thank you for taking part — we wish you the very best of luck! 🍀"],closeBy:["— የሚዛን ሚዲያ ቡድን","— The Mizan Media Team"],
tkNote:["ይህንን ቲኬት በስክሪንሾት ያስቀምጡ። አራቱም መድረኮች 100,000 ተከታይ ሲሞሉ ዕጣው በቀጥታ ስርጭት ይወጣል፤ ቀኑ በቴሌግራም ይገለጻል።","Save this ticket with a screenshot. The draw will be held live once all 4 platforms reach 100,000 followers; the date will be announced on Telegram."]};
const E={nodb:"Registration is temporarily unavailable — please try again shortly.",dup:"This phone number or Facebook profile is already registered. Only one entry per person is allowed.",forbidden:"Request not allowed.",rate:"Too many attempts — please try again in a minute.",fail:"Registration failed.",captcha:"Human verification failed — refresh the page and try again.",
name:"Please enter your full name (first and last name) correctly.",phone:"Enter a valid phone number — in Ethiopia 09…/07… (e.g. 0912345678); outside Ethiopia include your country code (e.g. +1 480 555 1234).",
profile:"Enter your Facebook profile link (e.g. facebook.com/your.name).",checks:"Please tick all five confirmations.",closed:"Registration is closed — the draw will be held live.",server:"Registration failed — please try again.",net:"Connection problem — please try again."};
const tr=k=>(T[k]||[k,k])[LANG==="en"?1:0];
function applyLang(){document.documentElement.lang=LANG==="en"?"en":"am";document.title=LANG==="en"?"Mizan Reward · Mizan Media Giveaway":"ሚዛን ሪዋርድ · Mizan Reward";
document.querySelectorAll("[data-i]").forEach(e=>e.textContent=tr(e.dataset.i));document.querySelectorAll("[data-h]").forEach(e=>e.innerHTML=tr(e.dataset.h));document.querySelectorAll("[data-p]").forEach(e=>e.placeholder=tr(e.dataset.p));
$("l_am").classList.toggle("on",LANG!=="en");$("l_en").classList.toggle("on",LANG==="en");if(!$("submit").dataset.busy)$("submit").textContent=tr("sub2");if(S)render(S);if(TK)ticket(TK);mine()}
function setLang(l){LANG=l==="en"?"en":"am";try{localStorage.setItem("mr_lang",LANG)}catch(e){}applyLang()}
$("l_am").onclick=()=>setLang("am");$("l_en").onclick=()=>setLang("en");
function render(s){S=s;const en=LANG==="en"&&s.en;$("title").textContent=en?"Mizan Reward":s.title;$("tagline").textContent=en?s.en.tagline:s.tagline;
$("statusline").textContent=tr(s.drawn?"stDrawn":s.frozen?"stFrozen":s.open?"stOpen":"stPaused");
$("cnt").textContent=(s.db===false||!s.showCount||s.count==null)?"":tr("cnt").replace("{n}",Number(s.count||0).toLocaleString("en-US"));$("open").disabled=!s.open&&!MINE;mine();const L=$("links");L.textContent="";[["fb","Facebook",s.links.facebook],["tt","TikTok",s.links.tiktok],["yt","YouTube",s.links.youtube],["tg","Telegram",s.links.telegram]].forEach(([c,e,u])=>{if(u&&/^https:/.test(u))L.appendChild(el("a",LANG==="en"?e:tr(c)+" · "+e,{href:u,target:"_blank",rel:"noopener",class:c}))});
const set=(id,u)=>{const a=$(id);if(u&&/^https:/.test(u))a.href=u;else a.removeAttribute("href")};set("lfb",s.links.facebook);set("ltt",s.links.tiktok);set("lyt",s.links.youtube);set("ltg",s.links.telegram);
const R=$("rules");R.textContent="";(en?s.en.rules:s.rules).forEach(r=>R.appendChild(el("li",r)));$("privacy").textContent=en?s.en.privacy:s.privacy;
if(s.frozen&&s.list){$("listCard").style.display="";$("commit").textContent=s.commitment;const li=$("list");li.textContent="";s.list.forEach(p=>li.appendChild(el("div",(p.p||"")+" | "+p.n+" | "+(p.c||""))))}
if(s.result){const c=$("resultCard");c.style.display="";c.textContent="";c.appendChild(el("b",tr("winT")));
s.result.winners.forEach(w=>{const d=el("div",null,{class:"tier"+(w.place===1?" t1":""),style:"margin-top:8px"}),box=el("div");box.appendChild(el("div",tr("w"+w.place),{class:"muted"}));box.appendChild(el("div",(w.c||"")+" · "+(w.n||""),{class:"win gold",style:"font-size:20px"}));d.appendChild(box);c.appendChild(d)});
const pt=x=>(x.c||"")+" "+(x.n||"");if(s.result.disqualified&&s.result.disqualified.length)c.appendChild(el("p",tr("dq")+s.result.disqualified.map(pt).join(" · "),{class:"muted",style:"margin-top:8px"}));if(s.result.backups&&s.result.backups.length)c.appendChild(el("p",tr("bk")+s.result.backups.map(pt).join(" → "),{class:"muted"}));
c.appendChild(el("p",tr("proof").replace("{s}",s.result.seed),{class:"muted",style:"word-break:break-all;margin-top:8px"}))}}
const EM=["መስከረም","ጥቅምት","ኅዳር","ታኅሣሥ","ጥር","የካቲት","መጋቢት","ሚያዝያ","ግንቦት","ሰኔ","ሐምሌ","ነሐሴ","ጳጉሜን"],EME=["Meskerem","Tikimt","Hidar","Tahsas","Tir","Yekatit","Megabit","Miyazya","Ginbot","Sene","Hamle","Nehase","Pagume"],GM=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
function ethDate(y,m,d){const a=Math.floor((14-m)/12),y2=y+4800-a,m2=m+12*a-3,J=d+Math.floor((153*m2+2)/5)+365*y2+Math.floor(y2/4)-Math.floor(y2/100)+Math.floor(y2/400)-32045;
const rd=J-1721425,E0=2796,ff=(Y,M,D)=>E0-1+365*(Y-1)+Math.floor(Y/4)+30*(M-1)+D,Y=Math.floor((4*(rd-E0)+1463)/1461),M=Math.floor((rd-ff(Y,1,1))/30)+1;return{y:Y,m:M,d:rd+1-ff(Y,M,1)}}
function when(iso){const t=new Date(iso);if(isNaN(t))return["",""];const x=new Date(t.getTime()+3*3600e3),Y=x.getUTCFullYear(),Mo=x.getUTCMonth(),D=x.getUTCDate(),h=x.getUTCHours(),mi=String(x.getUTCMinutes()).padStart(2,"0"),e=ethDate(Y,Mo+1,D);
const greg=GM[Mo]+" "+D+", "+Y+" · "+((h%12)||12)+":"+mi+(h<12?" AM":" PM")+" EAT";return LANG==="en"?[greg,EME[e.m-1]+" "+e.d+", "+e.y+" E.C."]:[EM[e.m-1]+" "+e.d+" ቀን "+e.y+" ዓ.ም",greg]}
function ticket(j){TK=j;const o=$("done");o.textContent="";const k=el("div",null,{class:"tk"});
const top=el("div",null,{class:"tk-top"});top.appendChild(el("img",null,{src:"/reward/logo.png",alt:"",width:"48",height:"48"}));const br=el("div",null,{class:"tk-brand"});br.appendChild(el("b",tr("brand"),{class:"gold"}));br.appendChild(el("small",tr("motto")));top.appendChild(br);const bd=el("span",null,{class:"tk-badge"});bd.innerHTML=tr("badge");top.appendChild(bd);k.appendChild(top);
k.appendChild(el("div",j.existing?tr("tkOld"):tr("tkNew").replace("{n}",j.name||""),{class:"tk-msg"}));k.appendChild(el("div",null,{class:"tk-div"}));
k.appendChild(el("div",tr("codeL"),{class:"tk-lbl"}));k.appendChild(el("div",j.code||"",{class:"tk-code gold"}));
const g=el("div",null,{class:"tk-grid"}),c1=el("div"),c2=el("div"),w=when(j.at);c1.appendChild(el("span",tr("nameL")));c1.appendChild(el("b",j.name||"—"));c2.appendChild(el("span",tr("atL")));c2.appendChild(el("b",w[0]));c2.appendChild(el("small",w[1]));g.appendChild(c1);g.appendChild(c2);k.appendChild(g);
k.appendChild(el("div",null,{class:"tk-div"}));k.appendChild(el("div",tr("tkNote"),{class:"tk-note"}));const cl=el("div",tr("close"),{class:"tk-close"});cl.appendChild(el("i",tr("closeBy")));k.appendChild(cl);o.appendChild(k)}
const ls={get(k){try{return localStorage.getItem(k)}catch(e){return null}},set(k,v){try{localStorage.setItem(k,v)}catch(e){}}};
let DEV=ls.get("mr_dev");if(!DEV||!/^[A-Za-z0-9-]{16,64}$/.test(DEV)){DEV=(crypto.randomUUID?crypto.randomUUID():Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join(""));ls.set("mr_dev",DEV)}
let MINE=null;try{MINE=JSON.parse(ls.get("mr_ticket")||"null");if(!MINE||!/^MZ-/.test(MINE.code||""))MINE=null}catch(e){}
function mine(){if(!MINE)return;$("open").textContent=tr("mine").replace("{t}",MINE.code);if(!TK){f.style.display="none";ticket({...MINE,existing:true})}}
async function load(){try{const r=await fetch("/api/reward/state",{credentials:"same-origin"});if(r.ok)render(await r.json())}catch(e){}}
try{const q=new URLSearchParams(location.search).get("lang");LANG=q==="en"||q==="am"?q:(localStorage.getItem("mr_lang")==="en"?"en":"am")}catch(e){}
applyLang();load();setInterval(load,30000);
$("open").onclick=()=>{ov.classList.add("on");document.body.style.overflow="hidden"};$("close").onclick=()=>{ov.classList.remove("on");document.body.style.overflow=""};
const chk=()=>{$("submit").disabled=!["c1","c2","c3","c4","c5"].every(n=>f[n].checked)};f.addEventListener("change",chk);
f.onsubmit=async e=>{e.preventDefault();const b=$("submit");if(b.dataset.busy)return;$("err").textContent="";b.disabled=true;b.dataset.busy="1";b.textContent=tr("busy");
const d=Object.fromEntries(new FormData(f).entries());["c1","c2","c3","c4","c5"].forEach(n=>d[n]=f[n].checked);d.dev=DEV;const ts=f.querySelector("[name='cf-turnstile-response']");if(ts)d.ts=ts.value;
try{let r;try{r=await fetch("/api/reward/register",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(d),credentials:"same-origin"})}catch(x){throw new Error(LANG==="en"?E.net:"የኔትዎርክ ችግር — እንደገና ይሞክሩ።")}
const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(LANG==="en"?(E[j.code]||E.server):(j.message||"ምዝገባው አልተሳካም"));MINE={code:j.code,name:j.name,at:j.at};ls.set("mr_ticket",JSON.stringify(MINE));f.style.display="none";ticket(j);load()}
catch(err){$("err").textContent=err.message;delete b.dataset.busy;b.textContent=tr("sub2");chk()}}})();</script></body></html>`;
}


function adminPage(nonce: string, A: string) {
  return `<!doctype html><html lang="am"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>·</title>
<style nonce="${nonce}">${BASE_CSS}
.wrap{max-width:1100px;margin:0 auto;padding:16px}.grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(240px,1fr))}
.k{font-size:34px;font-weight:900}table{width:100%;border-collapse:collapse;font-size:13px}td,th{padding:7px;border-bottom:1px solid rgba(255,255,255,.08);text-align:left}
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0}.tabs button{padding:9px 14px;border-radius:99px;border:1px solid rgba(224,181,58,.4);background:#0b1730;color:#f4efe2}.tabs button.on{background:#e0b53a;color:#1b1406;font-weight:800}
.hide{display:none}.small{padding:8px 12px;font-size:14px;border-radius:10px}.danger{background:#7a1d1d;color:#fff;box-shadow:none}textarea{width:100%;min-height:160px;padding:12px;border-radius:12px;background:#0b1730;color:#fff;border:1px solid rgba(224,181,58,.35);font:inherit}
#live{position:fixed;inset:0;background:radial-gradient(circle at 50% 35%,#1c3566,#05090f 70%);display:none;z-index:9;text-align:center;padding-top:6vh}#live.on{display:block}
#live img{width:22vmin;border-radius:50%}#roll{font-size:9vmin;font-weight:900;margin-top:3vh;font-family:ui-monospace,Menlo,Consolas,monospace;letter-spacing:.5vmin;white-space:nowrap}#wname{font-size:6vmin;margin-top:1vh}#backs{font-size:3.6vmin;color:#cfc4a6;margin-top:3vh}
</style></head><body><div class="wrap">
<div id="login" class="card" style="max-width:380px;margin:12vh auto"><h2 class="gold">ሚዛን ሪዋርድ · አስተዳዳሪ</h2><div class="f" style="display:grid;gap:10px;margin-top:12px"><input id="pw" type="password" placeholder="የይለፍ ቃል" autocomplete="current-password"><button class="btn" id="go">ግባ</button><div id="lerr" class="muted"></div></div></div>
<div id="app" class="hide"><div style="display:flex;align-items:center;gap:10px"><img src="/reward/logo.png" width="44" height="44" style="border-radius:50%"><h2 class="gold" style="flex:1">ሚዛን ሪዋርድ · ዳሽቦርድ</h2><button class="btn small" id="out">ውጣ</button></div>
<div class="tabs" id="tabs"><button data-t="dash" class="on">ዳሽቦርድ</button><button data-t="people">ተሳታፊዎች</button><button data-t="draw">ዕጣ</button><button data-t="set">ቅንብሮች</button><button data-t="log">ታሪክ</button></div>
<section id="t-dash"><div class="grid"><div class="card"><div class="muted">ጠቅላላ ተሳታፊዎች</div><div class="k gold" id="total">0</div><div class="muted" id="tgt"></div></div><div class="card"><div class="muted">ሁኔታ</div><div class="k" id="st" style="font-size:22px"></div></div><div class="card"><div class="muted">⚠ ለግምገማ (ተመሳሳይ ኔትዎርክ/መሣሪያ)</div><div class="k" id="flagged" style="color:#ffb35a">0</div><div class="muted">አይታገዱም — ሽልማት ከመስጠትዎ በፊት ይመርምሩ</div></div></div>
<div class="grid" style="margin-top:12px"><div class="card"><b>ጾታ</b><div id="gpie"></div></div><div class="card"><b>የእድሜ ክልል</b><div id="ages"></div></div><div class="card"><b>አካባቢ (ከፍተኛ 8)</b><div id="locs"></div></div></div>
<div class="card" style="margin-top:12px"><b>የዕለት ምዝገባ</b><div id="daily"></div></div></section>
<section id="t-people" class="hide"><div class="card"><div style="display:flex;gap:8px;flex-wrap:wrap"><input id="q" placeholder="ፈልግ (ስም፣ ስልክ፣ ኮድ)" style="flex:1;min-width:200px"><select id="fs" style="width:auto"><option value="">ሁሉም</option><option value="active">active</option><option value="removed">removed</option><option value="disqualified">disqualified</option><option value="flag">⚠ ለግምገማ</option></select><a class="btn small" id="csv">CSV / Excel አውርድ</a></div>
<div style="overflow:auto;margin-top:10px"><table><thead><tr><th>#</th><th>ስም</th><th>ስልክ</th><th>ፌስቡክ</th><th>ጾታ</th><th>እድሜ</th><th>አካባቢ</th><th>ሰዓት (UTC)</th><th>ሁኔታ</th><th>⚠</th><th></th></tr></thead><tbody id="tb"></tbody></table></div></div></section>
<section id="t-draw" class="hide"><div class="card"><p id="dinfo" class="muted"></p><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button class="btn small" id="freeze">ምዝገባውን አሁን ዝጋ</button><button class="btn" id="livebtn">🎥 የቀጥታ ስርጭት ዕጣ ጀምር</button><button class="btn small danger" id="disq">አሸናፊ ሰርዝ → ከታች ያሉት ያድጋሉ</button></div><div id="dres" style="margin-top:14px"></div></div></section>
<section id="t-set" class="hide"><div class="card" style="display:grid;gap:10px"><label>ርዕስ<input id="s_title"></label><label>ሽልማት<input id="s_prize"></label><label>መግለጫ<input id="s_tag"></label>
<label><input type="checkbox" id="s_open" style="width:auto"> ምዝገባ ክፍት</label><label><input type="checkbox" id="s_showcnt" style="width:auto"> የተመዝጋቢዎችን ቁጥር ለሕዝብ አሳይ</label><label>Facebook<input id="s_fb"></label><label>TikTok<input id="s_tt"></label><label>Telegram<input id="s_tg"></label><label>YouTube<input id="s_yt"></label>
<label>ህጎች (በየመስመሩ አንድ)<textarea id="s_rules"></textarea></label><label>የግላዊነት ማስታወሻ<textarea id="s_priv" style="min-height:80px"></textarea></label><button class="btn" id="save">አስቀምጥ</button>
<hr style="border-color:rgba(255,255,255,.1);margin:10px 0"><b>ዘመቻው ሲያልቅ (ሽልማቱ ከተከፈለ በኋላ)</b><p class="muted">ሁሉንም የተሳታፊዎች የግል መረጃ ይሰርዛል፤ አዲስ ዙር ይጀምራል።</p><input id="erasec" placeholder="ERASE ብለው ይጻፉ"><button class="btn small danger" id="erase">መረጃውን ሰርዝ</button></div></section>
<section id="t-log" class="hide"><div class="card"><table><tbody id="lg"></tbody></table></div></section></div></div>
<div id="live"><img src="/reward/logo.png" alt=""><div class="gold" style="font-size:5vmin;font-weight:900;margin-top:2vh">ሚዛን ሪዋርድ · ዕጣ</div><div id="roll" class="gold">#000</div><div id="wname"></div><div id="backs"></div><button class="btn small" id="lclose" style="position:fixed;top:12px;right:12px">×</button></div>
<script nonce="${nonce}">(()=>{const A=${JSON.stringify(A)},$=i=>document.getElementById(i);let D=null;
const el=(tag,txt,attrs)=>{const e=document.createElement(tag);if(txt!=null)e.textContent=txt;if(attrs)for(const k in attrs)e.setAttribute(k,attrs[k]);return e};
const call=async(p,body)=>{const r=await fetch(A+p,{method:body?"POST":"GET",headers:body?{"Content-Type":"application/json"}:{},body:body?JSON.stringify(body):undefined,credentials:"same-origin"});const j=await r.json().catch(()=>({}));if(r.status===401){$("app").classList.add("hide");$("login").classList.remove("hide")}if(!r.ok)throw new Error(j.message||r.status);return j};
const pad=n=>(D&&D.codes&&D.codes[n])||"#"+String(n).padStart(3,"0");
function bars(box,obj,max){box.textContent="";const tot=Object.values(obj).reduce((a,b)=>a+b,0)||1;Object.entries(obj).sort((a,b)=>b[1]-a[1]).slice(0,max||8).forEach(([k,v])=>{const r=el("div",null,{style:"margin:6px 0"});r.appendChild(el("div",k+" · "+v+" ("+Math.round(100*v/tot)+"%)",{class:"muted"}));const b=el("div",null,{style:"height:10px;border-radius:9px;background:#122444"});b.appendChild(el("div",null,{style:"height:100%;border-radius:9px;background:linear-gradient(90deg,#b88a1d,#ffe48a);width:"+(100*v/tot)+"%"}));r.appendChild(b);box.appendChild(r)})}
function pie(box,obj){box.textContent="";const tot=Object.values(obj).reduce((a,b)=>a+b,0);if(!tot){box.appendChild(el("p","—",{class:"muted"}));return}const C=["#e0b53a","#4aa3ff","#9aa3b5","#e05a7a"];let a0=-Math.PI/2;const ns="http://www.w3.org/2000/svg",s=document.createElementNS(ns,"svg");s.setAttribute("viewBox","0 0 120 120");s.setAttribute("width","150");
Object.entries(obj).forEach(([k,v],i)=>{const a1=a0+2*Math.PI*v/tot,x0=60+50*Math.cos(a0),y0=60+50*Math.sin(a0),x1=60+50*Math.cos(a1),y1=60+50*Math.sin(a1),p=document.createElementNS(ns,"path");p.setAttribute("d",v===tot?"M60 10a50 50 0 1 0 .01 0Z":"M60 60L"+x0+" "+y0+"A50 50 0 "+(a1-a0>Math.PI?1:0)+" 1 "+x1+" "+y1+"Z");p.setAttribute("fill",C[i%4]);s.appendChild(p);a0=a1});box.appendChild(s);
Object.entries(obj).forEach(([k,v],i)=>box.appendChild(el("div","● "+k+" · "+v,{style:"color:"+C[i%4]+";font-size:13px"})))}
function render(){const d=D,s=d.state;$("total").textContent=d.stats.total;$("tgt").textContent="ዕጣ፦ 4ቱም መድረኮች 100,000 ሲሞሉ";$("st").textContent=s.lottery_drawn?"ዕጣ ወጥቷል":s.frozen_at?"ምዝገባ ተዘግቷል":s.registration_open?"ምዝገባ ክፍት":"ቆሟል";
pie($("gpie"),d.stats.gender);bars($("ages"),d.stats.age);bars($("locs"),d.stats.location,8);bars($("daily"),d.stats.daily,60);
const q=$("q").value.trim().toLowerCase(),fs=$("fs").value,tb=$("tb");tb.textContent="";$("flagged").textContent=d.stats.flagged;d.rows.filter(r=>(!fs||(fs==="flag"?r.flag:r.status===fs))&&(!q||(r.full_name+" "+r.phone_number+" "+r.ticket_code+" "+r.profile_url).toLowerCase().includes(q))).forEach(r=>{const tr=el("tr");
[pad(r.ticket_number)+(r.is_winner?" 🏆":""),r.full_name,r.phone_number].forEach(x=>tr.appendChild(el("td",x)));const td=el("td");const a=el("a","ፕሮፋይል",{href:"https://www."+r.profile_url,target:"_blank",rel:"noopener noreferrer"});td.appendChild(a);tr.appendChild(td);
[r.gender||"",r.age_group||"",r.location||"",String(r.timestamp).replace("T"," ").slice(0,19),r.status,(r.same_ip>1?"ኔትዎርክ ×"+r.same_ip+" ("+r.net+") ":"")+(r.same_dev>1?"መሣሪያ ×"+r.same_dev:"")].forEach(x=>tr.appendChild(el("td",x)));if(r.flag)tr.style.background="rgba(255,179,90,.08)";const tdb=el("td");if(!s.frozen_at){const b=el("button",r.status==="active"?"አስወግድ":"መልስ",{class:"btn small"});b.onclick=async()=>{const why=r.status==="active"?prompt("ምክንያት?"):"";if(why===null)return;await call("/participant/"+r.ticket_number,{status:r.status==="active"?"removed":"active",reason:why});load()};tdb.appendChild(b)}tr.appendChild(tdb);tb.appendChild(tr)});
$("dinfo").textContent=s.frozen_at?"ምዝገባ የተዘጋው፦ "+s.frozen_at+" · commitment፦ "+s.commitment:"ምዝገባ ገና ክፍት ነው ("+d.stats.total+" ተሳታፊዎች)። 4ቱም መድረኮች (ፌስቡክ፣ ቲክቶክ፣ ዩቲዩብ፣ ቴሌግራም) እያንዳንዳቸው 100,000 ሲሞሉ ብቻ 'ምዝገባውን አሁን ዝጋ' ይጫኑ፤ ከዚያ ዕጣውን በቀጥታ ስርጭት ያውጡ።";
$("freeze").disabled=!!s.frozen_at;$("livebtn").disabled=!s.frozen_at;$("disq").disabled=!s.lottery_drawn;const R=$("dres");R.textContent="";
if(s.lottery_drawn){const p=JSON.parse(s.picks||"[]"),ff=d.forfeits||[],live=p.filter(t=>!ff.includes(t));["🥇 1ኛ","🥈 2ኛ","🥉 3ኛ"].forEach((m,i)=>{if(live[i])R.appendChild(el("div",m+"፦ "+pad(live[i]),{class:"gold",style:"font-size:22px;font-weight:900"}))});
if(ff.length)R.appendChild(el("div","የተሰረዙ፦ "+ff.map(pad).join(", "),{class:"muted",style:"margin-top:6px"}));R.appendChild(el("div","ቀጣይ ተጠባባቂዎች (በቅደም ተከተል)፦ "+(live.slice(3,8).map(pad).join(" → ")||"—"),{class:"muted"}));R.appendChild(el("div","seed፦ "+(s.seed||""),{class:"muted",style:"word-break:break-all"}))}
const st=d.settings;$("s_title").value=st.title;$("s_prize").value=st.prize;$("s_tag").value=st.tagline;$("s_open").checked=!!s.registration_open;$("s_showcnt").checked=!!d.showCount;$("s_fb").value=st.links.facebook||"";$("s_tt").value=st.links.tiktok||"";$("s_tg").value=st.links.telegram||"";$("s_yt").value=st.links.youtube||"";$("s_rules").value=st.rules.join("\\n");$("s_priv").value=st.privacy}
async function load(){D=await call("/data");$("login").classList.add("hide");$("app").classList.remove("hide");render()}
$("go").onclick=async()=>{$("lerr").textContent="";try{await call("/login",{password:$("pw").value});$("pw").value="";load()}catch(e){$("lerr").textContent=e.message}};$("pw").onkeydown=e=>{if(e.key==="Enter")$("go").click()};
$("out").onclick=async()=>{await call("/logout",{}).catch(()=>{});location.reload()};$("csv").href=A+"/export.csv";
document.querySelectorAll("#tabs button").forEach(b=>b.onclick=async()=>{document.querySelectorAll("#tabs button").forEach(x=>x.classList.toggle("on",x===b));["dash","people","draw","set","log"].forEach(t=>$("t-"+t).classList.toggle("hide",t!==b.dataset.t));if(b.dataset.t==="log"){const j=await call("/log");const lg=$("lg");lg.textContent="";j.items.forEach(l=>{const tr=el("tr");[String(l.at).replace("T"," ").slice(0,19),l.action,l.notes].forEach(x=>tr.appendChild(el("td",x)));lg.appendChild(tr)})}});
$("q").oninput=render;$("fs").onchange=render;
$("save").onclick=async()=>{try{await call("/settings",{title:$("s_title").value,prize:$("s_prize").value,tagline:$("s_tag").value,open:$("s_open").checked,showCount:$("s_showcnt").checked,links:{facebook:$("s_fb").value,tiktok:$("s_tt").value,telegram:$("s_tg").value,youtube:$("s_yt").value},rules:$("s_rules").value.split("\\n"),privacy:$("s_priv").value});alert("ተቀምጧል");load()}catch(e){alert(e.message)}};
$("freeze").onclick=async()=>{if(!confirm("ምዝገባውን አሁን መዝጋት? ከዚያ በኋላ ማንም መመዝገብ አይችልም።"))return;try{await call("/freeze",{});load()}catch(e){alert(e.message)}};
$("disq").onclick=async()=>{const place=prompt("የትኛው ደረጃ? 1፣ 2 ወይም 3 ይጻፉ");if(!place)return;const why=prompt("ለምን? (ለምሳሌ፦ በ48 ሰዓት ምላሽ አልሰጠም / 4ቱንም አልተከተለም)");if(!why)return;if(!confirm(place+"ኛው አሸናፊ ይሰረዛል፤ ከእርሱ በታች ያሉት አንድ ደረጃ ያድጋሉ፣ ቀጣዩ ተጠባባቂ 3ኛ ይሆናል። እርግጠኛ ነዎት?"))return;try{const j=await call("/disqualify",{place:Number(place),reason:why});alert("አሁን፦ 1ኛ "+pad(j.winners[0])+" · 2ኛ "+pad(j.winners[1])+" · 3ኛ "+pad(j.winners[2]));load()}catch(e){alert(e.message)}};
$("erase").onclick=async()=>{if(!confirm("ሁሉንም የተሳታፊዎች መረጃ በቋሚነት መሰረዝ?"))return;try{await call("/erase",{confirm:$("erasec").value});alert("ተሰርዟል");load()}catch(e){alert(e.message)}};
$("lclose").onclick=()=>$("live").classList.remove("on");
$("livebtn").onclick=async()=>{if(!D.state.lottery_drawn&&!confirm("ዕጣውን አሁን ማውጣት? (አንድ ጊዜ ብቻ ይወጣል)"))return;const L=$("live");L.classList.add("on");$("wname").textContent="";$("backs").textContent="";
let res;try{res=await call("/draw",{})}catch(e){alert(e.message);L.classList.remove("on");return}(res.list||[]).forEach(x=>{if(x.c){D.codes=D.codes||{};D.codes[x.t]=x.c}});const pool=(res.list||[]).map(x=>x.t);const roll=$("roll");
const W=res.result.winners||[],M=["🥇 1ኛ · 100,000 ብር / $555.55","🥈 2ኛ · 50,000 ብር / $277.77","🥉 3ኛ · 30,000 ብር / $166.68"],done=[];
const reveal=k=>{const w=W[k];if(!w){load();return}let t0=performance.now();$("wname").textContent=M[w.place-1]+" …";
const spin=()=>{const e=performance.now()-t0,speed=Math.max(40,40+e/20);if(e<6000){roll.textContent=pad(pool[Math.floor(Math.random()*pool.length)]||0);setTimeout(spin,speed)}else{roll.textContent=pad(w.t);$("wname").textContent=M[w.place-1]+"  ·  "+(w.n||"")+"  ·  "+(w.p||"");
done.unshift(M[w.place-1].split(" · ")[0]+" "+pad(w.t)+" "+(w.n||""));$("backs").textContent=done.join("   ·   ");setTimeout(()=>reveal(k-1),4000)}};spin()};reveal(W.length-1)};
load().catch(()=>{})})();</script></body></html>`;
}
