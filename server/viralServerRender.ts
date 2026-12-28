// Creative Viral Director — SERVER export layers for the locked 9:16 studio (Railway / FFmpeg).
// The same drawing code as the phone preview (shared/viralDraw.ts) runs here on @napi-rs/canvas:
//   • "under" layer per beat: map zoom, animated cards, photo with Ken Burns, split-screen backdrop
//   • "top" layer per beat: progress bar + FACT n/N, kinetic figure pop-ups, poll card, PiP / split frames, source badges
// Live clips and the anchor window (picture-in-picture / split) are laid by FFmpeg (filter strings built here).
// Own module: amServerRender.ts only calls it when a Viral Director plan is on; with it off nothing changes.
import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { drawViralStage, drawViralTop, buildWorld, isClosing, PIP, SPLIT, type ViralDrawData, type ViralEnv } from "@shared/viralDraw";
import { cutTimes, CARD_LAYOUTS, type ViralSettings, type ViralBeat } from "@shared/viralPlan";
import { satMap } from "./viralSat";

type NCmod = typeof import("@napi-rs/canvas");
type Seg = { text: string; start: number; end: number; kind?: string; words?: [number, number][] };
export type ViralKit = {
  beats: ViralBeat[];
  /** media file for a clip beat (full / pip / split), "" if none */
  clipOf: (b: ViralBeat) => string;
  /** does the beat show the anchor in a window (pip / split with media)? */
  anchorWin: (b: ViralBeat) => null | { sx: number; sy: number; sw: number; sh: number; dx: number; dy: number; dw: number; dh: number; mask: string };
  /** split-panel mask (rounded) for a clip in the left panel */
  splitMask: string;
  /** transparent layer clips for one chunk (null = nothing to draw) */
  under: (t0: number, n: number, out: string, beatI: number) => Promise<string | null>;
  top: (t0: number, n: number, out: string) => Promise<string | null>;
  /** whoosh / news-pulse bed (WAV), "" if sounds are off */
  sfx: (total: number, out: string) => string;
};

function ffRun(args: string[]): Promise<void> {
  return new Promise((ok, bad) => {
    const p = spawn("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...args]); let e = "";
    p.stderr.on("data", (d) => (e += d)); p.on("error", bad);
    p.on("close", (c) => (c === 0 ? ok() : bad(new Error(e.slice(-300) || `ffmpeg ${c}`))));
  });
}

export async function prepareViral(o: {
  NC: NCmod; viral: ViralSettings; segments: Seg[]; accent: string; total: number; PUB: string; dir: string;
  FONT: string; FPS: number; W: number; H: number; safeTop: number; local: (u?: string) => string; MEDIA?: string;
  rawAlphaClip: (out: string, w: number, h: number, n: number, draw: (f: number) => Buffer) => Promise<void>;
}): Promise<ViralKit> {
  const { NC, W, H, FPS, dir } = o;
  const v: ViralSettings = JSON.parse(JSON.stringify(o.viral));
  for (const b of v.beats) if (b.off) { b.layout = "studio"; b.url = undefined; b.kind = undefined; } // scenes switched OFF: anchor only
  // the last beat runs to the end of the video (voice + tail)
  if (v.beats.length) v.beats[v.beats.length - 1].end = Math.max(v.beats[v.beats.length - 1].end, o.total);
  // pictures: scaled once with ffmpeg (≤1100 px) so every frame draws a small, still image (memory-safe on Railway)
  const imgs = new Map<string, any>(), clips = new Map<string, string>();
  let k = 0;
  for (const b of v.beats) {
    if (!b.url || !(b.layout === "full" || b.layout === "pip" || b.layout === "split")) continue;
    const f = o.local(b.url);
    if (!f) { b.url = undefined; continue; } // missing on the server: the beat stays on the studio
    if (b.kind === "clip") { clips.set(b.id, f); continue; }
    try {
      const small = path.join(dir, `vimg${k++}.jpg`);
      await ffRun(["-i", f, "-vf", "scale='if(gt(iw,ih),min(1100,iw),-2)':'if(gt(iw,ih),-2,min(1100,ih))':flags=lanczos", "-frames:v", "1", "-q:v", "3", small]);
      imgs.set(b.id, await NC.loadImage(small));
    } catch { b.url = undefined; }
  }
  let world: any = null;
  if (v.map && v.place) {
    try { const list = JSON.parse(fs.readFileSync(path.join(o.PUB, "viral", "world-110m.json"), "utf8")); world = buildWorld(list, (NC as any).Path2D); } catch { world = null; }
  }
  // satellite map card: same stitched Esri levels as the preview; any problem → the vector map
  let sat: ViralEnv["sat"] = null;
  if (v.map && v.place && o.MEDIA && v.beats[0]?.layout === "map") {
    try {
      const info = await Promise.race([satMap(o.MEDIA, v.place), new Promise<null>((r) => setTimeout(() => r(null), 45000))]);
      if (info) sat = { kind: info.kind, attribution: info.attribution, levels: await Promise.all(info.levels.map(async (l) => ({ z: l.z, cx: l.cx, cy: l.cy, img: await NC.loadImage(l.file) }))) };
    } catch { sat = null; }
  }
  const env: ViralEnv = { mode: "server", FONT: o.FONT, media: (b) => imgs.get(b.id) || null, size: (el) => [el?.width || 0, el?.height || 0], world, sat };
  const d: ViralDrawData = { viral: v, segments: o.segments.map((s) => ({ start: s.start, end: s.end, kind: s.kind || "body", text: s.text, words: s.words })), style: { accent: o.accent } };

  // rounded masks (white = visible) for the anchor windows and the split-panel clip
  const mask = (w: number, h: number, r: number, name: string) => {
    const c = NC.createCanvas(w, h), x = c.getContext("2d"); x.fillStyle = "#000"; x.fillRect(0, 0, w, h);
    x.fillStyle = "#fff"; x.beginPath(); x.roundRect(0, 0, w, h, r); x.fill();
    const f = path.join(dir, name); fs.writeFileSync(f, c.toBuffer("image/png")); return f;
  };
  const pipMask = mask(PIP.w, PIP.h, 16, "vmask-pip.png"), splitMask = mask(SPLIT.lw, SPLIT.h, 14, "vmask-split.png");
  const has = (b: ViralBeat) => !!b.url && (imgs.has(b.id) || clips.has(b.id));

  const layer = async (t0: number, n: number, out: string, draw: (ctx: any, t: number) => void) => {
    const c = NC.createCanvas(W, H), x: any = c.getContext("2d");
    await o.rawAlphaClip(out, W, H, n, (f) => {
      x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.clearRect(0, 0, W, H);
      draw(x, t0 + f / FPS);
      return (c as any).data() as Buffer;
    });
    return out;
  };
  return {
    beats: v.beats,
    clipOf: (b) => (isClosing(v, v.beats.indexOf(b)) ? "" : clips.get(b.id) || ""),
    splitMask,
    anchorWin: (b) => {
      if (!has(b) || isClosing(v, v.beats.indexOf(b))) return null;
      if (b.layout === "pip") return { sx: PIP.src.x, sy: PIP.src.y, sw: PIP.src.w, sh: PIP.src.h, dx: PIP.x, dy: PIP.y, dw: PIP.w, dh: PIP.h, mask: pipMask };
      if (b.layout === "split") return { sx: SPLIT.src.x, sy: SPLIT.src.y, sw: SPLIT.src.w, sh: SPLIT.src.h, dx: SPLIT.rx, dy: SPLIT.y, dw: SPLIT.lw, dh: SPLIT.h, mask: splitMask };
      return null;
    },
    under: async (t0, n, out, bi) => {
      const b = isClosing(v, bi) ? undefined : v.beats[bi], end = t0 + n / FPS;
      const needs = !!b && (b.layout === "map" ? !!v.place : (CARD_LAYOUTS as string[]).includes(b.layout) || ((b.layout === "full" || b.layout === "pip" || b.layout === "split") && has(b)));
      const loopTail = !!v.loop && o.total > 4 && end > o.total - 1.0 && !!v.beats[0] && v.beats[0].layout !== "studio";
      if (!needs && !loopTail) return null;
      return layer(t0, n, out, (x, t) => { drawViralStage(x, { W, H, t, total: o.total, d, env }); });
    },
    top: async (t0, n, out) => {
      if (!(v.progress || v.pops || v.poll || v.beats.some((b) => (b.layout === "pip" || b.layout === "split" || b.layout === "full") && b.url))) return null;
      return layer(t0, n, out, (x, t) => { drawViralTop(x, { W, H, t, total: o.total, d, env, safeTop: o.safeTop }); });
    },
    sfx: (total, out) => {
      const cuts = cutTimes(v); if (!cuts.length) return "";
      const sr = 32000, N = Math.ceil(sr * total), buf = new Float32Array(N);
      for (const c of cuts) {
        const at = Math.round(c.t * sr);
        if (c.kind === "whoosh") {
          // band-passed noise sweeping 350 → 3200 Hz, swelling in and fading out (same shape as the phone's)
          const len = 0.42, n = Math.ceil(sr * len); let z1 = 0, z2 = 0;
          for (let i = 0; i < n && at + i < N; i++) {
            const tt = i / sr, f = 350 * Math.pow(3200 / 350, Math.min(1, tt / (len * 0.7))), q = 1.2;
            const w0 = 2 * Math.PI * f / sr, alpha = Math.sin(w0) / (2 * q), a0 = 1 + alpha;
            const b0 = alpha / a0, a1 = -2 * Math.cos(w0) / a0, a2 = (1 - alpha) / a0;
            const xin = Math.random() * 2 - 1, y = b0 * xin + z1; z1 = -a1 * y + z2; z2 = -b0 * xin - a2 * y;
            const g = tt < 0.12 ? 0.0001 * Math.pow(0.22 / 0.0001, tt / 0.12) : 0.22 * Math.pow(0.0001 / 0.22, (tt - 0.12) / (len - 0.12));
            buf[at + i] += y * g;
          }
        } else {
          [880, 1320].forEach((fq, j) => {
            const s0 = at + Math.round(j * 0.06 * sr), n = Math.ceil(0.25 * sr);
            for (let i = 0; i < n && s0 + i < N; i++) {
              const tt = i / sr, g = tt < 0.015 ? 0.0001 * Math.pow(0.09 / 0.0001, tt / 0.015) : 0.09 * Math.pow(0.0001 / 0.09, Math.min(1, (tt - 0.015) / 0.205));
              buf[s0 + i] += Math.sin(2 * Math.PI * fq * tt) * g;
            }
          });
        }
      }
      const data = Buffer.alloc(44 + N * 2);
      data.write("RIFF", 0); data.writeUInt32LE(36 + N * 2, 4); data.write("WAVE", 8); data.write("fmt ", 12); data.writeUInt32LE(16, 16);
      data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(sr, 24); data.writeUInt32LE(sr * 2, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34);
      data.write("data", 36); data.writeUInt32LE(N * 2, 40);
      for (let i = 0; i < N; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, buf[i])) * 0x7fff), 44 + i * 2);
      fs.writeFileSync(out, data); return out;
    },
  };
}
