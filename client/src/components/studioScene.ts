// Seamless virtual-studio renderer: background-removed presenters seated behind a desk,
// audio-driven mouth, blinking, head motion, hand-gesture poses and multi-camera cuts.
import { useEffect, useState } from "react";
import { mouthTarget, mouthStep, blinkAt, headPose } from "@shared/presenterMotion";
import { canvasUrl } from "@/lib/studio";

export type PoseMeta = { mouth: [number, number]; eyes: [number, number] };
export type PresenterMeta = { w: number; h: number; poses: { base: PoseMeta; gest: PoseMeta; point?: PoseMeta }; neck: number; headTop: number; cx: number; mouthC: [number, number];
  /** waist-up photo with real arms and clasped hands (rests them on the desk); sway: head-motion factor */
  hands?: boolean; sway?: number;
  /** jaw-drop strip (…-mouth-strip.webp): `levels` patches of height `h`, from slightly to fully open */
  jaw?: { levels: number; h: number } };
export type Pose = "base" | "gest" | "point";
export type DeskMeta = { w: number; h: number; top: number };
export type StudioMeta = Record<string, PresenterMeta> & { _desks?: Record<string, DeskMeta> };

export type PresenterAssets = { id: string; meta: PresenterMeta; base: HTMLImageElement; gest: HTMLImageElement; mouthBase: HTMLImageElement; mouthGest: HTMLImageElement; blink: HTMLImageElement; point?: HTMLImageElement; mouthPoint?: HTMLImageElement ; mouthStrip?: HTMLImageElement };
export type DeskAssets = { id: string; meta: DeskMeta; img: HTMLImageElement };

let metaPromise: Promise<StudioMeta> | null = null;
function loadMeta() {
  if (!metaPromise) metaPromise = fetch(canvasUrl("./studio/meta.json") + "?v=16", { cache: "no-cache" }).then((r) => r.json()).catch(() => { metaPromise = null; return {} as StudioMeta; });
  return metaPromise;
}
const imgCache = new Map<string, Promise<HTMLImageElement>>();
function loadImg(rel: string) {
  let p = imgCache.get(rel);
  if (!p) {
    p = new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image(); i.crossOrigin = "anonymous";
      i.onload = () => res(i);
      i.onerror = () => { const j = new Image(); j.onload = () => res(j); j.onerror = rej; j.src = rel; };
      i.src = canvasUrl(rel);
    });
    p.catch(() => imgCache.delete(rel));
    imgCache.set(rel, p);
  }
  return p;
}

export function usePresenterAssets(id: string | undefined) {
  const [a, setA] = useState<PresenterAssets | null>(null);
  useEffect(() => {
    let dead = false;
    if (!id) { setA(null); return; }
    loadMeta().then(async (meta) => {
      const m = meta[id] as PresenterMeta | undefined; if (!m) { if (!dead) setA(null); return; }
      const f = (s: string) => loadImg(`./studio/${id}-${s}.webp?v=16`);
      const [base, gest, mouthBase, mouthGest, blink] = await Promise.all([f("base"), f("gest"), f("base-mouth"), f("gest-mouth"), f("blink")]);
      let mouthStrip: HTMLImageElement | undefined;
      if (m.jaw) mouthStrip = await f("mouth-strip").catch(() => undefined);
      if (!dead) setA({ id, meta: m, base, gest, mouthBase, mouthGest, blink, mouthStrip });
      // pointing pose (for evidence photos) loads after the core set
      if (m.poses.point) Promise.all([f("point"), f("point-mouth")]).then(([point, mouthPoint]) => { if (!dead) setA({ id, meta: m, base, gest, mouthBase, mouthGest, blink, point, mouthPoint }); }).catch(() => {});
    }).catch(() => { if (!dead) setA(null); });
    return () => { dead = true; };
  }, [id]);
  return a;
}

export function useDeskAssets(id: string | undefined) {
  const [a, setA] = useState<DeskAssets | null>(null);
  useEffect(() => {
    let dead = false;
    if (!id || id === "none") { setA(null); return; }
    loadMeta().then(async (meta) => {
      const m = meta._desks?.[id]; if (!m) return;
      const img = await loadImg(`./studio/desk-${id}.webp`);
      if (!dead) setA({ id, meta: m, img });
    }).catch(() => {});
    return () => { dead = true; };
  }, [id]);
  return a;
}

// front-edge (where the desk's front panel starts) as a fraction of the desk image height, below `top`
const DESK_FRONT: Record<string, number> = { news: 0.12, podcast: 0.09, cultural: 0.06, office: 0.08 };

export const FRONT_Y = 930; // canvas y of the desk front edge in the wide shot

export type Shot = { s: number; fx: number; fy: number };
export type SceneLayout = {
  slots: { cx: number; ph: number; asset: PresenterAssets; speaking: boolean; listening: boolean; pose: Pose; phase: number; flip?: boolean; look?: number }[];
  monitor?: { x: number; y: number; w: number; h: number; img: HTMLImageElement | null; label: string; page: string } | null;
  shot: Shot;
};

const scratch: { c: HTMLCanvasElement | null; p?: HTMLCanvasElement } = { c: null };
const lastT = new Map<string, number>();
const mouthState = new Map<string, number>();

/** Compose a presenter (pose + mouth + blink) into an offscreen canvas. */
function composePresenter(a: PresenterAssets, pose0: Pose, mouth: number, blink: boolean) {
  const m = a.meta;
  const pose: Pose = pose0 === "point" && !(a.point && a.mouthPoint && m.poses.point) ? "gest" : pose0;
  if (!scratch.c) scratch.c = document.createElement("canvas");
  const c = scratch.c; if (c.width !== m.w || c.height !== m.h) { c.width = m.w; c.height = m.h; }
  const x = c.getContext("2d")!;
  x.clearRect(0, 0, m.w, m.h);
  x.drawImage(pose === "point" ? a.point! : pose === "gest" ? a.gest : a.base, 0, 0);
  if (a.mouthStrip && m.jaw && pose !== "point") {
    // real jaw drop: pick the opening level (no cross-fade, so no double lips)
    const lv = Math.min(m.jaw.levels, Math.round(mouth * m.jaw.levels));
    if (lv > 0) { const p = m.poses[pose]!.mouth, sw = a.mouthStrip.width, h = m.jaw.h; x.drawImage(a.mouthStrip, 0, (lv - 1) * h, sw, h, p[0], p[1], sw, h); }
  } else if (mouth > 0.02) { x.globalAlpha = Math.min(1, mouth); const p = m.poses[pose]!.mouth; x.drawImage(pose === "point" ? a.mouthPoint! : pose === "gest" ? a.mouthGest : a.mouthBase, p[0], p[1]); x.globalAlpha = 1; }
  if (blink && pose !== "point") { const e = m.poses[pose]!.eyes; x.drawImage(a.blink, e[0], e[1]); }
  return c;
}

export function deskFrontLocal(desk: DeskAssets) {
  return desk.meta.top + desk.meta.h * (DESK_FRONT[desk.id] ?? 0.08);
}

/** Draw desk + presenters (inside the current camera transform). */
/** Wall-mounted studio monitor showing an evidence photo, aspect ratio preserved (contain + blurred fill). */
export function drawMonitor(ctx: CanvasRenderingContext2D, mon: NonNullable<SceneLayout["monitor"]>, t: number, accent: string, font: string) {
  const { x, y, w, h, img } = mon;
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.6)"; ctx.shadowBlur = 30; ctx.shadowOffsetY = 10;
  ctx.fillStyle = "#0b0d10"; rr(ctx, x - 10, y - 10, w + 20, h + 20, 14); ctx.fill();
  ctx.restore();
  ctx.save(); rr(ctx, x, y, w, h, 6); ctx.clip();
  ctx.fillStyle = "#111"; ctx.fillRect(x, y, w, h);
  if (img && img.width && img.height) {
    const rc = Math.max(w / img.width, h / img.height);
    ctx.filter = "blur(14px) brightness(0.55)"; ctx.drawImage(img, x + (w - img.width * rc) / 2, y + (h - img.height * rc) / 2, img.width * rc, img.height * rc); ctx.filter = "none";
    const r = Math.min(w / img.width, h / img.height);
    const iw = img.width * r, ih = img.height * r;
    ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
  }
  // screen glare + scanline sheen
  const gl = ctx.createLinearGradient(x, y, x + w, y + h);
  gl.addColorStop(0, "rgba(255,255,255,0.10)"); gl.addColorStop(0.35, "rgba(255,255,255,0)"); gl.addColorStop(1, "rgba(255,255,255,0.04)");
  ctx.fillStyle = gl; ctx.fillRect(x, y, w, h);
  ctx.restore();
}
function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

/** voice: adaptive 0..1 envelope of the narration (-1 = no analyser, use synthetic syllables). */
export function drawStudioPeople(ctx: CanvasRenderingContext2D, W: number, t: number, voice: number, playing: boolean, layout: SceneLayout, desk: DeskAssets | null, lightColor: string | null, accent = "#E0B53A", font = "sans-serif") {
  if (layout.monitor) drawMonitor(ctx, layout.monitor, t, accent, font);
  // desk geometry
  let deskDraw: null | { x: number; y: number; w: number; h: number; topY: number } = null;
  if (desk) {
    const dw = W * (layout.slots.length > 1 ? 1.22 : 1.12);
    const k = dw / desk.meta.w;
    const y = FRONT_Y - deskFrontLocal(desk) * k;
    deskDraw = { x: (W - dw) / 2, y, w: dw, h: desk.meta.h * k, topY: y + desk.meta.top * k };
    ctx.drawImage(desk.img, deskDraw.x, deskDraw.y, deskDraw.w, deskDraw.h);
    // specular highlight on the tabletop edge so the desk reads on dark sets
    ctx.save();
    const hg = ctx.createLinearGradient(0, deskDraw.topY, 0, FRONT_Y + 6);
    hg.addColorStop(0, "rgba(255,255,255,0.05)"); hg.addColorStop(1, "rgba(255,255,255,0.32)");
    ctx.globalCompositeOperation = "screen"; ctx.fillStyle = hg;
    ctx.fillRect(deskDraw.x + 8, deskDraw.topY, deskDraw.w - 16, FRONT_Y + 6 - deskDraw.topY);
    ctx.restore();
    if (desk.id === "news") {
      const ly = FRONT_Y + (deskDraw.y + deskDraw.h - FRONT_Y) * 0.42;
      ctx.save(); ctx.shadowColor = accent; ctx.shadowBlur = 26; ctx.fillStyle = accent;
      ctx.fillRect(deskDraw.x + 30, ly, deskDraw.w - 60, 5); ctx.restore();
    }
  }
  for (const sl of layout.slots) {
    const a = sl.asset, m = a.meta;
    const key = a.id + sl.cx;
    // audio-driven mouth with smoothing; synthetic syllables if no analyser data
    let target = 0;
    if (sl.speaking && playing) target = voice >= 0 ? Math.min(1, Math.max(0, (voice - 0.12) / 0.55)) : 0.5 + 0.5 * Math.sin(t * 15 + Math.sin(t * 4) * 2);
    const prev = mouthState.get(key) ?? 0;
    // photo presenters (real hands): shared, damped lip motion + irregular blinks — the server export uses the same maths
    const real = !!m.hands;
    if (real && sl.speaking && playing) target = voice >= 0 ? mouthTarget(voice) : target;
    const lt = lastT.get(key) ?? t, fps = 1 / Math.min(0.1, Math.max(1 / 120, t - lt || 1 / 60)); lastT.set(key, t);
    const mv = real ? mouthStep(prev, sl.speaking && playing ? target : 0, fps) : prev + (target - prev) * (target > prev ? 0.75 : 0.5);
    mouthState.set(key, mv);
    const period = 3.6 + sl.phase * 0.9;
    const blink = real ? blinkAt(t, sl.phase) : playing && ((t + sl.phase * 1.3) % period) < 0.13;
    const off = composePresenter(a, sl.pose, mv, blink);
    const k = sl.ph / m.h, pw = m.w * k;
    const x = sl.cx - m.cx * k, top = FRONT_Y + 18 - sl.ph;
    const neckY = m.neck;
    // head motion: talking = gentle sway + emphasis; listening = slow nods
    const vv = Math.max(0, voice);
    const hp = real ? headPose(t, sl.speaking && playing ? voice : 0, sl.phase, sl.speaking && playing, m.sway ?? 1) : null;
    const ang = hp ? hp.ang * (Math.PI / 180) : (m.sway ?? 1) * ((sl.speaking ? Math.sin(t * 1.9 + sl.phase) * 1.4 + Math.sin(t * 5.1) * vv * 2.6 : Math.sin(t * 0.9 + sl.phase) * 0.6) + (sl.look || 0)) * (Math.PI / 180);
    const nod = hp ? hp.nod : sl.listening ? Math.max(0, Math.sin(t * 2.2 + sl.phase)) * 5 : sl.speaking ? Math.sin(t * 3.3) * vv * 7 : 0;
    const br = hp ? 0 : Math.sin(t * 1.4 + sl.phase) * 1.2;
    // build the posed person in local pixels (body static, head rotated around the neck pivot)
    if (!scratch.p) scratch.p = document.createElement("canvas");
    const pc = scratch.p; if (pc.width !== m.w || pc.height !== m.h) { pc.width = m.w; pc.height = m.h; }
    const px2 = pc.getContext("2d")!;
    px2.setTransform(1, 0, 0, 1, 0, 0); px2.clearRect(0, 0, m.w, m.h);
    px2.drawImage(off, 0, neckY, m.w, m.h - neckY, 0, neckY, m.w, m.h - neckY);
    px2.save();
    px2.translate(m.cx, neckY); px2.rotate(ang); px2.translate(-m.cx, -neckY);
    px2.drawImage(off, 0, 0, m.w, neckY + 10, 0, (nod + br) / k * 0.5, m.w, neckY + 10);
    px2.restore();
    if (lightColor) { px2.save(); px2.globalCompositeOperation = "source-atop"; px2.globalAlpha = 0.12; px2.fillStyle = lightColor; px2.fillRect(0, 0, m.w, m.h); px2.restore(); }
    ctx.save();
    ctx.beginPath(); ctx.rect(x - 400, -2000, pw + 800, FRONT_Y + 2000); ctx.clip();
    if (sl.flip) { ctx.translate(sl.cx, 0); ctx.scale(-1, 1); ctx.translate(-sl.cx, 0); }
    ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowBlur = 40; ctx.shadowOffsetY = 12;
    if (hp) {
      // breathing: the upper body rises a hair, the clasped hands stay on the desk (scaled about the hands' line)
      const by = top + ((m as any).handsBottom ?? m.h) * k, sy = 1 + hp.breathe;
      ctx.translate(0, by); ctx.scale(1, sy); ctx.translate(0, -by);
    }
    ctx.drawImage(pc, x, top, pw, sl.ph);
    ctx.restore();
  }
  // tabletop objects (mics, cups) sit in front of the presenters
  if (desk && deskDraw) {
    const k = deskDraw.w / desk.meta.w;
    const srcH = desk.meta.top + 2;
    if (srcH > 4) ctx.drawImage(desk.img, 0, 0, desk.meta.w, srcH, deskDraw.x, deskDraw.y, deskDraw.w, srcH * k);
  }
}

/** Camera: wide / close / medium shots that cut at each segment, with a slow push-in. */
export function pickShot(W: number, H: number, studio: string, segIdx: number, into: number, span: number, focusX: number, focusY: number, enabled: boolean): Shot {
  if (!enabled || segIdx < 0) return { s: 1, fx: W / 2, fy: H * 0.4 };
  const pattern = studio === "panel" ? [1, 1.42, 1.0, 1.42, 1.18] : [1, 1.3, 1.12, 1.3];
  let s = pattern[segIdx % pattern.length];
  s *= 1 + 0.035 * Math.min(1, into / Math.max(1, span));
  const wide = s < 1.05;
  let fx = wide ? W / 2 : focusX, fy = wide ? H * 0.4 : focusY;
  fx = Math.min(W - W / (2 * s), Math.max(W / (2 * s), fx));
  fy = Math.min(H - (0.6 * H) / s, Math.max((0.4 * H) / s, fy));
  return { s, fx, fy };
}

export function applyShot(ctx: CanvasRenderingContext2D, W: number, H: number, sh: Shot, parallax = 1) {
  const s = 1 + (sh.s - 1) * parallax;
  ctx.translate(W / 2, H * 0.4); ctx.scale(s, s);
  ctx.translate(-(W / 2 + (sh.fx - W / 2) * parallax), -(H * 0.4 + (sh.fy - H * 0.4) * parallax));
}

export const LIGHTING: Record<string, { label: string; color: string | null; op: GlobalCompositeOperation; alpha: number; vignette: number }> = {
  studio: { label: "መደበኛ", color: null, op: "soft-light", alpha: 0, vignette: 0.25 },
  warm: { label: "ሞቃት", color: "#ff9a3c", op: "soft-light", alpha: 0.28, vignette: 0.3 },
  cool: { label: "ቀዝቃዛ", color: "#3c8cff", op: "soft-light", alpha: 0.28, vignette: 0.3 },
  dramatic: { label: "ድራማቲክ", color: "#000000", op: "source-over", alpha: 0, vignette: 0.65 },
  bright: { label: "ብሩህ", color: "#ffffff", op: "screen", alpha: 0.1, vignette: 0.1 },
};

export function applyLighting(ctx: CanvasRenderingContext2D, W: number, H: number, id: string | undefined, focusX: number) {
  const L = LIGHTING[id || "studio"] || LIGHTING.studio;
  if (L.color && L.alpha > 0) { ctx.save(); ctx.globalCompositeOperation = L.op; ctx.globalAlpha = L.alpha; ctx.fillStyle = L.color; ctx.fillRect(0, 0, W, H); ctx.restore(); }
  if (L.vignette > 0) {
    const g = ctx.createRadialGradient(focusX, H * 0.42, H * 0.18, W / 2, H * 0.5, H * 0.78);
    g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, `rgba(0,0,0,${L.vignette})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
}
