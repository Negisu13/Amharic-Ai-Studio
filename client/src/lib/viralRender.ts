// Creative Viral Director — drawing layer for the Amharic page (phase 1). Everything here is drawn into the existing
// 720×1280 layout (the locked studio scales it ×1.5); with no plan (d.viral off/empty) nothing is drawn at all.
import { useEffect, useRef, useState } from "react";
import { media, postJSON } from "@/lib/studio";
import { hasFigure, cutTimes, type ViralSettings } from "@shared/viralPlan";
import { drawViralStage as sharedStage, drawViralTop as sharedTop, buildWorld, viralOn, beatIndexAt, type ViralEnv, type WorldShape } from "@shared/viralDraw";
export { viralOn, beatIndexAt };

type Seg = { start: number; end: number; kind: string; text: string; words?: [number, number][] };
type D = { viral?: ViralSettings; segments: Seg[]; style: { accent?: string } };
export type ViralAssets = { img: Map<string, HTMLImageElement>; vid: Map<string, HTMLVideoElement>; world: WorldShape[] | null; sat?: ViralEnv["sat"]; satKey?: string };
/** satellite levels for a place (server stitches + caches Esri tiles); null = keep the vector map */
const satP = new Map<string, Promise<ViralEnv["sat"]>>();
function loadSat(pl: { name?: string; country?: string; lat: number; lon: number }): Promise<ViralEnv["sat"]> {
  const k = `${pl.lat.toFixed(4)},${pl.lon.toFixed(4)}|${pl.name || ""}|${pl.country || ""}`;
  if (!satP.has(k)) satP.set(k, (async () => {
    try {
      const r = await postJSON<{ kind: "city" | "country"; attribution: string; levels: { z: number; url: string; cx: number; cy: number }[] }>("/api/viral/satmap", pl);
      const levels = await Promise.all(r.levels.map((l) => new Promise<{ z: number; cx: number; cy: number; img: HTMLImageElement }>((ok, bad) => {
        const im = new Image(); im.crossOrigin = "anonymous"; im.onload = () => ok({ z: l.z, cx: l.cx, cy: l.cy, img: im }); im.onerror = bad; im.src = media(l.url);
      })));
      return { kind: r.kind, attribution: r.attribution, levels };
    } catch { satP.delete(k); return null; }
  })());
  return satP.get(k)!;
}


// ---------------------------------------------------------------- assets (images, clips, world map)
let worldP: Promise<WorldShape[] | null> | null = null;
function loadWorld() {
  return (worldP ||= fetch("./viral/world-110m.json").then((r) => r.json()).then((list: WorldShape[]) => buildWorld(list, Path2D)).catch(() => { worldP = null; return null; }));
}
/** Loads every picture / clip the plan uses (same-origin /api/media files, so the canvas stays exportable). */
export function useViralAssets(d: D): React.MutableRefObject<ViralAssets> {
  const ref = useRef<ViralAssets>({ img: new Map(), vid: new Map(), world: null, sat: null });
  const [, bump] = useState(0);
  const urls = (d.viral?.on ? d.viral.beats : []).map((b) => (b.url ? `${b.kind === "clip" ? "v" : "i"}|${b.url}` : "")).filter(Boolean);
  const pl = d.viral?.on && d.viral.map ? d.viral.place : null;
  const key = urls.join(",") + (d.viral?.on && d.viral.map ? "|map" : "") + (pl ? `|${pl.lat},${pl.lon},${pl.name || ""},${pl.country || ""}` : "");
  useEffect(() => {
    const A = ref.current;
    for (const u of urls) {
      const [k, url] = [u[0], u.slice(2)];
      if (k === "i" && !A.img.has(url)) { const im = new Image(); im.crossOrigin = "anonymous"; im.onload = () => bump((x) => x + 1); im.src = media(url); A.img.set(url, im); }
      if (k === "v" && !A.vid.has(url)) { const v = document.createElement("video"); v.crossOrigin = "anonymous"; v.muted = true; v.loop = true; v.playsInline = true; v.preload = "auto"; v.oncanplay = () => bump((x) => x + 1); v.src = media(url); A.vid.set(url, v); }
    }
    if (d.viral?.on && d.viral.map && !A.world) void loadWorld().then((w) => { A.world = w; bump((x) => x + 1); });
    if (pl && Number.isFinite(pl.lat) && Number.isFinite(pl.lon)) {
      const sk = `${pl.lat},${pl.lon},${pl.name || ""},${pl.country || ""}`;
      if (A.satKey !== sk) { A.satKey = sk; A.sat = null; void loadSat(pl).then((s) => { if (A.satKey === sk) { A.sat = s; bump((x) => x + 1); } }); }
    }
  }, [key]);
  return ref;
}
/** The clip on screen at time t (fast export seeks it to `local` before drawing the frame). */
export function viralVideoAt(d: D, t: number, A: ViralAssets): { el: HTMLVideoElement; local: number } | null {
  if (!viralOn(d)) return null;
  const v = d.viral!, i = beatIndexAt(v, t), b = v.beats[i];
  if (!b || b.off || b.kind !== "clip" || !b.url || b.layout === "studio") return null;
  const el = A.vid.get(b.url); return el ? { el, local: t - b.start } : null;
}

// ---------------------------------------------------------------- drawing: the shared module (same pixels as the server export)
const anchorCopy = typeof document !== "undefined" ? document.createElement("canvas") : (null as any as HTMLCanvasElement);
function syncClip(el: HTMLVideoElement, local: number, playing: boolean, exporting: boolean) {
  if (exporting) return;
  const dur = el.duration > 0 ? el.duration : 0, want = dur ? local % dur : local;
  if (playing) { if (el.paused) void el.play().catch(() => {}); if (Math.abs(el.currentTime - want) > 0.35) el.currentTime = want; }
  else { if (!el.paused) el.pause(); if (Math.abs(el.currentTime - want) > 0.1) el.currentTime = want; }
}
export type StageOpts = { W: number; H: number; t: number; total: number; d: D; SC: number; A: ViralAssets; FONT: string; playing: boolean; exporting: boolean };
function envOf(ctx: CanvasRenderingContext2D, o: StageOpts): ViralEnv {
  const A = o.A;
  return {
    mode: "client", FONT: o.FONT, world: A.world, sat: A.sat || null,
    media: (b) => {
      if (!b.url) return null;
      if (b.kind === "clip") { const el = A.vid.get(b.url); if (!el) return null; syncClip(el, o.t - b.start, o.playing, o.exporting); return el.readyState >= 2 ? el : null; }
      const im = A.img.get(b.url); return im && im.complete && im.naturalWidth > 0 ? im : null;
    },
    size: (el) => (el instanceof HTMLVideoElement ? [el.videoWidth, el.videoHeight] : [el.naturalWidth, el.naturalHeight]),
    grabAnchor: (sx, sy, sw, sh) => {
      const SC = o.SC; anchorCopy.width = Math.round(sw * SC); anchorCopy.height = Math.round(sh * SC);
      anchorCopy.getContext("2d")!.drawImage(ctx.canvas, sx * SC, sy * SC, sw * SC, sh * SC, 0, 0, anchorCopy.width, anchorCopy.height);
      return anchorCopy;
    },
  };
}
export function drawViralStage(ctx: CanvasRenderingContext2D, o: StageOpts): boolean {
  return sharedStage(ctx, { W: o.W, H: o.H, t: o.t, total: o.total, d: o.d, env: envOf(ctx, o) });
}
export function drawViralTop(ctx: CanvasRenderingContext2D, o: StageOpts & { safeTop: number }) {
  sharedTop(ctx, { W: o.W, H: o.H, t: o.t, total: o.total, d: o.d, env: envOf(ctx, o), safeTop: o.safeTop });
}

// ---------------------------------------------------------------- micro-SFX (synthesised here: original, no licence)
function synth(ac: BaseAudioContext, out: AudioNode, at: number, kind: "whoosh" | "pulse", vol = 1) {
  if (kind === "whoosh") {
    const len = 0.42, n = Math.ceil(ac.sampleRate * len), buf = ac.createBuffer(1, n, ac.sampleRate), ch = buf.getChannelData(0);
    for (let k = 0; k < n; k++) ch[k] = Math.random() * 2 - 1;
    const src = ac.createBufferSource(); src.buffer = buf;
    const bp = ac.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(350, at); bp.frequency.exponentialRampToValueAtTime(3200, at + len * 0.7);
    const g = ac.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.22 * vol, at + 0.12); g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    src.connect(bp); bp.connect(g); g.connect(out); src.start(at); src.stop(at + len + 0.05);
  } else {
    [880, 1320].forEach((f, j) => { const o = ac.createOscillator(); o.type = "sine"; o.frequency.value = f; const g = ac.createGain();
      g.gain.setValueAtTime(0.0001, at + j * 0.06); g.gain.exponentialRampToValueAtTime(0.09 * vol, at + j * 0.06 + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, at + j * 0.06 + 0.22);
      o.connect(g); g.connect(out); o.start(at + j * 0.06); o.stop(at + j * 0.06 + 0.25); });
  }
}
/** live preview: play the cut sound now */
export function playSfx(ac: AudioContext, outs: AudioNode[], kind: "whoosh" | "pulse") { const g = ac.createGain(); outs.forEach((o) => g.connect(o)); synth(ac, g, ac.currentTime + 0.01, kind); }
/** export: one WAV with the music (optional) and the cut sounds, mixed — sent to the server as the music bed */
export async function sfxBed(v: ViralSettings | undefined, total: number, music: { wav?: Blob; url?: string; gain: number } | null): Promise<Blob | null> {
  const cuts = cutTimes(v); if (!cuts.length || !(total > 0)) return null;
  const sr = 32000, ac = new OfflineAudioContext(1, Math.ceil(sr * total), sr);
  if (music) {
    try {
      const ab = music.wav ? await music.wav.arrayBuffer() : await (await fetch(media(music.url!))).arrayBuffer();
      const buf = await ac.decodeAudioData(ab); const src = ac.createBufferSource(); src.buffer = buf; src.loop = true;
      const g = ac.createGain(); g.gain.value = music.gain; src.connect(g); g.connect(ac.destination); src.start(0);
    } catch { /* music could not be read: sounds only */ }
  }
  for (const c of cuts) synth(ac, ac.destination, c.t, c.kind);
  const out = await ac.startRendering(), ch = out.getChannelData(0);
  const dv = new DataView(new ArrayBuffer(44 + ch.length * 2));
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); dv.setUint32(4, 36 + ch.length * 2, true); w(8, "WAVE"); w(12, "fmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, "data"); dv.setUint32(40, ch.length * 2, true);
  for (let i = 0; i < ch.length; i++) dv.setInt16(44 + i * 2, Math.max(-1, Math.min(1, ch[i])) * 0x7fff, true);
  return new Blob([dv.buffer], { type: "audio/wav" });
}
export { hasFigure, cutTimes };
