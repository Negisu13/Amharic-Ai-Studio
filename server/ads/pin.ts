// PIN lock for Glovas Studio only: every /api/ads/* call needs it. The PIN lives in ADS_PIN (Railway → Variables).
// Without ADS_PIN the studio stays locked, so a forgotten variable never leaves it open.
import type { Express, Request, Response, NextFunction } from "express";
import crypto from "node:crypto";

const COOKIE = "glovas_s", DAYS = 30, WINDOW = 15 * 60_000, PER_IP = 6, ALL = 40;
const pin = () => String(process.env.ADS_PIN || "").trim();
const ready = () => pin().length >= 4;
const hash = (s: string) => crypto.createHash("sha256").update(s).digest();
/** signed with the PIN itself: changing ADS_PIN signs everyone out, a restart does not */
const sign = (exp: number) => crypto.createHmac("sha256", hash(`glovas-studio|${pin()}`)).update(String(exp)).digest("hex");
const same = (a: string, b: string) => crypto.timingSafeEqual(hash(a), hash(b));

function open(req: Request): boolean {
  if (!ready()) return false;
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d{13})\\.([0-9a-f]{64})(?:;|$)`).exec(req.headers.cookie || "");
  return !!m && Number(m[1]) > Date.now() && same(m[2], sign(Number(m[1])));
}

export function registerAdsPin(app: Express) {
  if (!ready()) console.warn("[ads] ADS_PIN is not set (4+ characters) — /ads stays locked.");
  let fails: { ip: string; at: number }[] = [];
  const NOT_SET = "PIN ገና አልተዘጋጀም። በRailway → Variables ውስጥ ADS_PIN (ቢያንስ 4 ቁምፊ) አስገባ።";

  app.get("/api/ads/session", (req, res) => { res.setHeader("Cache-Control", "no-store"); res.json({ open: open(req), ready: ready() }); });
  app.post("/api/ads/session", (req, res) => {
    if (!ready()) return res.status(503).json({ message: NOT_SET });
    const ip = String(req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim(), now = Date.now();
    fails = fails.filter((f) => now - f.at < WINDOW);
    // the overall limit holds even if someone fakes their address
    if (fails.length >= ALL || fails.filter((f) => f.ip === ip).length >= PER_IP) return res.status(429).json({ message: "ብዙ የተሳሳተ ሙከራ ተደርጓል። ከ15 ደቂቃ በኋላ ሞክር።" });
    if (!same(String(req.body?.pin ?? "").trim(), pin())) { fails.push({ ip, at: now }); return res.status(401).json({ message: "PINው ትክክል አይደለም።" }); }
    fails = fails.filter((f) => f.ip !== ip);
    const exp = now + DAYS * 86400_000, https = req.secure || String(req.headers["x-forwarded-proto"] || "").startsWith("https");
    res.setHeader("Set-Cookie", `${COOKIE}=${exp}.${sign(exp)}; Path=/api/ads; Max-Age=${DAYS * 86400}; HttpOnly; SameSite=Strict${https ? "; Secure" : ""}`);
    res.json({ open: true });
  });
  app.use("/api/ads", (req: Request, res: Response, next: NextFunction) => (open(req) ? next() : res.status(401).json({ message: ready() ? "PIN አስገባ።" : NOT_SET, locked: true })));
}
