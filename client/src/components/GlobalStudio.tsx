// "Mizan Media Global" — the English news page. Fully separate from the Amharic studio (own state, preview and recorder).
import { useEffect, useMemo, useRef, useState } from "react";
import { useBumper } from "./BumperPlayer";
import { useQuery } from "@tanstack/react-query";
import { ComplianceGate, type GatePayload } from "@/components/ComplianceGate";
import { Loader2, Sparkles, Mic, Play, Square, Download, Copy, Check, RefreshCw, Globe2, CircleAlert, CircleCheck, Send, ExternalLink, Upload, Trash2, Image as ImageIcon, Film, Wand2, FileText, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { postJSON, media, canvasUrl, STUDIO_VIDEO, MIZAN_LOGO_URL } from "@/lib/studio";
import { API_BASE } from "@/lib/queryClient";
import { shareGlobalVideo, PLATFORMS } from "@/lib/globalShare";
import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import { NewsroomPanel, type NewsStory } from "@/components/NewsroomPanel";
import { buildProof, copyProof, downloadProof, proofFilename, statusLabel } from "@/lib/globalProof";
import { PublishToSite, siteCategory } from "@/components/PublishToSite";
import { ViralDirectorPanel, originalityOk } from "@/components/ViralDirectorPanel";
import { useViralAssets, viralOn, drawViralStage, drawViralTop, viralVideoAt, sfxBed } from "@/lib/viralRender";
import { authHeaders } from "@/lib/queryClient";
import { reportExport, useOnPageHidden } from "@/lib/exportStatus";
import { useMediaLabelPrompt, MediaLabelToggle } from "@/components/MediaLabel";
import { drawMediaBadge } from "@shared/viralDraw";
import { mediaLabelOf } from "@shared/viralPlan";
import {
  GLOBAL_ANCHORS, GLOBAL_BRAND, GLOBAL_LENGTHS, GLOBAL_BACKDROPS, GLOBAL_CATEGORIES, lengthLabel, fmtSec, anchorTitleLine, loadGlobal, saveGlobal, spokenLines, spokenText, timeLines, viralChecks,
  type GlobalAnchor, type GlobalPack, type GlobalProject, type GlobalSeg, type GlobalEvidence,
} from "@/lib/global";
import { loadRig, voiceEnvelope, ampAt, drawPhotoScene, drawBackdropScene, drawDeskStudio, drawLockedStudio, drawVideoScene, cameraZoom, ZOOM_OF, FRAMINGS, type Rig, type Framing } from "@/lib/globalLive";

const W = 720, H = 1280;
/** the locked 9:16 studio is drawn at its native 1080×1920 (layout stays in 720×1280 units, scaled ×1.5) */
const LSC = STUDIO_VIDEO.w / W;
const CHECK_AM: Record<string, string> = {
  "3-second hook (6–12 words)": "የ3 ሰከንድ መክፈቻ (6–12 ቃላት)", "No slow intro / greeting": "ቀርፋፋ መግቢያ/ሰላምታ የለም", "Length 35–60 s": "ርዝመት 35–60 ሰከንድ",
  "Short, punchy sentences": "አጭርና ጠንካራ ዓረፍተ ነገሮች", "Ends with a comment question": "በአስተያየት ጥያቄ ይጨርሳል", "3–5 targeted hashtags": "3–5 ተገቢ ሃሽታጎች",
  "No clickbait / restricted wording": "አሳሳች/የተከለከሉ ቃላት የሉም", "English only (no Amharic mixed in)": "እንግሊዝኛ ብቻ (አማርኛ አልተቀላቀለም)", "Attributed facts (original summary)": "ምንጩ የተጠቀሰ እውነታ (የራስ ማጠቃለያ)",
};
const FONT = `"Inter", "Noto Sans", "Helvetica Neue", Arial, sans-serif`;
const RED = "#C8102E", NAVY = "#0B1F3A", GOLD = "#E0B53A";
const SAFE_BOTTOM = 300, SAFE_RIGHT = 120; // TikTok / Reels UI zones
const LOGO = `${API_BASE}/api/assets/global/brand-logo.png`; // English page logo (the Amharic page keeps its own)

function useImg(src: string) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!src) { setImg(null); return; }
    const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => setImg(i); i.onerror = () => setImg(null); i.src = src;
  }, [src]);
  return img;
}
function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number) {
  const out: string[] = []; let line = "";
  for (const w of text.split(/\s+/)) { const t = line ? line + " " + w : w; if (ctx.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t; }
  if (line) out.push(line); return out;
}
const ease = (x: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);
const smoothstep = (x: number) => { const k = Math.max(0, Math.min(1, x)); return k * k * (3 - 2 * k); };
export type Cutaway = { el: HTMLImageElement | HTMLVideoElement; alpha: number; z: number; pan: number; note: string; kind: "image" | "video"; mode: "full" | "box"; illus?: boolean };
export type KeyCard = { text: string; alpha: number; n: number };
function mediaSize(el: HTMLImageElement | HTMLVideoElement) { return el instanceof HTMLVideoElement ? [el.videoWidth, el.videoHeight] : [el.naturalWidth, el.naturalHeight]; }

/** Draws one frame of the English broadcast. */
const TV = `"Oswald", "Arial Narrow", "Inter", sans-serif`; // condensed broadcast type (loaded by the page)
/** camera texture: soft vignette + a little film grain, so the studio reads as a camera picture, not a graphic */
let grain: HTMLCanvasElement | null = null, vignette: HTMLCanvasElement | null = null;
function cameraLook(ctx: CanvasRenderingContext2D, t: number) {
  if (!vignette) {
    vignette = document.createElement("canvas"); vignette.width = W; vignette.height = H;
    const v = vignette.getContext("2d")!, g = v.createRadialGradient(W / 2, H * 0.42, H * 0.25, W / 2, H * 0.45, H * 0.78);
    g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0.42)"); v.fillStyle = g; v.fillRect(0, 0, W, H);
  }
  if (!grain) {
    grain = document.createElement("canvas"); grain.width = grain.height = 256;
    const gc = grain.getContext("2d")!, im = gc.createImageData(256, 256);
    let s = 12345; for (let i = 0; i < im.data.length; i += 4) { s = (s * 1103515245 + 12345) & 0x7fffffff; const v = 110 + ((s >> 8) % 36); im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255; }
    gc.putImageData(im, 0, 0);
  }
  ctx.drawImage(vignette, 0, 0);
  ctx.save(); ctx.globalAlpha = 0.045; ctx.globalCompositeOperation = "overlay";
  const f = Math.floor(t * 24), ox = (f * 73) % 256, oy = (f * 151) % 256;
  for (let x = -ox; x < W; x += 256) for (let y = -oy; y < H; y += 256) ctx.drawImage(grain, x, y);
  ctx.restore();
}
/** a light sweep that glides across a bar every few seconds (broadcast "shine") */
function shine(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, t: number, every = 7) {
  const u = (t % every) / 0.9; if (u > 1) return;
  const cx = x - 120 + (w + 240) * u;
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  const g = ctx.createLinearGradient(cx - 60, 0, cx + 60, 0); g.addColorStop(0, "rgba(255,255,255,0)"); g.addColorStop(0.5, "rgba(255,255,255,0.35)"); g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g; ctx.transform(1, 0, -0.35, 1, 0, 0); ctx.fillRect(cx - 60 + y * 0.35, y, 120, h); ctx.restore();
}
/** slanted block (CNN-style tab) */
function tab(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string, slant = 14) {
  ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w + slant, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath(); ctx.fill();
}
// lower-third geometry (bottom package, TV style)
const PKG = { tickerY: H - 218, // ticker bottom at y = 1106, the same safe line as the Amharic locked studio (TikTok caption zone stays clear)
  nameH: 50, hlH: 76, logoW: 104, x: 20 };

/** Draws one frame of the English broadcast. */
/** Lines the voice's word marks up with the written words: the same word is matched in order (numbers, dates and
 *  symbols are read as several words, so the counts differ); words without a match are placed between their neighbours. */
function alignWords(words: string[], vw: [number, number, string][], s0: number, s1: number): [number, number][] {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
  const out: ([number, number] | null)[] = words.map(() => null);
  let j = 0;
  words.forEach((w, i) => {
    const a = norm(w); if (!a) return;
    for (let k = j; k < Math.min(vw.length, j + 6); k++) {
      const b = norm(vw[k][2]);
      if (b && (a === b || a.startsWith(b) || b.startsWith(a))) { out[i] = [vw[k][0], vw[k][1]]; j = k + 1; return; }
    }
  });
  if (!out.some(Boolean)) { // nothing matched (e.g. another engine): spread the marks evenly
    return words.map((_, i) => { const k = Math.min(vw.length - 1, Math.round((i * (vw.length - 1)) / Math.max(1, words.length - 1))); return [vw[k][0], vw[k][1]]; });
  }
  for (let i = 0; i < out.length; i++) if (!out[i]) {
    let p = i - 1; while (p >= 0 && !out[p]) p--;
    let n = i + 1; while (n < out.length && !out[n]) n++;
    const a0 = p >= 0 ? out[p]![1] : s0, b0 = n < out.length ? out[n]![0] : Math.min(s1, (out[p] ? out[p]![1] : s0) + 0.6);
    const span = n - p, k = i - p; out[i] = [a0 + ((b0 - a0) * (k - 1)) / span, a0 + ((b0 - a0) * k) / span];
  }
  return out as [number, number][];
}

/** Locked studio top bar — same layout as the Amharic page: NEWS / LIVE REPORT chips top-left, the master Mizan Media
 *  emblem top-right (whole image, 1:1, never cropped). */
function lockedTopBug(ctx: CanvasRenderingContext2D, logo: HTMLImageElement | null) {
  ctx.save(); ctx.textBaseline = "middle"; ctx.textAlign = "left";
  ctx.font = `700 30px ${TV}`; const l1 = "NEWS", w1 = ctx.measureText(l1).width + 48;
  ctx.fillStyle = "#b3261e"; rr(ctx, 36, 24, w1, 56, 8); ctx.fill(); ctx.fillStyle = "#fff"; ctx.fillText(l1, 60, 53);
  ctx.font = `600 24px ${TV}`; const l2 = "LIVE REPORT", w2 = ctx.measureText(l2).width + 40;
  ctx.fillStyle = "rgba(0,0,0,0.78)"; rr(ctx, 36 + w1 + 10, 24, w2, 56, 8); ctx.fill(); ctx.fillStyle = "#fff"; ctx.fillText(l2, 36 + w1 + 30, 53);
  // today's date (Gregorian) after the chips — shrinks rather than ever reaching the logo on the right
  const now = new Date(), l3 = `${now.toLocaleString("en-US", { month: "short" }).toUpperCase()} ${now.getDate()}, ${now.getFullYear()}`;
  const x3 = 36 + w1 + 10 + w2 + 10, room = W - 26 - 104 - 14 - x3;
  let f3 = 22; for (; f3 > 14; f3--) { ctx.font = `600 ${f3}px ${TV}`; if (ctx.measureText(l3).width + 32 <= room) break; }
  const w3 = ctx.measureText(l3).width + 32;
  if (w3 <= room) { ctx.fillStyle = "rgba(0,0,0,0.6)"; rr(ctx, x3, 24, w3, 56, 8); ctx.fill(); ctx.fillStyle = "#E0B53A"; ctx.fillRect(x3, 24, 4, 56); ctx.fillStyle = "#fff"; ctx.fillText(l3, x3 + 18, 53); }
  if (logo && logo.width) { const sz = 104; ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high"; ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowBlur = 10; ctx.drawImage(logo, W - 26 - sz, 24, sz, sz); }
  ctx.restore();
}
export function drawFrame(ctx: CanvasRenderingContext2D, o: {
  t: number; dur: number; logo: HTMLImageElement | null; a: GlobalAnchor; pack: GlobalPack | null; segs: GlobalSeg[]; ticker: string[]; playing: boolean;
  stage: (ctx: CanvasRenderingContext2D) => void; cutaway?: Cutaway | null; keyCard?: KeyCard | null; tags?: string[]; locked?: boolean;
  /** Creative Viral Director: the beat over the studio, and the overlays on top (progress, pop-ups, poll) */
  viralStage?: (ctx: CanvasRenderingContext2D) => void; viralTop?: (ctx: CanvasRenderingContext2D) => void;
}) {
  const { t, dur, logo, a, pack, segs } = o;
  ctx.fillStyle = "#050b16"; ctx.fillRect(0, 0, W, H);
  o.stage(ctx);
  if (!o.locked) cameraLook(ctx, t); // the locked studio film is shown untouched
  o.viralStage?.(ctx);

  // supporting photo / video: full-frame cutaway, or a box over the anchor's shoulder
  const cw = o.cutaway;
  if (cw && cw.alpha > 0.01) {
    const [mw, mh] = mediaSize(cw.el);
    if (mw && mh) {
      ctx.save();
      if (cw.mode === "full") {
        ctx.globalAlpha = cw.alpha;
        const sc = Math.max(W / mw, H / mh) * cw.z, iw = mw * sc, ih = mh * sc; // fills the frame, slow push + pan
        ctx.drawImage(cw.el, (W - iw) / 2 + cw.pan * Math.max(0, iw - W) * 0.5, (H - ih) / 2 - (ih - H) * 0.15, iw, ih);
        const g2 = ctx.createLinearGradient(0, H * 0.55, 0, H); g2.addColorStop(0, "rgba(0,0,0,0)"); g2.addColorStop(1, "rgba(0,0,0,0.55)"); ctx.fillStyle = g2; ctx.fillRect(0, H * 0.55, W, H * 0.45);
        sourceTag(ctx, cw.note, 20, 168);
        if (cw.illus) drawMediaBadge(ctx, "en", 20, 120, TV); // ILLUSTRATION: top-left, under the header bar, above SOURCE
      } else {
        const bw = 260, bh = Math.max(170, Math.min(330, (bw * mh) / mw)), x0 = W - 20 - bw + (1 - ease(cw.alpha)) * 24, y0 = 176;
        ctx.globalAlpha = ease(cw.alpha);
        ctx.fillStyle = "rgba(0,0,0,0.45)"; ctx.fillRect(x0 + 6, y0 + 8, bw, bh);
        ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, bw, bh); ctx.clip();
        const sc = Math.max(bw / mw, bh / mh) * cw.z, iw = mw * sc, ih = mh * sc;
        ctx.drawImage(cw.el, x0 + (bw - iw) / 2 + cw.pan * (iw - bw) * 0.5, y0 + (bh - ih) / 2, iw, ih);
        ctx.restore();
        ctx.fillStyle = GOLD; ctx.fillRect(x0, y0 + bh - 4, bw, 4);
        ctx.font = `600 17px ${TV}`; ctx.textBaseline = "middle"; ctx.textAlign = "left";
        const lt = cw.kind === "video" ? "VIDEO" : "PHOTO"; const ltw = ctx.measureText(lt).width + 18;
        tab(ctx, x0, y0, ltw, 26, RED, 8); ctx.fillStyle = "#fff"; ctx.fillText(lt, x0 + 9, y0 + 14);
        if (cw.illus) drawMediaBadge(ctx, "en", x0 + 8, y0 + 34, TV); // inside the box, under the PHOTO / VIDEO tab
        sourceTag(ctx, cw.note, x0, y0 + bh + 6, bw);
      }
      ctx.restore();
    }
  }
  // top + bottom shading for the graphics (not over the locked studio film)
  let g = ctx.createLinearGradient(0, 0, 0, 200);
  if (o.locked) { lockedTopBug(ctx, logo); } else { g.addColorStop(0, "rgba(0,0,0,0.55)"); g.addColorStop(1, "rgba(0,0,0,0)"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, 200);
  g = ctx.createLinearGradient(0, H * 0.62, 0, H); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0.6)"); ctx.fillStyle = g; ctx.fillRect(0, H * 0.62, W, H * 0.38);

  // ---- top bug: network logo (left), LIVE + city clock (right)
  ctx.textBaseline = "middle"; ctx.textAlign = "left";
  if (logo) { ctx.save(); ctx.globalAlpha = 0.95; ctx.drawImage(logo, 22, 40, 74, 74); ctx.restore(); }
  ctx.fillStyle = "#fff"; ctx.font = `600 30px ${TV}`; ctx.fillText("MIZAN MEDIA", 106, 66);
  ctx.fillStyle = GOLD; ctx.font = `500 19px ${TV}`; ctx.fillText("GLOBAL", 106, 95);
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }).format(new Date());
  const rx = W - SAFE_RIGHT + 82;
  ctx.font = `600 22px ${TV}`; const lw = ctx.measureText("LIVE").width + 36;
  ctx.fillStyle = RED; ctx.fillRect(rx - lw, 44, lw, 34);
  ctx.fillStyle = `rgba(255,255,255,${o.playing ? 0.45 + 0.55 * Math.abs(Math.sin(t * 3)) : 1})`; ctx.beginPath(); ctx.arc(rx - lw + 14, 61, 5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.fillText("LIVE", rx - lw + 25, 62);
  ctx.font = `500 18px ${TV}`; const ct = `NEW YORK  ${time}`, ctw = ctx.measureText(ct).width + 20;
  ctx.fillStyle = "rgba(11,31,58,0.88)"; ctx.fillRect(rx - ctw, 80, ctw, 28); ctx.fillStyle = "#fff"; ctx.textAlign = "right"; ctx.fillText(ct, rx - 10, 95); ctx.textAlign = "left";
  }

  const { tickerY, nameH, hlH, logoW, x: px } = PKG;
  const pw = W - px * 2, nameY = tickerY - 6 - nameH, hlY = nameY - hlH;
  if (!pack) { nameBar(ctx, a, logo, nameY, t, false); tickerBar(ctx, o.ticker, t, tickerY); return; }

  const hookEnd = Math.max(3, segs.find((s) => s.kind === "hook")?.end ?? 3);
  const endCard = dur > 6 && t > dur - 2.4;
  const seg = segs.find((s) => t >= s.start && t < s.end) || (t === 0 ? segs[0] : null);
  const kc = o.keyCard;

  // ---- KEY POINT card (no evidence): broadcast graphic over the studio
  if (kc && kc.alpha > 0.01 && !endCard) {
    const k = ease(kc.alpha), x0 = px;
    ctx.save(); ctx.globalAlpha = k; ctx.translate(0, (1 - k) * 18);
    ctx.font = `500 40px ${TV}`;
    const lines = wrap(ctx, kc.text.toUpperCase(), pw - 50).slice(0, 5), ch = 74 + lines.length * 50 + 22, y0 = hlY - 60 - ch; // sits where the captions are, so the anchor stays visible
    ctx.fillStyle = "rgba(11,31,58,0.86)"; ctx.fillRect(x0, y0, pw, ch);
    ctx.fillStyle = RED; ctx.fillRect(x0, y0, 8, ch); ctx.fillStyle = GOLD; ctx.fillRect(x0, y0 + ch - 4, pw, 4);
    ctx.font = `600 22px ${TV}`; const lbl = `KEY POINT ${kc.n}`; const lw2 = ctx.measureText(lbl).width + 26;
    tab(ctx, x0 + 22, y0 + 18, lw2, 34, RED); ctx.fillStyle = "#fff"; ctx.textBaseline = "middle"; ctx.fillText(lbl, x0 + 35, y0 + 36);
    ctx.font = `500 40px ${TV}`; ctx.fillStyle = "#fff"; lines.forEach((l, i) => ctx.fillText(l, x0 + 28, y0 + 98 + i * 50));
    ctx.restore();
  }

  // ---- headline package (lower third)
  let boxH = hlH; // height of the white headline box this frame (the logo box matches it)
  if (!endCard) {
    const hook = t < hookEnd;
    const tags = o.tags?.length ? o.tags : ["BREAKING NEWS", "DEVELOPING STORY", "WHAT WE KNOW"];
    const PER = 10, u = t - hookEnd, n = hook ? 0 : Math.max(0, Math.floor(u / PER)), lt = hook ? t : u - n * PER;
    const tag = hook ? "BREAKING NEWS" : tags[n % tags.length];
    let text = (hook ? pack.banner || pack.title : n % 2 && pack.title && pack.title !== pack.banner ? pack.title : pack.banner || pack.title).toUpperCase();
    const k = o.playing && !hook ? Math.min(1, 0.15 + ease(lt / 0.8) * 0.85) : 1; // gentle fade when the headline changes
    // auto-fit: the whole headline always fits (hook: up to 3 lines from 48 px; body: one line from 40 px, else 2–3 lines)
    const tx = px + logoW + 18, tw = pw - logoW - 28;
    const fit = hook ? (() => { const two = fitHeadline(ctx, text, tw, 48, 38, 2); return two.lines.length <= 2 && two.sz >= 38 && two.lines.every((l) => ctx.measureText(l).width <= tw) ? two : fitHeadline(ctx, text, tw, 44, 26, 3); })() : (() => { const one = fitHeadline(ctx, text, tw, 40, 32, 1); return one.lines.length === 1 ? one : fitHeadline(ctx, text, tw, 36, 24, 3); })();
    const lines = fit.lines, LH = fit.lh; ctx.font = `600 ${fit.sz}px ${TV}`;
    const hh = hook ? 32 + lines.length * LH : Math.max(hlH, 24 + lines.length * LH), y0 = nameY - hh; boxH = hh;
    ctx.save();
    // white headline bar
    ctx.fillStyle = "#fff"; ctx.fillRect(px, y0, pw, hh);
    ctx.save(); ctx.beginPath(); ctx.rect(tx - 6, y0, tw + 12, hh); ctx.clip();
    ctx.fillStyle = "#0a0f1a"; ctx.textBaseline = "middle";
    ctx.globalAlpha = k; lines.forEach((l, i) => { const lw = ctx.measureText(l).width; ctx.save(); if (lw > tw) { ctx.translate(tx, 0); ctx.scale(tw / lw, 1); ctx.translate(-tx, 0); } ctx.fillText(l, tx, y0 + hh / 2 + (i - (lines.length - 1) / 2) * LH + 2); ctx.restore(); }); ctx.globalAlpha = 1;
    ctx.restore();
    // red tag on top of the bar (flashing during the hook)
    ctx.font = `600 ${hook ? 30 : 24}px ${TV}`;
    const tgw = ctx.measureText(tag).width + 30, tgh = hook ? 46 : 38;
    ctx.globalAlpha = k; tab(ctx, px, y0 - tgh, tgw, tgh, RED, 16);
    ctx.fillStyle = "#fff"; ctx.fillText(tag, px + 14, y0 - tgh / 2 + 1); ctx.globalAlpha = 1;
    shine(ctx, px, y0, pw, hh, t + 2);
    ctx.restore();
  }
  nameBar(ctx, a, logo, nameY, t, !!o.playing);
  // logo box spanning headline + name (CNN-style corner box)
  if (!endCard && logo) {
    const hh = boxH, y0 = nameY - hh;
    ctx.fillStyle = NAVY; ctx.fillRect(px, y0, logoW, hh + nameH);
    const ls = Math.min(logoW - 14, hh + nameH - 14); ctx.drawImage(logo, px + (logoW - ls) / 2, y0 + (hh + nameH - ls) / 2, ls, ls);
  }

  // ---- live captions above the package: short chunks (4–6 words), big and bold on a dark box, the word being said in gold.
  //      Timing comes from the voice's own word marks when available (exact), else from the sentence's length.
  if (seg && !endCard && t >= hookEnd - 0.05 && !(kc && kc.alpha > 0.5)) {
    const words = seg.text.split(/\s+/).filter(Boolean);
    let times: [number, number][];
    const vw = seg.words && seg.words.length ? seg.words : null;
    if (vw) times = alignWords(words, vw, seg.start, seg.end);
    else {
      // no word marks: share the SPOKEN part of the sentence (the pause after it is silence) by syllable weight
      const gap = seg.kind === "hook" ? 0.65 : 0.45, speak = Math.max(0.3, seg.end - seg.start - gap);
      const wt = (w: string) => Math.max(1, (w.match(/[aeiouy]+/gi) || []).length) + (/[,;:.!?]$/.test(w) ? 0.6 : 0);
      const total = words.reduce((n2, w) => n2 + wt(w), 0) || 1; let acc = 0;
      times = words.map((w) => { const a0 = seg.start + (acc / total) * speak; acc += wt(w); return [a0, seg.start + (acc / total) * speak]; });
    }
    let cur = times.findIndex(([a0, b0], i) => t >= a0 && (t < b0 || t < (times[i + 1]?.[0] ?? Infinity)));
    if (cur < 0) cur = t < (times[0]?.[0] ?? 0) ? 0 : words.length - 1;
    // chunks of up to 5 words, breaking after punctuation so a chunk never runs across a sentence pause
    const chunks: number[][] = [[]];
    words.forEach((w, i) => { const c = chunks[chunks.length - 1]; c.push(i); if (i < words.length - 1 && (c.length >= 5 || (c.length >= 3 && /[,;:.!?]$/.test(w)))) chunks.push([]); });
    const ck = chunks.find((c) => c.includes(cur)) || chunks[0];
    ctx.font = `900 47px ${FONT}`;   // +38% over the old 34 px
    const maxW = W - 90, sp = ctx.measureText(" ").width, rows: number[][] = [[]]; let rw = 0;
    ck.forEach((i) => { const ww = ctx.measureText(words[i]).width; if (rows[rows.length - 1].length && rw + sp + ww > maxW) { rows.push([]); rw = 0; } rows[rows.length - 1].push(i); rw += (rw ? sp : 0) + ww; });
    const lh = 60, padX = 26, padY = 16, yb = hlY - 50, boxH = rows.length * lh + padY * 2, y1 = yb - boxH;
    const widest = Math.max(...rows.map((r) => r.reduce((n2, wi) => n2 + ctx.measureText(words[wi]).width, 0) + sp * (r.length - 1)));
    ctx.fillStyle = "rgba(0, 0, 0, 0.78)"; ctx.beginPath(); ctx.roundRect((W - widest) / 2 - padX, y1, widest + padX * 2, boxH, 18); ctx.fill();
    ctx.textBaseline = "middle";
    rows.forEach((r, ri2) => {
      const rowW = r.reduce((n2, wi) => n2 + ctx.measureText(words[wi]).width, 0) + sp * (r.length - 1);
      let x = (W - rowW) / 2;
      r.forEach((wi) => {
        const w = words[wi], ww = ctx.measureText(w).width, y = y1 + padY + ri2 * lh + lh / 2;
        ctx.fillStyle = o.playing && wi === cur ? "#FFD700" : "#FFFFFF"; ctx.fillText(w, x, y);
        x += ww + sp;
      });
    });
  }

  tickerBar(ctx, o.ticker.length ? o.ticker : pack.ticker, t, tickerY);
  o.viralTop?.(ctx);

  if (endCard) {
    const k = ease((t - (dur - 2.4)) / 0.4);
    ctx.fillStyle = `rgba(5,11,22,${0.8 * k})`; ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = k; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    if (logo) ctx.drawImage(logo, W / 2 - 95, H * 0.27, 190, 190);
    ctx.fillStyle = "#fff"; ctx.font = `600 58px ${TV}`; ctx.fillText("MIZAN MEDIA GLOBAL", W / 2, H * 0.27 + 250);
    ctx.fillStyle = GOLD; ctx.font = `400 28px ${TV}`; ctx.fillText("BALANCED NEWS FOR A CONNECTED WORLD", W / 2, H * 0.27 + 300);
    ctx.fillStyle = "#fff"; ctx.font = `500 30px ${TV}`; ctx.fillText("FOLLOW FOR DAILY WORLD NEWS", W / 2, H * 0.27 + 360);
    ctx.textAlign = "left"; ctx.globalAlpha = 1;
  }
}

/** anchor name strip under the headline (navy, gold accent) */
function nameBar(ctx: CanvasRenderingContext2D, a: GlobalAnchor, logo: HTMLImageElement | null, y: number, t: number, playing: boolean) {
  const { nameH, logoW, x } = PKG, w = W - x * 2;
  ctx.fillStyle = "rgba(11,31,58,0.96)"; ctx.fillRect(x, y, w, nameH);
  ctx.fillStyle = GOLD; ctx.fillRect(x, y + nameH - 3, w, 3);
  ctx.textBaseline = "middle"; ctx.textAlign = "left";
  const tx = x + (logo ? logoW + 18 : 16);
  ctx.font = `600 28px ${TV}`; ctx.fillStyle = "#fff"; const nm = a.name.toUpperCase(); ctx.fillText(nm, tx, y + nameH / 2);
  const nw = ctx.measureText(nm).width;
  ctx.fillStyle = GOLD; ctx.fillRect(tx + nw + 12, y + 14, 2, nameH - 28);
  ctx.font = `400 21px ${TV}`; ctx.fillStyle = "rgba(255,255,255,0.88)";
  let ttl = anchorTitleLine(a).toUpperCase(); while (ttl.length > 6 && ctx.measureText(ttl).width > w - (tx - x) - nw - 40) ttl = ttl.slice(0, -2) + "…";
  ctx.fillText(ttl, tx + nw + 26, y + nameH / 2 + 1);
  if (playing) shine(ctx, x, y, w, nameH, t + 5.5, 9);
}
/** scrolling news ticker (white bar, red LATEST tab) */
const TICKER_BRAND = "MIZAN MEDIA GLOBAL  •  mmizanmedia.com  •  contact@mmizanmedia.com";
/** headline that always fits the white box: largest size from `max` down to `min`, wrapped to ≤ `maxLines` lines —
 *  never cut, never "…" */
function fitHeadline(ctx: CanvasRenderingContext2D, text: string, tw: number, max: number, min: number, maxLines: number) {
  for (let sz = max; sz >= min; sz -= 2) {
    ctx.font = `600 ${sz}px ${TV}`;
    const lines = wrap(ctx, text, tw);
    if (lines.length <= maxLines && lines.every((l) => ctx.measureText(l).width <= tw)) return { sz, lines, lh: Math.round(sz * 1.125) };
  }
  ctx.font = `600 ${min}px ${TV}`; // extremely long text: smallest size, every word kept (a single over-long word is squeezed)
  return { sz: min, lines: wrap(ctx, text, tw), lh: Math.round(min * 1.125) };
}

function tickerBar(ctx: CanvasRenderingContext2D, items: string[], t: number, y: number) {
  const h = 44;
  ctx.fillStyle = "#f2f2f2"; ctx.fillRect(0, y, W, h);
  ctx.save(); ctx.beginPath(); ctx.rect(120, y, W - 120, h); ctx.clip();
  ctx.font = `500 24px ${TV}`; ctx.fillStyle = "#0a0f1a"; ctx.textBaseline = "middle";
  // the channel line (website + contact) scrolls between the stories: after every 3 headlines, and at least once a loop
  const heads = (items.length ? items : []).map((s) => s.toUpperCase()), loop: string[] = [];
  heads.forEach((h, i) => { loop.push(h); if (i % 3 === 2) loop.push(TICKER_BRAND); });
  if (loop[loop.length - 1] !== TICKER_BRAND) loop.push(TICKER_BRAND);
  const str = loop.join("   ■   ") + "   ■   ";
  const sw = ctx.measureText(str).width || 1, off = (t * 85) % sw;
  for (let x = 132 - off; x < W; x += sw) ctx.fillText(str, x, y + h / 2 + 1);
  ctx.restore();
  tab(ctx, 0, y, 104, h, RED, 14); ctx.fillStyle = "#fff"; ctx.font = `600 22px ${TV}`; ctx.fillText("LATEST", 16, y + h / 2 + 1);
  ctx.fillStyle = NAVY; ctx.fillRect(0, y + h, W, 4);
}

function sourceTag(ctx: CanvasRenderingContext2D, note: string, x: number, y: number, maxw = 420) {
  ctx.font = `500 19px ${TV}`; let lbl = (note ? `SOURCE: ${note}` : "FOOTAGE").toUpperCase();
  while (lbl.length > 6 && ctx.measureText(lbl).width > maxw - 24) lbl = lbl.slice(0, -2) + "…";
  const w = ctx.measureText(lbl).width + 24;
  ctx.fillStyle = "rgba(11,31,58,0.92)"; ctx.fillRect(x, y, w, 32);
  ctx.fillStyle = "#fff"; ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.fillText(lbl, x + 12, y + 17);
}

/** headline-bar tags by category (they rotate every 10 s) */
const tagsFor = (cat: string) => cat === "analysis" ? ["ANALYSIS", "THE BACKGROUND", "WHAT'S NEXT"] : cat === "sports" ? ["SPORTS UPDATE", "BREAKING NEWS", "WHAT WE KNOW"]
  : cat === "economy" ? ["ECONOMY", "BREAKING NEWS", "WHAT IT MEANS"] : cat === "tech" ? ["TECH NEWS", "BREAKING NEWS", "WHAT WE KNOW"] : ["BREAKING NEWS", "DEVELOPING STORY", "WHAT WE KNOW"];

export default function GlobalStudio() {
  const { toast } = useToast();
  // interface language of THIS page only (news, scripts and videos stay English)
  const [ui, setUi] = useState<"en" | "am">(() => { try { return localStorage.getItem("mizanGlobalUi") === "am" ? "am" : "en"; } catch { return "en"; } });
  const pickUi = (v: "en" | "am") => { setUi(v); try { localStorage.setItem("mizanGlobalUi", v); } catch { /* ignore */ } };
  const t = (en: string, am: string) => (ui === "am" ? am : en);
  const labelPrompt = useMediaLabelPrompt("en"); // English page: Original / Illustration
  // TikTok Compliance Gate: the finished MP4 is only made with a signed "allowed" token (no override)
  const [cgTok, setCgTok] = useState<string | null>(null);
  const [aiLabel, setAiLabel] = useState(false);
  // the English page stays English: an Ethiopic topic left in storage is cleared
  const [p, setP] = useState<GlobalProject>(() => { const g = loadGlobal(); return /[\u1200-\u139F]/.test(g.topic) ? { ...g, topic: "" } : g; });
  const up = (patch: Partial<GlobalProject>) => setP((x) => ({ ...x, ...patch }));
  useEffect(() => saveGlobal(p), [p]);
  // broadcast typeface for the video graphics
  const [fontOk, setFontOk] = useState(false);
  useEffect(() => {
    try {
      const f = new FontFace("Oswald", `url(${API_BASE}/api/assets/global/fonts/Oswald.ttf)`, { weight: "200 700" });
      f.load().then((ff) => { (document as any).fonts.add(ff); setFontOk(true); }).catch(() => setFontOk(true));
    } catch { setFontOk(true); }
  }, []);
  const a = GLOBAL_ANCHORS.find((x) => x.id === p.anchorId) || GLOBAL_ANCHORS[0];
  const [busy, setBusy] = useState("");
  const cat = GLOBAL_CATEGORIES.some((c) => c.id === p.category) ? p.category : "breaking";
  const heads = useQuery<{ items: any[] }>({ queryKey: [`/api/global/headlines?cat=${cat}`], staleTime: 10 * 60 * 1000, refetchOnMount: "always", refetchOnWindowFocus: true, refetchInterval: 20 * 60 * 1000 });
  const [liveItems, setLiveItems] = useState<NewsStory[]>([]);
  const writeStory = (s: NewsStory) => generate({ title: s.title, summary: s.summary, source: s.source_name, at: s.published_at, link: s.source_url, storyId: s.id });

  const voiceKey = p.pack ? `${a.id}|${spokenText(p.pack, a)}` : "";
  const voiceFresh = !!p.audioUrl && p.voiceKey === voiceKey;
  const segs = useMemo(() => (p.pack ? timeLines(spokenLines(p.pack, a), voiceFresh ? p.duration : Math.max(20, spokenText(p.pack, a).split(/\s+/).length / 2.4), voiceFresh ? p.marks : null, voiceFresh ? p.words : null) : []), [p.pack, a, voiceFresh, p.duration, p.marks, p.words]);
  const dur = segs.length ? segs[segs.length - 1].end : 0;
  const checks = viralChecks(p.pack, a, voiceFresh ? p.duration : 0, p.seconds);
  const evidenceBrief = () => p.evidence.map((e) => ({ kind: e.kind, desc: e.desc, note: e.note }));

  async function generate(src?: any) {
    const source = src || p.source;
    const topic = src ? src.title : p.topic || source?.title || "";
    if (!topic.trim()) { toast({ title: t("Pick a headline or type a story", "ዜና ይምረጡ ወይም ይጻፉ"), variant: "destructive" }); return; }
    setBusy("pack");
    try {
      const pack = await postJSON<GlobalPack>("/api/global/pack", { topic, source, anchor: `${a.name}, ${a.title}`, seconds: p.seconds, category: cat, evidence: evidenceBrief() });
      // a newsroom story sets its own length (follows the article's depth); the chosen length is only a starting point
      const fit = pack.grounded && pack.estSeconds ? (GLOBAL_LENGTHS.find((s) => s >= pack.estSeconds!) || GLOBAL_LENGTHS[GLOBAL_LENGTHS.length - 1]) : 0;
      setP((x) => ({ ...x, topic, source: source || null, pack, audioUrl: "", duration: 0, voiceKey: "", marks: null, words: null, ...(fit ? { seconds: fit } : {}) }));
      setBusy("");
      await makeVoice(pack); // voice straight away, so Preview and Export have sound
    } catch (e: any) { toast({ title: t("Could not write the script", "ስክሪፕቱን መጻፍ አልተቻለም"), description: e.message, variant: "destructive" }); }
    finally { setBusy(""); }
  }
  /** "Text to video": the creator's own script becomes the package (their words kept), then the voice. */
  async function fromMyScript() {
    if (p.myScript.trim().split(/\s+/).length < 8) { toast({ title: "Write or paste your script first", variant: "destructive" }); return; }
    setBusy("script");
    try {
      const pack = await postJSON<GlobalPack>("/api/global/script", { text: p.myScript, category: cat });
      setP((x) => ({ ...x, topic: pack.title, source: null, pack, audioUrl: "", duration: 0, voiceKey: "", marks: null, words: null }));
      setBusy("");
      await makeVoice(pack);
    } catch (e: any) { toast({ title: "Could not use the script", description: e.message, variant: "destructive" }); }
    finally { setBusy(""); }
  }
  /** English voice for the current anchor; returns the new voice or null. */
  async function makeVoice(pk: GlobalPack | null = p.pack, anchor: GlobalAnchor = a): Promise<{ url: string; duration: number } | null> {
    if (!pk) return null;
    setBusy("voice");
    try {
      const r = await postJSON<{ url: string; duration: number; marks?: number[] | null; words?: [number, number, string][][] | null }>("/api/global/voice", { lines: spokenLines(pk, anchor), voice: anchor.voice, gender: anchor.gender });
      const v = { url: r.url, duration: Number(r.duration) || 0 };
      setP((x) => ({ ...x, audioUrl: v.url, duration: v.duration, marks: r.marks || null, words: r.words || null, voiceKey: `${anchor.id}|${spokenText(pk, anchor)}` }));
      return v;
    } catch (e: any) { toast({ title: t("Voice failed", "ድምፅ መፍጠር አልተሳካም"), description: e.message, variant: "destructive" }); return null; }
    finally { setBusy(""); }
  }
  const editPack = (patch: Partial<GlobalPack>) => setP((x) => (x.pack ? { ...x, pack: { ...x.pack, ...patch } } : x));
  const cgPayload = useMemo<GatePayload | null>(() => (p.pack ? {
    ref: p.pack.proof?.storyId ? String(p.pack.proof.storyId) : "", lang: "en", title: p.pack.title, hook: p.pack.hook, script: spokenText(p.pack, a),
    caption: p.pack.caption, hashtags: p.pack.hashtags.filter(Boolean),
    source: p.source ? { name: p.source.source || "", url: p.source.link || "", at: p.source.at || "" } : null,
  } : null), [p.pack, p.source, a]);
  /** rule 14 fix: name the outlet in the title, the caption and the first words of the hook (the voice is then made again) */
  const cgFix = () => {
    const src = (p.source?.source || "").trim(); if (!src || !p.pack) return;
    const core = src.split(/\s+/)[0], has = (s: string) => s.toLowerCase().includes(core.toLowerCase());
    editPack({ title: has(p.pack.title) ? p.pack.title : `${src}: ${p.pack.title}`, caption: has(p.pack.caption) ? p.pack.caption : `${src} reports: ${p.pack.caption}`, hook: has(p.pack.hook) ? p.pack.hook : `${src} reports: ${p.pack.hook}` });
  };

  // ---------- studio scene: backdrop, framing, animated anchor ----------
  // one studio only: the Mizan Media gold studio, full view
  // one studio only: the locked 9:16 Mizan Media 3D studio film (same asset as the Amharic page)
  const bd = GLOBAL_BACKDROPS.find((b) => b.id === "mizan-studio-9x16")!;
  const LOCK = !!bd.locked;
  const studioVid = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (!LOCK) { studioVid.current = null; return; }
    const v = document.createElement("video"); v.muted = true; v.loop = true; v.playsInline = true; v.crossOrigin = "anonymous"; v.preload = "auto"; v.src = canvasUrl(STUDIO_VIDEO.url);
    v.addEventListener("loadeddata", () => { if (!run.current) paint(0, false); });
    studioVid.current = v; v.load();
    return () => { v.pause(); v.removeAttribute("src"); v.load(); };
  }, [LOCK]);
  const useSet = bd.id === "mizan" && !!a.set;
  const photoScene = bd.id === "newsroom" || bd.id === "mizan";
  const rigKey = useSet ? a.set!.key : a.id;
  const [rig, setRig] = useState<Rig | null>(null);
  useEffect(() => {
    let on = true, tries = 0; setRig(null);
    const go = () => loadRig(rigKey).then((r) => { if (!on) return; if (r) setRig(r); else if (++tries < 4) setTimeout(go, 2000 * tries); });
    go();
    return () => { on = false; };
  }, [rigKey]);
  const fallbackPhoto = useImg(useSet ? a.set!.photo : a.photo); // shown until the animation layers have loaded
  const bgImg = useImg(bd.file || ""), logoOld = useImg(LOGO), logoMaster = useImg(canvasUrl(MIZAN_LOGO_URL));
  const logo = LOCK ? logoMaster : logoOld; // locked studio: the master Mizan Media emblem everywhere
  const framing: Framing = "full";
  const env = useRef<Float32Array | null>(null);
  useEffect(() => { env.current = null; if (p.audioUrl) voiceEnvelope(media(p.audioUrl)).then((e) => { env.current = e; }); }, [p.audioUrl]);

  // AI talking video (Hedra) — optional
  const avatarStatus = useQuery<{ enabled: boolean }>({ queryKey: ["/api/global/avatar/status"], staleTime: 5 * 60 * 1000 });
  const avatarOn = p.motion === "hedra" && !!p.avatar && p.avatar.key === voiceKey;
  const avatarVid = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (!avatarOn) { avatarVid.current = null; return; }
    const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.crossOrigin = "anonymous"; v.preload = "auto"; v.src = media(p.avatar!.url);
    v.addEventListener("loadeddata", () => { if (!run.current) paint(0, false); });
    avatarVid.current = v;
  }, [avatarOn, p.avatar?.url]);
  const [avatarJob, setAvatarJob] = useState<{ progress: number } | null>(null);
  async function makeAvatar() {
    if (!voiceFresh) { toast({ title: t("Create the voice first", "መጀመሪያ ድምፅ ይፍጠሩ") }); return; }
    try {
      let r = await postJSON<any>("/api/global/avatar", { anchor: a.id, audioUrl: p.audioUrl });
      setAvatarJob({ progress: r.progress || 0 });
      while (r.status !== "done") {
        if (r.status === "error") throw new Error(r.error || "Hedra failed");
        await new Promise((ok) => setTimeout(ok, 5000));
        r = await (await fetch(`${API_BASE}/api/global/avatar/${r.job}`)).json().then((j) => ({ ...j, job: r.job }));
        setAvatarJob({ progress: r.progress || 0 });
      }
      up({ avatar: { key: voiceKey, url: r.url }, motion: "hedra" });
      toast({ title: "AI talking video ready ✅" });
    } catch (e: any) { toast({ title: "AI talking video failed", description: e.message, variant: "destructive" }); }
    finally { setAvatarJob(null); }
  }

  // ---------- supporting media (evidence / B-roll) ----------
  const evEls = useRef<Map<string, HTMLImageElement | HTMLVideoElement>>(new Map());
  useEffect(() => {
    const m = evEls.current;
    for (const e of p.evidence) if (!m.has(e.id)) {
      if (e.kind === "video") { const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.loop = true; v.crossOrigin = "anonymous"; v.preload = "auto"; v.src = media(e.url); m.set(e.id, v); }
      else { const i = new Image(); i.crossOrigin = "anonymous"; i.src = media(e.url); m.set(e.id, i); }
    }
    for (const id of Array.from(m.keys())) if (!p.evidence.some((e) => e.id === id)) { const el = m.get(id); if (el instanceof HTMLVideoElement) el.pause(); m.delete(id); }
  }, [p.evidence]);
  const fileIn = useRef<HTMLInputElement>(null);
  async function addEvidence(files: FileList | null) {
    if (!files?.length) return;
    const picked = Array.from(files).slice(0, 10);
    if (fileIn.current) fileIn.current.value = "";
    setBusy("upload");
    try {
      for (const f of picked) {
        const label = await labelPrompt.ask(f); // Original / Illustration first — Cancel skips this file
        if (!label) continue;
        const r = await fetch(`${API_BASE}/api/global/upload`, { method: "POST", headers: { "Content-Type": f.type || "application/octet-stream" }, body: f });
        const j = await r.json(); if (!r.ok) throw new Error(j.message || "Upload failed");
        const item: GlobalEvidence = { id: Math.random().toString(36).slice(2, 10), url: j.url, kind: j.kind, desc: f.name.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ").slice(0, 80), note: "", mediaLabel: label, sourceType: "manual" };
        setP((x) => ({ ...x, evidence: [...x.evidence, item].slice(0, 12) }));
      }
      toast({ title: "Media added", description: "Describe each item and its source — it's shown during the report and mentioned in the script next time you tap Write." });
    } catch (e: any) { toast({ title: "Upload failed", description: e.message, variant: "destructive" }); }
    finally { setBusy(""); if (fileIn.current) fileIn.current.value = ""; }
  }
  const editEv = (id: string, patch: Partial<GlobalEvidence>) => setP((x) => ({ ...x, evidence: x.evidence.map((e) => (e.id === id ? { ...e, ...patch } : e)) }));
  const moveEv = (id: string, d: number) => setP((x) => { const ev = [...x.evidence], i = ev.findIndex((e) => e.id === id), j = i + d; if (i < 0 || j < 0 || j >= ev.length) return x; [ev[i], ev[j]] = [ev[j], ev[i]]; return { ...x, evidence: ev }; });

  /** Supporting media schedule: the first item previews in a box during the hook (also on the thumbnail); then the
   *  items keep coming back through the report, alternating full-screen cutaways and over-the-shoulder boxes. */
  function cutawayAt(t: number, L: typeof live.current) {
    const ev = L.evidence; if (!ev.length || !L.segs.length) return null;
    const hookEnd = Math.max(3, L.segs.find((s) => s.kind === "hook")?.end ?? 3);
    if (t < hookEnd) return { i: 0, local: t, len: hookEnd + 6, alpha: 1, mode: "box" as const };
    const start = hookEnd + 0.6, end = L.segs.find((s) => s.kind === "cta")?.start ?? L.dur - 3;
    const span = end - start; if (span < 3) return null;
    const n = Math.max(ev.length, Math.floor(span / 9)), slot = span / n;
    const j = Math.floor((t - start) / slot); if (j < 0 || j >= n) return null;
    const mode = j % 2 === 0 ? ("full" as const) : ("box" as const);
    const len = Math.min(slot * 0.8, mode === "full" ? 5 : 7);
    const local = t - (start + j * slot); if (local < 0 || local > len) return null;
    return { i: j % ev.length, local, len, alpha: Math.min(1, local / 0.7, (len - local) / 0.7), mode };
  }
  /** No evidence uploaded: every third sentence of the body becomes a KEY POINT graphic for a few seconds. */
  function keyCardAt(t: number, L: typeof live.current) {
    if (L.evidence.length) return null;
    const body = L.segs.filter((s) => s.kind === "body");
    for (let i = 1; i < body.length; i += 3) {
      const s0 = body[i], st = Math.max(s0.start, 3.2), len = Math.min(5, s0.end - st), local = t - st;
      if (local >= 0 && local <= len) return { text: s0.text, alpha: Math.min(1, local / 0.7, (len - local) / 0.7), n: (i - 1) / 3 + 1 };
    }
    return null;
  }

  // ---------- preview + recorder ----------
  const canvas = useRef<HTMLCanvasElement>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const actx = useRef<{ ac: AudioContext; dest: MediaStreamAudioDestinationNode } | null>(null);
  const run = useRef<{ raf: number; t0: number; rec?: MediaRecorder } | null>(null);
  const [playing, setPlaying] = useState<"" | "play" | "rec">("");
  const [video, setVideo] = useState<{ url: string; ext: string; blob: Blob; name: string; converting?: boolean; server?: string; share?: Blob | null; sharePrep?: boolean } | null>(null);
  const storyTicker = useMemo(() => {
    // LATEST = the newest real headlines from "2 · Story — live newsroom" (5–8), never the story being read
    const feed = liveItems.length ? liveItems.map((s: any) => ({ title: s.title, source: s.source_name, url: s.url || s.source_url })) : (heads.data?.items || []);
    const tw = (x: string) => new Set(String(x || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 3));
    const cur = [p.source?.title || "", p.pack?.title || "", p.pack?.banner || ""].map(tw);
    // the same event from another outlet counts as the same story ("Gondar anticipates pilgrims" vs "Gondar expects over two million")
    const COMMON = new Set(["over", "with", "from", "after", "into", "says", "said", "will", "that", "this", "more", "than", "about", "amid", "news", "report", "reports", "year", "years", "ethiopia", "ethiopian", "first", "new"]);
    const same = (title: string) => { const w = tw(title); if (!w.size) return false;
      return cur.some((c) => { let n = 0; w.forEach((x) => { if (c.has(x) && !COMMON.has(x)) n++; }); return n >= 2 || n / Math.min(w.size, c.size || 1) >= 0.34; }); };
    const ownSources = new Set((p.pack?.sources || []).map((x: any) => String(x.url || "")).filter(Boolean));
    const seen = new Set<string>();
    const latest = feed.filter((h: any) => h.title && h.title !== p.source?.title && !same(h.title) && !(h.url && ownSources.has(String(h.url))))
      .filter((h: any) => { const k = h.title.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
      .slice(0, 8).map((h: any) => (h.source ? `${h.source}: ${h.title}` : h.title));
    return latest.length ? latest : ["Mizan Media Global — verified news, every day"];
  }, [p.pack, heads.data, liveItems, p.source]);
  // Creative Viral Director (English): the same plan / drawing as the Amharic page; the sign-off counts as the closing beat
  // quote cards: the speaker's name, else the story's source, is always shown under the line
  const credit = p.pack?.sources?.[0]?.name || p.source?.source || "Mizan Media Global";
  const vData = useMemo(() => ({ viral: p.viral ? { ...p.viral, credit } : p.viral, segments: segs.map((s) => ({ start: s.start, end: s.end, kind: s.kind === "signoff" ? "cta" : s.kind, text: s.text, words: s.words?.map((w) => [w[0], w[1]] as [number, number]) })), style: { accent: GOLD } }), [p.viral, segs, credit]);
  const vAssets = useViralAssets(vData);
  const live = useRef({ rig, bgImg, logo, a, pack: p.pack, segs, dur, framing, photoScene, fallbackPhoto, evidence: p.evidence, seat: bd.seat, tags: tagsFor(cat), ticker: [] as string[], locked: LOCK, vData });
  live.current = { rig, bgImg, logo, a, pack: p.pack, segs, dur, framing, photoScene, fallbackPhoto, evidence: p.evidence, seat: bd.seat, tags: tagsFor(cat), ticker: storyTicker, locked: LOCK, vData };
  const tickerItems = useMemo(() => (heads.data?.items || []).slice(0, 8).map((h: any) => h.title), [heads.data]);

  const paint = (t: number, isPlaying: boolean, target?: HTMLCanvasElement) => {
    const c = (target || canvas.current)?.getContext("2d"); if (!c) return;
    const L = live.current;
    c.setTransform(L.locked ? LSC : 1, 0, 0, L.locked ? LSC : 1, 0, 0);
    const motion = { t, amp: isPlaying ? ampAt(env.current, t) : 0, live: isPlaying };
    const hookEnd = Math.max(3, L.segs.find((s) => s.kind === "hook")?.end ?? 3);
    const vOn = viralOn(L.vData); // with a plan, the beats decide every picture (no old cutaways / key-point cards)
    const ca = vOn ? null : cutawayAt(t, L), kc = vOn ? null : keyCardAt(t, L);
    // full studio in view; the camera only drifts in very slowly (no cuts, no jumps)
    const zoom = L.locked ? 0 : L.seat ? (isPlaying && L.dur ? 0.07 * smoothstep(t / L.dur) : 0) : (() => { let z = cameraZoom(t, L.dur, ZOOM_OF[L.framing] ?? 0.5, isPlaying, hookEnd); if (ca?.mode === "box" && t >= hookEnd) z = Math.min(z, 0.55); return z; })();
    const stage = (ctx: CanvasRenderingContext2D) => {
      const av = avatarVid.current;
      if (av && av.readyState >= 2) { drawVideoScene(ctx, av, zoom); return; }
      const sv = studioVid.current;
      if (L.locked && sv && sv.readyState >= 2) { drawLockedStudio(ctx, L.rig, sv, motion); return; }
      if (L.rig) { if (L.photoScene) drawPhotoScene(ctx, L.rig, zoom, motion); else (L.seat && L.bgImg ? drawDeskStudio(ctx, L.rig, L.bgImg, L.seat, zoom, motion) : drawBackdropScene(ctx, L.rig, L.bgImg, L.logo, zoom, motion)); return; }
      ctx.fillStyle = "#050b16"; ctx.fillRect(0, 0, W, H);
      if (!L.photoScene && L.bgImg) { const b = L.bgImg, s = Math.max(W / b.width, H / b.height); ctx.drawImage(b, (W - b.width * s) / 2, (H - b.height * s) / 2, b.width * s, b.height * s); return; }
      const ph = L.fallbackPhoto; if (ph) { const s = W / ph.width; ctx.drawImage(ph, 0, 165, W, ph.height * s); }
    };
    let cutaway: Cutaway | null = null;
    if (ca) { const e = L.evidence[ca.i], el = evEls.current.get(e.id); if (el) cutaway = { el, alpha: ca.alpha, z: 1 + 0.08 * (ca.local / ca.len), pan: (ca.i % 2 ? -1 : 1) * (ca.local / ca.len - 0.5), note: e.note, kind: e.kind, mode: ca.mode, illus: mediaLabelOf(e, "original") === "illustration" }; }
    const vo = { W, H, t, total: L.dur, d: L.vData, SC: L.locked ? LSC : 1, A: vAssets.current, FONT, playing: isPlaying, exporting: !!target };
    drawFrame(c, { t, dur: L.dur, logo: L.logo, a: L.a, pack: L.pack, segs: L.segs, ticker: L.ticker, playing: isPlaying, stage, cutaway, keyCard: kc, tags: L.tags, locked: L.locked,
      ...(vOn ? { viralStage: (x: CanvasRenderingContext2D) => { drawViralStage(x, vo); }, viralTop: (x: CanvasRenderingContext2D) => drawViralTop(x, { ...vo, safeTop: 40 }) } : {}) });
  };
  /** keeps the evidence clips and the AI video in step with the voice */
  function syncMedia(t: number, isPlaying: boolean) {
    const L = live.current, ca = isPlaying ? cutawayAt(t, L) : null;
    L.evidence.forEach((e, i) => {
      const el = evEls.current.get(e.id); if (!(el instanceof HTMLVideoElement)) return;
      if (ca && ca.i === i) { if (el.paused) { try { el.currentTime = Math.max(0, ca.local) % (el.duration || 1e9); } catch { /* not ready */ } void el.play().catch(() => {}); } }
      else if (!el.paused) el.pause();
    });
    const sv = studioVid.current; // the studio film loops on its own while the preview plays
    if (sv) { if (isPlaying) { if (sv.paused) void sv.play().catch(() => {}); } else if (!sv.paused) { sv.pause(); try { sv.currentTime = 0; } catch { /* not ready */ } } }
    const av = avatarVid.current;
    if (av) {
      if (isPlaying) { if (Math.abs(av.currentTime - t) > 0.25) try { av.currentTime = t; } catch { /* not ready */ } if (av.paused) void av.play().catch(() => {}); }
      else if (!av.paused) av.pause();
    }
  }
  useEffect(() => { if (!playing) paint(0, false); }, [fontOk, rig, bgImg, logo, a, p.pack, segs, playing, tickerItems, framing, photoScene, fallbackPhoto, p.evidence, avatarOn]);

  /** Preview plays through a plain <audio>; export uses its own element routed into the recorder (so a suspended
   *  AudioContext can never silence the preview). */
  const recAudio = useRef<HTMLAudioElement | null>(null);
  function audioFor(url: string, record: boolean) {
    const src = media(url);
    if (!record) {
      if (!audio.current) { audio.current = new Audio(); audio.current.preload = "auto"; }
      if (audio.current.src !== new URL(src, location.href).href) audio.current.src = src;
      return audio.current;
    }
    if (!recAudio.current) { const el = new Audio(); el.crossOrigin = "anonymous"; el.preload = "auto"; recAudio.current = el; }
    const el = recAudio.current;
    if (el.src !== new URL(src, location.href).href) el.src = src;
    if (!actx.current) {
      const ac = new AudioContext(); const node = ac.createMediaElementSource(el); const dest = ac.createMediaStreamDestination();
      node.connect(ac.destination); node.connect(dest); actx.current = { ac, dest };
    }
    return el;
  }
  function stop() {
    cancelExport.current = true;
    const r = run.current; if (!r) return;
    cancelAnimationFrame(r.raf); audio.current?.pause(); recAudio.current?.pause(); sfxEl.current?.pause(); syncMedia(0, false);
    if (r.rec && r.rec.state !== "inactive") r.rec.stop();
    run.current = null; setPlaying(""); paint(0, false);
  }
  async function start(record: boolean) {
    if (!p.pack) return;
    // no voice yet (or the script/anchor changed): make it first, then play with sound
    let url = voiceFresh ? p.audioUrl : "";
    if (!url) { const v = await makeVoice(); if (!v) return; url = v.url; }
    const el = audioFor(url, record);
    if (record) await actx.current?.ac.resume().catch(() => {});
    if (!env.current) env.current = await voiceEnvelope(media(url));
    await new Promise<void>((ok) => { if (el.readyState >= 2) return ok(); const t = setTimeout(ok, 4000); el.addEventListener("canplay", () => { clearTimeout(t); ok(); }, { once: true }); el.load(); });
    let rec: MediaRecorder | undefined;
    if (record && canvas.current) {
      const vs = canvas.current.captureStream(30);
      const tracks = [...vs.getVideoTracks(), ...(actx.current ? actx.current.dest.stream.getAudioTracks() : [])];
      const type = ["video/mp4;codecs=avc1,mp4a", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find((m) => (window as any).MediaRecorder?.isTypeSupported?.(m)) || "";
      rec = new MediaRecorder(new MediaStream(tracks), type ? { mimeType: type, videoBitsPerSecond: 6_000_000 } : undefined);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = () => {
        const mt = (rec!.mimeType || type || "video/webm").split(";")[0];
        const blob = new Blob(chunks, { type: mt });
        const ext = mt.includes("mp4") ? "mp4" : "webm";
        setVideo((old) => { if (old) URL.revokeObjectURL(old.url); return { url: URL.createObjectURL(blob), ext, blob, name: `mizan-media-global.${ext}`, converting: true }; });
        void finishVideo(blob, mt);
      };
      rec.start(1000);
    }
    // Viral Director sounds in the preview: rendered once (offline) and played as a second track beside the voice —
    // no live AudioContext is opened during playback (on Android that can take the voice's audio focus and stop the preview)
    sfxEl.current?.pause(); sfxEl.current = null;
    if (!record && viralOn(live.current.vData) && live.current.vData.viral?.sfx) {
      try { const bed = await sfxBed(live.current.vData.viral, live.current.dur, null); if (bed) { const a2 = new Audio(URL.createObjectURL(bed)); a2.preload = "auto"; sfxEl.current = a2; } } catch { /* sounds are optional */ }
    }
    el.currentTime = 0;
    try { await el.play(); } catch (e: any) { toast({ title: "Tap Preview again to start the sound", description: String(e?.message || e) }); }
    const t0 = performance.now();
    const fx = sfxEl.current; if (fx) { try { fx.currentTime = el.currentTime; void fx.play().catch(() => {}); } catch { /* ignore */ } }
    const loop = () => {
      const t = el.currentTime;
      if (fx && !fx.paused && Math.abs(fx.currentTime - t) > 0.3) { try { fx.currentTime = t; } catch { /* ignore */ } }
      const end = el.ended || (performance.now() - t0 > (live.current.dur + 8) * 1000);
      syncMedia(t, true);
      paint(t, true);
      if (end) { stop(); return; }
      run.current!.raf = requestAnimationFrame(loop);
    };
    run.current = { raf: requestAnimationFrame(loop), t0, rec };
    setPlaying(record ? "rec" : "play");
  }
  const sfxEl = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => stop(), []);
  // Preview: Mizan intro → news → Mizan outro (export already gets the same clip from the server)
  const bumper = useBumper();
  const bSession = useRef(false), bWas = useRef("");
  async function previewWithBumpers() {
    if (!(await bumper.show())) return;
    bSession.current = true;
    await start(false);
  }
  useEffect(() => {
    if (playing === "play") { bWas.current = "play"; return; }
    if (bWas.current === "play" && bSession.current) { bSession.current = false; void bumper.show(); }
    bWas.current = playing;
  }, [playing]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- fast export: frames are drawn and encoded as fast as the phone can (no real-time recording) ----------
  const [exportPct, setExportPct] = useState<number | null>(null);
  const [exportStage, setExportStage] = useState("");
  // export progress for the floating bar on other pages; leaving the page pauses a plain preview, never an export
  useEffect(() => {
    reportExport("en", exportPct !== null ? { pct: exportPct, label: exportStage || "Exporting" } : playing === "rec" ? { pct: null, label: "Recording" } : null);
  }, [exportPct, exportStage, playing]);
  useOnPageHidden("en", () => { if (exportPct === null && playing === "play") { bSession.current = false; stop(); } if (exportPct === null && playing !== "rec" && bumper.on) { bSession.current = false; bumper.cancel(); } });
  // ---- Editorial Proof & Source Archive (built in the browser; nothing extra stored on the server)
  const [exportedAt, setExportedAt] = useState<Date | null>(null);
  const [proofCopied, setProofCopied] = useState(false);
  useEffect(() => { if (video?.url) setExportedAt(new Date()); }, [video?.url]);
  useEffect(() => { setExportedAt(null); }, [p.pack?.title, p.pack?.proof?.storyId]);
  function proofDoc() {
    if (!p.pack) return null;
    const at = exportedAt || new Date();
    const inp = {
      headline: p.pack.title, banner: p.pack.banner, anchor: `${a.name} — ${anchorTitleLine(a)}`,
      voice: a.voice.replace(/^en-US-|Neural$/g, "").replace("Multilingual", " (natural)"),
      durationSec: voiceFresh ? p.duration : dur, script: spokenText(p.pack, a),
      postTemplate: `${p.pack.title}\n\n${p.pack.caption}\n\n${p.pack.hashtags.filter(Boolean).join(" ")}`.trim(),
      exportedAt: at, exported: !!exportedAt, proof: p.pack.proof || null, brand: GLOBAL_BRAND,
    };
    return { ...buildProof(inp), filename: proofFilename(inp) };
  }
  async function copyProofDoc() {
    const d = proofDoc(); if (!d) return;
    if (await copyProof(d.html, d.text)) { setProofCopied(true); setTimeout(() => setProofCopied(false), 2500); toast({ title: t("Copied ✓", "ተቀድቷል ✓"), description: "Paste into a Google Doc — headings and source links are kept." }); }
    else toast({ title: "Could not copy", description: "Use “Download Proof (.doc)” instead.", variant: "destructive" });
  }
  function downloadProofDoc() { const d = proofDoc(); if (d) { downloadProof(d.docx, d.filename); toast({ title: t("Proof downloaded", "ማረጋገጫው ወርዷል"), description: d.filename }); } }
  const cancelExport = useRef(false);
  async function pickCodec() {
    const VE = (window as any).VideoEncoder; if (!VE) return null;
    for (const codec of ["avc1.4d0028", "avc1.42001f", "avc1.640028", "avc1.42002a"]) {
      const cfg = LOCK ? { codec, width: W * LSC, height: H * LSC, bitrate: 6_000_000, framerate: 30, avc: { format: "avc" as const } } : { codec, width: W, height: H, bitrate: 3_500_000, framerate: 30, avc: { format: "avc" as const } };
      try { if ((await VE.isConfigSupported(cfg)).supported) return cfg; } catch { /* try next */ }
    }
    return null;
  }
  /** seek the evidence clips / AI video to the exact frame time */
  async function seekMedia(t: number) {
    const L = live.current, ca = cutawayAt(t, L), waits: Promise<void>[] = [];
    const seek = (v: HTMLVideoElement, to: number) => { if (!v.duration && v.readyState < 1) return; const tt = v.duration ? to % v.duration : to; if (Math.abs(v.currentTime - tt) < 0.02) return; waits.push(new Promise<void>((ok) => { const done = () => ok(); v.addEventListener("seeked", done, { once: true }); setTimeout(done, 1500); v.currentTime = tt; })); };
    if (ca) { const el = evEls.current.get(L.evidence[ca.i].id); if (el instanceof HTMLVideoElement) { el.pause(); seek(el, Math.max(0, ca.local)); } }
    const av = avatarVid.current; if (av) { av.pause(); seek(av, t); }
    const vv = viralVideoAt(L.vData, t, vAssets.current); if (vv) { vv.el.pause(); seek(vv.el, vv.local); }
    const sv = studioVid.current; // studio film: seek to the film frame of this moment (only when it changes)
    if (sv && L.locked) { sv.pause(); const fr = Math.floor((t % STUDIO_VIDEO.dur) * STUDIO_VIDEO.fps); seek(sv, (fr + 0.5) / STUDIO_VIDEO.fps); }
    await Promise.all(waits);
  }
  async function exportFast(): Promise<boolean> {
    const cfg = await pickCodec(); if (!cfg || !canvas.current) return false;
    const off = document.createElement("canvas"); off.width = cfg.width; off.height = cfg.height; // frames are drawn here, not on the preview
    let url = voiceFresh ? p.audioUrl : "";
    if (!url) { const v = await makeVoice(); if (!v) return true; url = v.url; }
    if (!env.current) env.current = await voiceEnvelope(media(url));
    const total = live.current.dur; if (!total) return false;
    setExportPct(0); setExportStage(t("Preparing…", "በመዘጋጀት ላይ…")); setPlaying("rec"); cancelExport.current = false;
    // only the news part is rendered here; the server joins the ready-made Mizan intro/outro by stream copy (no re-encode)
    try {
      const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: "avc", width: cfg.width, height: cfg.height, frameRate: 30 }, fastStart: "in-memory" });
      let err: any = null;
      const enc = new (window as any).VideoEncoder({ output: (chunk: any, meta: any) => muxer.addVideoChunk(chunk, meta), error: (e: any) => { err = e; } });
      enc.configure(cfg);
      const fps = 30, frames = Math.ceil(total * fps);
      setExportStage("");
      for (let i = 0; i < frames; i++) {
        if (cancelExport.current) throw new Error("cancelled");
        if (err) throw err;
        const t = i / fps;
        await seekMedia(t);
        paint(t, true, off);
        const fr = new VideoFrame(off, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
        enc.encode(fr, { keyFrame: i % 60 === 0 }); fr.close();
        while (enc.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 4));
        if (i % 15 === 0) { setExportPct(Math.round((i / frames) * 90)); await new Promise((r) => setTimeout(r, 0)); }
      }
      await enc.flush(); enc.close(); muxer.finalize();
      const silent = new Blob([muxer.target.buffer], { type: "video/mp4" });
      setExportPct(90);
      let j: any = null;
      // Viral Director: the whoosh / pulse bed is mixed with the voice on the server; a seamless loop gets no intro/outro
      const vv = live.current.vData.viral, vOn = viralOn(live.current.vData);
      let sfxQ = "";
      if (vOn) {
        try { const bed = await sfxBed(vv, total, null);
          if (bed) { const r = await fetch(`${API_BASE}/api/upload?ext=wav`, { method: "POST", headers: { "Content-Type": "audio/wav", ...authHeaders() }, body: bed }); if (r.ok) { const u = (await r.json()).url; if (u) sfxQ = `&sfx=${encodeURIComponent(u)}`; } } } catch { /* sounds are optional */ }
      }
      const joinQ = vOn && vv?.loop ? "&nobump=1" : "&join=1";
      for (let attempt = 1; attempt <= 2 && !j?.converted; attempt++) { // one automatic retry before giving up on the fast path
        try {
          j = await uploadFinish(`${API_BASE}/api/global/finish?audio=${encodeURIComponent(url)}${joinQ}${sfxQ}`, silent, (f) => { setExportPct(90 + Math.round(f * 6)); setExportStage(`${t("Uploading", "በመላክ ላይ")} ${Math.round(f * 100)}% (${(silent.size / 1048576).toFixed(0)} MB)`); });
        } catch (e) { if (attempt === 2) throw e; setExportStage(t("Retrying…", "እንደገና በመሞከር ላይ…")); await new Promise((r) => setTimeout(r, 2000)); }
      }
      if (!j?.converted) throw new Error(j?.message || "Could not add the voice");
      setExportPct(98); setExportStage(t("Downloading the finished MP4…", "የተጠናቀቀውን MP4 በማውረድ ላይ…"));
      const blob = new Blob([await (await fetch(media(j.url))).blob()], { type: "video/mp4" });
      setVideo((old) => { if (old) URL.revokeObjectURL(old.url); return { url: URL.createObjectURL(blob), ext: "mp4", blob, name: "mizan-media-global.mp4", server: j.url }; });
      toast({ title: t("Video ready ✅", "ቪዲዮው ዝግጁ ነው ✅"), description: "MP4 with sound — share it or download it below." });
      void prepareShare(blob, j.url);
    } catch (e: any) {
      if (String(e?.message) !== "cancelled") toast({ title: t("Fast export failed — recording in real time instead", "ፈጣን Export አልተሳካም — በቀጥታ እየተቀረጸ ነው"), description: String(e?.message || e).slice(0, 140) });
      if (String(e?.message) !== "cancelled") { setExportPct(null); setPlaying(""); paint(0, false); await start(true); return true; }
    } finally { setExportPct(null); setExportStage(""); setPlaying((x) => (x === "rec" && !run.current ? "" : x)); paint(0, false); }
    return true;
  }
  /** POST the silent MP4 with upload progress (fetch has none), then return the server's JSON. */
  function uploadFinish(u: string, body: Blob, onProgress: (f: number) => void): Promise<any> {
    return new Promise((ok, fail) => {
      const x = new XMLHttpRequest(); x.open("POST", u); x.setRequestHeader("Content-Type", "video/mp4"); if (cgTok) x.setRequestHeader("x-compliance", cgTok);
      x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
      x.upload.onload = () => setExportStage(t("Adding the voice…", "ድምፁ እየተጨመረ…"));
      x.onload = () => { try { const j = JSON.parse(x.responseText); if (x.status >= 400) fail(new Error(j.message || `HTTP ${x.status}`)); else ok(j); } catch { fail(new Error(`HTTP ${x.status}`)); } };
      x.onerror = () => fail(new Error("Upload failed — check the connection"));
      x.send(body);
    });
  }
  /** Export: fast encoder where the phone supports it (most Android Chrome), otherwise real-time recording. */
  async function exportVideo() {
    const og = originalityOk(p, "en");
    if (!og.ok) { toast({ title: "Originality Gate", description: og.why, variant: "destructive" }); return; }
    if (!cgTok) { toast({ title: t("Blocked by the TikTok Compliance Gate", "በTikTok የሕግ ፍተሻ ታግዷል"), description: t("Run the 22-rule check below and fix every failing rule first.", "ከታች ያለውን የ22 ሕጎች ፍተሻ አስኪደው ያልተሳኩትን ያስተካክሉ።"), variant: "destructive" }); return; }
    if (!(await exportFast())) await start(true);
  }

  /** Recorder output → server MP4 (H.264 + AAC), the format every platform accepts; keeps the phone file if that fails. */
  async function finishVideo(raw: Blob, mt: string) {
    try {
      const r = await fetch(`${API_BASE}/api/global/finish`, { method: "POST", headers: { "Content-Type": mt, ...(cgTok ? { "x-compliance": cgTok } : {}) }, body: raw });
      const j = await r.json();
      if (r.status === 403) { setVideo(null); toast({ title: t("Blocked by the TikTok Compliance Gate", "በTikTok የሕግ ፍተሻ ታግዷል"), description: j.message, variant: "destructive" }); return; }
      if (!r.ok || !j.converted) throw new Error(j.message || "conversion failed");
      const mp4 = await (await fetch(media(j.url))).blob();
      const blob = new Blob([mp4], { type: "video/mp4" });
      setVideo((old) => { if (old) URL.revokeObjectURL(old.url); return { url: URL.createObjectURL(blob), ext: "mp4", blob, name: "mizan-media-global.mp4", server: j.url }; });
      toast({ title: t("Video ready ✅", "ቪዲዮው ዝግጁ ነው ✅"), description: "MP4 with sound — share it or download it below." });
      void prepareShare(blob, j.url);
    } catch {
      setVideo((v) => (v ? { ...v, converting: false } : v));
      toast({ title: t("Video ready ✅", "ቪዲዮው ዝግጁ ነው ✅"), description: "Saved as recorded on this phone — share it or download it below." });
      void prepareShare(raw, "");
    }
  }
  /** Android's share sheet refuses files over ~50 MB, so a lighter copy (same picture, smaller file) is made for sharing.
   *  Download always gives the full-quality file. */
  const SHARE_MAX = 45 * 1024 * 1024;
  async function prepareShare(blob: Blob, server: string) {
    if (blob.size <= SHARE_MAX) { setVideo((v) => (v ? { ...v, share: blob, sharePrep: false } : v)); return; }
    setVideo((v) => (v ? { ...v, sharePrep: true } : v));
    try {
      const r = await fetch(`${API_BASE}/api/global/sharecopy${server ? `?name=${encodeURIComponent(server)}` : ""}`, server ? { method: "POST" } : { method: "POST", headers: { "Content-Type": blob.type || "video/webm" }, body: blob });
      const j = await r.json(); if (!r.ok) throw new Error(j.message);
      const small = new Blob([await (await fetch(media(j.url))).blob()], { type: "video/mp4" });
      setVideo((v) => (v ? { ...v, share: small, sharePrep: false } : v));
    } catch { setVideo((v) => (v ? { ...v, share: null, sharePrep: false } : v)); }
  }
  const post = p.pack ? `${p.pack.title}\n\n${p.pack.caption}\n\n${p.pack.hashtags.filter(Boolean).join(" ")}` : "";
  const postCaption = p.pack ? `${p.pack.caption}\n\n${p.pack.hashtags.filter(Boolean).join(" ")}`.trim() : "";
  // the File is made before the tap, so the share sheet opens inside the tap itself (no lost permission)
  const shareFile = useMemo(() => (video && !video.converting && video.share ? new File([video.share], video.name.replace(/\.webm$/, ".mp4"), { type: video.share.type || "video/mp4" }) : null), [video]);
  const shareVideo = () => {
    if (!video) return;
    shareGlobalVideo(shareFile, video.url, video.name, postCaption).then((r) => toast({ title: r.ok ? "Share" : r.fallback ? "Saved for posting" : "Sharing cancelled", description: r.message }));
  };
  const [copied, setCopied] = useState(false);
  const copyPost = async () => { try { await navigator.clipboard.writeText(post); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked */ } };
  const chip = (on: boolean) => `rounded-full border px-3 py-1 text-xs ${on ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-secondary"}`;

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-5" lang="en" data-testid="page-global">
      <div className="flex justify-end">
        <div className="inline-flex overflow-hidden rounded-full border border-border text-xs" data-testid="toggle-global-lang">
          <button type="button" onClick={() => pickUi("am")} className={`px-3 py-1 ${ui === "am" ? "bg-primary text-primary-foreground" : ""}`} aria-pressed={ui === "am"} data-testid="button-global-ui-am">አማርኛ</button>
          <button type="button" onClick={() => pickUi("en")} className={`px-3 py-1 ${ui === "en" ? "bg-primary text-primary-foreground" : ""}`} aria-pressed={ui === "en"} data-testid="button-global-ui-en">English</button>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <img src={LOGO} alt="Mizan Media" className="h-12 w-12 rounded-full" />
        <div><h1 className="text-xl font-bold">{GLOBAL_BRAND}</h1><p className="text-sm text-muted-foreground">{t("English news for US & global audiences · TikTok · YouTube · Instagram · Facebook", "ለአሜሪካና ለዓለም ተመልካቾች የእንግሊዝኛ ዜና · TikTok · YouTube · Instagram · Facebook")}</p></div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <div className="space-y-5">
          {/* 1. Anchor + studio */}
          <section className="rounded-xl border border-border bg-card p-4 space-y-3">
            <h2 className="font-semibold">{t("1 · News anchor & studio", "1 · የዜና አቅራቢና ስቱዲዮ")}</h2>
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
              {GLOBAL_ANCHORS.map((x) => (
                <button key={x.id} type="button" onClick={() => up({ anchorId: x.id })} className={`overflow-hidden rounded-lg border-2 text-left ${x.id === a.id ? "border-primary" : "border-transparent"}`} data-testid={`button-global-anchor-${x.id}`}>
                  <img src={x.thumb} alt={x.name} className="aspect-[4/5] w-full object-cover" />
                  <div className={`px-1 py-1 text-center text-[11px] font-semibold leading-tight ${x.id === a.id ? "bg-primary text-primary-foreground" : "bg-secondary"}`}>{x.name}</div>
                </button>
              ))}
            </div>
            <p className="text-sm"><b>{a.name}</b> — {anchorTitleLine(a)} <span className="text-xs text-muted-foreground">· {t("voice", "ድምፅ")}: {a.voice.replace(/^en-US-|Neural$/g, "").replace("Multilingual", " (natural)")}</span></p>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium">{t("Anchor motion:", "የአቅራቢው እንቅስቃሴ:")}</span>
              <button type="button" onClick={() => up({ motion: "live" })} className={chip(p.motion !== "hedra")} data-testid="button-global-motion-live">{t("Natural animation (free)", "ተፈጥሯዊ እንቅስቃሴ (ነጻ)")}</button>
              <button type="button" onClick={() => up({ motion: "hedra" })} className={chip(p.motion === "hedra")} data-testid="button-global-motion-hedra">{t("AI talking video (Hedra)", "AI የሚናገር ቪዲዮ (Hedra)")}</button>
            </div>
            {p.motion === "hedra" && (
              <div className="rounded-lg bg-secondary/60 p-2 text-xs space-y-1.5">
                {!avatarStatus.data?.enabled ? <p>{t("Needs a Hedra API key (paid per second): add", "የHedra API ቁልፍ ያስፈልጋል (በሰከንድ የሚከፈል)፦ Railway → Variables ውስጥ")} <b>HEDRA_API_KEY</b> {t("in Railway → Variables. Until then the free natural animation is used.", "ያስገቡ። እስከዚያ ነጻው ተፈጥሯዊ እንቅስቃሴ ይሠራል።")}</p>
                  : avatarOn ? <p>{t("✅ AI talking video ready for this voice.", "✅ ለዚህ ድምፅ AI የሚናገር ቪዲዮ ዝግጁ ነው።")}</p>
                  : <div className="flex items-center gap-2"><Button size="sm" onClick={makeAvatar} disabled={!!avatarJob || !voiceFresh} data-testid="button-global-avatar">{avatarJob ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />} {avatarJob ? `${t("Making…", "እየተሠራ…")} ${Math.round(avatarJob.progress * 100)}%` : t("Make AI talking video", "AI የሚናገር ቪዲዮ ሥራ")}</Button>{!voiceFresh && <span className="text-muted-foreground">{t("Create the voice first.", "መጀመሪያ ድምፅ ይፍጠሩ።")}</span>}</div>}
              </div>
            )}
          </section>

          {/* 2. Story */}
          <section className="rounded-xl border border-border bg-card p-4 space-y-3">
            <h2 className="font-semibold">{t("2 · Story — live newsroom", "2 · ዜና — ቀጥታ የዜና ክፍል")}</h2>
            <NewsroomPanel lang={ui} cat={cat} onCat={(c) => up({ category: c })} busy={!!busy} onWrite={writeStory} onItems={setLiveItems}
              fallback={{ items: heads.data?.items || [], loading: heads.isLoading, refetch: () => heads.refetch(), onPick: (h) => generate(h) }} />
            <div className="flex flex-wrap gap-2">
              <Input value={p.topic} onChange={(e) => up({ topic: e.target.value, source: null })} placeholder={t("Or type your own story in English…", "ወይም የራስዎን ዜና በእንግሊዝኛ ይጻፉ…")} className="min-w-[200px] flex-1" data-testid="input-global-topic" />
              <select value={p.seconds} onChange={(e) => up({ seconds: Number(e.target.value) })} className="rounded-md border border-border bg-background px-2 text-sm" data-testid="select-global-length">
                {GLOBAL_LENGTHS.map((s) => <option key={s} value={s}>{lengthLabel(s)}</option>)}
              </select>
              <Button onClick={() => generate()} disabled={!!busy} data-testid="button-global-generate">{busy === "pack" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} {t("Write", "ጻፍ")}</Button>
            </div>
          </section>

          {/* 2b. Text to video */}
          <section className="rounded-xl border border-border bg-card p-4 space-y-3">
            <h2 className="font-semibold">{t("Text to video — your own script", "ጽሑፍ ወደ ቪዲዮ — የራስዎ ስክሪፕት")}</h2>
            <p className="text-xs text-muted-foreground">{t(`Paste or write the full news script. Your words are kept: the first sentence becomes the hook, the rest is read by ${a.name}.`, `ሙሉውን የዜና ስክሪፕት (በእንግሊዝኛ) ይለጥፉ ወይም ይጻፉ። ቃላትዎ አይቀየሩም፤ የመጀመሪያው ዓረፍተ ነገር መክፈቻ ይሆናል፣ የቀረውን ${a.name} ያነባል።`)}</p>
            <Textarea value={p.myScript} onChange={(e) => up({ myScript: e.target.value })} placeholder={t("Type or paste your English news script here…", "የእንግሊዝኛ ዜና ስክሪፕትዎን እዚህ ይጻፉ ወይም ይለጥፉ…")} className="min-h-[340px] w-full text-base leading-relaxed" data-testid="input-global-myscript" />
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">{p.myScript.trim() ? `${p.myScript.trim().split(/\s+/).length} ${t("words", "ቃላት")} · ≈ ${fmtSec(p.myScript.trim().split(/\s+/).length / 2.4)}` : ""}</span>
              <Button onClick={fromMyScript} disabled={!!busy} data-testid="button-global-fromscript">{busy === "script" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />} {t("Make video from my script", "ከስክሪፕቴ ቪዲዮ ሥራ")}</Button>
            </div>
          </section>

          {/* 2c. Evidence */}
          <ViralDirectorPanel host={{ viral: p.viral, segments: vData.segments, duration: dur, audioUrl: voiceFresh ? p.audioUrl : "", title: p.pack?.title || p.topic, scriptText: p.pack ? spokenText(p.pack, a) : "", lang: "en" }}
            onViral={(viral) => setP((x) => ({ ...x, viral }))} upload={async (f: File) => { const r = await fetch(`${API_BASE}/api/upload?ext=${(f.name.split(".").pop() || "bin").toLowerCase()}`, { method: "POST", headers: { "Content-Type": f.type || "application/octet-stream", ...authHeaders() }, body: f }); if (!r.ok) throw new Error(`Upload failed (${r.status})`); return r.json(); }}
            projects={[]} pid={null} />
          {labelPrompt.el}
          <section className="rounded-xl border border-border bg-card p-4 space-y-3" data-testid="panel-global-evidence">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">{t("Supporting photos & video (evidence / B-roll)", "ደጋፊ ፎቶና ቪዲዮ (ማስረጃ / B-roll)")}</h2>
              <Button size="sm" variant="secondary" onClick={() => fileIn.current?.click()} disabled={!!busy} data-testid="button-global-upload">{busy === "upload" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} {t("Add", "ጨምር")}</Button>
              <input ref={fileIn} type="file" accept="image/*,video/*" multiple className="hidden" onChange={(e) => addEvidence(e.target.files)} data-testid="input-global-files" />
            </div>
            <p className="text-xs text-muted-foreground">{t("Shown full screen during the report, in this order, with a “SOURCE” credit. Only use media you have the right to use.", "በዘገባው ወቅት በሙሉ ስክሪን፣ በዚህ ቅደም ተከተል፣ ከ“SOURCE” ምንጭ ጋር ይታያሉ። መብት ያለዎትን ሚዲያ ብቻ ይጠቀሙ።")}</p>
            {p.evidence.map((e, i) => (
              <div key={e.id} className="flex gap-2 rounded-lg border border-border p-2">
                <div className="relative h-20 w-14 shrink-0 overflow-hidden rounded bg-black">
                  {e.kind === "video" ? <video src={media(e.url)} muted playsInline className="h-full w-full object-cover" /> : <img src={media(e.url)} alt="" className="h-full w-full object-cover" />}
                  <span className="absolute bottom-0 left-0 rounded-tr bg-black/70 p-0.5 text-white">{e.kind === "video" ? <Film className="h-3 w-3" /> : <ImageIcon className="h-3 w-3" />}</span>
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <Input value={e.desc} onChange={(x) => editEv(e.id, { desc: x.target.value })} placeholder={t("What it shows (e.g. Protesters outside the embassy)", "ምን ያሳያል (ለምሳሌ፡ Protesters outside the embassy)")} className="h-8 text-xs" />
                  <Input value={e.note} onChange={(x) => editEv(e.id, { note: x.target.value })} placeholder={t("Source (e.g. Reuters, City Police)", "ምንጭ (ለምሳሌ፡ Reuters, City Police)")} className="h-8 text-xs" />
                  <MediaLabelToggle lang="en" value={mediaLabelOf(e, "original")} onChange={(m) => editEv(e.id, { mediaLabel: m })} testId={`toggle-global-ev-label-${i}`} />
                </div>
                <div className="flex flex-col gap-1">
                  <button type="button" onClick={() => moveEv(e.id, -1)} disabled={i === 0} className="rounded border border-border px-1 text-xs disabled:opacity-30">↑</button>
                  <button type="button" onClick={() => moveEv(e.id, 1)} disabled={i === p.evidence.length - 1} className="rounded border border-border px-1 text-xs disabled:opacity-30">↓</button>
                  <button type="button" onClick={() => setP((x) => ({ ...x, evidence: x.evidence.filter((y) => y.id !== e.id) }))} className="rounded border border-border px-1 text-xs" data-testid={`button-global-ev-del-${i}`}><Trash2 className="h-3 w-3" /></button>
                </div>
              </div>
            ))}
          </section>

          {/* 3. Script + post */}
          {p.pack && (
            <section className="rounded-xl border border-border bg-card p-4 space-y-3">
              <h2 className="font-semibold">{t("3 · Script & post", "3 · ስክሪፕትና ፖስት")}</h2>
              {p.pack.summaryOnly && <p className="rounded-md border border-amber-500/50 bg-amber-500/15 p-2 text-xs font-medium text-amber-900 dark:text-amber-200" data-testid="notice-summary-only">{t("Summary-only source — verify details before publishing.", "የማጠቃለያ ምንጭ ብቻ — ከማተምዎ በፊት ዝርዝሩን ያረጋግጡ።")}</p>}
              {p.pack.grounded && !!p.pack.sources?.length && <p className="text-xs text-muted-foreground" data-testid="notice-grounded">{p.pack.read && <span className="font-medium text-foreground" data-testid="text-global-read">{p.pack.read.full ? t("Full article read", "ሙሉ ጽሑፍ ተነቧል") : t("Summary only", "ማጠቃለያ ብቻ")} · {p.pack.read.primaryWords + p.pack.read.corroboratingWords} {t("words from the source(s)", "ቃላት ከምንጮቹ")} → {t("script", "ስክሪፕት")} {p.pack.scriptWords} {t("words", "ቃላት")} (≈ {fmtSec(p.pack.estSeconds || 0)}) · </span>}{t("Written only from:", "የተጻፈው ከእነዚህ ምንጮች ብቻ ነው:")} {p.pack.sources.map((x, i) => <span key={i}>{i ? " · " : ""}<a href={x.url} target="_blank" rel="noopener noreferrer" className="text-sky-700 hover:underline dark:text-sky-300">{x.name} ↗</a></span>)}</p>}
              <label className="block text-xs font-medium">{t("3-second hook", "የ3 ሰከንድ መክፈቻ (hook)")}</label>
              <Input value={p.pack.hook} onChange={(e) => editPack({ hook: e.target.value })} data-testid="input-global-hook" />
              <label className="block text-xs font-medium">{t("Body (one sentence per line)", "ዋናው ክፍል (በአንድ መስመር አንድ ዓረፍተ ነገር)")}</label>
              <Textarea value={p.pack.body.join("\n")} onChange={(e) => editPack({ body: e.target.value.split("\n") })} className="min-h-[320px] text-base leading-relaxed" data-testid="input-global-body" />
              <label className="block text-xs font-medium">{t("Closing question (CTA)", "የመዝጊያ ጥያቄ (CTA)")}</label>
              <Input value={p.pack.cta} onChange={(e) => editPack({ cta: e.target.value })} data-testid="input-global-cta" />
              <div className="grid gap-3 sm:grid-cols-2">
                <div><label className="block text-xs font-medium">{t("BREAKING banner", "የሰበር ዜና ባነር (BREAKING)")}</label><Input value={p.pack.banner} onChange={(e) => editPack({ banner: e.target.value })} data-testid="input-global-banner" /></div>
                <div><label className="block text-xs font-medium">{t("Post title", "የፖስት ርዕስ")}</label><Input value={p.pack.title} onChange={(e) => editPack({ title: e.target.value })} data-testid="input-global-title" /></div>
              </div>
              <label className="block text-xs font-medium">{t("Caption", "መግለጫ (Caption)")}</label>
              <Textarea rows={4} value={p.pack.caption} onChange={(e) => editPack({ caption: e.target.value })} data-testid="input-global-caption" />
              <label className="block text-xs font-medium">{t("Hashtags (3–5)", "ሃሽታጎች (3–5)")}</label>
              <Input value={p.pack.hashtags.join(" ")} onChange={(e) => editPack({ hashtags: e.target.value.split(" ") })} data-testid="input-global-hashtags" />
              <p className="text-xs text-muted-foreground">{t(`Sign-off read at the end: “I'm ${a.name}, for ${GLOBAL_BRAND}.” Edited the script? Tap “Create voice” again.`, `በመጨረሻ የሚነበበው፦ “I'm ${a.name}, for ${GLOBAL_BRAND}.” ስክሪፕቱን ካስተካከሉ “ድምፅ ፍጠር”ን እንደገና ይጫኑ።`)}</p>
            </section>
          )}
        </div>

        {/* preview column */}
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-card p-3 space-y-3">
            <div className="relative mx-auto w-full max-w-[340px] overflow-hidden rounded-xl" style={{ aspectRatio: "9 / 16" }}>
              <canvas ref={canvas} width={LOCK ? W * LSC : W} height={LOCK ? H * LSC : H} className="block h-full w-full bg-black" data-testid="canvas-global-preview" />
              {bumper.el}
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="secondary" onClick={() => makeVoice()} disabled={!p.pack || !!busy || !!playing} data-testid="button-global-voice">{busy === "voice" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />} {busy === "voice" ? t("Creating voice…", "ድምፅ እየተፈጠረ…") : voiceFresh ? t("Voice ✓ (redo)", "ድምፅ ✓ (እንደገና)") : t("Create voice", "ድምፅ ፍጠር")}</Button>
              {playing || bumper.on ? <Button variant="destructive" onClick={() => { bSession.current = false; if (bumper.on) bumper.cancel(); else stop(); }} data-testid="button-global-stop"><Square className="h-4 w-4" /> {t("Stop", "አቁም")}</Button>
                : <Button variant="outline" onClick={previewWithBumpers} disabled={!p.pack || !!busy} data-testid="button-global-play"><Play className="h-4 w-4" /> {t("Preview", "ቅድመ እይታ")}</Button>}
              {exportPct !== null
                ? <Button variant="destructive" onClick={() => { cancelExport.current = true; }} data-testid="button-global-cancel-export"><Loader2 className="h-4 w-4 animate-spin" /> {exportStage || `${t("Exporting", "በመዘጋጀት ላይ")} ${exportPct}%`} · {t("Cancel", "ሰርዝ")}</Button>
                : <Button onClick={exportVideo} disabled={!p.pack || !!busy || !!playing || !cgTok} data-testid="button-global-render">{playing === "rec" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} {t("Export video", "ቪዲዮ አውጣ")}</Button>}
            </div>
            <ComplianceGate module="english_page" payload={cgPayload} onToken={setCgTok} aiLabeled={aiLabel} onAiLabeled={setAiLabel} autoFix={cgFix} />
            {voiceFresh && <p className="text-center text-xs text-muted-foreground">{t("Voice", "ድምፅ")}: {a.voice.replace(/^en-US-|Neural$/g, "").replace("Multilingual", " (natural)")} · {fmtSec(p.duration)}</p>}
            {exportPct !== null && <p className="text-center text-xs text-muted-foreground">{t("Fast export — usually much quicker than the video length. Keep this tab open.", "ፈጣን Export — ብዙውን ጊዜ ከቪዲዮው ርዝመት ያነሰ ጊዜ ይወስዳል። ይህን ገጽ ክፍት ያድርጉት።")}</p>}
            {playing === "rec" && exportPct === null && <p className="text-center text-xs text-muted-foreground">{t(`Recording in real time (${fmtSec(dur)}) — keep this tab open and the screen on.`, `በቀጥታ እየተቀረጸ ነው (${fmtSec(dur)}) — ገጹን ክፍት፣ ስክሪኑንም እንደበራ ያቆዩት።`)}</p>}
            {p.pack && (
              <div className={`space-y-2 rounded-lg border p-2.5 transition-colors ${video && exportedAt ? "border-amber-500/70 bg-amber-500/10 ring-2 ring-amber-400/60" : "border-border bg-secondary/40"}`} data-testid="panel-global-proof">
                <div className="flex items-center gap-1.5 text-xs font-semibold"><ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /> {t("Source Proof & Archive", "የምንጭ ማረጋገጫና ማህደር")}</div>
                <p className="text-[11px] text-muted-foreground">{ui === "am" ? (!p.pack.proof ? "ከዜና ክፍሉ ምንጭ ጋር አልተገናኘም (የራስዎ ርዕስ/ስክሪፕት) — ራስዎ ያረጋግጡ" : p.pack.proof.status === "full-article" ? "ሙሉ ጽሑፉ ተረጋግጧል" : "የማጠቃለያ ምንጭ ብቻ — ከማተምዎ በፊት ዝርዝሩን ያረጋግጡ") : statusLabel(p.pack.proof)}{p.pack.proof?.verifiedBy && p.pack.proof.verifiedBy > 1 ? (ui === "am" ? ` · በ${p.pack.proof.verifiedBy} ምንጮች የተረጋገጠ` : ` · Verified by ${p.pack.proof.verifiedBy} sources`) : ""}{video && exportedAt ? t(" · Video exported — save the proof now.", " · ቪዲዮው ወጥቷል — አሁን ማረጋገጫውን ያስቀምጡ።") : ""}</p>
                <div className="grid grid-cols-2 gap-2">
                  <Button size="sm" variant={video && exportedAt ? "default" : "outline"} onClick={copyProofDoc} data-testid="button-global-proof-copy">{proofCopied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {proofCopied ? t("Copied ✓", "ተቀድቷል ✓") : t("Copy for Google Docs", "ለGoogle Docs ቅዳ")}</Button>
                  <Button size="sm" variant="outline" onClick={downloadProofDoc} data-testid="button-global-proof-download"><FileText className="h-4 w-4" /> {t("Download Proof (.docx)", "ማረጋገጫ አውርድ (.docx)")}</Button>
                </div>
              </div>
            )}
            {p.pack && (
              <div className="flex justify-end" data-testid="panel-global-publish-site">
                <PublishToSite label={t("Publish to Website", "ወደ ድረ-ገጽ አትም")} make={() => ({
                  title: (p.pack!.title || "").trim(), summary: (p.pack!.hook || "").trim(),
                  body: [p.pack!.hook, ...p.pack!.body].map((x) => String(x || "").trim()).filter(Boolean).join("\n"),
                  category: siteCategory(cat), lang: "en",
                  source_name: p.pack!.sources?.[0]?.name || "", source_url: p.pack!.sources?.[0]?.url || "", origin: "en-studio",
                })} />
              </div>
            )}
          </div>

          {/* 4. Share / post — same final step as the Amharic page */}
          {video && (
            <div className="rounded-xl border border-border bg-card p-3 space-y-2" data-testid="panel-global-share">
              <h3 className="text-sm font-semibold">{t("4 · Share & post", "4 · አጋራና ፖስት አድርግ")}</h3>
              <video src={video.url} controls playsInline className="w-full rounded" />
              {video.converting && <p className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> {t("Making the MP4 for all platforms…", "ለሁሉም መድረኮች MP4 እየተሠራ…")}</p>}
              {video.sharePrep && <p className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> {t("Making a lighter copy for the phone's share menu (Android allows up to ~50 MB)…", "ለስልኩ ማጋሪያ ቀለል ያለ ቅጂ እየተሠራ (Android እስከ ~50 MB ይፈቅዳል)…")}</p>}
              <div className="grid grid-cols-2 gap-2">
                <Button onClick={shareVideo} disabled={video.converting || video.sharePrep} data-testid="button-global-share">{video.sharePrep ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {video.sharePrep ? t("Preparing…", "በመዘጋጀት ላይ…") : t("Share", "አጋራ")}</Button>
                <a href={video.url} download={video.name} className="block"><Button variant="secondary" className="w-full" data-testid="button-global-download"><Download className="h-4 w-4" /> {t("Download", "አውርድ")}</Button></a>
              </div>
              <p className="text-[11px] text-muted-foreground">{t("Share opens your phone's menu (TikTok, YouTube, Instagram, Facebook, WhatsApp…). The caption and hashtags are copied automatically — just paste.", "“አጋራ” የስልክዎን ምናሌ ይከፍታል (TikTok, YouTube, Instagram, Facebook, WhatsApp…)። መግለጫውና ሃሽታጎቹ በራሳቸው ይቀዳሉ — Paste ብቻ ያድርጉ።")}</p>
              <div className="flex flex-wrap gap-1.5">
                {PLATFORMS.map((x) => (
                  <a key={x.id} href={x.url} target="_blank" rel="noopener noreferrer" onClick={() => { void navigator.clipboard?.writeText(postCaption).catch(() => {}); }} className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-secondary" data-testid={`link-global-${x.id}`}><ExternalLink className="h-3 w-3" /> {x.label}</a>
                ))}
              </div>
            </div>
          )}

          {p.pack && (
            <div className="rounded-xl border border-border bg-card p-3 space-y-2">
              <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">{t("Post template", "የፖስት ጽሑፍ")}</h3>
                <Button size="sm" variant="ghost" onClick={copyPost} data-testid="button-global-copy">{copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {t("Copy", "ቅዳ")}</Button></div>
              <pre className="max-h-44 overflow-y-auto whitespace-pre-wrap rounded bg-secondary/60 p-2 text-xs" data-testid="text-global-post">{post}</pre>
            </div>
          )}

          {p.pack && (
            <div className="rounded-xl border border-border bg-card p-3 space-y-1.5" data-testid="panel-global-checks">
              <h3 className="text-sm font-semibold">{t("Viral & account-safety check", "የቫይራልና የአካውንት ደህንነት ፍተሻ")}</h3>
              {checks.map((c) => (
                <div key={c.label} className="flex items-start gap-2 text-xs">
                  {c.ok ? <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-green-600" /> : <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />}
                  <div><span className="font-medium">{ui === "am" ? (CHECK_AM[c.label] || c.label) : c.label}</span>{c.tip ? <span className="text-muted-foreground"> · {c.tip}</span> : null}</div>
                </div>
              ))}
              <p className="pt-1 text-[11px] text-muted-foreground">{t("Tip: post 1–3 times a day at consistent times, reply to early comments, and turn on “AI-generated content” labels where the platform asks.", "ምክር፦ በቀን 1–3 ጊዜ በተመሳሳይ ሰዓት ይለጥፉ፣ ለመጀመሪያ አስተያየቶች መልስ ይስጡ፣ መድረኩ በሚጠይቅበት ቦታ “AI-generated content” የሚለውን ያብሩ።")}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
