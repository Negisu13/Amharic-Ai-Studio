// "ሚዛን ኔትወርክ" tab — makes the news video right here in the studio, in one tap, from a published Mizan Network story:
// a Mizan anchor reads the whole story (free Edge voice), one subtitle per sentence, close/wide studio shots,
// evidence photos cut in, the contributor's video played with its own sound. Separate module: touches no other page.
import express, { type Express } from "express";
import { execFile } from "child_process";
import { randomUUID } from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { edgeTTS } from "./edgeTts";
import { speak } from "./features";

const NETWORK = (process.env.MIZAN_NETWORK_URL || "https://network.mmizanmedia.com").replace(/\/+$/, "");
const W = 1080, H = 1920, MAX_FIELD = 180;
const SEAT = { f: 0.502, m: 0.627 };
const ENC = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-r", "30", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2", "-map_metadata", "-1", "-map_chapters", "-1"];
type Job = { state: "running" | "done" | "error"; pct: number; url?: string; err?: string; at: number };
const jobs = new Map<string, Job>();
let busy = false;

function ff(args: string[]): Promise<string> {
  return new Promise((ok, bad) => execFile("ffmpeg", ["-hide_banner", "-y", ...args], { maxBuffer: 64 << 20, timeout: 15 * 60_000 },
    (e, _o, se) => (e ? bad(Object.assign(new Error(String(se).split("\n").slice(-4).join(" ")), { stderr: String(se) })) : ok(String(se)))));
}
async function probe(f: string) {
  const se = await new Promise<string>((ok) => execFile("ffmpeg", ["-hide_banner", "-i", f], (_e, _o, s) => ok(String(s))));
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(se);
  return { dur: m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0, video: /Stream #[^\n]*Video:/.test(se), audio: /Stream #[^\n]*Audio:/.test(se) };
}
const png = (d: unknown, w: number, h: number) => {
  if (typeof d !== "string" || !d.startsWith("data:image/png;base64,")) return null;
  const b = Buffer.from(d.slice(22), "base64");
  return b.subarray(1, 4).toString() === "PNG" && b.readUInt32BE(16) === w && b.readUInt32BE(20) === h ? b : null;
};
async function evidence(id: string, file: string) {
  const r = await fetch(`${NETWORK}/api/feed/evidence/${id}`, { headers: { Authorization: `Bearer ${process.env.MIZAN_NETWORK_KEY || ""}` }, signal: AbortSignal.timeout(180_000) });
  if (!r.ok) throw new Error(`evidence ${r.status}`);
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
}

type RunAI = (req: any, timeoutMs?: number) => Promise<any>;
/** One sentence with the free Edge voice (two tries). Returns null when Edge is not answering. */
async function edgeSentence(text: string, gender: "f" | "m", file: string): Promise<boolean> {
  const clean = text.replace(/[“”„"«»‘’'`(){}\[\]<>*_#|]/g, " ").replace(/\s+/g, " ").trim() || text;
  for (let i = 0; i < 2; i++) {
    try { const b = await edgeTTS(i ? clean : text, gender === "m" ? "male" : "female"); if (b.length > 1024) { fs.writeFileSync(file, b); return true; } }
    catch { await new Promise((r) => setTimeout(r, 1000 * (i + 1))); }
  }
  return false;
}

export function registerNetworkVideo(app: Express, MEDIA: string, PUB: string, runAI: RunAI) {
  // the request carries one subtitle picture per sentence, so it is sent as raw bytes (the app-wide JSON parser stops at 100 KB)
  app.post("/api/network/video", express.raw({ type: "application/octet-stream", limit: "16mb" }), async (req, res) => {
    if (!process.env.MIZAN_NETWORK_KEY) return res.status(503).json({ message: "MIZAN_NETWORK_KEY ገና አልተቀመጠም።" });
    if (busy) return res.status(429).json({ message: "ሌላ ቪዲዮ እየተሠራ ነው — ትንሽ ቆይተው ይሞክሩ።" });
    let b: any = {};
    try { b = JSON.parse(Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "{}"); } catch { return res.status(400).json({ message: "ጥያቄው ተበላሽቷል።" }); }
    const gender: "f" | "m" = b.gender === "m" ? "m" : "f";
    const overlay = png(b.overlay, W, H);
    const lines = (Array.isArray(b.lines) ? b.lines : []).slice(0, 80).map((l: any) => ({ text: String(l?.text || "").trim().slice(0, 400), sub: png(l?.sub, W, 300) }));
    const uuid = (x: unknown) => typeof x === "string" && /^[0-9a-f-]{36}$/.test(x);
    const av = uuid(b.av) ? String(b.av) : null;
    const photos = (Array.isArray(b.photos) ? b.photos : []).filter(uuid).slice(0, 6) as string[];
    const fieldAt = Math.max(0, Math.min(80, Number(b.fieldAt) || 0));
    if (!overlay || !lines.length || lines.some((l: any) => !l.text || !l.sub)) return res.status(400).json({ message: "ስክሪፕቱ ባዶ ነው ወይም ስህተት አለው።" });
    const anchorImg = path.join(PUB, "backdrops", `mizan-anchor-${gender}.jpg`);
    if (!fs.existsSync(anchorImg)) return res.status(500).json({ message: "የአቅራቢው ምስል አልተገኘም።" });

    const id = randomUUID(), job: Job = { state: "running", pct: 1, at: Date.now() };
    jobs.set(id, job); busy = true;
    for (const [k, j] of Array.from(jobs)) if (Date.now() - j.at > 6 * 3600_000) jobs.delete(k);
    res.json({ job: id });

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mznv-"));
    try {
      const n = lines.length, steps = n * 2 + (av ? 2 : 0) + photos.length + 3;
      let done = 0; const tick = () => { done++; job.pct = Math.min(97, Math.round((100 * done) / steps)); };
      const ov = path.join(dir, "ov.png"); fs.writeFileSync(ov, overlay);
      // stills prepared once: anchor close-up (9:16 around the seat), wide studio on a blurred fill, photos fitted
      const fit = (src: string, out: string, top = "(H-h)/2", fg = `scale=${W}:${H}:force_original_aspect_ratio=decrease`) =>
        ff(["-i", src, "-filter_complex", `[0:v]split[a][b];[a]scale=270:480:force_original_aspect_ratio=increase,crop=270:480,boxblur=8:2,scale=${W}:${H},setsar=1[bg];[b]${fg},setsar=1[fg];[bg][fg]overlay=(W-w)/2:${top}`, "-frames:v", "1", out]);
      const close = path.join(dir, "close.png"), wide = path.join(dir, "wide.png");
      await ff(["-i", anchorImg, "-vf", `crop=ih*9/16:ih:(iw*${SEAT[gender]})-(ih*9/32):0,scale=1350:2400`, "-frames:v", "1", close]);
      await fit(anchorImg, wide, "(H-h)/2-120", `scale=${W}:-2`); tick();
      const pics: string[] = [];
      for (let i = 0; i < photos.length; i++) { const p = path.join(dir, `p${i}`), f = path.join(dir, `pf${i}.png`); await evidence(photos[i], p); await fit(p, f); pics.push(f); tick(); }
      // voice for every sentence: Edge sentence by sentence; if Edge is not answering, the whole script is read in ONE
      // request through the studio's own voice chain (same as the Amharic page) and cut back into sentences.
      const voice: { mp3: string; dur: number }[] = [];
      let whole = false;
      for (let i = 0; i < n && !whole; i++) {
        const mp3 = path.join(dir, `s${i}.mp3`);
        if (process.env.NETWORK_VIDEO_FAKE_TTS === "1") await ff(["-f", "lavfi", "-i", `sine=f=300:d=${Math.max(1, lines[i].text.split(/\s+/).length / 2)}`, mp3]); // local tests only
        else if (!(await edgeSentence(lines[i].text, gender, mp3))) { whole = true; break; }
        voice.push({ mp3, dur: Math.max(0.8, (await probe(mp3)).dur) }); tick();
        await new Promise((r) => setTimeout(r, 300));
      }
      if (whole) {
        const rest = lines.slice(voice.length);
        let file = "", last: unknown;
        for (const v of [gender === "m" ? "ameha" : "mekdes", gender === "m" ? "Puck" : "Kore"]) {
          try { file = (await speak(rest.map((l: any) => l.text).join("\n"), v, undefined, path.join(dir, "whole"), runAI)).file; break; } catch (e) { last = e; }
        }
        if (!file) throw new Error(`ድምጽ መፍጠር አልተቻለም — ${String((last as Error)?.message || last).slice(0, 160)}`);
        const total = (await probe(file)).dur, weight = rest.map((l: any) => l.text.replace(/\s+/g, "").length + 6), sum = weight.reduce((a: number, b: number) => a + b, 0);
        let at = 0;
        for (let k = 0; k < rest.length; k++) {
          const d = Math.max(0.8, (total * weight[k]) / sum), mp3 = path.join(dir, `s${voice.length}.mp3`);
          await ff(["-ss", at.toFixed(3), "-t", d.toFixed(3), "-i", file, "-c:a", "libmp3lame", "-q:a", "3", mp3]);
          voice.push({ mp3, dur: d }); at += d; tick();
        }
      }
      const chunks: string[] = []; let photoI = 0;
      const sentence = async (i: number) => {
        const sub = path.join(dir, `sub${i}.png`); fs.writeFileSync(sub, lines[i].sub!);
        const d = (voice[i].dur + 0.1).toFixed(2), out = path.join(dir, `c${chunks.length}.mp4`);
        const usePhoto = pics.length > 0 && i > 0 && i % 2 === 0, wideShot = i % 4 === 1;
        const img = usePhoto ? pics[photoI++ % pics.length] : wideShot ? wide : close;
        const v0 = usePhoto || wideShot ? `[0:v]setsar=1[v0]` : `[0:v]zoompan=z='min(1+0.0009*on,1.12)':x='iw/2-(iw/zoom/2)':y='ih*0.42-(ih/zoom*0.42)':d=1:s=${W}x${H}:fps=30,setsar=1[v0]`;
        await ff(["-loop", "1", "-framerate", "30", "-t", d, "-i", img, "-i", voice[i].mp3, "-loop", "1", "-framerate", "30", "-t", d, "-i", sub, "-loop", "1", "-framerate", "30", "-t", d, "-i", ov,
          "-filter_complex", `${v0};[v0][2:v]overlay=0:900[v1];[v1][3:v]overlay=0:0,format=yuv420p[v];[1:a]aresample=48000,aformat=channel_layouts=stereo,apad[a]`,
          "-map", "[v]", "-map", "[a]", "-frames:v", String(Math.ceil(+d * 30)), "-t", d, ...ENC, out]);
        chunks.push(out); tick();
      };
      const field = async () => {
        const src = path.join(dir, "field"); await evidence(av!, src); tick();
        const info = await probe(src), dur = Math.min(MAX_FIELD, Math.max(1, info.dur || 1)), out = path.join(dir, `c${chunks.length}.mp4`);
        const args: string[] = info.video ? ["-i", src] : ["-f", "lavfi", "-i", `color=c=0x0b1a14:s=${W}x${H}:r=30:d=${dur}`, "-i", src];
        const aIn = info.video ? 0 : 1, ovIn = info.video ? 1 : 2;
        args.push("-loop", "1", "-framerate", "30", "-t", String(dur), "-i", ov);
        if (!info.audio) args.push("-f", "lavfi", "-t", String(dur), "-i", "anullsrc=r=48000:cl=stereo");
        const f = info.video
          ? [`[0:v]fps=30,split[a][b]`, `[a]scale=270:480:force_original_aspect_ratio=increase,crop=270:480,boxblur=8:2,scale=${W}:${H},setsar=1[bg]`, `[b]scale=${W}:${H}:force_original_aspect_ratio=decrease,setsar=1[fg]`, `[bg][fg]overlay=(W-w)/2:(H-h)/2[v0]`]
          : [`[0:v]setsar=1[v0]`];
        f.push(`[v0][${ovIn}:v]overlay=0:0,format=yuv420p[v]`, `[${info.audio ? `${aIn}:a` : `${ovIn + 1}:a`}]aresample=48000,aformat=channel_layouts=stereo[a]`);
        await ff([...args, "-filter_complex", f.join(";"), "-map", "[v]", "-map", "[a]", "-t", String(dur), ...ENC, out]);
        chunks.push(out); tick();
      };
      for (let i = 0; i < n; i++) { if (av && i === Math.min(fieldAt, n)) await field(); await sentence(i); }
      if (av && fieldAt >= n) await field();
      const list = path.join(dir, "list.txt"), name = `mizan-network-${id.slice(0, 8)}.mp4`;
      fs.writeFileSync(list, chunks.map((c) => `file '${c}'`).join("\n"));
      await ff(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-map_metadata", "-1", "-movflags", "+faststart", path.join(MEDIA, name)]);
      job.url = `/api/media/${name}`; job.pct = 100; job.state = "done";
    } catch (e) {
      job.state = "error"; job.err = String((e as Error)?.message || e).slice(0, 300);
      console.error("[network-video]", job.err);
    } finally {
      busy = false;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  app.get("/api/network/video/:job", (req, res) => {
    const j = jobs.get(String(req.params.job));
    if (!j) return res.status(404).json({ message: "አልተገኘም።" });
    res.json({ state: j.state, pct: j.pct, url: j.url, error: j.err });
  });
}
