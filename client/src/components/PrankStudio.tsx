// Prank Studio (የፕራንክ ስቱዲዮ): split-screen / green-screen reaction videos with an AI transformation clip,
// prank sound effects, optional live head-tracked creature face (host's OWN face), a permanent "AI" badge, and export -> publish.
import { useEffect, useMemo, useRef, useState } from "react";
import { ComplianceGate, type GatePayload } from "@/components/ComplianceGate";
import { postJSON, media } from "@/lib/studio";
import { authHeaders, API_BASE } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Loader2, Wand2, Upload, Camera, Play, Square, Download, Send, Drama, Video } from "lucide-react";

const W = 720, H = 1280;
const FONT = `"Noto Sans Ethiopic", "Noto Sans", sans-serif`;
const FACE_WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm";
const FACE_MODEL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

type Src = { kind: "video" | "image"; url: string; el: HTMLVideoElement | HTMLImageElement; name: string; dur: number };
type Layout = "split" | "green";
type Creature = "monster" | "cat" | "robot" | "alien" | "cartoon";

export const PRANK_PROMPTS: { am: string; en: string; prompt: string }[] = [
  { am: "ወደ አስቂኝ ካርቱን ሲጨፍር ይቀየራል", en: "Turns into a funny dancing cartoon", prompt: "The person smoothly turns into a funny cartoon character version of themselves and starts dancing happily." },
  { am: "እንደ መስታወት ቀዝቅዞ ይሰበራል", en: "Freezes and shatters like glass", prompt: "The person freezes like a glass statue, then shatters into harmless glittering sparkles, comedic and bright." },
  { am: "ድራማዊ ዙም፣ ዓይኖቹ ያበራሉ", en: "Dramatic zoom, glowing eyes", prompt: "Dramatic fast zoom on the face while the eyes glow with soft golden light, epic cinematic comedic mood." },
  { am: "ወደ ወዳጃዊ ሮቦት ይለወጣል", en: "Transforms into a friendly robot", prompt: "The person transforms into a friendly cute robot with a shiny metal head, playful and funny." },
  { am: "እንደ ፊኛ ተነፍቶ ይበራል", en: "Inflates like a balloon and floats", prompt: "The person inflates like a big balloon with a surprised funny face and floats up into the sky." },
  { am: "በአስቂኝ አኒሜ ዘይቤ ይቀየራል", en: "Turns into a funny anime character", prompt: "The person turns into a funny exaggerated anime character with big sparkling eyes and a comedic reaction." },
];
const SFX: { id: string; am: string }[] = [
  { id: "sting", am: "ድራማዊ ድምፅ" }, { id: "scratch", am: "ሪከርድ መቧጨር" }, { id: "slip", am: "የካርቱን መንሸራተት" },
  { id: "gasp", am: "የሕዝብ ግርምታ" }, { id: "laugh", am: "ሳቅ" }, { id: "boom", am: "ቡም" },
];
const CREATURES: { id: Creature; am: string }[] = [
  { id: "monster", am: "ጭራቅ" }, { id: "cat", am: "ድመት" }, { id: "robot", am: "ሮቦት" }, { id: "alien", am: "ባዕድ ፍጡር" }, { id: "cartoon", am: "ካርቱን (ከቆዳዬ ጋር)" },
];

// ---------- sound effects (synthesised, no copyrighted samples) ----------
function noiseBuf(ctx: AudioContext, sec: number) {
  const b = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate * sec)), ctx.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
function playSfx(ctx: AudioContext, outs: AudioNode[], kind: string, at: number) {
  const g = ctx.createGain(); g.gain.value = 0.9; outs.forEach((o) => g.connect(o));
  const env = (node: GainNode, a: number, peak: number, dur: number) => {
    node.gain.setValueAtTime(0.0001, at); node.gain.exponentialRampToValueAtTime(peak, at + a); node.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  };
  const osc = (type: OscillatorType, f0: number, f1: number, dur: number, peak = 0.5, delay = 0) => {
    const o = ctx.createOscillator(), e = ctx.createGain(); o.type = type;
    o.frequency.setValueAtTime(f0, at + delay); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), at + delay + dur);
    e.gain.setValueAtTime(0.0001, at + delay); e.gain.exponentialRampToValueAtTime(peak, at + delay + 0.03); e.gain.exponentialRampToValueAtTime(0.0001, at + delay + dur);
    o.connect(e); e.connect(g); o.start(at + delay); o.stop(at + delay + dur + 0.05);
  };
  const noise = (sec: number, f: number, q: number, peak: number, sweepTo?: number, delay = 0) => {
    const s = ctx.createBufferSource(); s.buffer = noiseBuf(ctx, sec);
    const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = q; bp.frequency.setValueAtTime(f, at + delay);
    if (sweepTo) bp.frequency.exponentialRampToValueAtTime(sweepTo, at + delay + sec);
    const e = ctx.createGain(); e.gain.setValueAtTime(0.0001, at + delay); e.gain.exponentialRampToValueAtTime(peak, at + delay + Math.min(0.08, sec / 3)); e.gain.exponentialRampToValueAtTime(0.0001, at + delay + sec);
    s.connect(bp); bp.connect(e); e.connect(g); s.start(at + delay); s.stop(at + delay + sec + 0.05);
  };
  if (kind === "sting") { [220, 277, 330].forEach((f, i) => osc("sawtooth", f * 2, f, 1.1, 0.22, i * 0.02)); osc("square", 110, 55, 1.2, 0.3); }
  else if (kind === "scratch") { noise(0.35, 1800, 3, 0.8, 300); osc("sawtooth", 900, 120, 0.3, 0.2); }
  else if (kind === "slip") { osc("sine", 300, 1200, 0.35, 0.5); osc("triangle", 900, 160, 0.4, 0.5, 0.35); osc("sine", 200, 90, 0.2, 0.6, 0.78); }
  else if (kind === "gasp") { noise(0.9, 900, 0.8, 0.7, 2600); noise(0.9, 1400, 0.6, 0.4, 3200, 0.1); }
  else if (kind === "laugh") { for (let i = 0; i < 6; i++) { noise(0.12, 700 + (i % 2) * 120, 4, 0.7, undefined, i * 0.17); osc("sawtooth", 260 + (i % 2) * 40, 200, 0.12, 0.18, i * 0.17); } }
  else if (kind === "boom") { osc("sine", 120, 35, 1.0, 0.9); noise(0.5, 200, 0.5, 0.6, 60); }
  env(g, 0.01, 0.9, 2);
}

// ---------- drawing helpers ----------
function cover(ctx: CanvasRenderingContext2D, el: CanvasImageSource, sw: number, sh: number, x: number, y: number, w: number, h: number, zoom = 1, mirror = false) {
  if (!sw || !sh) return;
  const s = Math.max(w / sw, h / sh) * zoom, dw = sw * s, dh = sh * s, dx = x + (w - dw) / 2, dy = y + (h - dh) / 2;
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  if (mirror) { ctx.translate(x + w / 2, 0); ctx.scale(-1, 1); ctx.translate(-(x + w / 2), 0); }
  ctx.drawImage(el, dx, dy, dw, dh); ctx.restore();
}
const dims = (el: HTMLVideoElement | HTMLImageElement | null) => !el ? [0, 0] : el instanceof HTMLVideoElement ? [el.videoWidth, el.videoHeight] : [el.naturalWidth, el.naturalHeight];

type Pt = { x: number; y: number };
type FaceGeo = { c: Pt; w: number; h: number; roll: number; yaw: number; pitch: number; mouth: number; skin: string };

function faceGeo(lm: Pt[], map: (p: Pt) => Pt, vid: HTMLVideoElement, cv: HTMLCanvasElement | null): FaceGeo {
  const P = (i: number) => map(lm[i]);
  const l = P(234), r = P(454), top = P(10), chin = P(152), nose = P(1), u = P(13), d = P(14);
  const c = { x: (l.x + r.x + top.x + chin.x) / 4, y: (l.y + r.y + top.y + chin.y) / 4 };
  const w = Math.hypot(r.x - l.x, r.y - l.y), h = Math.hypot(chin.x - top.x, chin.y - top.y);
  const roll = Math.atan2(r.y - l.y, r.x - l.x);
  const dx = nose.x - c.x, dy = nose.y - c.y, cs = Math.cos(-roll), sn = Math.sin(-roll);
  const lx = dx * cs - dy * sn, ly = dx * sn + dy * cs;
  let skin = "#c48a5f";
  try {
    if (cv && vid.videoWidth) {
      const g = cv.getContext("2d", { willReadFrequently: true })!; cv.width = 8; cv.height = 8;
      const ck = lm[205]; const sx = Math.max(0, ck.x * vid.videoWidth - 6), sy = Math.max(0, ck.y * vid.videoHeight - 6);
      g.drawImage(vid, sx, sy, 12, 12, 0, 0, 8, 8); const px = g.getImageData(0, 0, 8, 8).data; let R = 0, G = 0, B = 0;
      for (let i = 0; i < px.length; i += 4) { R += px[i]; G += px[i + 1]; B += px[i + 2]; }
      const n = px.length / 4; skin = `rgb(${Math.round(R / n)},${Math.round(G / n)},${Math.round(B / n)})`;
    }
  } catch {}
  return { c, w, h, roll, yaw: Math.max(-0.5, Math.min(0.5, lx / w)), pitch: Math.max(-0.5, Math.min(0.5, ly / h)), mouth: Math.max(0, Math.min(1, Math.hypot(u.x - d.x, u.y - d.y) / (h * 0.18))), skin };
}

function drawCreature(ctx: CanvasRenderingContext2D, kind: Creature, f: FaceGeo, t: number) {
  const U = f.w; // unit = face width
  ctx.save(); ctx.translate(f.c.x, f.c.y); ctx.rotate(f.roll);
  const ox = f.yaw * U * 0.55, oy = f.pitch * U * 0.45; // features slide with head turn / nod
  const hw = U * 0.66, hh = Math.max(f.h, U) * 0.66;
  const ell = (x: number, y: number, rx: number, ry: number, fill: string, stroke?: string, lw = 0) => {
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
  };
  const eye = (x: number, y: number, r: number, pupil = "#111") => { ell(x, y, r, r, "#fff", "#111", U * 0.012); ell(x + f.yaw * r * 0.7, y + f.pitch * r * 0.5, r * 0.45, r * 0.45, pupil); };
  const mouthY = U * 0.3 + oy, mo = U * (0.04 + f.mouth * 0.2);
  if (kind === "monster") {
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(s * hw * 0.55, -hh * 0.75); ctx.lineTo(s * hw * 0.9, -hh * 1.25); ctx.lineTo(s * hw * 0.2, -hh * 0.9); ctx.fillStyle = "#f4e3b1"; ctx.fill(); }
    ell(0, 0, hw, hh, "#3fa34d", "#1e6b2c", U * 0.025);
    for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2 + Math.sin(t * 5 + i) * 0.05; ell(Math.cos(a) * hw, Math.sin(a) * hh, U * 0.05, U * 0.05, "#2f8a3d"); }
    eye(-U * 0.24 + ox, -U * 0.12 + oy, U * 0.15); eye(U * 0.24 + ox, -U * 0.12 + oy, U * 0.15); eye(ox, -U * 0.4 + oy, U * 0.1, "#b00");
    ell(ox, mouthY, U * 0.3, mo, "#400", "#111", U * 0.015);
    ctx.fillStyle = "#fff"; for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(ox + i * U * 0.1 - U * 0.04, mouthY - mo * 0.9); ctx.lineTo(ox + i * U * 0.1, mouthY - mo * 0.9 + U * 0.09); ctx.lineTo(ox + i * U * 0.1 + U * 0.04, mouthY - mo * 0.9); ctx.fill(); }
  } else if (kind === "cat") {
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(s * hw * 0.25, -hh * 0.85); ctx.lineTo(s * hw * 0.85, -hh * 1.3); ctx.lineTo(s * hw * 0.95, -hh * 0.4); ctx.fillStyle = "#e8a14a"; ctx.fill(); }
    ell(0, 0, hw, hh, "#f0b35a", "#a76b1d", U * 0.025);
    ell(ox, U * 0.15 + oy, U * 0.3, U * 0.22, "#fff3dc");
    for (const s of [-1, 1]) { ell(s * U * 0.22 + ox, -U * 0.1 + oy, U * 0.12, U * 0.14, "#9ad24e", "#111", U * 0.012); ell(s * U * 0.22 + ox + f.yaw * U * 0.04, -U * 0.1 + oy, U * 0.035, U * 0.12, "#111"); }
    ctx.beginPath(); ctx.moveTo(ox - U * 0.05, U * 0.12 + oy); ctx.lineTo(ox + U * 0.05, U * 0.12 + oy); ctx.lineTo(ox, U * 0.18 + oy); ctx.fillStyle = "#e0507a"; ctx.fill();
    ell(ox, mouthY, U * 0.12, mo * 0.8, "#a22", "#111", U * 0.01);
    ctx.strokeStyle = "#333"; ctx.lineWidth = U * 0.012; for (const s of [-1, 1]) for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(s * U * 0.2 + ox, U * 0.2 + oy); ctx.lineTo(s * U * 0.6 + ox, U * 0.2 + oy + i * U * 0.08); ctx.stroke(); }
  } else if (kind === "robot") {
    ctx.fillStyle = "#9aa7b4"; ctx.strokeStyle = "#2c3640"; ctx.lineWidth = U * 0.025;
    const rr = (x: number, y: number, w: number, h: number, r: number) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
    rr(-hw, -hh, hw * 2, hh * 2, U * 0.18); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -hh); ctx.lineTo(0, -hh - U * 0.2); ctx.stroke(); ell(0, -hh - U * 0.22, U * 0.06, U * 0.06, Math.sin(t * 8) > 0 ? "#f33" : "#611");
    for (const s of [-1, 1]) { rr(s * U * 0.24 + ox - U * 0.13, -U * 0.25 + oy, U * 0.26, U * 0.2, U * 0.05); ctx.fillStyle = "#0b2a3a"; ctx.fill(); ell(s * U * 0.24 + ox + f.yaw * U * 0.05, -U * 0.15 + oy, U * 0.06, U * 0.06, "#5ff"); }
    rr(ox - U * 0.28, U * 0.18 + oy, U * 0.56, U * 0.08 + f.mouth * U * 0.2, U * 0.03); ctx.fillStyle = "#222"; ctx.fill();
  } else if (kind === "alien") {
    ell(0, 0, hw * 0.95, hh * 1.1, "#8ee08e", "#3c8a3c", U * 0.025);
    for (const s of [-1, 1]) { ctx.save(); ctx.translate(s * U * 0.25 + ox, -U * 0.05 + oy); ctx.rotate(s * 0.35); ell(0, 0, U * 0.2, U * 0.11, "#111"); ell(-s * U * 0.05, -U * 0.03, U * 0.04, U * 0.025, "#fff"); ctx.restore(); }
    ell(ox, U * 0.32 + oy, U * 0.1, U * 0.02 + mo * 0.5, "#285a28");
    ctx.strokeStyle = "#3c8a3c"; ctx.lineWidth = U * 0.02; for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(s * hw * 0.3, -hh * 1.05); ctx.lineTo(s * hw * 0.5, -hh * 1.4); ctx.stroke(); ell(s * hw * 0.5, -hh * 1.42, U * 0.05, U * 0.05, "#ff7"); }
  } else {
    ell(0, 0, hw, hh, f.skin, "#0006", U * 0.02);
    ctx.fillStyle = "#1b1410"; ctx.beginPath(); ctx.ellipse(0, -hh * 0.55, hw * 1.02, hh * 0.55, 0, Math.PI, 0); ctx.fill();
    eye(-U * 0.22 + ox, -U * 0.08 + oy, U * 0.13); eye(U * 0.22 + ox, -U * 0.08 + oy, U * 0.13);
    ell(-U * 0.36 + ox, U * 0.1 + oy, U * 0.07, U * 0.04, "#ff7a8a88"); ell(U * 0.36 + ox, U * 0.1 + oy, U * 0.07, U * 0.04, "#ff7a8a88");
    ell(ox, mouthY, U * 0.14, mo, "#7a1d2a", "#111", U * 0.012);
  }
  ctx.restore();
}

async function loadFaceLandmarker() {
  const v: any = await import("@mediapipe/tasks-vision");
  const fileset = await v.FilesetResolver.forVisionTasks(FACE_WASM);
  const mk = (delegate: string) => v.FaceLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetPath: FACE_MODEL, delegate }, runningMode: "VIDEO", numFaces: 1 });
  try { return await mk("GPU"); } catch { return await mk("CPU"); }
}

async function uploadBlob(blob: Blob, ext: string): Promise<{ url: string }> {
  const r = await fetch(`${API_BASE}/api/upload?ext=${ext}`, { method: "POST", headers: { "Content-Type": blob.type || "application/octet-stream", ...authHeaders() }, body: blob });
  if (!r.ok) throw new Error((await r.text()).slice(0, 200) || r.statusText);
  return r.json();
}
function loadSrc(file: File, url: string): Promise<Src> {
  return new Promise((res, rej) => {
    if (file.type.startsWith("video/")) {
      const v = document.createElement("video"); v.crossOrigin = "anonymous"; v.playsInline = true; v.preload = "auto"; v.src = media(url);
      v.onloadedmetadata = () => res({ kind: "video", url, el: v, name: file.name, dur: v.duration || 5 }); v.onerror = () => rej(new Error("ቪዲዮው አልተጫነም"));
    } else {
      const im = new Image(); im.crossOrigin = "anonymous"; im.src = media(url);
      im.onload = () => res({ kind: "image", url, el: im, name: file.name, dur: 0 }); im.onerror = () => rej(new Error("ምስሉ አልተጫነም"));
    }
  });
}

export type PrankExport = { name: string; caption: string; hashtags: string[]; cg?: string };

export function PrankStudio({ open, onOpenChange, onExported }: { open: boolean; onOpenChange: (v: boolean) => void; onExported: (r: PrankExport) => void }) {
  const { toast } = useToast();
  const [layout, setLayout] = useState<Layout>("split");
  const [swap, setSwap] = useState(false);
  const [host, setHost] = useState<Src | null>(null);
  const [cam, setCam] = useState(false);
  const [before, setBefore] = useState<Src | null>(null);
  const [aiClip, setAiClip] = useState<Src | null>(null);
  const [photoSecs, setPhotoSecs] = useState(3);
  const [prompt, setPrompt] = useState("");
  const [consent, setConsent] = useState(false);
  const [sfx, setSfx] = useState<string[]>(["sting"]);
  const [chroma, setChroma] = useState(false);
  const [face, setFace] = useState(false);
  const [faceState, setFaceState] = useState<"off" | "loading" | "ready" | "error">("off");
  const [creature, setCreature] = useState<Creature>("monster");
  const [busy, setBusy] = useState("");
  const [playing, setPlaying] = useState(false);
  const [exported, setExported] = useState("");
  const [msg, setMsg] = useState("");
  const [recording, setRecording] = useState(false);
  const [caption, setCaption] = useState("");
  const [tags, setTags] = useState("#ፕራንክ #Prank #MizanMedia");
  // Mizan Heal Patrol: recording/export is locked until the caption, tags and the AI prompt pass the TikTok · YouTube · Facebook check
  const [cgTok, setCgTok] = useState<string | null>(null);
  const [aiLbl, setAiLbl] = useState(true); // the video always carries a permanent "AI" badge
  const pubTok = useRef<string>("");
  const cgRef = useRef(""); cgRef.current = cgTok || ""; // read when the recording stops (the draw loop may hold an older closure)
  const session = useRef(`prank-${Math.random().toString(36).slice(2, 10)}`);
  const capOf = () => (caption.trim() ? caption.trim() : "ፕራንክ! 😂") + "\n\n🤖 በ AI የተሰራ / AI-generated";
  const tagsOf = () => { const tg = tags.split(/[\s,]+/).map((x) => x.replace(/^#*/, "")).filter(Boolean); if (!tg.some((x) => /^ai/i.test(x))) tg.push("AIgenerated"); return tg.map((x) => `#${x}`); };
  const cgPayload = useMemo<GatePayload>(() => ({ ref: session.current, lang: "am", title: (caption.trim().split("\n")[0] || "ፕራንክ").slice(0, 90), caption: capOf(), hashtags: tagsOf(), script: prompt.trim() }), [caption, tags, prompt]); // eslint-disable-line react-hooks/exhaustive-deps

  const cv = useRef<HTMLCanvasElement>(null);
  const R = useRef<any>({});
  const S = R.current;
  S.layout = layout; S.swap = swap; S.host = host; S.cam = cam; S.before = before; S.aiClip = aiClip; S.photoSecs = photoSecs; S.sfx = sfx; S.chroma = chroma; S.face = face && faceState === "ready"; S.creature = creature;

  const camVideo = useRef<HTMLVideoElement | null>(null);
  const camStream = useRef<MediaStream | null>(null);
  const landmarker = useRef<any>(null);
  const scratch = useRef<HTMLCanvasElement | null>(null);
  const keyCv = useRef<HTMLCanvasElement | null>(null);
  const audio = useRef<{ ctx: AudioContext; dest: MediaStreamAudioDestinationNode; srcs: Map<HTMLMediaElement, MediaElementAudioSourceNode> } | null>(null);
  const raf = useRef(0);
  const run = useRef<{ t0: number; seg: 0 | 1; flash: number; total: number; switchAt: number; rec: MediaRecorder | null; chunks: Blob[]; mime: string } | null>(null);
  const geo = useRef<FaceGeo | null>(null);

  const hostEl = (): HTMLVideoElement | HTMLImageElement | null => (S.cam ? camVideo.current : S.host?.el || null);
  const aud = () => {
    if (!audio.current) { const ctx = new (window.AudioContext || (window as any).webkitAudioContext)(); audio.current = { ctx, dest: ctx.createMediaStreamDestination(), srcs: new Map() }; }
    return audio.current;
  };
  const route = (v: HTMLVideoElement, monitor: boolean) => {
    const a = aud(); let s = a.srcs.get(v);
    if (!s) { s = a.ctx.createMediaElementSource(v); a.srcs.set(v, s); s.connect(a.dest); }
    try { s.disconnect(); } catch {} s.connect(a.dest); if (monitor) s.connect(a.ctx.destination);
  };

  // ---- frame drawing ----
  const draw = (now: number) => {
    const c = cv.current; if (!c) return; const ctx = c.getContext("2d")!;
    const r = run.current; const el = (now - (r?.t0 || now)) / 1000;
    ctx.fillStyle = "#0b0b10"; ctx.fillRect(0, 0, W, H);
    const seg = r?.seg ?? 0;
    const stage = seg === 1 && S.aiClip ? S.aiClip : S.before || S.aiClip;
    const flashAge = r ? el - r.flash : 9;
    const shake = flashAge >= 0 && flashAge < 0.5 ? (Math.random() - 0.5) * 26 * (1 - flashAge / 0.5) : 0;
    const drawStage = (x: number, y: number, w: number, h: number) => {
      if (!stage) { ctx.fillStyle = "#1c1c26"; ctx.fillRect(x, y, w, h); ctx.fillStyle = "#888"; ctx.font = `600 26px ${FONT}`; ctx.textAlign = "center"; ctx.fillText("የዒላማው ፎቶ/ቪዲዮ እዚህ ይታያል", x + w / 2, y + h / 2); return; }
      const [sw, sh] = dims(stage.el);
      const zoom = stage.kind === "image" ? 1 + Math.min(0.12, (el / Math.max(1, S.photoSecs)) * 0.12) : 1;
      ctx.save(); ctx.translate(shake, 0); cover(ctx, stage.el, sw, sh, x, y, w, h, zoom); ctx.restore();
    };
    const drawHost = (x: number, y: number, w: number, h: number) => {
      const he = hostEl(); const [hw, hh] = dims(he);
      if (!he || !hw) { ctx.fillStyle = "#14141c"; ctx.fillRect(x, y, w, h); ctx.fillStyle = "#777"; ctx.font = `600 24px ${FONT}`; ctx.textAlign = "center"; ctx.fillText("ካሜራ ወይም የአቅራቢ ቪዲዮ/ፎቶ ምረጥ", x + w / 2, y + h / 2); return; }
      const mir = S.cam;
      if (S.chroma && S.layout === "green") {
        const k = keyCv.current || (keyCv.current = document.createElement("canvas")); const kw = 360, kh = Math.round((kw * h) / w); k.width = kw; k.height = kh;
        const kc = k.getContext("2d", { willReadFrequently: true })!; kc.clearRect(0, 0, kw, kh); cover(kc, he, hw, hh, 0, 0, kw, kh, 1, mir);
        const im = kc.getImageData(0, 0, kw, kh), p = im.data;
        for (let i = 0; i < p.length; i += 4) { const g = p[i + 1]; if (g > 90 && g > p[i] * 1.35 && g > p[i + 2] * 1.35) p[i + 3] = 0; }
        kc.putImageData(im, 0, 0); ctx.drawImage(k, x, y, w, h);
      } else cover(ctx, he, hw, hh, x, y, w, h, 1, mir);
      // live creature face that follows the head (host's own face)
      if (S.face && he instanceof HTMLVideoElement && landmarker.current && he.readyState >= 2 && he.videoWidth) {
        try {
          const res = landmarker.current.detectForVideo(he, performance.now());
          const lm = res?.faceLandmarks?.[0];
          if (lm) {
            const sc = Math.max(w / hw, h / hh), dw = hw * sc, dh = hh * sc, dx = x + (w - dw) / 2, dy = y + (h - dh) / 2;
            const map = (p: Pt): Pt => { const px = dx + p.x * dw; return { x: mir ? x + w - (px - x) : px, y: dy + p.y * dh }; };
            const g = faceGeo(lm, map, he, scratch.current || (scratch.current = document.createElement("canvas")));
            const o = geo.current; const a = 0.55; // smoothing
            geo.current = o ? { c: { x: o.c.x + (g.c.x - o.c.x) * a, y: o.c.y + (g.c.y - o.c.y) * a }, w: o.w + (g.w - o.w) * a, h: o.h + (g.h - o.h) * a, roll: o.roll + (g.roll - o.roll) * a, yaw: o.yaw + (g.yaw - o.yaw) * a, pitch: o.pitch + (g.pitch - o.pitch) * a, mouth: o.mouth + (g.mouth - o.mouth) * 0.6, skin: g.skin } : g;
          } else geo.current = null;
        } catch { geo.current = null; }
        if (geo.current) { ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); drawCreature(ctx, S.creature, geo.current, now / 1000); ctx.restore(); }
      }
    };
    if (S.layout === "split") {
      const hy = S.swap ? 0 : H / 2, sy = S.swap ? H / 2 : 0;
      drawStage(0, sy, W, H / 2); drawHost(0, hy, W, H / 2);
      ctx.fillStyle = "#fff"; ctx.fillRect(0, H / 2 - 3, W, 6);
    } else {
      drawStage(0, 0, W, H);
      drawHost(0, 470, W, 810);
    }
    // transformation flash
    if (flashAge >= 0 && flashAge < 0.5) { ctx.fillStyle = `rgba(255,255,255,${(1 - flashAge / 0.5) * 0.85})`; ctx.fillRect(0, 0, W, H); }
    // permanent AI badge (cannot be turned off) inside the TikTok-safe zone
    ctx.save(); ctx.font = `700 25px ${FONT}`; const label = "AI · በ AI የተሰራ"; const tw = ctx.measureText(label).width;
    ctx.fillStyle = "rgba(0,0,0,0.62)"; ctx.beginPath(); ctx.roundRect(34, 158, tw + 44, 46, 23); ctx.fill();
    ctx.fillStyle = "#ffd54a"; ctx.beginPath(); ctx.arc(58, 181, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(label, 76, 182); ctx.restore();
    if (run.current) { ctx.fillStyle = "#ff3355"; ctx.beginPath(); ctx.arc(W - 48, 180, 9, 0, Math.PI * 2); if (run.current.rec) ctx.fill(); }
  };

  const loop = (now: number) => {
    const r = run.current;
    if (r) {
      const el = (now - r.t0) / 1000;
      if (r.seg === 0 && el >= r.switchAt) {
        r.seg = 1; r.flash = el;
        const a = aud();
        if (S.aiClip?.kind === "video") { const v = S.aiClip.el as HTMLVideoElement; v.currentTime = 0; route(v, true); v.play().catch(() => {}); }
        if (S.before?.kind === "video") (S.before.el as HTMLVideoElement).pause();
        const outs: AudioNode[] = [a.dest, a.ctx.destination];
        S.sfx.forEach((k: string, i: number) => playSfx(a.ctx, outs, k, a.ctx.currentTime + 0.02 + i * 0.12));
      }
      if (el >= r.total) { finish(); }
    }
    try { draw(now); } catch (e: any) { console.error("[prank draw]", e); if (!(S as any).drawErr) { (S as any).drawErr = 1; setMsg("የስዕል ስህተት፦ " + String(e?.message || e).slice(0, 120)); } }
    raf.current = requestAnimationFrame(loop);
  };
  useEffect(() => { if (!open) return; raf.current = requestAnimationFrame(loop); return () => cancelAnimationFrame(raf.current); }, [open]);
  useEffect(() => () => { camStream.current?.getTracks().forEach((t) => t.stop()); try { landmarker.current?.close?.(); } catch {} }, []);

  // ---- run / record ----
  const begin = async (record: boolean) => {
    if (run.current) return;
    setMsg("");
    const live = !S.before && !S.aiClip; // host-only reaction: runs until you press stop (max 60s)
    if (live && !S.cam && !S.host) return setMsg("መጀመሪያ ዌብካም ጀምር ወይም የአቅራቢ ቪዲዮ/ፎቶ ጫን (ወይም የዒላማ ፎቶ/ቪዲዮ ጨምር)።");
    const a = aud(); await a.ctx.resume();
    const bDur = S.before ? (S.before.kind === "video" ? S.before.dur : S.photoSecs) : 0;
    const aDur = S.aiClip ? (S.aiClip.kind === "video" ? S.aiClip.dur : S.photoSecs) : 0;
    const total = live ? 60 : Math.max(1.5, bDur + aDur);
    const he = hostEl();
    if (he instanceof HTMLVideoElement) { if (!S.cam) { he.currentTime = 0; he.loop = true; route(he, !record); he.play().catch(() => {}); } }
    if (S.before?.kind === "video") { const v = S.before.el as HTMLVideoElement; v.currentTime = 0; route(v, true); v.play().catch(() => {}); }
    let rec: MediaRecorder | null = null; const chunks: Blob[] = []; let mime = "";
    if (record) {
      const stream = (cv.current as HTMLCanvasElement).captureStream(30);
      a.dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
      if (S.cam && camStream.current) { const ms = a.ctx.createMediaStreamSource(new MediaStream(camStream.current.getAudioTracks())); ms.connect(a.dest); (S as any).micNode = ms; }
      mime = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"].find((m) => (window as any).MediaRecorder?.isTypeSupported?.(m)) || "";
      rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 5_000_000 } : undefined);
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.start(250);
    }
    run.current = { t0: performance.now(), seg: bDur > 0 ? 0 : 0, flash: -9, total, switchAt: live ? 1e9 : bDur, rec, chunks, mime: mime || "video/webm" };
    setPlaying(true); setExported(""); setRecording(record);
  };
  const finish = () => {
    const r = run.current; if (!r) return; run.current = null; setPlaying(false); setRecording(false);
    [S.before, S.aiClip, S.host].forEach((s: Src | null) => { if (s?.kind === "video") (s.el as HTMLVideoElement).pause(); });
    try { (S as any).micNode?.disconnect(); } catch {}
    if (r.rec) {
      r.rec.onstop = async () => {
        setBusy("export");
        try {
          const ext = r.mime.includes("mp4") ? "mp4" : "webm";
          const blob = new Blob(r.chunks, { type: r.mime });
          const res = await fetch(`${API_BASE}/api/export?ext=${ext}&video=1`, { method: "POST", headers: { "Content-Type": blob.type, ...authHeaders(), ...(cgRef.current ? { "x-compliance": cgRef.current } : {}) }, body: blob });
          if (!res.ok) throw new Error(((await res.json().catch(() => null))?.message || (await res.text().catch(() => ""))).slice(0, 200));
          const j = await res.json(); pubTok.current = j.publish_token || ""; setExported(j.name);
          handoffRef.current(j.name); // straight to the "ready to post?" prompt with caption + AI label

        } catch (e: any) { toast({ title: "ማውጣት አልተሳካም", description: String(e?.message || e).slice(0, 200), variant: "destructive" }); }
        finally { setBusy(""); }
      };
      try { r.rec.stop(); } catch {}
    }
  };
  const stop = () => { if (run.current) { if (run.current.rec) { try { run.current.rec.onstop = null; run.current.rec.stop(); } catch {} } run.current = null; setPlaying(false); setRecording(false); [S.before, S.aiClip, S.host].forEach((s: Src | null) => { if (s?.kind === "video") (s.el as HTMLVideoElement).pause(); }); } };

  // ---- inputs ----
  const pick = (slot: "host" | "before" | "ai") => {
    const i = document.createElement("input"); i.type = "file"; i.accept = "image/*,video/*";
    i.onchange = async () => {
      const f = i.files?.[0]; if (!f) return; setBusy("upload");
      try {
        const ext = (f.name.split(".").pop() || (f.type.startsWith("video/") ? "mp4" : "jpg")).toLowerCase();
        const { url } = await uploadBlob(f, ext); const s = await loadSrc(f, url);
        if (slot === "host") { stopCam(); setHost(s); } else if (slot === "before") setBefore(s); else setAiClip(s);
      } catch (e: any) { toast({ title: "ፋይሉ አልተጫነም", description: String(e?.message || e).slice(0, 180), variant: "destructive" }); }
      finally { setBusy(""); }
    };
    i.click();
  };
  const stopCam = () => { camStream.current?.getTracks().forEach((t) => t.stop()); camStream.current = null; camVideo.current = null; setCam(false); };
  const startCam = async () => {
    try {
      const st = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 720 }, height: { ideal: 1280 } }, audio: { echoCancellation: true, noiseSuppression: true } });
      const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.srcObject = st; await v.play();
      camStream.current = st; camVideo.current = v; setHost(null); setCam(true);
    } catch (e: any) { toast({ title: "ካሜራ መክፈት አልተቻለም", description: "የአሳሹን የካሜራ/ማይክ ፈቃድ ፍቀድ። " + String(e?.message || "").slice(0, 100), variant: "destructive" }); }
  };
  const toggleFace = async (on: boolean) => {
    setFace(on); if (!on) { geo.current = null; return; }
    if (landmarker.current) { setFaceState("ready"); return; }
    setFaceState("loading");
    try { landmarker.current = await loadFaceLandmarker(); setFaceState("ready"); }
    catch (e: any) { setFaceState("error"); setFace(false); toast({ title: "የፊት መከታተያ አልተጫነም", description: "ኢንተርኔት ያስፈልጋል (MediaPipe ሞዴል)። " + String(e?.message || "").slice(0, 100), variant: "destructive" }); }
  };
  const frameOf = async (s: Src): Promise<string> => {
    if (s.kind === "image") return s.url;
    const v = s.el as HTMLVideoElement; const c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight;
    v.currentTime = Math.min(v.duration || 0, 0.5); await new Promise((r) => setTimeout(r, 250));
    c.getContext("2d")!.drawImage(v, 0, 0); const b: Blob = await new Promise((r) => c.toBlob((x) => r(x as Blob), "image/jpeg", 0.9));
    return (await uploadBlob(b, "jpg")).url;
  };
  const generate = async () => {
    if (!before) return setMsg("መጀመሪያ የዒላማውን ፎቶ ወይም ቪዲዮ ጨምር (ደረጃ 2)።");
    if (!prompt.trim()) return setMsg("የለውጥ መመሪያ ምረጥ ወይም ጻፍ (ደረጃ 3)።");
    setMsg("");
    setBusy("ai");
    try {
      const imageUrl = await frameOf(before);
      const r = await postJSON<{ url: string }>("/api/video-clip", { prompt: prompt.trim(), imageUrl, prank: true, consent });
      const v = document.createElement("video"); v.crossOrigin = "anonymous"; v.playsInline = true; v.preload = "auto"; v.src = media(r.url);
      await new Promise<void>((res, rej) => { v.onloadedmetadata = () => res(); v.onerror = () => rej(new Error("AI ክሊፑ አልተጫነም")); });
      setAiClip({ kind: "video", url: r.url, el: v, name: "AI clip", dur: v.duration || 8 });
      toast({ title: "AI ክሊፕ ተዘጋጅቷል", description: "ተጫወት ብለህ ተመልከት።" });
    } catch (e: any) { toast({ title: "AI ክሊፕ አልተሳካም", description: String(e?.message || e).slice(0, 220), variant: "destructive" }); }
    finally { setBusy(""); }
  };
  const handoff = (name = exported) => {
    onExported({ name, caption: capOf(), hashtags: tagsOf(), cg: pubTok.current });
    onOpenChange(false);
  };
  const handoffRef = useRef(handoff); handoffRef.current = handoff; // latest caption/tags when the recording finishes

  const canGen = !!before && !!prompt.trim() && consent && !busy;
  const row = "flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm";
  const chip = (on: boolean) => `rounded-full border px-3 py-1 text-xs ${on ? "border-primary bg-primary text-primary-foreground" : "border-border"}`;
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) { stop(); } onOpenChange(v); }}>
      <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-3xl" data-testid="dialog-prank-studio">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Drama className="h-5 w-5 text-primary" /> የፕራንክ ስቱዲዮ</DialogTitle>
          <DialogDescription>ባለሁለት ስክሪን ወይም ግሪን ስክሪን ሪአክሽን ቪዲዮ፣ ከ AI ለውጥ ክሊፕና የድምፅ ኢፌክት ጋር። 9:16 · ሁሉም ቪዲዮ ላይ «AI» ምልክት ይቀመጣል።</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-[minmax(0,260px)_1fr]">
          <div className="space-y-2">
            <canvas ref={cv} width={W} height={H} className="w-full rounded-lg border border-border bg-black" data-testid="canvas-prank" />
            <div className="flex gap-2">
              {!playing ? (<>
                <Button className="flex-1" variant="secondary" onClick={() => begin(false)} data-testid="button-prank-play"><Play className="h-4 w-4" /> ተጫወት</Button>
                <Button className="flex-1" onClick={() => begin(true)} disabled={!!busy || !cgTok} title={cgTok ? "" : "መጀመሪያ የHeal Patrol ፍተሻውን ያሳልፉ (ደረጃ 5)"} data-testid="button-prank-record">{busy === "export" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />} ቅዳና አውጣ</Button>
              </>) : <Button className="w-full" variant="destructive" onClick={recording ? finish : stop} data-testid="button-prank-stop"><Square className="h-4 w-4" /> {recording ? "አቁምና አውጣ" : "አቁም"}</Button>}
            {msg && <p className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive" data-testid="text-prank-msg">{msg}</p>}
            </div>
          </div>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className={chip(layout === "split") + " py-2"} onClick={() => setLayout("split")} data-testid="button-layout-split">ባለሁለት ስክሪን (Duet)</button>
              <button type="button" className={chip(layout === "green") + " py-2"} onClick={() => setLayout("green")} data-testid="button-layout-green">ግሪን ስክሪን (Reaction)</button>
            </div>
            {layout === "split" && <label className={row}>አቅራቢውን ከላይ አድርግ <Switch checked={swap} onCheckedChange={setSwap} /></label>}
            {layout === "green" && <label className={row}>አረንጓዴ ጀርባ ከአቅራቢው ላይ አስወግድ (chroma key) <Switch checked={chroma} onCheckedChange={setChroma} /></label>}

            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="text-sm font-medium">1 · አቅራቢ (አንተ)</div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant={cam ? "default" : "secondary"} onClick={cam ? stopCam : startCam} data-testid="button-prank-cam"><Camera className="h-4 w-4" /> {cam ? "ካሜራ አጥፋ" : "ዌብካም"}</Button>
                <Button size="sm" variant="secondary" onClick={() => pick("host")} disabled={busy === "upload"} data-testid="button-prank-host"><Upload className="h-4 w-4" /> ቪዲዮ/ፎቶ ጫን</Button>
                {(host || cam) && <span className="self-center text-xs text-muted-foreground">{cam ? "ካሜራ በቀጥታ" : host?.name}</span>}
              </div>
              <label className={row}>የራሴን ፊት በፍጡር ሸፍን (ጭንቅላቴን ይከተላል) <Switch checked={face} onCheckedChange={toggleFace} data-testid="switch-prank-face" /></label>
              {faceState === "loading" && <p className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> የፊት መከታተያ እየተጫነ ነው...</p>}
              {face && <div className="flex flex-wrap gap-1.5">{CREATURES.map((c) => <button key={c.id} type="button" className={chip(creature === c.id)} onClick={() => setCreature(c.id)}>{c.am}</button>)}</div>}
              <p className="text-[11px] text-muted-foreground">ዒላማ ሳትጨምር አቅራቢውን ብቻ መቅረጽም ትችላለህ (እስከ 60 ሰከንድ፣ «አቁምና አውጣ» እስክትል)። የፊት ማስክ ለራስህ ፊት ብቻ ነው፤ ዌብካምም ሆነ የተጫነ የአንተ ቪዲዮ ላይ ይሰራል። የሌላ ሰውን ፊት ወይም ድምፅ አይመስልም።</p>
            </div>

            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="text-sm font-medium">2 · ዒላማው (ፎቶ/ቪዲዮ — «በፊት» ክፍል)</div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="secondary" onClick={() => pick("before")} disabled={busy === "upload"} data-testid="button-prank-before"><Upload className="h-4 w-4" /> ጫን</Button>
                {before && <span className="text-xs text-muted-foreground">{before.name}</span>}
              </div>
              {before?.kind === "image" && <div className="flex items-center gap-3 text-xs"><span>የፎቶ ቆይታ {photoSecs}ሰ</span><Slider className="flex-1" min={1} max={8} step={1} value={[photoSecs]} onValueChange={(v) => setPhotoSecs(v[0])} /></div>}
            </div>

            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="text-sm font-medium">3 · የ AI ለውጥ ክሊፕ (Veo)</div>
              <div className="flex flex-wrap gap-1.5">
                {PRANK_PROMPTS.map((p) => <button key={p.en} type="button" className={chip(prompt === p.prompt)} onClick={() => setPrompt(p.prompt)} title={p.en}>{p.am} · {p.en}</button>)}
              </div>
              <Textarea rows={2} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="ወይም የራስህን መመሪያ ጻፍ (በእንግሊዝኛ ቢሆን ይሻላል)" data-testid="input-prank-prompt" />
              <label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={consent} onChange={(e) => setConsent(e.target.checked)} data-testid="check-prank-consent" />
                <span>በፎቶው/ቪዲዮው ያለው ሰው እኔ ነኝ፣ ወይም ለዚህ ቀልድ ፈቃዱን አግኝቻለሁ። ቀልዱ ጉዳት የማያስከትል ነው፤ አንድን ሰው ለማዋረድ፣ ለማስፈራራት ወይም እውነተኛ ዜና ለማስመሰል አልጠቀምበትም።</span></label>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={generate} disabled={!canGen} data-testid="button-prank-generate">{busy === "ai" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />} {busy === "ai" ? "እየተሰራ ነው (1–3 ደቂቃ)..." : "AI ክሊፕ አምርት"}</Button>
                <Button size="sm" variant="secondary" onClick={() => pick("ai")} disabled={busy === "upload"}><Upload className="h-4 w-4" /> ወይም የራሴን ክሊፕ ጫን</Button>
              </div>
              {msg && <p className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">{msg}</p>}
              {aiClip && <p className="text-xs text-muted-foreground">✓ {aiClip.name} ({Math.round(aiClip.dur)}ሰ)</p>}
            </div>

            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="text-sm font-medium">4 · የድምፅ ኢፌክቶች (በለውጡ ቅጽበት ይነሳሉ)</div>
              <div className="flex flex-wrap gap-1.5">
                {SFX.map((s) => <button key={s.id} type="button" className={chip(sfx.includes(s.id))} onClick={() => setSfx((a) => a.includes(s.id) ? a.filter((x) => x !== s.id) : [...a, s.id])} data-testid={`sfx-${s.id}`}>{s.am}</button>)}
                <button type="button" className="rounded-full border border-dashed border-border px-3 py-1 text-xs" onClick={async () => { const a = aud(); await a.ctx.resume(); sfx.forEach((k, i) => playSfx(a.ctx, [a.ctx.destination], k, a.ctx.currentTime + 0.02 + i * 0.12)); }}>▶ ሞክር</button>
              </div>
            </div>

            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="text-sm font-medium">5 · መግለጫና ታጎች</div>
              <Textarea rows={2} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="መግለጫ (አማርኛ / English) — «በ AI የተሰራ» ራሱ ይጨመራል" data-testid="input-prank-caption" />
              <Input value={tags} onChange={(e) => setTags(e.target.value)} data-testid="input-prank-tags" />
              <ComplianceGate module="prank_music" payload={cgPayload} onToken={setCgTok} aiLabeled={aiLbl} onAiLabeled={setAiLbl} />
              {!cgTok && !exported && <p className="text-xs text-red-600" data-testid="text-prank-locked">🔒 «ቅዳና አውጣ» የሚከፈተው ፍተሻው ሲያልፍ ብቻ ነው።</p>}
              {exported ? (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" asChild><a href={media(`/api/download/${exported}`)} download data-testid="link-prank-download"><Download className="h-4 w-4" /> አውርድ</a></Button>
                  <Button size="sm" onClick={() => handoff()} data-testid="button-prank-handoff"><Send className="h-4 w-4" /> ወደ ማጽደቅና መላክ</Button>
                </div>
              ) : <p className="text-xs text-muted-foreground">«ቅዳና አውጣ» ብለህ ቪዲዮውን አዘጋጅ፤ ከዚያ እዚህ ይታያል።</p>}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
