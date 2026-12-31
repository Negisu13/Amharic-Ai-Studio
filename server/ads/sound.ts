// Music and effects are synthesised here, so they are the shop's own and need no licence. The preview and the MP4 use the same mix.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { buildShots, ownSounds, videoLength, type Edit, type Plan } from "@shared/ads/timeline";
import { ff } from "./util";

const SR = 32000, TAU = Math.PI * 2, hz = (m: number) => 440 * 2 ** ((m - 69) / 12);
function wav(f: string, x: Float32Array) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(Math.tanh(x[i]) * 32000), 44 + i * 2);
  fs.writeFileSync(f, b);
}
let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x3fffffff) - 1;

/** A chord bed; drums and bass come in when the product appears (`lift`), and it resolves on the logo. */
function music(kind: "cinematic" | "upbeat", total: number, lift: number): Float32Array {
  const out = new Float32Array(Math.ceil(total * SR)), up = kind === "upbeat", beat = 60 / (up ? 112 : 84), bar = beat * 4;
  const chords = up ? [[57, 60, 64, 69], [53, 57, 60, 65], [55, 60, 64, 67], [55, 59, 62, 67]] : [[45, 57, 60, 64], [41, 57, 60, 65], [48, 55, 60, 64], [43, 55, 59, 62]];
  const add = (t0: number, len: number, fn: (t: number) => number) => { const a = Math.max(0, Math.round(t0 * SR)), n = Math.min(out.length - a, Math.round(len * SR)); for (let i = 0; i < n; i++) out[a + i] += fn(i / SR); };
  for (let b = 0; b * bar < total; b++) {
    const t0 = b * bar, c = chords[b % 4];
    for (const m of c) { const f = hz(m), d = 1.003; let p = 0; // soft detuned pad
      add(t0, bar + 0.6, (t) => { const env = Math.min(1, t / (up ? 0.15 : 0.7)) * Math.min(1, (bar + 0.6 - t) / 0.6), s = (Math.sin(TAU * f * t) + 0.5 * Math.sin(TAU * f * d * t + 1) + 0.28 * Math.sin(TAU * 2 * f * t) + 0.12 * Math.sin(TAU * 3 * f * d * t)); p += 0.35 * (s - p); return p * env * (up ? 0.045 : 0.07); }); }
    for (let k = 0; k < (up ? 8 : 4); k++) { // plucked notes
      const t = t0 + (k * bar) / (up ? 8 : 4), f = hz(c[1 + ((k * (up ? 2 : 1) + b) % 3)] + 12); add(t, 0.9, (x) => Math.exp(-x * (up ? 9 : 4)) * (Math.sin(TAU * f * x) + 0.3 * Math.sin(TAU * 2 * f * x)) * (t < lift ? 0.05 : 0.09)); }
    for (let k = 0; k < 4; k++) { const t = t0 + k * beat; if (t < lift || t > total - 1.6) continue;
      const root = hz(c[0] - (up ? 24 : 12)); add(t, beat * 0.9, (x) => Math.sin(TAU * root * x) * Math.exp(-x * 3) * 0.2);
      if (up || k % 2 === 0) add(t, 0.3, (x) => Math.sin(TAU * (48 * x + (90 / 28) * (1 - Math.exp(-28 * x)) / 1)) * Math.exp(-x * 14) * 0.5);
      if (up ? k % 2 === 1 : k === 2) add(t, 0.2, (x) => rnd() * Math.exp(-x * 26) * 0.13);
      add(t + beat / 2, 0.06, (x) => rnd() * Math.exp(-x * 80) * (up ? 0.07 : 0.04)); }
  }
  for (let i = 0; i < out.length; i++) { const t = i / SR; out[i] *= Math.min(1, t / 0.4) * Math.min(1, (total - t) / 1.1); }
  return out;
}
function effects(p: Plan, total: number): Float32Array {
  const out = new Float32Array(Math.ceil(total * SR));
  const whoosh = (at: number, g: number) => { const a = Math.round((at - 0.16) * SR), n = Math.round(0.42 * SR); let l = 0, b = 0; for (let i = 0; i < n; i++) { const k = i / n, f = 2 * Math.sin(Math.PI * Math.min(0.24, (400 + 3800 * Math.sin(Math.PI * k)) / SR)), x = rnd(); l += f * b; const h = x - l - 0.9 * b; b += f * h; if (a + i >= 0 && a + i < out.length) out[a + i] += b * Math.sin(Math.PI * k) ** 2 * g; } };
  const impact = (at: number, g: number) => { const a = Math.round(at * SR); for (let i = 0; i < 0.7 * SR && a + i < out.length; i++) { const t = i / SR; out[a + i] += (Math.sin(TAU * (42 * t + 4 * (1 - Math.exp(-18 * t)))) * Math.exp(-t * 6) + rnd() * Math.exp(-t * 45) * 0.35) * g; } };
  const shots = buildShots(p); let hit = false;
  for (const s of shots) { if (s.inn === "whip") whoosh(s.start, 0.5); if (s.inn === "zoom") { const big = !hit && s.part !== "hook"; whoosh(s.start, 0.3); if (big) { impact(s.start, 0.6); hit = true; } } }
  if (total - (p.voice.total + 0.6) > 0.5) impact(p.voice.total + 0.6, 0.5); // the logo lands
  return out;
}

/** Pastes pieces of the narrator and of the seller's own recordings into one 48 kHz track, with tiny fades so no join clicks. */
async function paste(dir: string, list: Edit[], total: number, out: string) {
  const R = 48000, buf = new Int16Array(Math.ceil(total * R)), src = new Map<string, Int16Array>();
  for (const e of list) {
    if (!src.has(e.src)) { const b = await ff(["-i", path.join(dir, e.src), "-ac", "1", "-ar", String(R), "-f", "s16le", "pipe:1"]); src.set(e.src, new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~1)))); }
    const s = src.get(e.src)!, a = Math.round(e.from * R), at = Math.round(e.at * R), n = Math.min(Math.round(e.len * R), s.length - a, buf.length - at), f = Math.min(480, n >> 1);
    for (let i = 0; i < n; i++) { const g = Math.min(1, (i + 1) / f, (n - i) / f); buf[at + i] = Math.max(-32768, Math.min(32767, buf[at + i] + s[a + i] * g)); }
  }
  await ff(["-f", "s16le", "-ar", String(R), "-ac", "1", "-i", "pipe:0", out], Buffer.from(buf.buffer));
}

/** Voice on top, music that drops while someone speaks, effects between; the same input always gives the same file. */
export async function mix(dir: string, p: Plan): Promise<string> {
  const total = videoLength(p), shots = buildShots(p), lift = p.voice.parts.find((x) => x.id === "demo")?.start ?? 0;
  const key = crypto.createHash("sha256").update(JSON.stringify([6, p.edits, p.under, total, p.style.music, p.style.sfx, lift, shots.map((s) => [s.start, s.inn, s.part])])).digest("hex").slice(0, 16);
  const name = `mix-${key}.wav`, out = path.join(dir, name); if (fs.existsSync(out)) return name;
  const tmp = fs.mkdtempSync(path.join(dir, "snd-"));
  try {
    seed = 7; const m = path.join(tmp, "m.wav"), s = path.join(tmp, "s.wav"), hasM = p.style.music !== "off";
    if (hasM) wav(m, music(p.style.music as "cinematic" | "upbeat", total, lift));
    await new Promise((r) => setImmediate(r)); if (p.style.sfx) wav(s, effects(p, total));
    let main = path.join(dir, p.voice.audio), low = "";
    if (ownSounds(p)) { main = path.join(tmp, "v.wav"); await paste(dir, p.edits, p.voice.total, main); if (p.under.length) { low = path.join(tmp, "u.wav"); await paste(dir, p.under, total, low); } }
    const inputs = ["-i", main, ...(hasM ? ["-i", m] : []), ...(p.style.sfx ? ["-i", s] : []), ...(low ? ["-i", low] : [])], si = hasM ? 2 : 1, ui = si + (p.style.sfx ? 1 : 0);
    const f = [`[0:a]aresample=48000,apad=whole_dur=${total.toFixed(3)}${hasM ? ",asplit=2[v][k]" : "[v]"}`];
    if (hasM) f.push(`[1:a]aresample=48000,volume=0.42[m0]`, `[m0][k]sidechaincompress=threshold=0.03:ratio=7:attack=25:release=380[m]`);
    if (p.style.sfx) f.push(`[${si}:a]aresample=48000,volume=0.6[s]`);
    if (low) f.push(`[${ui}:a]aresample=48000,volume=0.35[u]`); // the clip's own sound stays clearly under the narrator
    const n = 1 + (hasM ? 1 : 0) + (p.style.sfx ? 1 : 0) + (low ? 1 : 0);
    f.push(`[v]${hasM ? "[m]" : ""}${p.style.sfx ? "[s]" : ""}${low ? "[u]" : ""}${n > 1 ? `amix=inputs=${n}:normalize=0:duration=longest,` : ""}alimiter=limit=0.89:level=0,atrim=0:${total.toFixed(3)}[o]`);
    await ff([...inputs, "-filter_complex", f.join(";"), "-map", "[o]", "-ar", "48000", "-ac", "1", "-f", "wav", `${out}.part`]); fs.renameSync(`${out}.part`, out);
    return name;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
