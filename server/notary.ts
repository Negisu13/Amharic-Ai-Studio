// "NBS Arizona Notary — Negisu Berihun Sisay" — a standalone, isolated website module (own routes, own tables notary_*,
// own admin). It does not use or change the Amharic page, the English page, Mizan Desk, Mizan Reward, Heal Patrol or mmizanmedia.com.
// Served at /notary on the Railway app, and at the root of any host that starts with "notary." or is listed in NOTARY_HOSTS
// (for a future own domain).
//
// Arizona law built in (Arizona Notary Public Reference Manual, Oct 2026):
// • Until the commission is issued, the site is in PENDING mode: no notarial services are offered or booked, only a
//   "notify me" list — acting or advertising as a notary before commissioning is unlawful (A.R.S. §§ 41-333, 13-2406, 41-273(B)).
// • The A.R.S. § 41-273(D) statement appears prominently in each language used (English + Amharic).
// • Fee schedule posted per A.A.C. R2-12-1102 (Exhibit 1): no charge up to $10 per signature / page / act; mileage only at the
//   state employee rate; no service or transaction fees (A.R.S. §§ 41-316, 38-412, 38-413).
// • Never "notario"/"notario publico", no immigration help, no document drafting, no legal advice, no remote online notarization
//   (needs separate Secretary of State authorization), no apostilles (Secretary of State only).
import type { Express, Request, Response, NextFunction } from "express";
import crypto from "node:crypto";
import pg from "pg";

// ---------- storage ----------
const DB_URL = process.env.NOTARY_DATABASE_URL || process.env.DATABASE_URL || "";
function poolConfig(url: string): pg.PoolConfig {
  const u = new URL(url); const h = u.hostname;
  const local = h === "localhost" || h === "127.0.0.1" || h.endsWith(".railway.internal") || u.searchParams.has("host");
  u.searchParams.delete("sslmode");
  return { connectionString: u.toString(), max: 3, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000, ssl: local ? undefined : { rejectUnauthorized: false } };
}
const pool = DB_URL ? new pg.Pool(poolConfig(DB_URL)) : null;
pool?.on("error", (e) => console.error("[notary] postgres:", e.message));
let dbOk = false;
const ready = (async () => {
  if (!pool) return;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS notary_settings (k TEXT PRIMARY KEY, v JSONB NOT NULL);
      CREATE TABLE IF NOT EXISTS notary_requests (id BIGSERIAL PRIMARY KEY, kind TEXT NOT NULL, service TEXT NOT NULL DEFAULT '', name TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', pref_date TEXT NOT NULL DEFAULT '', pref_time TEXT NOT NULL DEFAULT '',
        place TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '', signers INT NOT NULL DEFAULT 1, lang TEXT NOT NULL DEFAULT 'en', notes TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'new', ip_hash TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS notary_posts (id BIGSERIAL PRIMARY KEY, title_en TEXT NOT NULL DEFAULT '', body_en TEXT NOT NULL DEFAULT '',
        title_am TEXT NOT NULL DEFAULT '', body_am TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT now());`);
    dbOk = true;
  } catch (e: any) { console.error("[notary] tables:", e?.message || e); }
})();
type Settings = { commission: string; county: string; expires: string; phone: string; email: string; area: string;
  feeAck: number; feeCopy: number; feeOath: number; mileage: boolean; paused: boolean; pauseEn: string; pauseAm: string };
const DEFAULTS: Settings = { commission: "", county: "", expires: "", phone: "", email: "", area: "Phoenix metro, Arizona", feeAck: 10, feeCopy: 10, feeOath: 10, mileage: true, paused: false, pauseEn: "", pauseAm: "" };
const mem = { settings: { ...DEFAULTS }, requests: [] as any[], posts: [] as any[] };
type Post = { id: number; title_en: string; body_en: string; title_am: string; body_am: string; created_at: string };
async function getPosts(limit = 10): Promise<Post[]> {
  await ready;
  if (!dbOk) return [...mem.posts].reverse().slice(0, limit);
  return (await pool!.query("SELECT id,title_en,body_en,title_am,body_am,created_at FROM notary_posts ORDER BY id DESC LIMIT $1", [limit])).rows;
}
async function getSettings(): Promise<Settings> {
  await ready;
  if (!dbOk) return mem.settings;
  const r = (await pool!.query("SELECT v FROM notary_settings WHERE k='main'")).rows[0];
  return { ...DEFAULTS, ...(r?.v || {}) };
}
async function saveSettings(s: Settings) {
  if (!dbOk) { mem.settings = s; return; }
  await pool!.query("INSERT INTO notary_settings(k,v) VALUES ('main',$1) ON CONFLICT (k) DO UPDATE SET v=EXCLUDED.v", [JSON.stringify(s)]);
}
/** live = commissioned: a commission number, county and a future expiry date are on file */
const isLive = (s: Settings) => !!s.commission && !!s.county && !!s.expires && new Date(s.expires + "T23:59:59") > new Date();

// ---------- helpers ----------
const esc = (s: any) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const clip = (v: any, n: number) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);
// behind the Cloudflare Worker for the own domain, the visitor's IP arrives in x-nbs-ip (trusted only with the shared key)
const PROXY_KEY = process.env.NOTARY_PROXY_KEY || "";
const viaProxy = (req: Request) => !!PROXY_KEY && String(req.headers["x-nbs-key"] || "") === PROXY_KEY;
const ipOf = (req: Request) => (viaProxy(req) && req.headers["x-nbs-ip"] ? String(req.headers["x-nbs-ip"]) : String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim());
const SECRET = process.env.NOTARY_SECRET || process.env.NOTARY_ADMIN_PASSWORD || crypto.randomBytes(32).toString("hex");
const hash = (s: string) => crypto.createHmac("sha256", SECRET).update(s).digest("hex").slice(0, 24);
const hostOf = (req: Request) => String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim().toLowerCase();
const HOSTS = (process.env.NOTARY_HOSTS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
const ownHost = (req: Request) => { const h = hostOf(req).replace(/:\d+$/, ""); return h.startsWith("notary.") || HOSTS.includes(h); };
const hits = new Map<string, number[]>();
function limited(key: string, max: number, windowMs: number) {
  const t = Date.now(); const a = (hits.get(key) || []).filter((x) => t - x < windowMs); a.push(t); hits.set(key, a);
  if (hits.size > 5000) hits.clear();
  return a.length > max;
}
function headers(res: Response, nonce: string, noindex: boolean) {
  res.removeHeader("X-Powered-By");
  res.setHeader("Content-Security-Policy", `default-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; style-src-attr 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'`);
  res.setHeader("X-Frame-Options", "DENY"); res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin"); res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cache-Control", "no-store");
  if (noindex) res.setHeader("X-Robots-Tag", "noindex, nofollow");
}
function sameOrigin(req: Request) {
  const o = String(req.headers.origin || req.headers.referer || "");
  try { if (!o) return false; const h = new URL(o).host.toLowerCase(); return h === String(req.headers["x-forwarded-host"] || req.headers.host).toLowerCase() || HOSTS.includes(h); } catch { return false; }
}

// ---------- the required statements ----------
const STATEMENT_EN = "I am not an attorney licensed to practice law in this state. I am not allowed to draft legal records, give advice on legal matters, including immigration, or charge a fee for those activities.";
const STATEMENT_AM = "እኔ በዚህ ግዛት (አሪዞና) ሕግን ለመተግበር ፈቃድ ያለኝ ጠበቃ አይደለሁም። ሕጋዊ ሰነዶችን ማዘጋጀት፣ ኢሚግሬሽንን ጨምሮ በሕግ ጉዳዮች ላይ ምክር መስጠት ወይም ለእነዚህ ተግባራት ክፍያ መጠየቅ አይፈቀድልኝም።";
const NAME = "Negisu Berihun Sisay";
const OG_IMG = (HOSTS[0] ? `https://${HOSTS[0]}` : "") + "/notary/og.jpg";
const BRAND = "NBS Arizona Notary";
const BIZ_EMAIL = "info@nbsarizonanotary.com";

const SERVICES: { id: string; en: string; am: string; den: string; dam: string }[] = [
  { id: "ack", en: "Acknowledgment", am: "የፊርማ እውቅና (Acknowledgment)", den: "You declare that you signed the document. It may be signed before you arrive; you must still appear in person with valid ID.", dam: "ሰነዱን እርስዎ እንደፈረሙ ያረጋግጣሉ። አስቀድሞ ተፈርሞ ሊመጣ ይችላል፤ ግን በአካል ከሕጋዊ መታወቂያ ጋር መቅረብ ግዴታ ነው።" },
  { id: "jurat", en: "Jurat (oath or affirmation)", am: "ቃለ መሐላ ያለበት ማረጋገጫ (Jurat)", den: "You swear or affirm the contents are true and sign in front of the notary. The document must be complete with no blank spaces.", dam: "ይዘቱ እውነት መሆኑን በመሐላ ያረጋግጣሉ፤ በኖተሪው ፊት ይፈርማሉ። ሰነዱ ባዶ ቦታ የሌለበት የተሟላ መሆን አለበት።" },
  { id: "copy", en: "Copy certification", am: "የቅጂ ማረጋገጫ", den: "The notary personally copies your original document. Not for birth, death, marriage, divorce, court records or recorded deeds — those come from the issuing office.", dam: "ኖተሪው ከዋናው ሰነድ በራሱ ቅጂ ያወጣል። የልደት፣ የሞት፣ የጋብቻ፣ የፍቺ፣ የፍርድ ቤት መዝገቦችና የተመዘገቡ የቤት ሰነዶችን አያካትትም — እነዚህ ከሰጪው መሥሪያ ቤት ይገኛሉ።" },
  { id: "witness", en: "Signature witnessing", am: "ፊርማን በዓይን መመስከር", den: "You sign in the notary's presence and the notary attests to it.", dam: "በኖተሪው ፊት ይፈርማሉ፤ ኖተሪው ይመሰክራል።" },
  { id: "oath", en: "Oath or affirmation", am: "ቃለ መሐላ / ማረጋገጫ", den: "The notary administers an oath or affirmation.", dam: "ኖተሪው ቃለ መሐላ ወይም ማረጋገጫ ያስፈጽማል።" },
  { id: "mobile", en: "Mobile notary (within Arizona)", am: "ተንቀሳቃሽ ኖተሪ (በአሪዞና ውስጥ)", den: "The notary comes to you anywhere in Arizona. Only travel mileage at the Arizona state employee rate may be added.", dam: "ኖተሪው ወደ እርስዎ ይመጣል (በአሪዞና ውስጥ ብቻ)። ተጨማሪ ሊጠየቅ የሚችለው የጉዞ ኪሎሜትር ክፍያ በአሪዞና የመንግሥት ሠራተኛ ተመን ብቻ ነው።" },
];

const FAQ: [string, string, string, string][] = [
  ["What does a notary do?", "A notary is an impartial witness. The notary checks your identity, makes sure you understand and are signing willingly, and records the act in a journal. A notary does not check whether a document is true or legal.",
   "ኖተሪ ምን ይሠራል?", "ኖተሪ ገለልተኛ ምስክር ነው። ማንነትዎን ያረጋግጣል፣ በፈቃድዎና ተረድተው መፈረምዎን ያያል፣ ድርጊቱንም በመዝገብ ይጽፋል። ሰነዱ እውነት ወይም ሕጋዊ መሆኑን አያረጋግጥም።"],
  ["Can you help me fill in or choose my document?", "No. Only an attorney can prepare legal documents or advise which form you need. Please bring your document already prepared.",
   "ሰነዴን እንድሞላ ወይም እንድመርጥ ትረዱኛላችሁ?", "አይቻልም። ሕጋዊ ሰነድ ማዘጋጀት ወይም የትኛው ቅጽ እንደሚያስፈልግ መምከር የሚችለው ጠበቃ ብቻ ነው። ሰነድዎን አዘጋጅተው ይምጡ።"],
  ["Can a family member sign for me, or can I sign over video?", "No. Every signer must appear in person in front of the notary with valid photo ID.",
   "ቤተሰቤ በእኔ ፋንታ መፈረም ይችላል? በቪዲዮስ?", "አይቻልም። እያንዳንዱ ፈራሚ ሕጋዊ የፎቶ መታወቂያ ይዞ በኖተሪው ፊት በአካል መቅረብ አለበት።"],
  ["My document is in Amharic. Can it be notarized?", "The notary must be able to read the notarial certificate, which must be in English. The document itself may be in another language. Bring a translator who attends in person if you do not speak English.",
   "ሰነዴ በአማርኛ ነው። ኖተሪ ማድረግ ይቻላል?", "የኖተሪው ማረጋገጫ ክፍል (certificate) በእንግሊዝኛ መሆን አለበት፤ ሰነዱ ራሱ በሌላ ቋንቋ ሊሆን ይችላል። እንግሊዝኛ የማይናገሩ ከሆነ በአካል የሚገኝ አስተርጓሚ ይዘው ይምጡ።"],
  ["Do you do apostilles or documents for use in Ethiopia?", "Apostilles and authentications are issued only by the Arizona Secretary of State. A notary can notarize a signature first when that step is required; ask the office that will receive the document what it needs.",
   "አፖስቲል ወይም ለኢትዮጵያ የሚሆን ሰነድ ትሠራላችሁ?", "አፖስቲልና ማረጋገጫ የሚሰጠው በአሪዞና የግዛት ጸሐፊ (Secretary of State) ብቻ ነው። ያ ደረጃ ሲያስፈልግ ኖተሪው መጀመሪያ ፊርማውን ማረጋገጥ ይችላል፤ ሰነዱን የሚቀበለውን መሥሪያ ቤት የሚፈልገውን ይጠይቁ።"],
  ["Can the notary refuse?", "Yes. A notary must refuse if the signer cannot be identified, does not appear to understand, seems pressured, or the document has blank spaces.",
   "ኖተሪው ሊከለክል ይችላል?", "አዎ። ፈራሚው መለየት ካልተቻለ፣ ያልተረዳ ወይም የተገደደ ከመሰለ፣ ወይም ሰነዱ ባዶ ቦታ ካለው ኖተሪው መከልከል አለበት።"],
];

function css() {
  return `:root{--g:#0f3d2e;--gold:#c9a227;--ink:#1d2421;--mut:#5b6660;--bg:#f7f5ef;--card:#fff;--line:#e4e0d4}
*{box-sizing:border-box}body{margin:0;font-family:"Noto Sans Ethiopic","Noto Sans",system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--ink);background:var(--bg);line-height:1.55}
a{color:var(--g)}.wrap{max-width:880px;margin:0 auto;padding:0 18px}
header{background:var(--g);color:#fff;padding:18px 0 22px}header .brand{display:flex;gap:12px;align-items:center}
.seal.mk{width:72px;height:72px;padding:0;border:0;background:#fff;object-fit:cover}@media(min-width:700px){.seal.mk{width:84px;height:84px}}.seal{width:46px;height:46px;border-radius:50%;border:2px solid var(--gold);display:grid;place-items:center;font-weight:800;color:var(--gold);font-size:15px;flex:none}
header h1{font-size:20px;margin:0}header p{margin:2px 0 0;font-size:13px;opacity:.9}
.lang{margin-left:auto;display:flex;flex:none;border:1px solid rgba(255,255,255,.5);border-radius:999px;overflow:hidden}.lang button{background:none;border:0;color:#fff;padding:5px 11px;font:inherit;font-size:13px;cursor:pointer}.lang button.on{background:var(--gold);color:#1b1b1b}
.notice{background:#fff7e0;border:1px solid #e9cf7a;border-radius:12px;padding:12px 14px;margin:16px 0;font-size:14px}
.notice.live{background:#eaf6ef;border-color:#9fd0b3}.notice.pause{background:#fdecea;border-color:#f1a9a0;margin-top:0}.post{margin-bottom:10px}.post h3{margin:2px 0 6px;font-size:16px}.post p{margin:0;white-space:pre-line;font-size:14.5px}.pd{font-size:12px;color:var(--mut)}section.first{margin-top:6px}.mail{font-size:14.5px;margin:12px 0 0}.faq{background:#fff;border:1px solid var(--line);border-radius:12px;padding:10px 14px;margin-bottom:8px}.faq summary{font-weight:600;cursor:pointer}.faq p{margin:8px 0 2px;font-size:14px}.cta{position:fixed;left:0;right:0;bottom:0;display:flex;gap:8px;padding:10px 14px;background:rgba(15,61,46,.96)}.cta a{flex:1;text-align:center;background:var(--gold);color:#1b1b1b;font-weight:700;text-decoration:none;border-radius:10px;padding:10px}@media(min-width:700px){.cta{display:none}}@media(max-width:699px){footer{padding-bottom:84px}}
.stmt{background:#fff;border:2px solid var(--g);border-radius:12px;padding:12px 14px;margin:14px 0;font-size:14px}
.stmt b{display:block;margin-bottom:4px}
section{margin:22px 0}h2{font-size:18px;margin:0 0 10px;color:var(--g)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
.card h3{margin:0 0 4px;font-size:15px}.card p{margin:0;font-size:13.5px;color:var(--mut)}
.card button{margin-top:8px}
button.pri{background:var(--g);color:#fff;border:0;border-radius:10px;padding:10px 14px;font:inherit;font-weight:700;cursor:pointer}
button.pri:disabled{opacity:.5;cursor:not-allowed}button.sec{background:#fff;border:1px solid var(--g);color:var(--g);border-radius:10px;padding:8px 12px;font:inherit;cursor:pointer}
table{width:100%;border-collapse:collapse;background:#fff;border-radius:12px;overflow:hidden;font-size:14px}td,th{border-bottom:1px solid var(--line);padding:9px 10px;text-align:left}th{background:#f0ede3}
form .row{display:grid;grid-template-columns:1fr 1fr;gap:10px}@media(max-width:560px){form .row{grid-template-columns:1fr}}
label{display:block;font-size:13px;font-weight:600;margin:8px 0 3px}input,select,textarea{width:100%;padding:10px;border:1px solid #cfcabb;border-radius:10px;font:inherit;background:#fff}
.chips{display:flex;flex-wrap:wrap;gap:6px}.chips button{border:1px solid var(--line);background:#fff;border-radius:999px;padding:7px 12px;font:inherit;font-size:13.5px;cursor:pointer}.chips button.on{background:var(--g);color:#fff;border-color:var(--g)}
.hp{position:absolute;left:-9999px}.ok{background:#eaf6ef;border:1px solid #9fd0b3;border-radius:12px;padding:12px;margin-top:10px}.err{color:#b42318;font-size:14px;margin-top:8px}
ul.tight{margin:4px 0;padding-left:20px;font-size:14px}footer{border-top:1px solid var(--line);margin-top:30px;padding:18px 0 40px;font-size:12.5px;color:var(--mut)}

.logo{text-align:center;margin:18px 0 4px}.logo img{width:min(320px,80%);height:auto;border-radius:50%}
.hero{margin:14px 0 4px;border-radius:14px;overflow:hidden;height:230px;background:#e9e2cf}.hero img{width:100%;height:100%;object-fit:cover;object-position:50% 62%;display:block}@media(min-width:700px){.hero{height:300px}}
[data-l="am"] .en{display:none}[data-l="en"] .am{display:none}`;
}

function page(s: Settings, nonce: string, base: string, posts: Post[] = []) {
  const live = isLive(s);
  const paused = live && s.paused;
  const fee = (n: number) => (n > 0 ? `$${n.toFixed(2)}` : "No charge");
  const feeAm = (n: number) => (n > 0 ? `$${n.toFixed(2)}` : "ያለ ክፍያ");
  const svc = SERVICES.map((x) => `<div class="card"><h3><span class="en">${esc(x.en)}</span><span class="am">${esc(x.am)}</span></h3><p class="en">${esc(x.den)}</p><p class="am">${esc(x.dam)}</p>${live && !paused ? `<button class="sec" data-pick="${x.id}"><span class="en">Book this</span><span class="am">ይህን ያዙ</span></button>` : ""}</div>`).join("");
  const chips = SERVICES.map((x) => `<button type="button" data-svc="${x.id}"><span class="en">${esc(x.en)}</span><span class="am">${esc(x.am)}</span></button>`).join("");
  const commission = live ? `<div class="notice live"><b class="en">Commissioned Arizona Notary Public</b><b class="am">በአሪዞና የተሾሙ ኖተሪ ፐብሊክ</b><br>${esc(NAME)} · <span class="en">Commission No.</span><span class="am">የሹመት ቁጥር</span> ${esc(s.commission)} · ${esc(s.county)} County · <span class="en">Expires</span><span class="am">የሚያበቃው</span> ${esc(s.expires)}<br><span class="en">Verify at azsos.gov → Search for Notaries.</span><span class="am">በ azsos.gov → «Search for Notaries» ማረጋገጥ ይችላሉ።</span></div>`
    : `<div class="notice"><b class="en">Notary commission pending</b><b class="am">የኖተሪ ሹመት በሂደት ላይ ነው</b><br><span class="en">The application for an Arizona notary commission has been filed with the Arizona Secretary of State and is being processed. <b>No notarial services are offered and no appointments are booked until the commission is issued.</b> Leave your contact details below to be told when bookings open.</span><span class="am">የአሪዞና የኖተሪ ሹመት ማመልከቻ ለአሪዞና የግዛት ጸሐፊ (Secretary of State) ገብቶ በሂደት ላይ ነው። <b>ሹመቱ እስኪሰጥ ድረስ ምንም የኖተሪ አገልግሎት አይሰጥም፣ ቀጠሮም አይያዝም።</b> ቀጠሮ መያዝ ሲጀመር እንድናሳውቅዎ አድራሻዎን ከታች ይተዉ።</span></div>`;
  const pauseBox = `<div class="notice pause"><b class="en">Bookings are paused for now</b><b class="am">ቀጠሮ መያዝ ለጊዜው ተቋርጧል</b>${s.pauseEn ? `<br><span class="en">${esc(s.pauseEn)}</span>` : ""}${s.pauseAm || s.pauseEn ? `<br><span class="am">${esc(s.pauseAm || s.pauseEn)}</span>` : ""}<br><span class="en">Leave your contact details and you will be told when bookings resume.</span><span class="am">አድራሻዎን ይተዉ፤ ቀጠሮ እንደገና ሲጀመር እናሳውቅዎታለን።</span></div>`;
  const postsHtml = posts.length ? `<section><h2><span class="en">Announcements</span><span class="am">ማስታወቂያዎች</span></h2>${posts.map((p) => {
    const d = new Date(p.created_at).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "America/Phoenix" });
    const tA = p.title_am || p.title_en, bA = p.body_am || p.body_en;
    return `<article class="card post"><div class="pd">${esc(d)}</div><h3><span class="en">${esc(p.title_en || tA)}</span><span class="am">${esc(tA)}</span></h3><p class="en">${esc(p.body_en || bA)}</p><p class="am">${esc(bA)}</p></article>`;
  }).join("")}</section>` : "";
  const form = live && !paused ? `
  <form id="f" autocomplete="on" novalidate>
    <div class="chips" id="chips">${chips}</div>
    <div class="row"><div><label for="date"><span class="en">Preferred date</span><span class="am">የሚመርጡት ቀን</span></label><input id="date" name="pref_date" type="date" required></div>
    <div><label for="time"><span class="en">Preferred time</span><span class="am">የሚመርጡት ሰዓት</span></label><select id="time" name="pref_time"><option value="morning">Morning / ጠዋት</option><option value="afternoon">Afternoon / ከሰዓት</option><option value="evening">Evening / ምሽት</option></select></div></div>
    <div class="row"><div><label for="name"><span class="en">Full name</span><span class="am">ሙሉ ስም</span></label><input id="name" name="name" required maxlength="80" autocomplete="name"></div>
    <div><label for="phone"><span class="en">Phone</span><span class="am">ስልክ</span></label><input id="phone" name="phone" type="tel" required maxlength="25" autocomplete="tel"></div></div>
    <details><summary class="en">More details (optional)</summary><summary class="am">ተጨማሪ ዝርዝር (አማራጭ)</summary>
      <div class="row"><div><label for="email">Email</label><input id="email" name="email" type="email" maxlength="120" autocomplete="email"></div>
      <div><label for="signers"><span class="en">Number of signers</span><span class="am">የፈራሚዎች ብዛት</span></label><input id="signers" name="signers" type="number" min="1" max="20" value="1"></div></div>
      <div class="row"><div><label for="place"><span class="en">Where</span><span class="am">የት</span></label><select id="place" name="place"><option value="meet">Meet at an agreed public place / በተስማማንበት ቦታ</option><option value="mobile">Come to my address (mobile) / ወደ አድራሻዬ ይምጡ</option></select></div>
      <div><label for="city"><span class="en">City (Arizona)</span><span class="am">ከተማ (አሪዞና)</span></label><input id="city" name="city" maxlength="60"></div></div>
      <label for="notes"><span class="en">Type of document (e.g. affidavit, consent letter) — please do not send personal ID numbers</span><span class="am">የሰነዱ ዓይነት (ለምሳሌ ቃለ መሐላ፣ የፈቃድ ደብዳቤ) — የመታወቂያ ቁጥሮችን አይላኩ</span></label><textarea id="notes" name="notes" rows="2" maxlength="400"></textarea>
    </details>
    <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
    <p style="font-size:13px;color:var(--mut)"><span class="en">This is a request; you will be called or texted to confirm. Bring an unexpired photo ID. The notary cannot help prepare documents or give legal or immigration advice.</span><span class="am">ይህ ጥያቄ ነው፤ ለማረጋገጥ እንደውልልዎታለን። ጊዜው ያላለፈ የፎቶ መታወቂያ ይዘው ይምጡ። ኖተሪው ሰነድ ማዘጋጀት ወይም የሕግ/የኢሚግሬሽን ምክር መስጠት አይችልም።</span></p>
    <button class="pri" id="go" type="submit"><span class="en">Request appointment</span><span class="am">ቀጠሮ ጠይቅ</span></button>
    <div id="msg"></div>
  </form>` : `
  <form id="f" novalidate>
    <div class="row"><div><label for="name"><span class="en">Full name</span><span class="am">ሙሉ ስም</span></label><input id="name" name="name" required maxlength="80" autocomplete="name"></div>
    <div><label for="phone"><span class="en">Phone or email</span><span class="am">ስልክ ወይም ኢሜይል</span></label><input id="phone" name="phone" required maxlength="120" autocomplete="tel"></div></div>
    <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
    <button class="pri" id="go" type="submit" style="margin-top:10px"><span class="en">Notify me when bookings open</span><span class="am">ቀጠሮ ሲከፈት አሳውቁኝ</span></button>
    <div id="msg"></div>
  </form>`;
  const email = s.email || BIZ_EMAIL;
  const contact = [s.phone && `<a href="tel:${esc(s.phone.replace(/[^\d+]/g, ""))}">${esc(s.phone)}</a>`, `<a href="mailto:${esc(email)}">${esc(email)}</a>`].filter(Boolean).join(" · ");
  return `<!doctype html><html lang="en" data-l="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(BRAND)} - ${esc(NAME)}</title><meta name="description" content="${live ? "Arizona notary public services: acknowledgments, jurats, copy certifications and mobile notary." : "Arizona notary commission pending — notify me when bookings open."}">
${live ? "" : '<meta name="robots" content="noindex,nofollow">'}<meta property="og:title" content="${esc(BRAND)} — ${esc(NAME)}"><meta property="og:type" content="website"><meta property="og:image" content="${OG_IMG}"><meta name="twitter:card" content="summary_large_image"><link rel="icon" type="image/png" href="/notary/favicon.png"><style nonce="${nonce}">${css()}</style></head><body>
<header><div class="wrap"><div class="brand"><img class="seal mk" src="/notary/${live ? "logo-full" : "logo-pending"}.jpg" alt="NBS Arizona Notary logo" width="72" height="72"><div><h1>${esc(BRAND)}</h1><p>${esc(NAME)} · <span class="en">${live ? "Arizona Notary Public" : "Arizona notary commission pending"}</span><span class="am">${live ? "የአሪዞና ኖተሪ ፐብሊክ" : "የአሪዞና የኖተሪ ሹመት በሂደት ላይ"}</span></p></div>
<div class="lang"><button type="button" data-lang="en" class="on">EN</button><button type="button" data-lang="am">አማ</button></div></div></div></header>
<main class="wrap">
<div class="hero"><img src="/notary/hero.jpg" alt="Notary desk with an Arizona desert view" width="1100" height="1202" decoding="async"></div>
${commission}
<section class="first"><h2><span class="en">${live && !paused ? "Book in two taps" : "Get notified"}</span><span class="am">${live && !paused ? "በሁለት ንክኪ ቀጠሮ ይያዙ" : "ሲከፈት እናሳውቅዎ"}</span></h2>${paused ? pauseBox : ""}${form}<p class="mail">✉️ <span class="en">Questions? Email</span><span class="am">ጥያቄ ካለዎት ኢሜይል ይላኩ፦</span> <a href="mailto:${esc(email)}">${esc(email)}</a></p></section>
<div class="stmt"><b>Notice</b>${esc(STATEMENT_EN)}</div>
<div class="stmt"><b>ማስታወቂያ</b>${esc(STATEMENT_AM)}</div>
${postsHtml}
<section><h2><span class="en">Services${live ? "" : " (after the commission is issued)"}</span><span class="am">አገልግሎቶች${live ? "" : " (ሹመቱ ከተሰጠ በኋላ)"}</span></h2><div class="grid">${svc}</div>
<p style="font-size:13px;color:var(--mut)"><span class="en">Not offered: legal advice, preparing or filling in documents, immigration help, apostilles (issued only by the Arizona Secretary of State), remote online notarization, or certified copies of public records.</span><span class="am">የማይሰጡ፦ የሕግ ምክር፣ ሰነድ ማዘጋጀት ወይም መሙላት፣ የኢሚግሬሽን እርዳታ፣ አፖስቲል (የሚሰጠው በአሪዞና የግዛት ጸሐፊ ብቻ)፣ በኢንተርኔት የርቀት ኖተሪ፣ የመንግሥት መዝገቦች የተረጋገጠ ቅጂ።</span></p></section>
<section><h2><span class="en">Fee schedule</span><span class="am">የክፍያ ዝርዝር</span></h2>
<table><tr><th><span class="en">Notarial act</span><span class="am">ተግባር</span></th><th><span class="en">Fee</span><span class="am">ክፍያ</span></th></tr>
<tr><td><span class="en">Acknowledgment or jurat — per notary public signature</span><span class="am">እውቅና ወይም ጁራት — ለእያንዳንዱ የኖተሪ ፊርማ</span></td><td><span class="en">${fee(s.feeAck)}</span><span class="am">${feeAm(s.feeAck)}</span></td></tr>
<tr><td><span class="en">Copy certification — per page certified</span><span class="am">የቅጂ ማረጋገጫ — ለእያንዳንዱ ገጽ</span></td><td><span class="en">${fee(s.feeCopy)}</span><span class="am">${feeAm(s.feeCopy)}</span></td></tr>
<tr><td><span class="en">Oath or affirmation — per notarial act</span><span class="am">ቃለ መሐላ / ማረጋገጫ — ለእያንዳንዱ ተግባር</span></td><td><span class="en">${fee(s.feeOath)}</span><span class="am">${feeAm(s.feeOath)}</span></td></tr>
${s.mileage ? `<tr><td><span class="en">Mobile travel — mileage only</span><span class="am">ተንቀሳቃሽ — የጉዞ ኪሎሜትር ብቻ</span></td><td><span class="en">Arizona state employee mileage rate (gao.az.gov/travel)</span><span class="am">የአሪዞና የመንግሥት ሠራተኛ ተመን (gao.az.gov/travel)</span></td></tr>` : ""}
</table>
<p style="font-size:13px;color:var(--mut)"><span class="en">Attention customer: fees charged by an Arizona notary public may vary from "no charge" up to $10. No service or transaction fees are charged. You are told the fee before any notarial act. Posted pursuant to A.R.S. § 38-412 and A.A.C. R2-12-1102.</span><span class="am">ማሳሰቢያ፦ የአሪዞና ኖተሪ ክፍያ ከ«ያለ ክፍያ» እስከ $10 ብቻ ነው። ምንም የአገልግሎት ወይም የግብይት ተጨማሪ ክፍያ የለም። ክፍያው ከአገልግሎቱ በፊት ይነገርዎታል።</span></p></section>
<section><h2><span class="en">Questions</span><span class="am">ተደጋግመው የሚጠየቁ</span></h2>${FAQ.map((q) => `<details class="faq"><summary><span class="en">${esc(q[0])}</span><span class="am">${esc(q[2])}</span></summary><p class="en">${esc(q[1])}</p><p class="am">${esc(q[3])}</p></details>`).join("")}</section>
<section><h2><span class="en">What to bring</span><span class="am">ምን ይዘው ይምጡ</span></h2><div class="card">
<ul class="tight en"><li>Every signer in person — no video calls.</li><li>Unexpired photo ID: state driver license or ID card, U.S. passport, U.S. military ID, other U.S./state/tribal government photo ID, or a qualifying consular ID card.</li><li>Your complete original document. For a jurat, leave it unsigned and fill in every blank first.</li><li>Deeds, deeds of trust and other real-estate documents, and powers of attorney: your right thumbprint is taken in the notary journal (Arizona law since Sept 12, 2026).</li><li>If you need a translator, bring one who will be present in person.</li></ul>
<ul class="tight am"><li>እያንዳንዱ ፈራሚ በአካል መገኘት አለበት — በቪዲዮ አይቻልም።</li><li>ጊዜው ያላለፈ የፎቶ መታወቂያ፦ የግዛት መንጃ ፈቃድ ወይም መታወቂያ፣ የአሜሪካ ፓስፖርት፣ የአሜሪካ ወታደራዊ መታወቂያ፣ ሌላ የመንግሥት/የጎሳ መንግሥት የፎቶ መታወቂያ ወይም ብቁ የቆንስላ መታወቂያ።</li><li>የተሟላ ዋናው ሰነድ። ለጁራት ሳይፈርሙ ይምጡ፤ ባዶ ቦታዎችን አስቀድመው ይሙሉ።</li><li>የቤት/የመሬት ሰነዶችና የውክልና ሰነድ (Power of Attorney)፦ የቀኝ አውራ ጣት አሻራዎ በኖተሪ መዝገቡ ላይ ይወሰዳል (ከሴፕቴምበር 12፣ 2026 ጀምሮ የአሪዞና ሕግ)።</li><li>አስተርጓሚ ካስፈለገዎ በአካል የሚገኝ ይዘው ይምጡ።</li></ul></div></section>
</main>
<footer><div class="wrap">
<p><b>${esc(BRAND)}</b> — ${esc(NAME)}${s.area ? ` · ${esc(s.area)}` : ""}${contact ? ` · ${contact}` : ""}</p>
<p>${esc(STATEMENT_EN)}</p><p>${esc(STATEMENT_AM)}</p>
<p><span class="en">A notary public is an impartial witness and verifies identity and willingness to sign; a notarization does not make a document true, legal or valid.</span><span class="am">ኖተሪ ገለልተኛ ምስክር ነው፤ የፈራሚውን ማንነትና በፈቃዱ መፈረሙን ያረጋግጣል እንጂ ሰነዱን እውነት ወይም ሕጋዊ አያደርገውም።</span></p>
<p><span class="en">Privacy: the name and contact details you send are used only to reply to you about notary appointments. They are never sold or shared. Ask to have them deleted at any time.</span><span class="am">ግላዊነት፦ የሚልኩት ስምና አድራሻ ስለ ኖተሪ ቀጠሮ ለመመለስ ብቻ ይውላል። አይሸጥም፣ ለማንም አይሰጥም። በማንኛውም ጊዜ እንዲሰረዝ መጠየቅ ይችላሉ።</span></p>
<p>© ${new Date().getFullYear()} ${esc(NAME)}</p></div></footer>
${live && s.phone ? `<div class="cta"><a href="tel:${esc(s.phone.replace(/[^\d+]/g, ""))}"><span class="en">📞 Call</span><span class="am">📞 ይደውሉ</span></a><a href="sms:${esc(s.phone.replace(/[^\d+]/g, ""))}"><span class="en">💬 Text</span><span class="am">💬 መልእክት</span></a></div>` : ""}
<script nonce="${nonce}">
(function(){var d=document,H=d.documentElement;function L(l){H.setAttribute("data-l",l);H.lang=l==="am"?"am":"en";d.querySelectorAll("[data-lang]").forEach(function(b){b.classList.toggle("on",b.getAttribute("data-lang")===l)});try{localStorage.setItem("nbsL",l)}catch(e){}}
d.querySelectorAll("[data-lang]").forEach(function(b){b.onclick=function(){L(b.getAttribute("data-lang"))}});try{var s=localStorage.getItem("nbsL");if(s)L(s)}catch(e){}
var svc="${live && !paused ? "ack" : ""}";function pick(id){svc=id;d.querySelectorAll("[data-svc]").forEach(function(b){b.classList.toggle("on",b.getAttribute("data-svc")===id)})}
d.querySelectorAll("[data-svc]").forEach(function(b){b.onclick=function(){pick(b.getAttribute("data-svc"))}});d.querySelectorAll("[data-pick]").forEach(function(b){b.onclick=function(){pick(b.getAttribute("data-pick"));d.getElementById("f").scrollIntoView({behavior:"smooth"})}});if(svc)pick(svc);
var dt=d.getElementById("date");if(dt){var t=new Date();dt.min=t.toISOString().slice(0,10);}
var f=d.getElementById("f"),m=d.getElementById("msg"),go=d.getElementById("go");f.onsubmit=function(e){e.preventDefault();m.className="";m.textContent="";
var o={};new FormData(f).forEach(function(v,k){o[k]=v});o.service=svc;o.lang=H.getAttribute("data-l");go.disabled=true;
fetch("${base}/api/request",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(o)}).then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j}})}).then(function(x){go.disabled=false;
if(x.ok){f.reset();m.className="ok";m.textContent=H.getAttribute("data-l")==="am"?x.j.am:x.j.en;}else{m.className="err";m.textContent=H.getAttribute("data-l")==="am"?(x.j.am||x.j.message):(x.j.en||x.j.message)}}).catch(function(){go.disabled=false;m.className="err";m.textContent="Network error — please try again."})}})();
</script></body></html>`;
}

function adminPage(nonce: string, base: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>NBS Notary — admin</title><style nonce="${nonce}">${css()} .wrap{padding-top:16px} td{vertical-align:top;font-size:13px}</style></head><body data-l="en"><main class="wrap">
<h2>NBS Arizona Notary — admin</h2>
<div id="login" class="card"><label for="pw">Admin password (set NOTARY_ADMIN_PASSWORD in Railway)</label><input id="pw" type="password" autocomplete="current-password"><button class="pri" id="in" style="margin-top:8px">Sign in</button><div id="le" class="err"></div></div>
<div id="app" hidden>
<section class="card"><h2>Commission & settings</h2><p style="font-size:13px;color:var(--mut)">Fill in the commission number, county and expiry date exactly as on the commission certificate — the site switches from "pending" to live booking only when all three are filled and the date is in the future. Fees: from 0 (no charge) up to $10.</p>
<form id="sf"><div class="row"><div><label>Commission number</label><input name="commission"></div><div><label>County (on the certificate)</label><input name="county"></div></div>
<div class="row"><div><label>Commission expires</label><input name="expires" type="date"></div><div><label>Service area</label><input name="area"></div></div>
<div class="row"><div><label>Business phone (public)</label><input name="phone"></div><div><label>Business email (public)</label><input name="email"></div></div>
<div class="row"><div><label>Acknowledgment / jurat fee ($ per signature)</label><input name="feeAck" type="number" min="0" max="10" step="0.5"></div><div><label>Copy certification ($ per page)</label><input name="feeCopy" type="number" min="0" max="10" step="0.5"></div></div>
<div class="row"><div><label>Oath / affirmation ($ per act)</label><input name="feeOath" type="number" min="0" max="10" step="0.5"></div><div><label><input name="mileage" type="checkbox" style="width:auto"> Charge mileage (state rate) for mobile</label></div></div>
<button class="pri" style="margin-top:10px">Save</button> <span id="sm"></span></form></section>
<section class="card"><h2>Bookings on / off</h2><p style="font-size:13px;color:var(--mut)">Pause stops new appointment requests (for a trip, illness, a full schedule…). Visitors can still leave contact details. Resume turns booking back on.</p>
<div id="pst" style="font-weight:700;margin-bottom:6px"></div>
<label>Note to visitors — English (optional, e.g. "Back on January 5")</label><input id="pen" maxlength="300">
<label>Note to visitors — Amharic (optional)</label><input id="pam" maxlength="300">
<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><button class="pri" id="pz" type="button" style="background:#b42318">⏸ Pause bookings</button><button class="pri" id="rs" type="button">▶ Resume bookings</button></div><div id="pm"></div></section>
<section class="card"><h2>Post an announcement</h2><p style="font-size:13px;color:var(--mut)">Shown at the top of the website (latest 5). Until the commission is issued, do not offer or advertise notary services in a post.</p>
<form id="pf"><label>Title — English</label><input name="title_en" maxlength="120"><label>Message — English</label><textarea name="body_en" rows="3" maxlength="2000"></textarea>
<label>Title — Amharic</label><input name="title_am" maxlength="120"><label>Message — Amharic</label><textarea name="body_am" rows="3" maxlength="2000"></textarea>
<button class="pri" style="margin-top:10px">Post</button> <span id="pfm"></span></form>
<div id="pl" style="margin-top:12px"></div></section>
<section><h2>Requests <a href="${base}/admin/api/export.csv" style="font-size:13px;font-weight:400;margin-left:8px">⬇ Download all (CSV)</a></h2><table id="t"><tr><th>#</th><th>When</th><th>Who</th><th>What</th><th>Status</th></tr></table></section></div>
<script nonce="${nonce}">
(function(){var d=document,B="${base}";function api(p,o){return fetch(B+p,Object.assign({credentials:"same-origin",headers:{"Content-Type":"application/json"}},o||{})).then(function(r){if(r.status===401)throw 401;return r.json()})}
function load(){api("/admin/api/data").then(function(j){d.getElementById("login").hidden=true;d.getElementById("app").hidden=false;var f=d.getElementById("sf");
Object.keys(j.settings).forEach(function(k){var el=f.elements[k];if(!el)return;if(el.type==="checkbox")el.checked=!!j.settings[k];else el.value=j.settings[k]});
var S=j.settings;d.getElementById("pen").value=S.pauseEn||"";d.getElementById("pam").value=S.pauseAm||"";
d.getElementById("pst").textContent=S.paused?"Status: PAUSED — no new bookings":(j.live?"Status: OPEN — booking is on":"Status: pending commission (notify list only)");d.getElementById("pst").style.color=S.paused?"#b42318":"#0f3d2e";
var pl=d.getElementById("pl");pl.innerHTML="";(j.posts||[]).forEach(function(p){var c=d.createElement("div");c.className="card post";var h=d.createElement("b");h.textContent=new Date(p.created_at).toLocaleDateString()+" — "+(p.title_en||p.title_am);
var b=d.createElement("p");b.textContent=p.body_en||p.body_am;var x=d.createElement("button");x.className="sec";x.type="button";x.textContent="Delete";x.onclick=function(){if(confirm("Delete this announcement?"))api("/admin/api/posts/delete",{method:"POST",body:JSON.stringify({id:p.id})}).then(load)};
c.appendChild(h);c.appendChild(b);c.appendChild(x);pl.appendChild(c)});
var t=d.getElementById("t");t.querySelectorAll("tr.r").forEach(function(r){r.remove()});j.requests.forEach(function(x){var tr=d.createElement("tr");tr.className="r";
function td(s){var c=d.createElement("td");c.textContent=s;tr.appendChild(c);return c}td(x.id);td(new Date(x.created_at).toLocaleString());td(x.name+"\\n"+x.phone+(x.email?"\\n"+x.email:""));
td((x.kind==="waitlist"?"Notify list":x.service+" · "+x.pref_date+" "+x.pref_time+" · "+x.place+" "+x.city+" · signers "+x.signers)+(x.notes?"\\n"+x.notes:""));
var c=td("");var s=d.createElement("select");["new","contacted","confirmed","done","cancelled"].forEach(function(v){var o=d.createElement("option");o.value=v;o.textContent=v;if(v===x.status)o.selected=true;s.appendChild(o)});
s.onchange=function(){api("/admin/api/status",{method:"POST",body:JSON.stringify({id:x.id,status:s.value})})};c.appendChild(s);
var del=d.createElement("button");del.className="sec";del.type="button";del.textContent="Delete";del.style.marginLeft="6px";del.onclick=function(){if(confirm("Delete this request permanently?"))api("/admin/api/delete",{method:"POST",body:JSON.stringify({id:x.id})}).then(load)};c.appendChild(del);t.appendChild(tr)})}).catch(function(e){if(e!==401)alert("Error")})}
d.getElementById("in").onclick=function(){api("/admin/api/login",{method:"POST",body:JSON.stringify({password:d.getElementById("pw").value})}).then(function(j){if(j.ok)load();else d.getElementById("le").textContent=j.message||"Wrong password"}).catch(function(){d.getElementById("le").textContent="Wrong password"})};
d.getElementById("sf").onsubmit=function(e){e.preventDefault();var f=e.target,o={};["commission","county","expires","area","phone","email","feeAck","feeCopy","feeOath"].forEach(function(k){o[k]=f.elements[k].value});o.mileage=f.elements.mileage.checked;
api("/admin/api/settings",{method:"POST",body:JSON.stringify(o)}).then(function(j){d.getElementById("sm").textContent=j.ok?(j.live?"Saved — site is LIVE (booking open)":"Saved — site is in PENDING mode"):(j.message||"Error")})};
function pause(on){api("/admin/api/pause",{method:"POST",body:JSON.stringify({paused:on,pauseEn:d.getElementById("pen").value,pauseAm:d.getElementById("pam").value})}).then(function(j){d.getElementById("pm").textContent=j.ok?(j.paused?"Paused.":"Resumed."):"Error";load()})}
d.getElementById("pz").onclick=function(){pause(true)};d.getElementById("rs").onclick=function(){pause(false)};
d.getElementById("pf").onsubmit=function(e){e.preventDefault();var f=e.target,o={};["title_en","body_en","title_am","body_am"].forEach(function(k){o[k]=f.elements[k].value});
fetch(B+"/admin/api/posts",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(o)}).then(function(r){return r.json()}).then(function(j){d.getElementById("pfm").textContent=j.ok?"Posted.":(j.message||"Error");if(j.ok){f.reset();load()}})};
load();})();
</script></main></body></html>`;
}

// ---------- routes ----------
export function registerNotary(app: Express) {
  const ADMIN_PW = process.env.NOTARY_ADMIN_PASSWORD || "";
  const COOKIE = "nbs_admin";
  const token = () => { const exp = Date.now() + 12 * 3600_000; return `${exp}.${hash("admin:" + exp)}`; };
  const isAdmin = (req: Request) => {
    const c = String(req.headers.cookie || "").split(/;\s*/).find((x) => x.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1) || "";
    const [exp, sig] = c.split("."); return !!ADMIN_PW && !!exp && Number(exp) > Date.now() && sig === hash("admin:" + exp);
  };
  const need = (req: Request, res: Response, next: NextFunction) => (isAdmin(req) ? next() : res.status(401).json({ message: "sign in" }));
  const baseOf = (req: Request) => (ownHost(req) ? "" : "/notary");

  // own host (notary.<domain> or NOTARY_HOSTS): everything maps to the notary module
  app.use((req, _res, next) => {
    if (!ownHost(req)) return next();
    if (!req.url.startsWith("/notary")) req.url = "/notary" + (req.url === "/" ? "" : req.url);
    next();
  });
  const send = async (req: Request, res: Response) => {
    const s = await getSettings(); const nonce = crypto.randomBytes(16).toString("base64");
    const posts = await getPosts(5).catch(() => []);
    headers(res, nonce, !isLive(s)); res.type("html").send(page(s, nonce, baseOf(req), posts));
  };
  app.get(["/notary", "/notary/"], (req, res) => { send(req, res).catch(() => res.status(500).send("Service unavailable")); });
  app.get("/notary/robots.txt", async (_req, res) => { const s = await getSettings(); res.type("text/plain").send(isLive(s) ? "User-agent: *\nAllow: /\nDisallow: /notary/admin\n" : "User-agent: *\nDisallow: /\n"); });

  app.post("/notary/api/request", async (req, res) => {
    try {
      await ready;
      if (!sameOrigin(req)) return res.status(403).json({ en: "Please use the form on the website.", am: "እባክዎ በድረ-ገጹ ቅጽ ይጠቀሙ።" });
      const ip = ipOf(req);
      if (limited("r:" + ip, 5, 3600_000)) return res.status(429).json({ en: "Too many requests — please call or try again later.", am: "ብዙ ጥያቄ ተልኳል — ቆይተው ይሞክሩ።" });
      const b = req.body || {};
      if (b.website) return res.json({ en: "Thank you.", am: "እናመሰግናለን።" }); // honeypot
      const s = await getSettings(); const live = isLive(s) && !s.paused;
      const name = clip(b.name, 80), phone = clip(b.phone, 120);
      if (name.length < 3) return res.status(400).json({ en: "Please enter your full name.", am: "ሙሉ ስምዎን ያስገቡ።" });
      if (phone.replace(/\D/g, "").length < 7 && !/@/.test(phone)) return res.status(400).json({ en: "Please enter a phone number or email we can reach you at.", am: "የምናገኝዎትን ስልክ ወይም ኢሜይል ያስገቡ።" });
      const row: any = { kind: live ? "booking" : "waitlist", name, phone, email: clip(b.email, 120), lang: b.lang === "am" ? "am" : "en", ip_hash: hash(ip),
        service: "", pref_date: "", pref_time: "", place: "", city: "", signers: 1, notes: "" };
      if (live) {
        row.service = SERVICES.some((x) => x.id === b.service) ? b.service : "ack";
        row.pref_date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.pref_date)) ? b.pref_date : "";
        if (!row.pref_date || row.pref_date < new Date().toISOString().slice(0, 10)) return res.status(400).json({ en: "Please choose a date from today on.", am: "ከዛሬ ጀምሮ ያለ ቀን ይምረጡ።" });
        row.pref_time = ["morning", "afternoon", "evening"].includes(b.pref_time) ? b.pref_time : "morning";
        row.place = b.place === "mobile" ? "mobile" : "meet"; row.city = clip(b.city, 60);
        row.signers = Math.min(20, Math.max(1, parseInt(b.signers, 10) || 1));
        row.notes = clip(b.notes, 400).replace(/\b\d{3}-?\d{2}-?\d{4}\b/g, "[removed]"); // no SSNs
      }
      if (dbOk) await pool!.query(`INSERT INTO notary_requests(kind,service,name,phone,email,pref_date,pref_time,place,city,signers,lang,notes,ip_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [row.kind, row.service, row.name, row.phone, row.email, row.pref_date, row.pref_time, row.place, row.city, row.signers, row.lang, row.notes, row.ip_hash]);
      else mem.requests.push({ ...row, id: mem.requests.length + 1, status: "new", created_at: new Date().toISOString() });
      res.json(live ? { en: "Request received. You will be contacted to confirm the time, the fee and what to bring.", am: "ጥያቄዎ ደርሷል። ሰዓቱን፣ ክፍያውንና የሚያስፈልገውን ለማረጋገጥ እናገኝዎታለን።" }
        : { en: "Thank you — you will be told as soon as bookings open.", am: "እናመሰግናለን — ቀጠሮ መያዝ ሲጀመር እናሳውቅዎታለን።" });
    } catch (e: any) { console.error("[notary]", e?.message || e); res.status(500).json({ en: "Something went wrong — please try again.", am: "ችግር ተፈጥሯል — እንደገና ይሞክሩ።" }); }
  });

  // ----- admin -----
  app.get("/notary/admin", (req, res) => { const nonce = crypto.randomBytes(16).toString("base64"); headers(res, nonce, true); res.type("html").send(adminPage(nonce, baseOf(req) || "")); });
  app.post("/notary/admin/api/login", (req, res) => {
    const ip = ipOf(req);
    if (!ADMIN_PW) return res.status(503).json({ message: "Set NOTARY_ADMIN_PASSWORD in Railway first." });
    if (limited("l:" + ip, 8, 900_000)) return res.status(429).json({ message: "Too many attempts — wait 15 minutes." });
    const ok = crypto.timingSafeEqual(Buffer.from(hash("pw:" + String(req.body?.password || ""))), Buffer.from(hash("pw:" + ADMIN_PW)));
    if (!ok) return res.status(401).json({ message: "Wrong password" });
    res.setHeader("Set-Cookie", `${COOKIE}=${token()}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=43200`);
    res.json({ ok: true });
  });
  app.get("/notary/admin/api/data", need, async (_req, res) => {
    const s = await getSettings();
    const requests = dbOk ? (await pool!.query("SELECT id,kind,service,name,phone,email,pref_date,pref_time,place,city,signers,lang,notes,status,created_at FROM notary_requests ORDER BY id DESC LIMIT 300")).rows : [...mem.requests].reverse();
    const posts = await getPosts(50);
    res.setHeader("Cache-Control", "no-store"); res.json({ settings: s, live: isLive(s), requests, posts });
  });
  app.post("/notary/admin/api/settings", need, async (req, res) => {
    const prev = await getSettings();
    const b = req.body || {}; const fee = (v: any) => Math.min(10, Math.max(0, Math.round((Number(v) || 0) * 2) / 2)); // never above the $10 legal maximum
    const s: Settings = { commission: clip(b.commission, 20), county: clip(b.county, 30).replace(/\s*county$/i, ""), expires: /^\d{4}-\d{2}-\d{2}$/.test(String(b.expires)) ? b.expires : "",
      phone: clip(b.phone, 25), email: clip(b.email, 120), area: clip(b.area, 80), feeAck: fee(b.feeAck), feeCopy: fee(b.feeCopy), feeOath: fee(b.feeOath), mileage: !!b.mileage,
      paused: prev.paused, pauseEn: prev.pauseEn, pauseAm: prev.pauseAm };
    await saveSettings(s); res.json({ ok: true, live: isLive(s) });
  });
  app.post("/notary/admin/api/pause", need, async (req, res) => {
    const s = await getSettings(); const b = req.body || {};
    s.paused = !!b.paused; s.pauseEn = clip(b.pauseEn, 300); s.pauseAm = clip(b.pauseAm, 300);
    await saveSettings(s); res.json({ ok: true, paused: s.paused, live: isLive(s) });
  });
  app.post("/notary/admin/api/posts", need, async (req, res) => {
    const b = req.body || {};
    const p = { title_en: clip(b.title_en, 120), body_en: String(b.body_en ?? "").replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").trim().slice(0, 2000),
      title_am: clip(b.title_am, 120), body_am: String(b.body_am ?? "").replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").trim().slice(0, 2000) };
    if (!(p.title_en || p.title_am) || !(p.body_en || p.body_am)) return res.status(400).json({ message: "Write a title and a message (English or Amharic)." });
    if (dbOk) await pool!.query("INSERT INTO notary_posts(title_en,body_en,title_am,body_am) VALUES ($1,$2,$3,$4)", [p.title_en, p.body_en, p.title_am, p.body_am]);
    else mem.posts.push({ ...p, id: mem.posts.length + 1, created_at: new Date().toISOString() });
    res.json({ ok: true });
  });
  app.post("/notary/admin/api/posts/delete", need, async (req, res) => {
    const id = Number(req.body?.id);
    if (dbOk) await pool!.query("DELETE FROM notary_posts WHERE id=$1", [id]); else mem.posts = mem.posts.filter((x) => x.id !== id);
    res.json({ ok: true });
  });
  app.post("/notary/admin/api/delete", need, async (req, res) => {
    const id = Number(req.body?.id);
    if (dbOk) await pool!.query("DELETE FROM notary_requests WHERE id=$1", [id]); else mem.requests = mem.requests.filter((x) => x.id !== id);
    res.json({ ok: true });
  });
  app.get("/notary/admin/api/export.csv", need, async (_req, res) => {
    const rows = dbOk ? (await pool!.query("SELECT id,created_at,kind,status,name,phone,email,service,pref_date,pref_time,place,city,signers,lang,notes FROM notary_requests ORDER BY id")).rows : mem.requests;
    const cols = ["id", "created_at", "kind", "status", "name", "phone", "email", "service", "pref_date", "pref_time", "place", "city", "signers", "lang", "notes"];
    const cell = (v: any) => { let t = v instanceof Date ? v.toISOString() : String(v ?? ""); if (/^[=+\-@]/.test(t)) t = "'" + t; return '"' + t.replace(/"/g, '""') + '"'; };
    res.setHeader("Cache-Control", "no-store"); res.setHeader("Content-Disposition", 'attachment; filename="nbs-notary-requests.csv"');
    res.type("text/csv").send("\ufeff" + [cols.join(","), ...rows.map((r: any) => cols.map((c) => cell(r[c])).join(","))].join("\r\n"));
  });
  app.post("/notary/admin/api/status", need, async (req, res) => {
    const id = Number(req.body?.id), st = String(req.body?.status || "");
    if (!["new", "contacted", "confirmed", "done", "cancelled"].includes(st)) return res.status(400).json({ message: "bad status" });
    if (dbOk) await pool!.query("UPDATE notary_requests SET status=$2 WHERE id=$1", [id, st]); else { const r = mem.requests.find((x) => x.id === id); if (r) r.status = st; }
    res.json({ ok: true });
  });
}
