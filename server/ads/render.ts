// The finished MP4: the same drawing code as the preview (shared/ads/draw.ts), frame by frame on a server canvas.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { drawFrame, END_LOGO, type Media } from "@shared/ads/draw";
import { buildShots, hasEndCard, plan, videoLength, type Shot } from "@shared/ads/timeline";
import { mix } from "./sound";
import { FPS, H, W, type AdProject } from "@shared/ads/types";

type NCmod = typeof import("@napi-rs/canvas");
let NC: NCmod | null = null;
async function canvas(pub: string): Promise<NCmod> {
  if (NC) return NC;
  const m = await import("@napi-rs/canvas"), f = path.join(pub, "ads", "fonts");
  for (const [file, name] of [["latin-black.woff2", "GlovasLatin"], ["eth-900.woff2", "GlovasEth"]])
    if (!m.GlobalFonts.registerFromPath(path.join(f, file), name)) throw new Error(`font ${file}`);
  return (NC = m);
}

/** Reads one shot of a clip as raw frames, exactly at the output frame rate; holds the last frame if the clip ends. */
function reader(file: string, shot: Shot, n: number) {
  const { w: cw, h: ch } = shot.clip, tall = ch / cw >= 1.3, k = tall ? Math.max(W / cw, H / ch) : W / cw;
  const w = Math.round((cw * k) / 2) * 2, h = Math.round((ch * k) / 2) * 2, size = w * h * 4;
  const p = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-ss", shot.offset.toFixed(3), "-i", file, "-an", "-vf", `fps=${FPS},scale=${w}:${h}`, "-frames:v", String(n), "-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"], { stdio: ["ignore", "pipe", "ignore"] });
  p.on("error", () => {});
  const it = p.stdout[Symbol.asyncIterator](); let rest: Buffer[] = [], have = 0, last: Buffer | null = null, ended = false;
  return {
    w, h,
    async next(): Promise<Buffer | null> {
      while (have < size && !ended) { const c = await it.next(); if (c.done) ended = true; else { rest.push(c.value as Buffer); have += c.value.length; } }
      if (have >= size) { const all = Buffer.concat(rest); last = all.subarray(0, size); rest = [all.subarray(size)]; have = all.length - size; }
      return last;
    },
    stop() { p.kill("SIGKILL"); },
  };
}

export async function renderAd(raw: AdProject, dir: string, pub: string, out: string, onPct: (n: number) => void) {
  const p = plan(raw), N = await canvas(pub), shots = buildShots(p), total = videoLength(p), frames = Math.round(total * FPS);
  const li = hasEndCard(p) ? await N.loadImage(path.join(pub, "ads", END_LOGO)) : null, logo: Media = li && { el: li, w: li.width, h: li.height };
  const photos = new Map<string, any>(), sound = await mix(dir, p); // music, effects and voice: the file the preview played
  for (const { clip: c } of shots) if (c.kind === "photo" && !photos.has(c.id)) photos.set(c.id, await N.loadImage(path.join(dir, c.id)));
  const cv = N.createCanvas(W, H), ctx = cv.getContext("2d"), small = N.createCanvas(27, 48), tmp = `${out}.part.mp4`;
  const enc = spawn("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${W}x${H}`, "-r", String(FPS), "-i", "pipe:0", "-i", path.join(dir, sound),
    "-map", "0:v", "-map", "1:a", "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-maxrate", "9M", "-bufsize", "18M",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", "-af", "apad", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-t", total.toFixed(3), "-map_metadata", "-1", "-movflags", "+faststart", tmp], { stdio: ["pipe", "ignore", "pipe"] });
  let err = "", dead = false; enc.stderr.on("data", (d) => (err = (err + d).slice(-600)));
  const done = new Promise<void>((ok, bad) => { enc.on("error", (e) => { dead = true; bad(e); }); enc.on("close", (c) => { dead = true; c === 0 ? ok() : bad(new Error(err || `ffmpeg ${c}`)); }); });
  done.catch(() => {}); enc.stdin.on("error", () => {});
  try {
    let f = 0;
    for (let i = 0; i < shots.length; i++) {
      const s = shots[i], to = i < shots.length - 1 ? Math.min(frames, Math.round(s.end * FPS)) : frames, n = to - f;
      if (n <= 0) continue;
      let media: Media = null, rd: ReturnType<typeof reader> | null = null, mc: any = null;
      if (s.clip.kind === "photo") { const im = photos.get(s.clip.id); media = { el: im, w: im.width, h: im.height }; }
      else { rd = reader(path.join(dir, s.clip.id), s, n + 1); mc = N.createCanvas(rd.w, rd.h); media = { el: mc, w: rd.w, h: rd.h }; }
      try {
        for (; f < to; f++) {
          if (dead) await done;
          if (rd) { const b = await rd.next(); if (!b) throw new Error("clip could not be read"); mc.getContext("2d").putImageData(new N.ImageData(new Uint8ClampedArray(b), rd.w, rd.h), 0, 0); }
          drawFrame(ctx, p, s, media, f / FPS, small, logo);
          if (!enc.stdin.write(Buffer.from(cv.data())) && !dead) await Promise.race([once(enc.stdin, "drain"), done]);
          if (f % 15 === 0) { onPct(Math.round((98 * f) / frames)); await new Promise((r) => setImmediate(r)); } // let other pages' requests through
        }
      } finally { rd?.stop(); }
    }
    enc.stdin.end(); await done; fs.renameSync(tmp, out); onPct(100);
  } catch (e) { enc.kill("SIGKILL"); fs.rmSync(tmp, { force: true }); throw e; }
}
