// The one drawing routine of Glovas Studio: the live preview (browser canvas) and the MP4 (server canvas) both call it,
// so what is previewed is what is exported. Coordinates are always 1080×1920.
import { W, H, type AdProject, type TimedPart, type Word } from "./types";
import { adLength, hasEndCard, type Shot } from "./timeline";

/** TikTok's own buttons and the shop cart cover the edges: all text and badges stay inside this box. */
export const SAFE = { top: 210, right: 170, bottom: 500, left: 70 };
const CX = W / 2, HALF = W - SAFE.right - CX;           // centred text: same distance to both sides, clear of the buttons
export const FONT = "GlovasLatin, GlovasEth, sans-serif";
type Ctx = any;
export type Media = { el: any; w: number; h: number } | null;

const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const back = (x: number) => { const c = 1.9, y = clamp(x) - 1; return 1 + (c + 1) * y * y * y + c * y * y; };
/** Emoji need a colour font the server does not have: they are left out of drawn text (icons are drawn as shapes). */
const plain = (s: string) => String(s || "").replace(new RegExp("[\\p{Extended_Pictographic}\\u{FE0F}\\u{200D}\\u{1F3FB}-\\u{1F3FF}]", "gu"), "").replace(/\s+/g, " ").trim();

export function drawMedia(ctx: Ctx, m: Media, shot: Shot, t: number, small: any) {
  ctx.fillStyle = "#0E1A24"; ctx.fillRect(0, 0, W, H);
  if (!m || !m.w || !m.h) return;
  const k = clamp((t - shot.start) / Math.max(0.1, shot.end - shot.start)), still = shot.clip.kind === "photo";
  // camera on a still: push in, pull out, or glide sideways / upwards; real footage only gets a gentle push
  const move = shot.n % 4, amt = still ? 0.12 : 0.03, e = k * k * (3 - 2 * k);
  let z = (move === 1 ? 1 + amt * (1 - e) : move === 0 || !still ? 1 + amt * e : 1 + amt) * shot.crop, dx = 0, dy = 0;
  if (still && move === 2) dx = (0.5 - e) * W * 0.1; if (still && move === 3) dy = (e - 0.5) * H * 0.07;
  // transitions: the picture whips or punches in for a few frames, with a smear like a fast camera move
  const a = clamp((t - shot.start) / 0.2), b = clamp((shot.end - t) / 0.11), dir = shot.n % 2 ? 1 : -1; let whip = 0, punch = 0;
  if (shot.inn === "whip") whip += dir * (1 - a) ** 2; if (shot.out === "whip") whip += dir * (1 - b) ** 2;
  if (shot.inn === "zoom") punch += (1 - a) ** 2; if (shot.out === "zoom") punch += 0.5 * (1 - b) ** 2;
  if (shot.inn === "cut" && shot.n) z *= 1 + 0.04 * (1 - a) ** 2;
  const smear = Math.abs(whip) > 0.02 || punch > 0.02 ? 6 : 1;
  const place = (scale: number) => {
    for (let i = 0; i < smear; i++) {
      const f = i / 6, s = scale * (1 + Math.abs(whip) * 0.9 + punch * (0.35 + 0.25 * f)), w = m.w * s, h = m.h * s;
      ctx.globalAlpha = 1 / (i + 1); ctx.drawImage(m.el, CX - w / 2 + dx + whip * W * (0.3 + 0.16 * f), H / 2 - h / 2 + dy, w, h);
    }
    ctx.globalAlpha = 1;
  };
  if (m.h / m.w >= 1.3) return place(Math.max(W / m.w, H / m.h) * z);        // tall: fills the frame
  // wide or square: the whole product stays visible over a soft copy of itself
  const s = small.getContext("2d"), c = Math.max(small.width / m.w, small.height / m.h);
  s.drawImage(m.el, small.width / 2 - (m.w * c) / 2, small.height / 2 - (m.h * c) / 2, m.w * c, m.h * c);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  ctx.drawImage(small, -40, -70, W + 80, H + 140);
  ctx.fillStyle = "rgba(10,20,28,.38)"; ctx.fillRect(0, 0, W, H);
  place((W / m.w) * z);
}

// ---------- captions ----------
type Group = { words: Word[]; s: number; e: number };
const cache = new WeakMap<TimedPart, Group[]>();
/** 1–3 words at a time, broken at punctuation. */
export function groups(p: TimedPart): Group[] {
  const hit = cache.get(p); if (hit) return hit;
  const out: Group[] = []; let cur: Word[] = [];
  const flush = () => { if (cur.length) out.push({ words: cur, s: cur[0].s, e: cur[cur.length - 1].e }); cur = []; };
  for (const w of p.words) {
    if (cur.length && cur.reduce((n, x) => n + x.w.length + 1, 0) + w.w.length > 17) flush();
    cur.push(w);
    if (cur.length === 3 || /[.!?,;:።፣፤?!…]$/.test(w.w)) flush();
  }
  flush();
  out.forEach((g, i) => { const n = out[i + 1]; g.e = n ? (n.s - g.e < 0.6 ? n.s : g.e + 0.25) : g.e + 0.3; });
  cache.set(p, out); return out;
}
function caption(ctx: Ctx, p: AdProject, t: number) {
  // the last part that has started: a caption may linger a moment past its part, but never over the next one
  let part: TimedPart | null = null; for (const x of p.voice.parts) if (x.start <= t) part = x;
  const g = part && groups(part).find((x) => t >= x.s && t < x.e); if (!g) return;
  const words = g.words.map((w) => ({ ...w, d: plain(w.w).replace(/[.,;:፣፤።]+$/, "").toUpperCase() })).filter((w) => w.d);
  if (!words.length) return;
  let size = 104; const max = HALF * 2 - 30, gap = () => size * 0.26;
  const measure = (ws: typeof words) => ws.reduce((n, w) => n + ctx.measureText(w.d).width, 0) + gap() * (ws.length - 1);
  ctx.font = `${size}px ${FONT}`;
  // two lines when one is too wide, then smaller letters
  let lines = [words];
  if (measure(words) > max && words.length > 1) {
    const cut = words.length === 3 && measure(words.slice(0, 2)) <= max ? 2 : 1;
    lines = [words.slice(0, cut), words.slice(cut)];
  }
  while (size > 44 && Math.max(...lines.map(measure)) > max) { size -= 4; ctx.font = `${size}px ${FONT}`; }
  const lh = size * 1.18, y0 = 1130 - ((lines.length - 1) * lh) / 2, sc = 0.8 + 0.2 * back((t - g.s) / 0.16);
  ctx.save(); ctx.translate(CX, 1130); ctx.scale(sc, sc); ctx.translate(-CX, -1130);
  ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  lines.forEach((ln, i) => {
    let x = CX - measure(ln) / 2; const y = y0 + i * lh;
    for (const w of ln) {
      const on = t >= w.s && t < Math.max(w.e, w.s + 0.12) + 0.05;
      ctx.lineWidth = size * 0.24; ctx.strokeStyle = "#0B141B"; ctx.strokeText(w.d, x, y);
      ctx.fillStyle = on ? p.style.accent : "#fff"; ctx.fillText(w.d, x, y);
      x += ctx.measureText(w.d).width + gap();
    }
  });
  ctx.restore();
}

// ---------- badges ----------
function flame(ctx: Ctx, x: number, y: number, s: number) {
  ctx.fillStyle = "#FF5A1F"; ctx.beginPath(); ctx.moveTo(x + s * 0.52, y);
  ctx.bezierCurveTo(x + s * 0.55, y + s * 0.32, x + s * 0.98, y + s * 0.42, x + s * 0.9, y + s * 0.74);
  ctx.bezierCurveTo(x + s * 0.84, y + s * 1.08, x + s * 0.16, y + s * 1.08, x + s * 0.1, y + s * 0.72);
  ctx.bezierCurveTo(x + s * 0.06, y + s * 0.5, x + s * 0.26, y + s * 0.44, x + s * 0.28, y + s * 0.24);
  ctx.bezierCurveTo(x + s * 0.42, y + s * 0.34, x + s * 0.52, y + s * 0.2, x + s * 0.52, y); ctx.fill();
  ctx.fillStyle = "#FFC533"; ctx.beginPath(); ctx.ellipse(x + s * 0.5, y + s * 0.76, s * 0.18, s * 0.2, 0, 0, Math.PI * 2); ctx.fill();
}
function arrow(ctx: Ctx, x: number, y: number, s: number, color: string) {
  ctx.strokeStyle = color; ctx.lineWidth = s * 0.17; ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.beginPath(); ctx.moveTo(x + s / 2, y + s * 0.1); ctx.lineTo(x + s / 2, y + s * 0.88); ctx.moveTo(x + s * 0.18, y + s * 0.56); ctx.lineTo(x + s / 2, y + s * 0.88); ctx.lineTo(x + s * 0.82, y + s * 0.56); ctx.stroke();
}
type Pill = { text: string; size: number; bg: string; fg: string; icon?: "flame" | "arrow"; max: number };
function pill(ctx: Ctx, o: Pill, x: number, y: number, align: "left" | "center", scale = 1): number {
  let size = o.size; const text = plain(o.text);
  const width = () => { ctx.font = `${size}px ${FONT}`; return ctx.measureText(text).width + size * 1.1 + (o.icon ? size * 1.15 : 0); };
  while (size > 24 && width() > o.max) size -= 2;
  const w = width(), h = size * 1.75, left = align === "left" ? x : x - w / 2;
  ctx.save(); ctx.translate(left + w / 2, y + h / 2); ctx.scale(scale, scale); ctx.translate(-w / 2, -h / 2);
  ctx.shadowColor = "rgba(0,0,0,.35)"; ctx.shadowBlur = 18; ctx.shadowOffsetY = 6;
  ctx.fillStyle = o.bg; ctx.beginPath(); ctx.roundRect(0, 0, w, h, h * 0.26); ctx.fill();
  ctx.shadowColor = "transparent"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  let tx = size * 0.55; const ic = size * 0.95;
  if (o.icon === "flame") flame(ctx, tx, h / 2 - ic / 2, ic); if (o.icon === "arrow") arrow(ctx, tx, h / 2 - ic / 2, ic, o.fg);
  if (o.icon) tx += size * 1.15;
  ctx.font = `${size}px ${FONT}`; ctx.fillStyle = o.fg; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(text, tx, h / 2 + size * 0.03);
  ctx.restore(); return w;
}

export function ctaText(p: AdProject): string {
  const am = p.product.lang === "am", c = p.product.contact.trim().replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (p.product.cta === "shop" || !c) return am ? "ከታች ይግዙ" : "TAP THE CART BELOW";
  return p.product.cta === "phone" ? (am ? `ይደውሉ ${c}` : `CALL ${c}`) : c;
}
function badges(ctx: Ctx, p: AdProject, t: number) {
  const { product: q, style: s, voice: v } = p, am = q.lang === "am", room = W - SAFE.left - SAFE.right;
  const start = (id: string) => v.parts.find((x) => x.id === id)?.start ?? Infinity;
  // a story opens clean, like a film: offer badges wait for the product, and the last twist is not covered by the price
  const film = s.story !== "slideshow" && p.scenes.some((y) => y.clip), from = film ? start("demo") : 0;
  let x = SAFE.left;
  const inn = (at: number) => back((t - at) / 0.28);
  if (s.badgeOffer && plain(q.discount) && t > from + 0.35) x += pill(ctx, { text: q.discount.toUpperCase(), size: 50, bg: "#FF5A1F", fg: "#fff", max: room * 0.62 }, x, SAFE.top, "left", inn(from + 0.35)) + 18;
  // "Trending" is a popularity claim: only with proof the seller typed
  if (s.badgeTrending && q.proof.trim() && t > from + 0.7) pill(ctx, { text: am ? "ተወዳጅ" : "TRENDING", size: 50, bg: "#fff", fg: "#12202B", icon: "flame", max: SAFE.left + room - x }, x, SAFE.top, "left", inn(from + 0.7));
  const o = start("offer");
  if (t >= o && (!film || t < start("cta")) && plain(q.price)) {
    const k = inn(o); ctx.save(); ctx.translate(CX, 480); ctx.scale(k, k);
    let size = 132; ctx.font = `${size}px ${FONT}`; const price = plain(q.price).toUpperCase();
    while (size > 60 && ctx.measureText(price).width > HALF * 2 - 90) { size -= 4; ctx.font = `${size}px ${FONT}`; }
    const pw = ctx.measureText(price).width, old = plain(q.oldPrice).toUpperCase(); ctx.font = `50px ${FONT}`; const ow = old ? ctx.measureText(old).width : 0;
    const bw = Math.min(HALF * 2, Math.max(pw, ow) + 90), top = old ? -112 : -90, bh = old ? 236 : 180;
    ctx.shadowColor = "rgba(0,0,0,.35)"; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
    ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.roundRect(-bw / 2, top, bw, bh, 30); ctx.fill(); ctx.shadowColor = "transparent"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    if (old) { ctx.fillStyle = "#5B6B78"; ctx.fillText(old, 0, -64); ctx.fillStyle = "#5B6B78"; ctx.fillRect(-ow / 2 - 8, -65, ow + 16, 4); }
    ctx.font = `${size}px ${FONT}`; ctx.fillStyle = "#12202B"; ctx.fillText(price, 0, old ? 42 : 4); ctx.restore();
  }
  const c = start("cta");
  if (s.badgeCta && q.cta !== "organic" && t >= c) {
    if (plain(q.shop)) pill(ctx, { text: q.shop, size: 40, bg: "#12202B", fg: "#fff", max: HALF * 2 }, CX, 640, "center", inn(c));
    pill(ctx, { text: ctaText(p), size: 58, bg: s.accent, fg: "#12202B", icon: "arrow", max: HALF * 2 }, CX, 1300, "center", inn(c + 0.15) * (1 + 0.025 * Math.sin((t - c) * 7)));
  }
}

export const END_LOGO = "glovas-pickup-3d.webp";
function endCard(ctx: Ctx, logo: Media, t: number) {
  const bg = ctx.createRadialGradient(CX, 860, 80, CX, 860, 1100); bg.addColorStop(0, "#1D2F3D"); bg.addColorStop(1, "#0C141B");
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  if (!logo || !logo.w) return;
  const k = 0.86 + 0.14 * back(t / 0.3), w = HALF * 2 * k, h = (w * logo.h) / logo.w;
  ctx.drawImage(logo.el, CX - w / 2, 860 - h / 2, w, h);
}
export function drawFrame(ctx: Ctx, p: AdProject, shot: Shot, m: Media, t: number, small: any, logo: Media = null) {
  if (hasEndCard(p) && t >= adLength(p)) return endCard(ctx, logo, t - adLength(p));
  drawMedia(ctx, m, shot, t, small); badges(ctx, p, t);
  if (shot.clip.ai && p.style.aiLabel) {
    ctx.font = `26px ${FONT}`; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.lineJoin = "round"; ctx.lineWidth = 6; ctx.strokeStyle = "rgba(11,20,27,.75)"; ctx.fillStyle = "rgba(255,255,255,.92)";
    const l = p.product.lang === "am" ? "በAI የተሠራ ትዕይንት" : "AI DRAMATIZATION"; ctx.strokeText(l, SAFE.left, 334); ctx.fillText(l, SAFE.left, 334);
  }
  caption(ctx, p, t);
}
