// "Mizan Media Global" — the English news page. Fully separate from the Amharic studio (own state, preview and recorder).
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Sparkles, Mic, Play, Square, Download, Copy, Check, RefreshCw, Globe2, CircleAlert, CircleCheck, Send, ExternalLink, Upload, Trash2, Image as ImageIcon, Film, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { postJSON, media } from "@/lib/studio";
import { API_BASE } from "@/lib/queryClient";
import { shareGlobalVideo, PLATFORMS } from "@/lib/globalShare";
import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import {
  GLOBAL_ANCHORS, GLOBAL_BRAND, GLOBAL_LENGTHS, GLOBAL_BACKDROPS, GLOBAL_CATEGORIES, lengthLabel, fmtSec, anchorTitleLine, loadGlobal, saveGlobal, spokenLines, spokenText, timeLines, viralChecks,
  type GlobalAnchor, type GlobalPack, type GlobalProject, type GlobalSeg, type GlobalEvidence,
} from "@/lib/global";
import { loadRig, voiceEnvelope, ampAt, drawPhotoScene, drawBackdropScene, drawDeskStudio, drawVideoScene, cameraZoom, ZOOM_OF, FRAMINGS, type Rig, type Framing } from "@/lib/globalLive";

const W = 720, H = 1280;
const FONT = `"Inter", "Noto Sans", "Helvetica Neue", Arial, sans-serif`;
const RED = "#C8102E", NAVY = "#0B1F3A", GOLD = "#E0B53A";
const SAFE_BOTTOM = 300, SAFE_RIGHT = 120; // TikTok / Reels UI zones
const LOGO = "./brand/mizan-media-logo.png";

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
export type Cutaway = { el: HTMLImageElement | HTMLVideoElement; alpha: number; z: number; pan: number; note: string; kind: "image" | "video"; mode: "full" | "box" };
export type KeyCard = { text: string; alpha: number; n: number };
function mediaSize(el: HTMLImageElement | HTMLVideoElement) { return el instanceof HTMLVideoElement ? [el.videoWidth, el.videoHeight] : [el.naturalWidth, el.naturalHeight]; }

/** Draws one frame of the English broadcast. */
export function drawFrame(ctx: CanvasRenderingContext2D, o: {
  t: number; dur: number; logo: HTMLImageElement | null; a: GlobalAnchor; pack: GlobalPack | null; segs: GlobalSeg[]; ticker: string[]; playing: boolean;
  stage: (ctx: CanvasRenderingContext2D) => void; cutaway?: Cutaway | null; keyCard?: KeyCard | null; tags?: string[];
}) {
  const { t, dur, logo, a, pack, segs } = o;
  ctx.fillStyle = "#050b16"; ctx.fillRect(0, 0, W, H);
  // studio + animated anchor
  o.stage(ctx);
  // supporting photo / video (evidence, B-roll): full-frame cutaway, or a picture-in-picture box over the anchor's shoulder
  const cw = o.cutaway;
  if (cw && cw.alpha > 0.01) {
    const [mw, mh] = mediaSize(cw.el);
    if (mw && mh) {
      ctx.save();
      if (cw.mode === "full") {
        ctx.globalAlpha = cw.alpha;
        ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
        ctx.save(); ctx.filter = "blur(22px) brightness(0.5)"; const sc = Math.max(W / mw, H / mh); ctx.drawImage(cw.el, (W - mw * sc) / 2, (H - mh * sc) / 2, mw * sc, mh * sc); ctx.restore();
        // Ken Burns: slow push-in with a gentle pan
        const fit = Math.min(W / mw, (H - 420) / mh) * cw.z, iw = mw * fit, ih = mh * fit;
        const bx = (W - iw) / 2 + cw.pan * Math.max(0, iw - W) * 0.5, by = Math.max(150, (H - SAFE_BOTTOM - 180 - ih) / 2 + 60);
        ctx.drawImage(cw.el, bx, by, iw, ih);
        sourceTag(ctx, cw.note, 30, 160);
      } else {
        // box slides in from the right
        const bw = 250, bh = Math.max(170, Math.min(330, (bw * mh) / mw)), x0 = W - 20 - bw + (1 - ease(cw.alpha)) * 300, y0 = 178;
        ctx.globalAlpha = Math.min(1, cw.alpha * 1.4);
        ctx.fillStyle = "rgba(0,0,0,0.45)"; rr(ctx, x0 + 6, y0 + 8, bw, bh, 10); ctx.fill(); // shadow
        ctx.save(); rr(ctx, x0, y0, bw, bh, 10); ctx.clip();
        const sc = Math.max(bw / mw, bh / mh) * cw.z, iw = mw * sc, ih = mh * sc;
        ctx.drawImage(cw.el, x0 + (bw - iw) / 2 + cw.pan * (iw - bw) * 0.5, y0 + (bh - ih) / 2, iw, ih);
        ctx.restore();
        ctx.strokeStyle = GOLD; ctx.lineWidth = 3; rr(ctx, x0, y0, bw, bh, 10); ctx.stroke();
        ctx.font = `900 16px ${FONT}`; ctx.fillStyle = RED; const lt = cw.kind === "video" ? "VIDEO" : "PHOTO", ltw = ctx.measureText(lt).width + 18;
        rr(ctx, x0 + 10, y0 + 10, ltw, 26, 5); ctx.fill(); ctx.fillStyle = "#fff"; ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.fillText(lt, x0 + 19, y0 + 24);
        sourceTag(ctx, cw.note, x0, y0 + bh + 8, bw);
      }
      ctx.restore();
    }
  }
  // legibility gradients
  let g = ctx.createLinearGradient(0, 0, 0, 220); g.addColorStop(0, "rgba(0,0,0,0.65)"); g.addColorStop(1, "rgba(0,0,0,0)"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, 220);
  g = ctx.createLinearGradient(0, H * 0.5, 0, H); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0.75)"); ctx.fillStyle = g; ctx.fillRect(0, H * 0.5, W, H * 0.5);

  // top bug: logo + brand, LIVE + New York time
  const top = 54;
  if (logo) ctx.drawImage(logo, 30, top - 6, 78, 78);
  ctx.textBaseline = "middle"; ctx.textAlign = "left";
  ctx.fillStyle = "#fff"; ctx.font = `800 30px ${FONT}`; ctx.fillText("MIZAN MEDIA", 120, top + 16);
  ctx.fillStyle = GOLD; ctx.font = `700 20px ${FONT}`; ctx.fillText("GLOBAL", 120, top + 46);
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }).format(new Date());
  ctx.font = `800 22px ${FONT}`; const lw = ctx.measureText("LIVE").width + 34;
  const rx = W - SAFE_RIGHT + 60 - lw; // keep clear of the right-side app buttons
  ctx.fillStyle = RED; rr(ctx, rx, top, lw, 36, 6); ctx.fill();
  ctx.fillStyle = `rgba(255,255,255,${o.playing ? 0.45 + 0.55 * Math.abs(Math.sin(t * 3)) : 1})`; ctx.beginPath(); ctx.arc(rx + 14, top + 18, 5, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = "#fff";
  ctx.fillText("LIVE", rx + 24, top + 19);
  ctx.font = `600 18px ${FONT}`; ctx.textAlign = "right"; ctx.fillStyle = "rgba(255,255,255,0.9)"; ctx.fillText(`NEW YORK ${time}`, rx + lw, top + 56); ctx.textAlign = "left";

  if (!pack) { ctx.fillStyle = "rgba(255,255,255,0.85)"; ctx.font = `600 28px ${FONT}`; ctx.textAlign = "center"; ctx.fillText("Pick a headline to start", W / 2, H * 0.67); ctx.textAlign = "left"; nameStrip(ctx, a, logo, H - SAFE_BOTTOM - 58, W - 60 - SAFE_RIGHT + 40); return; }

  const hookEnd = Math.max(3, segs.find((s) => s.kind === "hook")?.end ?? 3);
  const endCard = dur > 6 && t > dur - 2.4;
  const seg = segs.find((s) => t >= s.start && t < s.end) || (t === 0 ? segs[0] : null);
  const maxW = W - 60 - SAFE_RIGHT + 40;

  const nameY = H - SAFE_BOTTOM - 58; // the anchor name strip sits here for the whole video
  if (t < hookEnd) {
    // 0–3 s: BREAKING NEWS banner carries the hook headline (above the name strip)
    const pop = o.playing ? 1 + 0.045 * (1 - ease(t / 0.3)) : 1;
    ctx.save(); ctx.translate(30, nameY); ctx.scale(pop, pop); ctx.translate(-30, -nameY);
    ctx.font = `800 44px ${FONT}`;
    const lines = wrap(ctx, (pack.banner || pack.title).toUpperCase(), maxW - 40).slice(0, 3);
    const ph = lines.length * 54 + 30, y0 = nameY - ph - 56;
    ctx.font = `900 34px ${FONT}`; const bw = ctx.measureText("BREAKING NEWS").width + 40;
    ctx.fillStyle = o.playing && Math.floor(t * 2.5) % 2 ? "#E3243F" : RED; ctx.fillRect(30, y0, bw, 56); ctx.fillStyle = "#fff"; ctx.fillText("BREAKING NEWS", 50, y0 + 29);
    ctx.font = `800 44px ${FONT}`;
    ctx.fillStyle = "#fff"; ctx.fillRect(30, y0 + 56, maxW, ph); ctx.fillStyle = RED; ctx.fillRect(30, y0 + 56, 8, ph);
    ctx.fillStyle = NAVY; lines.forEach((l, i) => ctx.fillText(l, 56, y0 + 56 + 42 + i * 54));
    ctx.restore();
  } else if (!endCard) {
    // headline bar above the name strip: the tag and headline change every 10 s and slide in, like a news channel
    const tags = o.tags?.length ? o.tags : ["BREAKING NEWS", "DEVELOPING STORY", "WHAT WE KNOW"];
    const PER = 10, u = t - hookEnd, n = Math.max(0, Math.floor(u / PER)), lt = u - n * PER;
    const tag = tags[n % tags.length], text = n % 2 && pack.title && pack.title !== pack.banner ? pack.title : pack.banner || pack.title;
    const k = o.playing ? ease(lt / 0.4) : 1;
    const y0 = nameY - 92;
    ctx.save(); ctx.beginPath(); ctx.rect(30, y0 - 4, maxW, 96); ctx.clip();
    ctx.font = `900 22px ${FONT}`; const bw = ctx.measureText(tag).width + 28;
    ctx.fillStyle = RED; ctx.fillRect(30 - (1 - k) * (bw + 40), y0, bw, 36); ctx.fillStyle = "#fff"; ctx.fillText(tag, 44 - (1 - k) * (bw + 40), y0 + 19);
    ctx.font = `800 30px ${FONT}`;
    let hl = text;
    while (hl.length > 4 && ctx.measureText(hl).width > maxW - 32) hl = hl.replace(/\s*\S+…?$/, "…");
    ctx.fillStyle = "#fff"; ctx.fillRect(30, y0 + 36, maxW, 56);
    ctx.fillStyle = NAVY; ctx.fillText(hl, 46 + (1 - k) * maxW, y0 + 36 + 29);
    ctx.restore();
  }

  // KEY POINT card (when no evidence is uploaded): a broadcast graphic sliding in over the studio
  const kc = o.keyCard;
  if (kc && kc.alpha > 0.01 && !endCard) {
    const k = ease(kc.alpha), x0 = 30 + (1 - k) * W, cwid = maxW;
    ctx.save(); ctx.globalAlpha = Math.min(1, kc.alpha * 1.5);
    ctx.font = `800 38px ${FONT}`;
    const lines = wrap(ctx, kc.text, cwid - 50).slice(0, 6), ch = 70 + lines.length * 48 + 24, y0 = 180;
    ctx.fillStyle = "rgba(11,31,58,0.93)"; rr(ctx, x0, y0, cwid, ch, 12); ctx.fill();
    ctx.fillStyle = GOLD; ctx.fillRect(x0, y0 + ch - 5, cwid, 5);
    ctx.font = `900 20px ${FONT}`; const lbl = `KEY POINT ${kc.n}`, lw2 = ctx.measureText(lbl).width + 24;
    ctx.fillStyle = RED; rr(ctx, x0 + 20, y0 + 20, lw2, 32, 6); ctx.fill(); ctx.fillStyle = "#fff"; ctx.textBaseline = "middle"; ctx.fillText(lbl, x0 + 32, y0 + 37);
    ctx.font = `800 38px ${FONT}`; ctx.fillStyle = "#fff"; lines.forEach((l, i) => ctx.fillText(l, x0 + 26, y0 + 92 + i * 48));
    ctx.restore();
  }

  // live captions above the lower-third: the word being read lights up (hidden while a KEY POINT card shows)
  if (seg && !endCard && t >= hookEnd - 0.05 && !(kc && kc.alpha > 0.5)) {
    ctx.font = `800 36px ${FONT}`;
    const words = seg.text.split(/\s+/).filter(Boolean);
    const speak = Math.max(0.3, (seg.end - seg.start) - 0.35); // the pause after a sentence is silent
    const f = Math.max(0, Math.min(0.999, (t - seg.start) / speak));
    const total = words.reduce((n, w) => n + w.length + 1, 0); let acc = 0, cur = words.length - 1;
    for (let i = 0; i < words.length; i++) { acc += words[i].length + 1; if (acc / total > f) { cur = i; break; } }
    // lines of word indexes, then 3-line pages
    const sp = ctx.measureText(" ").width, lines: number[][] = [[]]; let lw3 = 0;
    words.forEach((w, i) => { const ww = ctx.measureText(w).width; if (lines[lines.length - 1].length && lw3 + sp + ww > maxW - 40) { lines.push([]); lw3 = 0; } lines[lines.length - 1].push(i); lw3 += (lw3 ? sp : 0) + ww; });
    const li = Math.max(0, lines.findIndex((l) => l.includes(cur))), pg = Math.floor(li / 3), show = lines.slice(pg * 3, pg * 3 + 3);
    const lh = 46, y1 = H - SAFE_BOTTOM - 180 - show.length * lh;
    ctx.fillStyle = "rgba(0,0,0,0.58)"; rr(ctx, 30, y1 - 14, maxW, show.length * lh + 22, 12); ctx.fill();
    show.forEach((l, r) => {
      let x = 50;
      l.forEach((wi) => {
        const w = words[wi], ww = ctx.measureText(w).width;
        if (wi === cur && o.playing) { ctx.fillStyle = "rgba(224,181,58,0.25)"; rr(ctx, x - 5, y1 + 18 + r * lh - 22, ww + 10, 42, 6); ctx.fill(); }
        ctx.fillStyle = !o.playing || wi < cur ? "#fff" : wi === cur ? GOLD : "rgba(255,255,255,0.72)";
        ctx.fillText(w, x, y1 + 18 + r * lh); x += ww + sp;
      });
    });
  }

  // ticker
  const ty = H - SAFE_BOTTOM + 4, items = o.ticker.length ? o.ticker : pack.ticker;
  ctx.fillStyle = "rgba(11,31,58,0.95)"; ctx.fillRect(0, ty, W, 44);
  ctx.save(); ctx.beginPath(); ctx.rect(130, ty, W - 130, 44); ctx.clip();
  ctx.font = `600 22px ${FONT}`; ctx.fillStyle = "#fff";
  const str = items.join("   •   ") + "   •   ";
  const sw = ctx.measureText(str).width || 1, off = (t * 90) % sw;
  for (let x = 140 - off; x < W; x += sw) ctx.fillText(str, x, ty + 23);
  ctx.restore();
  ctx.fillStyle = GOLD; ctx.fillRect(0, ty, 130, 44); ctx.fillStyle = NAVY; ctx.font = `900 20px ${FONT}`; ctx.fillText("LATEST", 22, ty + 23);

  if (endCard) {
    const k = ease((t - (dur - 2.4)) / 0.4);
    ctx.fillStyle = `rgba(5,11,22,${0.78 * k})`; ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = k; ctx.textAlign = "center";
    if (logo) ctx.drawImage(logo, W / 2 - 90, H * 0.3, 180, 180);
    ctx.fillStyle = "#fff"; ctx.font = `900 50px ${FONT}`; ctx.fillText("MIZAN MEDIA GLOBAL", W / 2, H * 0.3 + 240);
    ctx.fillStyle = GOLD; ctx.font = `700 26px ${FONT}`; ctx.fillText("Balanced news for a connected world", W / 2, H * 0.3 + 290);
    ctx.fillStyle = "#fff"; ctx.font = `600 28px ${FONT}`; ctx.fillText("Follow for daily world news", W / 2, H * 0.3 + 350);
    ctx.textAlign = "left"; ctx.globalAlpha = 1;
  }
  nameStrip(ctx, a, logo, nameY, maxW);
}

function sourceTag(ctx: CanvasRenderingContext2D, note: string, x: number, y: number, maxw = 420) {
  ctx.font = `800 18px ${FONT}`; let lbl = (note ? `SOURCE: ${note}` : "FOOTAGE").toUpperCase();
  while (lbl.length > 6 && ctx.measureText(lbl).width > maxw - 24) lbl = lbl.slice(0, -2) + "…";
  const w = ctx.measureText(lbl).width + 24;
  ctx.fillStyle = "rgba(11,31,58,0.92)"; rr(ctx, x, y, w, 32, 6); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.fillText(lbl, x + 12, y + 17);
}

/** Lower-third name tag: "LIYA HAILE — News Anchor, Mizan Media Global" with the scales logo. */
function nameStrip(ctx: CanvasRenderingContext2D, a: GlobalAnchor, logo: HTMLImageElement | null, y: number, w: number) {
  ctx.textBaseline = "middle"; ctx.textAlign = "left";
  ctx.fillStyle = NAVY; ctx.fillRect(30, y, w, 58);
  ctx.fillStyle = GOLD; ctx.fillRect(30, y + 55, w, 3);
  if (logo) ctx.drawImage(logo, 38, y + 4, 50, 50);
  ctx.fillStyle = "#fff"; ctx.font = `800 26px ${FONT}`; ctx.fillText(a.name.toUpperCase(), 98, y + 20);
  ctx.fillStyle = GOLD; ctx.font = `600 18px ${FONT}`; ctx.fillText(anchorTitleLine(a), 98, y + 43);
}

/** headline-bar tags by category (they rotate every 10 s) */
const tagsFor = (cat: string) => cat === "analysis" ? ["ANALYSIS", "THE BACKGROUND", "WHAT'S NEXT"] : cat === "sports" ? ["SPORTS UPDATE", "BREAKING NEWS", "WHAT WE KNOW"]
  : cat === "economy" ? ["ECONOMY", "BREAKING NEWS", "WHAT IT MEANS"] : cat === "tech" ? ["TECH NEWS", "BREAKING NEWS", "WHAT WE KNOW"] : ["BREAKING NEWS", "DEVELOPING STORY", "WHAT WE KNOW"];

export default function GlobalStudio() {
  const { toast } = useToast();
  // the English page stays English: an Ethiopic topic left in storage is cleared
  const [p, setP] = useState<GlobalProject>(() => { const g = loadGlobal(); return /[\u1200-\u139F]/.test(g.topic) ? { ...g, topic: "" } : g; });
  const up = (patch: Partial<GlobalProject>) => setP((x) => ({ ...x, ...patch }));
  useEffect(() => saveGlobal(p), [p]);
  const a = GLOBAL_ANCHORS.find((x) => x.id === p.anchorId) || GLOBAL_ANCHORS[0];
  const [busy, setBusy] = useState("");
  const cat = GLOBAL_CATEGORIES.some((c) => c.id === p.category) ? p.category : "breaking";
  const heads = useQuery<{ items: any[] }>({ queryKey: [`/api/global/headlines?cat=${cat}`], staleTime: 10 * 60 * 1000, refetchOnMount: "always", refetchOnWindowFocus: true, refetchInterval: 20 * 60 * 1000 });

  const voiceKey = p.pack ? `${a.id}|${spokenText(p.pack, a)}` : "";
  const voiceFresh = !!p.audioUrl && p.voiceKey === voiceKey;
  const segs = useMemo(() => (p.pack ? timeLines(spokenLines(p.pack, a), voiceFresh ? p.duration : Math.max(20, spokenText(p.pack, a).split(/\s+/).length / 2.4), voiceFresh ? p.marks : null) : []), [p.pack, a, voiceFresh, p.duration, p.marks]);
  const dur = segs.length ? segs[segs.length - 1].end : 0;
  const checks = viralChecks(p.pack, a, voiceFresh ? p.duration : 0, p.seconds);
  const evidenceBrief = () => p.evidence.map((e) => ({ kind: e.kind, desc: e.desc, note: e.note }));

  async function generate(src?: any) {
    const source = src || p.source;
    const topic = src ? src.title : p.topic || source?.title || "";
    if (!topic.trim()) { toast({ title: "Pick a headline or type a story", variant: "destructive" }); return; }
    setBusy("pack");
    try {
      const pack = await postJSON<GlobalPack>("/api/global/pack", { topic, source, anchor: `${a.name}, ${a.title}`, seconds: p.seconds, category: cat, evidence: evidenceBrief() });
      setP((x) => ({ ...x, topic, source: source || null, pack, audioUrl: "", duration: 0, voiceKey: "", marks: null }));
      setBusy("");
      await makeVoice(pack); // voice straight away, so Preview and Export have sound
    } catch (e: any) { toast({ title: "Could not write the script", description: e.message, variant: "destructive" }); }
    finally { setBusy(""); }
  }
  /** "Text to video": the creator's own script becomes the package (their words kept), then the voice. */
  async function fromMyScript() {
    if (p.myScript.trim().split(/\s+/).length < 8) { toast({ title: "Write or paste your script first", variant: "destructive" }); return; }
    setBusy("script");
    try {
      const pack = await postJSON<GlobalPack>("/api/global/script", { text: p.myScript, category: cat });
      setP((x) => ({ ...x, topic: pack.title, source: null, pack, audioUrl: "", duration: 0, voiceKey: "", marks: null }));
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
      const r = await postJSON<{ url: string; duration: number; marks?: number[] | null }>("/api/global/voice", { lines: spokenLines(pk, anchor), voice: anchor.voice, gender: anchor.gender });
      const v = { url: r.url, duration: Number(r.duration) || 0 };
      setP((x) => ({ ...x, audioUrl: v.url, duration: v.duration, marks: r.marks || null, voiceKey: `${anchor.id}|${spokenText(pk, anchor)}` }));
      return v;
    } catch (e: any) { toast({ title: "Voice failed", description: e.message, variant: "destructive" }); return null; }
    finally { setBusy(""); }
  }
  const editPack = (patch: Partial<GlobalPack>) => setP((x) => (x.pack ? { ...x, pack: { ...x.pack, ...patch } } : x));

  // ---------- studio scene: backdrop, framing, animated anchor ----------
  const bd = GLOBAL_BACKDROPS.find((b) => b.id === p.backdrop) || GLOBAL_BACKDROPS[0];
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
  const bgImg = useImg(bd.file || ""), logo = useImg(LOGO);
  const framing: Framing = (p.framing as Framing) || "full";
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
    if (!voiceFresh) { toast({ title: "Create the voice first" }); return; }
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
    setBusy("upload");
    try {
      for (const f of Array.from(files).slice(0, 10)) {
        const r = await fetch(`${API_BASE}/api/global/upload`, { method: "POST", headers: { "Content-Type": f.type || "application/octet-stream" }, body: f });
        const j = await r.json(); if (!r.ok) throw new Error(j.message || "Upload failed");
        const item: GlobalEvidence = { id: Math.random().toString(36).slice(2, 10), url: j.url, kind: j.kind, desc: f.name.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ").slice(0, 80), note: "" };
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
    const hookEnd = L.segs.find((s) => s.kind === "hook")?.end ?? 3;
    if (t < hookEnd) return { i: 0, local: t, len: hookEnd + 6, alpha: 1, mode: "box" as const };
    const start = hookEnd + 0.6, end = L.segs.find((s) => s.kind === "cta")?.start ?? L.dur - 3;
    const span = end - start; if (span < 3) return null;
    const n = Math.max(ev.length, Math.floor(span / 9)), slot = span / n;
    const j = Math.floor((t - start) / slot); if (j < 0 || j >= n) return null;
    const mode = j % 2 === 0 ? ("full" as const) : ("box" as const);
    const len = Math.min(slot * 0.8, mode === "full" ? 5 : 7);
    const local = t - (start + j * slot); if (local < 0 || local > len) return null;
    return { i: j % ev.length, local, len, alpha: Math.min(1, local / 0.35, (len - local) / 0.35), mode };
  }
  /** No evidence uploaded: every third sentence of the body becomes a KEY POINT graphic for a few seconds. */
  function keyCardAt(t: number, L: typeof live.current) {
    if (L.evidence.length) return null;
    const body = L.segs.filter((s) => s.kind === "body");
    for (let i = 1; i < body.length; i += 3) {
      const s0 = body[i], len = Math.min(5, s0.end - s0.start), local = t - s0.start;
      if (local >= 0 && local <= len) return { text: s0.text, alpha: Math.min(1, local / 0.35, (len - local) / 0.35), n: (i - 1) / 3 + 1 };
    }
    return null;
  }

  // ---------- preview + recorder ----------
  const canvas = useRef<HTMLCanvasElement>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const actx = useRef<{ ac: AudioContext; dest: MediaStreamAudioDestinationNode } | null>(null);
  const run = useRef<{ raf: number; t0: number; rec?: MediaRecorder } | null>(null);
  const [playing, setPlaying] = useState<"" | "play" | "rec">("");
  const [video, setVideo] = useState<{ url: string; ext: string; blob: Blob; name: string; converting?: boolean } | null>(null);
  const live = useRef({ rig, bgImg, logo, a, pack: p.pack, segs, dur, framing, photoScene, fallbackPhoto, evidence: p.evidence, seat: bd.seat, tags: tagsFor(cat) });
  live.current = { rig, bgImg, logo, a, pack: p.pack, segs, dur, framing, photoScene, fallbackPhoto, evidence: p.evidence, seat: bd.seat, tags: tagsFor(cat) };
  const tickerItems = useMemo(() => (heads.data?.items || []).slice(0, 8).map((h: any) => h.title), [heads.data]);

  const paint = (t: number, isPlaying: boolean) => {
    const c = canvas.current?.getContext("2d"); if (!c) return;
    const L = live.current;
    const motion = { t, amp: isPlaying ? ampAt(env.current, t) : 0, live: isPlaying };
    const hookEnd = L.segs.find((s) => s.kind === "hook")?.end ?? 3;
    const ca = cutawayAt(t, L), kc = keyCardAt(t, L);
    // the camera keeps moving; it eases back to a wider shot while a box or card covers the top of the frame
    let zoom = cameraZoom(t, L.dur, ZOOM_OF[L.framing] ?? 0.5, isPlaying, hookEnd);
    if (ca?.mode === "box" && t >= hookEnd) zoom = Math.min(zoom, 0.55);
    const stage = (ctx: CanvasRenderingContext2D) => {
      const av = avatarVid.current;
      if (av && av.readyState >= 2) { drawVideoScene(ctx, av, zoom); return; }
      if (L.rig) { if (L.photoScene) drawPhotoScene(ctx, L.rig, zoom, motion); else (L.seat && L.bgImg ? drawDeskStudio(ctx, L.rig, L.bgImg, L.seat, zoom, motion) : drawBackdropScene(ctx, L.rig, L.bgImg, L.logo, zoom, motion)); return; }
      ctx.fillStyle = "#050b16"; ctx.fillRect(0, 0, W, H);
      if (!L.photoScene && L.bgImg) { const b = L.bgImg, s = Math.max(W / b.width, H / b.height); ctx.drawImage(b, (W - b.width * s) / 2, (H - b.height * s) / 2, b.width * s, b.height * s); return; }
      const ph = L.fallbackPhoto; if (ph) { const s = W / ph.width; ctx.drawImage(ph, 0, 165, W, ph.height * s); }
    };
    let cutaway: Cutaway | null = null;
    if (ca) { const e = L.evidence[ca.i], el = evEls.current.get(e.id); if (el) cutaway = { el, alpha: ca.alpha, z: 1 + 0.08 * (ca.local / ca.len), pan: (ca.i % 2 ? -1 : 1) * (ca.local / ca.len - 0.5), note: e.note, kind: e.kind, mode: ca.mode }; }
    drawFrame(c, { t, dur: L.dur, logo: L.logo, a: L.a, pack: L.pack, segs: L.segs, ticker: L.pack?.ticker?.length ? L.pack.ticker : tickerItems, playing: isPlaying, stage, cutaway, keyCard: kc, tags: L.tags });
  };
  /** keeps the evidence clips and the AI video in step with the voice */
  function syncMedia(t: number, isPlaying: boolean) {
    const L = live.current, ca = isPlaying ? cutawayAt(t, L) : null;
    L.evidence.forEach((e, i) => {
      const el = evEls.current.get(e.id); if (!(el instanceof HTMLVideoElement)) return;
      if (ca && ca.i === i) { if (el.paused) { try { el.currentTime = Math.max(0, ca.local) % (el.duration || 1e9); } catch { /* not ready */ } void el.play().catch(() => {}); } }
      else if (!el.paused) el.pause();
    });
    const av = avatarVid.current;
    if (av) {
      if (isPlaying) { if (Math.abs(av.currentTime - t) > 0.25) try { av.currentTime = t; } catch { /* not ready */ } if (av.paused) void av.play().catch(() => {}); }
      else if (!av.paused) av.pause();
    }
  }
  useEffect(() => { if (!playing) paint(0, false); }, [rig, bgImg, logo, a, p.pack, segs, playing, tickerItems, framing, photoScene, fallbackPhoto, p.evidence, avatarOn]);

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
    cancelAnimationFrame(r.raf); audio.current?.pause(); recAudio.current?.pause(); syncMedia(0, false);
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
    el.currentTime = 0;
    try { await el.play(); } catch (e: any) { toast({ title: "Tap Preview again to start the sound", description: String(e?.message || e) }); }
    const t0 = performance.now();
    const loop = () => {
      const t = el.currentTime;
      const end = el.ended || (performance.now() - t0 > (live.current.dur + 8) * 1000);
      syncMedia(t, true);
      paint(t, true);
      if (end) { stop(); return; }
      run.current!.raf = requestAnimationFrame(loop);
    };
    run.current = { raf: requestAnimationFrame(loop), t0, rec };
    setPlaying(record ? "rec" : "play");
  }
  useEffect(() => () => stop(), []);

  // ---------- fast export: frames are drawn and encoded as fast as the phone can (no real-time recording) ----------
  const [exportPct, setExportPct] = useState<number | null>(null);
  const cancelExport = useRef(false);
  async function pickCodec() {
    const VE = (window as any).VideoEncoder; if (!VE) return null;
    for (const codec of ["avc1.4d0028", "avc1.42001f", "avc1.640028", "avc1.42002a"]) {
      const cfg = { codec, width: W, height: H, bitrate: 6_000_000, framerate: 30, avc: { format: "avc" as const } };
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
    await Promise.all(waits);
  }
  async function exportFast(): Promise<boolean> {
    const cfg = await pickCodec(); if (!cfg || !canvas.current) return false;
    let url = voiceFresh ? p.audioUrl : "";
    if (!url) { const v = await makeVoice(); if (!v) return true; url = v.url; }
    if (!env.current) env.current = await voiceEnvelope(media(url));
    const total = live.current.dur; if (!total) return false;
    setExportPct(0); setPlaying("rec"); cancelExport.current = false;
    try {
      const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: "avc", width: W, height: H, frameRate: 30 }, fastStart: "in-memory" });
      let err: any = null;
      const enc = new (window as any).VideoEncoder({ output: (chunk: any, meta: any) => muxer.addVideoChunk(chunk, meta), error: (e: any) => { err = e; } });
      enc.configure(cfg);
      const fps = 30, frames = Math.ceil(total * fps);
      for (let i = 0; i < frames; i++) {
        if (cancelExport.current) throw new Error("cancelled");
        if (err) throw err;
        const t = i / fps;
        await seekMedia(t);
        paint(t, true);
        const fr = new VideoFrame(canvas.current, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
        enc.encode(fr, { keyFrame: i % 60 === 0 }); fr.close();
        while (enc.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 4));
        if (i % 15 === 0) { setExportPct(Math.round((i / frames) * 90)); await new Promise((r) => setTimeout(r, 0)); }
      }
      await enc.flush(); enc.close(); muxer.finalize();
      const silent = new Blob([muxer.target.buffer], { type: "video/mp4" });
      setExportPct(93);
      const r = await fetch(`${API_BASE}/api/global/finish?audio=${encodeURIComponent(url)}`, { method: "POST", headers: { "Content-Type": "video/mp4" }, body: silent });
      const j = await r.json(); if (!r.ok || !j.converted) throw new Error(j.message || "Could not add the voice");
      const blob = new Blob([await (await fetch(media(j.url))).blob()], { type: "video/mp4" });
      setVideo((old) => { if (old) URL.revokeObjectURL(old.url); return { url: URL.createObjectURL(blob), ext: "mp4", blob, name: "mizan-media-global.mp4" }; });
      toast({ title: "Video ready ✅", description: "MP4 with sound — share it or download it below." });
    } catch (e: any) {
      if (String(e?.message) !== "cancelled") toast({ title: "Fast export failed — recording in real time instead", description: String(e?.message || e).slice(0, 140) });
      if (String(e?.message) !== "cancelled") { setExportPct(null); setPlaying(""); paint(0, false); await start(true); return true; }
    } finally { setExportPct(null); setPlaying((x) => (x === "rec" && !run.current ? "" : x)); paint(0, false); }
    return true;
  }
  /** Export: fast encoder where the phone supports it (most Android Chrome), otherwise real-time recording. */
  async function exportVideo() { if (!(await exportFast())) await start(true); }

  /** Recorder output → server MP4 (H.264 + AAC), the format every platform accepts; keeps the phone file if that fails. */
  async function finishVideo(raw: Blob, mt: string) {
    try {
      const r = await fetch(`${API_BASE}/api/global/finish`, { method: "POST", headers: { "Content-Type": mt }, body: raw });
      const j = await r.json(); if (!r.ok || !j.converted) throw new Error(j.message || "conversion failed");
      const mp4 = await (await fetch(media(j.url))).blob();
      const blob = new Blob([mp4], { type: "video/mp4" });
      setVideo((old) => { if (old) URL.revokeObjectURL(old.url); return { url: URL.createObjectURL(blob), ext: "mp4", blob, name: "mizan-media-global.mp4" }; });
      toast({ title: "Video ready ✅", description: "MP4 with sound — share it or download it below." });
    } catch {
      setVideo((v) => (v ? { ...v, converting: false } : v));
      toast({ title: "Video ready ✅", description: "Saved as recorded on this phone — share it or download it below." });
    }
  }
  const post = p.pack ? `${p.pack.title}\n\n${p.pack.caption}\n\n${p.pack.hashtags.filter(Boolean).join(" ")}` : "";
  const postCaption = p.pack ? `${p.pack.caption}\n\n${p.pack.hashtags.filter(Boolean).join(" ")}`.trim() : "";
  const shareVideo = async () => {
    if (!video) return;
    const r = await shareGlobalVideo(video.blob, video.name, postCaption);
    toast({ title: r.ok ? "Share" : "Could not share", description: r.message, variant: r.ok ? undefined : "destructive" });
  };
  const [copied, setCopied] = useState(false);
  const copyPost = async () => { try { await navigator.clipboard.writeText(post); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked */ } };
  const chip = (on: boolean) => `rounded-full border px-3 py-1 text-xs ${on ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-secondary"}`;

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-5" lang="en" data-testid="page-global">
      <div className="flex items-center gap-3">
        <Globe2 className="h-7 w-7 text-primary" />
        <div><h1 className="text-xl font-bold">{GLOBAL_BRAND}</h1><p className="text-sm text-muted-foreground">English news for US & global audiences · TikTok · YouTube · Instagram · Facebook</p></div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <div className="space-y-5">
          {/* 1. Anchor + studio */}
          <section className="rounded-xl border border-border bg-card p-4 space-y-3">
            <h2 className="font-semibold">1 · News anchor & studio</h2>
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
              {GLOBAL_ANCHORS.map((x) => (
                <button key={x.id} type="button" onClick={() => up({ anchorId: x.id })} className={`overflow-hidden rounded-lg border-2 text-left ${x.id === a.id ? "border-primary" : "border-transparent"}`} data-testid={`button-global-anchor-${x.id}`}>
                  <img src={x.thumb} alt={x.name} className="aspect-[4/5] w-full object-cover" />
                  <div className={`px-1 py-1 text-center text-[11px] font-semibold leading-tight ${x.id === a.id ? "bg-primary text-primary-foreground" : "bg-secondary"}`}>{x.name}</div>
                </button>
              ))}
            </div>
            <p className="text-sm"><b>{a.name}</b> — {anchorTitleLine(a)} <span className="text-xs text-muted-foreground">· voice: {a.voice.replace(/^en-US-|Neural$/g, "").replace("Multilingual", " (natural)")}</span></p>
            <div className="space-y-1.5">
              <div className="text-xs font-medium">Studio backdrop</div>
              <div className="flex flex-wrap gap-1.5">
                {GLOBAL_BACKDROPS.map((b) => {
                  const off = b.id === "mizan" && !a.set;
                  return <button key={b.id} type="button" disabled={off} onClick={() => up({ backdrop: b.id, ...(b.seat ? { framing: "medium" as const } : {}) })} className={`${chip(bd.id === b.id)} ${off ? "opacity-40" : ""}`} data-testid={`button-global-bd-${b.id}`}>{b.label}</button>;
                })}
              </div>
              {bd.id === "mizan" && !a.set && <p className="text-[11px] text-muted-foreground">The Mizan Media Studio photo is available for Bereket Tesfaye and Liya Haile — showing the anchor's newsroom.</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium">Framing:</span>
              {FRAMINGS.map((f) => <button key={f.id} type="button" onClick={() => up({ framing: f.id })} className={chip(framing === f.id)} data-testid={`button-global-framing-${f.id}`}>{f.label}</button>)}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium">Anchor motion:</span>
              <button type="button" onClick={() => up({ motion: "live" })} className={chip(p.motion !== "hedra")} data-testid="button-global-motion-live">Natural animation (free)</button>
              <button type="button" onClick={() => up({ motion: "hedra" })} className={chip(p.motion === "hedra")} data-testid="button-global-motion-hedra">AI talking video (Hedra)</button>
            </div>
            {p.motion === "hedra" && (
              <div className="rounded-lg bg-secondary/60 p-2 text-xs space-y-1.5">
                {!avatarStatus.data?.enabled ? <p>Needs a Hedra API key (paid per second): add <b>HEDRA_API_KEY</b> in Railway → Variables. Until then the free natural animation is used.</p>
                  : avatarOn ? <p>✅ AI talking video ready for this voice.</p>
                  : <div className="flex items-center gap-2"><Button size="sm" onClick={makeAvatar} disabled={!!avatarJob || !voiceFresh} data-testid="button-global-avatar">{avatarJob ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />} {avatarJob ? `Making… ${Math.round(avatarJob.progress * 100)}%` : "Make AI talking video"}</Button>{!voiceFresh && <span className="text-muted-foreground">Create the voice first.</span>}</div>}
              </div>
            )}
          </section>

          {/* 2. Story */}
          <section className="rounded-xl border border-border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">2 · Story — latest headlines</h2>
              <Button variant="ghost" size="sm" onClick={() => heads.refetch()} disabled={heads.isFetching} data-testid="button-global-refresh"><RefreshCw className={`h-4 w-4 ${heads.isFetching ? "animate-spin" : ""}`} /></Button>
            </div>
            <div className="flex flex-wrap gap-1.5" data-testid="global-categories">
              {GLOBAL_CATEGORIES.map((c) => <button key={c.id} type="button" onClick={() => up({ category: c.id })} className={chip(cat === c.id)} data-testid={`button-global-cat-${c.id}`}>{c.label}</button>)}
            </div>
            <div className="max-h-72 space-y-1 overflow-y-auto">
              {(heads.data?.items || []).slice(0, 15).map((h: any) => (
                <button key={h.id} type="button" onClick={() => generate(h)} disabled={!!busy} className="w-full rounded-lg border border-border px-3 py-2 text-left text-sm hover:bg-secondary" data-testid={`button-headline-${h.id}`}>
                  <div className="font-medium">{h.title}</div>
                  <div className="text-xs text-muted-foreground">{h.source} · {new Date(h.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</div>
                </button>
              ))}
              {heads.isLoading && <p className="text-sm text-muted-foreground">Loading headlines…</p>}
              {!heads.isLoading && !(heads.data?.items || []).length && <p className="text-sm text-muted-foreground">No fresh headlines in this category right now — tap refresh or type your own story.</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <Input value={p.topic} onChange={(e) => up({ topic: e.target.value, source: null })} placeholder="Or type your own story in English…" className="min-w-[200px] flex-1" data-testid="input-global-topic" />
              <select value={p.seconds} onChange={(e) => up({ seconds: Number(e.target.value) })} className="rounded-md border border-border bg-background px-2 text-sm" data-testid="select-global-length">
                {GLOBAL_LENGTHS.map((s) => <option key={s} value={s}>{lengthLabel(s)}</option>)}
              </select>
              <Button onClick={() => generate()} disabled={!!busy} data-testid="button-global-generate">{busy === "pack" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Write</Button>
            </div>
          </section>

          {/* 2b. Text to video */}
          <section className="rounded-xl border border-border bg-card p-4 space-y-3">
            <h2 className="font-semibold">Text to video — your own script</h2>
            <p className="text-xs text-muted-foreground">Paste or write the full news script. Your words are kept: the first sentence becomes the hook, the rest is read by {a.name}.</p>
            <Textarea value={p.myScript} onChange={(e) => up({ myScript: e.target.value })} placeholder="Type or paste your English news script here…" className="min-h-[340px] w-full text-base leading-relaxed" data-testid="input-global-myscript" />
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">{p.myScript.trim() ? `${p.myScript.trim().split(/\s+/).length} words · ≈ ${fmtSec(p.myScript.trim().split(/\s+/).length / 2.4)}` : ""}</span>
              <Button onClick={fromMyScript} disabled={!!busy} data-testid="button-global-fromscript">{busy === "script" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />} Make video from my script</Button>
            </div>
          </section>

          {/* 2c. Evidence */}
          <section className="rounded-xl border border-border bg-card p-4 space-y-3" data-testid="panel-global-evidence">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">Supporting photos & video (evidence / B-roll)</h2>
              <Button size="sm" variant="secondary" onClick={() => fileIn.current?.click()} disabled={!!busy} data-testid="button-global-upload">{busy === "upload" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Add</Button>
              <input ref={fileIn} type="file" accept="image/*,video/*" multiple className="hidden" onChange={(e) => addEvidence(e.target.files)} data-testid="input-global-files" />
            </div>
            <p className="text-xs text-muted-foreground">Shown full screen during the report, in this order, with a “SOURCE” credit. Only use media you have the right to use.</p>
            {p.evidence.map((e, i) => (
              <div key={e.id} className="flex gap-2 rounded-lg border border-border p-2">
                <div className="relative h-20 w-14 shrink-0 overflow-hidden rounded bg-black">
                  {e.kind === "video" ? <video src={media(e.url)} muted playsInline className="h-full w-full object-cover" /> : <img src={media(e.url)} alt="" className="h-full w-full object-cover" />}
                  <span className="absolute bottom-0 left-0 rounded-tr bg-black/70 p-0.5 text-white">{e.kind === "video" ? <Film className="h-3 w-3" /> : <ImageIcon className="h-3 w-3" />}</span>
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <Input value={e.desc} onChange={(x) => editEv(e.id, { desc: x.target.value })} placeholder="What it shows (e.g. Protesters outside the embassy)" className="h-8 text-xs" />
                  <Input value={e.note} onChange={(x) => editEv(e.id, { note: x.target.value })} placeholder="Source (e.g. Reuters, City Police)" className="h-8 text-xs" />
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
              <h2 className="font-semibold">3 · Script & post</h2>
              <label className="block text-xs font-medium">3-second hook</label>
              <Input value={p.pack.hook} onChange={(e) => editPack({ hook: e.target.value })} data-testid="input-global-hook" />
              <label className="block text-xs font-medium">Body (one sentence per line)</label>
              <Textarea value={p.pack.body.join("\n")} onChange={(e) => editPack({ body: e.target.value.split("\n") })} className="min-h-[320px] text-base leading-relaxed" data-testid="input-global-body" />
              <label className="block text-xs font-medium">Closing question (CTA)</label>
              <Input value={p.pack.cta} onChange={(e) => editPack({ cta: e.target.value })} data-testid="input-global-cta" />
              <div className="grid gap-3 sm:grid-cols-2">
                <div><label className="block text-xs font-medium">BREAKING banner</label><Input value={p.pack.banner} onChange={(e) => editPack({ banner: e.target.value })} data-testid="input-global-banner" /></div>
                <div><label className="block text-xs font-medium">Post title</label><Input value={p.pack.title} onChange={(e) => editPack({ title: e.target.value })} data-testid="input-global-title" /></div>
              </div>
              <label className="block text-xs font-medium">Caption</label>
              <Textarea rows={4} value={p.pack.caption} onChange={(e) => editPack({ caption: e.target.value })} data-testid="input-global-caption" />
              <label className="block text-xs font-medium">Hashtags (3–5)</label>
              <Input value={p.pack.hashtags.join(" ")} onChange={(e) => editPack({ hashtags: e.target.value.split(" ") })} data-testid="input-global-hashtags" />
              <p className="text-xs text-muted-foreground">Sign-off read at the end: “I'm {a.name}, for {GLOBAL_BRAND}.” Edited the script? Tap “Create voice” again.</p>
            </section>
          )}
        </div>

        {/* preview column */}
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-card p-3 space-y-3">
            <canvas ref={canvas} width={W} height={H} className="mx-auto block w-full max-w-[340px] rounded-xl bg-black" data-testid="canvas-global-preview" />
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="secondary" onClick={() => makeVoice()} disabled={!p.pack || !!busy || !!playing} data-testid="button-global-voice">{busy === "voice" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />} {busy === "voice" ? "Creating voice…" : voiceFresh ? "Voice ✓ (redo)" : "Create voice"}</Button>
              {playing ? <Button variant="destructive" onClick={stop} data-testid="button-global-stop"><Square className="h-4 w-4" /> Stop</Button>
                : <Button variant="outline" onClick={() => start(false)} disabled={!p.pack || !!busy} data-testid="button-global-play"><Play className="h-4 w-4" /> Preview</Button>}
              {exportPct !== null
                ? <Button variant="destructive" onClick={() => { cancelExport.current = true; }} data-testid="button-global-cancel-export"><Loader2 className="h-4 w-4 animate-spin" /> Exporting {exportPct}% · Cancel</Button>
                : <Button onClick={exportVideo} disabled={!p.pack || !!busy || !!playing} data-testid="button-global-render">{playing === "rec" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Export video</Button>}
            </div>
            {voiceFresh && <p className="text-center text-xs text-muted-foreground">Voice: {a.voice.replace(/^en-US-|Neural$/g, "").replace("Multilingual", " (natural)")} · {fmtSec(p.duration)}</p>}
            {exportPct !== null && <p className="text-center text-xs text-muted-foreground">Fast export — usually much quicker than the video length. Keep this tab open.</p>}
            {playing === "rec" && exportPct === null && <p className="text-center text-xs text-muted-foreground">Recording in real time ({fmtSec(dur)}) — keep this tab open and the screen on.</p>}
          </div>

          {/* 4. Share / post — same final step as the Amharic page */}
          {video && (
            <div className="rounded-xl border border-border bg-card p-3 space-y-2" data-testid="panel-global-share">
              <h3 className="text-sm font-semibold">4 · Share & post</h3>
              <video src={video.url} controls playsInline className="w-full rounded" />
              {video.converting && <p className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> Making the MP4 for all platforms…</p>}
              <div className="grid grid-cols-2 gap-2">
                <Button onClick={shareVideo} disabled={video.converting} data-testid="button-global-share"><Send className="h-4 w-4" /> Share</Button>
                <a href={video.url} download={video.name} className="block"><Button variant="secondary" className="w-full" data-testid="button-global-download"><Download className="h-4 w-4" /> Download</Button></a>
              </div>
              <p className="text-[11px] text-muted-foreground">Share opens your phone's menu (TikTok, YouTube, Instagram, Facebook, WhatsApp…). The caption and hashtags are copied automatically — just paste.</p>
              <div className="flex flex-wrap gap-1.5">
                {PLATFORMS.map((x) => (
                  <a key={x.id} href={x.url} target="_blank" rel="noopener noreferrer" onClick={() => { void navigator.clipboard?.writeText(postCaption).catch(() => {}); }} className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-secondary" data-testid={`link-global-${x.id}`}><ExternalLink className="h-3 w-3" /> {x.label}</a>
                ))}
              </div>
            </div>
          )}

          {p.pack && (
            <div className="rounded-xl border border-border bg-card p-3 space-y-2">
              <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Post template</h3>
                <Button size="sm" variant="ghost" onClick={copyPost} data-testid="button-global-copy">{copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} Copy</Button></div>
              <pre className="max-h-44 overflow-y-auto whitespace-pre-wrap rounded bg-secondary/60 p-2 text-xs" data-testid="text-global-post">{post}</pre>
            </div>
          )}

          {p.pack && (
            <div className="rounded-xl border border-border bg-card p-3 space-y-1.5" data-testid="panel-global-checks">
              <h3 className="text-sm font-semibold">Viral & account-safety check</h3>
              {checks.map((c) => (
                <div key={c.label} className="flex items-start gap-2 text-xs">
                  {c.ok ? <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-green-600" /> : <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />}
                  <div><span className="font-medium">{c.label}</span>{c.tip ? <span className="text-muted-foreground"> · {c.tip}</span> : null}</div>
                </div>
              ))}
              <p className="pt-1 text-[11px] text-muted-foreground">Tip: post 1–3 times a day at consistent times, reply to early comments, and turn on “AI-generated content” labels where the platform asks.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
