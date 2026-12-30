import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { Avatar, ProjectData, Clip } from "@/lib/studio";
import { isPersonClip } from "@/lib/studio";
import { usePresenterAssets, useDeskAssets, drawStudioPeople, pickShot, applyShot, applyLighting, LIGHTING, FRONT_Y, type SceneLayout, type Pose, type Shot } from "./studioScene";
import { deskOf, overlayOf, catOf, bi, textPieces, i18nOk, hookSecsOf, introOf, INTRO_DUR, STUDIO_HOLD, sponsorOf, shotCycle, keyPhrase, keyFact, type ShotKind } from "@/lib/studio";
import { API_BASE } from "@/lib/queryClient";
import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import { STUDIO3D, drawStudioScreens, deskTransform } from "@shared/studioScreens";
import { drawDeskProps } from "@shared/deskProps";
import { useBumper } from "./BumperPlayer";
import { useViralAssets, viralOn, drawViralStage, drawViralTop, viralVideoAt, cutTimes, playSfx, sfxBed } from "@/lib/viralRender";
import { drawMediaBadge, MEDIA_BADGE_Y } from "@shared/viralDraw";
import { mediaLabelOf } from "@shared/viralPlan";
import { drawBroadcast, drawNameBar, drawIntro, tickerHeads, tickerLabelOf, stackGeom, safeTop, SAFE_LIFT, type Weather } from "./broadcast";
import { presenterId, anchorViewOf, anchorName, DEFAULT_A, DEFAULT_B, media, canvasUrl, defaultAvatar, defaultAvatarB, backdropUrl, stockUrl, defaultBackdrop, LIVE_STUDIO_URL, MIZAN_LOGO_URL, STUDIO_VIDEO, isLockedStudio, stripSource, LIVE_SEATS, PHOTO_DESKS, photoDeskName } from "@/lib/studio";

export type FastRender = { video: Blob; audioUrl: string; music: { url?: string; wav?: Blob; gain: number } | null; ad: { at: number; len: number; url?: string } | null };
export type PreviewHandle = { play: () => Promise<void>; stop: () => void; record: (onProgress?: (p: number) => void) => Promise<{ blob: Blob; ext: string }>;
  /** frames drawn and H.264-encoded as fast as the device can (no real-time recording); null = not supported here → use record() */
  renderFast: (onProgress: (p: number, stage?: string) => void, cancelled: () => boolean) => Promise<FastRender | null> };

const W = 720, H = 1280;
const fontOf = (f?: string) => `"${f || "Noto Sans Ethiopic"}", "Noto Sans Ethiopic", "Inter", sans-serif`;

function useImage(src: string | undefined) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!src) { setImg(null); return; }
    let dead = false;
    const i = new Image();
    i.crossOrigin = "anonymous";
    i.onload = () => { if (!dead) setImg(i); };
    i.onerror = () => {
      // fallback: same-file relative path without CORS (preview still shows the person)
      const j = new Image();
      j.onload = () => { if (!dead) setImg(j); };
      j.onerror = () => { if (!dead) setImg(null); };
      j.src = src.startsWith("/api/") ? media(src) : src;
    };
    i.src = canvasUrl(src);
    return () => { dead = true; };
  }, [src]);
  return img;
}
function useSilentVideo(src: string | undefined) {
  const [v, setV] = useState<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (!src) { setV(null); return; }
    const el = document.createElement("video");
    el.crossOrigin = "anonymous"; el.muted = true; el.playsInline = true; el.preload = "auto";
    el.src = media(src);
    const ok = () => setV(el);
    el.addEventListener("loadeddata", ok, { once: true });
    el.load();
    return () => { el.pause(); el.removeAttribute("src"); el.load(); setV(null); };
  }, [src]);
  return v;
}
/** Keep a talking-head clip on the narration clock (t seconds). */
function syncVideo(v: HTMLVideoElement, t: number, playing: boolean) {
  const target = Math.max(0, Math.min((v.duration || 0) - 0.05, t));
  if (!playing) { if (!v.paused) v.pause(); if (Math.abs(v.currentTime - target) > 0.04) v.currentTime = target; return; }
  if (Math.abs(v.currentTime - target) > 0.25) v.currentTime = target;
  if (v.paused && t < (v.duration || 0)) v.play().catch(() => {});
}

function useImages(srcs: string[] | undefined) {
  const [imgs, setImgs] = useState<(HTMLImageElement | null)[]>([]);
  const key = (srcs || []).join("|");
  useEffect(() => {
    const list = srcs || [];
    const out: (HTMLImageElement | null)[] = list.map(() => null);
    setImgs([...out]);
    list.forEach((s, k) => {
      if (!s) return;
      const i = new Image(); i.crossOrigin = "anonymous";
      i.onload = () => { out[k] = i; setImgs([...out]); };
      i.src = media(s);
    });
  }, [key]);
  return imgs;
}

/** Lighten (amt>0) or darken (amt<0) a hex colour. */
function shade(hex: string, amt: number) {
  const m = hex.replace("#", "");
  const n = parseInt(m.length === 3 ? m.split("").map((c) => c + c).join("") : m, 16);
  const f = (c: number) => Math.round(amt > 0 ? c + (255 - c) * amt : c * (1 + amt));
  const r = f((n >> 16) & 255), g = f((n >> 8) & 255), b = f(n & 255);
  return `rgb(${r},${g},${b})`;
}
type Drawable = HTMLImageElement | HTMLVideoElement;
function dims(m: Drawable) { return m instanceof HTMLVideoElement ? [m.videoWidth, m.videoHeight] : [m.width, m.height]; }
function cover(ctx: CanvasRenderingContext2D, img: Drawable, x: number, y: number, w: number, h: number, zoom = 1, dx = 0) {
  const [mw, mh] = dims(img); if (!mw || !mh) return;
  const r = Math.max(w / mw, h / mh) * zoom;
  const iw = mw * r, ih = mh * r;
  ctx.drawImage(img, x + (w - iw) / 2 + dx, y + (h - ih) / 2, iw, ih);
}

// soft, blurred copy of a backdrop (tiny canvas scaled up) used to fill the frame around a zoomed-out studio
const softCache = new WeakMap<object, HTMLCanvasElement>();
function soft(img: Drawable): HTMLCanvasElement | null {
  if (img instanceof HTMLVideoElement) return null;
  let c = softCache.get(img); if (c) return c;
  const [mw, mh] = dims(img); if (!mw || !mh) return null;
  c = document.createElement("canvas"); c.width = 36; c.height = Math.max(8, Math.round((36 * mh) / mw));
  const x = c.getContext("2d")!; x.drawImage(img, 0, 0, c.width, c.height);
  softCache.set(img, c); return c;
}
/** Draw a backdrop with the chosen framing. Wide fits the whole studio (a 16:9 set keeps its sign, desk and cameras
 *  instead of losing both sides), medium is in between, close fills the frame tightly. Gaps get a soft blurred fill. */
function frameBg(ctx: CanvasRenderingContext2D, img: Drawable, framing: string, W: number, H: number, zoom = 1) {
  const [mw, mh] = dims(img); if (!mw || !mh) return;
  const cs = Math.max(W / mw, H / mh), ct = Math.min(W / mw, H / mh);
  const s = (framing === "contain" ? ct : framing === "wide" ? Math.min(ct, cs * 0.82) : framing === "close" ? cs * 1.18 : Math.max(Math.sqrt(ct * cs), Math.min(cs, ct * 1.9))) * zoom;
  if (s < cs * 0.999) {
    const sf = soft(img);
    if (sf) { ctx.save(); ctx.imageSmoothingQuality = "high"; cover(ctx, sf as any, 0, 0, W, H, 1.1); ctx.restore(); } else { ctx.fillStyle = "#06090f"; ctx.fillRect(0, 0, W, H); }
    ctx.fillStyle = "rgba(0,0,0,0.45)"; ctx.fillRect(0, 0, W, H);
  }
  const iw = mw * s, ih = mh * s;
  const c = H * 0.42 - ih / 2;
  const y = ih >= H ? Math.min(0, Math.max(H - ih, c)) : Math.max(0, Math.min(H - ih, c));
  ctx.drawImage(img, (W - iw) / 2, y, iw, ih);
  if (s < cs * 0.999) { // soft edge where the studio meets the fill
    ctx.save(); ctx.strokeStyle = "rgba(0,0,0,0.35)"; ctx.lineWidth = 6; ctx.strokeRect((W - iw) / 2, y, iw, ih); ctx.restore();
  }
}

/** Camera on the 16:9 live studio photo: z=1 is the "medium" fit (both anchors, emblem and desk in frame);
 *  (fx, fy) is the point of the photo (0..1) the camera looks at. Gaps above/below get a soft fill. */
type LiveView = { z: number; fx: number; fy: number };
function liveView(ctx: CanvasRenderingContext2D, img: Drawable, v: LiveView, W: number, H: number) {
  const [mw, mh] = dims(img); if (!mw || !mh) return { x: 0, y: 0, k: 1 };
  const cs = Math.max(W / mw, H / mh), ct = Math.min(W / mw, H / mh);
  const k = Math.min(cs * 1.6, Math.sqrt(ct * cs) * v.z);
  const iw = mw * k, ih = mh * k;
  let x = W / 2 - v.fx * iw, y = H * 0.42 - v.fy * ih;
  x = iw >= W ? Math.min(0, Math.max(W - iw, x)) : (W - iw) / 2;
  y = ih >= H ? Math.min(0, Math.max(H - ih, y)) : Math.max(0, Math.min(H - ih, y));
  if (ih < H || iw < W) {
    const sf = soft(img);
    if (sf) cover(ctx, sf as any, 0, 0, W, H, 1.1); else { ctx.fillStyle = "#06090f"; ctx.fillRect(0, 0, W, H); }
    ctx.fillStyle = "rgba(0,0,0,0.45)"; ctx.fillRect(0, 0, W, H);
  }
  ctx.drawImage(img, x, y, iw, ih);
  return { x, y, k };
}
const lerpV = (a: LiveView, b: LiveView, e: number): LiveView => ({ z: a.z + (b.z - a.z) * e, fx: a.fx + (b.fx - a.fx) * e, fy: a.fy + (b.fy - a.fy) * e });
const ease = (x: number) => { const k = Math.max(0, Math.min(1, x)); return k * k * (3 - 2 * k); };

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number) {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const test = cur ? cur + " " + w : w;
    if (ctx.measureText(test).width > maxW && cur) { lines.push(cur); cur = w; } else cur = test;
  }
  if (cur) lines.push(cur);
  return lines;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

/** Cartoon presenter, animated by audio level (mouth) and time (blink, sway). Not photoreal lip-sync. */
function drawAvatar(ctx: CanvasRenderingContext2D, a: Avatar, cx: number, cy: number, r: number, t: number, level: number, talking: boolean) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
  const g = ctx.createLinearGradient(0, cy - r, 0, cy + r);
  g.addColorStop(0, "#f3e7cf"); g.addColorStop(1, "#d9c49a");
  ctx.fillStyle = g; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  const sway = Math.sin(t * 1.3) * r * 0.02;
  const hx = cx + sway, hy = cy - r * 0.12, hr = r * 0.42;
  // shoulders
  ctx.fillStyle = a.shirt; ctx.beginPath(); ctx.ellipse(cx, cy + r * 0.95, r * 0.85, r * 0.55, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = a.skin; ctx.fillRect(hx - hr * 0.28, hy + hr * 0.7, hr * 0.56, hr * 0.55);
  // hair back
  ctx.fillStyle = a.hair;
  if (a.style === "long") { ctx.beginPath(); ctx.ellipse(hx, hy + hr * 0.35, hr * 1.12, hr * 1.25, 0, 0, Math.PI * 2); ctx.fill(); }
  // head
  ctx.fillStyle = a.skin; ctx.beginPath(); ctx.ellipse(hx, hy, hr * 0.86, hr, 0, 0, Math.PI * 2); ctx.fill();
  // hair top
  ctx.fillStyle = a.hair;
  if (a.style === "wrap") {
    ctx.beginPath(); ctx.ellipse(hx, hy - hr * 0.62, hr * 0.98, hr * 0.62, 0, Math.PI, 0); ctx.fill();
    ctx.fillStyle = "#E0B53A"; ctx.fillRect(hx - hr * 0.95, hy - hr * 0.68, hr * 1.9, hr * 0.14);
  } else {
    ctx.beginPath(); ctx.ellipse(hx, hy - hr * 0.55, hr * 0.92, hr * 0.55, 0, Math.PI, 0); ctx.fill();
  }
  // eyes with blink
  const blink = (t % 3.7) < 0.12 ? 0.1 : 1;
  ctx.fillStyle = "#fff";
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.ellipse(hx + s * hr * 0.33, hy - hr * 0.05, hr * 0.15, hr * 0.11 * blink, 0, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = "#1a1a1a";
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.ellipse(hx + s * hr * 0.33, hy - hr * 0.05, hr * 0.07, hr * 0.07 * blink, 0, 0, Math.PI * 2); ctx.fill(); }
  // brows
  ctx.strokeStyle = a.hair; ctx.lineWidth = hr * 0.06; ctx.lineCap = "round";
  const lift = talking ? level * hr * 0.12 : 0;
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(hx + s * hr * 0.2, hy - hr * 0.25 - lift); ctx.lineTo(hx + s * hr * 0.46, hy - hr * 0.28 - lift); ctx.stroke(); }
  // mouth driven by audio amplitude
  const open = talking ? Math.min(1, level * 3.2) : 0;
  ctx.fillStyle = "#5a1f1a";
  ctx.beginPath(); ctx.ellipse(hx, hy + hr * 0.45, hr * (0.2 + open * 0.06), hr * (0.035 + open * 0.2), 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

type MusicNodes = { gain: GainNode; stop: () => void; scale: number };
function startMusic(ac: AudioContext, out: AudioNode[], style: string, volume: number): MusicNodes {
  const gain = ac.createGain(); gain.gain.value = volume * 0.25;
  out.forEach((o) => gain.connect(o));
  const prog = [[220, 261.63, 329.63], [174.61, 220, 261.63], [196, 246.94, 293.66], [164.81, 207.65, 246.94]];
  const oscs = prog[0].map((f) => { const o = ac.createOscillator(); o.type = style === "news" ? "triangle" : "sine"; o.frequency.value = f; const g = ac.createGain(); g.gain.value = 0.22; o.connect(g); g.connect(gain); o.start(); return o; });
  let step = 0;
  const chord = setInterval(() => { step++; const c = prog[step % prog.length]; oscs.forEach((o, i) => o.frequency.setTargetAtTime(c[i], ac.currentTime, 0.3)); }, style === "calm" ? 4000 : 2000);
  let beat: any = null;
  if (style !== "calm") {
    const period = style === "news" ? 250 : 500;
    let k = 0;
    beat = setInterval(() => {
      const t0 = ac.currentTime; k++;
      const o = ac.createOscillator(); const g = ac.createGain();
      if (style === "upbeat") { o.frequency.setValueAtTime(120, t0); o.frequency.exponentialRampToValueAtTime(45, t0 + 0.15); g.gain.setValueAtTime(0.9, t0); }
      else { o.type = "square"; o.frequency.value = k % 4 === 0 ? 880 : 660; g.gain.setValueAtTime(0.08, t0); }
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.18);
      o.connect(g); g.connect(gain); o.start(t0); o.stop(t0 + 0.2);
    }, period);
  }
  return { gain, scale: 0.25, stop: () => { clearInterval(chord); if (beat) clearInterval(beat); oscs.forEach((o) => { try { o.stop(); } catch {} }); gain.disconnect(); } };
}

/** The built-in music styles rendered off-line (same chords and beat as startMusic) → mono 22 kHz WAV for the fast export. */
async function musicWav(style: string, volume: number, secs: number): Promise<Blob> {
  const sr = 22050, ac = new OfflineAudioContext(1, Math.ceil(sr * secs), sr);
  const gain = ac.createGain(); gain.gain.value = volume * 0.25; gain.connect(ac.destination);
  const prog = [[220, 261.63, 329.63], [174.61, 220, 261.63], [196, 246.94, 293.66], [164.81, 207.65, 246.94]];
  const step = style === "calm" ? 4 : 2;
  prog[0].forEach((f0, i) => {
    const o = ac.createOscillator(); o.type = style === "news" ? "triangle" : "sine"; o.frequency.value = f0;
    for (let k = 1, t = step; t < secs; k++, t += step) o.frequency.setTargetAtTime(prog[k % prog.length][i], t, 0.3);
    const g = ac.createGain(); g.gain.value = 0.22; o.connect(g); g.connect(gain); o.start(0);
  });
  if (style !== "calm") {
    const period = style === "news" ? 0.25 : 0.5;
    for (let k = 1, t0 = period; t0 < secs; k++, t0 += period) {
      const o = ac.createOscillator(), g = ac.createGain();
      if (style === "upbeat") { o.frequency.setValueAtTime(120, t0); o.frequency.exponentialRampToValueAtTime(45, t0 + 0.15); g.gain.setValueAtTime(0.9, t0); }
      else { o.type = "square"; o.frequency.value = k % 4 === 0 ? 880 : 660; g.gain.setValueAtTime(0.08, t0); }
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.18);
      o.connect(g); g.connect(gain); o.start(t0); o.stop(t0 + 0.2);
    }
  }
  const buf = (await ac.startRendering()).getChannelData(0);
  const out = new DataView(new ArrayBuffer(44 + buf.length * 2));
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); out.setUint32(4, 36 + buf.length * 2, true); w(8, "WAVE"); w(12, "fmt "); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, sr, true); out.setUint32(28, sr * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true); w(36, "data"); out.setUint32(40, buf.length * 2, true);
  for (let i = 0; i < buf.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, buf[i])) * 0x7fff, true);
  return new Blob([out.buffer], { type: "audio/wav" });
}

/** Own / AI-generated track (looped), routed like the synthesized music so it is also recorded. */
function startCustomMusic(ac: AudioContext, out: AudioNode[], url: string, volume: number): MusicNodes {
  const gain = ac.createGain(); gain.gain.value = volume * 0.8;
  out.forEach((o) => gain.connect(o));
  let src: AudioBufferSourceNode | null = null, dead = false;
  fetch(media(url)).then((r) => r.arrayBuffer()).then((b) => ac.decodeAudioData(b)).then((buf) => {
    if (dead) return;
    src = ac.createBufferSource(); src.buffer = buf; src.loop = true; src.connect(gain); src.start();
  }).catch(() => {});
  return { gain, scale: 0.8, stop: () => { dead = true; try { src?.stop(); } catch {} gain.disconnect(); } };
}

export const Preview = forwardRef<PreviewHandle, { data: ProjectData }>(({ data }, ref) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const studioVid = useRef<HTMLVideoElement>(null); // LOCKED 9:16 studio film (drawn exactly as delivered)
  const actx = useRef<AudioContext | null>(null);
  const analyser = useRef<AnalyserNode | null>(null);
  const offVoice = useRef<{ voice: number; level: number } | null>(null);
  const voiceAn = useRef<AnalyserNode | null>(null);
  const env = useRef({ peak: 0.08, v: 0 });
  const [weather, setWeather] = useState<Weather | null>(null);
  useEffect(() => { fetch(`${API_BASE}/api/weather`).then((r) => r.json()).then((w) => w?.cities && setWeather(w)).catch(() => {}); }, []);
  const dest = useRef<MediaStreamAudioDestinationNode | null>(null);
  const srcBound = useRef(false);
  // source-video sound bites: narration pauses, the clip plays with its own sound, then the studio resumes
  const inset = useRef<{ v: HTMLVideoElement; startedAt: number; len: number; clip?: Clip } | null>(null);
  const insetOut = useRef<number>(0); // when a host / guest cut-away ended (for the wipe back to the anchor)
  const doneClips = useRef<Set<number>>(new Set());
  const clipEls = useRef<Map<string, HTMLVideoElement>>(new Map());
  // mid-roll commercial break: narration pauses, the sponsor ad plays for a few seconds, then the broadcast resumes
  const adBreak = useRef<{ startedAt: number; len: number; t: number; v: HTMLVideoElement | null } | null>(null);
  const adDone = useRef(false);
  const music = useRef<MusicNodes | null>(null);
  const raf = useRef(0);
  const clock = useRef<{ start: number; running: boolean }>({ start: 0, running: false });
  const [playing, setPlaying] = useState(false);
  const vAssets = useViralAssets(data); const sfxClock = useRef(0);
  const bg = useImage(backdropUrl(data));
  const pm = data.presenterMode || "auto";
  const wantsStock = pm === "real" || (pm === "auto" && data.studio !== "solo");
  const presenter = useImage(data.presenterUrl || (wantsStock ? stockUrl(data.stockA || DEFAULT_A) : ""));
  const presenterB = useImage(data.presenterBUrl || (wantsStock || pm === "photo" ? stockUrl(data.stockB || DEFAULT_B) : ""));
  const view = anchorViewOf(data);
  // seated in the 3-D studio only in "scene" view; "wave" (photo cards + voice wave) and "ai" (talking video) use the cards
  const integ = (pm === "real" || (pm === "auto" && data.studio !== "solo")) && !data.presenterUrl && !data.presenterVideoUrl && view === "scene";
  const sA = usePresenterAssets(integ ? presenterId(data.stockA) || DEFAULT_A : undefined);
  const sB = usePresenterAssets(integ && data.studio === "panel" ? presenterId(data.stockB) || DEFAULT_B : undefined);
  // "እውነተኛ AI ቪዲዮ": lip-synced talking-head clips (Hedra) for the current voice track, drawn inside the anchor cards
  const avOk = view === "ai" && !!data.avatarVideos && data.avatarVideos.key === data.audioUrl;
  // the creator's own camera take (video teleprompter) wins over the AI clip for anchor A
  const vidA = useSilentVideo(data.presenterVideoUrl || (avOk ? data.avatarVideos!.A : undefined));
  const vidB = useSilentVideo(avOk && data.studio === "panel" ? data.avatarVideos!.B : undefined);
  const desk = useDeskAssets(integ ? deskOf(data) : undefined);
  const logo = useImage(data.logoUrl || MIZAN_LOGO_URL); // the ሚዛን ሚዲያ emblem unless the creator uploaded another logo
  const broll = useImages(data.showBroll ? data.broll : undefined); // B-roll is off unless the creator turns it on
  const evid = useImages((data.evidence || []).map((e) => e.url));
  const dataRef = useRef(data);
  dataRef.current = data;
  // hourly "የዓለምና የኢትዮጵያ ትኩስ ክስተቶች" feed -> Amharic headlines for the ticker crawl
  const liveHeads = useRef<string[]>([]);
  useEffect(() => {
    let dead = false;
    const load = () => fetch(`${API_BASE}/api/news-radar`).then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (!dead && j?.items) {
        const its = j.items as any[], fr = its.filter((x) => Date.now() - new Date(x.at).getTime() <= 3 * 3600 * 1000);
        liveHeads.current = (fr.length >= 6 ? fr : its).map((x) => String(x.titleAm || "")).filter(Boolean);
      }
    }).catch(() => {});
    load(); const id = setInterval(load, 20 * 60 * 1000);
    return () => { dead = true; clearInterval(id); };
  }, []);
  const spImg = useImage(data.sponsor?.on && data.sponsor.url && !data.sponsor.isVideo ? data.sponsor.url : "");
  const live = useImage(LIVE_STUDIO_URL);   // Mizan Media live studio, both anchors seated (two-anchor desk + intro/outro)
  const mlogo = useImage(MIZAN_LOGO_URL);   // ሚዛን ሚዲያ emblem for the outro banner
  const is3d = (data.backdrop ?? defaultBackdrop(data.studio)) === STUDIO3D.id;
  const cams3d = useImage(is3d ? `./backdrops/${STUDIO3D.cams}` : ""); // the cameras that stand in front of the 3D studio's video walls
  const imgs = useRef({ bg, presenter, presenterB, logo, broll, sA, sB, desk, integ, evid, weather, spImg, live, mlogo, vidA, vidB, cams3d });
  imgs.current = { bg, presenter, presenterB, logo, broll, sA, sB, desk, integ, evid, weather, spImg, live, mlogo, vidA, vidB, cams3d };

  const duration = () => {
    const d = dataRef.current, a = audio.current;
    const segEnd = d.segments.length ? d.segments[d.segments.length - 1].end : 0;
    const real = a && d.audioUrl && Number.isFinite(a.duration) ? a.duration : 0; // the voice file's own length wins
    return Math.max(d.duration || 0, segEnd, real, 1);
  };

  const now = () => {
    if (adBreak.current) return adBreak.current.t; // the story clock stands still during the ad
    const a = audio.current;
    if (a && dataRef.current.audioUrl && !isNaN(a.duration)) return a.currentTime;
    return clock.current.running ? (performance.now() - clock.current.start) / 1000 : 0;
  };

  function drawBackground(ctx: CanvasRenderingContext2D, t: number, d: ProjectData, framed = true, skipBroll = false, framing?: string) {
    const { bg, broll } = imgs.current;
    const v = video.current;
    const segIdx = d.segments.findIndex((s) => t >= s.start && t < s.end);
    const total = duration();
    const kb = d.kenBurns !== false;
    const zoomAt = (tt: number, span: number) => (kb ? 1 + 0.08 * Math.min(1, Math.max(0, tt / Math.max(span, 1))) : 1);
    const base = () => {
      const sv = studioVid.current;
      if (isLockedStudio(d) && sv && sv.readyState >= 2) {
        // LOCKED studio film: full frame, pixel for pixel (1080×1920 on a 1080×1920 canvas) — no camera zoom, crop or blur
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high"; ctx.filter = "none";
        ctx.drawImage(sv, 0, 0, ctx.canvas.width, ctx.canvas.height); ctx.restore();
      }
      else if (v && d.bgVideoUrl && v.readyState >= 2) cover(ctx, v, 0, 0, W, H);
      else if (bg && !framed && (d.backdrop ?? defaultBackdrop(d.studio)) === STUDIO3D.id) {
        // 3D studio behind the seated anchor: the photo's own desk lines up with the anchor's desk edge (FRONT_Y)
        const z = zoomAt(t, total), k = z / STUDIO3D.desk.k;
        ctx.drawImage(bg, W / 2 - STUDIO3D.desk.x * k, FRONT_Y - STUDIO3D.desk.y * k, dims(bg)[0] * (k * STUDIO3D.w / dims(bg)[0]), dims(bg)[1] * (k * STUDIO3D.w / dims(bg)[0]));
      }
      else if (bg) { if (framed) frameBg(ctx, bg, framing || d.style.framing || "medium", W, H, framing === "contain" ? 1 : zoomAt(t, total)); else cover(ctx, bg, 0, 0, W, H, zoomAt(t, total)); }
      else {
        const c0 = d.bgColor || "#0f3d30";
        const g = ctx.createRadialGradient(W / 2, H * 0.38, 40, W / 2, H * 0.45, H * 0.8);
        g.addColorStop(0, shade(c0, 0.35)); g.addColorStop(0.55, c0); g.addColorStop(1, shade(c0, -0.55));
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        // soft studio light beams
        ctx.save(); ctx.globalAlpha = 0.08; ctx.fillStyle = "#ffffff";
        for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.moveTo(W * (0.15 + i * 0.23), 0); ctx.lineTo(W * (0.05 + i * 0.23), H * 0.75); ctx.lineTo(W * (0.25 + i * 0.23), H * 0.75); ctx.closePath(); ctx.fill(); }
        ctx.restore();
      }
      const tint = d.bgTint ?? 0;
      if (tint > 0 && d.bgColor && (bg || (v && d.bgVideoUrl))) {
        ctx.save(); ctx.globalCompositeOperation = "color"; ctx.globalAlpha = Math.min(0.9, tint); ctx.fillStyle = d.bgColor; ctx.fillRect(0, 0, W, H); ctx.restore();
      }
    };
    base();
    const img = segIdx >= 0 && !skipBroll ? broll[segIdx] : null;
    if (img && segIdx >= 0) {
      const s = d.segments[segIdx];
      const into = t - s.start;
      const tr = d.style.transition || "fade";
      const k = tr === "cut" ? 1 : Math.min(1, into / 0.45);
      ctx.save();
      if (tr === "fade" || tr === "cut") { ctx.globalAlpha = k; cover(ctx, img, 0, 0, W, H, zoomAt(into, s.end - s.start)); }
      else if (tr === "slide") cover(ctx, img, 0, 0, W, H, 1.02, (1 - k) * W);
      else if (tr === "zoom") { ctx.globalAlpha = k; cover(ctx, img, 0, 0, W, H, 1.25 - 0.2 * k); }
      ctx.restore();
      drawMediaBadge(ctx, bi(d, "am", "en") as "am" | "en", 36, MEDIA_BADGE_Y(safeTop(d)), fontOf(d.style.font), k); // auto B-roll = ምሳሌ
    }
  }

  function draw(t: number, target?: HTMLCanvasElement) {
    const c = target || canvas.current; if (!c) return;
    const ctx = c.getContext("2d")!;
    const d = dataRef.current;
    const FONT = fontOf(d.style.font);
    const { presenter, presenterB, logo } = imgs.current;
    const accent = d.style.accent || "#E0B53A";
    // locked 9:16 studio: draw at native 1080×1920 (everything below is laid out in 720×1280 units and scaled ×1.5)
    const SC = isLockedStudio(d) ? STUDIO_VIDEO.w / W : 1;
    if (c.width !== W * SC) { c.width = W * SC; c.height = H * SC; }
    ctx.setTransform(SC, 0, 0, SC, 0, 0);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    ctx.clearRect(0, 0, W, H);
    // full, uncropped studio for the first and the last STUDIO_HOLD seconds (cameras, lights, overhead logo, desk)
    const tot = duration();
    const field = (!!d.fieldReport || (d as any).scope === "network") && !!d.bgVideoUrl && d.camera !== true; // Mizan Network field report: own video stays on screen
    // the wide studio at the end only once the sign-off has been said — the anchor stays on screen while she closes
    const closeEnd = Math.max(...d.segments.filter((g) => g.kind === "cta").map((g) => g.end), 0);
    const hold = !field && tot > STUDIO_HOLD * 3 && (t < STUDIO_HOLD || t > Math.max(tot - STUDIO_HOLD, closeEnd - 0.05));
    // camera plan for the main part (wide -> anchor + news screen -> full-frame picture -> anchor, 5-7 s each)
    // the closing part (question + "እኔ … ነበርኩ፤ …" sign-off) is always on the anchor herself — no picture or key-fact card
    const ctaSeg = d.segments.find((g) => g.kind === "cta");
    const inClose = !!ctaSeg && t >= ctaSeg.start - 0.15;
    const cyc0 = !hold && !field && d.camera !== false ? shotCycle(t - STUDIO_HOLD) : null;
    const cyc = cyc0 && inClose && cyc0.kind !== "wide" ? { ...cyc0, kind: "anchor" as ShotKind } : cyc0;
    const vOn = viralOn(d), vRun = clock.current.running || (!!audio.current && !audio.current.paused); // Creative Viral Director plan active
    if (inset.current) {
      const iv = inset.current.v;
      ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
      if (iv.readyState >= 2) {
        // fill the frame: crop away black bars baked into the source (auto-detected) and straighten a tilted recording
        const cl = inset.current.clip; const vw = iv.videoWidth, vh = iv.videoHeight;
        const cr = cl && cl.autoCrop !== false && cl.crop ? cl.crop : { x: 0, y: 0, w: 1, h: 1 };
        const sx = cr.x * vw, sy = cr.y * vh, sw = Math.max(8, cr.w * vw), sh = Math.max(8, cr.h * vh);
        const a = ((cl?.rot || 0) * Math.PI) / 180;
        const k = Math.cos(Math.abs(a)) + Math.sin(Math.abs(a)) * Math.max(W / H, H / W);
        const sc = Math.max(W / sw, H / sh) * k;
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip(); ctx.translate(W / 2, H / 2); ctx.rotate(a);
        ctx.drawImage(iv, sx, sy, sw, sh, -(sw * sc) / 2, -(sh * sc) / 2, sw * sc, sh * sc); ctx.restore();
      }
      drawBroadcast(ctx, { W, H, t, d, ov: overlayOf(d), logo, weather: imgs.current.weather, accent, FONT, liveHeads: liveHeads.current });
      return;
    }
    if (adBreak.current) { drawAdBreak(ctx, d, accent, FONT); return; }
    // audio level
    let level = 0;
    const an = analyser.current;
    const bins = new Uint8Array(32);
    if (an && !offVoice.current) { an.getByteFrequencyData(bins); level = bins.reduce((a, b) => a + b, 0) / (bins.length * 255); }
    if (offVoice.current) level = offVoice.current.level;
    // adaptive voice envelope (RMS of the waveform, normalised by a slowly decaying peak) drives the lips
    let voice = -1;
    const va = voiceAn.current;
    if (offVoice.current) voice = offVoice.current.voice;   // fast export: loudness precomputed from the voice file
    else if (va && audio.current && !audio.current.paused) {
      const buf = new Float32Array(va.fftSize); va.getFloatTimeDomainData(buf);
      let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      const e = env.current; e.peak = Math.max(rms, e.peak * 0.995, 0.02);
      voice = Math.min(1, rms / e.peak);
      if (rms < 0.004) voice = 0;
    }
    const { sA, sB, desk, integ, evid } = imgs.current;
    const evList = (d.evidence || []).map((e, i) => ({ ...e, img: evid[i] || null })).filter((e) => e.url);
    const ov = overlayOf(d);
    const pmode = d.presenterMode || "auto";
    const bdId = d.backdrop ?? defaultBackdrop(d.studio);
    const liveImg = imgs.current.live;
    // two-anchor desk: the live Mizan Media studio photo (both anchors seated) replaces the composited presenters
    const liveDesk = bdId === "mizan-live" && !!liveImg && !d.bgVideoUrl && anchorViewOf(d) === "scene";
    // studio photo with one anchor already seated (chosen as the backdrop): the camera moves over it, no overlay presenter
    const pDesk = PHOTO_DESKS[bdId], pDeskImg = pDesk ? imgs.current.bg : null;
    const photoDesk = !!pDesk && !!pDeskImg && !d.bgVideoUrl;
    const deskImg = photoDesk ? pDeskImg : liveImg;
    // intro / outro: slow camera move over the live studio instead of a static empty frame
    // 3D studio: the opening / closing and every "wide" camera show the whole set — the 7 animated wall designs —
    // with the anchor seated at the photo's own desk
    const bg3d = bdId === STUDIO3D.id && !!imgs.current.bg && !d.bgVideoUrl ? imgs.current.bg : null;
    const sceneOk = integ && !!sA && d.studio !== "panel" && pmode !== "avatar" && pmode !== "wave" && pmode !== "none";
    // seated anchor (scene view) sits at the desk; with the photo-card anchor the wide shot is a studio establishing shot
    // (voice over), and the closing part never cuts away from her
    const wide3d = !!bg3d && !field && (hold || (cyc?.kind === "wide" && (sceneOk || !inClose)));
    const liveHold = hold && !!deskImg && !bg3d && !isLockedStudio(d);
    const scene = integ && !!sA && (d.studio !== "panel" || !!sB) && pmode !== "avatar" && pmode !== "wave" && pmode !== "none" && !liveDesk && !liveHold && !photoDesk && !wide3d;
    let liveMap: { x: number; y: number; k: number } | null = null;
    if (wide3d) {
      const [bw, bh] = dims(bg3d!), zc = Math.sqrt(Math.min(W / bw, H / bh) / Math.max(W / bw, H / bh)); // z of the full-width view
      let v: LiveView;
      if (hold && t < STUDIO_HOLD) { const k = ease(t / STUDIO_HOLD); v = { z: zc * (1 + 0.1 * k), fx: 0.5, fy: 0.5 }; }
      else if (hold) { const k = ease((t - Math.max(tot - STUDIO_HOLD, closeEnd)) / STUDIO_HOLD); v = { z: zc * (1.1 - 0.1 * k), fx: 0.5, fy: 0.5 }; }
      else { const u = Math.max(0, t - STUDIO_HOLD - (cyc?.start || 0)); v = { z: zc * (1.02 + 0.06 * Math.min(1, u / 6)), fx: 0.5, fy: 0.5 }; } // walls always fully in frame
      const m = liveView(ctx, bg3d!, v, W, H);
      const k3 = m.k * bw / STUDIO3D.w, map = { x: m.x, y: m.y, k: k3 }; // wall / desk coordinates are in 1920-wide photo pixels
      drawStudioScreens(ctx, t, map, { make: (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; }, font: '"Noto Sans Ethiopic", "Inter", sans-serif', latin: '"Inter", "Noto Sans", sans-serif', logo: imgs.current.mlogo, cams: imgs.current.cams3d });
      if (sceneOk) {
        const playingW = clock.current.running || (!!audio.current && !audio.current.paused);
        const lay: SceneLayout = { shot: { s: 1, fx: W / 2, fy: H * 0.4 }, slots: [{ cx: W / 2, ph: 860, asset: sA!, speaking: true, listening: false, pose: "base", phase: 0 }] };
        ctx.save(); ctx.transform(...deskTransform(map, W, FRONT_Y));
        drawStudioPeople(ctx, W, t, voice, playingW, lay, null, LIGHTING[d.lighting || "studio"]?.color || null, accent, FONT);
        ctx.restore();
      }
      const shade = ctx.createLinearGradient(0, H * 0.62, 0, H);
      shade.addColorStop(0, "rgba(0,0,0,0)"); shade.addColorStop(1, "rgba(0,0,0,0.5)");
      ctx.fillStyle = shade; ctx.fillRect(0, 0, W, H);
    } else if (liveHold || liveDesk || photoDesk) {
      const SEAT = LIVE_SEATS;
      const segI = d.segments.findIndex((g) => t >= g.start && t < g.end);
      const spk = d.studio === "panel" ? d.segments[segI]?.speaker || "A" : "A";
      const seat = photoDesk ? pDesk!.seat : SEAT[spk === "B" ? "B" : "A"];
      const wideV: LiveView = { z: 1, fx: 0.5, fy: 0.45 };
      let v: LiveView;
      if (hold && t < STUDIO_HOLD) {
        // opening: slow push-in with a gentle pan onto the desk
        const k = ease(t / STUDIO_HOLD);
        v = { z: 1.0 + 0.16 * k, fx: 0.45 + 0.05 * k, fy: 0.47 - 0.03 * k };
      } else if (hold) {
        // closing: smooth pull-back to the wide studio
        const k = ease((t - (tot - STUDIO_HOLD)) / STUDIO_HOLD);
        v = { z: 1.35 - 0.38 * k, fx: 0.5, fy: 0.42 + 0.03 * k };
      } else {
        // main part: wide two-shot -> speaker with the studio screens -> close on the speaker (never so close that the set disappears)
        const viewOf = (kind: string, u: number): LiveView =>
          kind === "wide" ? { z: 1 + 0.04 * Math.min(1, u / 6), fx: 0.5, fy: 0.45 }
          : kind === "ots" ? { z: 1.28, fx: 0.5 + (seat.x - 0.5) * 0.55, fy: 0.43 }
          : { z: 1.5, fx: seat.x, fy: seat.y + 0.08 };
        if (photoDesk) {
          // single anchor: wide set -> anchor with the screens -> mid shot, slow drift
          const u = Math.max(0, t - STUDIO_HOLD), kinds = ["wide", "ots", "full", "ots"] as const, i = Math.floor(u / 6) % 4;
          const one = (kind: string): LiveView => kind === "wide" ? { z: 1.12, fx: 0.5 + (seat.x - 0.5) * 0.6, fy: 0.45 } : kind === "ots" ? { z: 1.32, fx: 0.5 + (seat.x - 0.5) * 0.85, fy: 0.45 } : { z: 1.55, fx: seat.x, fy: seat.y + 0.06 };
          v = lerpV(one(kinds[(i + 3) % 4]), one(kinds[i]), ease((u - Math.floor(u / 6) * 6) / 0.8));
        } else if (cyc) {
          const u = t - STUDIO_HOLD, cur = viewOf(cyc.kind, u - cyc.start);
          const prev = cyc.i === 0 ? { z: 1.16, fx: 0.5, fy: 0.44 } : viewOf((["wide", "ots", "full", "anchor"] as const)[(cyc.i - 1) % 4], 6);
          v = lerpV(prev, cur, ease((u - cyc.start) / 0.7));
        } else v = d.studio === "panel" ? { z: 1.25, fx: 0.5 + (seat.x - 0.5) * 0.5, fy: 0.43 } : wideV;
      }
      liveMap = liveView(ctx, deskImg!, v, W, H);
      const shade = ctx.createLinearGradient(0, H * 0.6, 0, H);
      shade.addColorStop(0, "rgba(0,0,0,0)"); shade.addColorStop(1, "rgba(0,0,0,0.55)");
      ctx.fillStyle = shade; ctx.fillRect(0, 0, W, H);
    } else if (scene) {
      // seamless virtual studio: backdrop (parallax, soft focus) -> desk -> seated presenters -> tabletop props
      const segIdx = d.segments.findIndex((s) => t >= s.start && t < s.end);
      const sg = segIdx >= 0 ? d.segments[segIdx] : undefined;
      const sp = d.studio === "panel" ? sg?.speaker || "A" : "A";
      const panel = d.studio === "panel";
      const lockS = isLockedStudio(d); // locked studio film: static camera, anchor seated at the film's own desk
      const hasEv = evList.length > 0 && !lockS;
      // over-the-shoulder news screen: evidence photos, otherwise the B-roll for this part of the story
      const brl = imgs.current.broll || [];
      const brlAt = (i: number) => { for (let k = Math.max(0, i); k >= 0; k--) if (brl[k]) return brl[k]; return brl.find(Boolean) || null; };
      const scrB = !hasEv && !lockS && brl.some(Boolean) && d.studio !== "panel" ? brlAt(segIdx) : null;
      const hasScr = hasEv || !!scrB;
      const ph = panel ? (hasEv ? 620 : 650) : hasScr ? 800 : 860;
      const cxA = panel ? (hasEv ? 158 : 196) : hasScr ? 478 : W / 2, cxB = hasEv ? 562 : 524;
      const playing = clock.current.running || (!!audio.current && !audio.current.paused);
      const layout: SceneLayout = { shot: { s: 1, fx: W / 2, fy: H * 0.4 }, slots: [] };
      // evidence photo on the studio wall monitor (rotates per segment)
      if (hasEv) {
        const ei = Math.max(0, segIdx) % evList.length;
        const r = panel ? { x: 188, y: 118, w: 344, h: 250 } : { x: 26, y: 214, w: 372, h: 290 };
        layout.monitor = { ...r, img: evList[ei].img, label: "ማስረጃ", page: evList.length > 1 ? `${ei + 1}/${evList.length}` : "" };
      } else if (scrB) {
        layout.monitor = { x: 26, y: 214, w: 372, h: 290, img: scrB as any, label: bi(d, "ዜና", "NEWS"), page: "" };
      }
      // speaking poses: with evidence they alternate pointing at the screen / explaining / neutral
      const poseFor = (speaking: boolean): Pose => {
        if (!speaking) return "base";
        if (hasScr && segIdx >= 0) return segIdx % 3 === 1 || segIdx % 3 === 2 && segIdx % 2 === 0 ? "point" : segIdx % 3 === 2 ? "gest" : "base";
        return segIdx % 2 === 1 ? "gest" : "base";
      };
      // listeners glance at the monitor; A sits left of it (points right -> mirrored)
      layout.slots.push({ cx: cxA, ph, asset: sA!, speaking: sp === "A", listening: panel && sp !== "A" && playing, pose: poseFor(sp === "A"), phase: 0, flip: hasEv && panel && poseFor(sp === "A") === "point", look: hasScr ? (panel ? 2.5 : -2.5) : 0 });
      if (panel && sB) layout.slots.push({ cx: cxB, ph, asset: sB, speaking: sp === "B", listening: sp !== "B" && playing, pose: poseFor(sp === "B"), phase: 1.7, look: hasEv ? -2.5 : 0 });
      const act = layout.slots.find((x) => x.speaking) || layout.slots[0];
      const headY = FRONT_Y + 18 - act.ph + (act.asset.meta.mouthC[1] - 60) * (act.ph / act.asset.meta.h);
      let shot = pickShot(W, H, d.studio, segIdx, sg ? t - sg.start : 0, sg ? sg.end - sg.start : 1, act.cx, headY, d.camera !== false);
      const anchorShot = shot;
      // keep the news screen fully in frame (below the logo) for over-the-shoulder shots
      const fitScreen = (sh: Shot): Shot => {
        if (!layout.monitor) return sh;
        const m = layout.monitor, top = 150, pad = 8;
        const out = { ...sh, s: Math.min(sh.s, 1.12, (W - 2 * pad) / m.w) };
        const sc = out.s;
        const fxMin = m.x + m.w - (W - pad - W / 2) / sc, fxMax = m.x - (pad - W / 2) / sc;
        out.fx = Math.min(fxMax, Math.max(fxMin, out.fx));
        out.fy = Math.min(out.fy, m.y - (top - 0.4 * H) / sc);
        return out;
      };
      // the whole set, uncropped (background drawn with 0.55 parallax -> solve for a contain fit)
      const bgI = imgs.current.bg;
      const [bw0, bh0] = bgI ? dims(bgI) : [W, H];
      const kc = bw0 && bh0 ? Math.min(W / bw0, H / bh0) / Math.max(W / bw0, H / bh0) : 1;
      const containShot: Shot = { s: Math.max(0.6, 1 + (kc - 1) / 0.55), fx: W / 2, fy: H * 0.4 };
      const shotOf = (k: ShotKind, u: number): Shot =>
        k === "wide" ? { s: 1 + 0.04 * Math.min(1, u / 6), fx: W / 2, fy: H * 0.4 }
        : k === "ots" ? (layout.monitor ? fitScreen({ ...anchorShot, s: Math.max(anchorShot.s, 1.08) }) : { ...anchorShot, s: Math.max(1.12, anchorShot.s * 0.92) })
        : anchorShot; // "anchor", and under the full-frame picture
      const lerpShot = (a: Shot, b: Shot, k: number): Shot => ({ s: a.s + (b.s - a.s) * k, fx: a.fx + (b.fx - a.fx) * k, fy: a.fy + (b.fy - a.fy) * k });
      if (hold) shot = containShot;
      else if (cyc) {
        const u = t - STUDIO_HOLD, cur = shotOf(cyc.kind, u - cyc.start);
        const prev = cyc.i === 0 ? containShot : shotOf((["wide", "ots", "full", "anchor"] as const)[(cyc.i - 1) % 4], u - cyc.start + 6);
        const k = Math.min(1, (u - cyc.start) / 0.7), e = k * k * (3 - 2 * k); // smooth camera move between shots
        shot = e < 1 ? lerpShot(prev, cur, e) : cur;
      } else if (layout.monitor) shot = fitScreen(shot);
      // studio framing: wide pulls the camera back so the whole set (sign, desk emblem, cameras, lights) is in view
      const fr = d.style.framing || "medium";
      if (!hold && fr === "wide") shot = { s: shot.s * 0.8, fx: W / 2, fy: H * 0.4 };
      else if (!hold && fr === "close") shot = { ...shot, s: shot.s * 1.2 };
      // single anchor: never zoom in so far that the anchor blocks the studio (logo, screens, desk emblem stay visible)
      if (!panel && !hold) shot = { ...shot, s: Math.min(shot.s, fr === "close" ? 1.18 : 1.1) };
      if (shot.s < 1) {
        const sf = imgs.current.bg ? soft(imgs.current.bg) : null;
        if (sf) cover(ctx, sf as any, 0, 0, W, H, 1.1); else { ctx.fillStyle = "#06090f"; ctx.fillRect(0, 0, W, H); }
        ctx.fillStyle = "rgba(0,0,0,0.5)"; ctx.fillRect(0, 0, W, H);
      }
      if (lockS) shot = { s: 1, fx: W / 2, fy: H * 0.4 };
      ctx.save(); applyShot(ctx, W, H, shot, 0.55);
      ctx.filter = "blur(1.5px)"; drawBackground(ctx, t, d, false, !!scrB); ctx.filter = "none";
      ctx.restore();
      const handsA = lockS && !panel && !!(sA?.meta as any)?.hands;
      // presenters with real arms: the script pages lie on the desk under her clasped hands
      if (handsA) drawDeskProps(ctx, { cx: W / 2, deskY: STUDIO_VIDEO.seat.deskY, part: "papers" });
      ctx.save();
      if (handsA) {
        // whole figure (shoulders, arms, clasped hands) — hair top at headY, hands resting on the desk top at handsY
        const m = sA!.meta as any, hs = STUDIO_VIDEO.handsSeat;
        const fTop = m.headTop / m.h, fBot = (m.handsBottom ?? m.h) / m.h;     // where hair and hands are in the photo
        const ph = (hs.handsY - hs.headY) / (fBot - fTop), top = hs.headY - fTop * ph, g = ph / 860;
        ctx.transform(g, 0, 0, g, W / 2 - g * W / 2, top - g * (FRONT_Y + 18 - 860));
      } else if (lockS && !panel) {
        // smaller and lower: the anchor sits behind the studio film's desk; the overhead sign and both side walls stay clear
        const g = STUDIO_VIDEO.seat.ph / 860;
        ctx.transform(g, 0, 0, g, W / 2 - g * W / 2, STUDIO_VIDEO.seat.deskY - g * FRONT_Y);
      } else applyShot(ctx, W, H, shot, 1);
      drawStudioPeople(ctx, W, t, voice, playing, layout, lockS ? null : desk, LIGHTING[d.lighting || "studio"]?.color || null, accent, FONT);
      ctx.restore();
      // script pages (older sprites: over the desk edge) and the thin desk mic beside her
      if (lockS && !panel && sA) drawDeskProps(ctx, { cx: W / 2, deskY: STUDIO_VIDEO.seat.deskY, part: handsA ? "mic" : "all" });
      applyLighting(ctx, W, H, d.lighting, act.cx);
      const shade = ctx.createLinearGradient(0, H * 0.7, 0, H);
      shade.addColorStop(0, "rgba(0,0,0,0)"); shade.addColorStop(1, "rgba(0,0,0,0.55)");
      ctx.fillStyle = shade; ctx.fillRect(0, 0, W, H);
    } else {
      drawBackground(ctx, t, d, true, hold, hold ? "contain" : undefined);
      const shade = ctx.createLinearGradient(0, H * 0.45, 0, H);
      shade.addColorStop(0, "rgba(0,0,0,0)"); shade.addColorStop(1, "rgba(0,0,0,0.72)");
      ctx.fillStyle = shade; ctx.fillRect(0, 0, W, H);
    }
    if (music.current && actx.current && d.music?.duck !== false) {
      const vol = (d.music?.volume ?? 0.3) * music.current.scale;
      music.current.gain.gain.setTargetAtTime(level > 0.06 ? vol * 0.3 : vol, actx.current.currentTime, 0.12);
    }

    const seg = d.segments.find((s) => t >= s.start && t < s.end) || (t === 0 ? d.segments[0] : undefined);
    const mode = d.presenterMode || "auto";
    const hideCenter = mode === "none" || (!!d.bgVideoUrl && mode === "auto" && !presenter) || (hold && !scene) || liveDesk || liveHold || photoDesk || wide3d; // the card would cover the studio

    const drawCircle = (img: HTMLImageElement | null, av: Avatar, cx: number, cy: number, r: number, active: boolean) => {
      const lv = active ? level : 0;
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, r + 10 + lv * 40, 0, Math.PI * 2);
      ctx.strokeStyle = active ? accent : "rgba(255,255,255,0.5)"; ctx.lineWidth = active ? 8 : 4; ctx.globalAlpha = 0.9; ctx.stroke();
      ctx.restore();
      const useAvatar = mode === "avatar";
      if (useAvatar) { drawAvatar(ctx, av, cx, cy, r, t + (cx > W / 2 ? 1.7 : 0), lv, active && !!an); return; }
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
      if (img && mode !== "wave") cover(ctx, img, cx - r, cy - r, r * 2, r * 2);
      else {
        ctx.fillStyle = "rgba(10,40,32,0.75)"; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
        const n = 16, bw = r * 0.074;
        for (let i = 0; i < n; i++) {
          const v = an && active ? bins[i % bins.length] / 255 : 0.15 + 0.1 * Math.sin(t * 3 + i);
          const h = r * 0.16 + v * r * 1.15;
          ctx.fillStyle = i % 2 ? "#ffffff" : accent;
          roundRect(ctx, cx - (n * (bw + r * 0.042)) / 2 + i * (bw + r * 0.042), cy - h / 2, bw, h, bw / 2); ctx.fill();
        }
      }
      ctx.restore();
    };

    const cy = 610, r = 190;
    // Photorealistic presenter card (rounded portrait, active speaker glows and breathes with the voice)
    const drawCard = (img: HTMLImageElement | null, cx: number, top: number, w: number, h: number, active: boolean, phase: number, vid?: HTMLVideoElement | null) => {
      const lv = active ? level : 0;
      const k = active ? 1.035 + lv * 0.05 : 0.97;
      const cw = w * k, ch = h * k, x = cx - cw / 2, y = top + (h - ch) / 2;
      ctx.save();
      ctx.shadowColor = active ? accent : "rgba(0,0,0,0.6)"; ctx.shadowBlur = active ? 36 + lv * 60 : 24;
      ctx.fillStyle = "rgba(0,0,0,0.35)"; roundRect(ctx, x, y, cw, ch, 28); ctx.fill();
      ctx.restore();
      ctx.save(); roundRect(ctx, x, y, cw, ch, 28); ctx.clip();
      if (vid && vid.readyState >= 2) {
        // real talking-head clip (lip-sync, blinking, head movement) on the narration clock
        syncVideo(vid, t, clock.current.running);
        cover(ctx, vid, x, y, cw, ch, 1.02);
        if (!active) { ctx.fillStyle = "rgba(0,0,0,0.18)"; ctx.fillRect(x, y, cw, ch); }
      } else if (img) {
        // gentle idle motion so the still portrait feels alive
        const bob = Math.sin(t * 1.3 + phase) * 3 + (active ? Math.sin(t * 9) * lv * 6 : 0);
        cover(ctx, img, x, y + bob - 6, cw, ch + 12, 1.04 + (active ? lv * 0.02 : 0));
        if (!active) { ctx.fillStyle = "rgba(0,0,0,0.28)"; ctx.fillRect(x, y, cw, ch); }
      } else { ctx.fillStyle = "rgba(10,40,32,0.8)"; ctx.fillRect(x, y, cw, ch); }
      const g = ctx.createLinearGradient(0, y + ch * 0.65, 0, y + ch);
      g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0.55)"); ctx.fillStyle = g; ctx.fillRect(x, y, cw, ch);
      ctx.restore();
      ctx.save(); roundRect(ctx, x, y, cw, ch, 28); ctx.strokeStyle = active ? accent : "rgba(255,255,255,0.35)"; ctx.lineWidth = active ? 6 : 2; ctx.stroke(); ctx.restore();
      if (active && an) { // live voice meter under the speaker
        const n = 9; for (let i = 0; i < n; i++) { const v = bins[(i * 3) % bins.length] / 255; const bh = 6 + v * 34; ctx.fillStyle = accent; roundRect(ctx, cx - n * 7 + i * 14, y + ch - 24 - bh, 8, bh, 4); ctx.fill(); }
      }
      return { x, y, cw, ch };
    };

    if (scene) {
      // presenters already drawn inside the studio scene
    } else if (photoDesk && !liveHold && liveMap) {
      // name tag under the seated anchor of the studio photo
      const pn = photoDeskName(d, pDesk!), seat = pDesk!.seat;
      const [mw, mh] = dims(deskImg!);
      const sx = liveMap.x + seat.x * mw * liveMap.k, sy = liveMap.y + (seat.y + 0.13) * mh * liveMap.k;
      ctx.font = `700 26px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      const tw = ctx.measureText(pn.name).width + 30, cx2 = Math.max(tw / 2 + 24, Math.min(W - 110 - tw / 2, sx));
      const ty2 = Math.min(H * 0.5, Math.max(330, sy)); // just under the chin, above the caption box
      ctx.fillStyle = accent; roundRect(ctx, cx2 - tw / 2, ty2 - 22, tw, 44, 8); ctx.fill();
      ctx.fillStyle = "#111"; ctx.fillText(pn.name, cx2, ty2);
      if (pn.title) { ctx.font = `600 22px ${FONT}`; const pw2 = ctx.measureText(pn.title).width + 26; ctx.fillStyle = "rgba(15,61,48,0.9)"; roundRect(ctx, cx2 - pw2 / 2, ty2 + 28, pw2, 36, 8); ctx.fill(); ctx.fillStyle = "#fff"; ctx.fillText(pn.title, cx2, ty2 + 46); }
      ctx.textAlign = "left";
    } else if (liveDesk && !liveHold && liveMap && d.studio === "panel" && seg) {
      // name tag under the anchor who is speaking (two-anchor live desk)
      const k = seg.speaker === "B" ? "B" : "A", seat = LIVE_SEATS[k];
      const [mw, mh] = dims(liveImg!);
      const sx = liveMap.x + seat.x * mw * liveMap.k, sy = liveMap.y + (seat.y + 0.2) * mh * liveMap.k;
      const name = k === "A" ? d.style.lowerName || "አቅራቢ" : d.style.nameB || d.style.lowerRole || "ተንታኝ";
      const ptitle = k === "A" ? d.style.titleA : d.style.titleB;
      ctx.font = `700 26px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      const tw = ctx.measureText(name).width + 30, cx2 = Math.max(tw / 2 + 24, Math.min(W - 110 - tw / 2, sx));
      const ty2 = Math.min(H - 420, Math.max(330, sy));
      ctx.fillStyle = accent; roundRect(ctx, cx2 - tw / 2, ty2 - 22, tw, 44, 8); ctx.fill();
      ctx.fillStyle = "#111"; ctx.fillText(name, cx2, ty2);
      if (ptitle) { ctx.font = `600 22px ${FONT}`; const pw2 = ctx.measureText(ptitle).width + 26; ctx.fillStyle = "rgba(15,61,48,0.9)"; roundRect(ctx, cx2 - pw2 / 2, ty2 + 28, pw2, 36, 8); ctx.fill(); ctx.fillStyle = "#fff"; ctx.fillText(ptitle, cx2, ty2 + 46); }
      ctx.textAlign = "left";
    } else if (d.studio === "panel" && !hideCenter) {
      const sp = seg?.speaker || "A";
      const avatarMode = mode === "avatar" || mode === "wave";
      ctx.font = `700 26px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      if (avatarMode) {
        const pr = 140;
        drawCircle(presenter, d.avatar || defaultAvatar, 190, cy, pr, sp === "A");
        drawCircle(presenterB, d.avatarB || defaultAvatarB, W - 190, cy, pr, sp === "B");
      }
      const cardW = 312, cardH = 420, top = 420 - Math.round(stackGeom(d, ov, W, H).lift * 0.8);
      ([["A", 186, presenter], ["B", W - 186, presenterB]] as const).forEach(([k, x, img]) => {
        let tagY = cy + 140 + 49 - Math.round(stackGeom(d, ov, W, H).lift * 0.8);
        if (!avatarMode) { const r2 = drawCard(img, x, top, cardW, cardH, sp === k, k === "A" ? 0 : 1.9, k === "A" ? imgs.current.vidA : imgs.current.vidB); tagY = r2.y + r2.ch + 36; }
        const name = anchorName(d, k) || (k === "A" ? "አቅራቢ A" : "አቅራቢ B");
        const ptitle = k === "A" ? d.style.titleA : d.style.titleB;
        const tw = ctx.measureText(name).width + 30;
        ctx.fillStyle = sp === k ? accent : "rgba(0,0,0,0.6)"; roundRect(ctx, x - tw / 2, tagY - 23, tw, 44, 8); ctx.fill();
        ctx.fillStyle = sp === k ? "#111" : "#fff"; ctx.fillText(name, x, tagY);
        if (ptitle) { ctx.font = `600 22px ${FONT}`; const pw2 = ctx.measureText(ptitle).width + 26; ctx.fillStyle = "rgba(15,61,48,0.9)"; roundRect(ctx, x - pw2 / 2, tagY + 30, pw2, 36, 8); ctx.fill(); ctx.fillStyle = "#fff"; ctx.fillText(ptitle, x, tagY + 49); ctx.font = `700 26px ${FONT}`; }
      });
      ctx.textAlign = "left";
    } else if (!hideCenter) {
      if ((presenter && (mode === "real" || (mode === "auto" && d.studio === "news"))) || (d.presenterVideoUrl && imgs.current.vidA)) {
        const r1 = drawCard(presenter, W / 2, 470, 340, 410, true, 0, imgs.current.vidA); /* smaller + lower: the studio sign, screens and emblem stay visible */
        const nm = anchorName(d, "A");
        if (nm) { // anchor's name on the card's lower edge
          ctx.font = `700 26px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
          const tw = ctx.measureText(nm).width + 30, ty = r1.y; // top edge: the caption box sits over the lower part
          ctx.fillStyle = accent; roundRect(ctx, W / 2 - tw / 2, ty - 22, tw, 44, 8); ctx.fill();
          ctx.fillStyle = "#111"; ctx.fillText(nm, W / 2, ty); ctx.textAlign = "left";
        }
      }
      else drawCircle(presenter, d.avatar || defaultAvatar, W / 2, cy, r, true);
    }

    // full-frame news picture (evidence photo or B-roll) for the "full" shot of the camera plan, cross-faded
    let fullOn = false, keyCardOn = false;
    if (cyc?.kind === "full" && !vOn) { // with a Viral Director plan the beats decide the pictures
      const evP = evList.filter((e) => !!e.img);
      const brI = imgs.current.broll || [];
      const si = d.segments.findIndex((g) => t >= g.start && t < g.end);
      const evPick = evP.length ? evP[cyc.i % evP.length] : null;
      let pic: HTMLImageElement | null = evPick ? (evPick.img as HTMLImageElement) : null;
      // evidence keeps the creator's choice (older uploads = original); auto B-roll is an illustration
      const picIllus = evPick ? mediaLabelOf(evPick, "original") === "illustration" : true;
      if (!pic) { for (let k = Math.max(0, si); k >= 0 && !pic; k--) pic = brI[k] || null; if (!pic) pic = (brI.find(Boolean) as HTMLImageElement) || null; }
      if (pic) {
        const u = t - STUDIO_HOLD - cyc.start, len = cyc.end - cyc.start;
        const al = Math.min(1, u / 0.45, (len - u) / 0.45);
        ctx.save(); ctx.globalAlpha = Math.max(0, al);
        ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
        cover(ctx, pic, 0, 0, W, H, 1.04 + 0.08 * (u / len));
        const g = ctx.createLinearGradient(0, H * 0.55, 0, H); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0.6)"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        if (picIllus) drawMediaBadge(ctx, bi(d, "am", "en") as "am" | "en", 36, MEDIA_BADGE_Y(safeTop(d)), FONT);
        ctx.restore();
        fullOn = al > 0.05;
      } else if (d.smartCuts !== false && si >= 0 && keyPhrase(d.segments[si]?.text || "")) {
        // no picture for this cutaway: a full-screen key-fact card, like a TV graphic
        const u = t - STUDIO_HOLD - cyc.start, len = cyc.end - cyc.start;
        const al = Math.min(1, u / 0.45, (len - u) / 0.45), e = 1 - Math.pow(1 - Math.min(1, Math.max(0, u / 0.6)), 3);
        ctx.save(); ctx.globalAlpha = Math.max(0, al);
        const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, "#0d2a21"); bg.addColorStop(1, "#04100c"); ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = "rgba(224,181,58,0.18)"; ctx.lineWidth = 2;
        for (let k = 0; k < 9; k++) { ctx.beginPath(); ctx.arc(W / 2, H * 0.30, 120 + k * 70 + 30 * (u / len), 0, Math.PI * 2); ctx.stroke(); }
        const accentC = d.style.accent || "#E0B53A";
        ctx.font = `700 30px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        const lab = bi(d, "ቁልፍ መረጃ", "KEY FACT"), lw = ctx.measureText(lab).width + 50;
        ctx.fillStyle = "#b3261e"; roundRect(ctx, W / 2 - lw / 2, H * 0.175 - 28 - 40 * (1 - e), lw, 56, 10); ctx.fill();
        ctx.fillStyle = "#fff"; ctx.fillText(lab, W / 2, H * 0.175 - 40 * (1 - e));
        // the whole sentence with the key fact — font shrinks until it all fits (never cut in the middle)
        const kt = keyFact(d.segments[si], t);
        let kfs = 50, kl: string[] = [];
        for (kfs = 50; kfs >= 26; kfs -= 2) { ctx.font = `800 ${kfs}px ${FONT}`; kl = wrap(ctx, kt, W - 120); if (kl.length * kfs * 1.3 <= H * 0.36) break; }
        const klh = Math.round(kfs * 1.3);
        kl.forEach((l, k) => { ctx.fillStyle = "#fff"; ctx.fillText(l, W / 2, H * 0.245 + k * klh + 30 * (1 - e)); });
        ctx.fillStyle = accentC; ctx.fillRect(W / 2 - 90, H * 0.245 + kl.length * klh - 14, 180 * e, 6);
        keyCardOn = al > 0.3;
        ctx.textAlign = "left"; ctx.restore();
        fullOn = al > 0.05;
      }
    }
    // keyword lower-third on the "over the shoulder" shot: the sentence's key phrase slides in for a few seconds
    if (!isLockedStudio(d) && d.smartCuts !== false && cyc?.kind === "ots" && d.segments.length) { // locked studio: no floating keyword strip
      // only a real key figure (a number) — otherwise the strip would just repeat the subtitle under it
      const si2 = d.segments.findIndex((g) => t >= g.start && t < g.end), kp = si2 >= 0 && /\d|[፩-፼]/.test(d.segments[si2].text) ? keyPhrase(d.segments[si2].text) : "";
      const u = t - STUDIO_HOLD - cyc.start;
      if (kp && u > 0.8 && u < 4.4) {
        const k = Math.min(1, (u - 0.8) / 0.4, (4.4 - u) / 0.4), e = 1 - Math.pow(1 - k, 3);
        ctx.save(); ctx.globalAlpha = k;
        ctx.font = `700 34px ${FONT}`;
        const kl = wrap(ctx, kp, W - 170).slice(0, 2), bw = Math.min(W - 72, Math.max(...kl.map((l) => ctx.measureText(l).width)) + 70), bh = 30 + kl.length * 46, by = H * 0.55;
        const bx = 36 - (1 - e) * (bw + 40);
        ctx.fillStyle = "rgba(6,18,14,0.88)"; roundRect(ctx, bx, by, bw, bh, 10); ctx.fill();
        ctx.fillStyle = d.style.accent || "#E0B53A"; ctx.fillRect(bx, by, 9, bh);
        ctx.fillStyle = "#fff"; ctx.textBaseline = "middle";
        kl.forEach((l, j) => ctx.fillText(l, bx + 34, by + 15 + 23 + j * 46));
        ctx.restore();
      }
    }

    // Creative Viral Director: this beat's layout (full picture / picture-in-picture / split / map / figure card)
    if (vOn) {
      drawViralStage(ctx, { W, H, t, total: tot, d, SC, A: vAssets.current, FONT, playing: vRun, exporting: !!offVoice.current });
      if (vRun && !offVoice.current && actx.current && d.viral!.sfx) { // live preview: soft cut sounds
        const lt = sfxClock.current; sfxClock.current = t;
        if (t > lt && t - lt < 0.5) for (const c of cutTimes(d.viral)) if (c.t > lt && c.t <= t) playSfx(actx.current, [actx.current.destination, ...(dest.current ? [dest.current] : [])], c.kind);
      }
    }

    // news chrome
    let chromeRight = 0; const st = safeTop(d); // right edge of the NEWS / LIVE chips: the logo must not cover them
    if (d.studio === "news" || liveDesk || photoDesk) {
      const l1 = bi(d, "ዜና", "NEWS"), l2 = bi(d, "ቀጥታ ዘገባ", "LIVE");
      ctx.font = `700 30px ${FONT}`; const w1 = ctx.measureText(l1).width + 48;
      ctx.fillStyle = "#b3261e"; roundRect(ctx, 36, 24 + st, w1, 56, 8); ctx.fill();
      ctx.fillStyle = "#fff"; ctx.textBaseline = "middle"; ctx.fillText(l1, 60, 53 + st);
      ctx.font = `600 24px ${FONT}`; const w2 = ctx.measureText(l2).width + 40;
      ctx.fillStyle = "rgba(0,0,0,0.78)"; roundRect(ctx, 36 + w1 + 10, 24 + st, w2, 56, 8); ctx.fill();
      ctx.fillStyle = "#fff"; ctx.fillText(l2, 36 + w1 + 30, 53 + st);
      chromeRight = 36 + w1 + 10 + w2;
      const cat = catOf(d.category);
      if (cat && cat.id !== "news") { const cl = bi(d, cat.label, cat.en); ctx.font = `700 22px ${FONT}`; const cw = ctx.measureText(cl).width + 32; ctx.fillStyle = cat.color; roundRect(ctx, 36, 88 + st, cw, 40, 8); ctx.fill(); ctx.fillStyle = "#fff"; ctx.fillText(cl, 52, 109 + st); }
    }
    if (d.studio === "news" && !ov.ticker && d.tickerMode !== "off") { // "ሙሉ በሙሉ ዝጋ" hides this small strip too
      const ty = H - 92 - stackGeom(d, ov, W, H).lift;
      ctx.fillStyle = "#0f3d30"; ctx.fillRect(0, ty, W, 60);
      ctx.font = `700 24px ${FONT}`;
      const tl = tickerLabelOf(d);
      const lw0 = Math.ceil(ctx.measureText(tl).width) + 44;
      ctx.fillStyle = accent; ctx.fillRect(0, ty, lw0, 60);
      ctx.fillStyle = "#111"; ctx.textAlign = "left"; ctx.fillText(tl, 22, ty + 31);
      ctx.save(); ctx.beginPath(); ctx.rect(lw0 + 6, ty, W - lw0 - 6, 60); ctx.clip();
      ctx.fillStyle = "#fff"; ctx.font = `500 26px ${FONT}`;
      const tick = (tickerHeads(d)[0] || "") + "   •   " + (d.check?.caption || "") + "   •   ";
      const tw = ctx.measureText(tick).width + 40;
      const off = (t * 90) % tw;
      ctx.fillText(tick, lw0 + 20 - off, ty + 31); ctx.fillText(tick, lw0 + 20 - off + tw, ty + 31);
      ctx.restore();
    } else if (d.studio === "panel" && !liveDesk) {
      const pl = bi(d, "የውይይት መድረክ", "DISCUSSION");
      ctx.font = `700 28px ${FONT}`; const pw = ctx.measureText(pl).width + 36;
      chromeRight = 36 + pw;
      ctx.fillStyle = accent; roundRect(ctx, 36, 24 + st, pw, 56, 8); ctx.fill();
      ctx.fillStyle = "#111"; ctx.textBaseline = "middle"; ctx.fillText(pl, 52, 53 + st);
    }

    // broadcast branding: TikTok Mizan logo (top-right), live clock, weather strip, scrolling breaking-news ticker
    drawBroadcast(ctx, { W, H, t, d, ov, logo, weather: imgs.current.weather, accent, FONT, avoidLeft: chromeRight, liveHeads: liveHeads.current });
    // (the old dark intro band is replaced by the full uncropped studio for the first STUDIO_HOLD seconds)

    // opening hook headline (default 10 s): a broadcast lower-third (BREAKING NEWS tab + headline + photo) over the
    // live studio — it is already on the very first frame, so the paused cover / thumbnail looks like a real newscast
    const hookDur = hookSecsOf(d);
    let hookH = 0;
    const g0 = stackGeom(d, ov, W, H);
    const x0 = 24, x1 = W - Math.max(24, g0.rightPad); // stay clear of TikTok's right-side buttons
    const stackBottom = ov.ticker || ov.weather ? g0.top - 12 : H - (d.studio === "news" ? 110 : 80) - g0.lift;
    /** Broadcast lower-third (red tab + white headline panel + optional photo), stacked above the ticker. Returns its height. */
    const lowerThird = (o: { main: string; sub?: string; pic?: Drawable | null; label: string; al: number; e: number; zoom?: number; tabColor?: string }) => {
      const picW = o.pic ? 150 : 0, picGap = o.pic ? 14 : 0, padX = 20;   // slim: keeps the anchor in view
      const maxW = x1 - x0 - padX * 2 - 8 - picW - picGap;
      // shrink the font until the WHOLE text fits (never cut a sentence off)
      const fit = (txt: string, sizes: number[], maxL: number, weight: number) => {
        let ls: string[] = [], f = sizes[0];
        for (f of sizes) { ctx.font = `${weight} ${f}px ${FONT}`; ls = wrap(ctx, txt, maxW); if (ls.length <= maxL) break; }
        return { ls, f };
      };
      const A = fit(o.main, [34, 31, 29, 27, 25, 23, 21], 2, 800);
      const B = o.sub ? fit(o.sub, [22, 20, 18, 17], 1, 600) : { ls: [] as string[], f: 0 };
      const lh = Math.round(A.f * 1.24), lh2 = Math.round(B.f * 1.3), pad = 11;
      const textH = A.ls.length * lh + B.ls.length * lh2 + (B.ls.length ? 6 : 0);
      const bh = Math.max(textH + pad * 2, o.pic ? 104 : 0);
      const tabH = 30;
      const hy = stackBottom - hookH - bh;
      const { al, e } = o;
      ctx.save(); ctx.globalAlpha = al; ctx.textBaseline = "middle"; ctx.textAlign = "left";
      ctx.font = `800 19px ${FONT}`; const lw = ctx.measureText(o.label).width + 48;
      const tw = lw * e;
      ctx.fillStyle = o.tabColor || "#c4161c"; ctx.fillRect(x0, hy - tabH, tw, tabH);
      ctx.beginPath(); ctx.moveTo(x0 + tw, hy - tabH); ctx.lineTo(x0 + tw + 14, hy - tabH); ctx.lineTo(x0 + tw, hy); ctx.closePath(); ctx.fill();
      ctx.save(); ctx.beginPath(); ctx.rect(x0, hy - tabH, tw, tabH); ctx.clip();
      ctx.fillStyle = "#fff"; ctx.globalAlpha = al * (0.55 + 0.45 * Math.abs(Math.sin(t * 3))); ctx.beginPath(); ctx.arc(x0 + 18, hy - tabH / 2, 6, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = al;
      ctx.fillText(o.label, x0 + 34, hy - tabH / 2 + 1); ctx.restore();
      const pw = (x1 - x0) * e;
      ctx.save(); ctx.beginPath(); ctx.rect(x0, hy, pw, bh); ctx.clip();
      ctx.shadowColor = "rgba(0,0,0,0.35)"; ctx.shadowBlur = 18; ctx.fillStyle = "#ffffff"; ctx.fillRect(x0, hy, x1 - x0, bh); ctx.shadowBlur = 0;
      ctx.fillStyle = accent; ctx.fillRect(x0, hy, 8, bh);
      ctx.fillStyle = "#0b0d12"; ctx.fillRect(x0, hy + bh - 4, x1 - x0, 4);
      if (o.pic) {
        const px = x0 + padX, py = hy + 12, ph = bh - 24;
        ctx.save(); roundRect(ctx, px, py, picW, ph, 6); ctx.clip();
        cover(ctx, o.pic, px, py, picW, ph, o.zoom || 1.04); ctx.restore();
      }
      const tx = x0 + padX + 8 + picW + picGap, ty0 = hy + (bh - textH) / 2;
      ctx.fillStyle = "#0b0d12"; ctx.font = `800 ${A.f}px ${FONT}`;
      A.ls.forEach((l, i) => ctx.fillText(l, tx, ty0 + lh / 2 + i * lh));
      if (B.ls.length) { ctx.fillStyle = "#3d4450"; ctx.font = `600 ${B.f}px "Inter", ${FONT}`; B.ls.forEach((l, i) => ctx.fillText(l, tx, ty0 + A.ls.length * lh + 6 + lh2 / 2 + i * lh2)); }
      ctx.restore();
      ctx.restore(); ctx.textAlign = "left";
      return bh + tabH + 8;
    };
    // opening hook headline (default 10 s): BREAKING NEWS lower-third over the live studio, already on the first frame
    const hookOn = !!hookDur && t < hookDur;
    if (hookOn) {
      const hp = textPieces(d, stripSource(d.script!.hook), d.i18n?.hook);
      // picture for the headline banner: an evidence photo (unless it is already on the studio screen) or the first B-roll image
      const brl = imgs.current.broll.filter(Boolean) as HTMLImageElement[];
      const evImgs = evList.map((e) => e.img).filter(Boolean) as HTMLImageElement[];
      const onScreen = scene && (evImgs.length > 0 || (d.studio !== "panel" && brl.length > 0));
      const pic = fullOn || onScreen ? null : evImgs[0] || brl[0] || null;
      // on the paused cover (t = 0) it is fully shown; when playing it slides in with the opening sting
      const e = t <= 0.001 ? 1 : 1 - Math.pow(1 - Math.min(1, Math.max(0, (t - 0.35) / 0.55)), 3);
      const al = Math.max(0, Math.min(1, (hookDur - t) / 0.4));
      hookH += lowerThird({ main: hp[0], sub: hp[1], pic, label: bi(d, "ሰበር ዜና", "BREAKING NEWS"), al, e, zoom: 1.04 + 0.06 * Math.min(1, t / hookDur) });
    }
    // full-frame picture shot: the story headline as a broadcast lower-third
    if (fullOn && !hookOn && cyc && d.script?.title) {
      const u = t - STUDIO_HOLD - cyc.start, len = cyc.end - cyc.start;
      const k = Math.min(1, Math.max(0, (u - 0.2) / 0.5)), e = 1 - Math.pow(1 - k, 3);
      const tp = textPieces(d, stripSource(d.script.title), d.i18n?.title);
      hookH += lowerThird({ main: tp[0], sub: tp[1], label: bi(d, "ዜና", "NEWS"), al: Math.max(0, Math.min(1, (len - u) / 0.4)), e });
    }
    // rotating sponsor card: slides in for 6 s every 24 s (from 22 s, i.e. well after the mid-roll break), never over the
    // opening headline, the full-frame picture shot or the studio hold, so the screen never gets crowded
    const spn = sponsorOf(d);
    if (spn && spn.banner !== false && !hold && !hookOn && !fullOn && t >= 22) {
      const ph = (t - 22) % 24;
      if (ph < 6) {
        const k = Math.min(1, ph / 0.45), e = 1 - Math.pow(1 - k, 3);
        const vEl = spn.isVideo && spn.url ? clipEls.current.get(spn.url) : null;
        const thumb: Drawable | null = spn.isVideo ? (vEl && vEl.readyState >= 2 ? vEl : null) : imgs.current.spImg;
        const main = (spn.text || spn.name || "").trim() || "ማስታወቂያ";
        const sub = [spn.textEn, spn.text && spn.name ? spn.name : ""].filter(Boolean).join(" · ");
        hookH += lowerThird({ main, sub, pic: thumb, label: bi(d, "ማስታወቂያ", "SPONSORED"), al: Math.max(0, Math.min(1, (6 - ph) / 0.4)), e, tabColor: "#b7791f" });
      }
    }

    // opening sting (first STUDIO_HOLD s): brand light rules + a light sweep over the live studio — no dark box
    if (liveHold && t < STUDIO_HOLD && t > 0.02) {
      ctx.save();
      ["#25F4EE", "#FE2C55", accent].forEach((c, k) => {
        const p = ease((t - 0.05 - k * 0.08) / 0.6), bw = W * p, al = 1 - ease((t - 1.3) / 0.6);
        ctx.globalAlpha = 0.9 * al; ctx.fillStyle = c;
        ctx.fillRect(k % 2 ? W - bw : 0, 150 + safeTop(d) + k * 6, bw, 3);
      });
      const sw = (t - 0.3) / 1.1;
      if (sw > 0 && sw < 1) { const x = -220 + sw * (W + 440), gg = ctx.createLinearGradient(x - 110, 0, x + 110, 0); gg.addColorStop(0, "rgba(255,255,255,0)"); gg.addColorStop(0.5, "rgba(255,255,255,0.16)"); gg.addColorStop(1, "rgba(255,255,255,0)"); ctx.globalAlpha = 1; ctx.fillStyle = gg; ctx.fillRect(0, 0, W, H); }
      ctx.restore();
    }
    // closing banner (last STUDIO_HOLD s): ሚዛን ሚዲያ / MIZAN MEDIA over the pull-back to the wide studio
    const outroOn = liveHold && t > tot - STUDIO_HOLD;
    if (outroOn) {
      const k = ease((t - (tot - STUDIO_HOLD)) / 0.6), mlogo = imgs.current.mlogo;
      const bw = Math.min(W - 72, 560), bh = 250, bx = (W - bw) / 2, by = stackBottom - hookH - bh - 20 + (1 - k) * 40;
      ctx.save(); ctx.globalAlpha = k;
      ctx.shadowColor = "rgba(0,0,0,0.5)"; ctx.shadowBlur = 24;
      const g = ctx.createLinearGradient(bx, by, bx, by + bh); g.addColorStop(0, "rgba(10,14,22,0.92)"); g.addColorStop(1, "rgba(18,24,36,0.92)");
      ctx.fillStyle = g; roundRect(ctx, bx, by, bw, bh, 18); ctx.fill(); ctx.shadowBlur = 0;
      ctx.strokeStyle = accent; ctx.lineWidth = 3; roundRect(ctx, bx, by, bw, bh, 18); ctx.stroke();
      const ls = 170;
      if (mlogo) ctx.drawImage(mlogo, bx + 24, by + (bh - ls * (mlogo.height / mlogo.width)) / 2, ls, ls * (mlogo.height / mlogo.width));
      const tx = bx + (mlogo ? 24 + ls + 20 : bw / 2), al = mlogo ? "left" : "center";
      ctx.textAlign = al as CanvasTextAlign; ctx.textBaseline = "middle";
      ctx.fillStyle = accent; ctx.font = `900 50px ${FONT}`; ctx.fillText("ሚዛን ሚዲያ", tx, by + 70);
      ctx.fillStyle = "#ffffff"; ctx.font = `900 38px "Inter", ${FONT}`; ctx.fillText("MIZAN MEDIA", tx, by + 122);
      ctx.fillStyle = "rgba(255,255,255,0.8)"; ctx.font = `600 22px ${FONT}`; ctx.fillText("እውነት • ፍትህ • ሚዛናዊ መረጃ", tx, by + 170);
      ctx.fillStyle = "rgba(255,255,255,0.65)"; ctx.font = `600 20px "Inter", ${FONT}`; ctx.fillText("GLOBAL NEWS & COMMENTARY", tx, by + 204);
      ctx.restore(); ctx.textAlign = "left";
    }

    // lower third (solo/news)
    if (d.style.lowerName && d.studio !== "panel" && !hideCenter && !fullOn && isLockedStudio(d)) {
      // compact name tag, bottom-left: under the left wall (ends y≈735), over the desk edge — never on her chest
      const y = 744;
      ctx.font = `700 22px ${FONT}`; ctx.textBaseline = "middle";
      const nw = Math.max(ctx.measureText(d.style.lowerName).width, 120) + 30;
      ctx.fillStyle = "#ffffff"; roundRect(ctx, 24, y, nw, 36, 5); ctx.fill();
      ctx.fillStyle = accent; ctx.fillRect(24, y, 6, 36);
      ctx.fillStyle = "#0f3d30"; ctx.fillText(d.style.lowerName, 40, y + 19);
      if (d.style.lowerRole) {
        ctx.font = `600 15px ${FONT}`;
        const rw = ctx.measureText(d.style.lowerRole).width + 24;
        ctx.fillStyle = "#0f3d30"; roundRect(ctx, 24, y + 38, rw, 24, 5); ctx.fill();
        ctx.fillStyle = "#fff"; ctx.fillText(d.style.lowerRole, 36, y + 51);
      }
    } else if (d.style.lowerName && d.studio !== "panel" && !hideCenter && !fullOn) {
      const y = (scene ? FRONT_Y - 150 : cy + r + 50) - Math.round(stackGeom(d, ov, W, H).lift * 0.98);
      ctx.font = `700 34px ${FONT}`;
      const nw = Math.max(ctx.measureText(d.style.lowerName).width, 200) + 50;
      ctx.fillStyle = "#ffffff"; roundRect(ctx, 50, y, nw, 58, 6); ctx.fill();
      ctx.fillStyle = accent; ctx.fillRect(50, y, 10, 58);
      ctx.fillStyle = "#0f3d30"; ctx.textBaseline = "middle"; ctx.fillText(d.style.lowerName, 78, y + 30);
      if (d.style.lowerRole) {
        ctx.font = `500 24px ${FONT}`;
        const rw = ctx.measureText(d.style.lowerRole).width + 40;
        ctx.fillStyle = "#0f3d30"; roundRect(ctx, 50, y + 62, rw, 42, 6); ctx.fill();
        ctx.fillStyle = "#fff"; ctx.fillText(d.style.lowerRole, 70, y + 84);
      }
    }

    // panel: name + title lower-third for both presenters (the one who is speaking is highlighted)
    if (d.studio === "panel" && !hideCenter && scene) {
      const spk = seg?.speaker || "A";
      const nameB = anchorName(d, "B");
      drawNameBar(ctx, { W, y: FRONT_Y - 150 - Math.round(stackGeom(d, ov, W, H).lift * 0.98), side: "left", name: anchorName(d, "A"), title: d.style.titleA, accent, FONT, active: spk === "A" });
      drawNameBar(ctx, { W, y: FRONT_Y - 150 - Math.round(stackGeom(d, ov, W, H).lift * 0.98), side: "right", name: nameB, title: d.style.titleB, accent, FONT, active: spk === "B" });
    }

    // subtitles
    const hookShown = !!hookDur && t < hookDur;
    if (seg && !hookShown && !outroOn && !keyCardOn) { // the BREAKING lower-third / key-fact card already carries the text while it shows
      const anim = d.style.textAnim || "none";
      const into = t - seg.start, span = Math.max(0.1, seg.end - seg.start);
      const pop = anim === "pop" ? Math.min(1, 0.6 + into / 0.2 * 0.4) : 1;
      const fs = d.style.fontSize * pop;
      ctx.font = `700 ${fs}px ${FONT}`;
      // show at most 2 lines at a time (paged through the segment) so the studio and presenter stay visible
      const segI = d.segments.indexOf(seg);
      // TikTok safe zone: keep captions clear of the right-side action buttons
      const geoS = stackGeom(d, ov, W, H), sx0 = 36, sx1 = W - Math.max(36, geoS.rightPad), scx = (sx0 + sx1) / 2, avail = sx1 - sx0 - 28;
      const pieces = textPieces(d, seg.text, i18nOk(d) && segI >= 0 ? d.i18n!.segments[segI] : undefined);
      const allLines = wrap(ctx, pieces[0], avail);
      const pages = Math.max(1, Math.ceil(allLines.length / 2));
      // exact: the page holding the word being spoken right now (word times come from the voice itself)
      const wt = pieces[0] === seg.text && seg.words && seg.words.length ? seg.words : null;
      const wordNow = wt ? Math.max(0, wt.findIndex((w, i) => t < (wt[i + 1]?.[0] ?? Infinity))) : -1;
      const lineOfWord = (wi0: number) => { let c = 0; for (let li = 0; li < allLines.length; li++) { c += allLines[li].split(/\s+/).filter(Boolean).length; if (wi0 < c) return li; } return allLines.length - 1; };
      const pg = wt ? Math.min(pages - 1, Math.floor(lineOfWord(wordNow) / 2)) : Math.min(pages - 1, Math.floor((into / span) * pages));
      const lines = allLines.slice(pg * 2, pg * 2 + 2);
      const lh = fs * 1.35;
      // second language (smaller, under the main text) when both are shown
      const fs2 = Math.max(24, fs * 0.62), lh2 = fs2 * 1.3;
      let exLines: string[] = [];
      if (pieces[1]) {
        ctx.font = `600 ${fs2}px "Inter", ${FONT}`;
        const all2 = wrap(ctx, pieces[1], avail), pages2 = Math.max(1, Math.ceil(all2.length / 2));
        const pg2 = Math.min(pages2 - 1, Math.floor((into / span) * pages2));
        exLines = all2.slice(pg2 * 2, pg2 * 2 + (lines.length > 1 ? 1 : 2)).slice(0, lines.length > 1 ? 1 : 2);
        ctx.font = `700 ${fs}px ${FONT}`;
      }
      const exH = exLines.length ? exLines.length * lh2 + 8 : 0;
      const geo = stackGeom(d, ov, W, H);
      const bottomPad = (ov.ticker || ov.weather ? H - geo.top + 16 : (d.studio === "news" ? 150 : 110) + geo.lift) + hookH; // sit above the hook banner while it shows
      const baseY = d.style.position === "mid" ? H * 0.72 : H - bottomPad - lines.length * lh - exH + lh / 2;
      ctx.textBaseline = "middle"; ctx.lineJoin = "round";
      if (scene || d.studio !== "solo") {
        // broadcast caption box so the text stays readable over busy backdrops (e.g. the logo/slogan painted on the studio wall)
        let mw = 0; lines.forEach((l) => (mw = Math.max(mw, ctx.measureText(l).width)));
        if (exLines.length) { ctx.font = `600 ${fs2}px "Inter", ${FONT}`; exLines.forEach((l) => (mw = Math.max(mw, ctx.measureText(l).width))); ctx.font = `700 ${fs}px ${FONT}`; }
        const bw = Math.min(sx1 - sx0, mw + 50), bx = scx - bw / 2, by = baseY - lh / 2 - 12, bh = lines.length * lh + exH + 24;
        ctx.save(); ctx.fillStyle = scene ? "rgba(8,12,20,0.62)" : "rgba(8,12,20,0.72)"; roundRect(ctx, bx, by, bw, bh, 14); ctx.fill();
        ctx.fillStyle = accent; ctx.fillRect(bx, by + 10, 6, bh - 20); ctx.restore();
      }
      const pageText = lines.join(" ");
      const totalWords = pageText.split(/\s+/).filter(Boolean).length || 1;
      const pInto = (into / span) * pages - pg;
      const before = wt ? allLines.slice(0, pg * 2).join(" ").split(/\s+/).filter(Boolean).length : 0;
      const spoken = anim === "karaoke" ? (wt ? (t < wt[0][0] ? 0 : wordNow - before + 1) : Math.floor(pInto * totalWords) + 1) : totalWords;
      let wi = 0;
      lines.forEach((l, i) => {
        const y = baseY + i * lh;
        const words = l.split(/\s+/);
        const full = ctx.measureText(l).width;
        let x = scx - full / 2;
        ctx.textAlign = "left";
        words.forEach((w, j) => {
          const piece = j < words.length - 1 ? w + " " : w;
          ctx.lineWidth = Math.max(6, fs / 6); ctx.strokeStyle = "rgba(0,0,0,0.9)"; ctx.strokeText(piece, x, y);
          const lit = wi < spoken;
          ctx.fillStyle = seg.kind === "cta" ? accent : anim === "karaoke" ? (lit ? accent : "#ffffff") : "#ffffff";
          if (anim === "karaoke" && seg.kind !== "cta") ctx.fillStyle = lit ? accent : "#ffffff";
          ctx.fillText(piece, x, y);
          x += ctx.measureText(piece).width; wi++;
        });
      });
      if (exLines.length) {
        ctx.font = `600 ${fs2}px "Inter", ${FONT}`; ctx.textAlign = "center"; ctx.lineWidth = Math.max(4, fs2 / 6); ctx.strokeStyle = "rgba(0,0,0,0.9)";
        exLines.forEach((l, i) => { const y2 = baseY + lines.length * lh - lh / 2 + 8 + lh2 / 2 + i * lh2; ctx.strokeText(l, scx, y2); ctx.fillStyle = "#e8eefc"; ctx.fillText(l, scx, y2); });
      }
      ctx.textAlign = "left";
    }

    if (vOn) drawViralTop(ctx, { W, H, t, total: tot, d, SC, A: vAssets.current, FONT, playing: vRun, exporting: !!offVoice.current, safeTop: st });

    // progress
    const p = Math.min(1, t / duration());
    ctx.fillStyle = "rgba(255,255,255,0.25)"; ctx.fillRect(0, H - 8, W, 8);
    ctx.fillStyle = accent; ctx.fillRect(0, H - 8, W * p, 8);
  }

  // redraw on data change when idle
  useEffect(() => {
    let cancelled = false;
    const f = data.style.font || "Noto Sans Ethiopic";
    (document as any).fonts?.load(`700 40px "${f}"`, "ሀለ").finally(() => { if (!cancelled && !playing) draw(0.0); });
    if (!playing) draw(0);
    return () => { cancelled = true; };
  });

  function ensureCtx() {
    if (!actx.current) {
      const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
      const ac: AudioContext = new Ctx();
      const an = ac.createAnalyser(); an.fftSize = 64;
      const ds = ac.createMediaStreamDestination();
      actx.current = ac; analyser.current = an; dest.current = ds;
    }
    if (audio.current && !srcBound.current) {
      const ac = actx.current!;
      const src = ac.createMediaElementSource(audio.current);
      src.connect(analyser.current!); analyser.current!.connect(ac.destination); analyser.current!.connect(dest.current!);
      const va = ac.createAnalyser(); va.fftSize = 1024; va.smoothingTimeConstant = 0.2; src.connect(va); voiceAn.current = va;
      srcBound.current = true;
    }
    actx.current!.resume();
  }

  /** Full-screen commercial: sponsor photo/clip, "ማስታወቂያ • SPONSORED" tag, ad text card and a countdown, inside the safe zone. */
  function drawAdBreak(ctx: CanvasRenderingContext2D, d: ProjectData, accent: string, FONT: string) {
    const ab = adBreak.current!; const sp = d.sponsor || {};
    const el = (performance.now() - ab.startedAt) / 1000, left = Math.max(0, ab.len - el);
    const media0: Drawable | null = ab.v && ab.v.readyState >= 2 ? ab.v : imgs.current.spImg;
    ctx.fillStyle = "#0a0d12"; ctx.fillRect(0, 0, W, H);
    if (media0) cover(ctx, media0, 0, 0, W, H, ab.v ? 1 : 1.03 + 0.05 * Math.min(1, el / ab.len));
    else { const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, "#1b2a22"); g.addColorStop(1, "#0a0d12"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
    const g2 = ctx.createLinearGradient(0, H * 0.45, 0, H); g2.addColorStop(0, "rgba(0,0,0,0)"); g2.addColorStop(1, "rgba(0,0,0,0.75)"); ctx.fillStyle = g2; ctx.fillRect(0, 0, W, H);
    const st = safeTop(d), geo = stackGeom(d, overlayOf(d), W, H);
    // tag + countdown
    const tag = "ማስታወቂያ • SPONSORED";
    ctx.font = `800 24px ${FONT}`; ctx.textBaseline = "middle"; ctx.textAlign = "left";
    const tw = ctx.measureText(tag).width + 40;
    ctx.fillStyle = "#b7791f"; roundRect(ctx, 36, 24 + st, tw, 50, 8); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.fillText(tag, 56, 50 + st);
    ctx.fillStyle = "rgba(0,0,0,0.55)"; roundRect(ctx, 36 + tw + 10, 24 + st, 50, 50, 25); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.fillText(String(Math.ceil(left)), 36 + tw + 35, 50 + st); ctx.textAlign = "left";
    ctx.fillStyle = "rgba(255,255,255,0.25)"; ctx.fillRect(36, 82 + st, tw + 60, 5);
    ctx.fillStyle = accent; ctx.fillRect(36, 82 + st, (tw + 60) * Math.min(1, el / ab.len), 5);
    // ad text card (bottom, clear of TikTok's buttons and caption)
    const main = (sp.text || "").trim(), sub = (sp.textEn || "").trim(), name = (sp.name || "").trim();
    if (main || sub || name) {
      const x0 = 36, x1 = W - Math.max(36, geo.rightPad), maxW = x1 - x0 - 48;
      let f = 44, ls: string[] = [];
      for (f of [44, 40, 36, 32, 28]) { ctx.font = `800 ${f}px ${FONT}`; ls = wrap(ctx, main || name, maxW); if (ls.length <= 3) break; }
      ctx.font = `600 24px "Inter", ${FONT}`; const ls2 = sub ? wrap(ctx, sub, maxW).slice(0, 2) : [];
      const lh = Math.round(f * 1.25), bh = ls.length * lh + ls2.length * 32 + (name && main ? 40 : 0) + 40;
      const by = H - SAFE_LIFT - 40 - bh;
      const k = Math.min(1, el / 0.4), e = 1 - Math.pow(1 - k, 3);
      ctx.save(); ctx.globalAlpha = e; ctx.translate(0, (1 - e) * 40);
      ctx.fillStyle = "rgba(255,255,255,0.95)"; roundRect(ctx, x0, by, x1 - x0, bh, 16); ctx.fill();
      ctx.fillStyle = "#b7791f"; ctx.fillRect(x0, by + 16, 8, bh - 32);
      let y = by + 20 + lh / 2;
      ctx.fillStyle = "#0b0d12"; ctx.font = `800 ${f}px ${FONT}`; ls.forEach((l) => { ctx.fillText(l, x0 + 28, y); y += lh; });
      ctx.fillStyle = "#3d4450"; ctx.font = `600 24px "Inter", ${FONT}`; ls2.forEach((l) => { ctx.fillText(l, x0 + 28, y - lh / 2 + 16); y += 32; });
      if (name && main) { ctx.fillStyle = "#b7791f"; ctx.font = `700 24px ${FONT}`; ctx.fillText(name, x0 + 28, y - lh / 2 + 22); }
      ctx.restore();
    }
    if (imgs.current.logo) { const lg = imgs.current.logo, lw = 110, lh2 = (lg.height / lg.width) * lw; ctx.globalAlpha = 0.9; ctx.drawImage(lg, W - 24 - lw, 20 + st, lw, lh2); ctx.globalAlpha = 1; }
  }
  /** When the commercial starts: the first sentence boundary at/after ~15 s (or the set time), never in the last 4 s. */
  function adAt(): number {
    const d = dataRef.current, sp = sponsorOf(d);
    if (!sp || sp.midroll === false) return -1;
    const tot = duration(); if (tot < 12) return -1;
    const target = Math.min(sp.at ?? 15, tot * 0.6);
    const seg = d.segments.find((g) => g.start >= target - 0.5 && g.start <= tot - 4);
    return seg ? seg.start : d.segments.length ? -1 : target;
  }
  function startAd(t: number) {
    const sp = dataRef.current.sponsor || {};
    adDone.current = true;
    audio.current?.pause(); video.current?.pause();
    let v: HTMLVideoElement | null = null;
    if (sp.isVideo && sp.url) { v = clipEl(sp.url); try { v.currentTime = 0; } catch {} v.play().catch(() => {}); }
    adBreak.current = { startedAt: performance.now(), len: Math.max(3, Math.min(8, Number(sp.secs) || 4)), t, v };
  }
  function endAd() {
    const ab = adBreak.current; if (!ab) return;
    try { ab.v?.pause(); } catch {}
    adBreak.current = null;
    const d = dataRef.current, a = audio.current;
    if (a && d.audioUrl && !a.ended) a.play().catch(() => {});
    else if (clock.current.running) clock.current.start += performance.now() - ab.startedAt; // clock mode: skip the pause
    if (video.current && d.bgVideoUrl) video.current.play().catch(() => {});
  }

  /** One hidden <video> per clip url; its sound is routed through the same graph as the narration so it is recorded too. */
  function clipEl(url: string): HTMLVideoElement {
    let v = clipEls.current.get(url);
    if (v) return v;
    v = document.createElement("video");
    v.crossOrigin = "anonymous"; v.playsInline = true; v.preload = "auto"; v.src = media(url);
    try {
      ensureCtx();
      const ac = actx.current!, g = ac.createGain(); g.gain.value = 1;
      ac.createMediaElementSource(v).connect(g); g.connect(ac.destination); g.connect(dest.current!);
    } catch {}
    clipEls.current.set(url, v);
    return v;
  }
  function endInset() {
    const it = inset.current; if (!it) return;
    if (isPersonClip(it.clip)) insetOut.current = performance.now();
    try { it.v.pause(); } catch {}
    inset.current = null;
    const a = audio.current;
    if (a && dataRef.current.audioUrl && !a.ended) a.play().catch(() => {});
  }
  function dueClip(t: number): number {
    const d = dataRef.current, cl = d.clips || [];
    if (!d.audioUrl || !cl.length) return -1;
    const n = d.segments.length, lastEnd = n ? d.segments[n - 1].end : duration();
    for (let i = 0; i < cl.length; i++) {
      if (doneClips.current.has(i) || !cl[i].url) continue;
      const trig = cl[i].at >= n ? lastEnd : d.segments[Math.max(0, cl[i].at)].start;
      if (t >= trig - 0.03) return i;
    }
    return -1;
  }
  function startInset(i: number) {
    const clip = dataRef.current.clips![i];
    doneClips.current.add(i);
    const v = clipEl(clip.url);
    audio.current?.pause(); video.current?.pause();
    try { v.currentTime = Math.max(0, clip.start || 0); } catch {}
    v.play().catch(() => {});
    const len = clip.len && clip.len > 0 ? clip.len : Math.min(20, Number.isFinite(v.duration) && v.duration > 0 ? v.duration - (clip.start || 0) : 10);
    inset.current = { v, startedAt: performance.now(), len, clip };
    if (music.current && actx.current) music.current.gain.gain.setTargetAtTime((dataRef.current.music?.volume ?? 0.3) * music.current.scale * 0.1, actx.current.currentTime, 0.1);
  }

  /** Host / guest cut-away graphics, drawn over the finished frame (so the phone recording has them too):
   *  a branded wipe in (first 0.6 s), the name + role lower-third, and a wipe back to the anchor after it ends. */
  const SWAP = 0.6;
  function drawSwap() {
    const c = canvas.current; if (!c) return;
    const ctx = c.getContext("2d")!; const d = dataRef.current, FONT = fontOf(d.style.font), accent = d.style.accent || "#E0B53A";
    const it = inset.current, nowMs = performance.now();
    let k = -1; // wipe progress 0..1 (cover then uncover)
    if (it && isPersonClip(it.clip)) {
      const e = (nowMs - it.startedAt) / 1000;
      if (e < SWAP) k = e / SWAP;
      const cl = it.clip!, nm = (cl.person || "").trim(), rl = (cl.role || (cl.kind === "guest" ? "እንግዳ" : "ጋዜጠኛ")).trim();
      if (nm && e > 0.7 && e < Math.min(it.len, 8.5)) { // lower-third slides in, holds, slides out
        const a = Math.min(1, (e - 0.7) / 0.35, (Math.min(it.len, 8.5) - e) / 0.35);
        const g = stackGeom(d, overlayOf(d), W, H);
        ctx.save(); ctx.globalAlpha = a; ctx.translate(-(1 - a) * 60, 0);
        drawNameBar(ctx, { W, y: g.top - 150, side: "left", name: nm, title: rl, accent, FONT, maxW: 460 });
        ctx.restore();
      }
    } else if (insetOut.current && !it) {
      const e = (nowMs - insetOut.current) / 1000;
      if (e < SWAP) k = e / SWAP; else insetOut.current = 0;
    }
    if (k < 0) return;
    // two-colour diagonal panels sweep in from the left, cover the frame, and sweep away to the right, with the emblem at the peak
    const kk = k * 1.08, cl01 = (x: number) => Math.max(0, Math.min(1, x)), xs = -0.45 * H, xe = W + 0.45 * H, sk = 0.22 * H;
    ctx.save();
    const band = (col: string, lag: number) => {
      const lead = xs + (xe - xs) * ease(cl01(kk * 2 - lag)), trail = xs + (xe - xs) * ease(cl01(kk * 2 - 1 - lag));
      if (lead <= trail) return;
      ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(trail + sk, 0); ctx.lineTo(lead + sk, 0); ctx.lineTo(lead - sk, H); ctx.lineTo(trail - sk, H); ctx.closePath(); ctx.fill();
    };
    band(accent, 0); band("#0f3d30", 0.14);
    const cover = ease(cl01(kk * 2 - 0.14)) - ease(cl01(kk * 2 - 1));
    const lg = imgs.current.logo || imgs.current.mlogo;
    if (cover > 0.75 && lg && lg.width) { const s = 230; ctx.globalAlpha = Math.min(1, (cover - 0.75) / 0.2); ctx.drawImage(lg, W / 2 - s / 2, H / 2 - s / 2, s, s); }
    ctx.restore();
  }

  function loop() {
    if (adBreak.current) {
      const ab = adBreak.current;
      if ((performance.now() - ab.startedAt) / 1000 >= ab.len) endAd();
      draw(now()); raf.current = requestAnimationFrame(loop); return;
    }
    const t = now();
    const aT = adDone.current ? -1 : adAt();
    if (aT >= 0 && t >= aT - 0.03 && !inset.current) { startAd(t); draw(t); raf.current = requestAnimationFrame(loop); return; }
    if (inset.current) {
      const it = inset.current;
      if (it.v.ended || (performance.now() - it.startedAt) / 1000 >= it.len) endInset();
      draw(t); drawSwap(); raf.current = requestAnimationFrame(loop); return;
    }
    const due = dueClip(t);
    if (due >= 0) { startInset(due); draw(t); drawSwap(); raf.current = requestAnimationFrame(loop); return; }
    const v = video.current;
    if (v && dataRef.current.bgVideoUrl && dataRef.current.audioUrl && dataRef.current.ownVoice && Math.abs(v.currentTime - t) > 0.3 && v.duration > t) v.currentTime = t;
    draw(t); if (insetOut.current) drawSwap();
    // with a voice track, play it to its real end (a too-short stored duration must never cut the sign-off)
    const a = audio.current, hasVoice = !!(a && dataRef.current.audioUrl);
    if (hasVoice ? a!.ended || (Number.isFinite(a!.duration) && t >= a!.duration - 0.02) : t >= duration()) { stopInternal(); draw(0); return; }
    raf.current = requestAnimationFrame(loop);
  }

  function stopInternal() {
    cancelAnimationFrame(raf.current);
    clock.current.running = false;
    if (audio.current) { audio.current.pause(); }
    if (video.current) { video.current.pause(); }
    if (studioVid.current) { studioVid.current.pause(); }
    if (inset.current) { try { inset.current.v.pause(); } catch {} inset.current = null; }
    if (adBreak.current) { try { adBreak.current.v?.pause(); } catch {} adBreak.current = null; }
    if (music.current) { music.current.stop(); music.current = null; }
    setPlaying(false);
  }

  async function play() {
    stopInternal();
    const d = dataRef.current;
    const m = d.music;
    const wantsMusic = !!m && m.style !== "none" && (m.style !== "custom" || !!m.url);
    if (d.audioUrl || wantsMusic) { try { ensureCtx(); } catch {} }
    if (wantsMusic && actx.current) {
      const outs = [actx.current.destination, dest.current!];
      music.current = m!.style === "custom" ? startCustomMusic(actx.current, outs, m!.url!, m!.volume ?? 0.3) : startMusic(actx.current, outs, m!.style, m!.volume ?? 0.3);
    }
    doneClips.current = new Set(); inset.current = null; insetOut.current = 0; adDone.current = false; adBreak.current = null;
    (d.clips || []).forEach((c) => c.url && clipEl(c.url)); // preload so the cut-in is instant
    const spn = sponsorOf(d); if (spn?.isVideo && spn.url) clipEl(spn.url);
    if (video.current && d.bgVideoUrl) { video.current.currentTime = 0; video.current.play().catch(() => {}); }
    if (studioVid.current && isLockedStudio(d)) { studioVid.current.currentTime = 0; studioVid.current.play().catch(() => {}); }
    if (d.audioUrl && audio.current) {
      audio.current.currentTime = 0;
      await audio.current.play();
    } else {
      clock.current = { start: performance.now(), running: true };
    }
    setPlaying(true);
    raf.current = requestAnimationFrame(loop);
  }

  // ---------- fast export: draw every frame off-screen at full speed and encode with the device's H.264 encoder ----------
  async function renderFast(onProgress: (p: number, stage?: string) => void, cancelled: () => boolean): Promise<FastRender | null> {
    const VE = (window as any).VideoEncoder, VF = (window as any).VideoFrame;
    const d = dataRef.current;
    if (!VE || !VF || (d.clips || []).some((c) => c.url)) return null;      // cut-in clips need real-time playback
    let cfg: any = null;
    const SC = isLockedStudio(d) ? STUDIO_VIDEO.w / W : 1, OW = W * SC, OH = H * SC; // locked studio: native 1080×1920, high bitrate
    for (const codec of SC > 1 ? ["avc1.640028", "avc1.4d0028", "avc1.640032", "avc1.4d0032"] : ["avc1.4d0028", "avc1.42001f", "avc1.640028", "avc1.42002a"]) {
      // 1080p: as sharp as fits in a shareable file (Android shares ≤50 MB): ~40 MB over the whole video, 4–9 Mbps
      const br = SC > 1 ? Math.round(Math.max(4_000_000, Math.min(9_000_000, (40 * 8 * 1024 * 1024) / Math.max(10, duration() + 16)))) : 3_500_000;
      const c = { codec, width: OW, height: OH, bitrate: br, framerate: 30, avc: { format: "avc" as const } };
      try { if ((await VE.isConfigSupported(c)).supported) { cfg = c; break; } } catch { /* next */ }
    }
    if (!cfg) return null;
    stopInternal();
    const fps = 30;
    onProgress(0, "ድምጹ እየተለካ ነው…");
    // voice loudness per frame (drives the lips / sound wave like the live preview)
    let env: number[] = [];
    if (d.audioUrl) {
      try {
        const buf = await (await fetch(media(d.audioUrl))).arrayBuffer();
        const ac = new OfflineAudioContext(1, 1, 22050);
        const au = await ac.decodeAudioData(buf);
        const ch = au.getChannelData(0), per = Math.max(1, Math.round(au.sampleRate / fps));
        let peak = 0.02;
        for (let f = 0; f * per < ch.length; f++) {
          let sum = 0; const a0 = f * per, a1 = Math.min(ch.length, a0 + per);
          for (let i = a0; i < a1; i++) sum += ch[i] * ch[i];
          const rms = Math.sqrt(sum / Math.max(1, a1 - a0)); peak = Math.max(rms, peak * 0.99, 0.02);
          env.push(rms < 0.004 ? 0 : Math.min(1, rms / peak));
        }
      } catch { env = []; }
    }
    const total = duration();
    const aT = adAt(), sp = sponsorOf(d), adLen = aT >= 0 ? Math.max(3, Math.min(8, Number(sp?.secs) || 4)) : 0;
    const adV = aT >= 0 && sp?.isVideo && sp.url ? clipEl(sp.url) : null;
    const story = Math.ceil(total * fps), adFrames = Math.round(adLen * fps), frames = story + adFrames;
    const off = document.createElement("canvas"); off.width = OW; off.height = OH;
    const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: "avc", width: OW, height: OH, frameRate: fps }, fastStart: "in-memory" });
    let err: any = null;
    const enc = new VE({ output: (chunk: any, meta: any) => muxer.addVideoChunk(chunk, meta), error: (e: any) => { err = e; } });
    enc.configure(cfg);
    const seek = (v: HTMLVideoElement | null | undefined, to: number) => new Promise<void>((ok) => {
      if (!v || !(v.duration > 0)) return ok();
      const tt = Math.max(0, to % v.duration); if (Math.abs(v.currentTime - tt) < 0.02) return ok();
      const done = () => ok(); v.addEventListener("seeked", done, { once: true }); setTimeout(done, 1500); v.pause(); v.currentTime = tt;
    });
    const bg = d.bgVideoUrl ? video.current : null;
    try {
      let f = 0;
      for (let i = 0; i < frames; i++) {
        if (cancelled()) throw new Error("cancelled");
        if (err) throw err;
        const inAd = aT >= 0 && i >= Math.round(aT * fps) && i < Math.round(aT * fps) + adFrames;
        if (inAd) {
          const el = (i - Math.round(aT * fps)) / fps;
          adBreak.current = { startedAt: performance.now() - el * 1000, len: adLen, t: aT, v: adV };
          await seek(adV, el);
          offVoice.current = { voice: 0, level: 0 };
          draw(aT, off);
        } else {
          adBreak.current = null;
          const t = f / fps; f++;
          // the studio film runs at its own frame rate: seek only when its frame changes
          const sv = SC > 1 ? studioVid.current : null, st = Math.floor(t * STUDIO_VIDEO.fps) / STUDIO_VIDEO.fps;
          const vv = viralVideoAt(d, t, vAssets.current); // Viral Director clip on screen: exact frame
          await Promise.all([seek(bg, t), seek(imgs.current.vidA, t), seek(imgs.current.vidB, t), seek(sv, st), seek(vv?.el, vv?.local ?? 0)]);
          const v = env[Math.min(env.length - 1, Math.round(t * fps))] ?? 0;
          offVoice.current = { voice: env.length ? v : -1, level: v * 0.6 };
          draw(t, off);
        }
        const fr = new VF(off, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
        enc.encode(fr, { keyFrame: i % 60 === 0 }); fr.close();
        while (enc.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 4));
        if (i % 15 === 0) { onProgress((i / frames) * 0.8, ""); await new Promise((r) => setTimeout(r, 0)); }
      }
      await enc.flush(); enc.close(); muxer.finalize();
    } finally { offVoice.current = null; adBreak.current = null; draw(0); }
    // background music: own track by url; the built-in styles are rendered off-line here
    const m = d.music;
    let music: FastRender["music"] = null;
    if (m && m.style !== "none") {
      if (m.style === "custom") { if (m.url) music = { url: m.url, gain: (m.volume ?? 0.3) * 0.8 }; }
      else { onProgress(0.8, "ሙዚቃው እየተዘጋጀ ነው…"); music = { wav: await musicWav(m.style, m.volume ?? 0.3, total + adLen), gain: 1 }; }
    }
    if (viralOn(d) && aT < 0) { // Viral Director micro-SFX: mixed with the music into one bed
      try { onProgress(0.82, "የሽግግር ድምጾች እየተጨመሩ ነው…"); const bed = await sfxBed(d.viral, total, music); if (bed) music = { wav: bed, gain: 1 }; } catch { /* keep the music as it was */ }
    }
    return { video: new Blob([muxer.target.buffer], { type: "video/mp4" }), audioUrl: d.audioUrl || "", music, ad: aT >= 0 ? { at: aT, len: adLen, url: sp?.isVideo ? sp.url : undefined } : null };
  }

  // preview button: Mizan intro → news → Mizan outro (export adds the same clip on the server)
  const bumper = useBumper();
  const session = useRef(false), userStop = useRef(false), wasPlaying = useRef(false);
  async function previewClick() {
    if (bumper.on) { session.current = false; bumper.cancel(); return; }
    if (playing) { userStop.current = true; session.current = false; stopInternal(); draw(0); return; }
    userStop.current = false;
    if (!(await bumper.show())) return;
    session.current = true;
    await play();
  }
  useEffect(() => {
    if (playing) { wasPlaying.current = true; return; }
    if (wasPlaying.current && session.current && !userStop.current) { session.current = false; void bumper.show(); }
    wasPlaying.current = false;
  }, [playing]); // eslint-disable-line react-hooks/exhaustive-deps

  useImperativeHandle(ref, () => ({
    play,
    renderFast,
    stop: () => { stopInternal(); draw(0); },
    record: async (onProgress) => {
      const c = canvas.current!;
      const stream = (c as any).captureStream(30) as MediaStream;
      const d = dataRef.current;
      if (d.audioUrl || (d.music && d.music.style !== "none") || (d.clips || []).length || (sponsorOf(d)?.isVideo)) { ensureCtx(); dest.current?.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr)); }
      const types = ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
      const mime = types.find((m) => (window as any).MediaRecorder?.isTypeSupported?.(m)) || "video/webm";
      const ext = mime.startsWith("video/mp4") ? "mp4" : "webm";
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: isLockedStudio(d) ? 12_000_000 : duration() > 120 ? 3_000_000 : 5_000_000 });
      const chunks: BlobPart[] = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      const done = new Promise<Blob>((res) => (rec.onstop = () => res(new Blob(chunks, { type: mime }))));
      rec.start(250);
      await play();
      const total = duration();
      await new Promise<void>((res) => {
        const iv = setInterval(() => {
          const t = now();
          onProgress?.(Math.min(1, t / total));
          if (!inset.current && !adBreak.current && !clock.current.running && (!audio.current || audio.current.paused)) { clearInterval(iv); res(); }
        }, 200);
      });
      rec.stop();
      stream.getVideoTracks().forEach((t) => t.stop());
      return { blob: await done, ext };
    },
  }));

  return (
    <div className="relative mx-auto w-full max-w-[300px]">
      <div className="relative overflow-hidden rounded-2xl border border-border bg-black shadow-sm" style={{ aspectRatio: "9 / 16" }}>
        <canvas ref={canvas} width={W * (isLockedStudio(data) ? STUDIO_VIDEO.w / W : 1)} height={H * (isLockedStudio(data) ? STUDIO_VIDEO.w / W : 1)} className="h-full w-full" style={{ aspectRatio: "9 / 16" }} data-testid="canvas-preview" />
        {bumper.el}
      </div>
      <audio ref={audio} src={data.audioUrl ? media(data.audioUrl) : undefined} crossOrigin="anonymous" preload="auto" onLoadedMetadata={() => draw(0)} />
      {isLockedStudio(data) ? <video ref={studioVid} src={STUDIO_VIDEO.url} muted loop playsInline preload="auto" className="hidden" onLoadedData={() => draw(0)} /> : null}
      {data.bgVideoUrl ? <video ref={video} src={media(data.bgVideoUrl)} crossOrigin="anonymous" muted loop playsInline preload="auto" className="hidden" onLoadedData={() => draw(0)} /> : null}
      <div className="mt-3 flex justify-center gap-2">
        <button
          type="button"
          onClick={previewClick}
          className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90"
          data-testid="button-preview-play"
        >
          {playing || bumper.on ? "አቁም" : "ቅድመ-እይታ አጫውት"}
        </button>
      </div>
    </div>
  );
});
Preview.displayName = "Preview";

/** Renders a 720x1280 thumbnail PNG with Amharic title text over an image. */
export async function renderThumbnail(src: string, title: string, accent: string, font?: string): Promise<Blob> {
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const ctx = c.getContext("2d")!;
  const FONT = fontOf(font);
  await (document as any).fonts?.load(`800 80px "${font || "Noto Sans Ethiopic"}"`, "ሀለ").catch(() => {});
  if (src) {
    const img = await new Promise<HTMLImageElement | null>((res) => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => res(i); i.onerror = () => res(null); i.src = media(src); });
    if (img) cover(ctx, img, 0, 0, W, H);
  } else { ctx.fillStyle = "#0f3d30"; ctx.fillRect(0, 0, W, H); }
  const g = ctx.createLinearGradient(0, H * 0.4, 0, H); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0.85)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.font = `800 84px ${FONT}`;
  const lines = wrap(ctx, title || " ", W - 100).slice(0, 4);
  const lh = 104; const y0 = H - 140 - lines.length * lh;
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  lines.forEach((l, i) => {
    const y = y0 + i * lh;
    ctx.lineWidth = 14; ctx.strokeStyle = "#000"; ctx.strokeText(l, W / 2, y);
    ctx.fillStyle = i === 0 ? accent : "#fff"; ctx.fillText(l, W / 2, y);
  });
  return new Promise((res) => c.toBlob((b) => res(b!), "image/png"));
}
