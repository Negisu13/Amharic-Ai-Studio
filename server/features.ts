// Proposal features: multimodal input, panel dialogue, B-roll, Veo clips, prediction,
// RBAC/audit/consent, metrics & A/B, calendar settings, TikTok Content Posting API.
import type { Express, Request, Response } from "express";
import express from "express";
import { spawn } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { sqlite } from "./storage";
import { geminiEnabled, geminiTTS, geminiImage, geminiDialogue, geminiTranscribe, geminiImageEdit, geminiVideo } from "./gemini";
import { edgeTTS } from "./edgeTts";
import { polishAm, masterVoice } from "./amPolish";
import { speakableAmharic } from "./amNumbers";

type Deps = {
  MEDIA: string;
  runAI: (p: any, t?: number) => Promise<any>;
  llmJSON: (sys: string, prompt: string) => Promise<any>;
  SYS: string;
  audioDuration: (f: string) => Promise<number>;
  fail: (res: Response, e: any) => void;
};

const now = () => new Date().toISOString();
const rid = () => crypto.randomBytes(6).toString("hex");
const legacyHash = (pin: string) => crypto.createHash("sha256").update("negisu-studio:" + pin).digest("hex");
const hashPin = (pin: string) => {
  const salt = crypto.randomBytes(16).toString("hex");
  return `scrypt$${salt}$${crypto.scryptSync(pin, salt, 32).toString("hex")}`;
};
function verifyPin(pin: string, stored: string): boolean {
  const safeEq = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  if (stored.startsWith("scrypt$")) {
    const [, salt, h] = stored.split("$");
    return safeEq(crypto.scryptSync(pin, salt, 32).toString("hex"), h);
  }
  return safeEq(legacyHash(pin), stored);
}
const SESSION_MS = 30 * 24 * 3600 * 1000;
const fails = new Map<string, { n: number; until: number }>();

function ff(args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    const p = spawn("ffmpeg", ["-y", "-loglevel", "error", ...args]);
    p.on("close", (code) => resolve(code === 0));
    p.on("error", () => resolve(false));
  });
}

export const LANGS: Record<string, string> = {
  am: "Amharic in Ge'ez script (Ethiopic)",
  ti: "Tigrinya in Ge'ez script (Ethiopic)",
  om: "Afaan Oromoo in Latin script (Qubee)",
  en: "English",
};

const ETH_RE = /[\u1200-\u139f\u2d80-\u2ddf\uab00-\uab2f]/g;
/** Share of letters written in Ge'ez (Ethiopic) script, 0..1. */
export function ethShare(x: string) { const l = String(x || "").replace(/[\s\d!-\/:-@[-`{-~\u1360-\u1368\u00ab\u00bb\u2013-\u201d\u2026]/g, ""); return l.length ? (l.match(ETH_RE) || []).length / l.length : 0; }
/** System prompt for the chosen language. The base prompt says "always write Amharic", which made English videos come out in Amharic. */
export function sysFor(SYS: string, language: string) {
  if (!language || language === "am" || !LANGS[language]) return SYS;
  return SYS.replace(/Always write natural, modern, conversational Amharic[^\n]*\n/,
    `LANGUAGE: write EVERY text field in ${LANGS[language]}. The topic, headline or source may be in Amharic: translate it — never answer in Amharic.\n`);
}
/** Ask for a script and make sure it really is in the chosen language (one strict retry). */
// words that announce a death / arrest: such claims must come from the source, never from the model
const GRAVE = /ሞተ|ሞቱ|ሞተች|ሞቷል|ሞታለች|አረፉ|አረፈ|አረፈች|ዐረፉ|ሕይወታቸው (?:አለፈ|አልፏል)|ህይወታቸው (?:አለፈ|አልፏል)|ሕይወቱ አለፈ|ህይወቱ አለፈ|ተገደሉ|ተገደለ|ተገደለች|ታሰሩ|ታሰረ|ታሰረች|በቁጥጥር ስር ዋሉ|\b(?:died|dies|dead|passed away|killed|was killed|assassinated|arrested|detained)\b/i;
const allText = (d0: any) => { const d = d0?.script ?? d0; return [d?.title, d?.hook, ...(Array.isArray(d?.body) ? d.body : []), d?.cta, ...(Array.isArray(d?.altHooks) ? d.altHooks : [])].join(" "); };
// ---- script hygiene (Amharic studio): journalistic attribution, key figures kept, no repeats, no "።።"
const NEWS_RULES = `
NEWS WRITING RULES (always):
- ATTRIBUTION: when a statement, plan, figure or claim comes from an official, an office or an organisation, never present it as our own words. End such sentences with neutral attribution, e.g. Amharic «…መሆኑን ከንቲባው አስታውቀዋል» / «…መሆኑን ሚኒስቴሩ ገልጿል» / «…ሲሉ ተናግረዋል»; English "…, the mayor said". Do not close with our own claim such as «…ዝግጁ ሆኗል».
- KEY FACTS: keep every key number and key name from the source exactly — counts, amounts, percentages, dates, places, people, institutions and named events (for example «ከሁለት ሚሊየን በላይ እንግዶች», «የጥምቀት በዓል»). Never drop, round or change them.
- NO REPEATS: never repeat a sentence or a paragraph; each body line says something new. End sentences with a single ። (never ።።).`;
const NUM_WORDS = "አንድ|ሁለት|ሶስት|ሦስት|አራት|አምስት|ስድስት|ሰባት|ስምንት|ዘጠኝ|አስር|አሥር|ሃያ|ሀያ|ሰላሳ|ሠላሳ|አርባ|ሃምሳ|ሀምሳ|ስልሳ|ሰባ|ሰማንያ|ዘጠና|መቶ|ግማሽ";
const SCALE = "ሚሊየን|ሚሊዮን|ቢሊየን|ቢሊዮን|ትሪሊየን|ሺህ|ሺ|መቶ|million|billion|thousand|%|በመቶ|ፐርሰንት";
/** The key figures of a source text: digits ("2.5 ሚሊየን", "30%") and spelled amounts ("ሁለት ሚሊየን"). */
export function keyFigures(text: string): string[] {
  const t = String(text || ""), out = new Set<string>();
  for (const m of Array.from(t.matchAll(new RegExp(`\\d[\\d,.]*\\s*(?:${SCALE})?`, "gi")))) { const v = m[0].trim(); if (v.replace(/\D/g, "").length >= 2 || /[^\d,.\s]/.test(v)) out.add(v); }
  for (const m of Array.from(t.matchAll(new RegExp(`(?:${NUM_WORDS})\\s+(?:${SCALE})`, "g")))) out.add(m[0].trim());
  return Array.from(out).slice(0, 25);
}
const digitsOf = (x: string) => x.replace(/[^\d]/g, "");
function figureKept(fig: string, script: string): boolean {
  const d = digitsOf(fig);
  if (d) return script.replace(/[,.\s]/g, "").includes(d) || script.includes(fig);
  const [num, scale] = fig.split(/\s+/); return script.includes(fig) || (script.includes(num) && script.includes(scale || ""));
}
/** Remove repeated lines / doubled paragraphs and "።።" from a script. */
export function tidyScript(d0: any): any {
  const d = d0?.script ?? d0; if (!d || typeof d !== "object") return d0;
  const fix = (x: any) => typeof x !== "string" ? x : x
    .replace(/(?:\s*።){2,}/g, "።").replace(/።\s*\.+/g, "።").replace(/\.{2,}(?!\.)/g, ".").replace(/(?:\s*!){2,}/g, "!").replace(/(?:\s*\?){2,}/g, "?")
    .replace(/[ \t]{2,}/g, " ").trim();
  const half = (x: string) => { // "A B A B" → "A B" (a whole paragraph written twice inside one line)
    const t = x.trim(), n = t.length; if (n < 40) return t;
    for (let cut = Math.floor(n / 2) - 3; cut <= Math.ceil(n / 2) + 3; cut++) { const a = t.slice(0, cut).trim(), b = t.slice(cut).trim(); if (a && a === b) return a; }
    return t;
  };
  const norm = (x: string) => x.replace(/[\s።፣፤.,!?"“”«»]/g, "");
  for (const k of ["title", "hook", "cta"]) if (typeof d[k] === "string") d[k] = fix(half(d[k]));
  if (Array.isArray(d.body)) {
    const seen = new Set<string>([norm(d.hook || ""), norm(d.cta || "")].filter(Boolean)), body: string[] = [], speakers: any[] = [];
    d.body.forEach((line: any, i: number) => {
      const l = fix(half(String(line || ""))), k = norm(l);
      if (!k || seen.has(k)) return; // exact repeat (also of the hook / closing line)
      if (Array.from(seen).some((s) => s.length > 30 && (s.includes(k) || k.includes(s)) && Math.min(s.length, k.length) / Math.max(s.length, k.length) > 0.8)) return; // near-repeat
      seen.add(k); body.push(l); if (Array.isArray(d.speakers)) speakers.push(d.speakers[i + 1]);
    });
    d.body = body.length ? body : d.body.map((x: any) => fix(String(x)));
    if (Array.isArray(d.speakers) && speakers.length === body.length) d.speakers = [d.speakers[0], ...speakers, d.speakers[d.speakers.length - 1]];
  }
  if (Array.isArray(d.altHooks)) d.altHooks = d.altHooks.map(fix);
  return d0;
}

export async function scriptJSON(llmJSON: (s: string, p: string) => Promise<any>, SYS: string, prompt0: string, language: string, grounding = "") {
  const sys = sysFor(SYS, language);
  const prompt = prompt0 + NEWS_RULES;
  let data = await llmJSON(sys, prompt);
  // fact guard: a script may only report a death/arrest if the topic or source itself says so
  if (GRAVE.test(allText(data)) && !GRAVE.test(grounding)) {
    data = await llmJSON(sys, prompt + "\n\nIMPORTANT: your previous answer claimed that someone died, was killed or was arrested. The source does NOT say that. Remove every such claim and report only what the topic/source states.");
    if (GRAVE.test(allText(data)) && !GRAVE.test(grounding)) throw new Error("ስክሪፕቱ በምንጩ ያልተጠቀሰ የሞት/የእስር ዜና ይዟል፤ እንደገና ሞክር ወይም ርዕሱን በግልጽ ጻፍ።");
  }
  const latin = language === "en" || language === "om";
  const wrong = (d0: any) => { const d = d0?.script ?? d0; return latin && ethShare([d?.title, d?.hook, ...(Array.isArray(d?.body) ? d.body : []), d?.cta].join(" ")) > 0.15; };
  if (wrong(data)) data = await llmJSON(sys, prompt + `\n\nIMPORTANT: your previous answer was in Amharic. Rewrite EVERYTHING (title, hook, body, cta, altHooks) in ${LANGS[language]} only, using Latin letters. No Ge'ez/Ethiopic script at all.`);
  // key figures of the source must survive (same language only — a translation writes numbers differently)
  const figs = !latin && grounding.length > 80 ? keyFigures(grounding) : [];
  const missing = figs.filter((f) => !figureKept(f, allText(data)));
  if (missing.length) {
    const again = await llmJSON(sys, prompt + `\n\nIMPORTANT: your previous answer dropped these key figures from the source: ${missing.map((m) => `«${m}»`).join(", ")}. Rewrite the script so every one of them appears exactly as in the source, with its context and attribution. Keep everything else.`).catch(() => null);
    if (again && !wrong(again) && !(GRAVE.test(allText(again)) && !GRAVE.test(grounding)) && figs.filter((f) => !figureKept(f, allText(again))).length < missing.length) data = again;
  }
  return tidyScript(data);
}

// ---------- auth helpers
type User = { id: number; name: string; role: string };
function usersCount(): number { return (sqlite.prepare("SELECT COUNT(*) n FROM users").get() as any).n; }
function userFromReq(req: Request): User | null {
  const tok = String(req.headers["x-studio-token"] || "");
  if (!tok) return null;
  sqlite.prepare("DELETE FROM sessions WHERE created_at < ?").run(new Date(Date.now() - SESSION_MS).toISOString());
  return (sqlite.prepare("SELECT u.id, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?").get(tok) as any) || null;
}
export function audit(user: string | null, action: string, projectId: number | null, detail = "") {
  sqlite.prepare("INSERT INTO audit_log (at, user, action, project_id, detail) VALUES (?,?,?,?,?)").run(now(), user, action, projectId, detail.slice(0, 500));
}
export function requireRole(req: Request, res: Response, roles: string[]): User | null | false {
  if (usersCount() === 0) return null; // owner mode: no team configured yet
  const u = userFromReq(req);
  if (!u) { res.status(401).json({ message: "እባክህ መጀመሪያ ግባ (Login)" }); return false; }
  if (!roles.includes(u.role)) { res.status(403).json({ message: "ይህን ለማድረግ ፈቃድ የለህም" }); return false; }
  return u;
}
function getSetting(key: string): any { const r: any = sqlite.prepare("SELECT value FROM settings WHERE key = ?").get(key); return r ? JSON.parse(r.value) : null; }
function setSetting(key: string, value: any) { sqlite.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, JSON.stringify(value)); }

async function pool<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let k = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (k < items.length) { const i = k++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

/** Voice engine. Default "edge" = free Microsoft Edge neural voices (am-ET-Mekdes / am-ET-Ameha), no quota.
 *  "gemini" = Gemini TTS preview (counts against the Gemini quota). Each falls back to the other on failure. */
export type TtsEngine = "edge" | "gemini";
export const defaultEngine = (): TtsEngine => (process.env.TTS_ENGINE === "gemini" ? "gemini" : "edge");
export async function speak(text: string, voice: string, engine: TtsEngine | undefined, outBase: string, runAI: (req: any, timeoutMs?: number) => Promise<any>, rate?: string): Promise<{ file: string; engine: string }> {
  const eng = engine === "gemini" || engine === "edge" ? engine : defaultEngine();
  text = speakableAmharic(text); // numbers, %, currency, ordinals, abbreviations -> spoken Amharic words
  const viaEdge = async () => { const f = `${outBase}.mp3`; fs.writeFileSync(f, await edgeTTS(text, voice, rate)); return { file: f, engine: "edge" }; };
  const viaGemini = async () => { const f = `${outBase}.wav`; fs.writeFileSync(f, await geminiTTS(text, voice)); return { file: f, engine: "gemini" }; };
  const viaPy = async () => { const f = `${outBase}.mp3`; await runAI({ mode: "tts", text, voice, out: f }); return { file: f, engine: "python" }; };
  const order = eng === "gemini" ? [viaGemini, viaEdge] : [viaEdge, ...(geminiEnabled() ? [viaGemini] : [viaPy])];
  let last: any;
  for (const fn of order) {
    if (fn === viaGemini && !geminiEnabled()) continue;
    try { return await fn(); } catch (e) { last = e; console.error("tts", (e as any)?.message || e); }
  }
  throw last || new Error("ድምጽ መፍጠር አልተቻለም");
}

export function registerFeatures(app: Express, d: Deps) {
  const { MEDIA, runAI, llmJSON, SYS, audioDuration, fail } = d;
  const mp = (n: string) => path.join(MEDIA, n);
  const fromUrl = (u: string) => mp(path.basename(String(u || "")));

  async function tts(text: string, voice: string, engine?: TtsEngine, rate?: string): Promise<string> {
    const r = await speak(text, voice, engine, mp(`tts-${rid()}`), runAI, rate);
    return path.basename(r.file);
  }
  async function image(prompt: string, src?: { file: string; mime: string }): Promise<string> {
    const n = `img-${rid()}.png`;
    if (geminiEnabled()) {
      fs.writeFileSync(mp(n), src ? await geminiImageEdit(prompt, fs.readFileSync(src.file), src.mime) : await geminiImage(prompt, "9:16"));
    } else await runAI({ mode: "image", prompt, aspect_ratio: "9:16", out: mp(n), ...(src ? { image: src.file, image_mime: src.mime } : {}) }, 240000);
    return n;
  }

  // ======== Auth guard: once a team exists, data routes require a valid session.
  // (No users yet = owner mode, everything stays open so the first admin can be created.)
  app.use(["/api/projects", "/api/audit", "/api/consents", "/api/metrics"], (req, res, next) => {
    if (usersCount() === 0 || userFromReq(req)) return next();
    res.status(401).json({ message: "እባክህ መጀመሪያ ግባ (Login)" });
  });

  // ======== Auth / RBAC
  app.get("/api/auth/status", (req, res) => res.json({ hasUsers: usersCount() > 0, me: userFromReq(req) }));
  app.post("/api/users", (req, res) => {
    const { name = "", role = "creator", pin = "" } = req.body || {};
    if (String(name).trim().length < 2 || String(pin).length < 4) return res.status(400).json({ message: "ስምና ቢያንስ 4 አሃዝ PIN ያስፈልጋል" });
    const first = usersCount() === 0;
    if (!first) { const u = requireRole(req, res, ["admin"]); if (u === false) return; }
    const r = ["creator", "reviewer", "approver", "admin"].includes(role) ? role : "creator";
    const info = sqlite.prepare("INSERT INTO users (name, role, pin_hash, created_at) VALUES (?,?,?,?)").run(String(name).trim(), first ? "admin" : r, hashPin(String(pin)), now());
    audit(first ? String(name) : userFromReq(req)?.name || null, "user.create", null, `${name} (${first ? "admin" : r})`);
    let token: string | undefined;
    if (first) { token = crypto.randomBytes(24).toString("hex"); sqlite.prepare("INSERT INTO sessions VALUES (?,?,?)").run(token, info.lastInsertRowid, now()); }
    res.json({ id: info.lastInsertRowid, token, user: { id: info.lastInsertRowid, name, role: first ? "admin" : r } });
  });
  app.get("/api/users", (req, res) => {
    const u = requireRole(req, res, ["admin"]); if (u === false) return;
    res.json(sqlite.prepare("SELECT id, name, role, created_at FROM users ORDER BY id").all());
  });
  app.delete("/api/users/:id", (req, res) => {
    const u = requireRole(req, res, ["admin"]); if (u === false) return;
    if (u && u.id === Number(req.params.id)) return res.status(400).json({ message: "ራስህን መሰረዝ አትችልም" });
    sqlite.prepare("DELETE FROM sessions WHERE user_id = ?").run(Number(req.params.id));
    sqlite.prepare("DELETE FROM users WHERE id = ?").run(Number(req.params.id));
    audit(u ? u.name : null, "user.delete", null, String(req.params.id));
    res.json({ ok: true });
  });
  app.post("/api/login", (req, res) => {
    const { name = "", pin = "" } = req.body || {};
    const ip = String(req.ip || req.socket.remoteAddress || "");
    const f = fails.get(ip);
    if (f && f.n >= 8 && f.until > Date.now()) return res.status(429).json({ message: "ብዙ ጊዜ ሞክረሃል — ከ10 ደቂቃ በኋላ እንደገና ሞክር" });
    const u: any = sqlite.prepare("SELECT id, name, role, pin_hash FROM users WHERE name = ?").get(String(name).trim());
    if (!u || !verifyPin(String(pin), u.pin_hash)) {
      fails.set(ip, { n: (f && f.until > Date.now() ? f.n : 0) + 1, until: Date.now() + 10 * 60 * 1000 });
      return res.status(401).json({ message: "ስም ወይም PIN ትክክል አይደለም" });
    }
    fails.delete(ip);
    if (!u.pin_hash.startsWith("scrypt$")) sqlite.prepare("UPDATE users SET pin_hash = ? WHERE id = ?").run(hashPin(String(pin)), u.id);
    const token = crypto.randomBytes(24).toString("hex");
    sqlite.prepare("INSERT INTO sessions VALUES (?,?,?)").run(token, u.id, now());
    audit(u.name, "login", null);
    res.json({ token, user: { id: u.id, name: u.name, role: u.role } });
  });
  app.post("/api/logout", (req, res) => { sqlite.prepare("DELETE FROM sessions WHERE token = ?").run(String(req.headers["x-studio-token"] || "")); res.json({ ok: true }); });

  // Server-side approval (records approver + role). Owner mode allowed when no team exists.
  app.post("/api/projects/:id/approve", (req, res) => {
    const u = requireRole(req, res, ["approver", "admin"]); if (u === false) return;
    const by = u ? u.name : String(req.body?.by || "");
    audit(by, "project.approve", Number(req.params.id), String(req.body?.note || ""));
    res.json({ ok: true, by, role: u ? u.role : "owner", at: now() });
  });
  app.post("/api/projects/:id/review", (req, res) => {
    const u = requireRole(req, res, ["reviewer", "approver", "admin"]); if (u === false) return;
    audit(u ? u.name : String(req.body?.by || "owner"), "project.review", Number(req.params.id), String(req.body?.comment || ""));
    res.json({ ok: true, by: u ? u.name : req.body?.by || "", at: now() });
  });

  // ======== Audit log
  app.post("/api/audit", (req, res) => {
    const { action = "", projectId = null, detail = "" } = req.body || {};
    if (!action) return res.status(400).json({ message: "action required" });
    audit(userFromReq(req)?.name || String(req.body?.by || "") || null, String(action).slice(0, 60), projectId, String(detail));
    res.json({ ok: true });
  });
  app.get("/api/audit", (_req, res) => res.json(sqlite.prepare("SELECT * FROM audit_log ORDER BY id DESC LIMIT 200").all()));

  // ======== Consent registry (voice / face)
  app.get("/api/consents", (_req, res) => res.json(sqlite.prepare("SELECT * FROM consents ORDER BY id DESC").all()));
  app.post("/api/consents", (req, res) => {
    const { person = "", kind = "voice_face", statement = "" } = req.body || {};
    if (String(person).trim().length < 2 || String(statement).trim().length < 10) return res.status(400).json({ message: "የሰውየው ስምና የፈቃድ መግለጫ ያስፈልጋል" });
    const by = userFromReq(req)?.name || String(req.body?.by || "");
    const info = sqlite.prepare("INSERT INTO consents (person, kind, statement, given_at, recorded_by) VALUES (?,?,?,?,?)").run(String(person).trim(), String(kind), String(statement).trim(), now(), by);
    audit(by || null, "consent.create", null, `${person} (${kind})`);
    res.json({ id: info.lastInsertRowid });
  });
  app.post("/api/consents/:id/revoke", (req, res) => {
    sqlite.prepare("UPDATE consents SET revoked_at = ? WHERE id = ?").run(now(), Number(req.params.id));
    audit(userFromReq(req)?.name || null, "consent.revoke", null, String(req.params.id));
    res.json({ ok: true });
  });

  // ======== Settings (brand library, prompt library, TikTok)
  const PUBLIC_KEYS = ["library", "brands"];
  app.get("/api/settings/:key", (req, res) => {
    if (!PUBLIC_KEYS.includes(req.params.key)) return res.status(404).json({ message: "not found" });
    res.json({ value: getSetting(req.params.key) });
  });
  app.put("/api/settings/:key", (req, res) => {
    if (!PUBLIC_KEYS.includes(req.params.key)) return res.status(404).json({ message: "not found" });
    setSetting(req.params.key, req.body?.value ?? null);
    res.json({ ok: true });
  });

  // ======== Metrics, analytics, personal prediction model
  app.get("/api/metrics", (_req, res) => res.json(sqlite.prepare("SELECT * FROM metrics ORDER BY id DESC").all()));
  app.post("/api/metrics", (req, res) => {
    const b = req.body || {};
    const n = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : null);
    const info = sqlite.prepare("INSERT INTO metrics (project_id, title, variant, platform, posted_at, views, retention, likes, shares, comments, features, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(n(b.projectId), String(b.title || ""), String(b.variant || "A"), String(b.platform || "TikTok"), String(b.postedAt || ""), n(b.views), n(b.retention), n(b.likes), n(b.shares), n(b.comments), JSON.stringify(b.features || {}), now());
    audit(userFromReq(req)?.name || null, "metrics.add", n(b.projectId), `${b.views} views`);
    res.json({ id: info.lastInsertRowid });
  });
  app.delete("/api/metrics/:id", (req, res) => { sqlite.prepare("DELETE FROM metrics WHERE id = ?").run(Number(req.params.id)); res.json({ ok: true }); });

  // ======== Multimodal input: upload audio/video -> Amharic transcript (Video-to-Text)
  app.post("/api/upload", express.raw({ type: "*/*", limit: "300mb" }), async (req, res) => {
    try {
      const mime = String(req.headers["content-type"] || "application/octet-stream");
      const ext = (String(req.query.ext || mime.split("/")[1] || "bin").replace(/[^a-z0-9]/gi, "") || "bin").toLowerCase();
      const name = `up-${rid()}.${ext}`;
      fs.writeFileSync(mp(name), req.body as Buffer);
      const isVideo = mime.startsWith("video/");
      const isAudio = mime.startsWith("audio/");
      let audioName = "", duration = 0;
      if (isVideo || isAudio) {
        audioName = `voice-${rid()}.mp3`;
        // ?clean=1 (recorded journalist voice): rumble/hiss filter, gentle compressor, broadcast loudness (-16 LUFS)
        const clean = req.query.clean === "1" && (isAudio || isVideo);
        const af = ["-af", "highpass=f=80,lowpass=f=12000,afftdn=nf=-25,acompressor=threshold=-20dB:ratio=3:attack=10:release=200,loudnorm=I=-16:TP=-1.5:LRA=11"];
        let ok = await ff(["-i", mp(name), "-vn", "-ac", "1", "-ar", "44100", ...(clean ? af : []), "-b:a", "128k", mp(audioName)]);
        if (!ok && clean) ok = await ff(["-i", mp(name), "-vn", "-ac", "1", "-ar", "44100", "-b:a", "128k", mp(audioName)]);
        if (!ok) audioName = isAudio ? name : "";
        duration = audioName ? await audioDuration(mp(audioName)) : 0;
      }
      // ?remux=1 (camera teleprompter take): browser WebM has no seek index → re-encode to a seekable 720p MP4 for the studio
      let url = `/api/media/${name}`;
      if (isVideo && req.query.remux === "1") {
        const mp4 = `cam-${rid()}.mp4`;
        const ok = await ff(["-i", mp(name), "-vf", "scale='min(720,iw)':-2,fps=30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p", "-an", "-movflags", "+faststart", mp(mp4)]);
        if (ok) url = `/api/media/${mp4}`;
      }
      res.json({ url, name, mime, isVideo, isAudio, audioUrl: audioName ? `/api/media/${audioName}` : "", duration });
    } catch (e) { fail(res, e); }
  });

  app.post("/api/transcribe", async (req, res) => {
    try {
      const { audioUrl, language = "am" } = req.body || {};
      const f = fromUrl(audioUrl);
      if (!fs.existsSync(f)) return res.status(404).json({ message: "ፋይሉ አልተገኘም" });
      const prompt = `Transcribe this recording verbatim in ${LANGS[language] || LANGS.am}. Split it into short subtitle lines (max 9 words each) and estimate start/end seconds for each line.
Return ONLY JSON: {"text":"full transcript","lines":[{"start":0.0,"end":2.5,"text":"..."}]}`;
      const mime = f.endsWith(".wav") ? "audio/wav" : "audio/mpeg";
      let raw: string;
      if (geminiEnabled()) raw = await geminiTranscribe(fs.readFileSync(f), mime, prompt);
      else raw = (await runAI({ mode: "transcribe", file: f, mime, prompt, system: "You are an accurate Ethiopian-language speech transcriber." }, 300000)).text;
      const s = raw.indexOf("{"), e = raw.lastIndexOf("}");
      let data: any;
      try { data = JSON.parse(raw.slice(s, e + 1)); } catch { data = { text: raw.trim(), lines: [] }; }
      res.json(data);
    } catch (e: any) {
      const msg = String(e?.message || e);
      res.status(500).json({ message: /input_file|file|unsupported|audio/i.test(msg) ? "ከድምጽ ጽሑፍ ማውጣት (STT) በዚህ AI ግንኙነት ላይ አልተገኘም። የGemini API key ሲሰራ በራሱ ይነቃል፤ እስከዚያው ጽሑፉን በእጅ ጻፍ።" : msg });
    }
  });

  // Auto-cut: remove silences from an audio track
  app.post("/api/autocut", async (req, res) => {
    try {
      const f = fromUrl(req.body?.audioUrl);
      if (!fs.existsSync(f)) return res.status(404).json({ message: "ፋይሉ አልተገኘም" });
      const out = `cut-${rid()}.mp3`;
      const ok = await ff(["-i", f, "-af", "silenceremove=start_periods=1:start_threshold=-45dB:stop_periods=-1:stop_duration=0.45:stop_threshold=-45dB", "-b:a", "128k", mp(out)]);
      if (!ok) return res.status(500).json({ message: "ffmpeg በዚህ server ላይ የለም" });
      const before = await audioDuration(f), after = await audioDuration(mp(out));
      audit(null, "media.autocut", null, `${before.toFixed(1)}s -> ${after.toFixed(1)}s`);
      res.json({ url: `/api/media/${out}`, duration: after, before });
    } catch (e) { fail(res, e); }
  });

  // Long text -> short script
  app.post("/api/script-from-text", async (req, res) => {
    try {
      const { text = "", brand = {}, seconds = 45, studio = "solo", language = "am" } = req.body || {};
      if (String(text).trim().length < 20) return res.status(400).json({ message: "ጽሑፉ በጣም አጭር ነው" });
      // length budget: the chosen duration must be honoured (Amharic news ≈ 1.9 words/s, others ≈ 2.4)
      const secs = Math.max(15, Math.min(600, Number(seconds) || 45));
      const srcWords = String(text).split(/\s+/).filter(Boolean).length;
      const wps = language === "am" || language === "ti" ? 1.9 : 2.4;
      const target = Math.min(Math.round(secs * wps), Math.round(srcWords * 1.05));
      const lines = Math.max(3, Math.round(target / 22));
      const budget = target >= 120
        ? `LENGTH: the script must be about ${target} words in total (hook + body + cta) — about ${lines} body lines of 15-28 words each — so it fills ${secs} seconds when read at a calm news pace. Do NOT compress it into a short summary. Cover the text in order and keep every key detail: names, places, numbers, dates, quotes, causes and reactions. Only drop repetition and filler. If the text itself is shorter than that, use all of it and do not invent anything.`
        : `LENGTH: about ${target} words in total.`;
      const prompt = `Turn the following long text into a ${secs}-second vertical short-video script written in ${LANGS[language] || LANGS.am}.
Keep only facts present in the text. Studio: ${studio}. Brand: ${JSON.stringify(brand)}.
${budget}
${studio === "panel" ? 'Make it a lively conversation between two hosts A and B; "speakers" gives the speaker for hook, each body line, and cta in order.' : ""}
Text:
"""${String(text).slice(0, 12000)}"""
Return JSON: {"title":"...","hook":"...","body":["..."],"cta":"...","altHooks":["...","..."]${studio === "panel" ? ',"speakers":["A","B",...]' : ""}}`;
      let data = await scriptJSON(llmJSON, SYS, prompt, language, String(text));
      const wordsOf = (d0: any) => { const d = d0?.script ?? d0; return [d?.hook, ...(Array.isArray(d?.body) ? d.body : []), d?.cta].join(" ").split(/\s+/).filter(Boolean).length; };
      if (target >= 120 && wordsOf(data) < target * 0.65) {
        // too short for the chosen length: ask once more, firmly
        const again = await scriptJSON(llmJSON, SYS, prompt + `\n\nIMPORTANT: your previous answer had only ${wordsOf(data)} words — far too short for ${secs} seconds. Rewrite it at about ${target} words (${lines} body lines), keeping all the key details of the text.`, language, String(text)).catch(() => null);
        if (again && wordsOf(again) > wordsOf(data)) data = again;
      }
      res.json(data);
    } catch (e) { fail(res, e); }
  });

  // Panel / debate: per-line TTS with two voices, concatenated => exact timings
  app.post("/api/dialogue", async (req, res) => {
    try {
      const { lines = [], voices = { A: "kore", B: "charon" }, engine, polish, calm } = req.body || {};
      const rate = calm ? "-11%" : undefined; // Full Mode: 5 % calmer than the usual -6 %
      const L = (lines as any[]).filter((l) => l?.text?.trim()).slice(0, 140).map((l) => (polish ? { ...l, text: polishAm(String(l.text)) } : l));
      if (!L.length) return res.status(400).json({ message: "lines required" });
      const files = await pool(L, 4, (l) => tts(String(l.text).slice(0, 600), voices[l.speaker] || voices.A, engine, rate));
      const out = `dialogue-${rid()}.mp3`;
      const list = mp(`list-${rid()}.txt`);
      // normalise each file then concat
      const norm = await pool(files, 6, async (n) => { const o = `n-${rid()}.mp3`; const ok = await ff(["-i", mp(n), "-ac", "1", "-ar", "44100", "-b:a", "128k", mp(o)]); return ok ? o : n; });
      fs.writeFileSync(list, norm.map((n) => `file '${mp(n)}'`).join("\n"));
      const ok = await ff(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", mp(out)]);
      if (!ok) {
        // fallback: single multi-speaker call
        const useG = geminiEnabled() && engine === "gemini";
        const n = `dialogue-${rid()}.${useG ? "wav" : "mp3"}`;
        if (useG) fs.writeFileSync(mp(n), await geminiDialogue(L.map((l: any) => ({ ...l, text: speakableAmharic(String(l.text)) })), voices));
        else await runAI({ mode: "dialogue", lines: L.map((l) => ({ speaker: voices[l.speaker] || voices.A, text: l.text })), out: mp(n) }, 300000);
        return res.json({ url: `/api/media/${n}`, duration: await audioDuration(mp(n)), timings: null });
      }
      const durs = await Promise.all(norm.map((n) => audioDuration(mp(n))));
      let t = 0;
      const timings = durs.map((x) => { const seg = { start: +t.toFixed(2), end: +(t + x).toFixed(2) }; t += x; return seg; });
      if (polish) {
        const m = await masterVoice(mp(out)), k = m.ratio;
        return res.json({ url: `/api/media/${path.basename(m.file)}`, duration: (await audioDuration(m.file)) || t * k, timings: timings.map((x) => ({ start: +(x.start * k).toFixed(2), end: +(x.end * k).toFixed(2) })) });
      }
      res.json({ url: `/api/media/${out}`, duration: await audioDuration(mp(out)) || t, timings });
    } catch (e) { fail(res, e); }
  });

  // Long-form solo narration (up to 6 minutes): chunk lines, TTS in parallel, concat, per-line timings
  app.post("/api/tts-long", async (req, res) => {
    try {
      const { lines = [], voice = "kore", engine, polish, calm } = req.body || {};
      const rate = calm ? "-11%" : undefined; // Full Mode: 5 % calmer than the usual -6 %
      const L: string[] = (lines as any[]).map((l) => String(typeof l === "string" ? l : l?.text || "").trim()).filter(Boolean).slice(0, 160).map((t) => (polish ? polishAm(t) : t));
      if (!L.length) return res.status(400).json({ message: "lines required" });
      const chunks: number[][] = []; let cur: number[] = [], len = 0;
      L.forEach((t, i) => { if (cur.length && len + t.length > 1100) { chunks.push(cur); cur = []; len = 0; } cur.push(i); len += t.length + 1; });
      if (cur.length) chunks.push(cur);
      const files = await pool(chunks, 4, (c) => tts(c.map((i) => L[i]).join(" "), voice, engine, rate));
      const norm = await pool(files, 4, async (n) => { const o = `n-${rid()}.mp3`; const ok = await ff(["-i", mp(n), "-ac", "1", "-ar", "44100", "-b:a", "128k", mp(o)]); return ok ? o : n; });
      const out = `tts-long-${rid()}.mp3`;
      const list = mp(`list-${rid()}.txt`);
      fs.writeFileSync(list, norm.map((n) => `file '${mp(n)}'`).join("\n"));
      if (!(await ff(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", mp(out)]))) throw new Error("ድምጾቹን ማገናኘት አልተቻለም");
      const durs = await Promise.all(norm.map((n) => audioDuration(mp(n))));
      const timings: { start: number; end: number }[] = [];
      let t = 0;
      chunks.forEach((c, ci) => {
        const tot = c.reduce((a, i) => a + L[i].length, 0) || 1;
        c.forEach((i) => { const d = (L[i].length / tot) * durs[ci]; timings.push({ start: +t.toFixed(2), end: +(t + d).toFixed(2) }); t += d; });
      });
      if (polish) {
        const m = await masterVoice(mp(out)), k = m.ratio, mo = path.basename(m.file);
        return res.json({ url: `/api/media/${mo}`, duration: (await audioDuration(m.file)) || t * k, timings: timings.map((x) => ({ start: +(x.start * k).toFixed(2), end: +(x.end * k).toFixed(2) })) });
      }
      res.json({ url: `/api/media/${out}`, duration: (await audioDuration(mp(out))) || t, timings });
    } catch (e) { fail(res, e); }
  });

  // ---- free stock photos (no AI cost): Pexels (PEXELS_API_KEY) -> Pixabay (PIXABAY_API_KEY) -> Openverse public domain (no key)
  const stockSeen = new Set<string>();
  async function stockPhoto(q: string): Promise<string> {
    const query = String(q || "").replace(/[<>"#%{}|\\^`\[\]]/g, " ").trim().slice(0, 80);
    if (!query) return "";
    const cands: string[] = [];
    const get = async (url: string, headers: Record<string, string> = {}) => { const r = await fetch(url, { headers: { "User-Agent": "MizanMediaStudio/1.0", ...headers } }); if (!r.ok) throw new Error(`stock ${r.status}`); return r.json() as any; };
    if (process.env.PEXELS_API_KEY) {
      try { const j = await get(`https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&orientation=portrait&per_page=6`, { Authorization: process.env.PEXELS_API_KEY }); for (const p of j.photos || []) cands.push(p.src?.portrait || p.src?.large); } catch (e) { console.error("pexels", e); }
    }
    if (!cands.length && process.env.PIXABAY_API_KEY) {
      try { const j = await get(`https://pixabay.com/api/?key=${process.env.PIXABAY_API_KEY}&q=${encodeURIComponent(query)}&orientation=vertical&image_type=photo&safesearch=true&per_page=6`); for (const h of j.hits || []) cands.push(h.largeImageURL || h.webformatURL); } catch (e) { console.error("pixabay", e); }
    }
    if (!cands.length) {
      // public-domain / CC0 only, so no attribution is required
      try { const j = await get(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&license=cc0,pdm&aspect_ratio=tall&mature=false&page_size=8`); for (const r of j.results || []) cands.push(r.url); } catch (e) { console.error("openverse", e); }
      if (!cands.length) { try { const j = await get(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&license=cc0,pdm&mature=false&page_size=8`); for (const r of j.results || []) cands.push(r.url); } catch { /* ignore */ } }
    }
    for (const u of cands.filter(Boolean)) {
      if (stockSeen.has(u)) continue;
      try {
        const r = await fetch(u, { headers: { "User-Agent": "MizanMediaStudio/1.0" } });
        const type = r.headers.get("content-type") || "";
        if (!r.ok || !type.startsWith("image/")) continue;
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length < 8000 || buf.length > 12_000_000) continue;
        const n = `stock-${rid()}.${type.includes("png") ? "png" : type.includes("webp") ? "webp" : "jpg"}`;
        fs.writeFileSync(mp(n), buf); stockSeen.add(u); if (stockSeen.size > 500) stockSeen.clear();
        return n;
      } catch { /* try the next one */ }
    }
    return "";
  }
  app.post("/api/stock-broll", async (req, res) => {
    try {
      const qs: string[] = (Array.isArray(req.body?.queries) ? req.body.queries : []).slice(0, 12).map(String);
      const names = await pool(qs, 3, (q) => stockPhoto(q).catch(() => ""));
      res.json({ images: names.map((n) => (n ? `/api/media/${n}` : "")), source: process.env.PEXELS_API_KEY ? "pexels" : process.env.PIXABAY_API_KEY ? "pixabay" : "openverse" });
    } catch (e) { fail(res, e); }
  });

  // B-roll images per segment: free stock photos by default; AI-generated images only when asked (source: "ai")
  app.post("/api/broll", async (req, res) => {
    try {
      const { segments = [], topic = "", source = "stock", queries } = req.body || {};
      const segs = (segments as string[]).slice(0, source === "ai" ? 6 : 12);
      if (source !== "ai") {
        let qs: string[] = Array.isArray(queries) && queries.length ? queries.map(String) : [];
        if (!qs.length) {
          const plan = await llmJSON(SYS, `For a vertical short video about "${topic}", give one short English stock-photo search phrase (2-4 words, concrete and visual, no names of real people) for each line:\n${segs.map((s, i) => `${i + 1}. ${s}`).join("\n")}\nReturn JSON: {"queries":["...", "..."]}`);
          qs = (plan.queries || []).map(String);
        }
        const names = await pool(qs.slice(0, segs.length || qs.length), 3, (q) => stockPhoto(q).catch(() => ""));
        return res.json({ images: names.map((n) => (n ? `/api/media/${n}` : "")), source: "stock" });
      }
      const plan = await llmJSON(SYS, `For a vertical Amharic short video about "${topic}", write one English image prompt (photorealistic B-roll, Ethiopian context where relevant, no text, no logos, no real identifiable people) for each subtitle line:
${segs.map((s, i) => `${i + 1}. ${s}`).join("\n")}
Return JSON: {"prompts":["...", "..."]}`);
      const prompts: string[] = (plan.prompts || []).slice(0, segs.length);
      const names = await pool(prompts, 3, (p) => image(`Vertical 9:16 B-roll photo. ${p}`).catch(() => ""));
      res.json({ images: names.map((n) => (n ? `/api/media/${n}` : "")) });
    } catch (e) { fail(res, e); }
  });

  // Text-to-Video / Image-to-Video clip (Veo)
  app.post("/api/video-clip", async (req, res) => {
    try {
      const { prompt = "", imageUrl = "", prank = false, consent = false } = req.body || {};
      if (prank && !consent) return res.status(400).json({ message: "ለፕራንክ ክሊፕ በፎቶው ላይ ያለው ሰው ፈቃድ (ወይም የራስህ መሆኑን) ማረጋገጥ ያስፈልጋል።" });
      const safe = prank ? "Harmless comedic transformation only: no violence, no gore, no injury, no nudity or sexual content, no real-world harm, nothing that could pass as real news. Keep the same person recognisable at the start. " : "";
      const p = `Vertical 9:16 cinematic short clip, no text, no logos. ${safe}${prompt}`;
      const n = `clip-${rid()}.mp4`;
      const img = imageUrl ? fromUrl(imageUrl) : "";
      const hasImg = img && fs.existsSync(img);
      const mime = img.endsWith(".png") ? "image/png" : "image/jpeg";
      if (geminiEnabled()) fs.writeFileSync(mp(n), await geminiVideo(p, hasImg ? { data: fs.readFileSync(img), mime } : undefined));
      else await runAI({ mode: "video", prompt: p, duration: 8, out: mp(n), ...(hasImg ? { image: img, image_mime: mime } : {}) }, 420000);
      audit(null, prank ? "media.prank_clip" : "media.video_clip", null, String(prompt).slice(0, 120));
      res.json({ url: `/api/media/${n}` });
    } catch (e) { fail(res, e); }
  });

  // Place presenter photo inside a generated studio (background replacement)
  app.post("/api/presenter-studio", async (req, res) => {
    try {
      const { presenterUrl = "", studio = "solo" } = req.body || {};
      const f = fromUrl(presenterUrl);
      if (!fs.existsSync(f)) return res.status(404).json({ message: "ፎቶው አልተገኘም" });
      const mime = f.endsWith(".png") ? "image/png" : f.endsWith(".webp") ? "image/webp" : "image/jpeg";
      const n = await image(`Keep this exact person (same face, identity, clothing) and replace only the background with ${studio === "news" ? "a modern Ethiopian TV news studio with green and gold lighting" : "a warm modern creator room in Addis Ababa"}. Vertical 9:16 portrait, head and shoulders centred, photorealistic, no text.`, { file: f, mime });
      res.json({ url: `/api/media/${n}` });
    } catch (e) { fail(res, e); }
  });

  // Thumbnail background
  app.post("/api/thumbnail-bg", async (req, res) => {
    try {
      const { topic = "" } = req.body || {};
      const n = await image(`Vertical 9:16 eye-catching social media thumbnail background about: ${topic}. Bold composition, strong subject in upper half, empty lower third for a title, high contrast, no text, no logos.`);
      res.json({ url: `/api/media/${n}` });
    } catch (e) { fail(res, e); }
  });

  // Engagement / retention prediction (AI review + transparent heuristic)
  app.post("/api/predict", async (req, res) => {
    try {
      const { script = "", hook = "", seconds = 45, studio = "solo", trend = false, hasBroll = false, hasMusic = false, platform: p0 = "TikTok", platforms: pl, history = [], realistic = false } = req.body || {};
      const plats: string[] = Array.isArray(pl) && pl.length ? pl.map(String).slice(0, 4) : [String(p0)];
      const platform = plats.join(", ");
      const hist = (history as any[]).slice(0, 20).map((h) => `- "${h.title}" views=${h.views} retention=${h.retention}%`).join("\n");
      const data = await llmJSON(SYS, `You are a short-video performance analyst for Ethiopian ${platform} audiences.
Predict how this video will perform BEFORE publishing. Be honest and calibrated; this is an estimate, not a guarantee.
Hook: "${hook}"
Script: """${script}"""
Length: ${seconds}s. Studio: ${studio}. Photorealistic presenters: ${realistic}. Tied to a current trend: ${trend}. Has B-roll: ${hasBroll}. Has music: ${hasMusic}.
Assume a small/new Ethiopian creator account (a few hundred to a few thousand followers) unless past results show otherwise. Longer videos (over 60s) usually have lower % retention.
${hist ? `Creator's past results:\n${hist}` : "No past results yet."}
Return JSON: {"retention":0-100 (expected average % watched),"hookHold":0-100 (expected % still watching at 3s),"engagement":"low|medium|high","score":0-100,"views":integer (expected total views in first 7 days across all platforms),
"platforms":[${plats.map((p) => `{"platform":"${p}","views":int,"viewsLow":int,"viewsHigh":int,"retention":0-100,"score":0-100,"note":"short Amharic tip for this platform"}`).join(",")}],
"reasons":["short Amharic reason", "..."],"fixes":["concrete Amharic improvement", "..."],"altTitles":["Amharic", "Amharic"],"bestTime":"best posting time in Ethiopia (EAT), Amharic"}`);
      const num = (v: any, d = 0) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : d);
      const list = plats.map((p) => {
        const x = (Array.isArray(data.platforms) ? data.platforms : []).find((q: any) => String(q?.platform || "").toLowerCase().startsWith(p.toLowerCase().split(" ")[0])) || {};
        const v = num(x.views, 0);
        return { platform: p, views: v, viewsLow: num(x.viewsLow, Math.round(v * 0.5)), viewsHigh: num(x.viewsHigh, Math.round(v * 1.8)), retention: Math.min(100, num(x.retention, num(data.retention))), score: Math.min(100, num(x.score, num(data.score))), note: String(x.note || "") };
      });
      res.json({ ...data, platforms: list, views: num(data.views, list.reduce((a, b) => a + b.views, 0)) || list.reduce((a, b) => a + b.views, 0) });
    } catch (e) { fail(res, e); }
  });

  // Audience comments -> themes and topic ideas
  app.post("/api/audience", async (req, res) => {
    try {
      const { comments = "", brand = {} } = req.body || {};
      if (String(comments).trim().length < 10) return res.status(400).json({ message: "አስተያየቶችን ለጥፍ" });
      const data = await llmJSON(SYS, `These are comments from the creator's followers:
"""${String(comments).slice(0, 8000)}"""
Brand: ${JSON.stringify(brand)}. Summarise what the audience wants and propose 4 new short-video topics.
Return JSON: {"themes":["Amharic theme", "..."],"sentiment":"positive|mixed|negative","topics":[{"title":"Amharic","angle":"Amharic","why":"Amharic","trend":null,"format":"solo|news|panel"}]}`);
      res.json(data);
    } catch (e) { fail(res, e); }
  });

  // Reply drafts for a real comment
  app.post("/api/reply", async (req, res) => {
    try {
      const { comment = "", brand = {}, context = "" } = req.body || {};
      const data = await llmJSON(SYS, `Write 3 short, kind, on-brand Amharic replies to this comment on our video "${context}". Never insult, never argue; if it is hateful, suggest a calm reply or "hide".
Comment: "${comment}". Brand: ${JSON.stringify(brand)}.
Return JSON: {"replies":["...","...","..."],"flag":"ok|hide|report"}`);
      res.json(data);
    } catch (e) { fail(res, e); }
  });

  // ======== TikTok Content Posting API (inbox upload => draft in creator's TikTok app)
  const tk = () => getSetting("tiktok") || {};
  app.get("/api/tiktok/status", (_req, res) => { const t = tk(); res.json({ configured: !!(t.clientKey && t.clientSecret), connected: !!t.accessToken, redirectUri: t.redirectUri || "", openId: t.openId || "" }); });
  app.put("/api/tiktok/config", (req, res) => {
    const u = requireRole(req, res, ["admin"]); if (u === false) return;
    const { clientKey = "", clientSecret = "", redirectUri = "" } = req.body || {};
    setSetting("tiktok", { ...tk(), clientKey: String(clientKey).trim(), clientSecret: String(clientSecret).trim() || tk().clientSecret, redirectUri: String(redirectUri).trim() });
    audit(u ? u.name : null, "tiktok.config", null);
    res.json({ ok: true });
  });
  app.get("/api/tiktok/auth-url", (_req, res) => {
    const t = tk();
    if (!t.clientKey || !t.redirectUri) return res.status(400).json({ message: "TikTok client key እና redirect URI አልተዘጋጁም" });
    const state = rid(); setSetting("tiktok", { ...t, state });
    const u = new URL("https://www.tiktok.com/v2/auth/authorize/");
    u.searchParams.set("client_key", t.clientKey); u.searchParams.set("scope", "user.info.basic,video.upload");
    u.searchParams.set("response_type", "code"); u.searchParams.set("redirect_uri", t.redirectUri); u.searchParams.set("state", state);
    res.json({ url: u.toString() });
  });
  app.get("/api/tiktok/callback", async (req, res) => {
    try {
      const t = tk();
      if (!req.query.code || req.query.state !== t.state) return res.status(400).send("Invalid TikTok callback");
      const r = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_key: t.clientKey, client_secret: t.clientSecret, code: String(req.query.code), grant_type: "authorization_code", redirect_uri: t.redirectUri }),
      });
      const j: any = await r.json();
      if (!j.access_token) return res.status(400).send("TikTok token error: " + (j.error_description || j.error || r.status));
      setSetting("tiktok", { ...t, accessToken: j.access_token, refreshToken: j.refresh_token, openId: j.open_id, expiresAt: Date.now() + (j.expires_in || 0) * 1000, state: "" });
      audit(null, "tiktok.connect", null, j.open_id || "");
      res.send("<html><body style='font-family:sans-serif;padding:24px'><h2>TikTok ተገናኝቷል</h2><p>ይህን ገጽ ዝጋና ወደ ስቱዲዮው ተመለስ።</p></body></html>");
    } catch (e) { fail(res, e); }
  });
  async function tiktokSend(file: string): Promise<string> {
    const t = tk();
    if (!t.accessToken) throw new Error("TikTok አልተገናኘም");
    const buf = fs.readFileSync(file);
    const init = await fetch("https://open.tiktokapis.com/v2/post/publish/inbox/video/init/", {
      method: "POST", headers: { Authorization: `Bearer ${t.accessToken}`, "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ source_info: { source: "FILE_UPLOAD", video_size: buf.length, chunk_size: buf.length, total_chunk_count: 1 } }),
    });
    const ij: any = await init.json();
    if (ij?.error?.code && ij.error.code !== "ok") throw new Error(`TikTok: ${ij.error.message || ij.error.code}`);
    const put = await fetch(ij.data.upload_url, { method: "PUT", headers: { "Content-Type": "video/mp4", "Content-Length": String(buf.length), "Content-Range": `bytes 0-${buf.length - 1}/${buf.length}` }, body: buf });
    if (!put.ok) throw new Error(`TikTok upload HTTP ${put.status}`);
    return ij.data.publish_id;
  }
  app.post("/api/tiktok/upload", async (req, res) => {
    try {
      const u = requireRole(req, res, ["approver", "admin"]); if (u === false) return;
      const f = fromUrl(req.body?.video);
      if (!fs.existsSync(f)) return res.status(404).json({ message: "ቪዲዮው አልተገኘም — መጀመሪያ አዘጋጅ" });
      const id = await tiktokSend(f);
      audit(u ? u.name : null, "tiktok.upload", Number(req.body?.projectId) || null, id);
      res.json({ ok: true, publishId: id });
    } catch (e: any) { res.status(400).json({ message: String(e?.message || e) }); }
  });

  // ======== YouTube Shorts (YouTube Data API v3), Facebook Page, Instagram Reels (Graph API)
  const yt = () => getSetting("youtube") || {};
  const fb = () => getSetting("facebook") || {};
  const ig = () => getSetting("instagram") || {};
  const GRAPH = "https://graph.facebook.com/v21.0";
  app.get("/api/social/status", (_req, res) => {
    const t = tk(), y = yt(), f = fb(), i = ig();
    res.json({
      TikTok: { configured: !!t.clientKey, connected: !!t.accessToken },
      "YouTube Shorts": { configured: !!(y.clientId && y.clientSecret), connected: !!y.refreshToken, redirectUri: y.redirectUri || "", privacy: y.privacy || "private" },
      "Facebook Reels": { configured: !!(f.pageId && f.pageToken), connected: !!(f.pageId && f.pageToken), pageId: f.pageId || "" },
      "Instagram Reels": { configured: !!(i.igUserId && i.accessToken), connected: !!(i.igUserId && i.accessToken), igUserId: i.igUserId || "", publicBase: i.publicBase || "" },
    });
  });
  app.put("/api/social/:platform/config", (req, res) => {
    const u = requireRole(req, res, ["admin"]); if (u === false) return;
    const b = req.body || {}; const str = (v: any) => String(v || "").trim();
    const p = req.params.platform;
    if (p === "youtube") setSetting("youtube", { ...yt(), clientId: str(b.clientId) || yt().clientId, clientSecret: str(b.clientSecret) || yt().clientSecret, redirectUri: str(b.redirectUri) || yt().redirectUri, privacy: ["private", "unlisted", "public"].includes(b.privacy) ? b.privacy : yt().privacy || "private" });
    else if (p === "facebook") setSetting("facebook", { ...fb(), pageId: str(b.pageId) || fb().pageId, pageToken: str(b.pageToken) || fb().pageToken });
    else if (p === "instagram") setSetting("instagram", { ...ig(), igUserId: str(b.igUserId) || ig().igUserId, accessToken: str(b.accessToken) || ig().accessToken, publicBase: str(b.publicBase) || ig().publicBase });
    else return res.status(400).json({ message: "unknown platform" });
    audit(u ? u.name : null, `${p}.config`, null);
    res.json({ ok: true });
  });
  app.delete("/api/social/:platform", (req, res) => {
    const u = requireRole(req, res, ["admin"]); if (u === false) return;
    const key = ({ youtube: "youtube", facebook: "facebook", instagram: "instagram", tiktok: "tiktok" } as any)[req.params.platform];
    if (!key) return res.status(400).json({ message: "unknown platform" });
    setSetting(key, {}); audit(u ? u.name : null, `${key}.disconnect`, null); res.json({ ok: true });
  });
  app.get("/api/youtube/auth-url", (_req, res) => {
    const y = yt();
    if (!y.clientId || !y.redirectUri) return res.status(400).json({ message: "YouTube client ID እና redirect URI አልተዘጋጁም" });
    const state = rid(); setSetting("youtube", { ...y, state });
    const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    u.searchParams.set("client_id", y.clientId); u.searchParams.set("redirect_uri", y.redirectUri); u.searchParams.set("response_type", "code");
    u.searchParams.set("scope", "https://www.googleapis.com/auth/youtube.upload"); u.searchParams.set("access_type", "offline"); u.searchParams.set("prompt", "consent"); u.searchParams.set("state", state);
    res.json({ url: u.toString() });
  });
  app.get("/api/youtube/callback", async (req, res) => {
    try {
      const y = yt();
      if (!req.query.code || req.query.state !== y.state) return res.status(400).send("Invalid YouTube callback");
      const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ code: String(req.query.code), client_id: y.clientId, client_secret: y.clientSecret, redirect_uri: y.redirectUri, grant_type: "authorization_code" }) });
      const j: any = await r.json();
      if (!j.refresh_token && !j.access_token) return res.status(400).send("YouTube token error: " + (j.error_description || j.error || r.status));
      setSetting("youtube", { ...y, refreshToken: j.refresh_token || y.refreshToken, accessToken: j.access_token, expiresAt: Date.now() + (j.expires_in || 0) * 1000, state: "" });
      audit(null, "youtube.connect", null);
      res.send("<html><body style='font-family:sans-serif;padding:24px'><h2>YouTube ተገናኝቷል</h2><p>ይህን ገጽ ዝጋና ወደ ስቱዲዮው ተመለስ።</p></body></html>");
    } catch (e) { fail(res, e); }
  });
  async function ytToken(): Promise<string> {
    const y = yt();
    if (!y.refreshToken) throw new Error("YouTube አልተገናኘም");
    if (y.accessToken && y.expiresAt > Date.now() + 60000) return y.accessToken;
    const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: y.clientId, client_secret: y.clientSecret, refresh_token: y.refreshToken, grant_type: "refresh_token" }) });
    const j: any = await r.json();
    if (!j.access_token) throw new Error("YouTube token refresh failed: " + (j.error_description || j.error || r.status));
    setSetting("youtube", { ...y, accessToken: j.access_token, expiresAt: Date.now() + (j.expires_in || 0) * 1000 });
    return j.access_token;
  }
  async function youtubeSend(file: string, title: string, description: string, tags: string[]): Promise<string> {
    const token = await ytToken();
    const meta = { snippet: { title: (title.includes("#Shorts") ? title : `${title} #Shorts`).slice(0, 100), description: description.slice(0, 4900), tags: tags.map((t) => t.replace(/^#/, "")).slice(0, 15), categoryId: "22" }, status: { privacyStatus: yt().privacy || "private", selfDeclaredMadeForKids: false, containsSyntheticMedia: true } };
    const boundary = "studio" + rid();
    const head = Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: video/mp4\r\n\r\n`);
    const body = Buffer.concat([head, fs.readFileSync(file), Buffer.from(`\r\n--${boundary}--\r\n`)]);
    const r = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=multipart&part=snippet,status", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${boundary}`, "Content-Length": String(body.length) }, body });
    const j: any = await r.json();
    if (!r.ok) throw new Error(`YouTube: ${j?.error?.message || r.status}`);
    return j.id;
  }
  async function facebookSend(file: string, description: string, title: string): Promise<string> {
    const f = fb();
    if (!f.pageId || !f.pageToken) throw new Error("Facebook Page አልተገናኘም");
    const form = new FormData();
    form.append("access_token", f.pageToken); form.append("description", description); form.append("title", title.slice(0, 255));
    form.append("source", new Blob([fs.readFileSync(file)], { type: "video/mp4" }), path.basename(file));
    const r = await fetch(`https://graph-video.facebook.com/v21.0/${encodeURIComponent(f.pageId)}/videos`, { method: "POST", body: form });
    const j: any = await r.json();
    if (!r.ok || !j.id) throw new Error(`Facebook: ${j?.error?.message || r.status}`);
    return j.id;
  }
  async function instagramSend(file: string, caption: string): Promise<string> {
    const i = ig();
    if (!i.igUserId || !i.accessToken) throw new Error("Instagram አልተገናኘም");
    if (!i.publicBase) throw new Error("Instagram የቪዲዮውን የህዝብ URL ይፈልጋል — የታተመውን የአፕ አድራሻ (Public base URL) አስገባ");
    const videoUrl = `${String(i.publicBase).replace(/\/$/, "")}/api/media/${path.basename(file)}`;
    const q = (o: Record<string, string>) => new URLSearchParams({ ...o, access_token: i.accessToken });
    const c = await fetch(`${GRAPH}/${encodeURIComponent(i.igUserId)}/media`, { method: "POST", body: q({ media_type: "REELS", video_url: videoUrl, caption: caption.slice(0, 2200) }) });
    const cj: any = await c.json();
    if (!cj.id) throw new Error(`Instagram: ${cj?.error?.message || c.status}`);
    for (let k = 0; k < 40; k++) {
      await new Promise((r) => setTimeout(r, 5000));
      const st: any = await (await fetch(`${GRAPH}/${cj.id}?${q({ fields: "status_code" })}`)).json();
      if (st.status_code === "FINISHED") break;
      if (st.status_code === "ERROR" || st.status_code === "EXPIRED") throw new Error("Instagram ቪዲዮውን ማስኬድ አልቻለም");
    }
    const p = await fetch(`${GRAPH}/${encodeURIComponent(i.igUserId)}/media_publish`, { method: "POST", body: q({ creation_id: cj.id }) });
    const pj: any = await p.json();
    if (!pj.id) throw new Error(`Instagram: ${pj?.error?.message || p.status}`);
    return pj.id;
  }
  // One click => every selected platform. Platforms without an API connection come back as "manual".
  app.post("/api/publish", async (req, res) => {
    try {
      const u = requireRole(req, res, ["approver", "admin"]); if (u === false) return;
      const { video = "", platforms = [], caption = "", title = "", hashtags = [], projectId = null } = req.body || {};
      const f = fromUrl(video);
      if (!video || !fs.existsSync(f)) return res.status(404).json({ message: "ቪዲዮው አልተገኘም — መጀመሪያ አዘጋጅ" });
      const tags: string[] = (hashtags as any[]).map(String);
      const text = [caption, tags.join(" ")].filter(Boolean).join("\n\n");
      const st = { TikTok: !!tk().accessToken, "YouTube Shorts": !!yt().refreshToken, "Facebook Reels": !!(fb().pageId && fb().pageToken), "Instagram Reels": !!(ig().igUserId && ig().accessToken) } as Record<string, boolean>;
      const results = await Promise.all((platforms as string[]).slice(0, 4).map(async (p) => {
        if (!st[p]) return { platform: p, ok: false, mode: "manual", message: "API አልተገናኘም — አውርድና በእጅ ጫን" };
        try {
          const ref = p === "TikTok" ? await tiktokSend(f) : p === "YouTube Shorts" ? await youtubeSend(f, String(title), text, tags) : p === "Facebook Reels" ? await facebookSend(f, text, String(title)) : await instagramSend(f, text);
          audit(u ? u.name : null, "publish", Number(projectId) || null, `${p}: ${ref}`);
          return { platform: p, ok: true, mode: "api", ref, message: p === "TikTok" ? "ወደ TikTok Inbox ተልኳል" : p === "YouTube Shorts" ? `ተጭኗል (${yt().privacy || "private"})` : "ተለጥፏል" };
        } catch (e: any) { return { platform: p, ok: false, mode: "error", message: String(e?.message || e).slice(0, 200) }; }
      }));
      res.json({ results });
    } catch (e) { fail(res, e); }
  });
}
