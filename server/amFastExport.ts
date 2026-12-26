// Amharic page — fast export. The phone draws and H.264-encodes the frames (no real-time recording) and sends a silent MP4;
// here FFmpeg builds the soundtrack (voice + sponsor break + music) and joins the cached Mizan intro/outro by STREAM COPY.
// No picture re-encode → seconds on the server. Own module: other pages untouched.
import express, { type Express, type RequestHandler } from "express";
import { spawn } from "child_process";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { bumperFile } from "./bumpers";

function ffmpeg(args: string[], timeoutMs = 10 * 60_000): Promise<boolean> {
  return new Promise((ok) => {
    const p = spawn("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...args]); let e = "";
    p.stderr.on("data", (d) => (e += d));
    const t = setTimeout(() => { try { p.kill("SIGKILL"); } catch { /* ignore */ } }, timeoutMs);
    p.on("close", (c) => { clearTimeout(t); if (c !== 0) console.error("[fast-export]", e.slice(-600)); ok(c === 0); });
    p.on("error", () => { clearTimeout(t); ok(false); });
  });
}
function probe(f: string): Promise<{ dur: number; profile: string; w: number; h: number; audio: boolean }> {
  return new Promise((ok) => {
    const p = spawn("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type,profile,width,height", "-of", "json", f]); let o = "";
    p.stdout.on("data", (d) => (o += d));
    p.on("close", () => { try { const j = JSON.parse(o), v = (j.streams || []).find((s: any) => s.codec_type === "video") || {};
      ok({ dur: Number(j.format?.duration) || 0, profile: String(v.profile || ""), w: v.width, h: v.height, audio: (j.streams || []).some((s: any) => s.codec_type === "audio") }); }
      catch { ok({ dur: 0, profile: "", w: 0, h: 0, audio: false }); } });
    p.on("error", () => ok({ dur: 0, profile: "", w: 0, h: 0, audio: false }));
  });
}

export function registerAmFastExport(app: Express, MEDIA: string, PUB: string, gate: RequestHandler) {
  const cache = new Map<string, Promise<string | null>>();
  // intro/outro at the picture's own size: 720×1280, or native 1080×1920 for the locked 9:16 studio (Lanczos)
  function bumperTs(profile: string, w = 720, h = 1280): Promise<string | null> {
    const prof0 = /baseline/i.test(profile) ? "baseline" : /high/i.test(profile) ? "high" : "main", prof = `${prof0}-${w}x${h}`;
    if (!cache.has(prof)) cache.set(prof, (async () => {
      const f = path.join(MEDIA, `am-bumper-${prof0}-${w}x${h}.ts`);
      if (fs.existsSync(f) && fs.statSync(f).size > 10000) return f;
      const ok = await ffmpeg(["-i", bumperFile(PUB), "-an", "-c:v", "libx264", "-profile:v", prof0, "-preset", "veryfast", "-crf", w > 720 ? "18" : "21", "-pix_fmt", "yuv420p", "-r", "30",
        "-vf", `scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`, "-bsf:v", "h264_mp4toannexb", "-f", "mpegts", f]);
      if (!ok) { cache.delete(prof); return null; } return f;
    })());
    return cache.get(prof)!.then((f) => (f && fs.existsSync(f) ? f : (cache.delete(prof), bumperTs(profile, w, h))));
  }
  const local = (u: unknown) => { const n = path.basename(String(u || "").split("?")[0]); const f = n ? path.join(MEDIA, n) : ""; return f && fs.existsSync(f) ? f : ""; };

  app.post("/api/export-fast", gate, express.raw({ type: "*/*", limit: "500mb" }), async (req, res) => {
    const id = crypto.randomBytes(6).toString("hex");
    const src = path.join(MEDIA, `am-fast-${id}.mp4`), mix = path.join(MEDIA, `am-fast-${id}.m4a`), mts = path.join(MEDIA, `am-fast-${id}.ts`);
    try {
      const body = req.body as Buffer;
      if (!body?.length) return res.status(400).json({ message: "ቪዲዮ አልደረሰም።" });
      fs.writeFileSync(src, body);
      const v = await probe(src);
      if (!v.dur) return res.status(400).json({ message: "ቪዲዮው ሊነበብ አልቻለም።" });
      const D = v.dur.toFixed(3);
      // ---- soundtrack for the news part: voice (with the sponsor break cut in) + music, exactly as long as the picture
      const voice = local(req.query.audio), music = local(req.query.music), ad = local(req.query.ad);
      const adAt = Number(req.query.adAt), adLen = Number(req.query.adLen) || 0, hasAd = Number.isFinite(adAt) && adAt >= 0 && adLen > 0;
      const mgain = Math.max(0, Math.min(2, Number(req.query.mgain) || 1));
      const ins: string[] = [], f: string[] = [];
      const A = "aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo";
      let n = 0;
      const vIn = voice ? (ins.push("-i", voice), n++) : (ins.push("-f", "lavfi", "-t", D, "-i", "anullsrc=r=44100:cl=stereo"), n++);
      if (hasAd) {
        const adProbe = ad ? await probe(ad) : null;
        const aIn = adProbe?.audio ? (ins.push("-i", ad), n++) : (ins.push("-f", "lavfi", "-t", String(adLen), "-i", "anullsrc=r=44100:cl=stereo"), n++);
        f.push(`[${vIn}:a]${A},asplit[v1][v2]`, `[v1]atrim=0:${adAt.toFixed(3)},asetpts=PTS-STARTPTS[va]`, `[v2]atrim=${adAt.toFixed(3)},asetpts=PTS-STARTPTS[vb]`,
          `[${aIn}:a]${A},atrim=0:${adLen},apad=whole_dur=${adLen},asetpts=PTS-STARTPTS[ab]`, `[va][ab][vb]concat=n=3:v=0:a=1[voice]`);
      } else f.push(`[${vIn}:a]${A}[voice]`);
      if (music) {
        const mIn = (ins.push("-stream_loop", "-1", "-i", music), n++);
        f.push(`[${mIn}:a]${A},volume=${mgain.toFixed(3)},atrim=0:${D}[mus]`, `[voice][mus]amix=inputs=2:duration=first:normalize=0[mx]`);
      } else f.push(`[voice]anull[mx]`);
      f.push(`[mx]apad,atrim=0:${D}[a]`);
      if (!(await ffmpeg([...ins, "-filter_complex", f.join(";"), "-map", "[a]", "-c:a", "aac", "-b:a", "160k", "-ar", "44100", mix]))) throw new Error("ድምጹን ማዘጋጀት አልተቻለም");
      const name = `amharic-studio-${id}-io.mp4`, out = path.join(MEDIA, name);
      // ---- Mizan intro + outro by stream copy (cached per H.264 profile); fallback: no intro rather than a failed export
      let joined = false;
      const bfile = bumperFile(PUB);
      if (req.query.bumpers === "1" && fs.existsSync(bfile) && ((v.w === 720 && v.h === 1280) || (v.w === 1080 && v.h === 1920))) {
        const bts = await bumperTs(v.profile, v.w, v.h);
        if (bts && (await ffmpeg(["-i", src, "-an", "-c:v", "copy", "-bsf:v", "h264_mp4toannexb", "-f", "mpegts", mts]))) {
          joined = await ffmpeg(["-i", `concat:${bts}|${mts}|${bts}`, "-i", bfile, "-i", mix, "-i", bfile,
            "-filter_complex", `[1:a]${A}[ia];[2:a]${A}[ma];[3:a]${A}[oa];[ia][ma][oa]concat=n=3:v=0:a=1[a]`,
            "-map", "0:v:0", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-movflags", "+faststart", out]);
        }
      }
      if (!joined && !(await ffmpeg(["-i", src, "-i", mix, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "copy", "-shortest", "-movflags", "+faststart", out]))) throw new Error("ቪዲዮውን ማጣመር አልተቻለም");
      res.json({ name, download: `/api/download/${name}`, bumpers: joined });
    } catch (e) {
      res.status(500).json({ message: String((e as Error)?.message || e) });
    } finally {
      for (const x of [src, mix, mts]) { try { fs.unlinkSync(x); } catch { /* ignore */ } }
    }
  });
}
