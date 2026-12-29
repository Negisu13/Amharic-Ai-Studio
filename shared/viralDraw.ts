// Creative Viral Director — ONE drawing module for the phone preview / fast export (browser canvas) and the server
// export (@napi-rs/canvas). Everything is drawn in the 720×1280 layout. The caller supplies an environment (media
// lookup, anchor copy) so the same pixels come out on the phone and on Railway.
import { kenBurns, figureMoments, deriveCard, stripDates, liveViral, mediaLabelOf, CARD_LAYOUTS, type ViralSettings, type ViralBeat, type CardData } from "./viralPlan";

type Ctx = any; // CanvasRenderingContext2D (browser) or SKRSContext2D (server)
type Seg = { start: number; end: number; kind: string; text: string; words?: [number, number][] };
export type ViralDrawData = { viral?: ViralSettings; segments: Seg[]; style: { accent?: string } };
export type WorldShape = { n: string; c: [number, number]; p: number[][]; path?: any };
export type ViralEnv = {
  mode: "client" | "server";
  FONT: string;
  /** decoded picture / clip frame for a beat (null = not ready, or drawn by ffmpeg on the server) */
  media: (b: ViralBeat) => any | null;
  size: (el: any) => [number, number];
  /** client: copy of the anchor region of the frame drawn so far (server: ffmpeg overlays the anchor itself) */
  grabAnchor?: (sx: number, sy: number, sw: number, sh: number) => any;
  world: WorldShape[] | null;
  /** satellite map card: stitched Esri imagery per zoom level (null / missing = the vector map is drawn) */
  sat?: { kind: "city" | "country"; levels: { z: number; cx: number; cy: number; img: any }[]; attribution: string } | null;
};
export const viralOn = (d: ViralDrawData) => !!d.viral?.on && !!d.viral.beats?.length;
export const beatIndexAt = (v: ViralSettings, t: number) => v.beats.findIndex((b) => t >= b.start && t < b.end);
/** the last beat (sign-off) is always the anchor in her studio */
export const isClosing = (v: ViralSettings, i: number) => i >= 0 && v.beats.length > 2 && i === v.beats.length - 1;

// ---- the Director's own on-screen words
const L = {
  am: { fact: "ፋክት", live: "ቀጥታ", stock: "ምሳሌ ምስል", ai: "AI ምስል", figure: "ቁልፍ አሃዝ", point: "ዋና ነጥብ", vote: "የእርስዎ ድምጽ", comment: "በኮመንት ይመልሱ ↓", vs: "VS", timeline: "የጊዜ ሰሌዳ", compare: "ንጽጽር", quote: "ዋና መልእክት", stat: "በአሃዝ" },
  en: { fact: "FACT", live: "LIVE", stock: "ILLUSTRATIVE", ai: "AI IMAGE", figure: "KEY FIGURE", point: "KEY POINT", vote: "YOUR VOTE", comment: "Comment below ↓", vs: "VS", timeline: "TIMELINE", compare: "COMPARISON", quote: "IN THEIR WORDS", stat: "BY THE NUMBERS" },
};
const lab = (v: ViralSettings) => L[v.lang === "en" ? "en" : "am"];

// ---- PiP / split geometry (shared with the server's ffmpeg anchor overlays)
export const PIP = { x: 720 - 28 - 190, y: 420, w: 190, h: 285, src: { x: 200, y: 380, w: 320, h: 480 } };
export const SPLIT = { y: 150, h: 570, lw: 328, lx: 24, rx: 368, src: { x: 210, y: 400, w: 300, h: 521 } };

// ---------------------------------------------------------------- helpers
export function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function wrap(ctx: Ctx, text: string, maxW: number) {
  const out: string[] = []; let line = "";
  for (const w of String(text || "").split(/\s+/).filter(Boolean)) { const tr = line ? line + " " + w : w; if (ctx.measureText(tr).width > maxW && line) { out.push(line); line = w; } else line = tr; }
  if (line) out.push(line); return out;
}
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const ease = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
const easeIO = (x: number) => { const q = clamp01(x); return q < 0.5 ? 4 * q * q * q : 1 - Math.pow(-2 * q + 2, 3) / 2; };
function fitFont(ctx: Ctx, text: string, weight: number, max: number, min: number, width: number, FONT: string) {
  let fs = max; ctx.font = `${weight} ${fs}px ${FONT}`; while (fs > min && ctx.measureText(text).width > width) { fs -= 2; ctx.font = `${weight} ${fs}px ${FONT}`; }
  return fs;
}
function drawKB(ctx: Ctx, env: ViralEnv, el: any, x: number, y: number, w: number, h: number, i: number, p: number) {
  const [iw, ih] = env.size(el); if (!iw || !ih) return;
  const kb = kenBurns(i, p), s = Math.max(w / iw, h / ih) * kb.s, dw = iw * s, dh = ih * s;
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.drawImage(el, x + (w - dw) / 2 + kb.dx * w, y + (h - dh) / 2 + kb.dy * h, dw, dh); ctx.restore();
}
/** "ምሳሌ" / "ILLUSTRATION": small dark pill with bold white text, drawn the same in the preview and the export */
export function drawMediaBadge(ctx: Ctx, lang: "am" | "en", x: number, y: number, FONT: string, alpha = 1, ai = false): number {
  // an AI-made picture keeps its AI disclosure inside the same badge
  const text = (lang === "en" ? "ILLUSTRATION" : "ምሳሌ") + (ai ? " · AI" : "");
  ctx.save(); ctx.globalAlpha *= alpha;
  ctx.font = `800 ${lang === "en" ? 17 : 19}px ${FONT}`; const w = ctx.measureText(text).width + 30, h = 32;
  ctx.fillStyle = "rgba(8,10,14,0.66)"; rr(ctx, x, y, w, h, h / 2); ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.28)"; ctx.lineWidth = 1.2; rr(ctx, x + 0.6, y + 0.6, w - 1.2, h - 1.2, h / 2); ctx.stroke();
  ctx.fillStyle = "#ffffff"; ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.fillText(text, x + 15, y + h / 2 + 1);
  ctx.restore(); return w;
}
/** where the badge goes on a full-screen picture: top-left, just below the top chips (x 36, y 136 + safe area) */
export const MEDIA_BADGE_Y = (safeTop: number) => 136 + safeTop;
function badge(ctx: Ctx, text: string, x: number, y: number, FONT: string) {
  ctx.font = `600 18px ${FONT}`; const w = ctx.measureText(text).width + 22;
  ctx.fillStyle = "rgba(0,0,0,0.55)"; rr(ctx, x, y, w, 30, 6); ctx.fill(); ctx.fillStyle = "rgba(255,255,255,0.9)"; ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.fillText(text, x + 11, y + 16);
}
function tag(ctx: Ctx, text: string, cx: number, y: number, e: number, FONT: string) {
  ctx.font = `700 28px ${FONT}`; const lw = ctx.measureText(text).width + 46;
  ctx.fillStyle = "#b3261e"; rr(ctx, cx - lw / 2, y - 26 - 30 * (1 - e), lw, 52, 10); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(text, cx, y - 30 * (1 - e));
}
function inRing(r: number[], x: number, y: number) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** build Path2D outlines once (caller passes the environment's Path2D) */
export function buildWorld(list: WorldShape[], P2D: any): WorldShape[] {
  for (const s of list) { const p = new P2D(); for (const r of s.p) { for (let i = 0; i < r.length; i += 2) (i ? p.lineTo(r[i], -r[i + 1]) : p.moveTo(r[i], -r[i + 1])); p.closePath(); } s.path = p; }
  return list;
}

// ---------------------------------------------------------------- moving news background for every card (never a static slide)
function cardBg(ctx: Ctx, W: number, H: number, u: number, hue: "navy" | "wine" | "teal" | "night" = "navy") {
  const C = { navy: ["#0b1f3a", "#03101f"], wine: ["#2a0c14", "#0c0408"], teal: ["#06302f", "#021413"], night: ["#141430", "#06060f"] }[hue];
  const bg = ctx.createLinearGradient(0, 0, W, H); bg.addColorStop(0, C[0]); bg.addColorStop(1, C[1]); ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.globalCompositeOperation = "lighter";
  for (let k = 0; k < 5; k++) { const x = ((k * 173 + u * (40 + k * 12)) % (W + 400)) - 200; const g = ctx.createLinearGradient(x, 0, x + 160, H); g.addColorStop(0, "rgba(224,181,58,0)"); g.addColorStop(0.5, "rgba(224,181,58,0.07)"); g.addColorStop(1, "rgba(224,181,58,0)"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
  for (let k = 0; k < 40; k++) { const x = (k * 97.3) % W, y = H - ((k * 211 + u * (18 + (k % 7) * 6)) % H); ctx.fillStyle = `rgba(180,210,255,${0.12 + (k % 5) * 0.04})`; ctx.fillRect(x, y, 2, 2); }
  // slow-moving grid, like a broadcast graphics wall
  ctx.strokeStyle = "rgba(120,170,230,0.06)"; ctx.lineWidth = 1;
  const off = (u * 12) % 60; for (let y = -60 + off; y < H; y += 60) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.restore();
}

// ---------------------------------------------------------------- locator map
// ---------------------------------------------------------------- satellite hybrid map (Esri imagery + labels)
function drawSat(ctx: Ctx, W: number, H: number, u: number, v: ViralSettings, env: ViralEnv, accent: string) {
  const pl = v.place!, FONT = env.FONT, L = env.sat!.levels, cy = H * 0.4;
  ctx.fillStyle = "#06121f"; ctx.fillRect(0, 0, W, H);
  // smooth zoom from the widest level to the closest (0.3 → 3.7 s), then a slow push-in while the pin is shown
  const z0 = L[0].z, z1 = L[L.length - 1].z;
  const zt = u < 3.7 ? z0 + (z1 - z0) * easeIO((u - 0.3) / 3.4) : z1 + Math.min(0.35, (u - 3.7) * 0.06);
  let i = 0; while (i + 1 < L.length && L[i + 1].z <= zt) i++;
  const lay = (lv: typeof L[0], a: number) => {
    if (a <= 0.01) return; const s = 2 ** (zt - lv.z);
    ctx.save(); ctx.globalAlpha = a; ctx.translate(W / 2, cy); ctx.scale(s, s); ctx.drawImage(lv.img, -lv.cx, -lv.cy); ctx.restore();
  };
  lay(L[i], 1);
  const nx = L[i + 1]; if (nx && zt > nx.z - 0.3) lay(nx, clamp01((zt - (nx.z - 0.3)) / 0.3));
  // light news grade + dark edges top and bottom only (chips, logo, captions and lower-third stay crisp)
  ctx.fillStyle = "rgba(4,12,24,0.10)"; ctx.fillRect(0, 0, W, H);
  let g = ctx.createLinearGradient(0, 0, 0, H * 0.2); g.addColorStop(0, "rgba(0,0,0,0.62)"); g.addColorStop(1, "rgba(0,0,0,0)"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H * 0.2);
  g = ctx.createLinearGradient(0, H * 0.58, 0, H); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0.7)"); ctx.fillStyle = g; ctx.fillRect(0, H * 0.58, W, H * 0.42);
  // viral polish: target brackets close in while the camera dives, then lock on the place
  const px = W / 2, lock = ease((u - 3.2) / 0.5);
  if (u > 0.4) {
    const r = 150 - 70 * easeIO((u - 0.4) / 3.3), k = 26, a = Math.min(1, (u - 0.4) / 0.4) * (1 - 0.5 * lock);
    ctx.save(); ctx.strokeStyle = `rgba(255,255,255,${0.85 * a})`; ctx.lineWidth = 3;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { ctx.beginPath(); ctx.moveTo(px + sx * r, cy + sy * (r - k)); ctx.lineTo(px + sx * r, cy + sy * r); ctx.lineTo(px + sx * (r - k), cy + sy * r); ctx.stroke(); }
    ctx.restore();
  }
  pinAndLabel(ctx, W, H, u, pl, FONT, accent, px, cy, true);
  // coordinates + imagery credit
  if (u > 4.2) {
    const a = clamp01((u - 4.2) / 0.4);
    const ll = `${Math.abs(pl.lat).toFixed(2)}°${pl.lat >= 0 ? "N" : "S"}  ${Math.abs(pl.lon).toFixed(2)}°${pl.lon >= 0 ? "E" : "W"}`;
    ctx.save(); ctx.globalAlpha = a; ctx.font = `700 20px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const tw = ctx.measureText(ll).width + 34; ctx.fillStyle = "rgba(4,14,28,0.72)"; rr(ctx, W / 2 - tw / 2, cy + 196, tw, 34, 17); ctx.fill();
    ctx.fillStyle = "#ffffff"; ctx.fillText(ll, W / 2, cy + 213); ctx.restore();
  }
  ctx.save(); ctx.font = `600 13px ${FONT}`; ctx.textAlign = "right"; ctx.textBaseline = "middle"; ctx.fillStyle = "rgba(255,255,255,0.7)";
  ctx.fillText(env.sat!.attribution, W - 18, H * 0.585); ctx.restore();
}
/** red pin with a pulsing radar ring, then the "City / COUNTRY" label under it (upper-middle safe zone) */
function pinAndLabel(ctx: Ctx, W: number, H: number, u: number, pl: NonNullable<ViralSettings["place"]>, FONT: string, accent: string, px: number, py: number, sat = false) {
  const pu = u - 3.7;
  if (pu <= 0) return;
  const drop = ease(pu / 0.45), bounce = pu > 0.45 ? Math.sin(Math.min(1, (pu - 0.45) / 0.35) * Math.PI) * 10 : 0;
  const y = py - (1 - drop) * 220 - bounce;
  for (let k = 0; k < 3; k++) { const ph = (pu * 0.9 + k / 3) % 1; ctx.strokeStyle = sat ? `rgba(255,70,60,${0.7 * (1 - ph)})` : `rgba(224,181,58,${0.55 * (1 - ph)})`; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(px, py, 14 + ph * 70, (14 + ph * 70) * 0.45, 0, 0, Math.PI * 2); ctx.stroke(); }
  if (sat) { ctx.save(); ctx.shadowColor = "rgba(0,0,0,0.55)"; ctx.shadowBlur = 12; ctx.shadowOffsetY = 4; }
  ctx.fillStyle = "#d32f2f"; ctx.beginPath(); ctx.arc(px, y - 34, 20, Math.PI, 0); ctx.lineTo(px, y); ctx.closePath(); ctx.fill();
  if (sat) ctx.restore();
  ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(px, y - 34, 7.5, 0, Math.PI * 2); ctx.fill();
  const k = ease((pu - 0.3) / 0.5);
  if (k > 0) {
    ctx.save(); ctx.globalAlpha = k; ctx.font = `800 44px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const name = pl.name || pl.country || "", tw = Math.min(W - 80, ctx.measureText(name).width + 70), ty = py + 70 + (1 - k) * 20;
    ctx.fillStyle = "rgba(4,14,28,0.86)"; rr(ctx, W / 2 - tw / 2, ty, tw, 74, 12); ctx.fill();
    ctx.fillStyle = accent; ctx.fillRect(W / 2 - tw / 2, ty + 70, tw * k, 4);
    ctx.fillStyle = "#fff"; ctx.fillText(name, W / 2, ty + 38);
    if (pl.country && pl.country !== name) { ctx.font = `600 22px ${FONT}`; ctx.fillStyle = "rgba(255,255,255,0.85)"; ctx.fillText(pl.country.toUpperCase(), W / 2, ty + 100); }
    ctx.restore();
  }
}
function drawMap(ctx: Ctx, W: number, H: number, u: number, v: ViralSettings, env: ViralEnv, accent: string) {
  if (env.sat && env.sat.levels.length >= 2) return drawSat(ctx, W, H, u, v, env, accent);
  const pl = v.place!, FONT = env.FONT, world = env.world;
  const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, "#061a33"); bg.addColorStop(1, "#020a16"); ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const z = easeIO((u - 0.3) / 3.4);
  const span = Math.exp(Math.log(150) + (Math.log(16) - Math.log(150)) * z);
  const cLon = 20 + (pl.lon - 20) * z, cLat = 8 + (pl.lat - 8) * z;
  const s = W / span, kx = Math.cos((cLat * Math.PI) / 180), cy = H * 0.42;
  ctx.save();
  ctx.translate(W / 2, cy); ctx.scale(s * kx, s); ctx.translate(-cLon, cLat);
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
  const px = W / 2, py = cy, pu = u - 3.7;
  if (pu > 0) {
    const drop = ease(pu / 0.45), bounce = pu > 0.45 ? Math.sin(Math.min(1, (pu - 0.45) / 0.35) * Math.PI) * 10 : 0;
    const y = py - (1 - drop) * 220 - bounce;
    for (let k = 0; k < 3; k++) { const ph = (pu * 0.9 + k / 3) % 1; ctx.strokeStyle = `rgba(224,181,58,${0.55 * (1 - ph)})`; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(px, py, 14 + ph * 70, (14 + ph * 70) * 0.45, 0, 0, Math.PI * 2); ctx.stroke(); }
    ctx.fillStyle = "#b3261e"; ctx.beginPath(); ctx.arc(px, y - 34, 20, Math.PI, 0); ctx.lineTo(px, y); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(px, y - 34, 7.5, 0, Math.PI * 2); ctx.fill();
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

// ---------------------------------------------------------------- figure card / editorial card
function drawGraphic(ctx: Ctx, W: number, H: number, u: number, b: ViralBeat, v: ViralSettings, FONT: string, accent: string) {
  cardBg(ctx, W, H, u);
  const plain = stripDates(b.text || "").replace(/\s+/g, " ");
  const m = plain.match(/[$€£]?\s?\d[\d,.]*\s*(?:%|በመቶ|percent|ሚሊዮን|ቢሊዮን|million|billion)(?:\s*(?:ብር|ዶላር|ETB|USD))?|[$€£]\s?\d[\d,.]*|\d[\d,.]*\s*(?:ብር|ዶላር|ETB|USD)/i) || plain.match(/\d[\d,.]*\s*(?:እስከ|to|-|–)\s*\d[\d,.]*\s*(?:%|በመቶ|percent|ሚሊዮን|ቢሊዮን|million|billion)?(?:\s*(?:ብር|ዶላር|ETB|USD))?/i) || plain.match(/[$€£]?\s?\d[\d,.]*\s*(?:%|በመቶ|ሚሊዮን|ቢሊዮን|million|billion)?(?:\s*(?:ብር|ዶላር|ETB|USD))?/i);
  const fig = (m?.[0] || "").trim();
  const e = ease(u / 0.6), cnt = clamp01(u / 1.3);
  ctx.save(); ctx.textAlign = "center"; ctx.textBaseline = "middle";
  tag(ctx, fig ? lab(v).figure : lab(v).point, W / 2, H * 0.17, e, FONT);
  if (!fig) {
    const ws = String(b.text || "").replace(/[።፣፤]+/g, " ").split(/\s+/).filter(Boolean).slice(0, 6).join(" ");
    let fs = 64, ls: string[] = []; for (; fs >= 36; fs -= 4) { ctx.font = `800 ${fs}px ${FONT}`; ls = wrap(ctx, ws, W - 120); if (ls.length <= 3) break; }
    ctx.fillStyle = "#fff"; ls.slice(0, 3).forEach((l, k) => ctx.fillText(l, W / 2, H * 0.27 + k * fs * 1.25 + 20 * (1 - e)));
    ctx.fillStyle = accent; ctx.fillRect(W / 2 - 90, H * 0.27 + Math.min(3, ls.length) * fs * 1.25 - 10, 180 * e, 6);
    ctx.restore(); return;
  }
  const nm = fig.match(/\d[\d,.]*/)?.[0] || "", raw = Number(nm.replace(/,/g, "")), dec = (nm.split(".")[1] || "").length;
  const isRange = /እስከ|to|-|–/i.test(fig.replace(/^[$€£]/, ""));
  const shown = Number.isFinite(raw) && raw > 0 && !isRange && !/^\d{4}$/.test(nm) ? fig.replace(nm, (raw * cnt).toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec })) : fig;
  const fs = fitFont(ctx, shown, 900, 130, 54, W - 80, FONT);
  ctx.font = `900 ${fs}px ${FONT}`; ctx.fillStyle = accent; ctx.fillText(shown, W / 2, H * 0.3 + 20 * (1 - e));
  const ws = plain.split(/\s+/).filter(Boolean), fi = ws.findIndex((w) => /\d/.test(w));
  let j = fi + 1; while (j < ws.length && (fig.includes(ws[j].replace(/[።፣፤,;:!?]+$/, "")) || /\d/.test(ws[j]))) j++;
  const ctxt = fi >= 0 ? ws.slice(j, j + 3).join(" ").replace(/[።፣፤,;:!?]+.*$/, "") : "";
  if (ctxt && !fig.includes(ctxt)) { ctx.font = `700 40px ${FONT}`; ctx.fillStyle = "#fff"; ctx.globalAlpha = clamp01((u - 0.4) / 0.5); ctx.fillText(ctxt, W / 2, H * 0.4); }
  ctx.restore();
}

/** "Donald Trump said…", "…, said Defense Secretary Pete Hegseth", "according to Reuters" → the name (English) */
export function speakerOf(t: string): string {
  // a name word is a capital + lower-case letters (F-35, B-52 are not names); "said that F-35…" is not a speaker
  const N = "((?:[A-Z][a-z][a-zA-Z'-]*|U\\.S\\.|UN)(?:\\s+(?:[A-Z][a-z][a-zA-Z'-]*|al|bin|de|van)){0,3})";
  const pats = [new RegExp(`${N}\\s+(?:said|says|stated|told|announced|wrote|warned|added|claimed)\\b`), new RegExp(`\\b[Aa]ccording to (?:the )?${N}`), new RegExp(`\\b(?:said|says|told reporters|stated|wrote)\\s+(?!that\\b)(?:[a-z]+\\s+){0,1}${N}`)];
  const BAD = /^(?:The|This|That|It|He|She|They|We|I|In|On|At|But|And|Meanwhile|However|Officials?|Reports?)$/;
  for (const re of pats) { const m = t.match(re); const n = m?.[1]?.trim().replace(/[.,;:]+$/, ""); if (n && !BAD.test(n.split(/\s+/)[0]) && n.length <= 40) return n; }
  return "";
}
// ---------------------------------------------------------------- new animated cards (phase 2)
function cardOf(b: ViralBeat, v: ViralSettings): CardData {
  return b.card && Object.keys(b.card).length ? b.card : deriveCard(b.layout, b.text || "", v.lang === "en" ? "en" : "am") || {};
}
/** Comparison: two columns slide in, "VS" coin in the middle, values count up */
function drawCompare(ctx: Ctx, W: number, H: number, u: number, b: ViralBeat, v: ViralSettings, FONT: string, accent: string) {
  const c = cardOf(b, v).compare; if (!c) return drawGraphic(ctx, W, H, u, b, v, FONT, accent);
  cardBg(ctx, W, H, u, "night");
  const e = ease(u / 0.7);
  ctx.save(); tag(ctx, c.title || lab(v).compare, W / 2, H * 0.15, e, FONT);
  const top = H * 0.2, colW = 300, colH = 360;
  [[c.a, 34 - (1 - e) * 340, "#2b5c9e"], [c.b, W - 34 - colW + (1 - e) * 340, "#b3261e"]].forEach(([side, x, col]: any, k) => {
    ctx.fillStyle = "rgba(255,255,255,0.06)"; rr(ctx, x, top, colW, colH, 18); ctx.fill();
    ctx.fillStyle = col; rr(ctx, x, top, colW, 10, 5); ctx.fill();
    // value grows a bar proportional to the larger of the two numbers
    const n = (s: string) => Number(String(s).replace(/[^\d.]/g, "")) || 0, a = n(c.a.value), bb = n(c.b.value), mx = Math.max(a, bb, 1);
    // bar grows to its share of the larger value; a small value still shows a clean minimum bar (no curled sliver)
    const ratio = (k ? bb : a) / mx, grow = clamp01((u - 0.4) / 0.9), bh = Math.max(ratio > 0 ? 18 : 0, 170 * ratio) * grow;
    if (bh > 0.5) { ctx.fillStyle = col; rr(ctx, x + colW / 2 - 40, top + colH - 24 - bh, 80, bh, Math.min(8, bh / 2)); ctx.fill(); }
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const fs = fitFont(ctx, side.value, 900, 64, 30, colW - 30, FONT); ctx.font = `900 ${fs}px ${FONT}`; ctx.fillStyle = "#fff"; ctx.fillText(side.value, x + colW / 2, top + 70);
    ctx.font = `700 26px ${FONT}`; ctx.fillStyle = "rgba(255,255,255,0.85)"; wrap(ctx, side.label, colW - 40).slice(0, 2).forEach((l: string, j: number) => ctx.fillText(l, x + colW / 2, top + 130 + j * 32));
  });
  const k = ease((u - 0.5) / 0.4); ctx.globalAlpha = k;
  ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(W / 2, top + colH / 2, 38 * (0.6 + 0.4 * k), 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#111"; ctx.font = `900 26px ${FONT}`; ctx.fillText(lab(v).vs, W / 2, top + colH / 2 + 1);
  ctx.restore();
}
/** Timeline: a line draws down, dated steps light up one after another */
function drawTimeline(ctx: Ctx, W: number, H: number, u: number, b: ViralBeat, v: ViralSettings, FONT: string, accent: string) {
  const tl = cardOf(b, v).timeline; if (!tl?.steps?.length) return drawGraphic(ctx, W, H, u, b, v, FONT, accent);
  cardBg(ctx, W, H, u, "teal");
  ctx.save(); tag(ctx, lab(v).timeline, W / 2, H * 0.15, ease(u / 0.6), FONT);
  const steps = tl.steps.slice(0, 4), x0 = 120, y0 = H * 0.22, gap = Math.min(110, (H * 0.36) / Math.max(1, steps.length - 1));
  const line = clamp01((u - 0.2) / (0.5 + steps.length * 0.45));
  ctx.strokeStyle = "rgba(255,255,255,0.25)"; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0, y0 + gap * (steps.length - 1)); ctx.stroke();
  ctx.strokeStyle = accent; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0, y0 + gap * (steps.length - 1) * line); ctx.stroke();
  steps.forEach((s, k) => {
    const on = ease((u - 0.3 - k * 0.45) / 0.35), y = y0 + gap * k;
    ctx.globalAlpha = Math.max(0.25, on);
    ctx.fillStyle = on > 0.5 ? accent : "#3a4a5e"; ctx.beginPath(); ctx.arc(x0, y, 16, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(x0, y, 6, 0, Math.PI * 2); ctx.fill();
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.font = `800 32px ${FONT}`; ctx.fillStyle = accent; ctx.fillText(s.when, x0 + 40 + (1 - on) * 30, y - 16);
    ctx.font = `600 26px ${FONT}`; ctx.fillStyle = "#fff"; ctx.fillText(wrap(ctx, s.what, W - x0 - 90)[0] || "", x0 + 40 + (1 - on) * 30, y + 20);
  });
  ctx.restore();
}
/** Quote / breaking headline: big quote marks, the words land one by one */
function drawQuote(ctx: Ctx, W: number, H: number, u: number, b: ViralBeat, v: ViralSettings, FONT: string, accent: string) {
  const q = cardOf(b, v).quote; if (!q?.text) return drawGraphic(ctx, W, H, u, b, v, FONT, accent);
  cardBg(ctx, W, H, u, "wine");
  ctx.save(); tag(ctx, lab(v).quote, W / 2, H * 0.15, ease(u / 0.6), FONT);
  ctx.globalAlpha = 0.18 + 0.1 * Math.sin(u * 2); ctx.fillStyle = accent; ctx.font = `900 260px Georgia, serif`; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic"; ctx.fillText("“", 30, H * 0.36); ctx.globalAlpha = 1;
  let fs = 54, ls: string[] = []; for (; fs >= 32; fs -= 2) { ctx.font = `800 ${fs}px ${FONT}`; ls = wrap(ctx, q.text, W - 140); if (ls.length <= 5) break; }
  const words = ls.join(" ").split(" "), shown = Math.floor(clamp01((u - 0.3) / Math.max(0.8, words.length * 0.12)) * words.length + 0.999);
  let wi = 0; ctx.textBaseline = "middle"; ctx.textAlign = "left";
  ls.slice(0, 5).forEach((l, k) => {
    let x = 70; const y = H * 0.24 + k * fs * 1.3;
    for (const w of l.split(" ")) { const on = wi < shown; ctx.fillStyle = on ? "#fff" : "rgba(255,255,255,0.12)"; ctx.fillText(w, x, y + (on ? 0 : 6)); x += ctx.measureText(w + " ").width; wi++; }
  });
  ctx.fillStyle = accent; ctx.fillRect(70, H * 0.24 + Math.min(5, ls.length) * fs * 1.3 - 10, 140 * ease((u - 0.6) / 0.5), 6);
  // English page: the line under the quote is never blank — speaker, else who said it in the sentence, else the source
  const by = q.by || (v.lang === "en" ? speakerOf(b.text || "") || v.credit || "" : "");
  if (by) { ctx.font = `600 26px ${FONT}`; ctx.fillStyle = "rgba(255,255,255,0.8)"; ctx.fillText(`— ${by}`, 70, H * 0.24 + Math.min(5, ls.length) * fs * 1.3 + 30); }
  ctx.restore();
}
/** Stat: a ring fills to the percentage (or a bar for a big number), the number counts up */
function drawStat(ctx: Ctx, W: number, H: number, u: number, b: ViralBeat, v: ViralSettings, FONT: string, accent: string) {
  let st = cardOf(b, v).stat; if (!st) return drawGraphic(ctx, W, H, u, b, v, FONT, accent);
  if (!st.range) { const dr = deriveCard("stat", b.text || "")?.stat; if (dr?.range && dr.value === st.value) st = { ...st, range: dr.range }; } // plans made before ranges
  cardBg(ctx, W, H, u, "navy");
  ctx.save(); tag(ctx, lab(v).stat, W / 2, H * 0.15, ease(u / 0.6), FONT);
  const p = clamp01((u - 0.3) / 1.3), cx = W / 2, cy = H * 0.31, R = 150;
  if (st.pct) {
    ctx.lineWidth = 34; ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(255,255,255,0.12)"; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = accent; ctx.beginPath(); ctx.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * st.value * easeIO(p)) / 100); ctx.stroke();
    ctx.lineCap = "butt";
    ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.font = `900 86px ${FONT}`;
    const dec = /\.\d/.test(String(st.value)) ? 1 : 0; // 5.6 % stays 5.6 %, not 6 %
    const big = st.range && p >= 0.99 ? st.range : `${(st.value * easeIO(p)).toFixed(dec)}%`;
    ctx.font = `900 ${fitFont(ctx, big, 900, 86, 50, R * 1.6, FONT)}px ${FONT}`; ctx.fillText(big, cx, cy + 4);
    // remaining share as a thin bar underneath
    const bw = W - 160, by = cy + R + 70;
    ctx.fillStyle = "rgba(255,255,255,0.12)"; rr(ctx, 80, by, bw, 18, 9); ctx.fill();
    ctx.fillStyle = accent; rr(ctx, 80, by, Math.max(18, bw * (st.value / 100) * easeIO(p)), 18, 9); ctx.fill();
  } else {
    ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const txt = `${Math.round(st.value * easeIO(p)).toLocaleString("en-US")}${st.unit ? ` ${st.unit}` : ""}`;
    const fs = fitFont(ctx, txt, 900, 110, 50, W - 80, FONT); ctx.font = `900 ${fs}px ${FONT}`; ctx.fillText(txt, cx, cy);
  }
  ctx.font = `700 34px ${FONT}`; ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.globalAlpha = clamp01((u - 0.6) / 0.4);
  wrap(ctx, String(st.label || "").replace(/^\s*(?:%|በመቶ|percent|per ?cent)\s*/i, "").replace(/^\s*(?:ብቻ|only|just)\s+/i, ""), W - 120).slice(0, 2).forEach((l, k) => ctx.fillText(l, cx, cy + R + 140 + k * 42));
  ctx.restore();
}
function drawCard(ctx: Ctx, W: number, H: number, u: number, b: ViralBeat, v: ViralSettings, FONT: string, accent: string) {
  switch (b.layout) {
    case "compare": return drawCompare(ctx, W, H, u, b, v, FONT, accent);
    case "timeline": return drawTimeline(ctx, W, H, u, b, v, FONT, accent);
    case "quote": return drawQuote(ctx, W, H, u, b, v, FONT, accent);
    case "stat": return drawStat(ctx, W, H, u, b, v, FONT, accent);
    default: return drawGraphic(ctx, W, H, u, b, v, FONT, accent);
  }
}

// ---------------------------------------------------------------- stage (under the news chrome)
export type StageOpts = { W: number; H: number; t: number; total: number; d: ViralDrawData; env: ViralEnv };
/** Draws the beat's layout over the studio. Returns true while it covers the frame. */
export function drawViralStage(ctx: Ctx, o: StageOpts): boolean {
  const { W, H, t, d, env } = o; if (!viralOn(d)) return false;
  const v = liveViral(d.viral!), accent = d.style.accent || "#E0B53A", FONT = env.FONT;
  let covered = false;
  const one = (bb: ViralBeat, bi: number, at: number, alpha: number) => {
    if (alpha <= 0.01 || bb.layout === "studio") return;
    const u = at - bb.start, len = Math.max(0.5, bb.end - bb.start), p = clamp01(u / len);
    ctx.save(); ctx.globalAlpha = alpha;
    if (bb.layout === "map") { if (v.place) { drawMap(ctx, W, H, u, v, env, accent); covered = true; } }
    else if ((CARD_LAYOUTS as string[]).includes(bb.layout)) { drawCard(ctx, W, H, u, bb, v, FONT, accent); covered = true; }
    else {
      const el = env.media(bb), server = env.mode === "server";
      if (!el && !(server && bb.kind === "clip")) { ctx.restore(); return; }
      if (bb.layout === "full") {
        if (el) { ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H); drawKB(ctx, env, el, 0, 0, W, H, bi, p); }
        if (el || !server) { const g = ctx.createLinearGradient(0, H * 0.5, 0, H); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0.6)"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
        covered = true;
      } else if (bb.layout === "pip") {
        const an = !server && env.grabAnchor ? env.grabAnchor(PIP.src.x, PIP.src.y, PIP.src.w, PIP.src.h) : null;
        if (el) { ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H); drawKB(ctx, env, el, 0, 0, W, H, bi, p); }
        if (an) { // client: the anchor window is drawn here; on the server ffmpeg lays it over this layer
          ctx.save(); ctx.shadowColor = "rgba(0,0,0,0.6)"; ctx.shadowBlur = 24; ctx.fillStyle = "#000"; rr(ctx, PIP.x, PIP.y, PIP.w, PIP.h, 16); ctx.fill(); ctx.restore();
          ctx.save(); rr(ctx, PIP.x, PIP.y, PIP.w, PIP.h, 16); ctx.clip(); ctx.drawImage(an, PIP.x, PIP.y, PIP.w, PIP.h); ctx.restore();
          pipFrame(ctx, v, accent, FONT);
        }
        covered = true;
      } else if (bb.layout === "split") {
        const an = !server && env.grabAnchor ? env.grabAnchor(SPLIT.src.x, SPLIT.src.y, SPLIT.src.w, SPLIT.src.h) : null;
        ctx.fillStyle = "rgba(2,8,18,0.72)"; ctx.fillRect(0, 0, W, H);
        if (el) { ctx.save(); rr(ctx, SPLIT.lx, SPLIT.y, SPLIT.lw, SPLIT.h, 14); ctx.clip(); drawKB(ctx, env, el, SPLIT.lx, SPLIT.y, SPLIT.lw, SPLIT.h, bi, p); ctx.restore(); }
        if (an) { ctx.save(); rr(ctx, SPLIT.rx, SPLIT.y, SPLIT.lw, SPLIT.h, 14); ctx.clip(); ctx.drawImage(an, SPLIT.rx, SPLIT.y, SPLIT.lw, SPLIT.h); ctx.restore(); splitFrame(ctx, accent); }
        covered = true;
      }
    }
    ctx.restore();
  };
  const i = beatIndexAt(v, t), b = isClosing(v, i) ? undefined : v.beats[i];
  if (b) { const u = t - b.start, len = b.end - b.start; one(b, i, t, Math.max(0, Math.min(Math.min(1, u / 0.35), Math.min(1, (len - u) / 0.3)))); }
  if (v.loop && o.total > 4 && t > o.total - 1.0 && v.beats[0] && v.beats[0].layout !== "studio") one(v.beats[0], 0, v.beats[0].start, ease((t - (o.total - 1.0)) / 1.0));
  return covered;
}
function pipFrame(ctx: Ctx, v: ViralSettings, accent: string, FONT: string) {
  ctx.strokeStyle = accent; ctx.lineWidth = 4; rr(ctx, PIP.x, PIP.y, PIP.w, PIP.h, 16); ctx.stroke();
  ctx.font = `700 16px ${FONT}`; const w = ctx.measureText(lab(v).live).width + 24;
  ctx.fillStyle = "#b3261e"; rr(ctx, PIP.x + 10, PIP.y + 10, w, 26, 5); ctx.fill(); ctx.fillStyle = "#fff"; ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.fillText(lab(v).live, PIP.x + 22, PIP.y + 24);
}
function splitFrame(ctx: Ctx, accent: string) {
  ctx.strokeStyle = accent; ctx.lineWidth = 3; rr(ctx, SPLIT.lx, SPLIT.y, SPLIT.lw, SPLIT.h, 14); ctx.stroke(); rr(ctx, SPLIT.rx, SPLIT.y, SPLIT.lw, SPLIT.h, 14); ctx.stroke();
  ctx.fillStyle = accent; ctx.fillRect(360 - 2, SPLIT.y + 30, 4, SPLIT.h - 60);
}

// ---------------------------------------------------------------- overlays on top (after the chrome)
const figCache = new WeakMap<object, { t: number; text: string }[]>();
export function drawViralTop(ctx: Ctx, o: StageOpts & { safeTop: number }) {
  const { W, t, d, env, total } = o; if (!viralOn(d)) return;
  const v = liveViral(d.viral!), accent = d.style.accent || "#E0B53A", st = o.safeTop, FONT = env.FONT, T = lab(v);
  const i = beatIndexAt(v, t), b = isClosing(v, i) ? undefined : v.beats[i];
  // server: frames, LIVE chip and source badge sit over the ffmpeg-made anchor window / clip
  if (env.mode === "server" && b) {
    const u = t - b.start, len = b.end - b.start, a = Math.max(0, Math.min(1, u / 0.35, (len - u) / 0.3));
    if (a > 0.01) {
      ctx.save(); ctx.globalAlpha = a;
      if (b.layout === "pip" && b.url) pipFrame(ctx, v, accent, FONT);
      if (b.layout === "split" && b.url) splitFrame(ctx, accent);
      ctx.restore();
    }
  }
  let factEnd = 36; // right edge of the FACT chip (the illustration badge sits beside it)
  if (v.progress && total > 0) {
    ctx.fillStyle = "rgba(255,255,255,0.18)"; ctx.fillRect(0, 0, W, 6);
    ctx.fillStyle = accent; ctx.fillRect(0, 0, W * clamp01(t / total), 6);
    const body = d.segments.filter((s) => s.kind === "body"), k = body.findIndex((s) => t >= s.start && t < s.end);
    if (k >= 0 && body.length > 1) {
      ctx.font = `700 20px ${FONT}`; const tx = `${T.fact} ${k + 1}/${body.length}`, w = ctx.measureText(tx).width + 26;
      ctx.fillStyle = "rgba(0,0,0,0.6)"; rr(ctx, 36, 136 + st, w, 34, 8); ctx.fill(); ctx.fillStyle = accent; ctx.fillRect(36, 136 + st, 5, 34);
      ctx.fillStyle = "#fff"; ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.fillText(tx, 50, 154 + st);
      factEnd = 36 + w + 10;
    }
  }
  // ምሳሌ / ILLUSTRATION on a picture or clip marked as an illustration (full picture, picture + anchor, split) —
  // top-left, below the header chips and beside the FACT counter: clear of the logo, pop-ups, PiP box, captions and ticker
  if (b && b.url && (b.layout === "full" || b.layout === "pip" || b.layout === "split") && mediaLabelOf(b) === "illustration" && (env.mode === "server" || !!env.media(b))) { // preview: only once the picture is on screen
    const u = t - b.start, len = b.end - b.start, a = Math.max(0, Math.min(1, u / 0.35, (len - u) / 0.3));
    if (a > 0.01) drawMediaBadge(ctx, v.lang === "en" ? "en" : "am", factEnd, MEDIA_BADGE_Y(st), FONT, a, b.source === "ai");
  }
  if (v.pops && !d.viral!.beats[i]?.off && (!b || (b.layout === "studio" || b.layout === "full" || b.layout === "pip" || b.layout === "split"))) {
    let figs = figCache.get(d.segments); if (!figs) { figs = figureMoments(d.segments); figCache.set(d.segments, figs); }
    const f = figs.find((x) => t >= x.t && t < x.t + 2.6);
    if (f) {
      const u = t - f.t, k = Math.min(ease(u / 0.35), clamp01((2.6 - u) / 0.3));
      ctx.save(); ctx.globalAlpha = k;
      const split = b?.layout === "split";
      ctx.font = `900 46px ${FONT}`; const fw = Math.min(split ? 220 : W - 200, ctx.measureText(f.text).width);
      const w = fw + 92, h = 78, x = split ? 36 - (1 - k) * 60 : W - 28 - w + (1 - k) * 60, y = split ? 150 + 570 - h - 14 : 150 + st;
      ctx.fillStyle = "rgba(4,14,28,0.88)"; rr(ctx, x, y, w, h, 14); ctx.fill();
      ctx.fillStyle = accent; rr(ctx, x, y, 12, h, 6); ctx.fill();
      for (let j = 0; j < 3; j++) { const bh = 12 + j * 10 * k; ctx.fillStyle = accent; ctx.fillRect(x + 26 + j * 10, y + h / 2 + 18 - bh, 7, bh); }
      ctx.fillStyle = "#fff"; ctx.textBaseline = "middle"; ctx.textAlign = "left";
      ctx.save(); const mw = ctx.measureText(f.text).width; if (mw > fw) { ctx.translate(x + 70, 0); ctx.scale(fw / mw, 1); ctx.translate(-(x + 70), 0); }
      ctx.fillText(f.text, x + 70, y + h / 2 + 2); ctx.restore();
      ctx.restore();
    }
  }
  const cta = d.segments.find((s) => s.kind === "cta") || (d.segments.length > 2 ? d.segments[d.segments.length - 1] : undefined);
  // around 70 %, on a beat with no anchor window (never over her face in PiP / split)
  const inWin = (x: ViralBeat) => x.end - x.start >= 3 && x.start >= total * 0.5 && x.start <= total * 0.85;
  const plainB = v.beats.filter((x, k) => !isClosing(v, k) && (x.layout === "studio" || x.layout === "full") && inWin(x));
  const okB = plainB.length ? plainB : v.beats.filter((x, k) => !isClosing(v, k) && x.layout !== "pip" && x.layout !== "split" && inWin(x));
  const pb = okB.sort((p, q) => Math.abs(p.start - total * 0.7) - Math.abs(q.start - total * 0.7))[0], pt = pb ? pb.start + 0.4 : total * 0.7;
  if (v.poll && v.pollQ && total > 20 && t >= pt && t < pt + 4.5 && !(cta && t >= cta.start - 0.3)) {
    const u = t - pt, k = Math.min(ease(u / 0.4), clamp01((4.5 - u) / 0.4));
    ctx.save(); ctx.globalAlpha = k; ctx.translate(0, (1 - k) * -30);
    const x = 40, w = W - 80, y = 170 + st;
    ctx.font = `800 34px ${FONT}`; const ql = wrap(ctx, v.pollQ.q, w - 60).slice(0, 2), h = 96 + ql.length * 44 + 2 * 66;
    ctx.fillStyle = "rgba(4,14,28,0.9)"; rr(ctx, x, y, w, h, 18); ctx.fill(); ctx.strokeStyle = accent; ctx.lineWidth = 3; rr(ctx, x, y, w, h, 18); ctx.stroke();
    ctx.font = `700 22px ${FONT}`; const vw = ctx.measureText(T.vote).width + 28; ctx.fillStyle = "#b3261e"; rr(ctx, x + 24, y + 20, vw, 36, 8); ctx.fill(); ctx.fillStyle = "#fff"; ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.fillText(T.vote, x + 38, y + 39);
    ctx.font = `800 34px ${FONT}`; ql.forEach((l, j) => ctx.fillText(l, x + 30, y + 92 + j * 44));
    const oy = y + 82 + ql.length * 44;
    [["A", v.pollQ.a], ["B", v.pollQ.b]].forEach(([Lt, txt], j) => {
      const yy = oy + j * 66; ctx.fillStyle = "rgba(255,255,255,0.1)"; rr(ctx, x + 24, yy, w - 48, 54, 27); ctx.fill();
      ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(x + 52, yy + 27, 19, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#111"; ctx.font = `800 22px ${FONT}`; ctx.textAlign = "center"; ctx.fillText(Lt, x + 52, yy + 28);
      ctx.fillStyle = "#fff"; ctx.font = `700 26px ${FONT}`; ctx.textAlign = "left"; ctx.fillText(String(txt), x + 84, yy + 28);
    });
    ctx.font = `600 20px ${FONT}`; ctx.fillStyle = "rgba(255,255,255,0.75)"; ctx.textAlign = "right"; ctx.fillText(T.comment, x + w - 24, y + 39);
    ctx.restore();
  }
}
