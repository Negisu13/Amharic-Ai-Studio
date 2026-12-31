// The ad voice: each script part is read by the free Edge voice at an energetic pace and every word gets the voice's own
// timing, so the pop-up captions land on the word. Fallback: Gemini TTS. Or the seller's own recording.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { geminiEnabled, geminiTTS } from "../gemini";
import { speakableAmharic } from "../amNumbers";
import { END_CARD, MAX_SEC, MIN_SEC, TAIL, type ScriptPart, type TimedPart, type Voice, type Word } from "@shared/ads/types";
import { ff, UserError } from "./util";

const SR = 24000;
export const VOICES: Record<string, { edge: string; gemini: string; lang: "en" | "am" }> = {
  ava: { edge: "en-US-AvaNeural", gemini: "kore", lang: "en" }, andrew: { edge: "en-US-AndrewNeural", gemini: "puck", lang: "en" },
  emma: { edge: "en-US-EmmaNeural", gemini: "leda", lang: "en" }, brian: { edge: "en-US-BrianNeural", gemini: "charon", lang: "en" },
  mekdes: { edge: "am-ET-MekdesNeural", gemini: "kore", lang: "am" }, ameha: { edge: "am-ET-AmehaNeural", gemini: "puck", lang: "am" },
};
const xml = (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c]!));
const toPcm = (b: Buffer) => ff(["-i", "pipe:0", "-ac", "1", "-ar", String(SR), "-f", "s16le", "pipe:1"], b);
const secs = (pcm: Buffer) => pcm.length / 2 / SR;

async function edgeRead(text: string, voice: string, rate: string): Promise<{ pcm: Buffer; marks: Word[] }> {
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3, { wordBoundaryEnabled: true });
    const { audioStream, metadataStream } = tts.toStream(xml(text), { rate, pitch: "+0Hz" }) as any;
    const marks: Word[] = [];
    metadataStream?.on("data", (d: any) => {
      try {
        const s = String(d);
        for (const m of JSON.parse(s.slice(s.indexOf("{")))?.Metadata || []) if (m.Type === "WordBoundary") {
          const a = Number(m.Data.Offset) / 1e7, w = String(m.Data.text?.Text ?? "").trim();
          if (w && Number.isFinite(a)) marks.push({ w, s: a, e: a + (Number(m.Data.Duration) / 1e7 || 0.2) });
        }
      } catch { /* a broken metadata chunk only costs timing detail */ }
    });
    const mp3 = await new Promise<Buffer>((ok, bad) => {
      const b: Buffer[] = [], tm = setTimeout(() => bad(new Error("Edge timeout")), 25_000);
      audioStream.on("data", (x: Buffer) => b.push(x));
      audioStream.on("end", () => { clearTimeout(tm); const a = Buffer.concat(b); a.length > 512 ? ok(a) : bad(new Error("no audio")); });
      audioStream.on("error", (e: any) => { clearTimeout(tm); bad(e); });
    });
    return { pcm: await toPcm(mp3), marks };
  } finally { try { tts.close(); } catch { /* closed already */ } }
}

/** Loudness per 20 ms and the level that counts as speech. */
function speech(pcm: Buffer): boolean[] {
  const fr = SR / 50, out: number[] = [];
  for (let i = 0; i + fr <= pcm.length / 2; i += fr) { let s = 0; for (let k = i; k < i + fr; k++) { const v = pcm.readInt16LE(k * 2) / 32768; s += v * v; } out.push(Math.sqrt(s / fr)); }
  const p90 = [...out].sort((a, b) => a - b)[Math.floor(out.length * 0.9)] || 0.05, thr = Math.max(0.004, p90 * 0.08);
  return out.map((x) => x > thr);
}
/** Cut the silence before the first and after the last word. */
function trim(pcm: Buffer, marks: Word[], tail: number) {
  const on = speech(pcm), a = on.indexOf(true), b = on.lastIndexOf(true);
  if (a < 0) return { pcm, marks };
  const s = Math.max(0, a * 0.02 - 0.04), e = Math.min(secs(pcm), (b + 1) * 0.02 + tail);
  return { pcm: pcm.subarray(Math.round(s * SR) * 2, Math.round(e * SR) * 2), marks: marks.map((m) => ({ w: m.w, s: Math.max(0, m.s - s), e: Math.max(0.05, m.e - s) })) };
}
const key = (w: string) => w.replace(new RegExp("[^\\p{L}\\p{N}]", "gu"), "").toLowerCase();
const split = (t: string) => t.split(/\s+/).filter((w) => key(w));

/** Every written word gets a time: matched to the voice's marks in order, the rest are spread between their neighbours. */
export function align(text: string, marks: Word[], end: number): Word[] {
  const ws = split(text), at: (Word | null)[] = ws.map(() => null); let j = 0;
  ws.forEach((w, i) => {
    const a = key(w);
    for (let k = j; k < Math.min(marks.length, j + 6); k++) {
      const b = key(marks[k].w);
      if (b && (a === b || (Math.min(a.length, b.length) > 2 && (a.startsWith(b) || b.startsWith(a))))) { at[i] = { w, s: marks[k].s, e: marks[k].e }; j = k + 1; return; }
    }
  });
  for (let i = 0; i < ws.length;) {
    if (at[i]) { i++; continue; }
    let n = i; while (n < ws.length && !at[n]) n++;
    const s = i ? at[i - 1]!.e : 0, e = Math.max(s + 0.05 * (n - i), n < ws.length ? at[n]!.s : end);
    const tot = ws.slice(i, n).reduce((x, w) => x + w.length + 1, 0); let acc = 0;
    for (let k = i; k < n; k++) { const a = s + (acc / tot) * (e - s); acc += ws[k].length + 1; at[k] = { w: ws[k], s: a, e: s + (acc / tot) * (e - s) }; }
    i = n;
  }
  return at as Word[];
}

/** One continuous recording without word marks: words are laid over the parts that are actually speech. */
function alignWhole(parts: ScriptPart[], pcm: Buffer): TimedPart[] {
  const on = speech(pcm), voiced: number[] = []; on.forEach((x, i) => x && voiced.push(i * 0.02));
  if (voiced.length < 10) throw new UserError("በድምፁ ውስጥ ንግግር አልተሰማም። እንደገና ቅዳ።");
  const all = parts.flatMap((p) => split(p.text)), tot = all.reduce((n, w) => n + w.length + 1.5, 0);
  const t = (x: number) => voiced[Math.min(voiced.length - 1, Math.floor((x / tot) * voiced.length))];
  let acc = 0;
  return parts.map((p) => {
    const words = split(p.text).map((w) => { const s = t(acc); acc += w.length + 1.5; return { w, s, e: Math.max(s + 0.08, t(acc - 0.5)) }; });
    return { ...p, words, start: words[0]?.s ?? 0, end: words[words.length - 1]?.e ?? 0 };
  });
}

/** Loudness for social video, WAV, and (only when it is a little too long) a gentle speed-up to stay within 45 s. */
async function finish(dir: string, pcm: Buffer, parts: TimedPart[], engine: string): Promise<Voice> {
  const len = secs(pcm), room = TAIL + END_CARD, most = len / (MAX_SEC - room), least = len / (MIN_SEC + 0.3 - room);
  // a little too long: slightly faster; a little too short: slightly calmer
  const k = most > 1 ? Math.min(1.12, most) : least < 1 ? Math.max(0.9, least) : 1;
  const audio = `voice-${crypto.randomBytes(8).toString("hex")}.wav`;
  await ff(["-f", "s16le", "-ar", String(SR), "-ac", "1", "-i", "pipe:0", "-af", `${Math.abs(k - 1) > 0.001 ? `atempo=${k.toFixed(4)},` : ""}loudnorm=I=-14:TP=-1.5:LRA=11`, "-ar", "48000", "-ac", "1", path.join(dir, audio)], pcm);
  const r = (x: number) => +(x / k).toFixed(3);
  return { audio, engine, total: r(len), parts: parts.map((p) => ({ ...p, start: r(p.start), end: r(p.end), words: p.words.map((w) => ({ w: w.w, s: r(w.s), e: r(w.e) })) })) };
}

export async function makeVoice(dir: string, parts: ScriptPart[], voiceId: string, fast: boolean): Promise<Voice> {
  const v = VOICES[voiceId]; if (!v) throw new UserError("ድምፅ ምረጥ።");
  const say = (t: string) => (v.lang === "am" ? speakableAmharic(t) : t).replace(/[«»“”]/g, "");
  const rate = v.lang === "am" ? (fast ? "+8%" : "+0%") : fast ? "+14%" : "+4%";
  try {
    const got: { pcm: Buffer; marks: Word[] }[] = [];
    for (const p of parts) {
      let r: Awaited<ReturnType<typeof edgeRead>> | null = null, err: unknown;
      for (let i = 0; i < 2 && !r; i++) try { r = await edgeRead(say(p.text), v.edge, rate); } catch (e) { err = e; }
      if (!r) throw err; got.push(r);
    }
    const pcms: Buffer[] = [], out: TimedPart[] = []; let t = 0;
    got.forEach((g, i) => {
      const x = trim(g.pcm, g.marks, i < got.length - 1 ? 0.16 : 0.1), len = secs(x.pcm);
      out.push({ ...parts[i], start: t, end: t + len, words: align(parts[i].text, x.marks, len - 0.1).map((w) => ({ w: w.w, s: t + w.s, e: t + w.e })) });
      pcms.push(x.pcm); t += len;
    });
    return await finish(dir, Buffer.concat(pcms), out, "edge");
  } catch (e: any) {
    if (e instanceof UserError) throw e;
    console.warn("[ads] edge voice:", e?.message || e);
    if (geminiEnabled()) try {
      const pcm = trim(await toPcm(await geminiTTS(parts.map((p) => say(p.text)).join("\n"), v.gemini)), [], 0.1).pcm;
      return await finish(dir, pcm, alignWhole(parts, pcm), "gemini");
    } catch (g: any) { if (g instanceof UserError) throw g; console.warn("[ads] gemini voice:", g?.message || g); }
    throw new UserError("ነጻው የድምፅ አገልግሎት አሁን አልመለሰም። ከጥቂት ደቂቃ በኋላ ሞክር፤ ወይም በራስህ ድምፅ ቅዳ።", 503);
  }
}
export async function ownVoice(dir: string, parts: ScriptPart[], file: string): Promise<Voice> {
  const pcm = trim(await toPcm(fs.readFileSync(file)), [], 0.1).pcm;
  if (secs(pcm) > 70) throw new UserError("ቅጂው ከ70 ሰከንድ በላይ ነው። ከ25 እስከ 45 ሰከንድ አድርገው።");
  return finish(dir, pcm, alignWhole(parts, pcm), "own");
}
