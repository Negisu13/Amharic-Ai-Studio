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
import { addBumpers } from "./bumpers";

const NETWORK = (process.env.MIZAN_NETWORK_URL || "https://network.mmizanmedia.com").replace(/\/+$/, "");
const W = 1080, H = 1920, MAX_FIELD = 180;
const ANCHOR = { f: "betelhem", m: "dawit" } as const;   // the studio's own talking-head sprites (base / gest / mouth / blink)
const SUB_Y = 1610;                                       // subtitles under the headline box, clear of the anchor's face
// framing: sprite scale + where the mouth centre sits; the lower body fades into the studio
const FRAMES = { medium: { s: 1.25, mouthY: 820 }, close: { s: 1.7, mouthY: 860 } } as const;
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
/** Mouth open/closed per video frame from the voice loudness (30 fps), with short runs smoothed out. */
async function mouthTrack(audio: string, frames: number): Promise<boolean[]> {
  const pcm: Buffer = await new Promise((ok, bad) => execFile("ffmpeg", ["-v", "error", "-i", audio, "-ac", "1", "-ar", "16000", "-f", "s16le", "-"], { encoding: "buffer", maxBuffer: 256 << 20 }, (e, o) => (e ? bad(e) : ok(o as Buffer))));
  const per = Math.round(16000 / 30), rms: number[] = [];
  for (let f = 0; f < frames; f++) {
    let sum = 0, c = 0;
    for (let i = f * per; i < Math.min((f + 1) * per, pcm.length / 2); i++) { const v = pcm.readInt16LE(i * 2) / 32768; sum += v * v; c++; }
    rms.push(c ? Math.sqrt(sum / c) : 0);
  }
  const sorted = [...rms].sort((a, b) => a - b), p90 = sorted[Math.floor(sorted.length * 0.9)] || 0.05;
  const open = rms.map((v) => v > Math.max(0.012, p90 * 0.33));
  for (let i = 1; i < open.length - 1; i++) if (open[i - 1] === open[i + 1] && open[i] !== open[i - 1]) open[i] = open[i - 1];
  return open;
}
/** ffmpeg concat list that shows `on` for the given frames and `off` otherwise (a track the overlay can follow). */
function track(on: string, off: string, states: boolean[]): string {
  const out: string[] = []; let i = 0;
  while (i < states.length) { let j = i; while (j < states.length && states[j] === states[i]) j++; out.push(`file '${states[i] ? on : off}'`, `duration ${((j - i) / 30).toFixed(4)}`); i = j; }
  out.push(`file '${states[states.length - 1] ? on : off}'`);
  return out.join("\n");
}
/** Pauses in a narration (midpoints, seconds) — sentence cuts are snapped to these so no word is split. */
async function pauses(audio: string): Promise<number[]> {
  const se = await new Promise<string>((ok) => execFile("ffmpeg", ["-hide_banner", "-i", audio, "-af", "silencedetect=noise=-32dB:d=0.18", "-f", "null", "-"], { maxBuffer: 32 << 20 }, (_e, _o, x) => ok(String(x))));
  const st = Array.from(se.matchAll(/silence_start: ([\d.]+)/g)).map((m) => +m[1]), en = Array.from(se.matchAll(/silence_end: ([\d.]+)/g)).map((m) => +m[1]);
  return st.map((a, k) => (en[k] !== undefined ? (a + en[k]) / 2 : a));
}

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
    if (!fs.existsSync(path.join(PUB, "studio", "meta.json"))) return res.status(500).json({ message: "የአቅራቢው ምስል አልተገኘም።" });

    const id = randomUUID(), job: Job = { state: "running", pct: 1, at: Date.now() };
    jobs.set(id, job); busy = true;
    for (const [k, j] of Array.from(jobs)) if (Date.now() - j.at > 6 * 3600_000) jobs.delete(k);
    res.json({ job: id });

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mznv-"));
    try {
      const n = lines.length, steps = n * 2 + (av ? 2 : 0) + photos.length + 5;
      let done = 0; const tick = () => { done++; job.pct = Math.min(97, Math.round((100 * done) / steps)); };
      const ov = path.join(dir, "ov.png"); fs.writeFileSync(ov, overlay);
      // stills prepared once: the Mizan studio, the anchor (two poses, two framings, faded at the waist), mouth + blink sprites
      const fit = (src: string, out: string, top = "(H-h)/2", fg = `scale=${W}:${H}:force_original_aspect_ratio=decrease`) =>
        ff(["-i", src, "-filter_complex", `[0:v]split[a][b];[a]scale=270:480:force_original_aspect_ratio=increase,crop=270:480,boxblur=8:2,scale=${W}:${H},setsar=1[bg];[b]${fg},setsar=1[fg];[bg][fg]overlay=(W-w)/2:${top}`, "-frames:v", "1", out]);
      const studioBg = path.join(dir, "studio.png");
      await ff(["-i", path.join(PUB, "backdrops", "mizan-desk.jpg"), "-vf", `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},eq=brightness=-0.03`, "-frames:v", "1", studioBg]);
      const who = ANCHOR[gender], SP = path.join(PUB, "studio");
      const meta = JSON.parse(fs.readFileSync(path.join(SP, "meta.json"), "utf8"))[who];
      const sprite: Record<string, Record<string, { file: string; x: number; y: number }>> = {};
      for (const [fr, cfg] of Object.entries(FRAMES)) {
        const sc = cfg.s, ax = Math.round((W - meta.w * sc) / 2), ay = Math.round(cfg.mouthY - meta.mouthC[1] * sc), sh = Math.round(meta.h * sc);
        const fade = `format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*min(1,max(0,(${sh}-Y)/(${sh}*0.28)))'`;
        sprite[fr] = {};
        for (const pose of ["base", "gest"]) {
          const f = path.join(dir, `${fr}-${pose}.png`);
          await ff(["-i", path.join(SP, `${who}-${pose}.webp`), "-vf", `scale=${Math.round(meta.w * sc)}:${sh},${fade}`, "-frames:v", "1", f]);
          sprite[fr][pose] = { file: f, x: ax, y: ay };
          const m = path.join(dir, `${fr}-${pose}-mouth.png`), mp = meta.poses[pose].mouth;
          await ff(["-i", path.join(SP, `${who}-${pose}-mouth.webp`), "-vf", `scale=iw*${sc}:ih*${sc}`, "-frames:v", "1", m]);
          sprite[fr][`${pose}-mouth`] = { file: m, x: Math.round(ax + mp[0] * sc), y: Math.round(ay + mp[1] * sc) };
          const mo = path.join(dir, `${fr}-${pose}-mouth-off.png`); await ff(["-i", m, "-vf", "format=rgba,colorchannelmixer=aa=0", "-frames:v", "1", mo]);
          sprite[fr][`${pose}-mouth-off`] = { file: mo, x: 0, y: 0 };
        }
        const bl = path.join(dir, `${fr}-blink.png`), ep = meta.poses.base.eyes;
        await ff(["-i", path.join(SP, `${who}-blink.webp`), "-vf", `scale=iw*${sc}:ih*${sc}`, "-frames:v", "1", bl]);
        sprite[fr].blink = { file: bl, x: Math.round(ax + ep[0] * sc), y: Math.round(ay + ep[1] * sc) };
        const bo = path.join(dir, `${fr}-blink-off.png`); await ff(["-i", bl, "-vf", "format=rgba,colorchannelmixer=aa=0", "-frames:v", "1", bo]);
        sprite[fr]["blink-off"] = { file: bo, x: 0, y: 0 };
      }
      tick();
      const pics: string[] = [];
      for (let i = 0; i < photos.length; i++) { const p = path.join(dir, `p${i}`), f = path.join(dir, `pf${i}.png`); await evidence(photos[i], p); await fit(p, f); pics.push(f); tick(); }
      // voice for every sentence: Edge sentence by sentence; if Edge is not answering, the whole script is read in ONE
      // request through the studio's own voice chain (same as the Amharic page) and cut back into sentences.
      const voice: { mp3: string; dur: number }[] = [];
      let whole = false;
      for (let i = 0; i < n && !whole; i++) {
        const mp3 = path.join(dir, `s${i}.mp3`);
        if (process.env.NETWORK_VIDEO_FAKE_TTS === "1") await ff(["-f", "lavfi", "-i", `sine=f=220:d=${Math.max(1, lines[i].text.split(/\s+/).length / 2)}`, "-af", "volume='if(lt(mod(t,0.37),0.21),1,0.01)':eval=frame", mp3]); // local tests only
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
        // cut points: the estimate for each sentence end, moved to the nearest pause so no word is split
        const gaps = await pauses(file), cuts: number[] = [];
        let acc = 0;
        for (let k = 0; k < rest.length - 1; k++) {
          acc += (total * weight[k]) / sum;
          const prev = cuts.length ? cuts[cuts.length - 1] : 0;
          const near = gaps.filter((g) => g > prev + 0.6 && Math.abs(g - acc) < 2.5).sort((x, y) => Math.abs(x - acc) - Math.abs(y - acc))[0];
          cuts.push(near ?? Math.max(prev + 0.6, acc));
        }
        const bounds = [0, ...cuts, total];
        for (let k = 0; k < rest.length; k++) {
          const at = bounds[k], d = Math.max(0.6, bounds[k + 1] - at), mp3 = path.join(dir, `s${voice.length}.mp3`);
          await ff(["-ss", at.toFixed(3), "-t", d.toFixed(3), "-i", file, "-c:a", "libmp3lame", "-q:a", "3", mp3]);
          voice.push({ mp3, dur: d }); tick();
        }
      }
      const chunks: string[] = []; let photoI = 0;
      const sentence = async (i: number) => {
        const sub = path.join(dir, `sub${i}.png`); fs.writeFileSync(sub, lines[i].sub!);
        const d = (voice[i].dur + 0.1).toFixed(2), out = path.join(dir, `c${chunks.length}.mp4`), frames = Math.ceil(+d * 30);
        const usePhoto = pics.length > 0 && i > 0 && i % 3 === 2;
        const common = ["-i", voice[i].mp3, "-loop", "1", "-framerate", "30", "-t", d, "-i", sub, "-loop", "1", "-framerate", "30", "-t", d, "-i", ov];
        const tail = ["-map", "[v]", "-map", "[a]", "-frames:v", String(frames), "-t", d, ...ENC, out];
        const audio = `[1:a]aresample=48000,aformat=channel_layouts=stereo,apad[a]`;
        if (usePhoto) {
          await ff(["-loop", "1", "-framerate", "30", "-t", d, "-i", pics[photoI++ % pics.length], ...common,
            "-filter_complex", `[0:v]setsar=1[v0];[v0][2:v]overlay=0:${SUB_Y}[v1];[v1][3:v]overlay=0:0,format=yuv420p[v];${audio}`, ...tail]);
        } else {
          // talking anchor: pose, mouth following the voice, natural blinks
          const fr = i % 2 === 0 ? "medium" : "close", pose = i % 3 === 1 ? "gest" : "base", S = sprite[fr];
          const mouth = await mouthTrack(voice[i].mp3, frames);
          const blink = Array.from({ length: frames }, (_, f) => { const t = f / 30 + i * 1.3; return t % 3.9 < 0.13; });
          const mt = path.join(dir, `m${i}.txt`), bt = path.join(dir, `b${i}.txt`);
          fs.writeFileSync(mt, track(S[`${pose}-mouth`].file, S[`${pose}-mouth-off`].file, mouth)); fs.writeFileSync(bt, track(S.blink.file, S["blink-off"].file, blink));
          await ff(["-loop", "1", "-framerate", "30", "-t", d, "-i", studioBg, ...common,
            "-loop", "1", "-framerate", "30", "-t", d, "-i", S[pose].file, "-f", "concat", "-safe", "0", "-i", mt, "-f", "concat", "-safe", "0", "-i", bt,
            "-filter_complex", [
              `[4:v]format=rgba[an]`, `[5:v]fps=30,format=rgba[mo]`, `[6:v]fps=30,format=rgba[bl]`,
              `[0:v][an]overlay=${S[pose].x}:${S[pose].y}[s1]`, `[s1][mo]overlay=${S[`${pose}-mouth`].x}:${S[`${pose}-mouth`].y}:eof_action=pass[s2]`,
              `[s2][bl]overlay=${S.blink.x}:${S.blink.y}:eof_action=pass[s3]`,
              `[s3][2:v]overlay=0:${SUB_Y}[s4]`, `[s4][3:v]overlay=0:0,format=yuv420p[v]`, audio].join(";"), ...tail]);
        }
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
      const joined = path.join(dir, "joined.mp4");
      await ff(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-map_metadata", "-1", "-movflags", "+faststart", joined]); tick();
      // the same Mizan Media intro + outro the Amharic and English pages put around their videos
      if (!(await addBumpers(joined, path.join(MEDIA, name), PUB))) fs.copyFileSync(joined, path.join(MEDIA, name));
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
