// "Mizan Media Global" — the separate English news page (USA / global audience).
// Self-contained: its own feeds, prompts and routes under /api/global/*. Nothing here is used by the Amharic page.
import type { Express } from "express";
import { groundedStory, type Grounded } from "./newsroom";
import express from "express";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { geminiEnabled, geminiTTS } from "./gemini";
import { registerGlobalAvatar } from "./globalAvatar";
import { addBumpers, bumperFile } from "./bumpers";
import { dropFiller } from "./articleReader";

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
type Word = [number, number, string]; // [start s, end s, word] inside the line
async function sayLineW(line: string, voice: string, after: number, withWords: boolean, timeoutMs = 40000): Promise<{ audio: Buffer; words: Word[] }> {
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3, withWords ? { wordBoundaryEnabled: true } : undefined);
    // TV-anchor pace: a little slower than the default read, natural pitch
    const { audioStream, metadataStream } = tts.toStream(`${phrased(line)}<break time="${after}ms"/>`, { rate: "-5%" }) as any;
    const words: Word[] = [];
    metadataStream?.on("data", (d: any) => {
      // a chunk can be a Buffer, a string with a "Path:audio.metadata" header in front, or an object
      let j: any = d; try { if (!(d && typeof d === "object" && !Buffer.isBuffer(d))) { const str = String(d); j = JSON.parse(str.slice(str.indexOf("{"))); } } catch { return; }
      try { for (const m of j?.Metadata || []) if (m.Type === "WordBoundary" && m.Data) {
        const st = Number(m.Data.Offset) / 1e7, du = Number(m.Data.Duration) / 1e7, w = String(m.Data.text?.Text ?? m.Data.Text ?? "").trim();
        if (w && Number.isFinite(st)) words.push([+st.toFixed(3), +(st + (du || 0.25)).toFixed(3), w]);
      } } catch { /* ignore a bad metadata chunk */ }
    });
    const audio = await new Promise<Buffer>((resolve, reject) => {
      const bufs: Buffer[] = [];
      const timer = setTimeout(() => reject(new Error("voice timeout")), timeoutMs);
      audioStream.on("data", (b: Buffer) => bufs.push(b));
      audioStream.on("end", () => { clearTimeout(timer); const all = Buffer.concat(bufs); all.length > 512 ? resolve(all) : reject(new Error("no audio returned")); });
      audioStream.on("error", (e: any) => { clearTimeout(timer); reject(e); });
    });
    return { audio, words };
  } finally { try { tts.close(); } catch { /* ignore */ } }
}
async function sayLine(line: string, voice: string, after: number, timeoutMs = 40000): Promise<{ audio: Buffer; words: Word[] }> {
  try { return await sayLineW(line, voice, after, true, timeoutMs); }
  catch { return await sayLineW(line, voice, after, false, timeoutMs); } // word timings are a bonus — never lose the voice over them
}
/** Reads every line separately (so captions start exactly when each sentence starts), 3 at a time. */
async function sayLines(lines: string[], voice: string, pauses: number[]): Promise<{ audio: Buffer; marks: number[]; voice: string; words: Word[][]; parts: Buffer[] }> {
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
  const out: { audio: Buffer; words: Word[] }[] = new Array(lines.length);
  out[0] = await one(0); // first line alone: settles the voice (and the fallback) before the rest run in parallel
  let next = 1;
  await Promise.all(Array.from({ length: 3 }, async () => { while (next < lines.length) { const i = next++; out[i] = await one(i); } }));
  const marks: number[] = []; let t = 0;
  for (const b of out) { marks.push(+t.toFixed(3)); t += b.audio.length / MP3_BPS; }
  marks.push(+t.toFixed(3));
  return { audio: Buffer.concat(out.map((o) => o.audio)), marks, voice: v, words: out.map((o) => o.words), parts: out.map((o) => o.audio) };
}
/** Runs ffmpeg with a buffer on stdin and returns stdout. */
function ffPipe(args: string[], input: Buffer): Promise<Buffer> {
  return new Promise((ok, bad) => {
    const p = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", ...args]);
    const chunks: Buffer[] = []; let err = "";
    p.stdout.on("data", (d) => chunks.push(d)); p.stderr.on("data", (d) => (err += d));
    p.on("error", bad); p.on("close", (c) => (c === 0 ? ok(Buffer.concat(chunks)) : bad(new Error(err.slice(-300) || `ffmpeg ${c}`))));
    p.stdin.on("error", () => {}); p.stdin.end(input);
  });
}
/** Decodes every sentence to PCM, measures its exact length in samples, joins the PCM and encodes ONE clean MP3.
 *  The sentence starts are then sample-exact, and the browser plays one continuous stream with no per-sentence
 *  headers or encoder padding that could push the voice behind the captions as the video goes on. */
async function joinExact(parts: Buffer[]): Promise<{ audio: Buffer; marks: number[] }> {
  const SR = 24000;
  const pcm = await Promise.all(parts.map((b) => ffPipe(["-f", "mp3", "-i", "pipe:0", "-ac", "1", "-ar", String(SR), "-f", "s16le", "pipe:1"], b)));
  const marks: number[] = []; let n = 0;
  for (const b of pcm) { marks.push(+(n / SR).toFixed(3)); n += b.length / 2; }
  marks.push(+(n / SR).toFixed(3));
  const audio = await ffPipe(["-f", "s16le", "-ar", String(SR), "-ac", "1", "-i", "pipe:0", "-c:a", "libmp3lame", "-b:a", "96k", "-f", "mp3", "pipe:1"], Buffer.concat(pcm));
  return { audio, marks };
}
/** For a voice read in one piece (no per-sentence marks): every sentence start is placed on a REAL pause in the audio.
 *  The expected starts (by the length of each sentence) only decide WHICH pause; the time itself always comes from the audio. */
async function marksFromAudio(file: string, lines: string[], duration: number): Promise<number[] | null> {
  if (!duration || lines.length < 1) return null;
  const n = lines.length;
  if (n === 1) return [0, +duration.toFixed(3)];
  const log = await new Promise<string>((ok) => {
    const p = spawn("ffmpeg", ["-hide_banner", "-i", file, "-af", "silencedetect=noise=-36dB:d=0.16", "-f", "null", "-"]);
    let e = ""; p.stderr.on("data", (d) => (e += d)); p.on("close", () => ok(e)); p.on("error", () => ok(""));
  });
  const st = Array.from(log.matchAll(/silence_start: ([0-9.]+)/g)).map((m) => Number(m[1]));
  const en = Array.from(log.matchAll(/silence_end: ([0-9.]+) \| silence_duration: ([0-9.]+)/g)).map((m) => [Number(m[1]), Number(m[2])]);
  // speech before the first pause / after the last one
  const lead = st.length && en.length && st[0] < 0.05 ? en[0][0] : 0;
  const cand = en.filter(([e]) => e > lead + 0.3 && e < duration - 0.3).map(([e, d]) => ({ t: e - 0.04, d }));
  const w = lines.map((l) => Math.max(1, (l.match(/[aeiouy]+/gi) || []).length));
  const tot = w.reduce((a, b) => a + b, 0), span = duration - lead;
  const exp: number[] = []; let acc = 0; for (let i = 1; i < n; i++) { acc += w[i - 1]; exp.push(lead + (acc / tot) * span); }
  const m = cand.length, k = n - 1;
  if (m < k) { // too few pauses: use the ones there are, nearest first, the rest by length
    const out = [lead, ...exp, duration]; const used = new Set<number>();
    exp.forEach((x, i) => { let b = -1, bd = 2.5; cand.forEach((c, j) => { if (!used.has(j) && Math.abs(c.t - x) < bd) { bd = Math.abs(c.t - x); b = j; } }); if (b >= 0) { used.add(b); out[i + 1] = cand[b].t; } });
    for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1] + 0.3);
    return out.map((x) => +x.toFixed(3));
  }
  // choose k pauses in order: close to the expected start, longer pauses preferred (a sentence ends in a real breath)
  const cost = (i: number, j: number) => Math.abs(cand[j].t - exp[i]) / Math.max(1, span / n) - Math.min(0.6, cand[j].d) * 0.8;
  const INF = 1e18, dp: number[][] = Array.from({ length: k }, () => new Array(m).fill(INF)), from: number[][] = Array.from({ length: k }, () => new Array(m).fill(-1));
  for (let j = 0; j < m; j++) dp[0][j] = cost(0, j);
  for (let i = 1; i < k; i++) { let best = INF, bj = -1; for (let j = i; j < m; j++) { if (dp[i - 1][j - 1] < best) { best = dp[i - 1][j - 1]; bj = j - 1; } if (bj >= 0) { dp[i][j] = best + cost(i, j); from[i][j] = bj; } } }
  let j = -1, b = INF; for (let x = k - 1; x < m; x++) if (dp[k - 1][x] < b) { b = dp[k - 1][x]; j = x; }
  const pick: number[] = new Array(k); for (let i = k - 1; i >= 0; i--) { pick[i] = cand[j].t; j = from[i][j]; }
  return [lead, ...pick, duration].map((x) => +x.toFixed(3));
}
/** Sentence starts, one after another: expected start = previous (real) start + the previous sentence's exact length;
 *  then moved to the end of the real pause found within ±0.8 s of it. */
async function chainToPauses(file: string, marks: number[]): Promise<number[]> {
  const log = await new Promise<string>((ok) => {
    const p = spawn("ffmpeg", ["-hide_banner", "-i", file, "-af", "silencedetect=noise=-38dB:d=0.22", "-f", "null", "-"]);
    let e = ""; p.stderr.on("data", (d) => (e += d)); p.on("close", () => ok(e)); p.on("error", () => ok(""));
  });
  const ends = Array.from(log.matchAll(/silence_end: ([0-9.]+)/g)).map((m) => Number(m[1]));
  const out = marks.slice();
  for (let i = 1; i < marks.length - 1; i++) {
    const exp = out[i - 1] + (marks[i] - marks[i - 1]);
    let best = -1, bd = 0.8;
    for (const e of ends) { const d = Math.abs(e - 0.04 - exp); if (d < bd && e - 0.04 > out[i - 1] + 0.3) { bd = d; best = e - 0.04; } }
    out[i] = +(best > 0 ? best : exp).toFixed(3);
  }
  out[out.length - 1] = Math.max(out[out.length - 1], out[out.length - 2] + 0.3);
  return out;
}
/** Sentence starts → the end of the nearest real silence (the pause before each sentence) within ±1.2 s. */
async function snapToPauses(file: string, marks: number[]): Promise<number[]> {
  const log = await new Promise<string>((ok) => {
    const p = spawn("ffmpeg", ["-hide_banner", "-i", file, "-af", "silencedetect=noise=-38dB:d=0.18", "-f", "null", "-"]);
    let e = ""; p.stderr.on("data", (d) => (e += d)); p.on("close", () => ok(e)); p.on("error", () => ok(""));
  });
  const ends = Array.from(log.matchAll(/silence_end: ([0-9.]+)/g)).map((m) => Number(m[1]));
  if (!ends.length) return marks;
  const out = marks.slice(); let last = 0;
  for (let i = 1; i < marks.length - 1; i++) {
    let best = -1, bd = 1.2;
    for (const e of ends) { const d = Math.abs(e - 0.04 - marks[i]); if (d < bd && e > last + 0.3) { bd = d; best = e; } }
    if (best > 0) out[i] = +(best - 0.04).toFixed(3);
    last = out[i];
  }
  return out;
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
const GN = (topic: string) => ({ source: "Google News", url: `https://news.google.com/rss/headlines/section/topic/${topic}?hl=en-US&gl=US&ceid=US:en` });
const GQ = (q: string) => ({ source: "Google News", url: `https://news.google.com/rss/search?q=${encodeURIComponent(q)}+when:1d&hl=en-US&gl=US&ceid=US:en` });
/** News categories (same idea as the Amharic page's categories, with English feeds). */
export const CATEGORIES: Record<string, { label: string; feeds: { source: string; url: string }[]; style: string }> = {
  breaking: { label: "Breaking News", feeds: FEEDS, style: "Breaking news: lead with the single most important new fact, say clearly what is confirmed and what is still developing." },
  world: { label: "World", feeds: [FEEDS[0], FEEDS[1], FEEDS[3], GN("WORLD")], style: "International news: explain where it is happening and why it matters to a global audience." },
  us: { label: "US News", feeds: [{ source: "NPR", url: "https://feeds.npr.org/1003/rss.xml" }, { source: "BBC US & Canada", url: "https://feeds.bbci.co.uk/news/world/us_and_canada/rss.xml" }, GN("NATION")], style: "US national news for American viewers: say which state or agency is involved and what it means for people." },
  politics: { label: "Politics", feeds: [{ source: "NPR Politics", url: "https://feeds.npr.org/1014/rss.xml" }, GQ("politics")], style: "Politics: strictly neutral, give each side's stated position with attribution, no opinion, no loaded words." },
  economy: { label: "Economy", feeds: [{ source: "BBC Business", url: "https://feeds.bbci.co.uk/news/business/rss.xml" }, { source: "NPR Business", url: "https://feeds.npr.org/1006/rss.xml" }, GN("BUSINESS")], style: "Economy: explain numbers in plain words and what they mean for jobs, prices and households. No investment advice." },
  tech: { label: "Tech", feeds: [{ source: "BBC Technology", url: "https://feeds.bbci.co.uk/news/technology/rss.xml" }, { source: "The Guardian Tech", url: "https://www.theguardian.com/technology/rss" }, GN("TECHNOLOGY")], style: "Technology: explain the product or development simply and what changes for ordinary users." },
  sports: { label: "Sports", feeds: [{ source: "BBC Sport", url: "https://feeds.bbci.co.uk/sport/rss.xml" }, GN("SPORTS")], style: "Sports: energetic but factual — the result, the key moment, the stakes for the next game or the standings." },
  official: { label: "Official & Gov", feeds: [{ source: "UN News", url: "https://news.un.org/feed/subscribe/en/news/all/rss.xml" }, { source: "GOV.UK", url: "https://www.gov.uk/search/news-and-communications.atom" }], style: "Official statement or government news: say exactly which institution or official said it and when; separate what was announced from any reaction." },
  leaders: { label: "Leaders", feeds: [FEEDS[0], GN("WORLD")], style: "A statement or action by a head of state or prominent figure: quote or paraphrase only what the source says they said, with attribution and date." },
  africa: { label: "Africa / Ethiopia", feeds: [{ source: "BBC Africa", url: "https://feeds.bbci.co.uk/news/world/africa/rss.xml" }, { source: "UN News · Africa", url: "https://news.un.org/feed/subscribe/en/news/region/africa/feed/rss.xml" }], style: "Africa / Ethiopia: name the country and region clearly, explain who is involved and why it matters to people there and abroad." },
  analysis: { label: "Analysis", feeds: [FEEDS[0], FEEDS[2], FEEDS[3], GN("WORLD")], style: "Analysis: after the facts, explain the background, the different perspectives (attributed) and what to watch next — clearly labelled as analysis, never as opinion." },
};
const catOf = (c: any) => CATEGORIES[String(c || "")] ? String(c) : "breaking";

const unxml = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
const tag = (x: string, t: string) => unxml((x.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1] || "");
const hash = (t: string) => { let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };

async function feed(f: { source: string; url: string }): Promise<Head[]> {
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

const cache = new Map<string, { at: number; items: Head[] }>();
async function headlines(force = false, cat = "breaking") {
  const c = cache.get(cat);
  if (!force && c && Date.now() - c.at < 20 * 60 * 1000) return c.items;
  const all = (await Promise.allSettled(CATEGORIES[cat].feeds.map(feed))).flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  const now = Date.now(), seen = new Set<string>();
  const hrs = (h: Head) => (now - new Date(h.at).getTime()) / 3600000;
  const maxAge = cat === "breaking" ? 12 : 36;
  let items = all.filter((h) => hrs(h) <= maxAge && hrs(h) > -1 && !seen.has(h.title.toLowerCase().slice(0, 60)) && seen.add(h.title.toLowerCase().slice(0, 60)))
    .sort((a, b) => +new Date(b.at) - +new Date(a.at));
  const fresh = items.filter((h) => hrs(h) <= 3); // stories older than 3 h give way to newer ones
  items = (fresh.length >= 10 ? fresh : items).slice(0, 30);
  cache.set(cat, { at: now, items });
  return items;
}

// ---------- the newsroom brief: 3-second hook, 35–60 s pacing, neutral + original, policy-safe ----------
const SYSTEM = `You are the senior producer of "Mizan Media Global", an English-language short-form news channel for US and global audiences on TikTok, YouTube Shorts and Facebook Reels.
Write ONLY in clear, natural, broadcast-quality American English. Never use Amharic or any other script.
Editorial standards (non-negotiable):
- Accuracy first: use only facts in the provided source/topic; never invent numbers, quotes, names or outcomes; never pad with "details are still developing"-type filler.
- Attribution like a real newsroom: name the main source ONCE near the start (at most twice in the whole script, e.g. when a second outlet or an official statement comes in). After that report the facts directly. Attribute again only a contested claim, a quote or an opinion ("officials said", "the minister said") — never repeat "according to…", "the report states…", "the agency said…" sentence after sentence. Well-known facts (history, dates, UNESCO status, geography) need no attribution at all.
- Neutral, fair framing; no opinion on contested political questions; present each side's stated position when relevant.
- Original value: summarize in your own words and add brief context/analysis (why it matters, what happens next). Never copy source sentences.
- Broadcast-grade copy (strict): (1) RECONCILE every fact before writing — never say a detail, name or identity is "not yet known/released/available" and then give it (or give it elsewhere); if the source names someone or states a detail, report it; if it really does not, simply leave it out. (2) Pure audio narration for a studio anchor: never refer to video, images, footage, photos or the screen ("in this video", "images from the scene show", "footage shared by", "as seen here", "pictured above"). (3) No filler or padding: never write generic lines such as "further specifics remain unconfirmed at this hour", "authorities have not yet announced what steps will follow", "observers are assessing the broader impact", "it remains to be seen", "details are still emerging" unless the source itself says exactly that. Every sentence delivers a distinct, concrete fact from the source (who, what, where, when, why/context).
- Platform safety: no sensational clickbait, no fear-mongering, no graphic detail, no slurs, no medical/financial advice, avoid restricted or demonetized wording (e.g. graphic violence terms, "shocking", "you won't believe"). Sensitive topics are handled calmly and respectfully.`;

/** body sentences for the chosen length (~2.5 spoken words per second, ~13 words per sentence) */
const bodyCount = (seconds: number) => { const n = Math.max(4, Math.round((seconds * 2.5 - 30) / 13)); return n <= 7 ? `4–7` : `about ${n} (between ${n - 3} and ${n + 3})`; };
type Ev = { desc?: string; note?: string; kind?: string };
const evidenceLines = (ev: Ev[]) => ev.length ? `
Supporting media the viewer will SEE on screen during the body (in this order): ${ev.map((e, i) => `${i + 1}) ${e.kind === "video" ? "video" : "photo"}: ${clean(e.desc) || "related footage"}${e.note ? ` (source: ${clean(e.note)})` : ""}`).join("; ")}.
The pictures run silently under the anchor's voice: NEVER mention them in the script — no "in this video", "images from the scene show", "footage shared by …", "as seen here", "pictured above". The descriptions only tell you which facts the viewer will see; the narration states those facts directly.` : "";
const brief = (topic: string, src: any, anchor: string, seconds: number, cat = "breaking", ev: Ev[] = []) => `Story: ${topic}
Category: ${CATEGORIES[cat].label}. ${CATEGORIES[cat].style}${evidenceLines(ev)}
${src?.title ? `Source report (${src.source || "news"}, ${src.at || ""}): "${String(src.title).slice(0, 300)}"${src.summary ? ` — ${String(src.summary).slice(0, 400)}` : ""}` : ""}
Anchor reading it: ${anchor || "the anchor"}.
Write a ${seconds}-second vertical news video package (about ${Math.round(seconds * 2.5)} spoken words in total).
Structure rules:
1. "hook": the first 3 seconds. ONE punchy sentence of 6–14 words that states the most important fact AND naturally cites the credible source by name (e.g. "Reuters reports …", "According to the BBC, …", "In an official statement, …"). Never start with greetings or "welcome back", never ask the viewer to "watch till the end".
2. "body": ${seconds <= 75 ? "5–7" : bodyCount(seconds)} tight broadcast sentences (15–22 words each, natural and easy for a voice to read aloud), one sentence per array item, each one a NEW concrete fact from the source: what happened, who, where, when, key figures, context and why it matters — "what comes next" only if the source says it.${seconds > 75 ? `
   This is a longer segment: write it as one flowing TV report in the style of BBC World or Al Jazeera English — the news first, then context, what officials or each side said, the wider impact and what comes next — moving from one to the next through the story itself (time, place, people, cause and effect), not through announcement lines. Never use signposting sentences such as "Here's the background.", "Here is what officials have said.", "Here is the wider impact.", "So what happens now?" or "Let's take a closer look." Never pad; if the source is thin, keep it shorter.` : ""}
   CLEAN COPY: the script is read on air exactly as written — never include notes to yourself, corrections or comments about the source ("Wait,", "let me correct that", "based on the text", "Sorry,", "Note:", "as an AI"). Write years as four digits (2027, 2019, 1636) — never shorten a year to "twenty-seven" or "'27".
   NO REPEATS: every fact, figure and name is stated once — including near the end: the closing lines must not restate a fact already given earlier. Once a fact has been said (e.g. "seven new hotels opened"), do not say it again later in other words — each sentence must add something new.
   Spoken style: write for the ear, as a real TV anchor speaks — contractions (it's, they're), active voice, one idea per sentence, no brackets, no abbreviations a voice would misread (write "percent", "million", "U.S."), numbers written the way they are said.
3. "cta": ONE engaging, neutral question that invites comments (e.g. "What do you think should happen next?"). Must end with "?".
4. "banner": BREAKING-style headline for the on-screen banner, max 8 words, Title Case, no clickbait.
5. "title": post title, max 70 characters, factual.
6. "caption": 2–3 short lines for the post: a one-line summary, one line of context, and the question. No hashtags inside the caption.
7. "hashtags": exactly 3–5 relevant, high-reach news hashtags (always include #MizanMediaGlobal; no banned or misleading tags).
8. "ticker": 4 short facts taken from THIS story (max 9 words each) for the scrolling ticker — never invent other news.
Return JSON: {"title":"","hook":"","body":["",""],"cta":"","banner":"","caption":"","hashtags":["#"],"ticker":["",""]}`;

/** strict grounding block: the ONLY facts the writer may use, with source names and the exact publication time */
const groundBlock = (g: Grounded) => {
  const when = new Date(g.at).toUTCString().replace(/:\d\d GMT$/, " UTC");
  const parts = [`PRIMARY SOURCE — ${g.source} (${g.tier === "official" ? "official statement/release" : g.tier}), published ${when}\nHeadline: ${g.title}\nSummary: ${g.summary || "(none)"}\n${g.text ? `Article text:\n${g.text}` : "Article text: (not available — summary only)"}`];
  g.others.forEach((o, i) => parts.push(`CORROBORATING SOURCE ${i + 1} — ${o.source}\nHeadline: ${o.title}\nSummary: ${o.summary || "(none)"}${o.text ? `\nArticle text (excerpt):\n${o.text}` : ""}`));
  return `\n=== SOURCE MATERIAL (the ONLY facts you may use) ===\n${parts.join("\n\n")}\n=== END OF SOURCE MATERIAL ===
GROUNDING RULES (override everything else):
- Report ONLY facts explicitly stated in the source material above. Do not add background, history, numbers, names, places or causes from your own knowledge.
- Name ${g.source} once near the start (for an official release: "In an official statement, …"); you may name it, or ${g.others[0]?.source || "a corroborating source"}, one more time at most. All other sentences state the reported facts directly — do NOT begin sentences with "According to…", "The report states…", "The agency said…" or similar. Attribute again only contested claims, quotes and opinions, briefly ("officials said"). Never attribute well-known historical or cultural facts.
- Never invent or reconstruct quotes. Use quotation marks only for words that appear verbatim in the material.
- Every number, date and amount you write must appear in the material.
- If something is not in the material, leave it out — never guess, and never announce that it is "not yet known" (and never say that about a detail the material does give).${g.summaryOnly ? `
- Only a headline and short summary are available: keep the script short and factual — never stretch it and never add filler such as "further details are still emerging".` : ""}
- LENGTH: for a short video (≤ 75 seconds) write exactly 5–7 body sentences with the strongest facts. For a longer chosen length there is NO time limit: ignore the requested seconds above. The number of body sentences follows the depth of the material: cover every key fact, number, name, date, reason, background point and attributed statement it contains, skipping nothing important — a long analysis becomes a long script (2, 3, 4 minutes or more is fine), a short report stays short. Never pad and never repeat.
- Never write filler sentences such as "more details are emerging", "this is a developing story" or "stay tuned".
- "Why it matters" and "what's next" may only restate what the sources themselves say.`;
};
/** post-check: numbers and quotations in the script must exist in the source material */
function ungrounded(p: any, g: Grounded) {
  const material = [g.title, g.summary, g.text, ...g.others.flatMap((o) => [o.title, o.summary, o.text])].join(" ").toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');
  const digits = material.replace(/[,\s]/g, "");
  const out = [p.hook, ...p.body, p.banner, p.title, p.caption, ...(p.ticker || [])].join(" \n ");
  const badNums = Array.from(new Set((out.match(/\d[\d,.]*\d|\d/g) || []).map((n) => n.replace(/,/g, "")).filter((n) => n.length > 1 && !digits.includes(n.replace(/\.$/, "")))));
  const badQuotes = (out.match(/["\u201c]([^"\u201d]{12,})["\u201d]/g) || []).map((x) => x.slice(1, -1)).filter((x) => !material.includes(x.toLowerCase().replace(/[\u2018\u2019]/g, "'")));
  return { badNums, badQuotes };
}
function stripUngrounded(p: any, g: Grounded) {
  const { badNums, badQuotes } = ungrounded(p, g); if (!badNums.length && !badQuotes.length) return p;
  const bad = (t: string) => badNums.some((n) => t.replace(/,/g, "").includes(n)) || badQuotes.some((qq) => t.includes(qq));
  return { ...p, body: p.body.filter((t: string) => !bad(t)), ticker: (p.ticker || []).filter((t: string) => !bad(t)) };
}

const NON_LATIN = /[\u1200-\u139F\u2D80-\u2DDF\uAB00-\uAB2F]/; // Ethiopic — the English page must never show it
const clean = (s: any) => String(s ?? "").replace(/[\u1200-\u139F\u2D80-\u2DDF\uAB00-\uAB2F]+/g, "").replace(/\s{2,}/g, " ").trim();
const CLICKBAIT = /\b(shocking|you won'?t believe|insane|destroyed|epic fail|must see|gone wrong|exposed|jaw[- ]dropping)\b/i;

// ---- natural broadcast English: drop AI signposts, repeated attribution and repeated facts
const SIGNPOST = /^(?:so,?\s+)?(?:here(?:'s| is| are) (?:the |what |how |where |why |a )?(?:background|context|wider impact|impact|bigger picture|latest|details|what (?:officials|we know|happens next|comes next)[^.!?]*|what [^.!?]{0,40}said)|so what happens now|what happens next\?|let'?s take a (?:closer )?look[^.!?]*|now,? (?:for|to) the (?:background|context|details))[.!?:]?$/i;
const ATTR_A = /^(?:according to (?:the |a |an )?[^,]{2,70},\s*|(?:the )?(?:report|agency|article|statement|outlet|news agency|source)s? (?:states?|says?|said|notes?|noted|reports?|reported|adds?|added|indicates?|indicated|mentions?|mentioned) (?:that\s+)?)/i;
const ATTR_B = /^(?:the )?(?:[A-Z][\w.&'-]*\s){0,4}(?:News(?: Agency)?|Agency|Reuters|BBC|AP|AFP|Press|Times|Post|Insider|Standard|Herald|Tribune|Journal|Network|Broadcasting(?: Corporation)?|Television|TV|Media|ENA|EBC|Fana(?: Broadcasting)?|Al Jazeera) (?:reports?|reported|says?|said|notes?|noted|adds?|added) (?:that\s+)?/; // outlets only — officials keep their "…said"
// AI self-corrections / meta-talk that must never be read on air
const META_PHRASES = [
  /\bwait,?\s*let me (?:correct|rephrase|fix|re-?check|clarify|check)(?: that| this)?(?: based on the (?:text|source|article|material)(?: provided| given)?)?[,.:!]?\s*/gi,
  /\blet me (?:correct|rephrase|fix|re-?check|clarify)(?: that| this)?[,.:!]?\s*/gi,
  /,?\s*based on the (?:text|source|article|material|information)(?: provided| given| above)?,?\s*/gi,
  /\bas an ai(?: language model)?,?\s*/gi,
  /^(?:wait|sorry|oops|hmm|correction|note)\b[,.:!\s-]*/i,
];
function unMeta(t: string): string {
  const sentences = String(t || "").trim().split(/(?<=[.!?])\s+/).map((sen) => {
    let x = sen; for (const r of META_PHRASES) x = x.replace(r, (m) => (m.startsWith(",") ? " " : ""));
    x = x.replace(/\s+([,.!?])/g, "$1").replace(/^[,.\s]+/, "").replace(/\s{2,}/g, " ").trim();
    return x.split(/\s+/).filter(Boolean).length < 3 && x.length < 25 ? "" : x.charAt(0).toUpperCase() + x.slice(1); // nothing left but the meta-talk → drop
  }).filter(Boolean);
  return sentences.join(" ");
}
const ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"], TEENS = ["ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"], TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const twoDigit = (n: number) => (n < 10 ? (n ? `oh ${ONES[n]}` : "") : n < 20 ? TEENS[n - 10] : `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${ONES[n % 10]}` : ""}`);
/** spelled-out years → digits: "twenty twenty-seven" / "two thousand and nineteen" → 2027 / 2019 */
function yearsToDigits(t: string): string {
  let x = String(t || "");
  for (let y = 2099; y >= 2000; y--) {
    const r = y - 2000, a = r ? twoDigit(r) : "", forms = [`two thousand(?: and)? ${r < 10 ? ONES[r] : r < 20 ? TEENS[r - 10] : twoDigit(r)}`];
    if (r >= 10) forms.push(`twenty ${a}`);
    if (!r) forms[0] = "two thousand";
    x = x.replace(new RegExp(`\\b(?:${forms.map((f) => f.replace(/-/g, "[- ]")).join("|")})\\b`, "gi"), String(y));
  }
  return x;
}

export { unMeta, yearsToDigits };
export function naturalBody(lines: string[]): string[] {
  const out: string[] = [], seen: Set<string>[] = [];
  let attr = 0;
  const STOP = new Set(["according", "agency", "news", "report", "reports", "reported", "states", "stated", "said", "says", "added", "noted", "that", "this", "with", "from", "were", "have", "been", "their", "there", "which", "will", "also", "ethiopian", "city", "year", "new", "now", "this year"]);
  const stem = (w: string) => w.replace(/(?:ing|ed|es|s)$/, "");
  const words = (t: string) => new Set(t.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 3 && !STOP.has(w)).map(stem).filter((w) => !STOP.has(w)));
  for (let raw of lines) {
    let t = raw.trim();
    if (!t || SIGNPOST.test(t)) continue;                                   // "Here's the background." etc.
    const m = ATTR_A.exec(t) || ATTR_B.exec(t);
    if (m) { attr++; if (attr > 2) { t = t.slice(m[0].length).trim(); t = t.charAt(0).toUpperCase() + t.slice(1); } } // keep the first two attributions only
    t = t.replace(/,\s*according to (?:the |a |an )?[^,.]{2,70}([.!?])$/i, (all, end) => (attr++ >= 2 ? end : all));
    const w = words(t);
    // the same fact again in other words → skip
    if (w.size >= 3 && seen.some((s0) => { let c = 0; w.forEach((x) => { if (s0.has(x)) c++; }); return c / Math.min(w.size, s0.size) >= 0.7; })) continue;
    seen.push(w); out.push(t);
  }
  return out;
}

function tidy(p: any) {
  const fix = (v: any) => yearsToDigits(unMeta(clean(v)));
  const body = naturalBody((Array.isArray(p?.body) ? p.body : String(p?.body || "").split(/(?<=[.!?])\s+/)).map(fix).filter(Boolean)).slice(0, 90);
  let cta = fix(p?.cta); if (cta && !/\?\s*$/.test(cta)) cta = cta.replace(/[.!]*\s*$/, "?");
  let tags: string[] = (Array.isArray(p?.hashtags) ? p.hashtags : String(p?.hashtags || "").split(/\s+/)).map((t: any) => "#" + clean(t).replace(/^#+/, "").replace(/[^\w]/g, "")).filter((t: string) => t.length > 2);
  if (!tags.some((t) => t.toLowerCase() === "#mizanmediaglobal")) tags.unshift("#MizanMediaGlobal");
  tags = Array.from(new Set(tags)).slice(0, 5);
  return {
    title: fix(p?.title).slice(0, 90), hook: fix(p?.hook), body, cta,
    banner: fix(p?.banner).slice(0, 60), caption: fix(String(p?.caption || "").replace(/#\w+/g, "")), hashtags: tags,
    ticker: (Array.isArray(p?.ticker) ? p.ticker : []).map(fix).filter(Boolean).slice(0, 6),
  };
}

export function registerGlobal(app: Express, ctx: Ctx) {
  // the English page's own anchor photos (CORS so the canvas recorder may draw them)
  app.use("/api/assets/global", (_req, res, next) => { res.setHeader("Access-Control-Allow-Origin", "*"); res.setHeader("Cache-Control", "public, max-age=86400"); next(); },
    express.static(path.join(ctx.PUB, "global")));

  app.get("/api/global/headlines", async (req, res) => {
    try { const cat = catOf(req.query.cat); res.json({ items: await headlines(req.query.refresh === "1", cat), cat, at: new Date().toISOString() }); } catch (e) { ctx.fail(res, e); }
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
      let file = path.join(ctx.MEDIA, `global-${id}.mp3`), engine = "edge", used = voice, marks: number[] | null = null, words: Word[][] | null = null;
      try {
        const r = await sayLines(lines.map((l) => l.text), voice, pauses);
        let audio = r.audio; marks = r.marks;
        try { const j = await joinExact(r.parts); audio = j.audio; marks = j.marks; } catch (e) { console.error("global voice join", (e as any)?.message || e); }
        fs.writeFileSync(file, audio); used = r.voice; words = r.words.some((w) => w.length) ? r.words : null;
      } catch (e) {
        console.error("global voice edge", (e as any)?.message || e);
        if (!geminiEnabled()) throw new Error(`The voice service did not answer (${(e as any)?.message || e}). Please try again in a minute.`);
        file = path.join(ctx.MEDIA, `global-${id}.wav`);
        fs.writeFileSync(file, await geminiTTS(lines.map((l) => l.text).join("\n"), female ? "kore" : "charon")); engine = "gemini";
      }
      const duration = (await ctx.audioDuration(file)) || (marks ? marks[marks.length - 1] : 0);
      // The byte positions are exact (constant-bitrate MP3: 12 000 bytes = 1 s), so they are NOT rescaled to a probed length
      // (a probe of joined MP3s can be off and stretched the error over the whole video). Each sentence start is then
      // re-anchored one after another to the real pause heard before it, so an error can never build up.
      if (marks && words) words = words.map((ws, i) => ws.map(([a, b, w]) => [+(marks![i] + a).toFixed(3), +(marks![i] + b).toFixed(3), w] as Word));
      const rawMarks = marks ? marks.slice() : null;
      if (marks && marks.length > 2) marks = await chainToPauses(file, marks);
      // words move with their sentence and never start before it (never ahead of the voice)
      if (words && marks && rawMarks) words = words.map((ws, i) => { const sh = (marks![i] ?? rawMarks[i]) - rawMarks[i]; return ws.map(([a, b, w]) => [+Math.max(marks![i] ?? 0, a + sh).toFixed(3), +(b + sh).toFixed(3), w] as Word); });
      // no per-sentence marks (fallback voice read the whole script at once): find each sentence start in the audio itself
      if (!marks || marks.length !== lines.length + 1) { marks = await marksFromAudio(file, lines.map((l) => l.text), duration); words = null; }
      res.json({ url: `/api/media/${path.basename(file)}`, duration, engine, voice: used, marks, words }); // words: per line [start, end, word] from the voice itself
    } catch (e) { ctx.fail(res, e); }
  });

  // smaller copy for the phone's share sheet: Android's share refuses files over ~50 MB ("Permission denied")
  app.post("/api/global/sharecopy", express.raw({ type: "*/*", limit: "400mb" }), async (req, res) => {
    try {
      const id = crypto.randomBytes(6).toString("hex");
      let src = "";
      const name = String(req.query.name || "").split("?")[0];
      if (name) src = path.join(ctx.MEDIA, path.basename(name));
      else if ((req.body as Buffer)?.length) { src = path.join(ctx.MEDIA, `global-share-src-${id}.${String(req.headers["content-type"] || "").includes("mp4") ? "mp4" : "webm"}`); fs.writeFileSync(src, req.body as Buffer); }
      if (!src || !fs.existsSync(src)) return res.status(400).json({ message: "Video not found — export it again." });
      const dur = (await ctx.audioDuration(src).catch(() => 0)) || 60;
      const out = path.join(ctx.MEDIA, `mizan-media-global-share-${id}.mp4`);
      const LIMIT = 44 * 1024 * 1024;
      for (const f of [1, 0.8, 0.6]) {
        const v = Math.round(Math.max(450_000, Math.min(4_000_000, ((LIMIT * 8) / dur - 128_000) * f)));
        const ok = await ffmpeg(["-i", src, "-c:v", "libx264", "-preset", "veryfast", "-b:v", String(v), "-maxrate", String(Math.round(v * 1.25)), "-bufsize", String(v * 2), "-pix_fmt", "yuv420p", "-r", "30", "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-movflags", "+faststart", out]);
        if (!ok) return res.status(500).json({ message: "Could not prepare the video for sharing." });
        if (fs.statSync(out).size <= LIMIT * 1.08) break;
      }
      res.json({ url: `/api/media/${path.basename(out)}`, size: fs.statSync(out).size });
    } catch (e) { ctx.fail(res, e); }
  });

  // Mizan Media intro + outro around every finished English video (kept without them if that step fails)
  async function withBumpers(name: string) {
    const b = name.replace(/\.mp4$/, "-io.mp4");
    if (await addBumpers(path.join(ctx.MEDIA, name), path.join(ctx.MEDIA, b), ctx.PUB)) { try { fs.unlinkSync(path.join(ctx.MEDIA, name)); } catch { /* ignore */ } return { url: `/api/media/${b}`, name: b, converted: true, bumpers: true }; }
    return { url: `/api/media/${name}`, name, converted: true, bumpers: false };
  }

  // ---- quick intro/outro join for the fast export (English page only) ----
  // The 10 s brand clip is encoded ONCE per H.264 profile into an MPEG-TS (cached), the phone's video is re-wrapped
  // (copy) into TS, the three are joined byte-for-byte and remuxed with the soundtrack: intro sound → voice → outro sound.
  const tsCache = new Map<string, Promise<string | null>>();
  const probeV = (f: string) => new Promise<{ profile: string; w: number; h: number } | null>((ok) => {
    const p = spawn("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=profile,width,height", "-of", "json", f]); let o = "";
    p.stdout.on("data", (d) => (o += d)); p.on("close", () => { try { const st = JSON.parse(o).streams[0]; ok({ profile: String(st.profile || ""), w: st.width, h: st.height }); } catch { ok(null); } }); p.on("error", () => ok(null));
  });
  // intro/outro at the picture's own size: 720×1280, or native 1080×1920 for the locked 9:16 studio
  function bumperTs(profile: string, w = 720, h = 1280): Promise<string | null> {
    const prof0 = /baseline/i.test(profile) ? "baseline" : /high/i.test(profile) ? "high" : "main", prof = w === 720 ? prof0 : `${prof0}-${w}x${h}`;
    if (!tsCache.has(prof)) tsCache.set(prof, (async () => {
      const f = path.join(ctx.MEDIA, `mizan-bumper-${prof0}-${w}x${h}.ts`);
      if (fs.existsSync(f) && fs.statSync(f).size > 10000) return f;
      const ok = await ffmpeg(["-i", bumperFile(ctx.PUB), "-an", "-c:v", "libx264", "-profile:v", prof0, "-preset", "veryfast", "-crf", w > 720 ? "18" : "21", "-pix_fmt", "yuv420p", "-r", "30",
        "-vf", `scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`, "-bsf:v", "h264_mp4toannexb", "-f", "mpegts", f]);
      if (!ok) { tsCache.delete(prof); return null; } return f;
    })());
    return tsCache.get(prof)!;
  }
  setTimeout(() => { void bumperTs("Main"); }, 20_000).unref(); // prepare the usual phone profile once, shortly after start
  async function quickJoin(src: string, voice: string, out: string): Promise<boolean> {
    const bfile = bumperFile(ctx.PUB); if (!fs.existsSync(bfile)) return false;
    const v = await probeV(src); if (!v || !((v.w === 720 && v.h === 1280) || (v.w === 1080 && v.h === 1920))) return false;
    const bts = await bumperTs(v.profile, v.w, v.h); if (!bts) return false;
    const mts = src.replace(/\.\w+$/, ".ts");
    try {
      if (!(await ffmpeg(["-i", src, "-an", "-c:v", "copy", "-bsf:v", "h264_mp4toannexb", "-f", "mpegts", mts]))) return false;
      const A = "aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo";
      return await ffmpeg(["-i", `concat:${bts}|${mts}|${bts}`, "-i", bfile, "-i", voice, "-i", bfile,
        "-filter_complex", `[1:a]${A}[ia];[2:a]${A}[ma];[3:a]${A}[oa];[ia][ma][oa]concat=n=3:v=0:a=1[a]`,
        "-map", "0:v:0", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-movflags", "+faststart", out]);
    } finally { try { fs.unlinkSync(mts); } catch { /* ignore */ } }
  }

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
      // fast export: the phone sends finished H.264 video without sound → add the anchor voice (video copied, not re-encoded)
      const voice = String(req.query.audio || "").split("?")[0];
      let vfile = voice ? path.join(ctx.MEDIA, path.basename(voice)) : "";
      // Viral Director: whoosh / news-pulse bed from the phone (WAV) mixed under the voice first; the rest is unchanged
      const sfx = String(req.query.sfx || "").split("?")[0], sfile = sfx ? path.join(ctx.MEDIA, path.basename(sfx)) : "";
      if (vfile && fs.existsSync(vfile) && sfile && fs.existsSync(sfile)) {
        const mixed = path.join(ctx.MEDIA, `global-vsfx-${id}.m4a`), A = "aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo";
        if (await ffmpeg(["-i", vfile, "-i", sfile, "-filter_complex", `[0:a]${A}[v];[1:a]${A}[s];[v][s]amix=inputs=2:duration=first:normalize=0[a]`, "-map", "[a]", "-c:a", "aac", "-b:a", "192k", mixed])) vfile = mixed;
      }
      // seamless loop (Viral Director): voice only, no intro/outro, video copied
      if (vfile && fs.existsSync(vfile) && req.query.nobump === "1") {
        const okL = await ffmpeg(["-i", src, "-i", vfile, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-shortest", "-movflags", "+faststart", out]);
        if (okL) { try { fs.unlinkSync(src); } catch { /* ignore */ } return res.json({ url: `/api/media/${name}`, name, converted: true, bumpers: false }); }
      }
      // fast path: join the ready-made Mizan intro/outro to the phone's video by STREAM COPY (no re-encode) — about a second
      if (vfile && fs.existsSync(vfile) && req.query.join === "1") {
        const joined = await quickJoin(src, vfile, out);
        if (joined) { try { fs.unlinkSync(src); } catch { /* ignore */ } return res.json({ url: `/api/media/${name}`, name, converted: true, bumpers: true }); }
      }
      // the phone already drew the Mizan intro/outro into the picture → only build the soundtrack (intro sound → voice → outro sound,
      // same 0.6 s cross-fades) and copy the video as-is: seconds instead of re-encoding every frame on the server
      const bfile = bumperFile(ctx.PUB);
      if (vfile && fs.existsSync(vfile) && req.query.bumpered === "1" && fs.existsSync(bfile)) {
        const A = "aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo";
        const fc = `[1:a]${A}[ia];[2:a]${A}[ma];[3:a]${A}[oa];[ia][ma]acrossfade=d=0.6:c1=tri:c2=tri[x];[x][oa]acrossfade=d=0.6:c1=tri:c2=tri[a]`;
        const ok3 = await ffmpeg(["-i", src, "-i", bfile, "-i", vfile, "-i", bfile, "-filter_complex", fc, "-map", "0:v:0", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-shortest", "-movflags", "+faststart", out]);
        if (ok3) { try { fs.unlinkSync(src); } catch { /* ignore */ } return res.json({ url: `/api/media/${name}`, name, converted: true, bumpers: true }); }
      }
      if (vfile && fs.existsSync(vfile)) {
        const ok2 = await ffmpeg(["-i", src, "-i", vfile, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-shortest", "-movflags", "+faststart", out])
          || await ffmpeg(["-i", src, "-i", vfile, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", out]);
        if (!ok2) return res.status(500).json({ message: "Could not add the voice to the video." });
        try { fs.unlinkSync(src); } catch { /* ignore */ }
        return res.json(req.query.bumpered === "1" ? { url: `/api/media/${name}`, name, converted: true, bumpers: true } : await withBumpers(name)); // never add the intro twice
      }
      const ok = await ffmpeg(["-i", src, "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-r", "30", "-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-movflags", "+faststart", out]);
      if (!ok) return res.json({ url: `/api/media/${path.basename(src)}`, name: path.basename(src), converted: false });
      try { fs.unlinkSync(src); } catch { /* ignore */ }
      res.json(await withBumpers(name));
    } catch (e) { ctx.fail(res, e); }
  });

  // "Text to video": the creator's own script → hook / body / CTA + post texts, keeping their words
  app.post("/api/global/script", async (req, res) => {
    try {
      const text = clean(req.body?.text).slice(0, 12000);
      if (text.split(/\s+/).length < 8) return res.status(400).json({ message: "Paste or write your script first (at least one or two sentences)." });
      const cat = catOf(req.body?.category);
      const p = tidy(await ctx.llmJSON(SYSTEM, `Category: ${CATEGORIES[cat].label}.
Here is the creator's own news script. Turn it into the video package WITHOUT rewriting their reporting:
- "hook": their first sentence (shorten it to 6–12 words only if it is longer).
- "body": the rest of the script split into one sentence per array item, keeping their wording; only fix obvious typos and make numbers/abbreviations easy to read aloud.
- "cta": their closing question if they wrote one, otherwise ONE neutral question for comments ending with "?".
- "banner" (max 8 words, Title Case), "title" (max 70 chars), "caption" (2–3 short lines, no hashtags), "hashtags" (3–5, include #MizanMediaGlobal), "ticker" (4 short facts from THIS script, 4–9 words each, no new claims).
Script:
"""${text}"""
Return JSON: {"title":"","hook":"","body":["",""],"cta":"","banner":"","caption":"","hashtags":["#"],"ticker":["",""]}`));
      if (!p.hook || !p.body.length) throw new Error("Could not read the script — try again.");
      res.json(p);
    } catch (e) { ctx.fail(res, e); }
  });

  // supporting images / video clips (evidence, B-roll) for the English page
  app.post("/api/global/upload", express.raw({ type: "*/*", limit: "300mb" }), async (req, res) => {
    try {
      const body = req.body as Buffer;
      if (!body?.length) return res.status(400).json({ message: "No file received." });
      const mime = String(req.headers["content-type"] || "application/octet-stream");
      const isVideo = mime.startsWith("video/"), isImage = mime.startsWith("image/");
      if (!isVideo && !isImage) return res.status(400).json({ message: "Please choose a photo or a video clip." });
      const id = crypto.randomBytes(6).toString("hex");
      const ext = (mime.split("/")[1] || "bin").replace(/[^a-z0-9]/gi, "").slice(0, 5) || "bin";
      const src = path.join(ctx.MEDIA, `global-ev-${id}.${ext}`);
      fs.writeFileSync(src, body);
      let name = path.basename(src), duration = 0;
      if (isVideo) {
        // phone clips (HEVC/MOV…) → small H.264 MP4 the canvas can draw in every browser (sound comes from the anchor voice)
        const out = path.join(ctx.MEDIA, `global-ev-${id}.mp4`);
        if (await ffmpeg(["-i", src, "-t", "60", "-vf", "scale='min(1080,iw)':-2,fps=30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p", "-an", "-movflags", "+faststart", out])) { name = path.basename(out); if (out !== src) try { fs.unlinkSync(src); } catch { /* ignore */ } }
        duration = await ctx.audioDuration(path.join(ctx.MEDIA, name)).catch(() => 0);
      }
      res.json({ url: `/api/media/${name}`, kind: isVideo ? "video" : "image", duration });
    } catch (e) { ctx.fail(res, e); }
  });

  registerGlobalAvatar(app, ctx);

  app.post("/api/global/pack", async (req, res) => {
    try {
      const { topic = "", source = null, anchor = "", seconds = 45, category = "breaking", evidence = [], storyId = null } = req.body || {};
      const cat = catOf(category), ev: Ev[] = Array.isArray(evidence) ? evidence.slice(0, 12) : [];
      // a story from the live newsroom: the real article text (+ corroborating reports) is fetched and the writer is held to it
      const g = storyId || source?.storyId ? await groundedStory(Number(storyId || source?.storyId)).catch(() => null) : null;
      const t = String(g?.title || topic || source?.title || "").slice(0, 400).trim();
      if (!t) return res.status(400).json({ message: "Pick a headline or type a topic first." });
      const sec = Math.max(30, Math.min(360, Number(seconds) || 45));
      const src = g ? { title: g.title, summary: g.summary, source: g.source, at: g.at } : source;
      const prompt = brief(t, src, String(anchor), sec, cat, ev) + (g ? groundBlock(g) : "");
      let p = tidy(await ctx.llmJSON(SYSTEM, prompt));
      // English-only + hook/CTA rules (+ grounding): one strict retry if the draft breaks them
      const gaps = g ? ungrounded(p, g) : { badNums: [], badQuotes: [] };
      const bad = !p.hook || !p.body.length || /^(hello|hi|hey|welcome|good (morning|evening))/i.test(p.hook) || p.hook.split(/\s+/).length > 14 || CLICKBAIT.test([p.hook, p.banner, p.title].join(" ")) || gaps.badNums.length > 0 || gaps.badQuotes.length > 0;
      if (bad) p = tidy(await ctx.llmJSON(SYSTEM, prompt + `\nYour previous draft broke the rules. The hook MUST be 6–12 words, no greeting, no clickbait words. English only.${gaps.badNums.length ? ` These numbers are NOT in the source material — remove them: ${gaps.badNums.join(", ")}.` : ""}${gaps.badQuotes.length ? ` These quotes are NOT verbatim in the source material — remove them: ${gaps.badQuotes.map((x) => `"${x}"`).join("; ")}.` : ""}`));
      if (g) p = stripUngrounded(p, g); // last safety net: drop any sentence that still carries an unsupported number or quote
      p = { ...p, body: broadcastBody(dropFiller(p.body), g ? [g.title, g.summary, g.text, ...g.others.flatMap((o) => [o.title, o.summary, o.text])].join(" ") : `${t} ${src?.summary || ""}`) };
      const words = [p.hook, ...p.body, p.cta].join(" ").split(/\s+/).filter(Boolean).length;
      const read = g ? { primaryWords: g.text ? g.text.split(/\s+/).length : 0, corroboratingWords: g.others.reduce((n, o) => n + (o.text ? o.text.split(/\s+/).length : 0), 0), full: !g.summaryOnly } : null;
      res.json({ ...p, scriptWords: words, estSeconds: Math.round(words / 2.5), read, englishOnly: !NON_LATIN.test(JSON.stringify(p)), grounded: !!g, summaryOnly: !!g?.summaryOnly, sources: g ? [{ name: g.source, url: g.link, at: g.at }, ...g.others.map((o) => ({ name: o.source, url: o.link, at: o.at }))] : [],
        // full source lineage + the exact text the writer was given — the browser turns this into the Editorial Proof document
        proof: g ? {
          storyId: g.id, writtenAt: new Date().toISOString(), status: g.summaryOnly ? "summary-only" : "full-article",
          primary: { name: g.source, tier: g.tier, title: g.title, url: g.link, publishedAt: g.at, ingestedAt: g.ingestedAt, excerpt: g.text || g.summary || "", excerptKind: g.text ? "article text" : "feed summary" },
          corroborating: g.others.map((o) => ({ name: o.source, tier: o.tier, title: o.title, url: o.link, publishedAt: o.at, excerpt: o.text || o.summary || "", excerptKind: o.text ? "article text" : "feed summary" })),
          verifiedBy: new Set([g.source, ...g.others.map((o) => o.source)].map((n) => n.split(" · ")[0])).size,
        } : null });
    } catch (e) { ctx.fail(res, e); }
  });
}

// ---- broadcast-grade English (English page only): no phantom video talk, no generic filler, no "not yet known" contradictions
const PHANTOM = /\b(?:in this (?:video|clip|footage)|(?:images|pictures|photos|footage|video)(?: from the scene| shared [^,.]{0,40}| posted [^,.]{0,40})? (?:show|shows|showed|captured|reveal(?:s|ed)?)|footage (?:shared|posted|obtained|released) by|as (?:seen|shown) (?:here|above|on (?:your )?screen)|pictured (?:above|here|below)|you can see|on your screen|in the (?:images|footage|video) (?:above|here))\b/i;
const FILLER = [
  /\b(?:further |more )?(?:specifics|details|information) (?:remain|are|is) (?:still )?(?:unconfirmed|unclear|scarce|emerging|developing|limited)(?: at this (?:hour|time|point))?/i,
  /\bauthorities (?:have )?not (?:yet )?announced what (?:steps|measures|actions) will follow/i,
  /\bobservers (?:are|remain) (?:assessing|watching|weighing)/i,
  /\bit remains to be seen\b/i, /\bthis is a developing story\b/i, /\bstay tuned\b/i,
];
const UNKNOWN = /\b(?:identit(?:y|ies)|names?|details?|cause|motive|number of (?:victims|casualties|people))\b[^.!?]{0,60}\b(?:(?:has|have|had) not (?:yet )?been|(?:is|are|was|were) not (?:yet )?|remains?|yet to be) ?(?:released|known|available|identified|disclosed|confirmed|made public|unknown|unclear)/i;
function broadcastBody(body: string[], material: string): string[] {
  const src = String(material || "").toLowerCase();
  const said = (x: string) => src.includes(x.toLowerCase().replace(/[.!?]+$/, "").trim().slice(0, 40));
  let out = body.filter((l) => !PHANTOM.test(l)).filter((l) => !FILLER.some((r) => { const m = l.match(r); return m && !said(m[0]); }));
  // contradiction / padding: a "the identity/details are not yet known" line stays only when the SOURCE itself says so,
  // and an identity line also goes when the script names the person elsewhere ("identified as …")
  const srcUnknown = UNKNOWN.test(src);
  out = out.filter((l, i) => {
    if (!UNKNOWN.test(l)) return true;
    if (!srcUnknown) return false;
    const others = out.filter((_, j) => j !== i).join(" ");
    return !(/\bidentit|\bnames?\b/i.test(l) && /\b(?:identified as|named as|was named|were named)\b/i.test(others));
  });
  return out.length >= 2 ? out : body; // never empty the script
}

/** used by tests */
export const _globalInternals = { tidy, clean, broadcastBody };
export const globalAssetsDir = (pub: string) => path.join(pub, "global");
export const hasGlobalAssets = (pub: string) => fs.existsSync(path.join(pub, "global", "anchors"));
