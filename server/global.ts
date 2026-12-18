// "Mizan Media Global" — the separate English news page (USA / global audience).
// Self-contained: its own feeds, prompts and routes under /api/global/*. Nothing here is used by the Amharic page.
import type { Express } from "express";
import express from "express";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { geminiEnabled, geminiTTS } from "./gemini";

type Ctx = {
  llmJSON: (system: string, prompt: string) => Promise<any>; fail: (res: any, e: unknown) => void; PUB: string;
  MEDIA: string; audioDuration: (file: string) => Promise<number>;
};
const EN_VOICE = /^en-[A-Z]{2}-[A-Za-z]+Neural$/;
type Head = { id: string; title: string; summary: string; source: string; link: string; at: string };

// ---------- English anchor voice (own copy; the Amharic edgeTts.ts is not used or changed) ----------
const xmlEsc = (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c]!));
/** Broadcast phrasing: a breath at commas/dashes/colons, so a sentence is read in natural news phrases. */
const phrased = (line: string) => xmlEsc(line)
  .replace(/([,;:])\s+/g, '$1<break time="140ms"/> ')
  .replace(/\s+[—–]\s+/g, ' <break time="220ms"/> ');
const MP3_BPS = 96000 / 8; // AUDIO_24KHZ_96KBITRATE_MONO_MP3 is constant bitrate → seconds = bytes / 12000

/** One spoken line (sentence) → MP3. `after` = pause in ms after the line (sentence end / paragraph break). */
async function sayLine(line: string, voice: string, after: number, timeoutMs = 40000): Promise<Buffer> {
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
    // TV-anchor pace: a little slower than the default read, natural pitch
    const { audioStream } = tts.toStream(`${phrased(line)}<break time="${after}ms"/>`, { rate: "-5%" });
    return await new Promise<Buffer>((resolve, reject) => {
      const bufs: Buffer[] = [];
      const timer = setTimeout(() => reject(new Error("voice timeout")), timeoutMs);
      audioStream.on("data", (b: Buffer) => bufs.push(b));
      audioStream.on("end", () => { clearTimeout(timer); const all = Buffer.concat(bufs); all.length > 512 ? resolve(all) : reject(new Error("no audio returned")); });
      audioStream.on("error", (e: any) => { clearTimeout(timer); reject(e); });
    });
  } finally { try { tts.close(); } catch { /* ignore */ } }
}
/** Reads every line separately (so captions start exactly when each sentence starts), 3 at a time. */
async function sayLines(lines: string[], voice: string, pauses: number[]): Promise<{ audio: Buffer; marks: number[]; voice: string }> {
  let v = voice;
  const one = async (i: number) => {
    for (let k = 0; k < 3; k++) {
      try { return await sayLine(lines[i], v, pauses[i]); }
      catch (e) {
        // the newest "Multilingual" voices are not available everywhere: fall back to the same person's standard voice
        if (k === 1 && /Multilingual/.test(v)) v = v.replace("Multilingual", "");
        if (k === 2) throw e;
        await new Promise((r) => setTimeout(r, 700 * (k + 1)));
      }
    }
    throw new Error("voice failed");
  };
  const out: Buffer[] = new Array(lines.length);
  out[0] = await one(0); // first line alone: settles the voice (and the fallback) before the rest run in parallel
  let next = 1;
  await Promise.all(Array.from({ length: 3 }, async () => { while (next < lines.length) { const i = next++; out[i] = await one(i); } }));
  const marks: number[] = []; let t = 0;
  for (const b of out) { marks.push(+t.toFixed(3)); t += b.length / MP3_BPS; }
  marks.push(+t.toFixed(3));
  return { audio: Buffer.concat(out), marks, voice: v };
}
function ffmpeg(args: string[], timeoutMs = 10 * 60 * 1000): Promise<boolean> {
  return new Promise((ok) => {
    const p = spawn("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...args]);
    const timer = setTimeout(() => { try { p.kill("SIGKILL"); } catch { /* ignore */ } ok(false); }, timeoutMs);
    p.on("close", (c) => { clearTimeout(timer); ok(c === 0); }); p.on("error", () => { clearTimeout(timer); ok(false); });
  });
}

// English world-news RSS (public, free)
const FEEDS = [
  { source: "BBC World", url: "https://feeds.bbci.co.uk/news/world/rss.xml" },
  { source: "Al Jazeera", url: "https://www.aljazeera.com/xml/rss/all.xml" },
  { source: "NPR", url: "https://feeds.npr.org/1004/rss.xml" },
  { source: "The Guardian", url: "https://www.theguardian.com/world/rss" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=world+news+when:1d&hl=en-US&gl=US&ceid=US:en" },
  { source: "Google News US", url: "https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en" },
];
const unxml = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
const tag = (x: string, t: string) => unxml((x.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1] || "");
const hash = (t: string) => { let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };

async function feed(f: (typeof FEEDS)[number]): Promise<Head[]> {
  const r = await fetch(f.url, { headers: { "User-Agent": "Mozilla/5.0 MizanMediaGlobal" }, signal: AbortSignal.timeout(12000) });
  const xml = await r.text();
  return Array.from(xml.matchAll(/<item>([\s\S]*?)<\/item>/g)).slice(0, 25).map((m) => {
    const x = m[1];
    let title = tag(x, "title"), source = f.source;
    const dash = title.match(/^(.*) - ([^-]{2,40})$/); // Google News: "Headline - Outlet"
    if (dash && f.source.startsWith("Google")) { title = dash[1]; source = dash[2]; }
    const d = tag(x, "pubDate") || tag(x, "dc:date");
    return { id: hash(title), title, summary: tag(x, "description").slice(0, 300), source, link: tag(x, "link"), at: d ? new Date(d).toISOString() : new Date().toISOString() };
  }).filter((h) => h.title && !/^\W*$/.test(h.title));
}

let cache: { at: number; items: Head[] } | null = null;
async function headlines(force = false) {
  if (!force && cache && Date.now() - cache.at < 20 * 60 * 1000) return cache.items;
  const all = (await Promise.allSettled(FEEDS.map(feed))).flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  const now = Date.now(), seen = new Set<string>();
  const hrs = (h: Head) => (now - new Date(h.at).getTime()) / 3600000;
  let items = all.filter((h) => hrs(h) <= 12 && hrs(h) > -1 && !seen.has(h.title.toLowerCase().slice(0, 60)) && seen.add(h.title.toLowerCase().slice(0, 60)))
    .sort((a, b) => +new Date(b.at) - +new Date(a.at));
  const fresh = items.filter((h) => hrs(h) <= 3); // stories older than 3 h give way to newer ones
  items = (fresh.length >= 10 ? fresh : items).slice(0, 30);
  cache = { at: now, items };
  return items;
}

// ---------- the newsroom brief: 3-second hook, 35–60 s pacing, neutral + original, policy-safe ----------
const SYSTEM = `You are the senior producer of "Mizan Media Global", an English-language short-form news channel for US and global audiences on TikTok, YouTube Shorts and Facebook Reels.
Write ONLY in clear, natural, broadcast-quality American English. Never use Amharic or any other script.
Editorial standards (non-negotiable):
- Accuracy first: use only facts in the provided source/topic; attribute claims ("according to Reuters", "officials said"); never invent numbers, quotes, names or outcomes; say when details are still developing.
- Neutral, fair framing; no opinion on contested political questions; present each side's stated position when relevant.
- Original value: summarize in your own words and add brief context/analysis (why it matters, what happens next). Never copy source sentences.
- Platform safety: no sensational clickbait, no fear-mongering, no graphic detail, no slurs, no medical/financial advice, avoid restricted or demonetized wording (e.g. graphic violence terms, "shocking", "you won't believe"). Sensitive topics are handled calmly and respectfully.`;

/** body sentences for the chosen length (~2.5 spoken words per second, ~13 words per sentence) */
const bodyCount = (seconds: number) => { const n = Math.max(4, Math.round((seconds * 2.5 - 30) / 13)); return n <= 7 ? `4–7` : `about ${n} (between ${n - 3} and ${n + 3})`; };
const brief = (topic: string, src: any, anchor: string, seconds: number) => `Story: ${topic}
${src?.title ? `Source report (${src.source || "news"}, ${src.at || ""}): "${String(src.title).slice(0, 300)}"${src.summary ? ` — ${String(src.summary).slice(0, 400)}` : ""}` : ""}
Anchor reading it: ${anchor || "the anchor"}.
Write a ${seconds}-second vertical news video package (about ${Math.round(seconds * 2.5)} spoken words in total).
Structure rules:
1. "hook": the first 3 seconds. ONE punchy, curiosity-driven sentence of 6–12 words that states the most important or surprising fact. Never start with greetings or "welcome back", never ask the viewer to "watch till the end".
2. "body": ${bodyCount(seconds)} short broadcast sentences (8–16 words each), one sentence per array item: what happened, key facts with attribution, context, why it matters, what comes next.${seconds > 75 ? `
   This is a longer segment: organize the body as a flowing TV report with clear parts — the news, the background, what each side or official has said (attributed), the wider impact, and what to watch next. Use a short spoken transition at the start of each part ("Here's the background.", "So what happens now?"). Never pad or repeat; if the source is thin, add verified general context only.` : ""}
   Spoken style: write for the ear, as a real TV anchor speaks — contractions (it's, they're), active voice, one idea per sentence, no brackets, no abbreviations a voice would misread (write "percent", "million", "U.S."), numbers written the way they are said.
3. "cta": ONE engaging, neutral question that invites comments (e.g. "What do you think should happen next?"). Must end with "?".
4. "banner": BREAKING-style headline for the on-screen banner, max 8 words, Title Case, no clickbait.
5. "title": post title, max 70 characters, factual.
6. "caption": 2–3 short lines for the post: a one-line summary, one line of context, and the question. No hashtags inside the caption.
7. "hashtags": exactly 3–5 relevant, high-reach news hashtags (always include #MizanMediaGlobal; no banned or misleading tags).
8. "ticker": 4 other short neutral headlines (max 9 words each) suitable for a scrolling news ticker.
Return JSON: {"title":"","hook":"","body":["",""],"cta":"","banner":"","caption":"","hashtags":["#"],"ticker":["",""]}`;

const NON_LATIN = /[\u1200-\u139F\u2D80-\u2DDF\uAB00-\uAB2F]/; // Ethiopic — the English page must never show it
const clean = (s: any) => String(s ?? "").replace(/[\u1200-\u139F\u2D80-\u2DDF\uAB00-\uAB2F]+/g, "").replace(/\s{2,}/g, " ").trim();
const CLICKBAIT = /\b(shocking|you won'?t believe|insane|destroyed|epic fail|must see|gone wrong|exposed|jaw[- ]dropping)\b/i;

function tidy(p: any) {
  const body = (Array.isArray(p?.body) ? p.body : String(p?.body || "").split(/(?<=[.!?])\s+/)).map(clean).filter(Boolean).slice(0, 90);
  let cta = clean(p?.cta); if (cta && !/\?\s*$/.test(cta)) cta = cta.replace(/[.!]*\s*$/, "?");
  let tags: string[] = (Array.isArray(p?.hashtags) ? p.hashtags : String(p?.hashtags || "").split(/\s+/)).map((t: any) => "#" + clean(t).replace(/^#+/, "").replace(/[^\w]/g, "")).filter((t: string) => t.length > 2);
  if (!tags.some((t) => t.toLowerCase() === "#mizanmediaglobal")) tags.unshift("#MizanMediaGlobal");
  tags = Array.from(new Set(tags)).slice(0, 5);
  return {
    title: clean(p?.title).slice(0, 90), hook: clean(p?.hook), body, cta,
    banner: clean(p?.banner).slice(0, 60), caption: clean(String(p?.caption || "").replace(/#\w+/g, "")), hashtags: tags,
    ticker: (Array.isArray(p?.ticker) ? p.ticker : []).map(clean).filter(Boolean).slice(0, 6),
  };
}

export function registerGlobal(app: Express, ctx: Ctx) {
  // the English page's own anchor photos (CORS so the canvas recorder may draw them)
  app.use("/api/assets/global", (_req, res, next) => { res.setHeader("Access-Control-Allow-Origin", "*"); res.setHeader("Cache-Control", "public, max-age=86400"); next(); },
    express.static(path.join(ctx.PUB, "global")));

  app.get("/api/global/headlines", async (req, res) => {
    try { res.json({ items: await headlines(req.query.refresh === "1"), at: new Date().toISOString() }); } catch (e) { ctx.fail(res, e); }
  });

  // English voice: every sentence read separately by a natural Edge neural voice (exact caption timing), short anchor
  // pauses between sentences and a longer one after the hook / before the sign-off. Gemini TTS only as a last resort.
  app.post("/api/global/voice", async (req, res) => {
    try {
      const raw: any[] = Array.isArray(req.body?.lines) ? req.body.lines : [{ text: req.body?.text, kind: "body" }];
      const lines = raw.map((l) => ({ text: clean(typeof l === "string" ? l : l?.text).slice(0, 600), kind: String(l?.kind || "body") })).filter((l) => l.text).slice(0, 120);
      const voice = EN_VOICE.test(String(req.body?.voice || "")) ? String(req.body.voice) : "en-US-AvaMultilingualNeural";
      const female = String(req.body?.gender || "") === "f";
      if (!lines.length) return res.status(400).json({ message: "Write the script first." });
      const id = crypto.randomBytes(6).toString("hex");
      const pauses = lines.map((l, i) => (i === lines.length - 1 ? 700 : l.kind === "hook" ? 650 : lines[i + 1]?.kind === "signoff" || lines[i + 1]?.kind === "cta" ? 600 : 380));
      let file = path.join(ctx.MEDIA, `global-${id}.mp3`), engine = "edge", used = voice, marks: number[] | null = null;
      try {
        const r = await sayLines(lines.map((l) => l.text), voice, pauses);
        fs.writeFileSync(file, r.audio); marks = r.marks; used = r.voice;
      } catch (e) {
        console.error("global voice edge", (e as any)?.message || e);
        if (!geminiEnabled()) throw new Error(`The voice service did not answer (${(e as any)?.message || e}). Please try again in a minute.`);
        file = path.join(ctx.MEDIA, `global-${id}.wav`);
        fs.writeFileSync(file, await geminiTTS(lines.map((l) => l.text).join("\n"), female ? "kore" : "charon")); engine = "gemini";
      }
      const duration = (await ctx.audioDuration(file)) || (marks ? marks[marks.length - 1] : 0);
      // scale the byte-based marks to the measured length (tiny MP3 header differences)
      if (marks && duration) { const k = duration / (marks[marks.length - 1] || duration); marks = marks.map((m) => +(m * k).toFixed(3)); }
      res.json({ url: `/api/media/${path.basename(file)}`, duration, engine, voice: used, marks });
    } catch (e) { ctx.fail(res, e); }
  });

  // finished video from the phone (WebM/MP4 from the canvas recorder) → H.264/AAC MP4 that every platform accepts
  app.post("/api/global/finish", express.raw({ type: "*/*", limit: "400mb" }), async (req, res) => {
    try {
      const body = req.body as Buffer;
      if (!body?.length) return res.status(400).json({ message: "No video received." });
      const id = crypto.randomBytes(6).toString("hex");
      const mime = String(req.headers["content-type"] || "video/webm");
      const src = path.join(ctx.MEDIA, `global-raw-${id}.${mime.includes("mp4") ? "mp4" : "webm"}`);
      fs.writeFileSync(src, body);
      const name = `mizan-media-global-${id}.mp4`, out = path.join(ctx.MEDIA, name);
      const ok = await ffmpeg(["-i", src, "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-r", "30", "-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-movflags", "+faststart", out]);
      if (!ok) return res.json({ url: `/api/media/${path.basename(src)}`, name: path.basename(src), converted: false });
      try { fs.unlinkSync(src); } catch { /* ignore */ }
      res.json({ url: `/api/media/${name}`, name, converted: true });
    } catch (e) { ctx.fail(res, e); }
  });

  app.post("/api/global/pack", async (req, res) => {
    try {
      const { topic = "", source = null, anchor = "", seconds = 45 } = req.body || {};
      const t = String(topic || source?.title || "").slice(0, 400).trim();
      if (!t) return res.status(400).json({ message: "Pick a headline or type a topic first." });
      const sec = Math.max(30, Math.min(360, Number(seconds) || 45));
      let p = tidy(await ctx.llmJSON(SYSTEM, brief(t, source, String(anchor), sec)));
      // English-only + hook/CTA rules: one strict retry if the draft breaks them
      const bad = !p.hook || !p.body.length || /^(hello|hi|hey|welcome|good (morning|evening))/i.test(p.hook) || p.hook.split(/\s+/).length > 14 || CLICKBAIT.test([p.hook, p.banner, p.title].join(" "));
      if (bad) p = tidy(await ctx.llmJSON(SYSTEM, brief(t, source, String(anchor), sec) + `\nYour previous draft broke the rules. The hook MUST be 6–12 words, no greeting, no clickbait words. English only.`));
      res.json({ ...p, englishOnly: !NON_LATIN.test(JSON.stringify(p)) });
    } catch (e) { ctx.fail(res, e); }
  });
}

/** used by tests */
export const _globalInternals = { tidy, clean };
export const globalAssetsDir = (pub: string) => path.join(pub, "global");
export const hasGlobalAssets = (pub: string) => fs.existsSync(path.join(pub, "global", "anchors"));
