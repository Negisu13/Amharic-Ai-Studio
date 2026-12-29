// Music / lyrics video maker: a 9:16 video as long as the song, with a title + producer cover, an audio-reactive background,
// karaoke-style synchronized Amharic lyrics inside the TikTok safe zone, a permanent AI badge, then export -> post.
import { ComplianceGate, type GatePayload } from "@/components/ComplianceGate";
import { shareVideoFile } from "@/lib/share";
import { useEffect, useMemo, useRef, useState } from "react";
import { media, postJSON } from "@/lib/studio";
import { authHeaders, API_BASE } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Slider } from "@/components/ui/slider";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Loader2, Upload, Play, Square, Video, Download, Send, Copy, Check } from "lucide-react";

const W = 720, H = 1280;
const FONT = `"Noto Sans Ethiopic", "Noto Sans", sans-serif`;
const COVER = 2.4; // seconds the full cover card is shown at the very start
type Theme = { id: string; am: string; c: [string, string, string]; ray: [string, string]; motif: "hearts" | "stars" | "dust" | "rain" | "sun" | "notes"; ai: string; kw: RegExp };
const THEMES: Theme[] = [
  { id: "love", am: "ፍቅር", c: ["#4a0f2a", "#26081a", "#0d0309"], ray: ["#ff5c8a", "#ffb3c7"], motif: "hearts", ai: "romantic Ethiopian love song mood, warm sunset, rose petals, soft bokeh, couple silhouette from far away", kw: /ፍቅር|ልብ|ውዴ|ናፍቆት|ፍቅሬ|love/i },
  { id: "country", am: "ሀገር / ሀገር ወዳድነት", c: ["#0b3a1c", "#2b2a07", "#2e0a0a"], ray: ["#2fb67a", "#E0B53A"], motif: "stars", ai: "proud Ethiopian landscape, green yellow and red light, highlands and Addis Ababa skyline at golden hour, waving flag colours", kw: /ሀገር|ኢትዮጵያ|ባንዲራ|ወገን|አገር|country/i },
  { id: "culture", am: "ባህል / ትውፊት", c: ["#4a2a0a", "#2a1707", "#0f0803"], ray: ["#E0B53A", "#c9702b"], motif: "dust", ai: "Ethiopian traditional culture, woven textile patterns, coffee ceremony, warm earth tones, handcrafted details", kw: /ባህል|ትውፊት|ቡና|ባህላዊ|culture/i },
  { id: "hope", am: "ተስፋ / ተነሳሽነት", c: ["#0f2a52", "#3a2a5a", "#7a3a22"], ray: ["#ffd54a", "#ff9a5c"], motif: "sun", ai: "hopeful sunrise over mountains, golden light, open road, inspiring cinematic landscape", kw: /ተስፋ|ብርሃን|ነገ|ጎህ|hope/i },
  { id: "friend", am: "ጓደኝነት / ደስታ", c: ["#0b3a3a", "#173d2a", "#07130f"], ray: ["#4ee0c0", "#ffd54a"], motif: "notes", ai: "joyful friends celebrating at sunset, colourful lights, festive happy atmosphere, no clear faces", kw: /ጓደኛ|ደስታ|ሰላም|ፈገግታ|friend/i },
  { id: "sad", am: "ናፍቆት / ሀዘን", c: ["#14233a", "#0c1522", "#05080e"], ray: ["#6f8fbf", "#a9b8d6"], motif: "rain", ai: "melancholic rainy evening, blue tones, window with raindrops, city lights blurred, nostalgic mood", kw: /ሀዘን|እንባ|ማጣት|ትዝታ|sad/i },
  { id: "other", am: "ሌላ", c: ["#0b3a2c", "#07201a", "#030b09"], ray: ["#1F8A5B", "#E0B53A"], motif: "dust", ai: "elegant abstract music visualiser, green and gold light, soft glow", kw: /$^/ },
];
const PLATFORMS = [
  { id: "TikTok", label: "TikTok" }, { id: "YouTube Shorts", label: "YouTube Shorts" },
  { id: "Instagram Reels", label: "Instagram Reels" }, { id: "Facebook Reels", label: "Facebook Reels" },
];

export type LyricTrack = { url: string; title: string; lyrics: string };
export type VideoExport = { name: string; title: string; caption: string; hashtags: string[]; cg?: string };
type Cue = { text: string; start: number; end: number };

const TS = /^\[\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)\s*\]\s*/; // Lyria writes "[4.0:8.0] line" (start:end in seconds)
const LRC = /^\[\s*(\d{1,3})\s*:\s*([0-5]\d(?:\.\d{1,3})?)\s*\]\s*/; // standard lyrics "[mm:ss] line" / "[mm:ss.xx] line" (start only)
/** empty or leftover timestamp brackets at the start of a line: [:]  []  [00:00]  [00:00.00]  [4.0:8.0] (several in a row too) */
const STAMP = /^\s*\[[\d\s:.,]*\]\s*/;
const cleanLine = (l: string) => { let x = l.trim(); for (let k = 0; k < 4 && STAMP.test(x); k++) x = x.replace(STAMP, "").trim(); return x; };
const isTag = (l: string) => /^[\[(].{0,30}[\])]$/.test(l) || /^#+\s/.test(l); // [Verse 1], (Chorus), # heading
/** Lyric lines as shown on screen: timestamps and stray [:] removed, section tags and empty lines dropped (Amharic text untouched). */
export const lyricLines = (raw: string): string[] =>
  String(raw || "").split(/\r?\n/).map(cleanLine).filter((l) => l && !isTag(l));

/** Real timestamps in the lyrics: Lyria "[4.0:8.0] text" (start:end) or standard "[mm:ss(.xx)] text" (start; ends at the next line). */
export function timedCues(raw: string, dur = 0): Cue[] {
  const out: { text: string; start: number; end?: number }[] = [];
  for (const l0 of String(raw || "").split(/\r?\n/)) {
    const l = l0.trim(), text = cleanLine(l); if (!text || isTag(text)) continue;
    const lm = l.match(LRC), m = l.match(TS);
    const lrcStart = lm ? parseInt(lm[1], 10) * 60 + parseFloat(lm[2]) : NaN;
    // "[01:23]" is minutes:seconds unless that would be past the song's end (then it is Lyria start:end seconds)
    if (lm && !/\./.test(lm[1]) && (!dur || lrcStart <= dur + 1)) out.push({ text, start: lrcStart });
    else if (m && parseFloat(m[2]) > parseFloat(m[1])) out.push({ text, start: parseFloat(m[1]), end: parseFloat(m[2]) });
  }
  out.sort((a, b) => a.start - b.start);
  return out.map((c, i) => ({ text: c.text, start: c.start, end: c.end ?? Math.max(c.start + 0.5, out[i + 1]?.start ?? (dur > c.start ? Math.min(dur, c.start + 6) : c.start + 5)) }));
}
/** Tap-to-sync: the tapped lines start exactly where they were tapped; any lines not tapped yet are spread after the last tap. */
function tappedCues(lines: string[], taps: number[], dur: number, tail: number): Cue[] {
  const n = Math.min(taps.length, lines.length); if (n < 1) return [];
  const rest = lines.slice(n), lastStart = taps[n - 1];
  const restCues = rest.length ? makeCues(rest, dur, Math.min(dur * 0.95, lastStart + Math.max(2, Math.min(6, (lines[n - 1].length + 6) / 8))), tail) : [];
  const head = lines.slice(0, n).map((text, i) => ({ text, start: taps[i], end: i + 1 < n ? taps[i + 1] : restCues[0]?.start ?? Math.min(dur || lastStart + 5, lastStart + 6) }));
  return [...head, ...restCues];
}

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
  const [producer, setProducer] = useState("Negisu Sisay • ሚዛን ሚዲያ");
  const [lead, setLead] = useState(6);
  const [tail, setTail] = useState(4);
  const [logoSc, setLogoSc] = useState(1);
  const [themeId, setThemeId] = useState("other");
  const [bgUrl, setBgUrl] = useState("");
  const [bgBusy, setBgBusy] = useState(false);
  const [lyrics, setLyrics] = useState("");
  const [dur, setDur] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState("");
  const [caption, setCaption] = useState("");
  const [tags, setTags] = useState("#ሙዚቃ #ኢትዮጵያ #MizanMedia #AIMusic");
  const [post, setPost] = useState(false);
  const [res, setRes] = useState<Record<string, { ok: boolean; message: string }>>({});
  const [sending, setSending] = useState("");
  const [copied, setCopied] = useState(false);
  // Mizan Heal Patrol: the video is only exported (and posted) after title, lyrics, caption and tags pass the check
  const [cgTok, setCgTok] = useState<string | null>(null);
  const [aiLbl, setAiLbl] = useState(true); // AI music + permanent "AI" badge
  const cgRef = useRef(""); cgRef.current = cgTok || "";
  const [pubTok, setPubTok] = useState("");
  const session = useRef(`music-${Math.random().toString(36).slice(2, 10)}`);

  const [logoOv, setLogoOv] = useState<string>(() => { try { return localStorage.getItem("lyricsLogo") || ""; } catch { return ""; } });
  const [logoBusy, setLogoBusy] = useState(false);
  const logo = useImg(logoOv || logoUrl || "./brand/mizan-media-logo.png");
  const bgImg = useImg(bgUrl);
  const theme = THEMES.find((x) => x.id === themeId) || THEMES[THEMES.length - 1];
  const cv = useRef<HTMLCanvasElement>(null);
  const aud = useRef<HTMLAudioElement | null>(null);
  const actx = useRef<{ ctx: AudioContext; dest: MediaStreamAudioDestinationNode; an: AnalyserNode; src: MediaElementAudioSourceNode } | null>(null);
  const raf = useRef(0);
  const rec = useRef<{ r: MediaRecorder; chunks: Blob[]; mime: string } | null>(null);
  const st = useRef<any>({});

  const lines = useMemo(() => lyricLines(lyrics), [lyrics]);
  const timed = useMemo(() => timedCues(lyrics, dur), [lyrics, dur]);
  // sync: tapped start times win, then timestamps in the lyrics, then an even spread; the offset moves every line.
  // The preview and the exported video read the same cues against audio.currentTime, so they can't differ.
  const [offset, setOffset] = useState(0);
  const [taps, setTaps] = useState<number[]>([]);
  const [tapping, setTapping] = useState(false);
  const syncKey = track ? `lyricsSync:${track.url}` : "";
  const cues = useMemo(() => {
    const base = taps.length >= 1 && lines.length ? tappedCues(lines, taps, dur, tail) : timed.length >= 2 ? timed : makeCues(lines, dur, lead, tail);
    return offset ? base.map((c) => ({ ...c, start: Math.max(0, c.start + offset), end: Math.max(0.2, c.end + offset) })) : base;
  }, [taps, timed, lines, dur, lead, tail, offset]);
  useEffect(() => { // remember the sync for this track
    if (!syncKey) return;
    try { localStorage.setItem(syncKey, JSON.stringify({ offset, taps, n: lines.length })); } catch { /* ignore */ }
  }, [syncKey, offset, taps, lines.length]);
  st.current = { title, producer, cues, logo, dur, logoSc, theme, bgImg };

  useEffect(() => {
    if (!open || !track) return;
    setTitle(track.title); setLyrics(track.lyrics || ""); setTapping(false);
    try { const sv = JSON.parse(localStorage.getItem(`lyricsSync:${track.url}`) || "null"); setOffset(Number(sv?.offset) || 0); setTaps(Array.isArray(sv?.taps) && sv.n === lyricLines(track.lyrics || "").length ? sv.taps.map(Number).filter(Number.isFinite) : []); } catch { setOffset(0); setTaps([]); } setBgUrl(""); setThemeId((THEMES.find((x) => x.kw.test(track.lyrics || "")) || THEMES[THEMES.length - 1]).id); setFile(""); setPost(false); setRes({}); setPlaying(false);
    setCaption(`${track.title} 🎵\nፕሮዲውሰር / Producer: Negisu Sisay • ሚዛን ሚዲያ`);
    const a = new Audio(); a.crossOrigin = "anonymous"; a.preload = "auto"; a.src = media(track.url);
    a.onloadedmetadata = () => setDur(a.duration || 0);
    a.onended = () => { if (rec.current) stopRec(); setPlaying(false); setTapping(false); };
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
    const t = a ? a.currentTime : 0; const { title: ti, producer: pr, cues: cs, logo: lg, dur: du, logoSc: ls0, theme: th, bgImg: bg } = st.current;
    // background: deep green / gold with slow rays and audio-reactive glow
    const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, th.c[0]); g.addColorStop(0.55, th.c[1]); g.addColorStop(1, th.c[2]); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    if (bg && bg.width) { const sc = Math.max(W / bg.width, H / bg.height) * (1.04 + 0.04 * Math.sin(t * 0.2)); ctx.drawImage(bg, (W - bg.width * sc) / 2, (H - bg.height * sc) / 2, bg.width * sc, bg.height * sc); ctx.fillStyle = "rgba(0,0,0,0.38)"; ctx.fillRect(0, 0, W, H); }
    let bins = new Uint8Array(0); if (actx.current) { bins = new Uint8Array(actx.current.an.frequencyBinCount); actx.current.an.getByteFrequencyData(bins); }
    const energy = bins.length ? bins.slice(0, 12).reduce((s, v) => s + v, 0) / (12 * 255) : 0.12;
    ctx.save(); ctx.translate(W / 2, 560); ctx.globalAlpha = 0.07 + energy * 0.12;
    for (let i = 0; i < 9; i++) { ctx.rotate((Math.PI * 2) / 9); ctx.fillStyle = i % 2 ? th.ray[1] : th.ray[0]; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-90, -1100); ctx.lineTo(90, -1100); ctx.fill(); }
    ctx.restore(); ctx.save(); ctx.translate(W / 2, 560); ctx.rotate(t * 0.05); ctx.restore();
    const rg = ctx.createRadialGradient(W / 2, 640, 40, W / 2, 640, 520 + energy * 180); rg.addColorStop(0, `rgba(224,181,58,${0.16 + energy * 0.3})`); rg.addColorStop(1, "rgba(224,181,58,0)"); ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 26; i++) {
      const sp = 1 + (i % 4), x0 = (i * 137.5) % W;
      const up = th.motif === "rain" ? -1 : 1; const y = up === 1 ? H - ((i * 211 + t * 30 * sp) % H) : ((i * 211 + t * 260) % H);
      const x = th.motif === "rain" ? x0 : (x0 + Math.sin(t * 0.8 + i) * 30 + t * 6 * (i % 3)) % W; const r = 4 + (i % 4) * 3; ctx.save(); ctx.translate(x, y); ctx.globalAlpha = 0.25 + (i % 5) * 0.08;
      if (th.motif === "hearts") { ctx.fillStyle = i % 2 ? "#ff7aa2" : "#ffd1dc"; ctx.scale(r / 8, r / 8); ctx.beginPath(); ctx.moveTo(0, 3); ctx.bezierCurveTo(-9, -4, -4, -11, 0, -5); ctx.bezierCurveTo(4, -11, 9, -4, 0, 3); ctx.fill(); }
      else if (th.motif === "stars") { ctx.fillStyle = ["#2fb67a", "#ffd54a", "#e4572e"][i % 3]; ctx.rotate(t * 0.4 + i); ctx.beginPath(); for (let k = 0; k < 10; k++) { const rad = k % 2 ? r * 0.45 : r; const an = (Math.PI / 5) * k; ctx.lineTo(Math.cos(an) * rad, Math.sin(an) * rad); } ctx.closePath(); ctx.fill(); }
      else if (th.motif === "rain") { ctx.strokeStyle = "#a9b8d6"; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-3, 22 + (i % 3) * 8); ctx.stroke(); }
      else if (th.motif === "sun") { ctx.fillStyle = "#ffe08a"; ctx.beginPath(); ctx.arc(0, 0, r * 0.6, 0, 7); ctx.fill(); }
      else if (th.motif === "notes") { ctx.fillStyle = i % 2 ? "#ffd54a" : "#4ee0c0"; ctx.font = `700 ${r * 3}px ${FONT}`; ctx.fillText("♪", 0, 0); }
      else { ctx.fillStyle = "rgba(255,214,102,0.8)"; ctx.beginPath(); ctx.arc(0, 0, r * 0.35, 0, 7); ctx.fill(); }
      ctx.restore();
    }
    // visualizer strip
    const n = 36; for (let i = 0; i < n; i++) { const v = bins.length ? bins[Math.floor((i / n) * bins.length * 0.8)] / 255 : 0.1 + 0.05 * Math.sin(t * 3 + i); const h = 8 + v * 90; const x = 60 + i * ((W - 120) / n); ctx.fillStyle = i % 2 ? "#E0B53A" : "#2fb67a"; rr(ctx, x, 975 - h, 10, h, 5); ctx.fill(); }
    // progress
    if (du > 0) { ctx.fillStyle = "rgba(255,255,255,0.18)"; ctx.fillRect(60, 996, W - 120, 5); ctx.fillStyle = "#E0B53A"; ctx.fillRect(60, 996, ((W - 120) * t) / du, 5); }

    const brand = (alpha: number) => {
      ctx.save(); ctx.globalAlpha = alpha;
      if (lg && lg.width && Math.abs(lg.width / lg.height - 1) < 0.12) { const s = 150 * ls0, cx = W - 110 - s / 2, cy = 150 + s / 2, cw = lg.width * 0.84, ch = lg.height * 0.84; ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, s / 2, 0, Math.PI * 2); ctx.clip(); ctx.drawImage(lg, (lg.width - cw) / 2, (lg.height - ch) / 2, cw, ch, cx - s / 2, cy - s / 2, s, s); ctx.restore(); ctx.beginPath(); ctx.arc(cx, cy, s / 2, 0, Math.PI * 2); ctx.strokeStyle = "#E0B53A"; ctx.lineWidth = 3; ctx.stroke(); }
      else if (lg && lg.width) { const lw = Math.min(150 * ls0, (lg.width / lg.height) * 120 * ls0), lh = (lg.height / lg.width) * lw; ctx.drawImage(lg, W - 110 - lw, 150, lw, lh); }
      else { ctx.fillStyle = "rgba(6,8,14,0.78)"; rr(ctx, W - 110 - 180 * ls0, 150, 180 * ls0, 56 * ls0, 10 * ls0); ctx.fill(); ctx.strokeStyle = "#E0B53A"; ctx.lineWidth = 2.5; ctx.stroke(); ctx.fillStyle = "#fff"; ctx.font = `900 ${Math.round(26 * ls0)}px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("MIZAN MEDIA", W - 110 - 90 * ls0, 150 + 28 * ls0); }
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
        const r = await fetch(`${API_BASE}/api/export?ext=${ext}&video=1`, { method: "POST", headers: { "Content-Type": blob.type, ...authHeaders(), ...(cgRef.current ? { "x-compliance": cgRef.current } : {}) }, body: blob });
        if (!r.ok) throw new Error(((await r.json().catch(() => null))?.message || "").slice(0, 200) || `HTTP ${r.status}`); const j = await r.json(); setFile(j.name); setPost(true); setPubTok(j.publish_token || "");
        // finished: hand the video with its title, producer credit, caption and hashtags to the "ready to post?" prompt
        onExported({ name: j.name, title, caption: fullCaption(), hashtags: tagList(), cg: j.publish_token || "" }); onOpenChange(false);
      } catch (e: any) { toast({ title: "ቪዲዮው አልወጣም", description: String(e?.message || e).slice(0, 200), variant: "destructive" }); }
      finally { setBusy(false); }
    };
    try { x.r.stop(); } catch { setBusy(false); }
  };
  const stopAll = () => { if (rec.current) { rec.current.r.onstop = null; try { rec.current.r.stop(); } catch {} rec.current = null; } aud.current?.pause(); setPlaying(false); setTapping(false); };
  // Tap to Sync: plays the song from the start; each tap marks "this line starts now" (exact audio.currentTime)
  const startTap = async () => { setTaps([]); setTapping(true); await start(false); };
  const tap = () => { const a = aud.current; if (!a || !tapping) return; setTaps((x) => (x.length < lines.length ? [...x, Math.max(0, a.currentTime - offset)] : x)); };

  const genBg = async () => {
    setBgBusy(true);
    try { const r = await postJSON<{ url: string }>("/api/image", { studio: "song", topic: `${theme.ai}. Song title: ${title}` }); setBgUrl(r.url); }
    catch (e: any) { toast({ title: "ጀርባ ምስል አልተሰራም", description: String(e?.message || e).slice(0, 200), variant: "destructive" }); }
    finally { setBgBusy(false); }
  };
  const pickLogo = () => {
    const i = document.createElement("input"); i.type = "file"; i.accept = "image/*";
    i.onchange = async () => {
      const f = i.files?.[0]; if (!f) return; setLogoBusy(true);
      try {
        const ext = (f.name.split(".").pop() || "png").toLowerCase();
        const r = await fetch(`${API_BASE}/api/upload?ext=${encodeURIComponent(ext)}`, { method: "POST", headers: { "Content-Type": f.type || "image/png", ...authHeaders() }, body: f });
        if (!r.ok) throw new Error((await r.text()).slice(0, 160)); const u = (await r.json()).url; setLogoOv(u); try { localStorage.setItem("lyricsLogo", u); } catch {}
      } catch (e: any) { toast({ title: "ሎጎው አልተጫነም", description: String(e?.message || e).slice(0, 200), variant: "destructive" }); }
      finally { setLogoBusy(false); }
    };
    i.click();
  };
  const pickBg = () => {
    const i = document.createElement("input"); i.type = "file"; i.accept = "image/*";
    i.onchange = async () => {
      const f = i.files?.[0]; if (!f) return; setBgBusy(true);
      try {
        const ext = (f.name.split(".").pop() || "jpg").toLowerCase();
        const r = await fetch(`${API_BASE}/api/upload?ext=${encodeURIComponent(ext)}`, { method: "POST", headers: { "Content-Type": f.type || "image/jpeg", ...authHeaders() }, body: f });
        if (!r.ok) throw new Error((await r.text()).slice(0, 160)); setBgUrl((await r.json()).url);
      } catch (e: any) { toast({ title: "ፎቶው አልተጫነም", description: String(e?.message || e).slice(0, 200), variant: "destructive" }); }
      finally { setBgBusy(false); }
    };
    i.click();
  };
  const tagList = () => { const t = tags.split(/[\s,]+/).map((x) => x.replace(/^#*/, "")).filter(Boolean); if (!t.some((x) => /^ai/i.test(x))) t.push("AIgenerated"); return t.map((x) => `#${x}`); };
  const fullCaption = () => {
    const base = caption.trim() || title;
    const credit = producer.trim() && !base.includes(producer.trim()) ? `\nፕሮዲውሰር / Producer: ${producer.trim()}` : "";
    return `${base}${credit}\n\n🤖 በ AI የተሰራ / AI-generated`;
  };
  const cgPayload = useMemo<GatePayload>(() => ({ ref: session.current, lang: "am", title: title || "ሙዚቃ", caption: fullCaption(), hashtags: tagList(), script: lyrics.slice(0, 6000) }), [title, caption, producer, tags, lyrics]); // eslint-disable-line react-hooks/exhaustive-deps
  const send = async (platforms: string[]) => {
    setSending(platforms.length > 1 ? "all" : platforms[0]);
    try {
      const r = await fetch(`${API_BASE}/api/publish`, { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders(), ...(pubTok ? { "x-compliance": pubTok } : {}) }, body: JSON.stringify({ video: `/api/media/${file}`, platforms, caption: fullCaption(), title, hashtags: tagList() }) });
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
                <Button className="flex-1" onClick={() => start(true)} disabled={busy || !dur || !cgTok} data-testid="button-lyrics-record">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />} {busy ? "እየወጣ ነው..." : "ቪዲዮ አውጣ"}</Button>
              </>) : <Button className="w-full" variant="destructive" onClick={stopAll}><Square className="h-4 w-4" /> አቁም</Button>}
            </div>
            {dur > 0 && <p className="text-center text-xs text-muted-foreground">ርዝመት {Math.floor(dur / 60)}:{String(Math.floor(dur % 60)).padStart(2, "0")} — ቪዲዮው እስኪያልቅ ድረስ መጠበቅ ያስፈልጋል</p>}
          </div>
          <div className="space-y-3">
            <div className="space-y-1.5 rounded-lg border border-border p-2.5">
              <div className="text-sm font-medium">ዘፈኑ ስለ ምንድን ነው?</div>
              <div className="flex flex-wrap gap-1.5">{THEMES.map((x) => <button key={x.id} type="button" onClick={() => setThemeId(x.id)} className={`rounded-full border px-3 py-1 text-xs ${themeId === x.id ? "border-primary bg-primary text-primary-foreground" : "border-border"}`} data-testid={`theme-${x.id}`}>{x.am}</button>)}</div>
              <p className="text-[11px] text-muted-foreground">ከግጥሙ ተገምቷል — ካልተስማማህ ቀይር። ቀለሙና የሚንሳፈፉ ምልክቶች (ልብ፣ ኮከብ፣ ዝናብ…) ከርዕሱ ጋር ይመጣጠናሉ።</p>
              <Button size="sm" variant="secondary" onClick={genBg} disabled={bgBusy} data-testid="button-lyrics-bg">{bgBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} AI ጀርባ ምስል አምርት</Button>
              <Button size="sm" variant="secondary" className="ml-2" onClick={pickBg} disabled={bgBusy} data-testid="button-lyrics-bg-upload"><Upload className="h-4 w-4" /> የራሴን ፎቶ ጫን</Button>
              {bgUrl && <button type="button" className="ml-2 text-xs underline" onClick={() => setBgUrl("")}>አስወግድ</button>}
            </div>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="የሙዚቃው/የቪዲዮው ርዕስ" data-testid="input-lyrics-title" />
            <Input value={producer} onChange={(e) => setProducer(e.target.value)} placeholder="የአምራች ስም (Producer)" data-testid="input-lyrics-producer" />
            {timed.length >= 2 && !taps.length && <p className="text-xs text-primary">✓ የግጥሙ ጊዜ ከሙዚቃው ራሱ ተወስዷል።</p>}
            <div className="space-y-2 rounded-lg border border-border p-2.5" data-testid="panel-lyrics-sync">
              <div className="text-sm font-medium">የግጥም ጊዜ ማስተካከያ (Sync)</div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span>ማዘግያ / Offset:</span>
                <Button size="sm" variant="outline" onClick={() => setOffset((o) => Math.round((o - 0.5) * 10) / 10)} data-testid="button-lyrics-offset-minus">−0.5ሰ</Button>
                <span className="min-w-[3.5rem] text-center font-mono" data-testid="text-lyrics-offset">{offset > 0 ? "+" : ""}{offset.toFixed(1)}ሰ</span>
                <Button size="sm" variant="outline" onClick={() => setOffset((o) => Math.round((o + 0.5) * 10) / 10)} data-testid="button-lyrics-offset-plus">+0.5ሰ</Button>
                {offset !== 0 && <button type="button" className="underline" onClick={() => setOffset(0)}>0</button>}
              </div>
              <p className="text-[11px] text-muted-foreground">ግጥሙ ከዘፋኙ ቀድሞ ከታየ <b>+</b>ን ይጫኑ፤ ዘግይቶ ከታየ <b>−</b>ን ይጫኑ።</p>
              {!tapping ? (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" onClick={startTap} disabled={busy || !dur || playing || !lines.length} data-testid="button-lyrics-tap-start">👆 Tap to Sync</Button>
                  {taps.length > 0 && <Button size="sm" variant="ghost" onClick={() => setTaps([])} data-testid="button-lyrics-tap-clear">የመታሁትን ጊዜ አጥፋ ({taps.length}/{lines.length})</Button>}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Button className="h-14 w-full text-base" onClick={tap} disabled={taps.length >= lines.length} data-testid="button-lyrics-tap">
                    {taps.length < lines.length ? <>መስመር {taps.length + 1}/{lines.length} ሲጀመር ይጫኑ</> : "✓ ሁሉም መስመሮች ተመዝግበዋል"}
                  </Button>
                  <p className="truncate text-[11px] text-muted-foreground">ቀጣዩ፦ {lines[taps.length] || "—"}</p>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setTaps((x) => x.slice(0, -1))} disabled={!taps.length} data-testid="button-lyrics-tap-undo">↶ መልስ</Button>
                    <Button size="sm" variant="outline" onClick={stopAll} data-testid="button-lyrics-tap-done">ጨርስ</Button>
                  </div>
                </div>
              )}
              {!tapping && taps.length > 0 && <p className="text-xs text-primary">✓ {taps.length} መስመሮች በመታ ተስተካክለዋል{taps.length < lines.length ? " (የቀሩት በራስ ተከፋፍለዋል)" : ""}።</p>}
            </div>
            <div className="space-y-1 text-xs"><div>ግጥሙ የሚጀምርበት ሰከንድ: {lead}ሰ (ጊዜ ከሌለው ግጥም ብቻ ይሰራል)</div><Slider min={0} max={Math.max(30, Math.round(dur / 3))} step={1} value={[lead]} onValueChange={(v) => setLead(v[0])} /></div>
            <div className="space-y-1 text-xs"><div>መጨረሻ ላይ ያለ ሙዚቃ ብቻ: {tail}ሰ</div><Slider min={0} max={30} step={1} value={[tail]} onValueChange={(v) => setTail(v[0])} /></div>
            <div className="space-y-1 text-xs"><div className="flex items-center justify-between"><span>የሎጎ መጠን: {Math.round(logoSc * 100)}%</span><Button size="sm" variant="secondary" onClick={pickLogo} disabled={logoBusy} data-testid="button-lyrics-logo-upload"><Upload className="h-4 w-4" /> ሎጎ ቀይር</Button></div><Slider min={0.3} max={2.2} step={0.1} value={[logoSc]} onValueChange={(v) => setLogoSc(v[0])} data-testid="slider-lyrics-logo" /></div>
            <Textarea rows={5} value={lyrics} onChange={(e) => setLyrics(e.target.value)} placeholder="ግጥም (እያንዳንዱ መስመር በየተራ ይታያል)" data-testid="input-lyrics-text" />
            <Textarea rows={2} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="መግለጫ" />
            <Input value={tags} onChange={(e) => setTags(e.target.value)} />
            <ComplianceGate module="prank_music" payload={cgPayload} onToken={setCgTok} aiLabeled={aiLbl} onAiLabeled={setAiLbl} />
            {!cgTok && !file && <p className="text-xs text-red-600" data-testid="text-lyrics-locked">🔒 «ቪዲዮ አውጣ» የሚከፈተው ፍተሻው ሲያልፍ ብቻ ነው።</p>}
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
                <Button size="sm" className="w-full" onClick={async () => { const r = await shareVideoFile(file, `${fullCaption()}\n\n${tagList().join(" ")}`); toast({ title: r.ok ? "ማጋራት" : "ማጋራት አልተቻለም", description: r.message, variant: r.ok ? undefined : "destructive" }); }} data-testid="button-share-video"><Send className="h-4 w-4" /> ወደ TikTok አጋራ (ስልክ)</Button>
                <Button size="sm" variant="secondary" className="w-full" disabled={!!sending} onClick={() => send(PLATFORMS.map((p) => p.id))} data-testid="button-post-all">{sending === "all" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} ለአራቱም ላክ</Button>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" asChild><a href={media(`/api/download/${file}`)} download><Download className="h-4 w-4" /> አውርድ</a></Button>
                  <Button size="sm" variant="outline" onClick={async () => { await navigator.clipboard.writeText(`${fullCaption()}\n\n${tagList().join(" ")}`).catch(() => {}); setCopied(true); }}><Copy className="h-4 w-4" /> {copied ? "ተቀድቷል" : "መግለጫ ቅዳ"}</Button>
                  <Button size="sm" variant="outline" onClick={() => { onExported({ name: file, title, caption: fullCaption(), hashtags: tagList(), cg: pubTok }); onOpenChange(false); }} data-testid="button-lyrics-handoff">ወደ ማጽደቅና መላክ ገጽ</Button>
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
