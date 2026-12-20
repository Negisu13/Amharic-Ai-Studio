// Mizan Media intro + outro ("bumper") around a finished news video — used by the Amharic news page (/api/export with
// bumpers=1) and the English page (/api/global/finish). The bumper is the 10-second brand clip, prepared once as
// 720×1280 / 30 fps / AAC 44.1 kHz stereo (client/public/bumper/mizan-bumper-916.mp4), so nothing is cut or stretched.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const run = (cmd: string, args: string[], timeoutMs = 15 * 60 * 1000) => new Promise<{ ok: boolean; out: string }>((done) => {
  const p = spawn(cmd, args); let out = "";
  p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
  const timer = setTimeout(() => { try { p.kill("SIGKILL"); } catch { /* ignore */ } done({ ok: false, out }); }, timeoutMs);
  p.on("close", (c) => { clearTimeout(timer); done({ ok: c === 0, out }); });
  p.on("error", () => { clearTimeout(timer); done({ ok: false, out }); });
});
async function probe(file: string) {
  const r = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", file], 60000);
  try { const j = JSON.parse(r.out); return { dur: Number(j.format?.duration) || 0, audio: (j.streams || []).some((s: any) => s.codec_type === "audio") }; } catch { return { dur: 0, audio: false }; }
}
export const bumperFile = (pub: string) => path.join(pub, "bumper", "mizan-bumper-916.mp4");

/** intro → news → outro, with 0.6 s picture and sound cross-fades. Returns false (and leaves `out` absent) on failure. */
export async function addBumpers(main: string, out: string, pub: string): Promise<boolean> {
  const bumper = bumperFile(pub);
  if (!fs.existsSync(bumper) || !fs.existsSync(main)) return false;
  const [b, m] = await Promise.all([probe(bumper), probe(main)]);
  if (!b.dur || !m.dur || m.dur < 2) return false;
  const X = 0.6, V = "setsar=1,fps=30,format=yuv420p,settb=AVTB", A = "aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo";
  const mainAudio = m.audio ? `[1:a]${A}[ma]` : `anullsrc=r=44100:cl=stereo,atrim=0:${m.dur.toFixed(3)}[ma]`;
  const fc = [
    `[0:v]${V}[iv]`, `[2:v]${V}[ov]`,
    `[1:v]scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:black,${V}[mv]`,
    `[iv][mv]xfade=transition=fade:duration=${X}:offset=${(b.dur - X).toFixed(3)}[im]`,
    `[im][ov]xfade=transition=fade:duration=${X}:offset=${(b.dur + m.dur - 2 * X).toFixed(3)}[v]`,
    `[0:a]${A}[ia]`, mainAudio, `[2:a]${A}[oa]`,
    `[ia][ma]acrossfade=d=${X}:c1=tri:c2=tri[x]`, `[x][oa]acrossfade=d=${X}:c1=tri:c2=tri[a]`,
  ].join(";");
  const r = await run("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", "-i", bumper, "-i", main, "-i", bumper, "-filter_complex", fc, "-map", "[v]", "-map", "[a]",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-r", "30", "-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-movflags", "+faststart", out]);
  if (!r.ok || !fs.existsSync(out) || fs.statSync(out).size < 1000) { console.error("bumpers failed", r.out.slice(-800)); try { fs.unlinkSync(out); } catch { /* ignore */ } return false; }
  return true;
}
