// Amharic page — SERVER render. The browser sends a small JSON description (script lines with timings, the voice file
// already on the server, presenter, backdrop, pictures, settings); everything is drawn and encoded here with FFmpeg
// (720×1280, 24 fps, ultrafast) and the cached Mizan intro/outro is joined by stream copy. No video upload from the phone.
// Own module: the other pages, the preview and the old phone export are untouched.
import express, { type Express, type RequestHandler } from "express";
import { spawn, execFile } from "child_process";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import type { SKRSContext2D, Image, Canvas } from "@napi-rs/canvas";
// loaded lazily: if the native canvas package is missing, only this server render is off (the phone export takes over)
let NC: typeof import("@napi-rs/canvas") | null = null;
const createCanvas = (w: number, h: number) => NC!.createCanvas(w, h);
const loadImage = (f: string) => NC!.loadImage(f);
import { bumperFile } from "./bumpers";
import { STUDIO3D, drawStudioScreens, deskTransform } from "@shared/studioScreens";
import { drawDeskProps } from "@shared/deskProps";
import { channelsOf, channelItemWidth, drawChannelItem } from "@shared/tickerChannels";
import { mouthTarget, mouthStep, blinkAt, headPose } from "@shared/presenterMotion";
import { SPLIT as VSPLIT, drawMediaBadge, MEDIA_BADGE_Y } from "@shared/viralDraw";
import type { ViralSettings } from "@shared/viralPlan";
import { prepareViral, type ViralKit } from "./viralServerRender";

const W = 720, H = 1280, FPS = 24;
const PAD = 1.08, BW = Math.round(W * PAD / 2) * 2, BH = Math.round(H * PAD / 2) * 2;   // base stills are a bit larger: slow camera drift by cropping
const F = "MizanEthiopic, MizanLatin";   // Ge'ez letters + a Latin/digits companion (the Ethiopic font has no 0-9)
const ENC = ["-c:v", "libx264", "-preset", "ultrafast", "-tune", "fastdecode", "-crf", "25", "-pix_fmt", "yuv420p", "-r", String(FPS), "-g", String(FPS * 2), "-threads", "0"];
/** locked studio export: near-lossless 1080×1920 so the studio lights, walls and text stay sharp */
const ENC_HQ = ["-c:v", "libx264", "-preset", "superfast", "-crf", "16", "-pix_fmt", "yuv420p", "-r", String(FPS), "-g", String(FPS * 2), "-threads", "0"];
const SHOTS: { kind: "wide" | "ots" | "full" | "anchor"; len: number }[] = [{ kind: "wide", len: 6 }, { kind: "ots", len: 5 }, { kind: "full", len: 7 }, { kind: "anchor", len: 6 }];

type Seg = { text: string; start: number; end: number; speaker?: "A" | "B"; kind?: "hook" | "body" | "cta"; words?: [number, number][] };
type Req = {
  segments: Seg[]; duration: number; audioUrl: string;
  headline: string; tag?: string; live?: string; tickerLabel?: string; ticker?: string[]; brand?: string;
  /** ticker: picked headlines (default) / our channels with icons / hidden */
  tickerMode?: "news" | "social" | "off"; tickerChannels?: string[];
  backdrop?: string; seated?: boolean; presenterA?: string; presenterB?: string; nameA?: string; nameB?: string; roleA?: string; panel?: boolean;
  pictures?: string[]; pictureLabels?: string[]; bgVideoUrl?: string; accent?: string; logo?: boolean; smartCuts?: boolean; camera?: boolean;
  music?: { url?: string; style?: string; volume?: number } | null; bumpers?: boolean; keyFact?: string;
  /** Creative Viral Director plan (locked studio only): beats, cards, map, pop-ups, poll, sounds */
  viral?: ViralSettings; safeTop?: number;
};
type Job = { state: "running" | "done" | "error"; pct: number; stage: string; name?: string; err?: string; at: number };

function ff(args: string[], timeoutMs = 10 * 60_000): Promise<void> {
  return new Promise((ok, bad) => {
    const p = spawn("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...args]); let e = "";
    p.stderr.on("data", (d) => (e += d));
    const t = setTimeout(() => { try { p.kill("SIGKILL"); } catch { /* ignore */ } }, timeoutMs);
    p.on("close", (c) => { clearTimeout(t); c === 0 ? ok() : bad(new Error(e.split("\n").filter(Boolean).slice(-3).join(" ").slice(0, 300) || `ffmpeg ${c}`)); });
    p.on("error", (er) => { clearTimeout(t); bad(er); });
  });
}
/** Frames drawn by a callback, piped raw into one H.264 clip (W×H, FPS). */
function rawClip(out: string, n: number, draw: (f: number) => Buffer): Promise<void> {
  return new Promise((ok, bad) => {
    const p = spawn("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${W}x${H}`, "-r", String(FPS), "-i", "pipe:0",
      "-c:v", "libx264", "-preset", "ultrafast", "-crf", "20", "-pix_fmt", "yuv420p", out]);
    let e = ""; p.stderr.on("data", (d) => (e += d)); p.on("error", bad);
    p.on("close", (c) => (c === 0 ? ok() : bad(new Error(e.slice(-300) || `ffmpeg ${c}`))));
    p.stdin.on("error", () => {});
    (async () => { for (let f = 0; f < n; f++) { if (!p.stdin.write(draw(f))) await new Promise((r) => p.stdin.once("drain", r)); } p.stdin.end(); })().catch(bad);
  });
}
/** A transparent, lossless clip (rgba frames of w×h) — the moving presenter laid over the still studio base. */
function rawAlphaClip(out: string, w: number, h: number, n: number, draw: (f: number) => Buffer): Promise<void> {
  return new Promise((ok, bad) => {
    const p = spawn("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${w}x${h}`, "-r", String(FPS), "-i", "pipe:0",
      "-c:v", "ffv1", "-pix_fmt", "bgra", out]);
    let e = ""; p.stderr.on("data", (d) => (e += d)); p.on("error", bad);
    p.on("close", (c) => (c === 0 ? ok() : bad(new Error(e.slice(-300) || `ffmpeg ${c}`))));
    p.stdin.on("error", () => {});
    (async () => { for (let f = 0; f < n; f++) { if (!p.stdin.write(draw(f))) await new Promise((r) => p.stdin.once("drain", r)); } p.stdin.end(); })().catch(bad);
  });
}
/** Voice loudness per frame, normalised by a slowly decaying peak — the same envelope the phone's fast export uses. */
async function voiceEnvelope(audio: string, frames: number): Promise<number[]> {
  if (!audio) return Array(frames).fill(0);
  const pcm: Buffer = await new Promise((ok) => execFile("ffmpeg", ["-v", "error", "-i", audio, "-ac", "1", "-ar", "24000", "-f", "s16le", "-"],
    { encoding: "buffer", maxBuffer: 512 << 20 }, (_e, o) => ok((o as Buffer) || Buffer.alloc(0))));
  const per = 24000 / FPS, out: number[] = [], dec = Math.pow(0.99, 30 / FPS); let peak = 0.02;
  for (let f = 0; f < frames; f++) {
    const a0 = Math.round(f * per), a1 = Math.min(pcm.length / 2, Math.round((f + 1) * per)); let s = 0;
    for (let i = a0; i < a1; i++) { const v = pcm.readInt16LE(i * 2) / 32768; s += v * v; }
    const rms = a1 > a0 ? Math.sqrt(s / (a1 - a0)) : 0; peak = Math.max(rms, peak * dec, 0.02);
    out.push(rms < 0.004 ? 0 : Math.min(1, rms / peak));
  }
  return out;
}
function probe(f: string): Promise<{ dur: number; video: boolean; audio: boolean; profile: string }> {
  return new Promise((ok) => {
    execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type,profile", "-of", "json", f], (_e, o) => {
      try { const j = JSON.parse(String(o)), st = j.streams || [];
        ok({ dur: Number(j.format?.duration) || 0, video: st.some((s: any) => s.codec_type === "video"), audio: st.some((s: any) => s.codec_type === "audio"), profile: String(st.find((s: any) => s.codec_type === "video")?.profile || "") }); }
      catch { ok({ dur: 0, video: false, audio: false, profile: "" }); }
    });
  });
}
function wrap(ctx: SKRSContext2D, text: string, max: number): string[] {
  const out: string[] = []; let cur = "";
  for (const w of String(text || "").trim().split(/\s+/).filter(Boolean)) { const nx = cur ? `${cur} ${w}` : w; if (ctx.measureText(nx).width > max && cur) { out.push(cur); cur = w; } else cur = nx; }
  if (cur) out.push(cur); return out;
}
function clip(lines: string[], n: number) { return lines.length > n ? [...lines.slice(0, n - 1), lines[n - 1].replace(/\s*\S*$/, "") + "…"] : lines; }
function rr(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, r: number) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
const save = (c: Canvas, f: string) => fs.writeFileSync(f, c.toBuffer("image/png"));
function cover(ctx: SKRSContext2D, img: Image, w: number, h: number, focusX = 0.5) {
  const s = Math.max(w / img.width, h / img.height), dw = img.width * s, dh = img.height * s;
  ctx.drawImage(img, (w - dw) * focusX, (h - dh) / 2, dw, dh);
}
/** the key phrase of a sentence (words around the first number, else its opening words) — same idea as the preview */
function keyPhrase(text: string) {
  const w = String(text || "").replace(/[“”"«»()]/g, "").split(/\s+/).filter(Boolean);
  const n = w.findIndex((x) => /\d|[፩-፼]/.test(x));
  return (n >= 0 ? w.slice(Math.max(0, n - 2), n + 5) : w.slice(0, 7)).join(" ").replace(/[።፣፤,;:.!?]+$/, "");
}
/** key-fact card text: the whole sentence being spoken (same rule as the preview) */
function keyFactOf(seg: Seg, t: number): string {
  const text = String(seg.text || "").replace(/[“”"«»]/g, "").trim();
  const sents = text.split(/(?<=[።?!፧])\s+/).filter(Boolean);
  if (sents.length <= 1) return text;
  const ws = seg.words;
  if (ws && ws.length === text.split(/\s+/).filter(Boolean).length) {
    let wi = ws.findIndex((w, i) => t < (ws[i + 1]?.[0] ?? Infinity)); if (wi < 0) wi = 0;
    let c = 0; for (const x of sents) { c += x.split(/\s+/).filter(Boolean).length; if (wi < c) return x; }
  }
  return sents.find((x) => /\d|[፩-፼]/.test(x)) || sents[0];
}
/** voice loudness → mouth open per frame */
async function mouthTrack(audio: string, t0: number, frames: number): Promise<boolean[]> {
  if (!audio) return Array(frames).fill(false);
  const pcm: Buffer = await new Promise((ok) => execFile("ffmpeg", ["-v", "error", "-ss", t0.toFixed(3), "-t", (frames / FPS + 0.1).toFixed(3), "-i", audio, "-ac", "1", "-ar", "16000", "-f", "s16le", "-"],
    { encoding: "buffer", maxBuffer: 64 << 20 }, (_e, o) => ok((o as Buffer) || Buffer.alloc(0))));
  const per = Math.round(16000 / FPS), rms: number[] = [];
  for (let f = 0; f < frames; f++) { let s = 0, c = 0; for (let i = f * per; i < Math.min((f + 1) * per, pcm.length / 2); i++) { const v = pcm.readInt16LE(i * 2) / 32768; s += v * v; c++; } rms.push(c ? Math.sqrt(s / c) : 0); }
  const p90 = [...rms].sort((a, b) => a - b)[Math.floor(rms.length * 0.9)] || 0.05;
  const open = rms.map((v) => v > Math.max(0.012, p90 * 0.33));
  for (let i = 1; i < open.length - 1; i++) if (open[i - 1] === open[i + 1]) open[i] = open[i - 1];
  return open;
}
function track(on: string, off: string, states: boolean[]): string {
  const out: string[] = []; let i = 0;
  while (i < states.length) { let j = i; while (j < states.length && states[j] === states[i]) j++; out.push(`file '${states[i] ? on : off}'`, `duration ${((j - i) / FPS).toFixed(4)}`); i = j; }
  out.push(`file '${states.length && states[states.length - 1] ? on : off}'`);
  return out.join("\n");
}

export function registerAmServerRender(app: Express, MEDIA: string, PUB: string, gate: RequestHandler) {
  const fontFile = path.join(PUB, "fonts", "NotoSansEthiopic-Bold.ttf"), latin = path.join(PUB, "fonts", "NotoSans-Bold.ttf");
  let fontsOk = false;
  import("@napi-rs/canvas").then((m) => {
    NC = m;
    if (fs.existsSync(fontFile)) fontsOk = !!m.GlobalFonts.registerFromPath(fontFile, "MizanEthiopic");
    if (fs.existsSync(latin)) m.GlobalFonts.registerFromPath(latin, "MizanLatin");
  }).catch((e) => console.error("[render-server] canvas unavailable — server render off:", (e as Error).message));
  const jobs = new Map<string, Job>();
  let running = 0;
  const local = (u?: string) => { const s = String(u || ""); if (!s) return "";
    const n = path.basename(s.split("?")[0]);
    if (/\/api\/(media|download)\//.test(s)) { const f = path.join(MEDIA, n); return fs.existsSync(f) ? f : ""; }
    const rel = s.replace(/^\.?\//, ""); const f = path.join(PUB, rel); return !rel.includes("..") && fs.existsSync(f) ? f : ""; };
  const cacheTs = new Map<string, Promise<string>>();
  function bumperTs(profile: string, OW = W, OH = H): Promise<string> {
    const prof = /baseline/i.test(profile) ? "baseline" : /high/i.test(profile) ? "high" : "main";
    const f = path.join(MEDIA, `am-srv-bumper-${prof}-${OW}x${OH}-${FPS}.ts`);
    if (fs.existsSync(f) && fs.statSync(f).size > 10000) return Promise.resolve(f);
    if (!cacheTs.has(f)) cacheTs.set(f, ff(["-i", bumperFile(PUB), "-an", "-c:v", "libx264", "-profile:v", prof, "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-r", String(FPS), "-g", String(FPS * 2),
      "-vf", `scale=${OW}:${OH}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${OW}:${OH}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`, "-bsf:v", "h264_mp4toannexb", "-f", "mpegts", f]).then(() => f).finally(() => cacheTs.delete(f)));
    return cacheTs.get(f)!;
  }

  app.post("/api/render-server", gate, express.json({ limit: "1mb" }), (req, res) => {
    const b = (req.body || {}) as Req;
    if (!Array.isArray(b.segments) || !b.segments.length) return res.status(400).json({ message: "ስክሪፕቱ ባዶ ነው።" });
    if (!NC || !fontsOk) return res.status(503).json({ message: "የሰርቨሩ መሣያ ዝግጁ አይደለም።" });
    if (running >= 2) return res.status(429).json({ message: "ሌሎች ቪዲዮዎች እየተሠሩ ነው — ትንሽ ቆይተው ይሞክሩ።" });
    const id = crypto.randomBytes(6).toString("hex"), job: Job = { state: "running", pct: 1, stage: "ዝግጅት…", at: Date.now() };
    jobs.set(id, job); running++;
    for (const [k, j] of Array.from(jobs)) if (Date.now() - j.at > 6 * 3600_000) jobs.delete(k);
    res.json({ job: id });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "amsr-"));
    render(b, dir, job).then((name) => { job.name = name; job.pct = 100; job.state = "done"; job.stage = "ተጠናቋል"; })
      .catch((e) => { job.state = "error"; job.err = String(e?.message || e).slice(0, 300); console.error("[render-server]", job.err); })
      .finally(() => { running--; fs.rmSync(dir, { recursive: true, force: true }); });
  });
  app.get("/api/render-server/:job", (req, res) => {
    const j = jobs.get(String(req.params.job));
    if (!j) return res.status(404).json({ message: "አልተገኘም።" });
    res.json({ state: j.state, pct: j.pct, stage: j.stage, name: j.name, download: j.name ? `/api/download/${j.name}` : undefined, error: j.err });
  });

  async function render(b: Req, dir: string, job: Job): Promise<string> {
    const voice = local(b.audioUrl);
    const vInfo = voice ? await probe(voice) : null;
    const lastEnd = Math.max(...b.segments.map((s) => Number(s.end) || 0));
    const total = Math.min(900, Math.max(3, vInfo?.dur || Number(b.duration) || lastEnd || 10) + 0.4);
    const accent = /^#[0-9a-f]{6}$/i.test(b.accent || "") ? b.accent! : "#E0B53A";
    const meta = JSON.parse(fs.readFileSync(path.join(PUB, "studio", "meta.json"), "utf8"));
    const spriteOf = (id?: string) => (id && meta[id] && fs.existsSync(path.join(PUB, "studio", `${id}-base.webp`)) ? id : "");
    const A = b.seated ? "" : spriteOf(b.presenterA) || spriteOf("selam");
    const B = b.panel && !b.seated ? spriteOf(b.presenterB) || spriteOf("dawit") : "";
    const bgVid = local(b.bgVideoUrl);
    job.stage = "ምስሎቹ እየተዘጋጁ ነው…"; job.pct = 3;

    // ---------- stills: studio base for each framing, sprites, chrome, subtitles, cards ----------
    const backdrop = local(b.backdrop) || path.join(PUB, "backdrops", "mizan-desk.jpg");
    // LOCKED 9:16 studio film: used as delivered at native 1080×1920 (no re-encode before compositing, no crop, no blur);
    // the graphics layer is built at 720×1280 on a transparent base and scaled to 1080×1920 with Lanczos on top of it
    const studioV = !bgVid && /\.webm$/i.test(backdrop) && fs.existsSync(backdrop) ? backdrop : "";
    const LOCK = studioV ? { w: 1080, h: 1920, dur: (await probe(studioV)).dur || 44.482 } : null;
    const bdImg = !LOCK && fs.existsSync(backdrop) ? await loadImage(backdrop) : null;
    const SY = LOCK ? 138 : 0, SEAT = { deskY: 795, ph: 500 }; // same numbers as STUDIO_VIDEO.seat in the client
    // photo presenters (real hands) in the locked studio move like in the phone preview: lips, blinks, breathing, head
    type Live = { pid: string; m: any; sc: number; ax: number; ay: number; sw: number; sh: number };
    type Frame = { live?: Live; base: string; mouth: Record<string, { on: string; off: string; x: number; y: number }>; blink: Record<string, { on: string; off: string; x: number; y: number }> };
    const frames: Record<"wide" | "close", Frame> = {} as any;
    for (const fr of ["wide", "close"] as const) {
      const c = createCanvas(BW, BH), x = c.getContext("2d");
      if (bdImg) {
        if (fr === "wide") { x.filter = "blur(18px)"; cover(x, bdImg, BW, BH); x.filter = "none"; const s = BW / bdImg.width, h = bdImg.height * s; x.drawImage(bdImg, 0, (BH - h) / 2 - 40, BW, h); if (h < BH * 0.7) { x.fillStyle = "rgba(0,0,0,0.25)"; x.fillRect(0, 0, BW, BH); } }
        else cover(x, bdImg, BW, BH, b.seated ? 0.5 : 0.5);
      } else if (!LOCK) { const g = x.createLinearGradient(0, 0, 0, BH); g.addColorStop(0, "#10261f"); g.addColorStop(1, "#050d0a"); x.fillStyle = g; x.fillRect(0, 0, BW, BH); }
      const fx: Frame = { base: path.join(dir, `base-${fr}.png`), mouth: {}, blink: {} };
      const people = [A, B].filter(Boolean);
      for (let k = 0; k < people.length; k++) {
        const pid = people[k], m = meta[pid];
        // locked studio film: the same seat as the phone preview — 500 px tall (layout units), behind the film's desk
        // (top edge y=795), static camera; otherwise the usual close / wide framing
        const seat = LOCK && people.length === 1;
        const offX = (BW - W) / 2, offY = Math.round((BH - H) * 0.35);
        // presenters with real arms and clasped hands: the whole figure, hair top at y=430, hands on the desk top (y≈798)
        const hands = seat && !!m.hands, hph = hands ? (798 - 430) / (((m.handsBottom ?? m.h) - m.headTop) / m.h) : 0;
        const sc = hands ? hph / m.h : seat ? SEAT.ph / 860 * (860 / m.h) : (fr === "close" ? 1.05 : 0.78) * (people.length > 1 ? 0.8 : 1) * (BW / 720);
        const sw = m.w * sc, sh = m.h * sc;
        const cx = seat ? offX + W / 2 - (m.cx - m.w / 2) * sc : people.length > 1 ? (k === 0 ? BW * 0.3 : BW * 0.7) : BW / 2;
        // the face sits in the upper third, clear of the subtitles and the headline box
        const ax = Math.round(cx - sw / 2), ay = hands ? Math.round(offY + 430 - (m.headTop / m.h) * hph) : seat ? Math.round(offY + SEAT.deskY - (860 - 18) * (SEAT.ph / 860)) : Math.round((fr === "close" ? BH * 0.285 : BH * 0.30) - m.mouthC[1] * sc);
        const img = await loadImage(path.join(PUB, "studio", `${pid}-base.webp`));
        // fade the waist into the studio
        const tmp = createCanvas(Math.round(sw), Math.round(sh)), tx = tmp.getContext("2d");
        tx.drawImage(img, 0, 0, sw, sh); tx.globalCompositeOperation = "destination-in";
        if (hands) { tx.fillStyle = "#000"; tx.fillRect(0, 0, sw, sh); } // whole figure, nothing clipped
        else if (seat) { const cut = offY + SEAT.deskY - ay; tx.fillStyle = "#000"; tx.fillRect(0, 0, sw, Math.max(0, cut)); } // hidden behind the desk
        else { const g = tx.createLinearGradient(0, sh * 0.62, 0, sh); g.addColorStop(0, "rgba(0,0,0,1)"); g.addColorStop(1, "rgba(0,0,0,0)"); tx.fillStyle = g; tx.fillRect(0, 0, sw, sh); }
        // script pages on the desk (under her hands) and the thin desk mic — the same drawing as the phone preview
        const props = (part: "papers" | "mic" | "all") => { x.save(); x.translate(offX, offY); drawDeskProps(x, { cx: W / 2, deskY: SEAT.deskY, part }); x.restore(); };
        if (hands) props("papers");
        const liveOk = hands && fs.existsSync(path.join(PUB, "studio", `${pid}-mouth-strip.webp`)) && !!m.jaw;
        if (liveOk) { fx.live = { pid, m, sc, ax: ax - offX, ay: ay - offY, sw, sh }; continue; } // drawn per frame (with the mic) in chunk()
        x.drawImage(tmp, ax, ay);
        if (seat) props(hands ? "mic" : "all");
        const key = k === 0 ? "A" : "B";
        for (const part of ["mouth", "blink"] as const) {
          const src = path.join(PUB, "studio", `${pid}-${part === "mouth" ? "base-mouth" : "blink"}.webp`); if (!fs.existsSync(src)) continue;
          const im = await loadImage(src), w2 = Math.round(im.width * sc), h2 = Math.round(im.height * sc);
          const on = createCanvas(w2, h2); on.getContext("2d").drawImage(im, 0, 0, w2, h2);
          const off = createCanvas(w2, h2);
          const fOn = path.join(dir, `${fr}-${key}-${part}.png`), fOff = path.join(dir, `${fr}-${key}-${part}-off.png`); save(on, fOn); save(off, fOff);
          const pos = part === "mouth" ? m.poses.base.mouth : m.poses.base.eyes;
          fx[part][key] = { on: fOn, off: fOff, x: Math.round(ax + pos[0] * sc), y: Math.round(ay + pos[1] * sc) };
        }
      }
      save(c, fx.base); frames[fr] = fx;
    }
    // chrome: tags, logo, headline lower-third, brand bar, ticker label
    const chrome = path.join(dir, "chrome.png");
    {
      const c = createCanvas(W, H), x = c.getContext("2d");
      x.font = `700 26px ${F}`; x.textBaseline = "middle";
      const tag = b.tag || "ዜና", live = b.live || "ቀጥታ ዘገባ", tw = x.measureText(tag).width + 36;
      x.fillStyle = "#c8102e"; rr(x, 22, 34, tw, 46, 8); x.fill(); x.fillStyle = "#fff"; x.fillText(tag, 40, 58);
      x.font = `700 22px ${F}`; const lw = x.measureText(live).width + 30; x.fillStyle = "rgba(0,0,0,0.85)"; rr(x, 22 + tw + 8, 34, lw, 46, 8); x.fill(); x.fillStyle = "#fff"; x.fillText(live, 22 + tw + 23, 58);
      if (b.logo !== false && !LOCK) { const lp = path.join(PUB, "brand", "mizan-logo-master.webp"); if (fs.existsSync(lp)) { const li = await loadImage(lp); x.shadowColor = "rgba(0,0,0,.5)"; x.shadowBlur = 16; x.drawImage(li, W - 150, 24, 128, 128); x.shadowBlur = 0; } }
      // headline
      // slim lower-third: the font shrinks until the whole headline fits on 2 lines (keeps the anchor in view)
      // locked studio: the bottom stack is compact and sits lower (SY), the headline is one line
      const maxL = LOCK ? 1 : 2;
      let hf = LOCK ? 26 : 32, hl: string[] = []; for (; hf >= (LOCK ? 18 : 22); hf -= 2) { x.font = `800 ${hf}px ${F}`; hl = wrap(x, b.headline || "", 560); if (hl.length <= maxL) break; }
      hl = clip(hl, maxL); x.textBaseline = "alphabetic";
      const lh = Math.round(hf * 1.25), boxH = 16 + hl.length * lh, by = 862 + SY - boxH;
      x.font = `700 20px ${F}`; const t2 = `• ${b.tag || "ዜና"}`, t2w = x.measureText(t2).width + 30;
      x.fillStyle = "#c8102e"; x.beginPath(); x.moveTo(36, by - 28); x.lineTo(36 + t2w + 14, by - 28); x.lineTo(36 + t2w, by); x.lineTo(36, by); x.fill();
      x.fillStyle = "#fff"; x.textBaseline = "middle"; x.fillText(t2, 48, by - 13);
      x.shadowColor = "rgba(0,0,0,.4)"; x.shadowBlur = 20; x.fillStyle = "#fff"; x.fillRect(36, by, 600, boxH); x.shadowBlur = 0;
      x.fillStyle = accent; x.fillRect(36, by, 9, boxH);
      x.fillStyle = "#111"; x.font = `800 ${hf}px ${F}`; x.textBaseline = "alphabetic"; hl.forEach((l, i) => x.fillText(l, 62, by + 8 + (i + 1) * lh - Math.round(hf * 0.28)));
      // brand bar + ticker label
      const bb = 872 + SY, bh2 = LOCK ? 30 : 36, tky = bb + bh2, tkh = LOCK ? 46 : 52;
      x.fillStyle = "rgba(6,14,24,0.92)"; x.fillRect(0, bb, W, bh2); x.fillStyle = "#1d4ed8"; x.fillRect(0, bb, 120, bh2);
      x.fillStyle = "#fff"; x.font = `700 ${LOCK ? 16 : 18}px ${F}`; x.textBaseline = "middle"; x.fillText(b.brand || "ሚዛን ሚዲያ", 14, bb + bh2 / 2);
      x.fillStyle = "#e5e7eb"; x.font = `600 ${LOCK ? 15 : 17}px ${F}`; x.fillText("MIZAN MEDIA · mmizanmedia.com", 136, bb + bh2 / 2);
      x.font = `700 ${LOCK ? 17 : 20}px ${F}`; const tl = `• ${b.tickerLabel || "ሰበር ዜና"}`, tlw = x.measureText(tl).width + 34;
      if (b.tickerMode !== "off") { // "ሙሉ በሙሉ ዝጋ": no ticker bar at all
        x.fillStyle = accent; x.fillRect(0, tky, W, tkh);
        x.fillStyle = "#c8102e"; x.beginPath(); x.moveTo(0, tky); x.lineTo(tlw + 14, tky); x.lineTo(tlw, tky + tkh); x.lineTo(0, tky + tkh); x.fill(); x.fillStyle = "#fff"; x.fillText(tl, 12, tky + tkh / 2);
      }
      // compact name tag (locked studio): bottom-left under the left wall, over the desk edge — same place as the preview
      if (LOCK && b.nameA && !b.panel) {
        const ny = 744; x.font = `700 22px ${F}`; x.textBaseline = "middle";
        const nw = Math.max(x.measureText(b.nameA).width, 120) + 30;
        x.fillStyle = "#fff"; rr(x, 24, ny, nw, 36, 5); x.fill(); x.fillStyle = accent; x.fillRect(24, ny, 6, 36);
        x.fillStyle = "#0f3d30"; x.fillText(b.nameA, 40, ny + 19);
        if (b.roleA) { x.font = `600 15px ${F}`; const rw = x.measureText(b.roleA).width + 24; x.fillStyle = "#0f3d30"; rr(x, 24, ny + 38, rw, 24, 5); x.fill(); x.fillStyle = "#fff"; x.fillText(b.roleA, 36, ny + 51); }
      }
      save(c, chrome);
      (job as any).tickerX = tlw + 16; (job as any).tickerY = tky; (job as any).tickerH = tkh;
    }
    const tickerX: number = (job as any).tickerX;
    // ticker text strip (scrolls)
    const tickerTxt = [...(b.ticker || []), b.headline].filter(Boolean).map((s) => String(s).trim()).join("   •   ") + "   •   ";
    const tickerPng = path.join(dir, "ticker.png"); let tickerW = 0;
    if (b.tickerMode === "off") { tickerW = 4; save(createCanvas(4, 4), tickerPng); } // nothing scrolls
    else if (b.tickerMode === "social") { // our channels: icon + address, the same drawing as the phone preview
      const th = (job as any).tickerH || 52, font = `800 ${LOCK ? 20 : 23}px ${F}`, ih = th * 0.78, chans = channelsOf(b.tickerChannels);
      const m = createCanvas(10, 10).getContext("2d"); m.font = font; const sepW = m.measureText("   •   ").width;
      const ws = chans.map((ch) => channelItemWidth(m, ch, ih, font)); tickerW = Math.min(16000, Math.ceil(ws.reduce((a, w) => a + w + sepW, 0)) + 10);
      const c = createCanvas(tickerW, th), x = c.getContext("2d"); let cx = 0;
      chans.forEach((ch, i) => { cx += drawChannelItem(x, ch, cx, th / 2, ih, font, "#111"); x.font = font; x.fillStyle = "#b3261e"; x.textBaseline = "middle"; x.textAlign = "left"; x.fillText("   •   ", cx, th / 2 + 1); cx += sepW; void ws[i]; });
      save(c, tickerPng);
    } else
    { const m = createCanvas(10, 10).getContext("2d"); m.font = `700 24px ${F}`; tickerW = Math.min(16000, Math.ceil(m.measureText(tickerTxt).width) + 10);
      const th = (job as any).tickerH || 52;
      const c = createCanvas(tickerW, th), x = c.getContext("2d"); x.font = `700 ${LOCK ? 21 : 24}px ${F}`; x.fillStyle = "#111"; x.textBaseline = "middle"; x.fillText(tickerTxt, 0, th / 2 + 1); save(c, tickerPng); }
    // subtitles, one strip per line
    const segs = b.segments.map((s) => ({ ...s, start: Math.max(0, Number(s.start) || 0), end: Math.max(0, Number(s.end) || 0) })).filter((s) => s.end > s.start && s.text);
    // caption pages of 2 lines each — the same paging as the phone preview; a page starts at the exact second its
    // first word is heard (word times from the voice), else by its share of the words
    type Page = { file: string; start: number; end: number };
    const subs: Page[][] = segs.map((s, i) => {
      const m = createCanvas(10, 10).getContext("2d");
      let size = 36, lines: string[] = [];
      for (; size >= 30; size -= 2) { m.font = `800 ${size}px ${F}`; lines = wrap(m, s.text, 640); if (lines.length <= 2) break; }
      const words = s.text.split(/\s+/).filter(Boolean), wt = s.words && s.words.length === words.length ? s.words : null;
      const pages: string[][] = []; for (let k = 0; k < lines.length; k += 2) pages.push(lines.slice(k, k + 2));
      let wi = 0;
      const starts = pages.map((pg) => { const st = wt ? wt[Math.min(wi, wt.length - 1)][0] : s.start + (wi / Math.max(1, words.length)) * (s.end - s.start); wi += pg.join(" ").split(/\s+/).filter(Boolean).length; return st; });
      return pages.map((pg, k) => {
        const c = createCanvas(W, 200), x = c.getContext("2d"); x.font = `800 ${size}px ${F}`;
        const lh = size * 1.3, h = pg.length * lh + 22, y = (200 - h) / 2;
        x.fillStyle = "rgba(0,0,0,0.6)"; rr(x, 30, y, 660, h, 16); x.fill();
        x.fillStyle = "#fff"; x.textAlign = "center"; x.textBaseline = "middle"; pg.forEach((l, j) => x.fillText(l, W / 2, y + 11 + lh * (j + 0.5)));
        const f = path.join(dir, `sub${i}_${k}.png`); save(c, f);
        return { file: f, start: k === 0 ? s.start : Math.max(s.start, starts[k]), end: k < pages.length - 1 ? Math.max(s.start, starts[k + 1]) : s.end };
      });
    });
    const segAt = (t: number) => segs.findIndex((s) => t >= s.start && t < s.end);
    // pictures, fitted on a blurred fill
    const pics: string[] = [];
    const picList = (b.pictures || []).slice(0, 12);
    for (let pi = 0; pi < picList.length; pi++) {
      const u = picList[pi]; const f = local(u); if (!f) continue;
      try { const im = await loadImage(f); const c = createCanvas(W, H), x = c.getContext("2d");
        x.filter = "blur(22px)"; cover(x, im, W, H); x.filter = "none"; x.fillStyle = "rgba(0,0,0,0.25)"; x.fillRect(0, 0, W, H);
        const s = Math.min(W / im.width, (H * 0.62) / im.height), dw = im.width * s, dh = im.height * s; x.drawImage(im, (W - dw) / 2, H * 0.36 - dh / 2, dw, dh);
        if (b.pictureLabels?.[pi] === "illustration") drawMediaBadge(x as any, "am", 36, MEDIA_BADGE_Y(Number(b.safeTop ?? 40)), F); // same place as the preview
        const p = path.join(dir, `pic${pics.length}.png`); save(c, p); pics.push(p); } catch { /* unreadable picture */ }
    }
    const factCard = (text: string, n: number) => {
      const c = createCanvas(W, H), x = c.getContext("2d");
      const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "#0d2a21"); g.addColorStop(1, "#04100c"); x.fillStyle = g; x.fillRect(0, 0, W, H);
      x.strokeStyle = "rgba(224,181,58,0.18)"; x.lineWidth = 2; for (let k = 0; k < 9; k++) { x.beginPath(); x.arc(W / 2, H * 0.30, 80 + k * 46, 0, Math.PI * 2); x.stroke(); }
      x.font = `700 22px ${F}`; x.textAlign = "center"; x.textBaseline = "middle"; const lab = "ቁልፍ መረጃ", lw = x.measureText(lab).width + 40;
      x.fillStyle = "#b3261e"; rr(x, W / 2 - lw / 2, H * 0.175 - 22, lw, 44, 8); x.fill(); x.fillStyle = "#fff"; x.fillText(lab, W / 2, H * 0.175);
      // the whole sentence, font shrinks until it fits — never cut off
      let fs2 = 40, kl: string[] = []; for (; fs2 >= 22; fs2 -= 2) { x.font = `800 ${fs2}px ${F}`; kl = wrap(x, text, W - 90); if (kl.length * fs2 * 1.3 <= H * 0.36) break; }
      const klh = Math.round(fs2 * 1.3); kl.forEach((l, k) => x.fillText(l, W / 2, H * 0.245 + k * klh));
      x.fillStyle = accent; x.fillRect(W / 2 - 60, H * 0.245 + kl.length * klh - 12, 120, 5);
      const f = path.join(dir, `card${n}.png`); save(c, f); return f;
    };
    const kwStrip = (text: string, n: number) => {
      const c = createCanvas(W, 120), x = c.getContext("2d"); x.font = `700 26px ${F}`;
      const kl = clip(wrap(x, text, W - 150), 2), bw = Math.min(W - 50, Math.max(...kl.map((l) => x.measureText(l).width)) + 56), bh = 20 + kl.length * 36;
      x.fillStyle = "rgba(6,18,14,0.9)"; rr(x, 24, 10, bw, bh, 8); x.fill(); x.fillStyle = accent; x.fillRect(24, 10, 7, bh);
      x.fillStyle = "#fff"; x.textBaseline = "middle"; kl.forEach((l, j) => x.fillText(l, 50, 10 + 10 + 18 + j * 36));
      const f = path.join(dir, `kw${n}.png`); save(c, f); return f;
    };

    // ---------- 3D studio: wide shots show the whole set with the 7 animated wall designs ----------
    const is3d = !!bdImg && path.basename(backdrop) === STUDIO3D.file && !bgVid;
    const s3 = is3d ? {
      cams: fs.existsSync(path.join(PUB, "backdrops", STUDIO3D.cams)) ? await loadImage(path.join(PUB, "backdrops", STUDIO3D.cams)) : null,
      logo: fs.existsSync(path.join(PUB, "brand", "mizan-media-logo.png")) ? await loadImage(path.join(PUB, "brand", "mizan-media-logo.png")) : null,
      sprite: A ? await loadImage(path.join(PUB, "studio", `${A}-base.webp`)) : null,
      mouth: A && fs.existsSync(path.join(PUB, "studio", `${A}-base-mouth.webp`)) ? await loadImage(path.join(PUB, "studio", `${A}-base-mouth.webp`)) : null,
    } : null;
    const studio3dClip = async (s: Shot, i: number, n: number): Promise<string> => {
      const out = path.join(dir, `w3d${i}.mp4`);
      const bw = bdImg!.width, bh = bdImg!.height, ct = Math.min(W / bw, H / bh);
      // the still part (soft fill + photo) once per shot: the camera holds, the walls and the anchor move
      // the set sits high (under the tags / logo) so the subtitle strip and the headline box below never cover the anchor
      const k = ct * 1.04, iw = bw * k, ih = bh * k, x0 = (W - iw) / 2, y0 = 160;
      const base = createCanvas(W, H), bx = base.getContext("2d");
      bx.filter = "blur(22px)"; cover(bx, bdImg!, W, H); bx.filter = "none"; bx.fillStyle = "rgba(0,0,0,0.45)"; bx.fillRect(0, 0, W, H);
      bx.drawImage(bdImg!, x0, y0, iw, ih);
      const map = { x: x0, y: y0, k: k * bw / STUDIO3D.w };
      const open = A && s3!.mouth ? await mouthTrack(voice, s.t0, n) : [];
      const m = A ? meta[A] : null;
      const c = createCanvas(W, H), x = c.getContext("2d");
      const env = { make: (w: number, h: number) => createCanvas(w, h), font: F, latin: "MizanLatin, MizanEthiopic", logo: s3!.logo, cams: s3!.cams, direct: true };
      await rawClip(out, n, (f) => {
        x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(base, 0, 0);
        drawStudioScreens(x, s.t0 + f / FPS, map, env);
        if (m && s3!.sprite) {
          // same seat as the phone preview: 860-px-tall anchor, desk front at y=930 in the 720-wide scene space
          const ph = 860, kk = ph / m.h, pw = m.w * kk, px = W / 2 - m.cx * kk, top = 930 + 18 - ph;
          x.save(); x.transform(...deskTransform(map, W, 930));
          x.beginPath(); x.rect(px - 400, -2000, pw + 800, 930 + 2000); x.clip();
          x.drawImage(s3!.sprite, px, top, pw, ph);
          if (open[f] && s3!.mouth) { const mp = m.poses.base.mouth; x.drawImage(s3!.mouth, px + mp[0] * kk, top + mp[1] * kk, s3!.mouth.width * kk, s3!.mouth.height * kk); }
          x.restore();
        }
        const g = x.createLinearGradient(0, H * 0.62, 0, H); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0.5)"); x.fillStyle = g; x.fillRect(0, 0, W, H);
        return (c as any).data() as Buffer;
      });
      return out;
    };

    // LOCKED master emblem for the native 1080×1920 export: scaled once with Lanczos to its final size, drawn whole (1:1)
    const LOGO_PX = 156;
    let logoFile = "";
    if (LOCK && b.logo !== false) {
      const src = path.join(PUB, "brand", "mizan-logo-master.webp");
      if (fs.existsSync(src)) { logoFile = path.join(dir, "logo-master.png"); await ff(["-i", src, "-vf", `scale=${LOGO_PX}:${LOGO_PX}:flags=lanczos`, "-frames:v", "1", logoFile]); }
    }

    // ---------- the moving presenter (locked studio, photo presenters) ----------
    const liveSpec = frames.wide.live || frames.close.live;
    let liveMotion: { mouth: number[]; voice: number[] } | null = null;
    const liveImgs = liveSpec ? {
      base: await loadImage(path.join(PUB, "studio", `${liveSpec.pid}-base.webp`)),
      strip: await loadImage(path.join(PUB, "studio", `${liveSpec.pid}-mouth-strip.webp`)),
      blink: await loadImage(path.join(PUB, "studio", `${liveSpec.pid}-blink.webp`)),
    } : null;
    if (liveSpec) {
      const nAll = Math.ceil(total * FPS) + 2, vo = await voiceEnvelope(voice, nAll), mo: number[] = []; let mv = 0;
      for (let f = 0; f < nAll; f++) { mv = mouthStep(mv, mouthTarget(vo[f]), FPS); mo.push(mv); }
      liveMotion = { mouth: mo, voice: vo };
    }
    /** one transparent clip of the presenter for a shot: same compose / head pivot / breathing as studioScene.ts */
    const liveClip = async (L: Live, t0: number, n: number, i: number) => {
      const m = L.m, k = L.sc, PADX = 40, PADT = 30;
      const lx = Math.floor(L.ax - PADX), ly = Math.floor(L.ay - PADT), lw = Math.ceil(L.sw + PADX * 2) & ~1, lh = Math.ceil(Math.max(L.sh + PADT, 820 - ly)) & ~1;
      const c = createCanvas(lw, lh), x = c.getContext("2d"), I = liveImgs!, f0 = Math.round(t0 * FPS);
      const neck = m.neck, jaw = m.jaw, mp = m.poses.base.mouth, ep = m.poses.base.eyes, hb = m.handsBottom ?? m.h;
      const out = path.join(dir, `live${i}.mkv`);
      await rawAlphaClip(out, lw, lh, n, (f) => {
        const t = t0 + f / FPS, g = Math.min(liveMotion!.mouth.length - 1, f0 + f);
        const v = liveMotion!.voice[g], speaking = t < total - 0.05;
        const hp = headPose(t, speaking ? v : 0, 0, speaking, m.sway ?? 1);
        const lv = Math.min(jaw.levels, Math.round(liveMotion!.mouth[g] * jaw.levels)), blink = blinkAt(t, 0);
        x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, lw, lh);
        // sprite space → layer: offset, then breathing about the hands line
        const ox = L.ax - lx, oy = L.ay - ly, by = oy + hb * k;
        x.translate(0, by); x.scale(1, 1 + hp.breathe); x.translate(0, -by);
        x.translate(ox, oy); x.scale(k, k);
        x.drawImage(I.base, 0, neck, m.w, m.h - neck, 0, neck, m.w, m.h - neck);           // body (still)
        x.save();                                                                           // head turns about the neck
        x.translate(m.cx, neck); x.rotate(hp.ang * Math.PI / 180); x.translate(-m.cx, -neck);
        x.translate(0, hp.nod / k * 0.5);
        x.beginPath(); x.rect(0, 0, m.w, neck + 10); x.clip();
        x.drawImage(I.base, 0, 0, m.w, neck + 10, 0, 0, m.w, neck + 10);
        if (lv > 0) x.drawImage(I.strip, 0, (lv - 1) * jaw.h, I.strip.width, jaw.h, mp[0], mp[1], I.strip.width, jaw.h);
        if (blink) x.drawImage(I.blink, ep[0], ep[1]);
        x.restore();
        // the thin desk mic stands in front of her (same drawing as the preview)
        x.setTransform(1, 0, 0, 1, -lx, -ly); drawDeskProps(x as any, { cx: W / 2, deskY: SEAT.deskY, part: "mic" });
        return (c as any).data() as Buffer;
      });
      return { file: out, x: lx, y: ly };
    };

    // ---------- timeline of camera shots ----------
    type Shot = { t0: number; len: number; kind: "wide" | "ots" | "full" | "anchor"; beat?: number };
    const shots: Shot[] = [];
    { let t = 0, k = 0; const cams = b.camera !== false && !bgVid;
      while (t < total - 0.05) { const s = cams ? SHOTS[k % SHOTS.length] : { kind: "wide" as const, len: 8 }; const len = Math.min(s.len, total - t); shots.push({ t0: t, len, kind: s.kind }); t += len; k++; }
      if (shots.length > 1 && shots[shots.length - 1].len < 1.2) { const l = shots.pop()!; shots[shots.length - 1].len += l.len; } }
    // the closing part (question + sign-off) stays on the anchor: no picture / key-fact / keyword shot there
    { const cta = segs.find((g) => g.kind === "cta"); if (cta) for (const sh of shots) if (sh.t0 + sh.len > cta.start + 0.2 && (sh.kind === "full" || sh.kind === "ots")) sh.kind = "anchor"; }
    // ---------- Creative Viral Director (locked studio): one chunk per beat, the beats decide every picture ----------
    let VK: ViralKit | null = null;
    if (!LOCK && b.viral?.on && b.viral.beats?.length) throw new Error("Viral Director: server layers need the locked 9:16 studio — the phone export is used.");
    if (LOCK && b.viral?.on && Array.isArray(b.viral.beats) && b.viral.beats.length) {
      job.stage = "Viral Director ትዕይንቶች እየተዘጋጁ ነው…"; job.pct = 6;
      VK = await prepareViral({ NC: NC!, viral: b.viral, segments: segs, accent, total, PUB, dir, FONT: F, FPS, W, H, safeTop: Number(b.safeTop ?? 40), local, rawAlphaClip, MEDIA });
      shots.length = 0;
      VK.beats.forEach((bt, i) => {
        const t0 = i === 0 ? 0 : Math.max(0, bt.start), end = i === VK!.beats.length - 1 ? total : Math.min(total, VK!.beats[i + 1].start);
        if (end - t0 > 0.04) shots.push({ t0, len: end - t0, kind: "wide", beat: i });
      });
    }
    job.pct = 8; job.stage = "ቪዲዮው እየተሠራ ነው…";

    let picI = 0;
    const chunk = async (s: Shot, i: number): Promise<string> => {
      const out = path.join(dir, `c${String(i).padStart(4, "0")}.mp4`), n = Math.max(1, Math.round(s.len * FPS)), d = (n / FPS).toFixed(4);
      const si = segAt(s.t0 + Math.min(1, s.len / 2));
      const kp = si >= 0 ? keyPhrase(segs[si].text) : "";
      const full = s.kind === "full" && (pics.length > 0 || (b.smartCuts !== false && !!kp));
      const cardShot = full && !pics.length; // the key-fact card carries the sentence, so no subtitle strip over it
      const kf = si >= 0 ? keyFactOf(segs[si], s.t0 + Math.min(1, s.len / 2)) : "";
      const ins: string[] = [], fl: string[] = []; let v = "";
      const inp = (args: string[]) => { ins.push(...args); return ins.filter((a) => a === "-i").length - 1; };
      let still = 0;
      const img = (file: string) => { const k = inp(["-i", file]); const lab = `st${still++}`; fl.push(`[${k}:v]loop=loop=-1:size=1:start=0,setpts=N/(${FPS}*TB),trim=end_frame=${n},format=rgba[${lab}]`); return lab; };
      if (full) {
        const pf = pics.length ? pics[picI++ % pics.length] : factCard(kf || kp, i);
        v = img(pf);
      } else if (is3d && s.kind === "wide") {
        const k = inp(["-i", await studio3dClip(s, i, n)]); fl.push(`[${k}:v]fps=${FPS},format=rgba[v0]`); v = "v0";
      } else if (bgVid) {
        const k = inp(["-stream_loop", "-1", "-ss", s.t0.toFixed(3), "-t", d, "-i", bgVid]);
        fl.push(`[${k}:v]fps=${FPS},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1[v0]`); v = "v0";
      } else {
        const fr = s.kind === "wide" ? frames.wide : frames.close;
        let cur = img(fr.base);
        for (const key of ["A", "B"]) {
          const mo = fr.mouth[key], bl = fr.blink[key];
          if (mo) {
            // panel: only the speaking anchor moves the lips
            let open = await mouthTrack(voice, s.t0, n);
            if (b.panel) open = open.map((o, f) => o && (segs[segAt(s.t0 + f / FPS)]?.speaker || "A") === key);
            const tf = path.join(dir, `m${i}${key}.txt`); fs.writeFileSync(tf, track(mo.on, mo.off, open));
            const mk = inp(["-f", "concat", "-safe", "0", "-i", tf]); fl.push(`[${mk}:v]fps=${FPS},format=rgba[mo${key}]`, `[${cur}][mo${key}]overlay=${mo.x}:${mo.y}:eof_action=pass[x${key}1]`); cur = `x${key}1`;
          }
          if (bl) {
            const blink = Array.from({ length: n }, (_, f) => ((s.t0 + f / FPS + (key === "B" ? 1.7 : 0)) % 3.9) < 0.13);
            const tf = path.join(dir, `b${i}${key}.txt`); fs.writeFileSync(tf, track(bl.on, bl.off, blink));
            const bk = inp(["-f", "concat", "-safe", "0", "-i", tf]); fl.push(`[${bk}:v]fps=${FPS},format=rgba[bl${key}]`, `[${cur}][bl${key}]overlay=${bl.x}:${bl.y}:eof_action=pass[x${key}2]`); cur = `x${key}2`;
          }
        }
        // slow camera drift (cheap crop instead of a zoom)
        const dx = BW - W, dy = BH - H, dir2 = i % 2 ? 1 : -1;
        fl.push(LOCK ? `[${cur}]crop=${W}:${H}:${dx / 2}:${Math.round(dy * 0.35)}[v0]` : `[${cur}]crop=${W}:${H}:x='${dx / 2}+${dir2}*${dx / 2}*(t/${d}-0.5)':y='${dy * 0.35}'[v0]`); v = "v0";
        if (fr.live && liveMotion) {
          const lc = await liveClip(fr.live, s.t0, n, i), lk = inp(["-i", lc.file]);
          fl.push(`[${lk}:v]format=rgba[lv]`, `[v0][lv]overlay=${lc.x}:${lc.y}:eof_action=pass[v0l]`); v = "v0l";
        }
      }
      // Viral Director layers over the studio + anchor: anchor window (PiP / split), the drawn beat, a live clip
      let vTop = ""; const tmpV: string[] = [];
      if (VK && LOCK && s.beat !== undefined) {
        const bt = VK.beats[s.beat], fade = `fade=in:st=0:d=0.35:alpha=1,fade=out:st=${Math.max(0, n / FPS - 0.3).toFixed(3)}:d=0.3:alpha=1`;
        const vstill = (file: string, lab: string, fmt: string) => { const k2 = inp(["-i", file]); fl.push(`[${k2}:v]loop=loop=-1:size=1:start=0,setpts=N/(${FPS}*TB),trim=end_frame=${n},format=${fmt}[${lab}]`); };
        const win = VK.anchorWin(bt);
        if (win) { // the anchor in her studio, cut out and shown in the window
          fl.push(`[${v}]split=2[vm][va]`); v = "vm";
          const sa = inp(["-stream_loop", "-1", "-ss", (s.t0 % LOCK.dur).toFixed(3), "-i", studioV]);
          vstill(win.mask, "am", "gray");
          fl.push(`[${sa}:v]fps=${FPS},trim=end_frame=${n},setpts=PTS-STARTPTS,scale=${W}:${H}:flags=bicubic,format=rgba[sa]`, `[sa][va]overlay=0:0[an0]`,
            `[an0]crop=${win.sw}:${win.sh}:${win.sx}:${win.sy},scale=${win.dw}:${win.dh}:flags=lanczos,format=rgba[an1]`, `[an1][am]alphamerge,${fade}[anc]`);
        }
        const uf = await VK.under(s.t0, n, path.join(dir, `vu${i}.mkv`), s.beat);
        if (uf) { tmpV.push(uf); const uk = inp(["-i", uf]); fl.push(`[${uk}:v]format=rgba[vu]`, `[${v}][vu]overlay=0:0:eof_action=pass[vu1]`); v = "vu1"; }
        const cf = VK.clipOf(bt);
        if (cf) {
          const ck = inp(["-stream_loop", "-1", "-i", cf]);
          if (bt.layout === "split") {
            vstill(VK.splitMask, "cm", "gray");
            fl.push(`[${ck}:v]fps=${FPS},scale=${VSPLIT.lw}:${VSPLIT.h}:force_original_aspect_ratio=increase,crop=${VSPLIT.lw}:${VSPLIT.h},setsar=1,trim=end_frame=${n},setpts=PTS-STARTPTS,format=rgba[cl0]`,
              `[cl0][cm]alphamerge,${fade}[cl]`, `[${v}][cl]overlay=${VSPLIT.lx}:${VSPLIT.y}[vc]`);
          } else fl.push(`[${ck}:v]fps=${FPS},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,trim=end_frame=${n},setpts=PTS-STARTPTS,format=rgba,${fade}[cl]`, `[${v}][cl]overlay=0:0[vc]`);
          v = "vc";
        }
        if (win) { fl.push(`[${v}][anc]overlay=${win.dx}:${win.dy}[vw]`); v = "vw"; }
        const tf = await VK.top(s.t0, n, path.join(dir, `vt${i}.mkv`));
        if (tf) { tmpV.push(tf); const tk = inp(["-i", tf]); fl.push(`[${tk}:v]format=rgba[vtp]`); vTop = "vtp"; }
      }
      // subtitles overlapping this shot
      let sIdx = 0;
      if (!cardShot) subs.forEach((pgs) => pgs.forEach((g) => {
        const a = Math.max(g.start, s.t0) - s.t0, z = Math.min(g.end, s.t0 + s.len) - s.t0;
        if (z - a < 0.05) return;
        const sl = img(g.file);
        fl.push(`[${v}][${sl}]overlay=0:${LOCK ? 765 : is3d && s.kind === "wide" ? 560 : 470}:enable='gte(t,${a.toFixed(3)})*lt(t,${z.toFixed(3)})'[s${sIdx}]`); v = `s${sIdx++}`;
      }));
      // keyword lower-third on the over-the-shoulder shot
      if (!LOCK && s.kind === "ots" && b.smartCuts !== false && kp && /\d|[፩-፼]/.test(segs[si]?.text || "") && s.len > 3) { // a key figure only (no repeat of the subtitle)
        const kl = img(kwStrip(kp, i));
        fl.push(`[${v}][${kl}]overlay=x='-W+min(W,(t-0.8)*2400)':y=168:enable='between(t,0.8,${Math.min(4.4, s.len - 0.3).toFixed(2)})'[kw]`); v = "kw";
      }
      const kc = img(chrome), kt = img(tickerPng);
      const speed = 70, span = tickerW + (W - tickerX);
      if (LOCK) {
        fl.push(`[${v}][${kc}]overlay=0:0[ch]`, `[ch][${kt}]overlay=x='${W}-mod((t+${s.t0.toFixed(3)})*${speed},${span})':y=${(job as any).tickerY ?? 908}${vTop ? "[tkr]" : "[gfx]"}`);
        if (vTop) fl.push(`[tkr][${vTop}]overlay=0:0:eof_action=pass[gfx]`); // progress bar, pop-ups, poll, window frames
        const sk = inp(["-stream_loop", "-1", "-ss", (s.t0 % LOCK.dur).toFixed(3), "-i", studioV]);
        const lk = logoFile ? inp(["-i", logoFile]) : -1;
        fl.push(`[${sk}:v]fps=${FPS},setsar=1,trim=end_frame=${n},setpts=PTS-STARTPTS[stu]`, `[gfx]scale=${LOCK.w}:${LOCK.h}:flags=lanczos[g2]`, `[stu][g2]overlay=0:0[cmp]`);
        if (lk >= 0) fl.push(`[${lk}:v]loop=loop=-1:size=1:start=0,setpts=N/(${FPS}*TB),trim=end_frame=${n},format=rgba[lg]`, `[cmp][lg]overlay=${LOCK.w - 36 - LOGO_PX}:36,format=yuv420p[v]`);
        else fl.push(`[cmp]format=yuv420p[v]`);
        // sharp, but capped so the finished video stays shareable from a phone (Android shares ≤50 MB)
        const vk = Math.round(Math.max(3500, Math.min(9000, (40 * 8 * 1024) / Math.max(10, total + 16))));
        await ff([...ins, "-filter_complex", fl.join(";"), "-map", "[v]", "-frames:v", String(n), "-an", ...ENC_HQ, "-maxrate", `${vk}k`, "-bufsize", `${vk * 2}k`, "-profile:v", "high", out]);
        for (const f of tmpV) fs.rmSync(f, { force: true }); // keep the disk small on Railway
        return out;
      }
      fl.push(`[${v}][${kc}]overlay=0:0[ch]`, `[ch][${kt}]overlay=x='${W}-mod((t+${s.t0.toFixed(3)})*${speed},${span})':y=${(job as any).tickerY ?? 908},format=yuv420p[v]`);
      await ff([...ins, "-filter_complex", fl.join(";"), "-map", "[v]", "-frames:v", String(n), "-an", ...ENC, "-profile:v", "main", out]);
      return out;
    };
    const outs: string[] = new Array(shots.length);
    let done = 0;
    const lanes = Math.max(1, Math.min(3, Math.floor(os.cpus().length / 2)));
    let next = 0;
    await Promise.all(Array.from({ length: lanes }, async () => {
      while (next < shots.length) { const i = next++; outs[i] = await chunk(shots[i], i); done++; job.pct = Math.round(8 + (80 * done) / shots.length); }
    }));

    // ---------- join picture, build soundtrack, add intro/outro ----------
    job.stage = "ድምጽና መግቢያ/መውጫ እየተጨመሩ ነው…"; job.pct = 90;
    const list = path.join(dir, "list.txt"); fs.writeFileSync(list, outs.map((o) => `file '${o}'`).join("\n"));
    const pic = path.join(dir, "picture.mp4"); await ff(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", pic]);
    const A2 = "aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo";
    const ains: string[] = [], af: string[] = [];
    if (voice) ains.push("-i", voice); else ains.push("-f", "lavfi", "-t", total.toFixed(2), "-i", "anullsrc=r=44100:cl=stereo");
    af.push(`[0:a]${A2},apad,atrim=0:${total.toFixed(3)}[vo]`);
    const mv = Math.max(0, Math.min(1, b.music?.volume ?? 0.3));
    const mfile = local(b.music?.url);
    if (b.music && b.music.style !== "none" && (mfile || b.music.style)) {
      if (mfile) { ains.push("-stream_loop", "-1", "-i", mfile); af.push(`[1:a]${A2},volume=${(mv * 0.8).toFixed(3)},atrim=0:${total.toFixed(3)}[mu]`); }
      else {
        // the built-in bed: the same four chords the preview plays
        const prog = [[220, 261.63, 329.63], [174.61, 220, 261.63], [196, 246.94, 293.66], [164.81, 207.65, 246.94]], step = b.music.style === "calm" ? 4 : 2;
        const parts = prog.map((ch, k) => `${ch.map((f) => `sin(2*PI*${f}*t)`).join("+")}`);
        const expr = `(${parts.map((p, k) => `eq(mod(floor(t/${step}),4),${k})*(${p})`).join("+")})*0.07*${mv.toFixed(3)}*min(1,mod(t,${step})*8)*min(1,(${step}-mod(t,${step}))*8)`;
        ains.push("-f", "lavfi", "-t", total.toFixed(2), "-i", `aevalsrc='${expr}':s=44100`);
        af.push(`[1:a]${A2}[mu]`);
      }
    }
    const parts = ["[vo]"]; if (af.some((x) => x.endsWith("[mu]"))) parts.push("[mu]");
    // Viral Director: whoosh on every change of layout, a news pulse when the map pin lands (synthesised, no licence)
    const sfxF = VK ? VK.sfx(total, path.join(dir, "sfx.wav")) : "";
    if (sfxF) { const si = ains.filter((x) => x === "-i").length; ains.push("-i", sfxF); af.push(`[${si}:a]${A2},apad,atrim=0:${total.toFixed(3)}[sx]`); parts.push("[sx]"); }
    af.push(parts.length > 1 ? `${parts.join("")}amix=inputs=${parts.length}:duration=first:normalize=0[a]` : `[vo]anull[a]`);
    const mix = path.join(dir, "mix.m4a");
    await ff([...ains, "-filter_complex", af.join(";"), "-map", "[a]", "-c:a", "aac", "-b:a", "160k", "-ar", "44100", mix]);
    const name = `amharic-studio-${crypto.randomBytes(5).toString("hex")}-srv.mp4`, out = path.join(MEDIA, name);
    let joined = false;
    if (b.bumpers !== false && fs.existsSync(bumperFile(PUB))) {
      try {
        const bts = await bumperTs((await probe(pic)).profile, LOCK ? LOCK.w : W, LOCK ? LOCK.h : H), mts = path.join(dir, "main.ts");
        await ff(["-i", pic, "-c:v", "copy", "-bsf:v", "h264_mp4toannexb", "-f", "mpegts", mts]);
        await ff(["-i", `concat:${bts}|${mts}|${bts}`, "-i", bumperFile(PUB), "-i", mix, "-i", bumperFile(PUB),
          "-filter_complex", `[1:a]${A2}[ia];[2:a]${A2}[ma];[3:a]${A2}[oa];[ia][ma][oa]concat=n=3:v=0:a=1[a]`,
          "-map", "0:v:0", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", out]);
        joined = true;
      } catch (e) { console.error("[render-server] intro/outro", (e as Error).message); }
    }
    if (!joined) await ff(["-i", pic, "-i", mix, "-map", "0:v:0", "-map", "1:a:0", "-c", "copy", "-shortest", "-movflags", "+faststart", out]);
    return name;
  }
}
