// Amharic page voice (separate module): every script part (headline, each paragraph, closing) is read WHOLE by the
// free Edge Amharic voice at -8 % with a clean 350 ms pause only at sentence ends (።?!). The parts are decoded, measured
// to the sample and joined into one file, so each caption starts exactly when its words are heard. The text read is the
// exact script the screen shows (numbers are only spoken as words). Nothing here is used by the English page.
import type { Express } from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { edgeVoiceFor } from "./edgeTts";
import { speakableAmharic } from "./amNumbers";
import { masterVoice } from "./amPolish";
import { speak } from "./features";
import { cleanAmScript } from "@shared/amClean";

const SR = 24000;
type W = [number, number, string];

const xmlEsc = (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c]!));
/** The only pause added: 350 ms after each sentence end. Commas are left to the voice's own phrasing. */
const ssml = (t: string) => xmlEsc(t).replace(/([።?!፧])\s*/g, '$1<break time="350ms"/> ').trim();

function ffPipe(args: string[], input: Buffer): Promise<Buffer> {
  return new Promise((ok, bad) => {
    const p = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", ...args]);
    const out: Buffer[] = []; let err = "";
    p.stdout.on("data", (d) => out.push(d)); p.stderr.on("data", (d) => (err += d));
    p.on("error", bad); p.on("close", (c) => (c === 0 ? ok(Buffer.concat(out)) : bad(new Error(err.slice(-300) || `ffmpeg ${c}`))));
    p.stdin.on("error", () => {}); p.stdin.end(input);
  });
}
const toPcm = (b: Buffer, fmt?: string) => ffPipe([...(fmt ? ["-f", fmt] : []), "-i", "pipe:0", "-ac", "1", "-ar", String(SR), "-f", "s16le", "pipe:1"], b);

/** One Edge request → MP3 + word timings (seconds inside this piece). */
async function edgeOnce(text: string, voice: string, words: boolean, timeoutMs = 45000): Promise<{ audio: Buffer; words: W[] }> {
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3, words ? { wordBoundaryEnabled: true } : undefined);
    const { audioStream, metadataStream } = tts.toStream(`${ssml(text)}<break time="350ms"/>`, { rate: "-8%", pitch: "-2Hz" }) as any;
    const ws: W[] = [];
    metadataStream?.on("data", (d: any) => {
      let j: any = d; try { if (!(d && typeof d === "object" && !Buffer.isBuffer(d))) { const s = String(d); j = JSON.parse(s.slice(s.indexOf("{"))); } } catch { return; }
      try { for (const m of j?.Metadata || []) if (m.Type === "WordBoundary" && m.Data) {
        const st = Number(m.Data.Offset) / 1e7, du = Number(m.Data.Duration) / 1e7, w = String(m.Data.text?.Text ?? m.Data.Text ?? "").trim();
        if (w && Number.isFinite(st)) ws.push([st, st + (du || 0.25), w]);
      } } catch { /* bad chunk */ }
    });
    const audio = await new Promise<Buffer>((ok, bad) => {
      const bufs: Buffer[] = []; const tm = setTimeout(() => bad(new Error("Edge timeout")), timeoutMs);
      audioStream.on("data", (b: Buffer) => bufs.push(b));
      audioStream.on("end", () => { clearTimeout(tm); const a = Buffer.concat(bufs); a.length > 512 ? ok(a) : bad(new Error("no audio")); });
      audioStream.on("error", (e: any) => { clearTimeout(tm); bad(e); });
    });
    return { audio, words: ws };
  } finally { try { tts.close(); } catch { /* ignore */ } }
}

/** A long paragraph is sent in pieces at sentence ends (Edge drops very long inputs); pieces are joined as PCM. */
function pieces(text: string, max = 900): string[] {
  const ss = text.split(/(?<=[።?!፧])\s+/); const out: string[] = []; let cur = "";
  for (const s of ss) { if (cur && (cur + " " + s).length > max) { out.push(cur); cur = s; } else cur = cur ? `${cur} ${s}` : s; }
  if (cur.trim()) out.push(cur);
  return out;
}

type Part = { pcm: Buffer; words: W[] | null; engine: string };
async function readPart(text: string, voice: string, outBase: string): Promise<Part> {
  const spoken = speakableAmharic(text); // numbers / % / currency → words (the written words themselves stay the same)
  const v = edgeVoiceFor(voice, spoken);
  if (process.env.AM_VOICE_FAKE) return fakePart(spoken, process.env.AM_VOICE_FAKE === "nowords");
  try {
    const pcms: Buffer[] = []; const words: W[] = []; let t = 0, gotWords = true;
    for (const pc of pieces(spoken)) {
      let r: { audio: Buffer; words: W[] } | null = null, last: any;
      for (let k = 0; k < 4 && !r; k++) {
        try { r = await edgeOnce(pc, v, k < 2); } catch (e) { last = e; await new Promise((res) => setTimeout(res, 600 * (k + 1))); }
      }
      if (!r) throw last || new Error("Edge failed");
      const pcm = await toPcm(r.audio, "mp3");
      if (r.words.length) r.words.forEach(([a, b, w]) => words.push([t + a, t + b, w])); else gotWords = false;
      pcms.push(pcm); t += pcm.length / 2 / SR;
    }
    return { pcm: Buffer.concat(pcms), words: gotWords && words.length ? words : null, engine: "edge" };
  } catch (e) {
    // Edge unreachable for this part: the studio's normal voice chain (may use another engine)
    console.error("am-voice edge", (e as any)?.message || e);
    const r = await speak(text, voice, "edge", outBase, async () => { throw new Error("no python tts"); });
    return { pcm: await toPcm(fs.readFileSync(r.file)), words: null, engine: r.engine };
  }
}

/** Local tests only (AM_VOICE_FAKE): tone bursts per word, 350 ms after each sentence, with word marks. */
function fakePart(text: string, noWords: boolean): Part {
  const words: W[] = []; const sm: number[] = []; let t = 0;
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const d = 0.12 + w.length * 0.06, n = Math.round(d * SR);
    for (let i = 0; i < n; i++) sm.push(Math.round(9000 * Math.sin(i * 0.09)));
    words.push([t, t + d, w]); t += d;
    const gap = /[።?!]$/.test(w) ? 0.35 : 0.05; for (let i = 0; i < Math.round(gap * SR); i++) sm.push(0); t += gap;
  }
  const b = Buffer.alloc(sm.length * 2); sm.forEach((v, i) => b.writeInt16LE(v, i * 2));
  return { pcm: b, words: noWords ? null : words, engine: "edge" };
}
const normW = (w: string) => w.replace(/[^\u1200-\u139F\u2D80-\u2DDFA-Za-z0-9]/g, "").toLowerCase();
/** Times for every written word of `text`, from the voice's own word marks (numbers read as several words are spanned). */
function alignWords(text: string, voice: W[], s0: number, s1: number): [number, number][] {
  const words = text.split(/\s+/).filter(Boolean);
  const out: ([number, number] | null)[] = words.map(() => null);
  let j = 0;
  words.forEach((w, i) => {
    const a = normW(w); if (!a) return;
    for (let k = j; k < Math.min(voice.length, j + 8); k++) {
      const b = normW(voice[k][2]);
      if (b && (a === b || (a.length > 2 && b.length > 2 && (a.startsWith(b) || b.startsWith(a))))) { out[i] = [voice[k][0], voice[k][1]]; j = k + 1; return; }
    }
  });
  if (!out.some(Boolean)) return evenly(text, s0, s1);
  for (let i = 0; i < out.length; i++) if (!out[i]) {
    let p = i - 1; while (p >= 0 && !out[p]) p--;
    let n = i + 1; while (n < out.length && !out[n]) n++;
    const a0 = p >= 0 ? out[p]![1] : s0, b0 = n < out.length ? out[n]![0] : s1;
    const span = n - p, k = i - p; out[i] = [a0 + ((b0 - a0) * (k - 1)) / span, a0 + ((b0 - a0) * k) / span];
  }
  return out.map((x) => [+x![0].toFixed(3), +x![1].toFixed(3)]);
}
/** No word marks: sentence starts are found in the audio itself (the 350 ms pauses); words share their sentence by length. */
function evenly(text: string, s0: number, s1: number, pcm?: Buffer, off = 0): [number, number][] {
  const sents = text.split(/(?<=[።?!፧])\s+/).filter(Boolean);
  let bounds = [s0, s1];
  if (pcm && sents.length > 1) {
    const fr = Math.round(SR * 0.02), rms: number[] = [];
    for (let i = 0; i + fr <= pcm.length / 2; i += fr) { let s = 0; for (let k = i; k < i + fr; k++) { const v = pcm.readInt16LE(k * 2) / 32768; s += v * v; } rms.push(Math.sqrt(s / fr)); }
    const thr = Math.max(0.004, ([...rms].sort((a, b) => a - b)[Math.floor(rms.length * 0.9)] || 0.05) * 0.06);
    const gaps: { t: number; len: number }[] = []; let run = 0;
    rms.forEach((r, i) => { if (r < thr) run++; else { if (run * 0.02 >= 0.25) gaps.push({ t: off + i * 0.02, len: run }); run = 0; } });
    const want = sents.length - 1, tot = sents.reduce((a, s) => a + s.length, 0);
    const exp: number[] = []; let acc = 0; for (let i = 0; i < want; i++) { acc += sents[i].length; exp.push(s0 + (acc / tot) * (s1 - s0)); }
    const picked: number[] = []; let from = 0;
    for (const x of exp) { let best = -1, bd = 1e9; for (let g = from; g < gaps.length; g++) { const d = Math.abs(gaps[g].t - x) - Math.min(0.4, gaps[g].len * 0.02); if (d < bd) { bd = d; best = g; } } if (best >= 0) { picked.push(gaps[best].t - 0.03); from = best + 1; } else picked.push(x); }
    bounds = [s0, ...picked, s1];
  }
  const out: [number, number][] = [];
  sents.forEach((s, si) => {
    const ws = s.split(/\s+/).filter(Boolean), a = bounds[si] ?? s0, b = (bounds[si + 1] ?? s1) - (si < sents.length - 1 ? 0.35 : 0.3);
    const tot = ws.reduce((n, w) => n + w.length + 1, 0) || 1; let acc = 0;
    ws.forEach((w) => { const x0 = a + (acc / tot) * Math.max(0.2, b - a); acc += w.length + 1; out.push([+x0.toFixed(3), +(a + (acc / tot) * Math.max(0.2, b - a)).toFixed(3)]); });
  });
  return out;
}

export function registerAmVoice(app: Express, MEDIA: string, audioDuration: (f: string) => Promise<number>) {
  app.post("/api/am-voice", async (req, res) => {
    try {
      const raw: any[] = Array.isArray(req.body?.parts) ? req.body.parts : [];
      // the same cleanup the page already applied — running it again changes nothing, it only guards old clients
      const parts = raw.map((x) => cleanAmScript(String(typeof x === "string" ? x : x?.text || ""))).slice(0, 160);
      if (!parts.some(Boolean)) return res.status(400).json({ message: "ስክሪፕቱ ባዶ ነው።" });
      const voice = String(req.body?.voice || "kore");
      const id = crypto.randomBytes(6).toString("hex");
      const out: Part[] = new Array(parts.length);
      let next = 0;
      await Promise.all(Array.from({ length: 3 }, async () => {
        while (next < parts.length) { const i = next++; out[i] = parts[i] ? await readPart(parts[i], voice, path.join(MEDIA, `amv-${id}-${i}`)) : { pcm: Buffer.alloc(0), words: null, engine: "edge" }; }
      }));
      const timings: { start: number; end: number }[] = []; const words: [number, number][][] = []; let n = 0;
      out.forEach((p, i) => {
        const s0 = n / SR; n += p.pcm.length / 2; const s1 = n / SR;
        timings.push({ start: +s0.toFixed(3), end: +s1.toFixed(3) });
        words.push(!parts[i] ? [] : p.words ? alignWords(parts[i], p.words.map(([a, b, w]) => [s0 + a, s0 + b, w] as W), s0, s1) : evenly(parts[i], s0, s1, p.pcm, s0));
      });
      const raw24 = path.join(MEDIA, `amv-${id}.mp3`);
      fs.writeFileSync(raw24, await ffPipe(["-f", "s16le", "-ar", String(SR), "-ac", "1", "-i", "pipe:0", "-c:a", "libmp3lame", "-b:a", "128k", "-f", "mp3", "pipe:1"], Buffer.concat(out.map((p) => p.pcm))));
      const m = await masterVoice(raw24, { keepTempo: true }); // EQ + compression + loudness only: the timing does not change
      const engines = Array.from(new Set(out.map((p) => p.engine)));
      res.json({ url: `/api/media/${path.basename(m.file)}`, duration: (await audioDuration(m.file)) || n / SR, timings, words, parts, engine: engines.join("+") });
    } catch (e: any) { res.status(500).json({ message: String(e?.message || e).slice(0, 300) }); }
  });
}
