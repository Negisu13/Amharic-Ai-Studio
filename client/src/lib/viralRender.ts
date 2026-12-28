// Creative Viral Director — drawing layer for the Amharic page (phase 1). Everything here is drawn into the existing
// 720×1280 layout (the locked studio scales it ×1.5); with no plan (d.viral off/empty) nothing is drawn at all.
import { useEffect, useRef, useState } from "react";
import { media } from "@/lib/studio";
import { kenBurns, figureMoments, hasFigure, type ViralSettings, type ViralBeat } from "@shared/viralPlan";

type Seg = { start: number; end: number; kind: string; text: string; words?: [number, number][] };
type D = { viral?: ViralSettings; segments: Seg[]; style: { accent?: string } };
export type ViralAssets = { img: Map<string, HTMLImageElement>; vid: Map<string, HTMLVideoElement>; world: WorldShape[] | null };
type WorldShape = { n: string; c: [number, number]; p: number[][]; path?: Path2D };

export const viralOn = (d: D) => !!d.viral?.on && !!d.viral.beats?.length;
export const beatIndexAt = (v: ViralSettings, t: number) => v.beats.findIndex((b) => t >= b.start && t < b.end);

// ---------------------------------------------------------------- assets (images, clips, world map)
let worldP: Promise<WorldShape[] | null> | null = null;
function loadWorld() {
  return (worldP ||= fetch("./viral/world-110m.json").then((r) => r.json()).then((list: WorldShape[]) => {
    for (const s of list) { const p = new Path2D(); for (const r of s.p) { for (let i = 0; i < r.length; i += 2) (i ? p.lineTo(r[i], -r[i + 1]) : p.moveTo(r[i], -r[i + 1])); p.closePath(); } s.path = p; }
    return list;
  }).catch(() => { worldP = null; return null; }));
}
/** Loads every picture / clip the plan uses (same-origin /api/media files, so the canvas stays exportable). */
export function useViralAssets(d: D): React.MutableRefObject<ViralAssets> {
  const ref = useRef<ViralAssets>({ img: new Map(), vid: new Map(), world: null });
  const [, bump] = useState(0);
  const urls = (d.viral?.on ? d.viral.beats : []).map((b) => (b.url ? `${b.kind === "clip" ? "v" : "i"}|${b.url}` : "")).filter(Boolean);
  const key = urls.join(",") + (d.viral?.on && d.viral.map ? "|map" : "");
  useEffect(() => {
    const A = ref.current;
    for (const u of urls) {
      const [k, url] = [u[0], u.slice(2)];
      if (k === "i" && !A.img.has(url)) { const im = new Image(); im.crossOrigin = "anonymous"; im.onload = () => bump((x) => x + 1); im.src = media(url); A.img.set(url, im); }
      if (k === "v" && !A.vid.has(url)) { const v = document.createElement("video"); v.crossOrigin = "anonymous"; v.muted = true; v.loop = true; v.playsInline = true; v.preload = "auto"; v.oncanplay = () => bump((x) => x + 1); v.src = media(url); A.vid.set(url, v); }
    }
    if (d.viral?.on && d.viral.map && !A.world) void loadWorld().then((w) => { A.world = w; bump((x) => x + 1); });
  }, [key]);
  return ref;
}
/** The clip on screen at time t (fast export seeks it to `local` before drawing the frame). */
export function viralVideoAt(d: D, t: number, A: ViralAssets): { el: HTMLVideoElement; local: number } | null {
  if (!viralOn(d)) return null;
  const v = d.viral!, i = beatIndexAt(v, t), b = v.beats[i];
  if (!b || b.kind !== "clip" || !b.url || b.layout === "studio") return null;
  const el = A.vid.get(b.url); return el ? { el, local: t - b.start } : null;
}

// ---------------------------------------------------------------- small helpers
function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number) {
  const out: string[] = []; let line = "";
  for (const w of String(text || "").split(/\s+/).filter(Boolean)) { const tr = line ? line + " " + w : w; if (ctx.measureText(tr).width > maxW && line) { out.push(line); line = w; } else line = tr; }
  if (line) out.push(line); return out;
}
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const ease = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
const mediaSize = (el: HTMLImageElement | HTMLVideoElement) => (el instanceof HTMLVideoElement ? [el.videoWidth, el.videoHeight] : [el.naturalWidth, el.naturalHeight]);
const ready = (el?: HTMLImageElement | HTMLVideoElement | null) => !!el && (el instanceof HTMLVideoElement ? el.readyState >= 2 : el.complete && el.naturalWidth > 0);
/** cover-fit with a Ken Burns move */
function drawKB(ctx: CanvasRenderingContext2D, el: HTMLImageElement | HTMLVideoElement, x: number, y: number, w: number, h: number, i: number, p: number) {
  const [iw, ih] = mediaSize(el); if (!iw || !ih) return;
  const kb = kenBurns(i, p), s = Math.max(w / iw, h / ih) * kb.s, dw = iw * s, dh = ih * s;
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.drawImage(el, x + (w - dw) / 2 + kb.dx * w, y + (h - dh) / 2 + kb.dy * h, dw, dh); ctx.restore();
}
function mediaOf(b: ViralBeat, A: ViralAssets) { return b.url ? (b.kind === "clip" ? A.vid.get(b.url) : A.img.get(b.url)) || null : null; }
/** keep a clip running on the narration clock during live playback */
function syncClip(el: HTMLVideoElement, local: number, playing: boolean, exporting: boolean) {
  if (exporting) return;
  const dur = el.duration > 0 ? el.duration : 0, want = dur ? local % dur : local;
  if (playing) { if (el.paused) void el.play().catch(() => {}); if (Math.abs(el.currentTime - want) > 0.35) el.currentTime = want; }
  else { if (!el.paused) el.pause(); if (Math.abs(el.currentTime - want) > 0.1) el.currentTime = want; }
}
const anchorCopy = typeof document !== "undefined" ? document.createElement("canvas") : (null as any as HTMLCanvasElement);
/** copy the studio anchor out of the frame drawn so far (for split screen / picture-in-picture) */
function grabAnchor(ctx: CanvasRenderingContext2D, SC: number, sx: number, sy: number, sw: number, sh: number) {
  anchorCopy.width = Math.round(sw * SC); anchorCopy.height = Math.round(sh * SC);
  const x = anchorCopy.getContext("2d")!; x.drawImage(ctx.canvas, sx * SC, sy * SC, sw * SC, sh * SC, 0, 0, anchorCopy.width, anchorCopy.height);
  return anchorCopy;
}
function badge(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, FONT: string) {
  ctx.font = `600 18px ${FONT}`; const w = ctx.measureText(text).width + 22;
  ctx.fillStyle = "rgba(0,0,0,0.55)"; rr(ctx, x, y, w, 30, 6); ctx.fill(); ctx.fillStyle = "rgba(255,255,255,0.9)"; ctx.textBaseline = "middle"; ctx.fillText(text, x + 11, y + 16);
}

function inRing(r: number[], x: number, y: number) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// ---------------------------------------------------------------- the animated locator map (drawn by the app: 100 % original)
function drawMap(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, v: ViralSettings, world: WorldShape[] | null, FONT: string, accent: string) {
  const pl = v.place!; const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, "#061a33"); bg.addColorStop(1, "#020a16");
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const q = clamp01((u - 0.3) / 3.4), z = q < 0.5 ? 4 * q * q * q : 1 - Math.pow(-2 * q + 2, 3) / 2; // world → place, ease in-out
  const span = Math.exp(Math.log(150) + (Math.log(16) - Math.log(150)) * z); // degrees of longitude across the frame
  const cLon = 20 + (pl.lon - 20) * z, cLat = 8 + (pl.lat - 8) * z;
  const s = W / span, kx = Math.cos((cLat * Math.PI) / 180), cy = H * 0.42;
  ctx.save();
  ctx.translate(W / 2, cy); ctx.scale(s * kx, s); ctx.translate(-cLon, cLat);
  // graticule
  ctx.strokeStyle = "rgba(120,170,230,0.10)"; ctx.lineWidth = 1 / s;
  for (let g = -180; g <= 180; g += 10) { ctx.beginPath(); ctx.moveTo(g, -85); ctx.lineTo(g, 85); ctx.stroke(); }
  for (let g = -80; g <= 80; g += 10) { ctx.beginPath(); ctx.moveTo(-180, -g); ctx.lineTo(180, -g); ctx.stroke(); }
  if (world) {
    let hit: WorldShape | null = world.find((c) => c.p.some((r) => inRing(r, pl.lon, pl.lat))) || null;
    if (!hit && pl.country) hit = world.find((c) => c.n.toLowerCase() === pl.country!.toLowerCase()) || null;
    for (const c of world) { if (!c.path) continue; ctx.fillStyle = c === hit ? "rgba(224,181,58,0.20)" : "#173a5e"; ctx.fill(c.path); }
    ctx.strokeStyle = "rgba(140,190,240,0.55)"; ctx.lineWidth = 1.1 / s; for (const c of world) if (c.path) ctx.stroke(c.path);
    if (hit?.path) { ctx.strokeStyle = accent; ctx.lineWidth = 2.6 / s; ctx.stroke(hit.path); }
  }
  ctx.restore();
  // pin drops once the camera has arrived, then pulses
  const px = W / 2, py = cy, pu = u - 3.7;
  if (pu > 0) {
    const drop = ease(pu / 0.45), bounce = pu > 0.45 ? Math.sin(Math.min(1, (pu - 0.45) / 0.35) * Math.PI) * 10 : 0;
    const y = py - (1 - drop) * 220 - bounce;
    for (let k = 0; k < 3; k++) { const ph = ((pu * 0.9 + k / 3) % 1); ctx.strokeStyle = `rgba(224,181,58,${0.55 * (1 - ph)})`; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(px, py, 14 + ph * 70, (14 + ph * 70) * 0.45, 0, 0, Math.PI * 2); ctx.stroke(); }
    ctx.fillStyle = "#b3261e"; ctx.beginPath(); ctx.arc(px, y - 34, 20, Math.PI, 0); ctx.lineTo(px, y); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(px, y - 34, 7.5, 0, Math.PI * 2); ctx.fill();
    // place card
    const k = ease((pu - 0.3) / 0.5);
    if (k > 0) {
      ctx.save(); ctx.globalAlpha = k; ctx.font = `800 44px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      const name = pl.name || pl.country || "", tw = Math.min(W - 80, ctx.measureText(name).width + 70), ty = py + 70 + (1 - k) * 20;
      ctx.fillStyle = "rgba(4,14,28,0.86)"; rr(ctx, W / 2 - tw / 2, ty, tw, 74, 12); ctx.fill();
      ctx.fillStyle = accent; ctx.fillRect(W / 2 - tw / 2, ty + 70, tw * k, 4);
      ctx.fillStyle = "#fff"; ctx.fillText(name, W / 2, ty + 38);
      if (pl.country && pl.country !== name) { ctx.font = `600 22px ${FONT}`; ctx.fillStyle = "rgba(255,255,255,0.75)"; ctx.fillText(pl.country.toUpperCase(), W / 2, ty + 100); }
      ctx.restore();
    }
  }
}

// ---------------------------------------------------------------- kinetic figure card (moving background, counting number)
function drawGraphic(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, len: number, b: ViralBeat, FONT: string, accent: string) {
  const bg = ctx.createLinearGradient(0, 0, W, H); bg.addColorStop(0, "#0b1f3a"); bg.addColorStop(1, "#03101f"); ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  // drifting light streaks + particles: the card is never a static slide
  ctx.save(); ctx.globalCompositeOperation = "lighter";
  for (let k = 0; k < 5; k++) { const x = ((k * 173 + u * (40 + k * 12)) % (W + 400)) - 200; const g = ctx.createLinearGradient(x, 0, x + 160, H); g.addColorStop(0, "rgba(224,181,58,0)"); g.addColorStop(0.5, "rgba(224,181,58,0.07)"); g.addColorStop(1, "rgba(224,181,58,0)"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
  for (let k = 0; k < 40; k++) { const x = (k * 97.3) % W, y = (H - ((k * 211 + u * (18 + (k % 7) * 6)) % H)); ctx.fillStyle = `rgba(180,210,255,${0.12 + (k % 5) * 0.04})`; ctx.fillRect(x, y, 2, 2); }
  ctx.restore();
  const m = (b.text || "").match(/[$€£]?\s?\d[\d,.]*\s*(?:%|በመቶ|ሚሊዮን|ቢሊዮን|million|billion)?(?:\s*(?:ብር|ዶላር|ETB|USD))?/i);
  const fig = (m?.[0] || "").trim();
  const e = ease(u / 0.6), cnt = clamp01(u / 1.3);
  ctx.save(); ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.font = `700 28px ${FONT}`; const lab = fig ? "ቁልፍ አሃዝ" : "ዋና ነጥብ", lw = ctx.measureText(lab).width + 46;
  ctx.fillStyle = "#b3261e"; rr(ctx, W / 2 - lw / 2, H * 0.17 - 26 - 30 * (1 - e), lw, 52, 10); ctx.fill(); ctx.fillStyle = "#fff"; ctx.fillText(lab, W / 2, H * 0.17 - 30 * (1 - e));
  if (fig) {
    // count the leading number up (keeps its decimals/commas), units stay as written
    const nm = fig.match(/\d[\d,.]*/)?.[0] || "", raw = Number(nm.replace(/,/g, "")), dec = (nm.split(".")[1] || "").length;
    const shown = Number.isFinite(raw) && raw > 0 && !/^\d{4}$/.test(nm) ? fig.replace(nm, (raw * cnt).toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec })) : fig;
    let fs = 130; ctx.font = `900 ${fs}px ${FONT}`; while (ctx.measureText(shown).width > W - 80 && fs > 54) { fs -= 6; ctx.font = `900 ${fs}px ${FONT}`; }
    ctx.fillStyle = accent; ctx.fillText(shown, W / 2, H * 0.3 + 20 * (1 - e));
  }
  if (!fig) { // editorial card (no picture found): the beat's opening words, big, over the moving background
    const words = String(b.text || "").replace(/[።፣፤]+/g, " ").split(/\s+/).filter(Boolean).slice(0, 6).join(" ");
    let fs = 64, ls: string[] = []; for (; fs >= 36; fs -= 4) { ctx.font = `800 ${fs}px ${FONT}`; ls = wrap(ctx, words, W - 120); if (ls.length <= 3) break; }
    ctx.fillStyle = "#fff"; ls.slice(0, 3).forEach((l, k) => ctx.fillText(l, W / 2, H * 0.27 + k * fs * 1.25 + 20 * (1 - e)));
    ctx.fillStyle = accent; ctx.fillRect(W / 2 - 90, H * 0.27 + Math.min(3, ls.length) * fs * 1.25 - 10, 180 * e, 6);
    ctx.restore(); return;
  }
  // only the words right around the figure (the full sentence is already in the subtitle — never shown twice)
  const ws = String(b.text || "").split(/\s+/), fi = ws.findIndex((w) => /\d/.test(w));
  let j = fi + 1; while (j < ws.length && fig.includes(ws[j].replace(/[።፣፤,;:!?]+$/, ""))) j++; // skip the unit words already in the figure
  const ctxt = fi >= 0 ? ws.slice(j, j + 3).join(" ").replace(/[።፣፤,;:!?]+.*$/, "") : "";
  if (ctxt && !fig.includes(ctxt)) { ctx.font = `700 40px ${FONT}`; ctx.fillStyle = "#fff"; ctx.globalAlpha = clamp01((u - 0.4) / 0.5); ctx.fillText(ctxt, W / 2, H * 0.4); }
  ctx.restore();
  void len;
}

// ---------------------------------------------------------------- main stage (before the news chrome)
export type StageOpts = { W: number; H: number; t: number; total: number; d: D; SC: number; A: ViralAssets; FONT: string; playing: boolean; exporting: boolean };
/** Draws the beat's layout over the studio. Returns true while a picture/graphic covers the frame. */
export function drawViralStage(ctx: CanvasRenderingContext2D, o: StageOpts): boolean {
  const { W, H, t, d, A, FONT, SC } = o; if (!viralOn(d)) return false;
  const v = d.viral!, accent = d.style.accent || "#E0B53A";
  let covered = false;
  const i = beatIndexAt(v, t), b = v.beats[i];
  const drawBeat = (bb: ViralBeat, bi: number, at: number, alpha: number) => {
    if (alpha <= 0.01 || bb.layout === "studio") return;
    const u = at - bb.start, len = Math.max(0.5, bb.end - bb.start), p = clamp01(u / len);
    ctx.save(); ctx.globalAlpha = alpha;
    if (bb.layout === "map") { if (v.place) { drawMap(ctx, W, H, u, v, A.world, FONT, accent); covered = true; } }
    else if (bb.layout === "graphic") { drawGraphic(ctx, W, H, u, len, bb, FONT, accent); covered = true; }
    else {
      const el = mediaOf(bb, A);
      if (el instanceof HTMLVideoElement) syncClip(el, u, o.playing, o.exporting);
      if (!ready(el)) { ctx.restore(); return; }
      if (bb.layout === "full") {
        ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H); drawKB(ctx, el!, 0, 0, W, H, bi, p);
        const g = ctx.createLinearGradient(0, H * 0.5, 0, H); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0.6)"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        covered = true;
      } else if (bb.layout === "pip") {
        const an = grabAnchor(ctx, SC, 200, 380, 320, 480);
        ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H); drawKB(ctx, el!, 0, 0, W, H, bi, p);
        const x = W - 28 - 190, y = 420, w = 190, h = 285;
        ctx.save(); ctx.shadowColor = "rgba(0,0,0,0.6)"; ctx.shadowBlur = 24; ctx.fillStyle = "#000"; rr(ctx, x, y, w, h, 16); ctx.fill(); ctx.restore();
        ctx.save(); rr(ctx, x, y, w, h, 16); ctx.clip(); ctx.drawImage(an, x, y, w, h); ctx.restore();
        ctx.strokeStyle = accent; ctx.lineWidth = 4; rr(ctx, x, y, w, h, 16); ctx.stroke();
        ctx.font = `700 16px ${FONT}`; ctx.fillStyle = "#b3261e"; rr(ctx, x + 10, y + 10, 64, 26, 5); ctx.fill(); ctx.fillStyle = "#fff"; ctx.textBaseline = "middle"; ctx.fillText("ቀጥታ", x + 20, y + 24);
        covered = true;
      } else if (bb.layout === "split") {
        const an = grabAnchor(ctx, SC, 210, 400, 300, 521);
        ctx.fillStyle = "rgba(2,8,18,0.72)"; ctx.fillRect(0, 0, W, H);
        const y = 150, h = 570, lw = 328;
        ctx.save(); rr(ctx, 24, y, lw, h, 14); ctx.clip(); drawKB(ctx, el!, 24, y, lw, h, bi, p); ctx.restore();
        ctx.save(); rr(ctx, 368, y, lw, h, 14); ctx.clip(); ctx.drawImage(an, 368, y, lw, h); ctx.restore();
        ctx.strokeStyle = accent; ctx.lineWidth = 3; rr(ctx, 24, y, lw, h, 14); ctx.stroke(); rr(ctx, 368, y, lw, h, 14); ctx.stroke();
        ctx.fillStyle = accent; ctx.fillRect(W / 2 - 2, y + 30, 4, h - 60);
        covered = true;
      }
      // honest labelling of pictures that are not from the story itself
      if (bb.source === "stock" || bb.source === "ai") badge(ctx, bb.source === "ai" ? "AI ምስል" : "ምሳሌ ምስል", bb.layout === "split" ? 36 : 28, bb.layout === "split" ? 676 : 690, FONT);
    }
    ctx.restore();
  };
  if (b) {
    const u = t - b.start, len = b.end - b.start;
    const fin = Math.min(1, u / 0.35), fout = Math.min(1, (len - u) / 0.3);
    drawBeat(b, i, t, Math.max(0, Math.min(fin, fout)));
  }
  // seamless loop: the last second flows back into the very first picture
  if (v.loop && o.total > 4 && t > o.total - 1.0 && v.beats[0] && v.beats[0].layout !== "studio") {
    drawBeat(v.beats[0], 0, v.beats[0].start, ease((t - (o.total - 1.0)) / 1.0));
  }
  return covered;
}

// ---------------------------------------------------------------- overlays on top (after the chrome)
const figCache = new WeakMap<object, { t: number; text: string }[]>();
export function drawViralTop(ctx: CanvasRenderingContext2D, o: StageOpts & { safeTop: number }) {
  const { W, H, t, d, FONT, total } = o; if (!viralOn(d)) return;
  const v = d.viral!, accent = d.style.accent || "#E0B53A", st = o.safeTop;
  const i = beatIndexAt(v, t), b = v.beats[i];
  // story progress bar + fact counter
  if (v.progress && total > 0) {
    ctx.fillStyle = "rgba(255,255,255,0.18)"; ctx.fillRect(0, 0, W, 6);
    ctx.fillStyle = accent; ctx.fillRect(0, 0, W * clamp01(t / total), 6);
    const body = d.segments.filter((s) => s.kind === "body"), k = body.findIndex((s) => t >= s.start && t < s.end);
    if (k >= 0 && body.length > 1) {
      ctx.font = `700 20px ${FONT}`; const lab = `ፋክት ${k + 1}/${body.length}`, w = ctx.measureText(lab).width + 26;
      ctx.fillStyle = "rgba(0,0,0,0.6)"; rr(ctx, 36, 136 + st, w, 34, 8); ctx.fill(); ctx.fillStyle = accent; ctx.fillRect(36, 136 + st, 5, 34);
      ctx.fillStyle = "#fff"; ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.fillText(lab, 50, 154 + st);
    }
  }
  // kinetic data pop-up the moment a figure is spoken (not on the map / figure card — they already show it)
  if (v.pops && (!b || (b.layout !== "graphic" && b.layout !== "map"))) {
    let figs = figCache.get(d.segments); if (!figs) { figs = figureMoments(d.segments); figCache.set(d.segments, figs); }
    const f = figs.find((x) => t >= x.t && t < x.t + 2.6);
    if (f) {
      const u = t - f.t, k = Math.min(ease(u / 0.35), clamp01((2.6 - u) / 0.3));
      ctx.save(); ctx.globalAlpha = k;
      // split screen: the anchor sits top-right — the pop-up goes to the bottom of the picture panel (left), never on her face
      const split = b?.layout === "split";
      ctx.font = `900 46px ${FONT}`; const fw = Math.min(split ? 220 : W - 200, ctx.measureText(f.text).width);
      const w = fw + 92, h = 78, x = split ? 36 - (1 - k) * 60 : W - 28 - w + (1 - k) * 60, y = split ? 150 + 570 - h - 14 : 150 + st;
      ctx.fillStyle = "rgba(4,14,28,0.88)"; rr(ctx, x, y, w, h, 14); ctx.fill();
      ctx.fillStyle = accent; rr(ctx, x, y, 12, h, 6); ctx.fill();
      // little rising-bars icon
      for (let j = 0; j < 3; j++) { const bh = 12 + j * 10 * k; ctx.fillStyle = accent; ctx.fillRect(x + 26 + j * 10, y + h / 2 + 18 - bh, 7, bh); }
      ctx.fillStyle = "#fff"; ctx.textBaseline = "middle"; ctx.textAlign = "left";
      ctx.save(); if (ctx.measureText(f.text).width > fw) { ctx.translate(x + 70, 0); ctx.scale(fw / ctx.measureText(f.text).width, 1); ctx.translate(-(x + 70), 0); }
      ctx.fillText(f.text, x + 70, y + h / 2 + 2); ctx.restore();
      ctx.restore();
    }
  }
  // poll card at ~70 % (drives comments), never during the closing part
  const cta = d.segments.find((s) => s.kind === "cta");
  const pt = total * 0.7;
  if (v.poll && v.pollQ && total > 20 && t >= pt && t < pt + 4.5 && !(cta && t >= cta.start - 0.3)) {
    const u = t - pt, k = Math.min(ease(u / 0.4), clamp01((4.5 - u) / 0.4));
    ctx.save(); ctx.globalAlpha = k; ctx.translate(0, (1 - k) * -30);
    const x = 40, w = W - 80, y = 170 + st;
    ctx.font = `800 34px ${FONT}`; const ql = wrap(ctx, v.pollQ.q, w - 60).slice(0, 2), h = 96 + ql.length * 44 + 2 * 66;
    ctx.fillStyle = "rgba(4,14,28,0.9)"; rr(ctx, x, y, w, h, 18); ctx.fill(); ctx.strokeStyle = accent; ctx.lineWidth = 3; rr(ctx, x, y, w, h, 18); ctx.stroke();
    ctx.font = `700 22px ${FONT}`; ctx.fillStyle = "#b3261e"; rr(ctx, x + 24, y + 20, 150, 36, 8); ctx.fill(); ctx.fillStyle = "#fff"; ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.fillText("የእርስዎ ድምጽ", x + 38, y + 39);
    ctx.font = `800 34px ${FONT}`; ql.forEach((l, j) => ctx.fillText(l, x + 30, y + 92 + j * 44));
    const oy = y + 82 + ql.length * 44;
    [["A", v.pollQ.a], ["B", v.pollQ.b]].forEach(([L, txt], j) => {
      const yy = oy + j * 66; ctx.fillStyle = "rgba(255,255,255,0.1)"; rr(ctx, x + 24, yy, w - 48, 54, 27); ctx.fill();
      ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(x + 52, yy + 27, 19, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#111"; ctx.font = `800 22px ${FONT}`; ctx.textAlign = "center"; ctx.fillText(L, x + 52, yy + 28);
      ctx.fillStyle = "#fff"; ctx.font = `700 26px ${FONT}`; ctx.textAlign = "left"; ctx.fillText(String(txt), x + 84, yy + 28);
    });
    ctx.font = `600 20px ${FONT}`; ctx.fillStyle = "rgba(255,255,255,0.75)"; ctx.textAlign = "right"; ctx.fillText("በኮመንት ይመልሱ ↓", x + w - 24, y + 39);
    ctx.restore();
  }
}

// ---------------------------------------------------------------- micro-SFX (synthesised here: original, no licence)
export function cutTimes(v: ViralSettings | undefined): { t: number; kind: "whoosh" | "pulse" }[] {
  if (!v?.on || !v.sfx) return [];
  const out: { t: number; kind: "whoosh" | "pulse" }[] = [];
  v.beats.forEach((b, i) => { if (i > 0 && b.layout !== v.beats[i - 1].layout) out.push({ t: Math.max(0, b.start - 0.12), kind: "whoosh" }); });
  if (v.beats[0]?.layout === "map" && v.place) out.push({ t: v.beats[0].start + 3.0, kind: "pulse" });
  return out;
}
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
export { hasFigure };
