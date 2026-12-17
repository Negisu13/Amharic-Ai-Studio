// "እውነተኛ AI ቪዲዮ (Talking Avatar)": anchor portrait + Amharic voice → lip-synced talking-head MP4 via the Hedra API.
// Optional and paid by Hedra (per second of video). Without HEDRA_API_KEY the feature reports itself as off.
import type { Express } from "express";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";

type Ctx = { MEDIA: string; fail: (res: any, e: unknown) => void; PUB: string };
type Job = { id: string; status: "queued" | "working" | "done" | "error"; progress: number; url?: string; error?: string; at: number };

const BASE = process.env.HEDRA_API_BASE || "https://api.hedra.com/web-app/public";
const MODEL = process.env.HEDRA_MODEL_ID || "26f0fc66-152b-40ab-abed-76c43df99bc8"; // Hedra Avatar (Character-3 family)
const RES = process.env.HEDRA_RESOLUTION || "540p";
const key = () => (process.env.HEDRA_API_KEY || "").trim();
const jobs = new Map<string, Job>();

function ff(args: string[]) {
  return new Promise<boolean>((ok) => { const p = spawn("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...args]); p.on("close", (c) => ok(c === 0)); p.on("error", () => ok(false)); });
}
async function hedra(p: string, init: RequestInit = {}) {
  const r = await fetch(BASE + p, { ...init, headers: { "X-API-Key": key(), ...(init.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json" } : {}), ...(init.headers || {}) } });
  const t = await r.text(); let j: any; try { j = JSON.parse(t); } catch { j = { raw: t }; }
  if (!r.ok) {
    const m = j?.detail?.[0]?.msg || j?.detail || j?.message || j?.error || t.slice(0, 200);
    throw new Error(r.status === 401 || r.status === 403 ? "የHedra API ቁልፍ ትክክል አይደለም።" : r.status === 402 ? "የHedra ሂሳብህ ክሬዲት የለውም፤ በhedra.com ክሬዲት ሙላ።" : `Hedra ${r.status}: ${typeof m === "string" ? m : JSON.stringify(m)}`);
  }
  return j;
}
async function upload(file: string, type: "image" | "audio") {
  const a = await hedra("/assets", { method: "POST", body: JSON.stringify({ name: path.basename(file), type }) });
  const fd = new FormData();
  fd.append("file", new Blob([fs.readFileSync(file)], { type: type === "image" ? "image/jpeg" : "audio/mpeg" }), path.basename(file));
  await hedra(`/assets/${a.id}/upload`, { method: "POST", body: fd });
  return String(a.id);
}
async function videoUrl(st: any) {
  const direct = st?.url || st?.download_url || st?.video_url || st?.asset?.url;
  if (direct) return String(direct);
  if (st?.asset_id) {
    const l = await hedra(`/assets?type=video&ids=${encodeURIComponent(st.asset_id)}`);
    const it = Array.isArray(l) ? l[0] : l?.data?.[0];
    const u = it?.asset?.url || it?.url;
    if (u) return String(u);
  }
  throw new Error("Hedra ቪዲዮው ተሰርቷል ግን የማውረጃ አድራሻ አልተገኘም።");
}

async function run(job: Job, image: string, audio: string, durMs: number, out: string) {
  try {
    job.status = "working";
    const [imgId, audId] = await Promise.all([upload(image, "image"), upload(audio, "audio")]);
    job.progress = 0.05;
    const g = await hedra("/generations", { method: "POST", body: JSON.stringify({
      type: "video", ai_model_id: MODEL, start_keyframe_id: imgId, audio_id: audId,
      generated_video_inputs: {
        text_prompt: "A professional TV news anchor speaking clearly to the camera in a calm, confident newsroom manner. Natural blinking, subtle head movement, steady shoulders.",
        resolution: RES, aspect_ratio: "1:1", duration_ms: durMs,
      },
    }) });
    const gid = g.id || g.generation_id;
    const t0 = Date.now();
    for (;;) {
      await new Promise((r) => setTimeout(r, 5000));
      const st = await hedra(`/generations/${gid}/status`);
      const s = String(st.status || "").toLowerCase();
      if (typeof st.progress === "number") job.progress = Math.max(job.progress, Math.min(0.97, st.progress));
      if (s === "complete" || s === "completed" || s === "succeeded") {
        const u = await videoUrl(st);
        const r = await fetch(u); if (!r.ok) throw new Error(`ቪዲዮውን ማውረድ አልተቻለም (${r.status})`);
        fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
        job.url = `/api/media/${path.basename(out)}`; job.status = "done"; job.progress = 1; return;
      }
      if (s === "error" || s === "failed") throw new Error(`Hedra አልተሳካም፦ ${st.error_message || st.error || "ያልታወቀ ስህተት"}`);
      if (Date.now() - t0 > 20 * 60 * 1000) throw new Error("Hedra ከ20 ደቂቃ በላይ ወሰደ፤ እንደገና ሞክር።");
    }
  } catch (e: any) { job.status = "error"; job.error = String(e?.message || e); }
}

export function registerAvatar(app: Express, ctx: Ctx) {
  const media = (u: string) => path.join(ctx.MEDIA, path.basename(String(u || "").split("?")[0]));
  app.get("/api/avatar/status", (_req, res) => res.json({ enabled: !!key(), provider: "Hedra", resolution: RES }));

  // body: { image: stock id ("selam") or /api/media/... url, audioUrl, windows?: [[start,end],...] (seconds this anchor speaks), duration }
  app.post("/api/avatar-video", async (req, res) => {
    try {
      if (!key()) return res.status(400).json({ message: "እውነተኛ AI ቪዲዮ ለመስራት የHedra API ቁልፍ ያስፈልጋል። በRailway → Variables ውስጥ HEDRA_API_KEY ጨምር።" });
      const { image = "", audioUrl = "", windows = null } = req.body || {};
      const imgFile = /^[a-z0-9-]+$/i.test(image) ? path.join(ctx.PUB, "presenters", `${image}.jpg`) : media(image);
      const audFile = media(audioUrl);
      if (!fs.existsSync(imgFile)) return res.status(404).json({ message: "የአቅራቢው ፎቶ አልተገኘም" });
      if (!fs.existsSync(audFile)) return res.status(404).json({ message: "ድምፁ አልተገኘም፤ መጀመሪያ ድምፅ ፍጠር" });
      const win: [number, number][] = Array.isArray(windows) ? windows.filter((w: any) => Array.isArray(w) && w.length === 2).map((w: any) => [Number(w[0]), Number(w[1])]) : [];
      const h = crypto.createHash("sha1").update(`${imgFile}|${audFile}|${JSON.stringify(win)}|${RES}`).digest("hex").slice(0, 16);
      const out = path.join(ctx.MEDIA, `avatar-${h}.mp4`);
      const existing = jobs.get(h);
      if (fs.existsSync(out)) return res.json({ job: h, status: "done", progress: 1, url: `/api/media/${path.basename(out)}` });
      if (existing && existing.status !== "error") return res.json({ job: h, status: existing.status, progress: existing.progress });
      // this anchor's own audio: the other speaker's lines are silenced so the lips only move when this anchor talks
      let aud = audFile;
      if (win.length) {
        aud = path.join(ctx.MEDIA, `avatar-${h}.mp3`);
        const on = win.map(([a, b]) => `between(t,${a.toFixed(2)},${b.toFixed(2)})`).join("+");
        const ok = await ff(["-i", audFile, "-af", `volume=enable='not(${on})':volume=0`, "-ac", "1", "-ar", "44100", "-b:a", "128k", aud]);
        if (!ok) aud = audFile;
      }
      const dur = await new Promise<number>((ok) => {
        const p = spawn("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", aud]); let s = "";
        p.stdout.on("data", (d) => (s += d)); p.on("close", () => ok(Number(s) || 0)); p.on("error", () => ok(0));
      });
      const job: Job = { id: h, status: "queued", progress: 0, at: Date.now() };
      jobs.set(h, job);
      run(job, imgFile, aud, Math.max(1000, Math.round(dur * 1000)), out);
      res.json({ job: h, status: job.status, progress: 0 });
    } catch (e) { ctx.fail(res, e); }
  });

  app.get("/api/avatar-video/:job", (req, res) => {
    const j = jobs.get(String(req.params.job));
    const out = path.join(ctx.MEDIA, `avatar-${String(req.params.job).replace(/[^a-f0-9]/g, "")}.mp4`);
    if (!j) return fs.existsSync(out) ? res.json({ status: "done", progress: 1, url: `/api/media/${path.basename(out)}` }) : res.status(404).json({ message: "ስራው አልተገኘም፤ እንደገና ጀምር" });
    res.json({ status: j.status, progress: j.progress, url: j.url, error: j.error });
  });
}
