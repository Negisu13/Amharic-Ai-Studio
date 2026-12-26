// Amharic news-voice polish for the Amharic page (free stack only: the same TTS + FFmpeg).
// 1) text normaliser before TTS — clean pauses at ፣ ፤ ።, no stray symbols the voice stumbles on, Latin acronyms spelled out;
// 2) broadcast mastering after TTS — calm pace (≈0.93x overall with Edge's -6%), gentle EQ + compression, loudness to -16 LUFS.
import { spawn } from "child_process";
import fs from "fs";

const LETTERS: Record<string, string> = { A: "ኤ", B: "ቢ", C: "ሲ", D: "ዲ", E: "ኢ", F: "ኤፍ", G: "ጂ", H: "ኤች", I: "አይ", J: "ጄ", K: "ኬ", L: "ኤል", M: "ኤም", N: "ኤን", O: "ኦ", P: "ፒ", Q: "ኪው", R: "አር", S: "ኤስ", T: "ቲ", U: "ዩ", V: "ቪ", W: "ደብሊው", X: "ኤክስ", Y: "ዋይ", Z: "ዜድ" };
const ETH = /[ሀ-᎟]/;

/** Clean Amharic text for a smooth read. Leaves English-only text alone. */
export function polishAm(text: string): string {
  let t = String(text || "");
  if (!ETH.test(t)) return t;
  t = t.replace(/\r/g, "")
    .replace(/::/g, "።").replace(/(?<=[ሀ-᎟])\s*:\s*(?=\s|$)/g, "።")           // "::" or ":" typed as a full stop
    .replace(/[“”„"«»‹›]/g, "").replace(/[‘’`]/g, "")                          // quote marks: the voice reads them as pauses/clicks
    .replace(/\s*\(([^)]{1,80})\)\s*/g, "፣ $1፣ ")                              // (aside) → spoken as an aside
    .replace(/\s*\[[^\]]*\]\s*/g, " ")
    .replace(/\s+[—–-]{1,2}\s+/g, "፣ ")                                        // dashes between words → short pause
    .replace(/(?<![\d])\s*;\s*/g, "፤ ")
    .replace(/\s*[|•·*#_~^]+\s*/g, " ")
    .replace(/\b([A-Z]{2,6})s?\b/g, (_m, a: string) => a.split("").map((c) => LETTERS[c] || c).join(" "))   // RSF → አር ኤስ ኤፍ
    .replace(/\s+(እንዲሁም|ነገር ግን|ይሁንና|ሆኖም|በተጨማሪም|በመሆኑም|ስለዚህ)\s+/g, "፣ $1 ")       // breathe before linking words
    .replace(/([።፣፤!?])(?=[^\s])/g, "$1 ")
    .replace(/\s*([።፣፤])\s*\1+/g, "$1")                                          // doubled punctuation
    .replace(/፣\s*።/g, "።").replace(/^\s*፣\s*/g, "")
    .replace(/[ \t]+/g, " ").replace(/\n{2,}/g, "\n").trim();
  // very long sentences with no pause: add a breath at the word nearest the middle
  t = t.split(/(?<=[።?!])\s+/).map((s) => {
    if (s.length < 170 || /[፣፤,]/.test(s)) return s;
    const mid = s.length / 2, sp = s.indexOf(" ", Math.floor(mid));
    return sp > 0 ? `${s.slice(0, sp)}፣${s.slice(sp)}` : s;
  }).join(" ");
  t = t.replace(/[፣፤]\s*(?=[።?!]|$)/g, "").trim();
  if (!/[።?!]$/.test(t)) t += "።";
  return t;
}

const MASTER = "highpass=f=70,lowpass=f=12500,equalizer=f=180:t=q:w=1:g=-1.5,equalizer=f=3200:t=q:w=1.3:g=2.2,"
  + "acompressor=threshold=-19dB:ratio=2.4:attack=8:release=140:makeup=2,atempo=0.985,loudnorm=I=-16:TP=-1.5:LRA=9";

function probeDur(f: string): Promise<number> {
  return new Promise((ok) => { const p = spawn("ffmpeg", ["-hide_banner", "-i", f]); let e = ""; p.stderr.on("data", (d) => (e += d)); p.on("close", () => { const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(e); ok(m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0); }); p.on("error", () => ok(0)); });
}
/** Broadcast mastering in place-of: writes `<file>.m.mp3`, returns its path and the length ratio (new / old) for timings.
 *  On any failure the original is returned unchanged (ratio 1). */
export async function masterVoice(file: string, opts: { keepTempo?: boolean } = {}): Promise<{ file: string; ratio: number }> {
  const out = file.replace(/\.[a-z0-9]+$/i, "") + "-m.mp3";
  const chain = opts.keepTempo ? MASTER.replace(",atempo=0.985", "") : MASTER; // keepTempo: the pace was already set in the voice itself
  const ok = await new Promise<boolean>((res) => {
    const p = spawn("ffmpeg", ["-y", "-v", "error", "-i", file, "-af", chain, "-ar", "44100", "-ac", "1", "-b:a", "160k", out]);
    p.on("close", (c) => res(c === 0)); p.on("error", () => res(false));
  });
  if (!ok || !fs.existsSync(out) || fs.statSync(out).size < 1000) return { file, ratio: 1 };
  const [a, b] = await Promise.all([probeDur(file), probeDur(out)]);
  return { file: out, ratio: a > 0 && b > 0 ? b / a : 1 };
}
