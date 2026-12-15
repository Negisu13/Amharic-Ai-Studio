// Music / lyrics video maker: a 9:16 video as long as the song, with a title + producer cover, an audio-reactive background,
// karaoke-style synchronized Amharic lyrics inside the TikTok safe zone, a permanent AI badge, then export -> post.
import { useEffect, useMemo, useRef, useState } from "react";
import { media } from "@/lib/studio";
import { authHeaders, API_BASE } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Slider } from "@/components/ui/slider";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Loader2, Play, Square, Video, Download, Send, Copy, Check } from "lucide-react";

const W = 720, H = 1280;
const FONT = `"Noto Sans Ethiopic", "Noto Sans", sans-serif`;
const COVER = 2.4; // seconds the full cover card is shown at the very start
const PLATFORMS = [
  { id: "TikTok", label: "TikTok" }, { id: "YouTube Shorts", label: "YouTube Shorts" },
  { id: "Instagram Reels", label: "Instagram Reels" }, { id: "Facebook Reels", label: "Facebook Reels" },
];

export type LyricTrack = { url: string; title: string; lyrics: string };
export type VideoExport = { name: string; title: string; caption: string; hashtags: string[] };
type Cue = { text: string; start: number; end: number };

/** Strip section tags ([Verse 1], (Chorus)) and empty lines. */
export const lyricLines = (raw: string): string[] =>
  String(raw || "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^[\[(].{0,30}[\])]$/.test(l) && !/^#+\s/.test(l));

/** Spread lines across [lead, dur - tail] in proportion to their length (Lyria returns no timestamps; the lead-in slider fixes drift). */
export function makeCues(lines: string[], dur: number, lead: number, tail: number): Cue[] {
  if (!lines.length || dur <= 0) return [];
  const a = Math.min(Math.max(0, lead), dur * 0.6), b = Math.max(a + lines.length * 1.2, dur - Math.max(0, tail));
  const wts = lines.map((l) => Math.max(8, l.length) + 6); const sum = wts.reduce((x, y) => x + y, 0);
  let t = a; return lines.map((text, i) => { const len = ((Math.min(b, dur) - a) * wts[i]) / sum; const c = { text, start: t, end: t + len }; t += len; return c; });
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = text.split(/\s+/).filter(Boolean); const out: string[] = []; let cur = "";
  for (const w of words) { const t = cur ? cur + " " + w : w; if (cur && ctx.measureText(t).width > maxW) { out.push(cur); cur = w; } else cur = t; }
  if (cur) out.push(cur); return out;
}
const rr = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
const ease = (x: number) => x * x * (3 - 2 * x);

function useImg(url?: string) {
  const [im, setIm] = useState<HTMLImageElement | null>(null);
  useEffect(() => { if (!url) return setIm(null); const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => setIm(i); i.onerror = () => setIm(null); i.src = media(url); }, [url]);
  return im;
}

export function LyricsVideo({ open, onOpenChange, track, logoUrl, onExported }: { open: boolean; onOpenChange: (v: boolean) => void; track: LyricTrack | null; logoUrl?: string; onExported: (r: VideoExport) => void }) {
  const { toast } = useToast();
  const [title, setTitle] = useState("");
  const [producer, setProducer] = useState("Negisu Sisay • የቲክቶክ ሚዛን");
  const [lead, setLead] = useState(6);
  const [tail, setTail] = useState(4);
  const [logoSc, setLogoSc] = useState(1);
  const [lyrics, setLyrics] = useState("");
  const [dur, setDur] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState("");
  const [caption, setCaption] = useState("");
  const [tags, setTags] = useState("#ሙዚቃ #ኢትዮጵያ #TikTokMizan #AIMusic");
  const [post, setPost] = useState(false);
  const [res, setRes] = useState<Record<string, { ok: boolean; message: string }>>({});
  const [sending, setSending] = useState("");
  const [copied, setCopied] = useState(false);

  const logo = useImg(logoUrl);
  const cv = useRef<HTMLCanvasElement>(null);
  const aud = useRef<HTMLAudioElement | null>(null);
  const actx = useRef<{ ctx: AudioContext; dest: MediaStreamAudioDestinationNode; an: AnalyserNode; src: MediaElementAudioSourceNode } | null>(null);
  const raf = useRef(0);
  const rec = useRef<{ r: MediaRecorder; chunks: Blob[]; mime: string } | null>(null);
  const st = useRef<any>({});

  const lines = useMemo(() => lyricLines(lyrics), [lyrics]);
  const cues = useMemo(() => makeCues(lines, dur, lead, tail), [lines, dur, lead, tail]);
  st.current = { title, producer, cues, logo, dur, logoSc };

  useEffect(() => {
    if (!open || !track) return;
    setTitle(track.title); setLyrics(track.lyrics || ""); setFile(""); setPost(false); setRes({}); setPlaying(false);
    setCaption(`${track.title} 🎵\nፕሮዲውሰር / Producer: Negisu Sisay • የቲክቶክ ሚዛን`);
    const a = new Audio(); a.crossOrigin = "anonymous"; a.preload = "auto"; a.src = media(track.url);
    a.onloadedmetadata = () => setDur(a.duration || 0);
    a.onended = () => { if (rec.current) stopRec(); setPlaying(false); };
    aud.current = a; actx.current = null; setDur(0);
    return () => { a.pause(); try { actx.current?.ctx.close(); } catch {} actx.current = null; aud.current = null; };
  }, [open, track]);

  const graph = () => {
    if (actx.current) return actx.current;
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const src = ctx.createMediaElementSource(aud.current as HTMLAudioElement); const an = ctx.createAnalyser(); an.fftSize = 128; an.smoothingTimeConstant = 0.78;
    const dest = ctx.createMediaStreamDestination(); src.connect(an); an.connect(dest);
    actx.current = { ctx, dest, an, src }; return actx.current;
  };

  const draw = () => {
    const c = cv.current; const a = aud.current; if (!c) return; const ctx = c.getContext("2d")!;
    const t = a ? a.currentTime : 0; const { title: ti, producer: pr, cues: cs, logo: lg, dur: du, logoSc: ls0 } = st.current;
    // background: deep green / gold with slow rays and audio-reactive glow
    const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "#0b3a2c"); g.addColorStop(0.55, "#07201a"); g.addColorStop(1, "#030b09"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    let bins = new Uint8Array(0); if (actx.current) { bins = new Uint8Array(actx.current.an.frequencyBinCount); actx.current.an.getByteFrequencyData(bins); }
    const energy = bins.length ? bins.slice(0, 12).reduce((s, v) => s + v, 0) / (12 * 255) : 0.12;
    ctx.save(); ctx.translate(W / 2, 560); ctx.globalAlpha = 0.07 + energy * 0.12;
    for (let i = 0; i < 9; i++) { ctx.rotate((Math.PI * 2) / 9); ctx.fillStyle = i % 2 ? "#E0B53A" : "#1F8A5B"; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-90, -1100); ctx.lineTo(90, -1100); ctx.fill(); }
    ctx.restore(); ctx.save(); ctx.translate(W / 2, 560); ctx.rotate(t * 0.05); ctx.restore();
    const rg = ctx.createRadialGradient(W / 2, 640, 40, W / 2, 640, 520 + energy * 180); rg.addColorStop(0, `rgba(224,181,58,${0.16 + energy * 0.3})`); rg.addColorStop(1, "rgba(224,181,58,0)"); ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 26; i++) { const x = (i * 137.5 + t * 14 * (1 + (i % 3))) % W, y = (H - ((i * 211 + t * 30 * (1 + (i % 4))) % H)); ctx.fillStyle = `rgba(255,214,102,${0.12 + (i % 5) * 0.05})`; ctx.beginPath(); ctx.arc(x, y, 2 + (i % 3), 0, 7); ctx.fill(); }
    // visualizer strip
    const n = 36; for (let i = 0; i < n; i++) { const v = bins.length ? bins[Math.floor((i / n) * bins.length * 0.8)] / 255 : 0.1 + 0.05 * Math.sin(t * 3 + i); const h = 8 + v * 90; const x = 60 + i * ((W - 120) / n); ctx.fillStyle = i % 2 ? "#E0B53A" : "#2fb67a"; rr(ctx, x, 975 - h, 10, h, 5); ctx.fill(); }
    // progress
    if (du > 0) { ctx.fillStyle = "rgba(255,255,255,0.18)"; ctx.fillRect(60, 996, W - 120, 5); ctx.fillStyle = "#E0B53A"; ctx.fillRect(60, 996, ((W - 120) * t) / du, 5); }

    const brand = (alpha: number) => {
      ctx.save(); ctx.globalAlpha = alpha;
      if (lg && lg.width) { const lw = Math.min(150 * ls0, (lg.width / lg.height) * 120 * ls0), lh = (lg.height / lg.width) * lw; ctx.drawImage(lg, W - 110 - lw, 150, lw, lh); }
      else { ctx.fillStyle = "rgba(6,8,14,0.78)"; rr(ctx, W - 110 - 180 * ls0, 150, 180 * ls0, 56 * ls0, 10 * ls0); ctx.fill(); ctx.strokeStyle = "#E0B53A"; ctx.lineWidth = 2.5; ctx.stroke(); ctx.fillStyle = "#fff"; ctx.font = `900 ${Math.round(26 * ls0)}px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("TIKTOK MIZAN", W - 110 - 90 * ls0, 150 + 28 * ls0); }
      ctx.restore();
    };
    const cover = t < COVER ? 1 : Math.max(0, 1 - (t - COVER) / 0.5);
    const compact = 1 - cover;
    // compact header (after the cover)
    if (compact > 0) {
      ctx.save(); ctx.globalAlpha = compact; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
      ctx.font = `800 34px ${FONT}`; let ts = ti; while (ctx.measureText(ts).width > 440 && ts.length > 6) ts = ts.slice(0, -2); if (ts !== ti) ts += "…";
      ctx.fillStyle = "#fff"; ctx.fillText(ts, 40, 270); ctx.font = `600 22px ${FONT}`; ctx.fillStyle = "#ffd54a"; ctx.fillText(`🎤 ${pr}`.slice(0, 40), 40, 306); ctx.restore();
    }
    // lyrics (karaoke): previous (dim) / current (large, progressive gold fill) / next (dim)
    const idx = cs.findIndex((c: Cue) => t >= c.start && t < c.end);
    const lyricAlpha = compact;
    if (lyricAlpha > 0 && cs.length) {
      const cur = idx >= 0 ? idx : (t < cs[0].start ? -1 : cs.length - 1);
      const show = (i: number, y: number, size: number, alpha: number, prog: number) => {
        if (i < 0 || i >= cs.length) return; ctx.save(); ctx.globalAlpha = alpha * lyricAlpha; ctx.font = `800 ${size}px ${FONT}`; ctx.textAlign = "left"; ctx.textBaseline = "middle";
        const ls = wrap(ctx, cs[i].text, 520); const lh = size * 1.28; const all = ls.join(" ").split(" "); let wi = 0; const total = all.length;
        ls.forEach((ln, li) => {
          const ws = ln.split(" "); const lw = ctx.measureText(ln).width; let x = (W - 100 - lw) / 2 + 20; const yy = y + (li - (ls.length - 1) / 2) * lh;
          ws.forEach((w) => { const on = prog > (wi + 0.35) / total; ctx.shadowColor = "rgba(0,0,0,0.9)"; ctx.shadowBlur = 8; ctx.fillStyle = on ? "#ffd54a" : "#ffffff"; ctx.fillText(w, x, yy); x += ctx.measureText(w + " ").width; wi++; });
        });
        ctx.restore();
      };
      const p = idx >= 0 ? (t - cs[idx].start) / (cs[idx].end - cs[idx].start) : cur >= 0 && t >= cs[cur].end ? 1 : 0;
      const fadeIn = idx >= 0 ? Math.min(1, (t - cs[idx].start) / 0.3) : 1;
      show(cur - 1, 520, 30, 0.38, 1); show(cur, 650 + (1 - ease(fadeIn)) * 24, 50, cur < 0 ? 0 : fadeIn, p); show(cur + 1, 800, 30, 0.45, 0);
      if (cur < 0) { ctx.save(); ctx.globalAlpha = 0.8 * lyricAlpha; ctx.fillStyle = "#fff"; ctx.font = `700 34px ${FONT}`; ctx.textAlign = "center"; ctx.fillText("♪ ♪ ♪", W / 2 - 40, 650); ctx.restore(); }
    }
    // full cover card at the very start (this is also the first frame / thumbnail)
    if (cover > 0) {
      ctx.save(); ctx.globalAlpha = cover; ctx.fillStyle = "rgba(2,10,8,0.5)"; ctx.fillRect(0, 0, W, H);
      ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.font = `900 84px ${FONT}`; ctx.shadowColor = "rgba(0,0,0,0.85)"; ctx.shadowBlur = 14;
      let size = 84; while (size > 38) { ctx.font = `900 ${size}px ${FONT}`; if (wrap(ctx, ti, 580).length <= 3) break; size -= 4; }
      const tl = wrap(ctx, ti, 580); const lh = size * 1.2; const y0 = 560 - ((tl.length - 1) * lh) / 2;
      ctx.fillStyle = "#ffd54a"; ctx.fillRect(W / 2 - 60, y0 - size * 0.95, 120, 6);
      ctx.fillStyle = "#fff"; tl.forEach((l, i) => ctx.fillText(l, W / 2, y0 + i * lh));
      const yb = y0 + tl.length * lh + 40; ctx.font = `600 26px ${FONT}`; ctx.fillStyle = "rgba(255,255,255,0.75)"; ctx.fillText("ፕሮዲውሰር · Producer", W / 2, yb);
      ctx.font = `800 36px ${FONT}`; ctx.fillStyle = "#ffd54a"; wrap(ctx, pr, 600).forEach((l, i) => ctx.fillText(l, W / 2, yb + 50 + i * 44));
      ctx.restore();
    }
    brand(1);
    // permanent AI badge (safe zone)
    ctx.save(); ctx.font = `700 24px ${FONT}`; const lab = "AI · በ AI የተሰራ"; const tw = ctx.measureText(lab).width; ctx.fillStyle = "rgba(0,0,0,0.62)"; rr(ctx, 34, 150, tw + 44, 44, 22); ctx.fill();
    ctx.fillStyle = "#ffd54a"; ctx.beginPath(); ctx.arc(56, 172, 8, 0, 7); ctx.fill(); ctx.fillStyle = "#fff"; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(lab, 74, 173); ctx.restore();
  };
  useEffect(() => { if (!open) return; const loop = () => { draw(); raf.current = requestAnimationFrame(loop); }; raf.current = requestAnimationFrame(loop); return () => cancelAnimationFrame(raf.current); }, [open, track]);

  const start = async (record: boolean) => {
    const a = aud.current; if (!a) return; const g = graph(); await g.ctx.resume();
    try { g.src.disconnect(); } catch {} g.src.connect(g.an); if (!record) g.src.connect(g.ctx.destination);
    a.currentTime = 0;
    if (record) {
      const stream = (cv.current as HTMLCanvasElement).captureStream(30); g.dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
      const mime = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"].find((m) => (window as any).MediaRecorder?.isTypeSupported?.(m)) || "";
      const r = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 4_000_000 } : undefined); const chunks: Blob[] = [];
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data); rec.current = { r, chunks, mime: mime || "video/webm" }; r.start(250);
      draw(); // make sure the first recorded frame is the cover
    }
    await a.play(); setPlaying(true); setFile(""); setPost(false);
  };
  const stopRec = () => {
    const x = rec.current; if (!x) return; rec.current = null; aud.current?.pause(); setPlaying(false); setBusy(true);
    x.r.onstop = async () => {
      try {
        const ext = x.mime.includes("mp4") ? "mp4" : "webm"; const blob = new Blob(x.chunks, { type: x.mime });
        const r = await fetch(`${API_BASE}/api/export?ext=${ext}&video=1`, { method: "POST", headers: { "Content-Type": blob.type, ...authHeaders() }, body: blob });
        if (!r.ok) throw new Error((await r.text()).slice(0, 200)); const j = await r.json(); setFile(j.name); setPost(true);
      } catch (e: any) { toast({ title: "ቪዲዮው አልወጣም", description: String(e?.message || e).slice(0, 200), variant: "destructive" }); }
      finally { setBusy(false); }
    };
    try { x.r.stop(); } catch { setBusy(false); }
  };
  const stopAll = () => { if (rec.current) { rec.current.r.onstop = null; try { rec.current.r.stop(); } catch {} rec.current = null; } aud.current?.pause(); setPlaying(false); };

  const tagList = () => { const t = tags.split(/[\s,]+/).map((x) => x.replace(/^#*/, "")).filter(Boolean); if (!t.some((x) => /^ai/i.test(x))) t.push("AIgenerated"); return t.map((x) => `#${x}`); };
  const fullCaption = () => `${caption.trim() || title}\n\n🤖 በ AI የተሰራ / AI-generated`;
  const send = async (platforms: string[]) => {
    setSending(platforms.length > 1 ? "all" : platforms[0]);
    try {
      const r = await fetch(`${API_BASE}/api/publish`, { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders() }, body: JSON.stringify({ video: `/api/media/${file}`, platforms, caption: fullCaption(), title, hashtags: tagList() }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({ message: r.statusText }))).message);
      const j = await r.json(); const m: any = { ...res }; (j.results || []).forEach((x: any) => (m[x.platform] = { ok: x.ok, message: x.message }));
      setRes(m); try { await navigator.clipboard.writeText(`${fullCaption()}\n\n${tagList().join(" ")}`); setCopied(true); } catch {}
    } catch (e: any) { toast({ title: "መላክ አልተሳካም", description: String(e?.message || e).slice(0, 200), variant: "destructive" }); }
    finally { setSending(""); }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) stopAll(); onOpenChange(v); }}>
      <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-3xl" data-testid="dialog-lyrics-video">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Video className="h-5 w-5 text-primary" /> የሙዚቃ ቪዲዮ ስራ</DialogTitle>
          <DialogDescription>9:16 ቪዲዮ በዘፈኑ ርዝመት፤ ሽፋን (ርዕስና አምራች) በመጀመሪያው ፍሬም፣ ከዚያ ግጥሙ ሲዘፈን በጽሑፍ ይታያል።</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-[minmax(0,260px)_1fr]">
          <div className="space-y-2">
            <canvas ref={cv} width={W} height={H} className="w-full rounded-lg border border-border bg-black" data-testid="canvas-lyrics" />
            <div className="flex gap-2">
              {!playing ? (<>
                <Button className="flex-1" variant="secondary" onClick={() => start(false)} disabled={busy || !dur} data-testid="button-lyrics-play"><Play className="h-4 w-4" /> ተጫወት</Button>
                <Button className="flex-1" onClick={() => start(true)} disabled={busy || !dur} data-testid="button-lyrics-record">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />} {busy ? "እየወጣ ነው..." : "ቪዲዮ አውጣ"}</Button>
              </>) : <Button className="w-full" variant="destructive" onClick={stopAll}><Square className="h-4 w-4" /> አቁም</Button>}
            </div>
            {dur > 0 && <p className="text-center text-xs text-muted-foreground">ርዝመት {Math.floor(dur / 60)}:{String(Math.floor(dur % 60)).padStart(2, "0")} — ቪዲዮው እስኪያልቅ ድረስ መጠበቅ ያስፈልጋል</p>}
          </div>
          <div className="space-y-3">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="የሙዚቃው/የቪዲዮው ርዕስ" data-testid="input-lyrics-title" />
            <Input value={producer} onChange={(e) => setProducer(e.target.value)} placeholder="የአምራች ስም (Producer)" data-testid="input-lyrics-producer" />
            <div className="space-y-1 text-xs"><div>ግጥሙ የሚጀምርበት ሰከንድ: {lead}ሰ (ከሙዚቃው መግቢያ ጋር እንዲገጥም አስተካክል)</div><Slider min={0} max={Math.max(30, Math.round(dur / 3))} step={1} value={[lead]} onValueChange={(v) => setLead(v[0])} /></div>
            <div className="space-y-1 text-xs"><div>መጨረሻ ላይ ያለ ሙዚቃ ብቻ: {tail}ሰ</div><Slider min={0} max={30} step={1} value={[tail]} onValueChange={(v) => setTail(v[0])} /></div>
            <div className="space-y-1 text-xs"><div>የሎጎ መጠን: {Math.round(logoSc * 100)}%</div><Slider min={0.3} max={2.2} step={0.1} value={[logoSc]} onValueChange={(v) => setLogoSc(v[0])} data-testid="slider-lyrics-logo" /></div>
            <Textarea rows={5} value={lyrics} onChange={(e) => setLyrics(e.target.value)} placeholder="ግጥም (እያንዳንዱ መስመር በየተራ ይታያል)" data-testid="input-lyrics-text" />
            <Textarea rows={2} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="መግለጫ" />
            <Input value={tags} onChange={(e) => setTags(e.target.value)} />
            {post && file && (
              <div className="space-y-2 rounded-lg border-2 border-primary p-3" data-testid="panel-lyrics-post">
                <div className="text-sm font-semibold">ቪዲዮው ተዘጋጅቷል! ወደ Post ልምራህ?</div>
                <div className="grid grid-cols-2 gap-2">
                  {PLATFORMS.map((p) => (
                    <div key={p.id} className="space-y-1">
                      <Button size="sm" className="w-full" variant={res[p.id]?.ok ? "secondary" : "default"} disabled={!!sending} onClick={() => send([p.id])} data-testid={`button-post-${p.id.split(" ")[0].toLowerCase()}`}>
                        {sending === p.id ? <Loader2 className="h-4 w-4 animate-spin" /> : res[p.id]?.ok ? <Check className="h-4 w-4" /> : <Send className="h-4 w-4" />} {p.label}
                      </Button>
                      {res[p.id] && <p className={`text-[11px] ${res[p.id].ok ? "text-primary" : "text-muted-foreground"}`}>{res[p.id].message}</p>}
                    </div>
                  ))}
                </div>
                <Button size="sm" variant="secondary" className="w-full" disabled={!!sending} onClick={() => send(PLATFORMS.map((p) => p.id))} data-testid="button-post-all">{sending === "all" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} ለአራቱም ላክ</Button>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" asChild><a href={media(`/api/download/${file}`)} download><Download className="h-4 w-4" /> አውርድ</a></Button>
                  <Button size="sm" variant="outline" onClick={async () => { await navigator.clipboard.writeText(`${fullCaption()}\n\n${tagList().join(" ")}`).catch(() => {}); setCopied(true); }}><Copy className="h-4 w-4" /> {copied ? "ተቀድቷል" : "መግለጫ ቅዳ"}</Button>
                  <Button size="sm" variant="outline" onClick={() => { onExported({ name: file, title, caption: fullCaption(), hashtags: tagList() }); onOpenChange(false); }} data-testid="button-lyrics-handoff">ወደ ማጽደቅና መላክ ገጽ</Button>
                </div>
                <p className="text-[11px] text-muted-foreground">ያልተገናኘ መድረክ ካለ «አውርድና በእጅ ጫን» ይላል፤ መግለጫው ራሱ ይቀዳል — በመተግበሪያው ውስጥ ለጥፈው።</p>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
