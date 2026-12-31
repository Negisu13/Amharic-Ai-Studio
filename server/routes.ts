import type { Express, Request, Response } from "express";
import { registerLegal, registerTikTokVerify } from "./legal";
import express from "express";
import type { Server } from "node:http";
import { spawn } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { storage, sqlite } from "./storage";
import { geminiEnabled, geminiJSON, geminiText, geminiTTS, geminiImage, geminiMusic, geminiVision, NO_AI_MESSAGE, QuotaError } from "./gemini";
import { insertProjectSchema } from "@shared/schema";
import { registerAvatar } from "./avatar";
import { registerGlobal } from "./global";
import { registerDesk } from "./desk";
import { addBumpers } from "./bumpers";
import { registerReward } from "./reward";
import { registerAds } from "./ads";
import { registerNotary } from "./notary";
import { registerNetworkFeed } from "./networkFeed";
import { registerNetworkVideo } from "./networkVideo";
import { polishAm, masterVoice } from "./amPolish";
import { registerAmFastExport } from "./amFastExport";
import { registerAmServerRender } from "./amServerRender";
import { registerAmVoice } from "./amVoice";
import { registerSite, setSiteAI } from "./site";
import { registerNewsroom } from "./newsroom";
import { registerAmNewsroom } from "./amNewsroom";
import { registerAmWrite } from "./amWrite";
import { registerAmEditor } from "./amEditor";
import { registerAmHeadlines } from "./amHeadlines";
import { registerViralDirector } from "./viralDirector";
import { registerCompliance, requireCompliance, requirePublishToken, makeToken, dbPool } from "./complianceGate";
import { registerHealPatrol } from "./healPatrol";
import { registerFeatures, LANGS, scriptJSON, sysFor, speak } from "./features";
import { registerMizan, categoryPrompt } from "./mizan";

const ROOT = process.cwd();
const MEDIA = path.join(process.env.DATA_DIR || ROOT, "media");
fs.mkdirSync(MEDIA, { recursive: true });

// Hourly cleanup of old generated media. Files still referenced by a saved project are kept,
// so reopening a project never shows broken audio/images. TTL: MEDIA_TTL_HOURS (default 24).
function cleanMedia() {
  try {
    const ttl = Math.max(1, Number(process.env.MEDIA_TTL_HOURS) || 24) * 3600 * 1000;
    const referenced = (sqlite.prepare("SELECT data FROM projects").all() as { data: string }[]).map((r) => r.data).join("\n");
    let removed = 0;
    for (const name of fs.readdirSync(MEDIA)) {
      const f = path.join(MEDIA, name);
      const st = fs.statSync(f);
      if (!st.isFile() || Date.now() - st.mtimeMs < ttl || referenced.includes(name)) continue;
      fs.unlinkSync(f); removed++;
    }
    if (removed) console.log(`[media-cleanup] ${removed} ፋይሎች ተሰርዘዋል`);
  } catch (e) { console.error("media cleanup", e); }
}
setTimeout(cleanMedia, 15000);
setInterval(cleanMedia, 3600 * 1000).unref();

function runAI(payload: any, timeoutMs = 180000): Promise<any> {
  return new Promise((resolve, reject) => {
    const p = spawn("python3", [path.join(ROOT, "ai", "ai.py")], { env: process.env });
    let out = "", err = "";
    const t = setTimeout(() => { p.kill("SIGKILL"); reject(new Error("AI timeout")); }, timeoutMs);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => {
      clearTimeout(t);
      if (code !== 0) {
        // The optional Python bridge needs a private SDK that is not publicly installable.
        // When it is missing, tell the user the real fix instead of a Python stack trace.
        if (/ModuleNotFoundError|No module named|ImportError|ENOENT/.test(err)) return reject(new Error(NO_AI_MESSAGE));
        return reject(new Error(err.split("\n").filter(Boolean).slice(-3).join(" | ") || "AI error"));
      }
      try { resolve(JSON.parse(out.trim().split("\n").pop() || "{}")); } catch { reject(new Error("bad AI output")); }
    });
    p.on("error", () => { clearTimeout(t); reject(new Error(NO_AI_MESSAGE)); });
    p.stdin.on("error", () => {});
    p.stdin.write(JSON.stringify(payload));
    p.stdin.end();
  });
}


function probeDuration(file: string): Promise<number> {
  return new Promise((resolve) => {
    let out = "";
    const p = spawn("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file]);
    p.stdout.on("data", (d) => (out += d));
    p.on("close", () => { const n = parseFloat(out); resolve(Number.isFinite(n) ? n : 0); });
    p.on("error", () => resolve(0));
  });
}
function wavDuration(file: string): number {
  try {
    const b = fs.readFileSync(file);
    if (b.toString("ascii", 0, 4) !== "RIFF") return 0;
    const byteRate = b.readUInt32LE(28); const size = b.readUInt32LE(40);
    return byteRate ? size / byteRate : 0;
  } catch { return 0; }
}
async function audioDuration(file: string): Promise<number> {
  return wavDuration(file) || (await probeDuration(file));
}

function extractJSON(text: string): any {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fence ? fence[1] : text;
  const s = raw.indexOf("{"), a = raw.indexOf("[");
  const start = s === -1 ? a : a === -1 ? s : Math.min(s, a);
  const end = Math.max(raw.lastIndexOf("}"), raw.lastIndexOf("]"));
  return JSON.parse(raw.slice(start, end + 1));
}

// Models sometimes slip words in Korean / Chinese / Japanese / Cyrillic / Arabic / Thai into Amharic text.
// Detect that, ask once more, and as a last resort strip the stray characters.
const FOREIGN = /[\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u3400-\u9fff\uac00-\ud7af\u0400-\u04ff\u0600-\u06ff\u0e00-\u0e7f]/;
const FOREIGN_G = new RegExp(FOREIGN.source, "g");
function stripForeign(v: any): any {
  if (typeof v === "string") return v.replace(FOREIGN_G, "").replace(/[ \t]{2,}/g, " ").trim();
  if (Array.isArray(v)) return v.map(stripForeign);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, stripForeign(x)]));
  return v;
}
async function llmJSON(system: string, prompt: string) {
  const once = async (p: string) => {
    if (geminiEnabled()) return extractJSON(await geminiText(system, p));
    const r = await runAI({ mode: "text", system, prompt: p });
    return extractJSON(r.text);
  };
  let out = await once(prompt);
  if (FOREIGN.test(JSON.stringify(out))) {
    out = await once(prompt + "\n\nIMPORTANT: your previous answer contained Korean/Chinese/Japanese/Cyrillic/Arabic characters. Rewrite everything ONLY in the requested language: Amharic in Ge'ez (Ethiopic) script, English in Latin letters. No other writing systems at all.");
    if (FOREIGN.test(JSON.stringify(out))) out = stripForeign(out);
  }
  return out;
}

const SYS = `You are the creative engine of an Amharic AI media studio for Ethiopian creators.
Always write natural, modern, conversational Amharic in Ge'ez script (Ethiopic), as spoken in Addis Ababa, unless a field is explicitly English.
Use ONLY Ge'ez (Ethiopic) script for Amharic and Latin letters for English; never Korean, Chinese, Japanese, Cyrillic or Arabic characters.
Never invent statistics, quotes, or news facts. If a topic is news, keep claims general and suggest the creator verify facts.
STRICT NEWS ACCURACY:
- Use only facts given in the topic or source text. If a detail is not given, leave it out; never fill gaps from guesswork.
- Never say that a living person has died, been killed, arrested, resigned, been sacked, hospitalised or charged unless the source text says so explicitly. If it is only a claim or rumour, say "reports say" (ሪፖርቶች እንደሚሉት) and name the source.
- Never invent dates, numbers, casualty figures, quotes or official statements. Do not present speculation as breaking news.
SINGLE TOPIC: title, hook, body, cta and altHooks must all be about the ONE topic you were given. Never mix in other headlines or unrelated stories.
Respond with ONLY valid JSON, no commentary.`;

let trendCache: { at: number; data: any } | null = null;

async function fetchTrends() {
  if (trendCache && Date.now() - trendCache.at < 15 * 60 * 1000) return trendCache.data;
  const r = await fetch("https://trends.google.com/trending/rss?geo=ET", { headers: { "User-Agent": "Mozilla/5.0" } });
  const xml = await r.text();
  const items = Array.from(xml.matchAll(/<item>([\s\S]*?)<\/item>/g)).map((m) => {
    const b = m[1];
    const get = (tag: string) => (b.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`)) || [])[1]?.trim() || "";
    const news = Array.from(b.matchAll(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/g)).map((x) => x[1].replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"')).slice(0, 2);
    return { title: get("title"), traffic: get("ht:approx_traffic"), pubDate: get("pubDate"), news };
  });
  const data = { source: "Google Trends — Ethiopia (geo=ET)", url: "https://trends.google.com/trending/rss?geo=ET", observed_at: new Date().toISOString(), items };
  trendCache = { at: Date.now(), data };
  return data;
}

function fail(res: Response, e: any) {
  console.error(e);
  if (e instanceof QuotaError) return res.status(429).json({ message: e.message, quota: true, retryAfter: e.retryAfter });
  res.status(500).json({ message: String(e?.message || e) });
}

export async function registerRoutes(httpServer: Server, app: Express): Promise<Server> {
  registerSite(app); setSiteAI({ llmJSON }); // first, so its pages win on its own domain; // public news website: mmizanmedia.com (and /site on other hosts); studio drafts → admin approval → articles in PostgreSQL
  registerLegal(app);
  registerTikTokVerify(app);
  app.use("/api/media", (_req, res, next) => { res.setHeader("Access-Control-Allow-Origin", "*"); next(); }, express.static(MEDIA));
  // stock presenters/backdrops served with CORS so the canvas recorder can use them (not tainted)
  const PUB = [path.resolve(process.cwd(), "dist/public"), path.resolve(process.cwd(), "client/public")].find((d) => fs.existsSync(path.join(d, "presenters"))) || path.resolve(process.cwd(), "client/public");
  for (const sub of ["presenters", "backdrops", "studio"]) app.use(`/api/assets/${sub}`, (_req, res, next) => { res.setHeader("Access-Control-Allow-Origin", "*"); res.setHeader("Cache-Control", _req.path.endsWith(".json") ? "no-cache" : "public, max-age=86400"); next(); }, express.static(path.join(PUB, sub)));

  // ---- Mizan Heal Patrol (TikTok 22 + YouTube 3 + Facebook 3 + promoted policy updates, no override) — registered BEFORE the routes it guards
  registerCompliance(app, { llmJSON, strictJSON: (s, p) => (geminiEnabled() ? geminiJSON(s, p) : llmJSON(s, p)), vision: geminiVision, media: MEDIA });
  registerHealPatrol(app, { llmJSON });
  // Amharic page: approval and the news render (bumpers=1) need an "allowed" Amharic-page token
  app.post("/api/projects/:id/approve", requireCompliance("amharic_page", (r) => String(r.params.id)));
  // every other video export (Prank Studio, music/lyrics video) needs an "allowed" Prank/Music token
  app.post("/api/export", (req, res, next) => (req.query.bumpers === "1" ? requireCompliance("amharic_page")(req, res, next) : req.query.video === "1" ? requireCompliance("prank_music")(req, res, next) : next()));
  // nothing reaches TikTok / YouTube / Facebook / Instagram without a token for that video (news render or that exact prank/music file)
  app.post(["/api/publish", "/api/tiktok/upload"], requirePublishToken());
  // English page: the finished MP4 (voice + picture) is only made for a checked script
  app.post("/api/global/finish", requireCompliance("english_page"));
  // Mizan Desk: verification and the hand-off copy to the pages
  app.post(["/api/desk/items/:id/verify", "/api/desk/items/:id/copy"], requireCompliance("mizan_desk", (r) => String(r.params.id)));
  registerFeatures(app, { MEDIA, runAI, llmJSON, SYS, audioDuration, fail });
  registerMizan(app, { MEDIA, runAI, llmJSON, SYS, fail });
  registerAvatar(app, { MEDIA, fail, PUB });
  registerAmEditor(app, { llmJSON, fail }); // Amharic page ONLY: 2nd-pass broadcast editor (before the voice, and the «አማርኛውን አርም» button)
  registerAmHeadlines(app, { llmJSON }); // Full Mode ONLY: tap-to-select title / hook suggestions
  registerViralDirector(app, { llmJSON, fail, MEDIA, geminiImage, geminiEnabled, dbPool }); // Amharic page: Creative Viral Director (phase 1)
  registerAmWrite(app, { llmJSON, SYS, fail }); // Amharic page ONLY: "ጻፍ" reads the full article and writes a script as long as the story needs
  registerAmNewsroom(app); // Amharic page ONLY: Ethiopia-only live newsroom (/api/amharic/*), isolated from the English newsroom
  registerNewsroom(app); // English page live newsroom: tiered feeds → PostgreSQL, SSE, 24 h live / 72 h history
  registerGlobal(app, { llmJSON, fail, PUB, MEDIA, audioDuration }); // English "Mizan Media Global" page (separate routes)
  registerDesk(app, { llmJSON, fail, MEDIA }); // "Mizan Desk / ሚዛን ዴስክ" editorial & verification desk (separate routes + desk.db)
  registerNotary(app); // "NBS Arizona Notary" — separate website: /notary (+ notary.<domain>), own tables and admin; touches nothing else
  registerNetworkVideo(app, MEDIA, PUB, runAI); // "ሚዛን ኔትወርክ" tab: one-tap anchor news video (separate module)
  registerAmFastExport(app, MEDIA, PUB, requireCompliance("amharic_page")); // Amharic page fast export (separate module)
  registerAmServerRender(app, MEDIA, PUB, requireCompliance("amharic_page")); // Amharic page server render: JSON in, finished MP4 out
  registerAmVoice(app, MEDIA, audioDuration); // Amharic page voice: whole parts at -8 %, sample-exact caption timing (separate module)
  registerNetworkFeed(app); // "ሚዛን ኔትወርክ" tab: published stories from network.mmizanmedia.com (separate module, read-only)
  registerAds(app, MEDIA, PUB); // "Glovas Studio" product-ad videos: /ads (separate page, routes and media/ads folder)
  registerReward(app, { fail }); // "Mizan Reward / ሚዛን ሪዋርድ" giveaway: /reward + hidden admin (separate routes + reward.db)

  app.get("/api/trends", async (_req, res) => {
    try { res.json(await fetchTrends()); } catch (e) { fail(res, e); }
  });

  app.post("/api/topics", async (req, res) => {
    try {
      const { niche = "", brand = {} } = req.body || {};
      let trends: any = { items: [] };
      try { trends = await fetchTrends(); } catch {}
      const list = trends.items.slice(0, 15).map((t: any) => `- ${t.title} (${t.traffic}) ${t.news.join(" / ")}`).join("\n");
      const data = await llmJSON(SYS, `Creator niche: "${niche || "general Ethiopian audience"}". Brand: ${JSON.stringify(brand)}.
Current Google Trends searches in Ethiopia:
${list || "(unavailable)"}

Suggest 6 short-video topics for TikTok. Mix: up to 3 tied to a listed trend (set "trend" to the exact trend title), the rest evergreen ideas for the niche (trend = null).
Return JSON: {"topics":[{"title":"Amharic title (max 10 words)","angle":"one Amharic sentence on the angle","why":"one Amharic sentence why it can perform","trend":string|null,"format":"solo|news"}]}`);
      res.json({ ...data, trends_observed_at: trends.observed_at || null });
    } catch (e) { fail(res, e); }
  });

  /** Shared script brief (used by /api/script and the batched one-click call). */
  function scriptBrief(b: any) {
    const { topic, brand = {}, seconds = 45, studio = "solo", language = "am", template = "", category = "", source = null, evidence = [] } = b || {};
    const lang = LANGS[language] || LANGS.am;
    const secs = Math.min(360, Math.max(15, Number(seconds) || 45));
    const lo = Math.max(3, Math.round((secs * 2.2) / 8) - 3), hi = Math.max(5, Math.round((secs * 2.2) / 6) - 2);
    const bodyLines = secs <= 60 ? (studio === "panel" ? "4-6" : "3-5") : `${lo}-${hi}`;
    const NEWS_ANCHOR = "an authoritative Ethiopian national-TV news anchor (EBC / Fana style): formal standard Amharic (not slang, not chatty), calm and confident; open with the key fact (who, what, where, when), then context, then what happens next; short clear sentences of 8-16 words, each ending with ። and with ፣ between clauses so the voice can breathe; attribute claims (\"ሪፖርቶች እንደሚያመለክቱት\", \"…እንዳስታወቀው\"); no exclamation marks, no hype, no rhetorical questions in the body; numbers may be written as digits (they are read out in words)";
    const style = studio === "news" ? NEWS_ANCHOR : studio === "panel" ? "a two-anchor TV news desk: anchor A presents the facts like " + NEWS_ANCHOR.replace(/^an /, "") + "; anchor B (co-anchor or analyst) adds context and asks one sharp, respectful question; they take turns" : "solo creator talking to camera, friendly";
    const text = `Write a ${seconds}-second vertical video script in ${lang} about: "${topic}".
Studio style: ${style}.
Brand voice: name=${brand.name || "-"}, tone=${brand.tone || "friendly"}, audience=${brand.audience || "Ethiopian youth"}, avoid words: ${brand.banned || "none"}.${brand.samples ? `\nMatch the style of these sample texts by the creator:\n"""${String(brand.samples).slice(0, 2000)}"""` : ""}${template ? `\nExtra instruction from the creator's prompt library: ${template}` : ""}${categoryPrompt(category)}${source && source.title ? `\nThis is based on a real news report (${source.source || "news"}, ${source.at || ""}): "${String(source.title).slice(0, 300)}"${source.summary ? ` — ${String(source.summary).slice(0, 400)}` : ""}. Report ONLY what this headline/summary says, attribute it to the source by name (e.g. "${source.source || "ምንጩ"} እንደዘገበው"), do not add facts, numbers or quotes that are not in it, and say details are still developing if unclear.` : ""}${Array.isArray(evidence) && evidence.length ? `\nEvidence photos shown on the studio screen while presenting:\n${evidence.slice(0, 4).map((e: any, i: number) => `Photo ${i + 1}: ${String(e.desc || e.note || "").slice(0, 400)}`).join("\n")}\nThe presenter${studio === "panel" ? "s look at and discuss" : " points at and explains"} the photo(s) on screen ("በስክሪኑ ላይ እንደምታዩት..."), describing only what is visible and noting what still needs verification.` : ""}
Rules: hook must grab attention in the first 3 seconds (question, surprising fact framed generally, or bold promise). About 2.2 words per second total.
Body is ${bodyLines} short sentences, each one subtitle line (max 9 words)${Number(seconds) > 60 ? ", organised as a clear story: intro, 3-6 key points with examples, recap" : ""}. CTA is one sentence. Write every field in ${lang}.
Also give 2 alternative hooks.${studio === "panel" ? `\n"speakers" lists who says each line, in order: hook, every body line, cta (values "A" or "B", alternate).` : ""}
`;
    const shape = `{"title":"...","hook":"...","body":["...","..."],"cta":"...","altHooks":["...","..."]${studio === "panel" ? ',"speakers":["A","B","A","B"]' : ""}}`;
    const grounding = [topic, source?.title, source?.titleAm, source?.summary, ...(Array.isArray(evidence) ? evidence.map((e: any) => e?.desc || e?.note || "") : [])].filter(Boolean).join(" ");
    return { text, shape, grounding, language, lang };
  }

  app.post("/api/script", async (req, res) => {
    try {
      const sb = scriptBrief(req.body);
      const data = await scriptJSON(llmJSON, SYS, `${sb.text}Return JSON: ${sb.shape}`, sb.language, sb.grounding);
      res.json(data);
    } catch (e) { fail(res, e); }
  });

  /** Shared publish-check brief (used by /api/check and the batched one-click call). */
  function checkBrief(b: any) {
    const { platform: p0 = "TikTok", platforms, language = "am" } = b || {};
    const ml = language === "am" || !LANGS[language] ? "Amharic" : LANGS[language];
    const platform = Array.isArray(platforms) && platforms.length ? platforms.join(", ") : p0;
    const rules = `Check against ${platform} Community Guidelines and Ethiopian context: hate speech or ethnic incitement, violence, harassment/defamation of real people, misinformation or unverified claims, dangerous health/financial advice, sexual content, minors, spam/misleading title, copyrighted material mentions, AI-generated content disclosure.
Write summary, rule names and notes in Amharic (for the creator). Write the publish metadata (caption, hashtags, thumbnailText, replies) in ${ml}, the language of the video.`;
    const shape = `{"status":"green|yellow|red","summary":"one Amharic sentence","items":[{"rule":"Amharic rule name","ok":true,"note":"short Amharic note"}],
"caption":"${ml} caption max 150 chars","hashtags":["#... (6-8 complete hashtags, never cut a word, ${ml === "Amharic" ? "mix Amharic and English" : `in ${ml} and English`}, suitable for all target platforms, always including #MizanMedia)", "..."],"thumbnailText":"max 5 words in ${ml}","replies":["2 short comment reply drafts in ${ml}"]}`;
    return { ml, platform, rules, shape, language };
  }

  app.post("/api/check", async (req, res) => {
    try {
      const cb = checkBrief(req.body);
      const data = await llmJSON(sysFor(SYS, cb.language), `Review this ${cb.ml} short-video script before publishing on ${cb.platform}. Script:
"""${req.body?.script}"""
${cb.rules}
Return JSON: ${cb.shape}`);
      res.json(data);
    } catch (e) { fail(res, e); }
  });

  // One-Click Video in ONE text request (topic if missing + script + publish check + free B-roll search words),
  // instead of 4-5 separate Gemini calls. Cached, so pressing the button again for the same topic costs nothing.
  const packCache = new Map<string, { at: number; data: any }>();
  app.post("/api/oneclick", async (req, res) => {
    try {
      const b = req.body || {};
      const key = JSON.stringify([b.topic || "", b.niche || "", b.seconds, b.studio, b.language, b.category, b.template || "", b.source?.title || "", (b.platforms || []).join(",")]);
      const hit = packCache.get(key);
      if (hit && Date.now() - hit.at < 6 * 60 * 60 * 1000 && b.topic) return res.json({ ...hit.data, cached: true });
      let topic = String(b.topic || "").trim();
      let pickTopic = "";
      if (!topic) {
        let trends: any = { items: [] };
        try { trends = await fetchTrends(); } catch {}
        const list = trends.items.slice(0, 12).map((t: any) => `- ${t.title} ${t.news.join(" / ")}`).join("\n");
        pickTopic = `FIRST pick ONE short-video topic for creator niche "${b.niche || "general Ethiopian audience"}" (prefer one of these current Ethiopian Google Trends if it fits, else an evergreen idea):\n${list || "(unavailable)"}\nPut it in "topic" (Amharic, max 10 words) and write the script about exactly that topic.\n\n`;
        topic = "(the topic you pick)";
      }
      const sb = scriptBrief({ ...b, topic });
      const cb = checkBrief(b);
      const prompt = `${pickTopic}TASK 1 — SCRIPT.\n${sb.text}
TASK 2 — PUBLISH CHECK of the script you wrote. ${cb.rules}
TASK 3 — B-ROLL: give one short English stock-photo search phrase (2-4 words, concrete and visual, no names of real people) for the hook, each body line and the cta, in order.
Return ONE JSON object: {"topic":"...","script":${sb.shape},"check":${cb.shape},"broll":["...","..."]}`;
      const data: any = await scriptJSON(llmJSON, SYS, prompt, sb.language, pickTopic ? "" : sb.grounding);
      if (!data?.script?.hook || !Array.isArray(data.script.body)) throw new Error("የAI መልሱ ያልተሟላ ነው፤ እንደገና ሞክር።");
      const out = { topic: pickTopic ? String(data.topic || data.script.title || "").trim() : String(b.topic), script: data.script, check: data.check || null, broll: Array.isArray(data.broll) ? data.broll.slice(0, 12).map(String) : [] };
      packCache.set(key, { at: Date.now(), data: out });
      if (packCache.size > 200) packCache.delete(packCache.keys().next().value!);
      res.json(out);
    } catch (e) { fail(res, e); }
  });

  // Translate on-screen text (subtitles, hook, ticker headlines) so the video can show two languages.
  app.post("/api/translate", async (req, res) => {
    try {
      const toAm = req.body?.to === "am", to = toAm ? "Amharic (Ge'ez script)" : "English (Latin letters)";
      const texts: string[] = (Array.isArray(req.body?.texts) ? req.body.texts : []).slice(0, 80).map((x: any) => String(x ?? "").slice(0, 700));
      if (!texts.length) return res.json({ texts: [] });
      // A real translation must be in the target script and differ from the source. Models sometimes echo the
      // Amharic back or drop an item (which shifted every later line), so items are keyed by number and checked.
      const ETH = /[\u1200-\u139f\u2d80-\u2ddf\uab00-\uab2f]/g;
      const ethShare = (x: string) => { const l = x.replace(/[\s\d!-\/:-@[-`{-~\u1360-\u1368\u00ab\u00bb\u2013-\u201d\u2026]/g, ""); return l.length ? (l.match(ETH) || []).length / l.length : 0; };
      const good = (src: string, out: string) => !!out.trim() && out.trim() !== src.trim() && (toAm ? ethShare(out) > 0.5 : ethShare(out) < 0.1);
      const out: string[] = texts.map(() => "");
      const ask = async (idx: number[], strict: boolean) => {
        const items = idx.map((i) => ({ i, t: texts[i] }));
        const data: any = await llmJSON("You are a precise news translator for a TV newsroom. Keep names, numbers and tone; no commentary.",
          `Translate the "t" of every item into ${to}. ${strict ? `Your previous answer was not translated. Every "t" MUST be written in ${to}; never copy the original text. ` : ""}Keep each "i" unchanged. Return ONLY JSON: {"items":[{"i":0,"t":"..."}]}\nItems: ${JSON.stringify(items)}`);
        const list: any[] = Array.isArray(data?.items) ? data.items : Array.isArray(data?.texts) ? data.texts.map((t: any, k: number) => ({ i: idx[k], t })) : [];
        for (const it of list) { const i = Number(it?.i), t = String(it?.t ?? "").trim(); if (idx.includes(i) && good(texts[i], t)) out[i] = t; }
      };
      const todo = texts.map((t, i) => (t.trim() ? i : -1)).filter((i) => i >= 0);
      await ask(todo, false);
      const missing = todo.filter((i) => !out[i]);
      if (missing.length) await ask(missing, true).catch(() => {});
      res.json({ texts: out }); // untranslatable items stay empty -> the video shows only the main language there
    } catch (e) { fail(res, e); }
  });

  // Growth kit: hook variants, "you decide" poll, series plan, one-topic-to-many repurposing
  app.post("/api/viral", async (req, res) => {
    try {
      const topic = String(req.body?.topic || "").slice(0, 400).trim();
      const kind = String(req.body?.kind || "hooks");
      if (!topic) return res.status(400).json({ message: "ርዕስ ጻፍ" });
      const rules = "Write in Amharic (Ge'ez script only) with a short English line where noted. Be factual and harmless; no clickbait lies, no fake news, no hate. ";
      const spec: Record<string, string> = {
        hooks: `Give 3 different strong opening hooks (max 12 words each) for a short video about the topic, each with a different angle (question / surprising fact / bold claim). Return ONLY JSON: {"items":[{"am":"...","en":"...","angle":"..."}]}`,
        poll: `Create an "audience decides" poll for the topic: one question and exactly two short options (A, B), plus a comment call-to-action asking viewers to comment A or B, and what the next video will cover based on the result. Return ONLY JSON: {"question":{"am":"","en":""},"a":{"am":"","en":""},"b":{"am":"","en":""},"cta":{"am":"","en":""}}`,
        series: `Plan a 5-episode series on the topic: a series name and, for each episode, a title and a one-line cliffhanger that makes people wait for the next one. Return ONLY JSON: {"name":{"am":"","en":""},"episodes":[{"n":1,"title":"","teaser":""}]}`,
        repurpose: `Turn the topic into a content pack: 1 long video outline (5 bullet points) and 3 short clips (each: title, 1-sentence script idea, caption) plus 8 hashtags. Return ONLY JSON: {"long":{"title":"","points":[""]},"shorts":[{"title":"","idea":"","caption":""}],"hashtags":["#..."]}`,
      };
      if (!spec[kind]) return res.status(400).json({ message: "unknown kind" });
      const data = await llmJSON(SYS, `${rules}\nTopic: ${topic}\n${spec[kind]}`);
      res.json(data);
    } catch (e) { fail(res, e); }
  });

  // Own music: instrumental bed or a song from the user's lyrics (Lyria). Saved in the media folder.
  app.post("/api/music", async (req, res) => {
    try {
      if (!geminiEnabled()) throw new Error(NO_AI_MESSAGE);
      const { style = "", lyrics = "", instrumental = true, full = false } = req.body || {};
      const inst = instrumental !== false || !String(lyrics).trim();
      let prompt = `Create original ${inst ? "instrumental background music with no vocals" : "a song with vocals"} for an Ethiopian TV news / talk-show / short-video channel. Style and mood: ${String(style || "modern, warm, professional, subtle Ethiopian-inspired flavour").slice(0, 300)}. Loop-friendly, clean ending.`;
      if (!inst) prompt += `\nUse exactly these lyrics, in this order:\n${String(lyrics).slice(0, 1800)}`;
      const m = await geminiMusic(prompt, !!full);
      const ext = /wav/i.test(m.mime) ? "wav" : "mp3";
      const name = `music-${crypto.randomBytes(6).toString("hex")}.${ext}`;
      fs.writeFileSync(path.join(MEDIA, name), m.audio);
      const duration = await audioDuration(path.join(MEDIA, name));
      res.json({ url: `/api/media/${name}`, name, lyrics: m.lyrics });
    } catch (e) { fail(res, e); }
  });

  app.post("/api/tts", async (req, res) => {
    try {
      const { text, voice = "kore", engine, polish, calm } = req.body || {};
      if (!text) return res.status(400).json({ message: "text required" });
      const id = crypto.randomBytes(6).toString("hex");
      // polish = Amharic page only: clean text before the voice, broadcast mastering after it
      const r = await speak((polish ? polishAm(String(text)) : String(text)).slice(0, 3000), voice, engine, path.join(MEDIA, `tts-${id}`), runAI, calm ? "-11%" : undefined); // calm: Full Mode, 5 % slower than the usual -6 %
      if (polish) r.file = (await masterVoice(r.file)).file;
      const name = path.basename(r.file);
      const duration = await audioDuration(path.join(MEDIA, name));
      res.json({ url: `/api/media/${name}`, name, duration, engine: r.engine });
    } catch (e) { fail(res, e); }
  });

  app.get("/api/duration/:name", async (req, res) => {
    const name = path.basename(req.params.name);
    const f = path.join(MEDIA, name);
    if (!fs.existsSync(f)) return res.status(404).json({ message: "not found" });
    res.json({ duration: await audioDuration(f) });
  });

  app.post("/api/image", async (req, res) => {
    try {
      const { studio = "solo", topic = "" } = req.body || {};
      const prompt = studio === "song"
        ? `Vertical 9:16 cinematic background for a music video, no text, no logos, no readable faces, soft depth of field, rich colours. Theme: ${String(topic).slice(0, 300)}`
        : studio === "news"
        ? `Vertical 9:16 background plate of a modern Ethiopian TV news studio, empty anchor desk, deep green and gold accent lighting, large blurred screens, Addis Ababa skyline through window, photorealistic, cinematic, no people, no text, no logos. Subtle theme: ${topic}`
        : studio === "panel" ? `Vertical 9:16 background plate of a modern Ethiopian podcast / talk-show studio set, two empty armchairs, acoustic panels, warm and colourful accent lighting, large blurred screen showing imagery related to the topic, photorealistic, cinematic, no people, no text, no logos. Topic: ${topic}`
        : `Vertical 9:16 background for an Ethiopian content creator video, cozy modern room in Addis Ababa, warm light, plants, subtle Ethiopian woven textile, shallow depth of field, photorealistic, no people, no text, no logos. Subtle theme: ${topic}`;
      const name = `bg-${crypto.randomBytes(6).toString("hex")}.png`;
      if (geminiEnabled()) fs.writeFileSync(path.join(MEDIA, name), await geminiImage(prompt, "9:16"));
      else await runAI({ mode: "image", prompt, aspect_ratio: "9:16", out: path.join(MEDIA, name) }, 240000);
      res.json({ url: `/api/media/${name}`, name });
    } catch (e) { fail(res, e); }
  });

  app.post("/api/export", express.raw({ type: "*/*", limit: "700mb" }), async (req, res) => {
    try {
      const ext = String(req.query.ext || "webm").replace(/[^a-z0-9]/g, "");
      const id = crypto.randomBytes(6).toString("hex");
      const isVideo = req.query.video === "1";
      const name = `${isVideo ? "raw" : "img"}-${id}.${ext}`;
      fs.writeFileSync(path.join(MEDIA, name), req.body as Buffer);
      if (!isVideo) return res.json({ name, download: `/api/download/${name}` });
      // Transcode to TikTok-friendly H.264/AAC MP4
      const out = `amharic-studio-${id}.mp4`;
      await new Promise<void>((resolve) => {
        const ff = spawn("ffmpeg", ["-y", "-i", path.join(MEDIA, name), "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-r", "30", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", path.join(MEDIA, out)]);
        ff.on("close", () => resolve());
        ff.on("error", () => resolve());
      });
      let final = fs.existsSync(path.join(MEDIA, out)) && fs.statSync(path.join(MEDIA, out)).size > 1000 ? out : name;
      // news page only (bumpers=1): Mizan Media intro + outro around the video
      if (req.query.bumpers === "1" && final === out) {
        const b = `amharic-studio-${id}-io.mp4`;
        if (await addBumpers(path.join(MEDIA, out), path.join(MEDIA, b), PUB)) final = b;
      }
      // a Prank/Music export gets a publish token bound to exactly this file
      const cg = (req as any).compliance;
      res.json({ name: final, download: `/api/download/${final}`, ...(cg?.m === "prank_music" ? { publish_token: makeToken("prank_music", final, cg.a) } : {}) });
    } catch (e) { fail(res, e); }
  });

  app.get("/api/download/:name", (req, res) => {
    const name = path.basename(req.params.name);
    const f = path.join(MEDIA, name);
    if (!fs.existsSync(f)) return res.status(404).json({ message: "not found" });
    res.download(f, name);
  });
  // Share copy: Chrome on Android shares at most 50 MB of files, so a bigger video gets a same-size (1080×1920 stays
  // 1080×1920) copy whose bitrate is set to land near 40 MB. Smaller videos are shared as they are.
  const SHARE_MAX = 47 * 1024 * 1024, shareJobs = new Map<string, Promise<string>>();
  app.get("/api/share-copy/:name", async (req, res) => {
    const name = path.basename(req.params.name), f = path.join(MEDIA, name);
    if (!fs.existsSync(f)) return res.status(404).json({ message: "not found" });
    if (fs.statSync(f).size <= SHARE_MAX) return res.json({ name });
    const out = name.replace(/\.mp4$/i, "") + "-share.mp4", of = path.join(MEDIA, out);
    if (fs.existsSync(of) && fs.statSync(of).size > 1000) return res.json({ name: out });
    if (!shareJobs.has(out)) shareJobs.set(out, (async () => {
      const dur = await new Promise<number>((ok) => { const p = spawn("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]); let o = ""; p.stdout.on("data", (d) => (o += d)); p.on("close", () => ok(Number(o) || 60)); p.on("error", () => ok(60)); });
      const vk = Math.max(1200, Math.floor((40 * 8 * 1024) / Math.max(1, dur) - 160)); // kbit/s for the picture
      const tmp = of + ".part.mp4";
      await new Promise<void>((ok, bad) => {
        const p = spawn("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", "-i", f, "-c:v", "libx264", "-preset", "veryfast", "-b:v", `${vk}k`, "-maxrate", `${Math.round(vk * 1.25)}k`, "-bufsize", `${vk * 2}k`,
          "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", tmp]);
        let e = ""; p.stderr.on("data", (d) => (e += d)); p.on("error", bad); p.on("close", (c) => (c === 0 ? ok() : bad(new Error(e.slice(-200)))));
      });
      fs.renameSync(tmp, of); return out;
    })().finally(() => shareJobs.delete(out)));
    try { res.json({ name: await shareJobs.get(out)! }); } catch (e: any) { res.status(500).json({ message: String(e?.message || e) }); }
  });

  app.get("/api/projects", async (_req, res) => res.json(await storage.listProjects()));
  app.get("/api/projects/:id", async (req, res) => {
    const p = await storage.getProject(Number(req.params.id));
    p ? res.json(p) : res.status(404).json({ message: "not found" });
  });
  app.post("/api/projects", async (req, res) => {
    const parsed = insertProjectSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "invalid" });
    res.json(await storage.createProject(parsed.data));
  });
  app.patch("/api/projects/:id", async (req, res) => {
    const { title, status, data } = req.body || {};
    const upd: any = {};
    if (title !== undefined) upd.title = String(title);
    if (status !== undefined) upd.status = String(status);
    if (data !== undefined) upd.data = typeof data === "string" ? data : JSON.stringify(data);
    const p = await storage.updateProject(Number(req.params.id), upd);
    p ? res.json(p) : res.status(404).json({ message: "not found" });
  });
  app.delete("/api/projects/:id", async (req, res) => { await storage.deleteProject(Number(req.params.id)); res.json({ ok: true }); });

  return httpServer;
}
