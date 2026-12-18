// "Mizan Media Global" — the English news page. Fully separate from the Amharic studio (own state, preview and recorder).
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Sparkles, Mic, Play, Square, Download, Copy, Check, RefreshCw, Globe2, CircleAlert, CircleCheck, Send, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { postJSON, media } from "@/lib/studio";
import { API_BASE } from "@/lib/queryClient";
import { shareGlobalVideo, PLATFORMS } from "@/lib/globalShare";
import {
  GLOBAL_ANCHORS, GLOBAL_BRAND, GLOBAL_LENGTHS, lengthLabel, fmtSec, anchorTitleLine, loadGlobal, saveGlobal, spokenLines, spokenText, timeLines, viralChecks,
  type GlobalAnchor, type GlobalPack, type GlobalProject, type GlobalSeg,
} from "@/lib/global";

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
const smooth = (x: number) => { const k = Math.max(0, Math.min(1, x)); return k * k * (3 - 2 * k); };

/** Camera shots (face height as a share of the frame, and where the face sits). Same rhythm as the Amharic studio:
 *  2 s push-in, then medium → close → medium → wide every 6 s with a 0.8 s move, 2 s pull-back at the end. */
type Shot = { face: number; y: number };
const SHOTS: Record<"set" | "room", Record<"wide" | "medium" | "close", Shot>> = {
  set: { wide: { face: 0.1, y: 0.35 }, medium: { face: 0.125, y: 0.32 }, close: { face: 0.15, y: 0.3 } },   // Mizan studio: anchor + wall in shot
  room: { wide: { face: 0.15, y: 0.31 }, medium: { face: 0.18, y: 0.29 }, close: { face: 0.215, y: 0.28 } }, // newsroom portrait
};
const lerpShot = (a: Shot, b: Shot, k: number): Shot => ({ face: a.face + (b.face - a.face) * k, y: a.y + (b.y - a.y) * k });
function cameraAt(t: number, dur: number, playing: boolean, set: boolean): Shot {
  const S = SHOTS[set ? "set" : "room"];
  if (!playing || !dur) return S.medium;
  const HOLD = 2;
  if (t < HOLD) return lerpShot(S.wide, S.medium, smooth(t / HOLD));
  if (dur > 8 && t > dur - HOLD) return lerpShot(S.medium, S.wide, smooth((t - (dur - HOLD)) / HOLD));
  const order = ["medium", "close", "medium", "wide"] as const;
  const u = t - HOLD, i = Math.floor(u / 6);
  const cur = S[order[i % 4]], prev = i === 0 ? S.medium : S[order[(i + 3) % 4]];
  return lerpShot(prev, cur, smooth((u - i * 6) / 0.8));
}

/** Draws one frame of the English broadcast. */
export function drawFrame(ctx: CanvasRenderingContext2D, o: {
  t: number; dur: number; photo: HTMLImageElement | null; logo: HTMLImageElement | null; a: GlobalAnchor; pack: GlobalPack | null; segs: GlobalSeg[]; ticker: string[]; playing: boolean;
  focus?: [number, number, number]; set?: boolean;
}) {
  const { t, dur, photo, logo, a, pack, segs } = o;
  ctx.fillStyle = "#050b16"; ctx.fillRect(0, 0, W, H);
  // anchor photo: broadcast camera — push-in, wide / medium / close shots that change every 6 s, pull-back at the end
  if (photo) {
    const f = o.focus || a.focus;
    const v = cameraAt(t, dur, o.playing, !!o.set);
    const s = Math.max(W / photo.width, H / photo.height, (v.face * H) / (f[2] * photo.height));
    const fx = f[0] * photo.width, fy = f[1] * photo.height;
    let x = W / 2 - fx * s, y = H * v.y - fy * s;
    x = Math.min(0, Math.max(W - photo.width * s, x)); y = Math.min(0, Math.max(H - photo.height * s, y));
    ctx.drawImage(photo, x, y, photo.width * s, photo.height * s);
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
  ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(rx + 14, top + 18, 5, 0, Math.PI * 2); ctx.fill();
  ctx.fillText("LIVE", rx + 24, top + 19);
  ctx.font = `600 18px ${FONT}`; ctx.textAlign = "right"; ctx.fillStyle = "rgba(255,255,255,0.9)"; ctx.fillText(`NEW YORK ${time}`, rx + lw, top + 56); ctx.textAlign = "left";

  if (!pack) { ctx.fillStyle = "rgba(255,255,255,0.85)"; ctx.font = `600 28px ${FONT}`; ctx.textAlign = "center"; ctx.fillText("Pick a headline to start", W / 2, H * 0.62); ctx.textAlign = "left"; nameStrip(ctx, a, logo, H - SAFE_BOTTOM - 58, W - 60 - SAFE_RIGHT + 40); return; }

  const hookEnd = Math.max(3, segs.find((s) => s.kind === "hook")?.end ?? 3);
  const endCard = dur > 6 && t > dur - 2.4;
  const seg = segs.find((s) => t >= s.start && t < s.end) || (t === 0 ? segs[0] : null);
  const maxW = W - 60 - SAFE_RIGHT + 40;

  const nameY = H - SAFE_BOTTOM - 58; // the anchor name strip sits here for the whole video
  if (t < hookEnd) {
    // 0–3 s: BREAKING NEWS banner carries the hook headline (above the name strip)
    const k = o.playing ? ease((t) / 0.35) : 1;
    ctx.save(); ctx.globalAlpha = k; ctx.translate((1 - k) * -60, 0);
    ctx.font = `800 44px ${FONT}`;
    const lines = wrap(ctx, (pack.banner || pack.title).toUpperCase(), maxW - 40).slice(0, 3);
    const ph = lines.length * 54 + 30, y0 = nameY - ph - 56;
    ctx.font = `900 34px ${FONT}`; const bw = ctx.measureText("BREAKING NEWS").width + 40;
    ctx.fillStyle = RED; ctx.fillRect(30, y0, bw, 56); ctx.fillStyle = "#fff"; ctx.fillText("BREAKING NEWS", 50, y0 + 29);
    ctx.font = `800 44px ${FONT}`;
    ctx.fillStyle = "#fff"; ctx.fillRect(30, y0 + 56, maxW, ph); ctx.fillStyle = RED; ctx.fillRect(30, y0 + 56, 8, ph);
    ctx.fillStyle = NAVY; lines.forEach((l, i) => ctx.fillText(l, 56, y0 + 56 + 42 + i * 54));
    ctx.restore();
  } else if (!endCard) {
    // headline bar above the name strip
    const y0 = nameY - 92;
    ctx.font = `900 22px ${FONT}`; const bw = ctx.measureText("BREAKING NEWS").width + 28;
    ctx.fillStyle = RED; ctx.fillRect(30, y0, bw, 36); ctx.fillStyle = "#fff"; ctx.fillText("BREAKING NEWS", 44, y0 + 19);
    ctx.font = `800 30px ${FONT}`;
    let hl = pack.banner || pack.title;
    while (hl.length > 4 && ctx.measureText(hl).width > maxW - 32) hl = hl.replace(/\s*\S+…?$/, "…");
    ctx.fillStyle = "#fff"; ctx.fillRect(30, y0 + 36, maxW, 56); ctx.fillStyle = NAVY; ctx.fillText(hl, 46, y0 + 36 + 29);
  }

  // captions (current line) above the lower-third, inside the safe zone
  if (seg && !endCard && t >= hookEnd - 0.05) {
    ctx.font = `800 36px ${FONT}`;
    // long sentences: show them 3 lines at a time, in step with the voice
    const all = wrap(ctx, seg.text, maxW - 40), pages = Math.ceil(all.length / 3);
    const pg = Math.min(pages - 1, Math.floor(((t - seg.start) / Math.max(0.1, seg.end - seg.start)) * pages));
    const lines = all.slice(pg * 3, pg * 3 + 3);
    const lh = 46, y1 = H - SAFE_BOTTOM - 180 - lines.length * lh;
    ctx.fillStyle = "rgba(0,0,0,0.55)"; rr(ctx, 30, y1 - 14, maxW, lines.length * lh + 22, 12); ctx.fill();
    ctx.fillStyle = "#fff"; lines.forEach((l, i) => ctx.fillText(l, 50, y1 + 18 + i * lh));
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

/** Lower-third name tag: "LIYA HAILE — News Anchor, Mizan Media Global" with the scales logo. */
function nameStrip(ctx: CanvasRenderingContext2D, a: GlobalAnchor, logo: HTMLImageElement | null, y: number, w: number) {
  ctx.textBaseline = "middle"; ctx.textAlign = "left";
  ctx.fillStyle = NAVY; ctx.fillRect(30, y, w, 58);
  ctx.fillStyle = GOLD; ctx.fillRect(30, y + 55, w, 3);
  if (logo) ctx.drawImage(logo, 38, y + 4, 50, 50);
  ctx.fillStyle = "#fff"; ctx.font = `800 26px ${FONT}`; ctx.fillText(a.name.toUpperCase(), 98, y + 20);
  ctx.fillStyle = GOLD; ctx.font = `600 18px ${FONT}`; ctx.fillText(anchorTitleLine(a), 98, y + 43);
}

export default function GlobalStudio() {
  const { toast } = useToast();
  // the English page stays English: an Ethiopic topic left in storage is cleared
  const [p, setP] = useState<GlobalProject>(() => { const g = loadGlobal(); return /[\u1200-\u139F]/.test(g.topic) ? { ...g, topic: "" } : g; });
  const up = (patch: Partial<GlobalProject>) => setP((x) => ({ ...x, ...patch }));
  useEffect(() => saveGlobal(p), [p]);
  const a = GLOBAL_ANCHORS.find((x) => x.id === p.anchorId) || GLOBAL_ANCHORS[0];
  const [busy, setBusy] = useState("");
  const heads = useQuery<{ items: any[] }>({ queryKey: ["/api/global/headlines"], staleTime: 10 * 60 * 1000, refetchOnMount: "always", refetchOnWindowFocus: true, refetchInterval: 20 * 60 * 1000 });

  const voiceKey = p.pack ? `${a.id}|${spokenText(p.pack, a)}` : "";
  const voiceFresh = !!p.audioUrl && p.voiceKey === voiceKey;
  const segs = useMemo(() => (p.pack ? timeLines(spokenLines(p.pack, a), voiceFresh ? p.duration : Math.max(20, spokenText(p.pack, a).split(/\s+/).length / 2.4), voiceFresh ? p.marks : null) : []), [p.pack, a, voiceFresh, p.duration, p.marks]);
  const dur = segs.length ? segs[segs.length - 1].end : 0;
  const checks = viralChecks(p.pack, a, voiceFresh ? p.duration : 0, p.seconds);

  async function generate(src?: any) {
    const source = src || p.source;
    const topic = src ? src.title : p.topic || source?.title || "";
    if (!topic.trim()) { toast({ title: "Pick a headline or type a topic", variant: "destructive" }); return; }
    setBusy("pack");
    try {
      const pack = await postJSON<GlobalPack>("/api/global/pack", { topic, source, anchor: `${a.name}, ${a.title}`, seconds: p.seconds });
      setP((x) => ({ ...x, topic, source: source || null, pack, audioUrl: "", duration: 0, voiceKey: "", marks: null }));
      setBusy("");
      await makeVoice(pack); // voice straight away, so Preview and Export have sound
    } catch (e: any) { toast({ title: "Could not write the script", description: e.message, variant: "destructive" }); }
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

  // ---------- preview + recorder ----------
  const canvas = useRef<HTMLCanvasElement>(null);
  const useSet = p.studio === "mizan" && !!a.set;
  const photo = useImg(useSet ? a.set!.photo : a.photo), logo = useImg(LOGO);
  const audio = useRef<HTMLAudioElement | null>(null);
  const actx = useRef<{ ac: AudioContext; dest: MediaStreamAudioDestinationNode } | null>(null);
  const run = useRef<{ raf: number; t0: number; rec?: MediaRecorder } | null>(null);
  const [playing, setPlaying] = useState<"" | "play" | "rec">("");
  const [video, setVideo] = useState<{ url: string; ext: string; blob: Blob; name: string; converting?: boolean } | null>(null);
  const focus = useSet ? a.set!.focus : a.focus;
  const live = useRef({ photo, logo, a, pack: p.pack, segs, dur, focus });
  live.current = { photo, logo, a, pack: p.pack, segs, dur, focus };
  const tickerItems = useMemo(() => (heads.data?.items || []).slice(0, 8).map((h: any) => h.title), [heads.data]);

  const paint = (t: number, isPlaying: boolean) => {
    const c = canvas.current?.getContext("2d"); if (!c) return;
    const L = live.current;
    drawFrame(c, { t, dur: L.dur, photo: L.photo, logo: L.logo, a: L.a, pack: L.pack, segs: L.segs, ticker: L.pack?.ticker?.length ? L.pack.ticker : tickerItems, playing: isPlaying, focus: L.focus, set: L.focus !== L.a.focus });
  };
  useEffect(() => { if (!playing) paint(0, false); }, [photo, logo, a, p.pack, segs, playing, tickerItems, focus]);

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
    const r = run.current; if (!r) return;
    cancelAnimationFrame(r.raf); audio.current?.pause(); recAudio.current?.pause();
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
      paint(t, true);
      if (end) { stop(); return; }
      run.current!.raf = requestAnimationFrame(loop);
    };
    run.current = { raf: requestAnimationFrame(loop), t0, rec };
    setPlaying(record ? "rec" : "play");
  }
  useEffect(() => () => stop(), []);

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
  const shareVideo = async () => {
    if (!video) return;
    const r = await shareGlobalVideo(video.blob, video.name, postCaption);
    toast({ title: r.ok ? "Share" : "Could not share", description: r.message, variant: r.ok ? undefined : "destructive" });
  };

  const post = p.pack ? `${p.pack.title}\n\n${p.pack.caption}\n\n${p.pack.hashtags.filter(Boolean).join(" ")}` : "";
  const postCaption = p.pack ? `${p.pack.caption}\n\n${p.pack.hashtags.filter(Boolean).join(" ")}`.trim() : "";
  const [copied, setCopied] = useState(false);
  const copyPost = async () => { try { await navigator.clipboard.writeText(post); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked */ } };

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-5" lang="en" data-testid="page-global">
      <div className="flex items-center gap-3">
        <Globe2 className="h-7 w-7 text-primary" />
        <div><h1 className="text-xl font-bold">{GLOBAL_BRAND}</h1><p className="text-sm text-muted-foreground">English news for US & global audiences · TikTok · YouTube Shorts · Facebook Reels</p></div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <div className="space-y-5">
          {/* 1. Anchor */}
          <section className="rounded-xl border border-border bg-card p-4 space-y-3">
            <h2 className="font-semibold">1 · News anchor</h2>
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
              {GLOBAL_ANCHORS.map((x) => (
                <button key={x.id} type="button" onClick={() => up({ anchorId: x.id })} className={`overflow-hidden rounded-lg border-2 text-left ${x.id === a.id ? "border-primary" : "border-transparent"}`} data-testid={`button-global-anchor-${x.id}`}>
                  <img src={x.thumb} alt={x.name} className="aspect-[4/5] w-full object-cover" />
                  <div className={`px-1 py-1 text-center text-[11px] font-semibold leading-tight ${x.id === a.id ? "bg-primary text-primary-foreground" : "bg-secondary"}`}>{x.name}</div>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-xs font-medium">Studio:</span>
              <div className="inline-flex overflow-hidden rounded-full border border-border">
                <button type="button" onClick={() => up({ studio: "newsroom" })} className={`px-3 py-1 text-xs ${!useSet ? "bg-primary text-primary-foreground" : ""}`} data-testid="button-global-set-newsroom">Newsroom</button>
                <button type="button" onClick={() => up({ studio: "mizan" })} disabled={!a.set} className={`px-3 py-1 text-xs ${useSet ? "bg-primary text-primary-foreground" : ""} ${!a.set ? "opacity-40" : ""}`} data-testid="button-global-set-mizan">Mizan Media Studio</button>
              </div>
              {!a.set && <span className="text-[11px] text-muted-foreground">Mizan studio set available for Bereket Tesfaye and Liya Haile</span>}
            </div>
            <p className="text-sm"><b>{a.name}</b> — {anchorTitleLine(a)} <span className="text-xs text-muted-foreground">· voice: {a.voice.replace(/^en-US-|Neural$/g, "")}</span></p>
          </section>

          {/* 2. Story */}
          <section className="rounded-xl border border-border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">2 · Story — latest world headlines</h2>
              <Button variant="ghost" size="sm" onClick={() => heads.refetch()} disabled={heads.isFetching} data-testid="button-global-refresh"><RefreshCw className={`h-4 w-4 ${heads.isFetching ? "animate-spin" : ""}`} /></Button>
            </div>
            <div className="max-h-72 space-y-1 overflow-y-auto">
              {(heads.data?.items || []).slice(0, 15).map((h: any) => (
                <button key={h.id} type="button" onClick={() => generate(h)} disabled={!!busy} className="w-full rounded-lg border border-border px-3 py-2 text-left text-sm hover:bg-secondary" data-testid={`button-headline-${h.id}`}>
                  <div className="font-medium">{h.title}</div>
                  <div className="text-xs text-muted-foreground">{h.source} · {new Date(h.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</div>
                </button>
              ))}
              {heads.isLoading && <p className="text-sm text-muted-foreground">Loading headlines…</p>}
            </div>
            <div className="flex gap-2">
              <Input value={p.topic} onChange={(e) => up({ topic: e.target.value, source: null })} placeholder="Or type your own story in English…" data-testid="input-global-topic" />
              <select value={p.seconds} onChange={(e) => up({ seconds: Number(e.target.value) })} className="rounded-md border border-border bg-background px-2 text-sm" data-testid="select-global-length">
                {GLOBAL_LENGTHS.map((s) => <option key={s} value={s}>{lengthLabel(s)}</option>)}
              </select>
              <Button onClick={() => generate()} disabled={!!busy} data-testid="button-global-generate">{busy === "pack" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Write</Button>
            </div>
          </section>

          {/* 3. Script + post */}
          {p.pack && (
            <section className="rounded-xl border border-border bg-card p-4 space-y-3">
              <h2 className="font-semibold">3 · Script & post</h2>
              <label className="block text-xs font-medium">3-second hook</label>
              <Input value={p.pack.hook} onChange={(e) => editPack({ hook: e.target.value })} data-testid="input-global-hook" />
              <label className="block text-xs font-medium">Body (one sentence per line)</label>
              <Textarea rows={6} value={p.pack.body.join("\n")} onChange={(e) => editPack({ body: e.target.value.split("\n") })} data-testid="input-global-body" />
              <label className="block text-xs font-medium">Closing question (CTA)</label>
              <Input value={p.pack.cta} onChange={(e) => editPack({ cta: e.target.value })} data-testid="input-global-cta" />
              <div className="grid gap-3 sm:grid-cols-2">
                <div><label className="block text-xs font-medium">BREAKING banner</label><Input value={p.pack.banner} onChange={(e) => editPack({ banner: e.target.value })} data-testid="input-global-banner" /></div>
                <div><label className="block text-xs font-medium">Post title</label><Input value={p.pack.title} onChange={(e) => editPack({ title: e.target.value })} data-testid="input-global-title" /></div>
              </div>
              <label className="block text-xs font-medium">Caption</label>
              <Textarea rows={3} value={p.pack.caption} onChange={(e) => editPack({ caption: e.target.value })} data-testid="input-global-caption" />
              <label className="block text-xs font-medium">Hashtags (3–5)</label>
              <Input value={p.pack.hashtags.join(" ")} onChange={(e) => editPack({ hashtags: e.target.value.split(" ") })} data-testid="input-global-hashtags" />
              <p className="text-xs text-muted-foreground">Sign-off read at the end: “I'm {a.name}, for {GLOBAL_BRAND}.”</p>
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
              <Button onClick={() => start(true)} disabled={!p.pack || !!busy || !!playing} data-testid="button-global-render">{playing === "rec" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Export video</Button>
            </div>
            {voiceFresh && <p className="text-center text-xs text-muted-foreground">Voice: {a.voice.replace(/^en-US-|Neural$/g, "").replace("Multilingual", " (natural)")} · {fmtSec(p.duration)}</p>}
            {playing === "rec" && <p className="text-center text-xs text-muted-foreground">Recording in real time ({fmtSec(dur)}) — keep this tab open and the screen on.</p>}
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
          <div className="hidden">
          </div>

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
