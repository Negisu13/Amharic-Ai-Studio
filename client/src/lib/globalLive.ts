// "Mizan Media Global" (English page only): lifelike anchor animation + studio scenes.
// Each anchor is a cut-out layer over a clean background plate. While the voice plays the anchor breathes, sways a
// little, blinks, and the jaw/lips move with the loudness of the voice. Nothing here is used by the Amharic page.
import { API_BASE } from "@/lib/queryClient";

const LIVE = `${API_BASE}/api/assets/global/live/`;
type Pt = [number, number];
export type LiveMeta = { W: number; H: number; cut: [number, number, number, number]; pts: Pt[] };
export type Rig = {
  key: string; meta: LiveMeta; cut: HTMLImageElement; plate: HTMLImageElement; soft: HTMLCanvasElement;
  fh: number; face: Pt; brow: number; // face height (brow→chin), face centre and brow line, in cut pixels
  jaw: HTMLCanvasElement; jawAt: Pt; mouth: { cx: number; y: number; w: number };
  eyes: { cx: number; cy: number; rx: number; ry: number; col: string; shade: string; lash: string }[];
};

let metaP: Promise<Record<string, LiveMeta>> | null = null;
const loadMeta = () => (metaP ||= fetch(`${LIVE}meta.json?v=2`).then((r) => r.json()).catch(() => { metaP = null; return {}; }));
const loadImg = (src: string) => new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => ok(i); i.onerror = bad; i.src = src; });
const rigs = new Map<string, Promise<Rig | null>>();

/** Loads (once) the cut-out, plate and face landmarks for an anchor photo key (anchor id, or "set-m"/"set-f"). */
export function loadRig(key: string): Promise<Rig | null> {
  if (!rigs.has(key)) rigs.set(key, (async () => {
    try {
      const meta = (await loadMeta())[key]; if (!meta) return null;
      const [cut, plate] = await Promise.all([loadImg(`${LIVE}${key}-cut.webp`), loadImg(`${LIVE}${key}-plate.jpg`)]);
      return build(key, meta, cut, plate);
    } catch { rigs.delete(key); return null; }
  })());
  return rigs.get(key)!;
}

function build(key: string, meta: LiveMeta, cut: HTMLImageElement, plate: HTMLImageElement): Rig {
  const p = meta.pts, avg = (...ix: number[]) => ix.reduce((s, i) => s + p[i][1], 0) / ix.length;
  const brow = avg(19, 24), fh = p[8][1] - brow;
  const face: Pt = [(p[0][0] + p[16][0]) / 2, (brow + p[8][1]) / 2];
  // jaw sprite: everything below the lip line inside the jaw contour, feathered so it blends when it moves
  const mid = (p[62][1] + p[66][1]) / 2, mx = fh * 0.03;
  const poly: Pt[] = [[p[48][0] - mx, mid], [p[54][0] + mx, mid], p[11], p[10], p[9], p[8], p[7], p[6], p[5]];
  const xs = poly.map((q) => q[0]), ys = poly.map((q) => q[1]), pad = Math.ceil(fh * 0.08);
  const bx = Math.floor(Math.min(...xs)) - pad, by = Math.floor(mid) - 2, bw = Math.ceil(Math.max(...xs)) - bx + pad, bh = Math.ceil(Math.max(...ys)) - by + pad;
  const jaw = document.createElement("canvas"); jaw.width = Math.max(2, bw); jaw.height = Math.max(2, bh);
  const j = jaw.getContext("2d")!;
  j.filter = `blur(${Math.max(1, fh * 0.018).toFixed(1)}px)`; j.fillStyle = "#fff";
  j.beginPath(); poly.forEach(([x, y], i) => (i ? j.lineTo(x - bx, y - by) : j.moveTo(x - bx, y - by))); j.closePath(); j.fill();
  j.filter = "none"; j.globalCompositeOperation = "source-in"; j.drawImage(cut, -bx, -by);
  // eyelid colour: skin just above each eye
  const probe = document.createElement("canvas"); probe.width = cut.width; probe.height = cut.height;
  const pc = probe.getContext("2d", { willReadFrequently: true })!; pc.drawImage(cut, 0, 0);
  const sample = (x: number, y: number, r: number) => {
    try {
      const d = pc.getImageData(Math.round(x - r), Math.round(y - r), Math.max(1, r * 2), Math.max(1, r * 2)).data; let R = 0, G = 0, B = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { R += d[i]; G += d[i + 1]; B += d[i + 2]; n++; }
      return n ? [R / n, G / n, B / n] : [150, 110, 90];
    } catch { return [150, 110, 90]; }
  };
  const eyes = [[36, 37, 38, 39, 40, 41], [42, 43, 44, 45, 46, 47]].map((e) => {
    const top = Math.min(p[e[1]][1], p[e[2]][1]), bot = Math.max(p[e[4]][1], p[e[5]][1]);
    const cx = (p[e[0]][0] + p[e[3]][0]) / 2, cy = (top + bot) / 2, w = p[e[3]][0] - p[e[0]][0];
    const eh = Math.max(bot - top, fh * 0.035);
    const [r, g, b] = sample(cx, top - eh * 0.9, Math.max(1, Math.round(w * 0.12)));
    return { cx, cy, rx: w * 0.6, ry: eh * 0.9, col: `rgb(${r | 0},${g | 0},${b | 0})`, shade: `rgb(${(r * 0.8) | 0},${(g * 0.74) | 0},${(b * 0.72) | 0})`, lash: `rgb(${(r * 0.35) | 0},${(g * 0.28) | 0},${(b * 0.25) | 0})` };
  });
  // soft (blurred) copy of the plate for the bands above/below a full-studio frame
  const soft = document.createElement("canvas"); soft.width = 96; soft.height = Math.max(2, Math.round((96 * plate.height) / plate.width));
  soft.getContext("2d")!.drawImage(plate, 0, 0, soft.width, soft.height);
  return { key, meta, cut, plate, soft, fh, face, brow, jaw, jawAt: [bx, by], mouth: { cx: (p[48][0] + p[54][0]) / 2, y: mid, w: p[54][0] - p[48][0] }, eyes };
}

// ---------- motion ----------
const BLINKS = (() => { const out: number[] = []; let t = 1.3, s = 7; while (t < 900) { out.push(t); s = (s * 9301 + 49297) % 233280; t += 2.6 + (s / 233280) * 3.2; } return out; })();
/** 0 = open … 1 = closed (a natural ~0.2 s blink every 2.6–5.8 s). */
export function blinkAt(t: number) {
  let lo = 0, hi = BLINKS.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (BLINKS[m] <= t) lo = m; else hi = m - 1; }
  const d = t - BLINKS[lo];
  if (d < 0 || d > 0.2) return 0;
  return d < 0.07 ? d / 0.07 : d < 0.1 ? 1 : 1 - (d - 0.1) / 0.1;
}
export type Motion = { t: number; amp: number; live: boolean };

/** Draws the anchor layer (cut-out space → current transform), with breathing, sway, blink and jaw motion. */
export function drawRig(ctx: CanvasRenderingContext2D, r: Rig, x: number, y: number, k: number, m: Motion) {
  const { cut, fh } = r, cw = cut.width, ch = cut.height;
  const t = m.t, on = m.live;
  const ang = on ? ((0.32 * Math.sin((2 * Math.PI * t) / 6.1) + 0.18 * Math.sin((2 * Math.PI * t) / 3.7 + 1) + m.amp * 0.22 * Math.sin((2 * Math.PI * t) / 1.1)) * Math.PI) / 180 : 0;
  const breath = on ? 0.0045 * Math.sin((2 * Math.PI * t) / 4.2) : 0;
  const dx = on ? 0.004 * cw * Math.sin((2 * Math.PI * t) / 7.3) : 0;
  ctx.save();
  ctx.translate(x + (cw / 2 + dx) * k, y + ch * k);
  ctx.rotate(ang); ctx.scale(k, k * (1 + breath)); ctx.translate(-cw / 2, -ch);
  ctx.drawImage(cut, 0, 0);
  // speaking: lower lip + chin drop with the loudness of the voice, mouth interior shows behind
  const dy = on ? Math.pow(Math.max(0, Math.min(1, m.amp)), 0.8) * fh * 0.05 : 0;
  if (dy > 0.4) {
    const { cx, y: my, w } = r.mouth;
    ctx.fillStyle = "rgb(60,24,26)";
    ctx.beginPath(); ctx.ellipse(cx, my + dy * 0.45, w * 0.34, dy * 0.6 + 1, 0, 0, Math.PI * 2); ctx.fill();
    ctx.drawImage(r.jaw, r.jawAt[0], r.jawAt[1] + dy);
  }
  // blink: upper lids come down over the eyes
  const b = on ? blinkAt(t) : 0;
  if (b > 0.02) for (const e of r.eyes) {
    ctx.save(); ctx.beginPath(); ctx.ellipse(e.cx, e.cy, e.rx, e.ry, 0, 0, Math.PI * 2); ctx.clip();
    ctx.filter = `blur(${Math.max(0.6, e.ry * 0.12).toFixed(1)}px)`;
    const top = e.cy - e.ry * 1.2, lid = e.cy - e.ry + e.ry * 1.45 * b; // the upper lid closes to just below the middle
    const g = ctx.createLinearGradient(0, top, 0, lid); g.addColorStop(0, e.col); g.addColorStop(1, e.shade);
    ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(e.cx - e.rx * 1.1, top);
    ctx.lineTo(e.cx + e.rx * 1.1, top); ctx.lineTo(e.cx + e.rx * 1.1, lid - e.ry * 0.2); ctx.quadraticCurveTo(e.cx, lid + e.ry * 0.25, e.cx - e.rx * 1.1, lid - e.ry * 0.2); ctx.closePath(); ctx.fill();
    if (b > 0.5) { // lash line
      ctx.strokeStyle = e.lash; ctx.lineWidth = Math.max(1, e.ry * 0.22); ctx.beginPath();
      ctx.moveTo(e.cx - e.rx * 0.95, lid - e.ry * 0.22); ctx.quadraticCurveTo(e.cx, lid + e.ry * 0.2, e.cx + e.rx * 0.95, lid - e.ry * 0.22); ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();
}

// ---------- voice loudness envelope (drives the lips) ----------
const envs = new Map<string, Promise<Float32Array | null>>();
const FPS = 50;
export function voiceEnvelope(url: string): Promise<Float32Array | null> {
  if (!envs.has(url)) envs.set(url, (async () => {
    try {
      const buf = await (await fetch(url)).arrayBuffer();
      const ac = new OfflineAudioContext(1, 2, 44100);
      const au = await ac.decodeAudioData(buf);
      const d = au.getChannelData(0), step = Math.round(au.sampleRate / FPS), n = Math.ceil(d.length / step);
      const raw = new Float32Array(n);
      for (let i = 0; i < n; i++) { let s = 0; const a = i * step, e = Math.min(d.length, a + step); for (let k = a; k < e; k++) s += d[k] * d[k]; raw[i] = Math.sqrt(s / Math.max(1, e - a)); }
      const sorted = Array.from(raw).sort((x, y) => x - y), ref = sorted[Math.floor(sorted.length * 0.92)] || 1;
      const out = new Float32Array(n); let v = 0;
      for (let i = 0; i < n; i++) {
        let x = raw[i] / ref; x = x < 0.12 ? 0 : Math.min(1, (x - 0.12) / 0.88);
        v = x > v ? v + (x - v) * 0.6 : v + (x - v) * 0.35; // quick open, softer close
        out[i] = v;
      }
      return out;
    } catch { envs.delete(url); return null; }
  })());
  return envs.get(url)!;
}
export const ampAt = (env: Float32Array | null, t: number) => (env && t >= 0 ? env[Math.min(env.length - 1, Math.floor(t * FPS))] || 0 : 0);

// ---------- scenes ----------
export type Framing = "full" | "medium" | "close";
export const ZOOM_OF: Record<Framing, number> = { full: 0, medium: 0.5, close: 1 };
/** 0 = full studio … 0.5 = medium … 1 = close: smooth (geometric) between the three camera scales */
const lz = (a: number, b: number, c: number, z: number) => { const q = Math.max(0, Math.min(1, z)); return q <= 0.5 ? a * Math.pow(b / a, q / 0.5) : b * Math.pow(c / b, (q - 0.5) / 0.5); };
const smooth = (x: number) => { const k = Math.max(0, Math.min(1, x)); return k * k * (3 - 2 * k); };
/** Broadcast camera: a close shot for the 3-second hook, then a new shot every ~6 s (around the chosen framing) with
 *  a 0.9 s move and a slow push-in inside each shot, so the picture is never still. */
export function cameraZoom(t: number, dur: number, base: number, playing: boolean, hookEnd = 3): number {
  if (!playing) return Math.max(base, 0.7); // poster / thumbnail: the anchor close with the BREAKING banner
  const hook = Math.max(base, 0.7);
  if (t < hookEnd) return hook + 0.08 * (t / hookEnd);
  const shots = [base, Math.min(1, base + 0.45), Math.max(0, base - 0.35), Math.min(1, base + 0.25)];
  const u = t - hookEnd, len = 6.2, i = Math.floor(u / len);
  const cur = shots[i % 4], prev = i === 0 ? hook + 0.08 : shots[(i + 3) % 4];
  const k = smooth((u - i * len) / 0.9);
  return prev + (cur - prev) * k + 0.06 * Math.max(0, (u - i * len) / len); // + slow push-in
}
export const FRAMINGS: { id: Framing; label: string }[] = [
  { id: "full", label: "Full studio" }, { id: "medium", label: "Medium" }, { id: "close", label: "Close" },
];
const W = 720, H = 1280;

/** Anchor photo with its own studio (newsroom photo or the Mizan set): the whole picture, person animated in place. */
export function drawPhotoScene(ctx: CanvasRenderingContext2D, r: Rig, zoom: number, m: Motion) {
  const sw = r.meta.W, sh = r.meta.H, cs = Math.max(W / sw, H / sh), ct = Math.min(W / sw, H / sh);
  const k = sw / sh < 1 ? lz(cs, cs * 1.3, cs * 1.7, zoom) : lz(cs * 0.62, cs * 0.8, cs * 1.02, zoom); // wide photos: anchor waist-up, soft studio above/below
  const iw = sw * k, ih = sh * k;
  const fx = r.meta.cut[0] + r.face[0], fy = r.meta.cut[1] + r.face[1];
  const x = iw > W ? Math.min(0, Math.max(W - iw, W / 2 - fx * k)) : (W - iw) / 2;
  const y = ih > H ? Math.min(0, Math.max(H - ih, H * 0.34 - fy * k)) : Math.max(0, Math.min(H - ih, 110));
  if (ih < H || iw < W) {
    ctx.drawImage(r.soft, 0, 0, r.soft.width, r.soft.height, ...coverRect(r.soft.width, r.soft.height));
    ctx.fillStyle = "rgba(4,10,20,0.45)"; ctx.fillRect(0, 0, W, H);
  }
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, iw, ih); ctx.clip();
  ctx.translate(x, y); ctx.scale(k, k);
  ctx.drawImage(r.plate, 0, 0, sw, sh);
  drawRig(ctx, r, r.meta.cut[0], r.meta.cut[1], 1, m);
  ctx.restore();
  if (ih < H && y > 0) { const g = ctx.createLinearGradient(0, y, 0, y + 50); g.addColorStop(0, "rgba(4,10,20,0.6)"); g.addColorStop(1, "rgba(4,10,20,0)"); ctx.fillStyle = g; ctx.fillRect(0, y, W, 50); }
}
function coverRect(w: number, h: number): [number, number, number, number] {
  const s = Math.max(W / w, H / h); return [(W - w * s) / 2, (H - h * s) / 2, w * s, h * s];
}

/** Any backdrop: backdrop → anchor (cut-out) → news desk with the logo. */
export function drawBackdropScene(ctx: CanvasRenderingContext2D, r: Rig, bg: HTMLImageElement | null, logo: HTMLImageElement | null, zoom: number, m: Motion) {
  const z = lz(1, 1.22, 1.5, zoom);
  const k = (H * 0.112) / r.fh;
  const deskTop = H * 0.25 + r.fh * k * 2.75;
  const fxS = W / 2, browS = deskTop - r.fh * k * 2.75;
  const x = fxS - r.face[0] * k, y = browS - r.brow * k;
  // zoom about the face, never showing past the backdrop edges
  const fyS = browS + r.fh * k * 0.5;
  const ox = Math.min(0, Math.max(W - W * z, W / 2 - fxS * z)), oy = Math.min(0, Math.max(H - H * z, H * 0.33 - fyS * z));
  ctx.save(); ctx.translate(ox, oy); ctx.scale(z, z);
  if (bg) ctx.drawImage(bg, ...coverRect(bg.width, bg.height)); else { ctx.fillStyle = "#0b1f3a"; ctx.fillRect(0, 0, W, H); }
  // soft shadow behind the anchor so the cut-out sits in the room
  const sh = ctx.createRadialGradient(W / 2, deskTop, 20, W / 2, deskTop, W * 0.55);
  sh.addColorStop(0, "rgba(0,0,0,0.35)"); sh.addColorStop(1, "rgba(0,0,0,0)"); ctx.fillStyle = sh; ctx.fillRect(0, deskTop - W * 0.5, W, W);
  drawRig(ctx, r, x, y, k, m);
  drawDesk(ctx, deskTop, logo);
  ctx.restore();
}
const softs = new WeakMap<HTMLImageElement, HTMLCanvasElement>();
function softOf(bg: HTMLImageElement) {
  let c = softs.get(bg);
  if (!c) {
    c = document.createElement("canvas"); c.width = 72; c.height = Math.max(2, Math.round((72 * bg.height) / bg.width));
    const x = c.getContext("2d")!; x.filter = "blur(2px) brightness(0.45)"; x.drawImage(bg, 0, 0, c.width, c.height); softs.set(bg, c);
  }
  return c;
}
/** The locked 9:16 Mizan studio film (same asset as the Amharic page), drawn 1:1 over the whole frame; the anchor sits
 *  behind its desk (desk top at y = 795 of 1280, centred), the film's own desk is redrawn in front of her. */
export function drawLockedStudio(ctx: CanvasRenderingContext2D, r: Rig | null, vid: HTMLVideoElement | HTMLImageElement, m: Motion) {
  ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  ctx.drawImage(vid, 0, 0, W, H);
  if (r) {
    const DESK = 795, FH = 72;                                       // desk top and face height (brow→chin) in frame units
    const ch = r.cut.naturalHeight || r.cut.height;
    const reach = (ch - r.brow) / r.fh;                              // how far the cut-out goes below the brow, in face heights
    const f = Math.max(2.4, Math.min(4.0, reach - 0.35));            // never lift her so far that the cut-out's bottom edge shows
    const k = FH / r.fh, browY = DESK - f * FH;
    drawRig(ctx, r, W / 2 - r.face[0] * k, browY - r.brow * k, k, m);
    ctx.beginPath(); ctx.rect(0, DESK, W, H - DESK); ctx.clip(); ctx.drawImage(vid, 0, 0, W, H); // the desk in front of her
  }
  ctx.restore();
}

export type DeskSeat = { deskY: number; x: number; fh: number }; // desk top, seat centre, anchor face height — fractions of the photo
/** A studio photo with its own desk (e.g. the Mizan gold studio): the anchor is seated at the desk at true scale,
 *  behind it. Full studio = the whole photo; Medium = filled frame; Close = the anchor at the desk. */
export function drawDeskStudio(ctx: CanvasRenderingContext2D, r: Rig, bg: HTMLImageElement, seat: DeskSeat, zoom: number, m: Motion) {
  const bw = bg.naturalWidth || bg.width, bh = bg.naturalHeight || bg.height;
  // the seated anchor, in photo pixels
  const fhI = seat.fh * bh, kI = fhI / r.fh, deskI = seat.deskY * bh;
  const browI = deskI - fhI * 2.45, fxI = seat.x * bw;
  const xI = fxI - r.face[0] * kI, yI = browI - r.brow * kI, fyI = browI + fhI * 0.5;
  // camera
  const cover = Math.max(W / bw, H / bh);
  // the desk top always lands just above the caption area, so captions and the name strip never cover the anchor
  const DESK_Y = 790;
  const s = lz(W / bw, cover * 1.1, cover * 1.6, zoom); // 0 = the whole studio, edge to edge
  const ox = bw * s <= W ? (W - bw * s) / 2 : Math.min(0, Math.max(W - bw * s, W / 2 - fxI * s));
  const oy = bh * s <= H ? Math.max(0, Math.min(H - bh * s, DESK_Y - deskI * s)) : Math.min(0, Math.max(H - bh * s, DESK_Y - deskI * s));
  const iw = bw * s, ih = bh * s;
  if (ih < H - 1) { // whole studio: a soft, darkened copy of the studio fills above/below (made once, cheap per frame)
    ctx.drawImage(softOf(bg), ...coverRect(bw, bh));
  }
  ctx.save(); ctx.beginPath(); ctx.rect(ox, oy, iw, ih); ctx.clip();
  ctx.translate(ox, oy); ctx.scale(s, s);
  ctx.drawImage(bg, 0, 0, bw, bh);
  drawRig(ctx, r, xI, yI, kI, m);
  // the desk in front of the anchor
  ctx.beginPath(); ctx.rect(0, deskI, bw, bh - deskI); ctx.clip(); ctx.drawImage(bg, 0, 0, bw, bh);
  ctx.restore();
}

function drawDesk(ctx: CanvasRenderingContext2D, top: number, logo: HTMLImageElement | null) {
  const inset = 40;
  ctx.beginPath(); ctx.moveTo(inset, top); ctx.lineTo(W - inset, top); ctx.lineTo(W + 30, H); ctx.lineTo(-30, H); ctx.closePath();
  const g = ctx.createLinearGradient(0, top, 0, top + 260);
  g.addColorStop(0, "#1c3a66"); g.addColorStop(0.08, "#0f2546"); g.addColorStop(1, "#050d1c");
  ctx.fillStyle = g; ctx.fill();
  // glossy desk top + gold trim
  const t = ctx.createLinearGradient(0, top, 0, top + 26); t.addColorStop(0, "rgba(255,255,255,0.28)"); t.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = t; ctx.fillRect(inset, top, W - inset * 2, 26);
  ctx.fillStyle = "#E0B53A"; ctx.fillRect(inset - 4, top - 3, W - (inset - 4) * 2, 5);
  ctx.fillStyle = "rgba(90,200,255,0.55)"; ctx.fillRect(inset + 10, top + 40, W - (inset + 10) * 2, 2);
  if (logo) { const s = 76; ctx.globalAlpha = 0.95; ctx.drawImage(logo, W / 2 - s / 2, top + 50, s, s); ctx.globalAlpha = 1; }
}

/** AI talking video (Hedra, square): drawn like a photo scene, no extra animation needed. */
export function drawVideoScene(ctx: CanvasRenderingContext2D, v: HTMLVideoElement, zoom: number) {
  const sw = v.videoWidth || 1, sh = v.videoHeight || 1, cs = Math.max(W / sw, H / sh), ct = Math.min(W / sw, H / sh);
  const k = lz(ct, Math.sqrt(ct * cs) * 1.1, cs, zoom);
  const iw = sw * k, ih = sh * k, x = (W - iw) / 2, y = ih >= H ? 0 : Math.max(0, Math.min(165, (H - ih) / 2));
  if (ih < H) { ctx.save(); ctx.filter = "blur(24px) brightness(0.55)"; ctx.drawImage(v, ...coverRect(sw, sh)); ctx.restore(); }
  ctx.drawImage(v, x, y, iw, ih);
}
