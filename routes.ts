import type { Express, Request, Response } from "express";
import { registerLegal, registerTikTokVerify } from "./legal";
import express from "express";
import type { Server } from "node:http";
import { spawn } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { storage, sqlite } from "./storage";
import { geminiEnabled, geminiText, geminiTTS, geminiImage, geminiMusic, NO_AI_MESSAGE } from "./gemini";
import { insertProjectSchema } from "@shared/schema";
import { registerFeatures, LANGS } from "./features";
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
  res.status(500).json({ message: String(e?.message || e) });
}

export async function registerRoutes(httpServer: Server, app: Express): Promise<Server> {
  registerLegal(app);
  registerTikTokVerify(app);
  app.use("/api/media", (_req, res, next) => { res.setHeader("Access-Control-Allow-Origin", "*"); next(); }, express.static(MEDIA));
  // stock presenters/backdrops served with CORS so the canvas recorder can use them (not tainted)
  const PUB = [path.resolve(process.cwd(), "dist/public"), path.resolve(process.cwd(), "client/public")].find((d) => fs.existsSync(path.join(d, "presenters"))) || path.resolve(process.cwd(), "client/public");
  for (const sub of ["presenters", "backdrops", "studio"]) app.use(`/api/assets/${sub}`, (_req, res, next) => { res.setHeader("Access-Control-Allow-Origin", "*"); res.setHeader("Cache-Control", "public, max-age=86400"); next(); }, express.static(path.join(PUB, sub)));

  registerFeatures(app, { MEDIA, runAI, llmJSON, SYS, audioDuration, fail });
  registerMizan(app, { MEDIA, runAI, llmJSON, SYS, fail });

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

  app.post("/api/script", async (req, res) => {
    try {
      const { topic, brand = {}, seconds = 45, studio = "solo", language = "am", template = "", category = "", source = null, evidence = [] } = req.body || {};
      const lang = LANGS[language] || LANGS.am;
      const secs = Math.min(360, Math.max(15, Number(seconds) || 45));
      const lo = Math.max(3, Math.round((secs * 2.2) / 8) - 3), hi = Math.max(5, Math.round((secs * 2.2) / 6) - 2);
      const bodyLines = secs <= 60 ? (studio === "panel" ? "4-6" : "3-5") : `${lo}-${hi}`;
      const style = studio === "news" ? "TV news anchor, formal but warm" : studio === "panel" ? "a lively two-host panel/debate show: host A and host B take turns, B may challenge A, stay respectful" : "solo creator talking to camera, friendly";
      const data = await llmJSON(SYS, `Write a ${seconds}-second vertical video script in ${lang} about: "${topic}".
Studio style: ${style}.
Brand voice: name=${brand.name || "-"}, tone=${brand.tone || "friendly"}, audience=${brand.audience || "Ethiopian youth"}, avoid words: ${brand.banned || "none"}.${brand.samples ? `\nMatch the style of these sample texts by the creator:\n"""${String(brand.samples).slice(0, 2000)}"""` : ""}${template ? `\nExtra instruction from the creator's prompt library: ${template}` : ""}${categoryPrompt(category)}${source && source.title ? `\nThis is based on a real news report (${source.source || "news"}, ${source.at || ""}): "${String(source.title).slice(0, 300)}"${source.summary ? ` — ${String(source.summary).slice(0, 400)}` : ""}. Report ONLY what this headline/summary says, attribute it to the source by name (e.g. "${source.source || "ምንጩ"} እንደዘገበው"), do not add facts, numbers or quotes that are not in it, and say details are still developing if unclear.` : ""}${Array.isArray(evidence) && evidence.length ? `\nEvidence photos shown on the studio screen while presenting:\n${evidence.slice(0, 4).map((e: any, i: number) => `Photo ${i + 1}: ${String(e.desc || e.note || "").slice(0, 400)}`).join("\n")}\nThe presenter${studio === "panel" ? "s look at and discuss" : " points at and explains"} the photo(s) on screen ("በስክሪኑ ላይ እንደምታዩት..."), describing only what is visible and noting what still needs verification.` : ""}
Rules: hook must grab attention in the first 3 seconds (question, surprising fact framed generally, or bold promise). About 2.2 words per second total.
Body is ${bodyLines} short sentences, each one subtitle line (max 9 words)${Number(seconds) > 60 ? ", organised as a clear story: intro, 3-6 key points with examples, recap" : ""}. CTA is one sentence. Write every field in ${lang}.
Also give 2 alternative hooks.${studio === "panel" ? `\n"speakers" lists who says each line, in order: hook, every body line, cta (values "A" or "B", alternate).` : ""}
Return JSON: {"title":"...","hook":"...","body":["...","..."],"cta":"...","altHooks":["...","..."]${studio === "panel" ? ',"speakers":["A","B","A","B"]' : ""}}`);
      res.json(data);
    } catch (e) { fail(res, e); }
  });

  // Multi-story news bulletin: one opener, N stories (each with its own headline + photos), one sign-off.
  app.post("/api/bulletin", async (req, res) => {
    try {
      const { stories = [], brand = {}, secondsEach = 20, language = "am", category = "", studio = "news" } = req.body || {};
      const list = (Array.isArray(stories) ? stories : []).slice(0, 6).filter((s: any) => String(s?.title || "").trim());
      if (list.length < 2) return res.status(400).json({ message: "ቢያንስ 2 ዜና ያስፈልጋል" });
      const lang = LANGS[language] || LANGS.am;
      const each = Math.min(45, Math.max(10, Number(secondsEach) || 20));
      const lines = Math.max(2, Math.min(6, Math.round((each * 2.2) / 7)));
      const desc = list.map((s: any, i: number) => {
        const photos = (Array.isArray(s.evidence) ? s.evidence : []).slice(0, 3).map((e: any, k: number) => `  Photo ${k + 1}: ${String(e.desc || e.note || "").slice(0, 300)}`).join("\n");
        const src = s.source && s.source.title ? `\n  Source: ${String(s.source.source || "news")} — ${String(s.source.title).slice(0, 250)}${s.source.summary ? ` — ${String(s.source.summary).slice(0, 300)}` : ""}` : "";
        return `Story ${i + 1}: "${String(s.title).slice(0, 200)}"${s.note ? `\n  Notes from the editor: ${String(s.note).slice(0, 300)}` : ""}${src}${photos ? `\n${photos}` : ""}`;
      }).join("\n");
      const data: any = await llmJSON(SYS, `Write ONE vertical news bulletin video in ${lang}, presented like a TV newsroom (CNN / EBS style), containing ${list.length} separate stories, in this order:
${desc}
Brand voice: name=${brand.name || "-"}, tone=${brand.tone || "formal but warm"}, avoid words: ${brand.banned || "none"}.${categoryPrompt(category)}
Rules: "hook" is a one-sentence opener teasing today's stories (max 14 words). For every story write "headline" (max 8 words, a TV chyron) and "lines": ${lines} short sentences, each one subtitle line (max 9 words). Report ONLY what the story title / notes / source / photo descriptions say; do not invent facts, numbers, names or quotes; attribute to the source by name when given; if details are unclear say they are still developing. If a story has photos, the anchor refers to them once ("በስክሪኑ ላይ እንደምታዩት..."), describing only what is visible. "cta" is one closing sentence (thank the viewers, invite them to follow the channel). Write every field in ${lang}. About ${Math.round(each * list.length)} seconds in total at 2.2 words per second.
Return JSON: {"title":"bulletin title","hook":"...","stories":[{"headline":"...","lines":["...","..."]}],"cta":"..."}`);
      const arr: any[] = Array.isArray(data?.stories) ? data.stories.slice(0, list.length) : [];
      if (arr.length < list.length) return res.status(502).json({ message: "AI ዜናዎቹን ሙሉ አልጻፈም፤ እንደገና ሞክር" });
      const body: string[] = [], marks: { title: string; at: number }[] = [];
      arr.forEach((s, i) => {
        const ls = (Array.isArray(s.lines) ? s.lines : []).map((x: any) => String(x || "").trim()).filter(Boolean);
        marks.push({ title: String(s.headline || list[i].title).trim().slice(0, 120), at: body.length });
        body.push(...ls);
      });
      res.json({ title: String(data.title || "").trim() || marks[0].title, hook: String(data.hook || "").trim(), body, cta: String(data.cta || "").trim(), altHooks: [], stories: marks });
    } catch (e) { fail(res, e); }
  });

  app.post("/api/check", async (req, res) => {
    try {
      const { script, platform: p0 = "TikTok", platforms } = req.body || {};
      const platform = Array.isArray(platforms) && platforms.length ? platforms.join(", ") : p0;
      const data = await llmJSON(SYS, `Review this Amharic short-video script before publishing on ${platform}. Script:
"""${script}"""
Check against ${platform} Community Guidelines and Ethiopian context: hate speech or ethnic incitement, violence, harassment/defamation of real people, misinformation or unverified claims, dangerous health/financial advice, sexual content, minors, spam/misleading title, copyrighted material mentions, AI-generated content disclosure.
Also write publish metadata in Amharic.
Return JSON: {"status":"green|yellow|red","summary":"one Amharic sentence","items":[{"rule":"Amharic rule name","ok":true,"note":"short Amharic note"}],
"caption":"Amharic caption max 150 chars","hashtags":["#... (6-8 complete hashtags, never cut a word, mix Amharic and English, suitable for all target platforms)", "..."],"thumbnailText":"max 5 Amharic words","replies":["2 short Amharic comment reply drafts"]}`);
      res.json(data);
    } catch (e) { fail(res, e); }
  });

  // Translate on-screen text (subtitles, hook, ticker headlines) so the video can show two languages.
  app.post("/api/translate", async (req, res) => {
    try {
      const to = req.body?.to === "am" ? "Amharic (Ge'ez script)" : "English (Latin script, NOT Amharic)";
      const texts: string[] = (Array.isArray(req.body?.texts) ? req.body.texts : []).slice(0, 80).map((x: any) => String(x ?? "").slice(0, 700));
      if (!texts.length) return res.json({ texts: [] });
      const data: any = await llmJSON("You are a precise news translator for a TV newsroom. Keep names, numbers and tone; no commentary.",
        `Translate each item into ${to}. Keep the same order and count. Empty items stay empty. Return ONLY JSON: {"texts":["..."]}\nItems: ${JSON.stringify(texts)}`);
      const out: string[] = Array.isArray(data?.texts) ? data.texts.map((x: any) => String(x ?? "")) : [];
      while (out.length < texts.length) out.push("");
      res.json({ texts: out.slice(0, texts.length) });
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
      const { text, voice = "kore" } = req.body || {};
      if (!text) return res.status(400).json({ message: "text required" });
      const id = crypto.randomBytes(6).toString("hex");
      let name: string;
      if (geminiEnabled()) {
        name = `tts-${id}.wav`;
        fs.writeFileSync(path.join(MEDIA, name), await geminiTTS(String(text).slice(0, 3000), voice));
      } else {
        name = `tts-${id}.mp3`;
        await runAI({ mode: "tts", text: String(text).slice(0, 3000), voice, out: path.join(MEDIA, name) });
      }
      const duration = await audioDuration(path.join(MEDIA, name));
      res.json({ url: `/api/media/${name}`, name, duration });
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
      const final = fs.existsSync(path.join(MEDIA, out)) && fs.statSync(path.join(MEDIA, out)).size > 1000 ? out : name;
      res.json({ name: final, download: `/api/download/${final}` });
    } catch (e) { fail(res, e); }
  });

  app.get("/api/download/:name", (req, res) => {
    const name = path.basename(req.params.name);
    const f = path.join(MEDIA, name);
    if (!fs.existsSync(f)) return res.status(404).json({ message: "not found" });
    res.download(f, name);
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
