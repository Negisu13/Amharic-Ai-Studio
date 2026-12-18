// English page only: optional lip-synced talking anchor via Hedra (own copy of the logic; the Amharic avatar.ts is untouched).
// Needs HEDRA_API_KEY on the server (paid per second by Hedra). Without it the English page uses its built-in animation.
import type { Express } from "express";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";

type Ctx = { MEDIA: string; PUB: string; fail: (res: any, e: unknown) => void };
type Job = { status: "queued" | "working" | "done" | "error"; progress: number; url?: string; error?: string };
const BASE = process.env.HEDRA_API_BASE || "https://api.hedra.com/web-app/public";
const MODEL = process.env.HEDRA_MODEL_ID || "26f0fc66-152b-40ab-abed-76c43df99bc8";
const RES = process.env.HEDRA_RESOLUTION || "540p";
const key = () => (process.env.HEDRA_API_KEY || "").trim();
const jobs = new Map<string, Job>();
const IDS = ["bereket", "emily", "daniel", "liya", "marcus", "anjali", "omar", "grace"];

const run = (cmd: string, args: string[]) => new Promise<string | null>((ok) => {
  const p = spawn(cmd, args); let o = ""; p.stdout.on("data", (d) => (o += d)); p.on("close", (c) => ok(c === 0 ? o : null)); p.on("error", () => ok(null));
});
async function hedra(p: string, init: RequestInit = {}) {
  const r = await fetch(BASE + p, { ...init, headers: { "X-API-Key": key(), ...(init.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json" } : {}), ...(init.headers || {}) } });
  const t = await r.text(); let j: any; try { j = JSON.parse(t); } catch { j = { raw: t }; }
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? "The Hedra API key is not valid." : r.status === 402 ? "Your Hedra account has no credits left (top up at hedra.com)." : `Hedra ${r.status}: ${String(j?.detail?.[0]?.msg || j?.message || t).slice(0, 200)}`);
  return j;
}
async function upload(file: string, type: "image" | "audio") {
  const a = await hedra("/assets", { method: "POST", body: JSON.stringify({ name: path.basename(file), type }) });
  const fd = new FormData();
  fd.append("file", new Blob([fs.readFileSync(file)], { type: type === "image" ? "image/jpeg" : "audio/mpeg" }), path.basename(file));
  await hedra(`/assets/${a.id}/upload`, { method: "POST", body: fd });
  return String(a.id);
}
async function work(job: Job, image: string, audio: string, durMs: number, out: string) {
  try {
    job.status = "working";
    const [imgId, audId] = await Promise.all([upload(image, "image"), upload(audio, "audio")]);
    const g = await hedra("/generations", { method: "POST", body: JSON.stringify({
      type: "video", ai_model_id: MODEL, start_keyframe_id: imgId, audio_id: audId,
      generated_video_inputs: { text_prompt: "A professional American TV news anchor reading the news to camera: calm, confident, natural blinking, subtle head movement, steady shoulders.", resolution: RES, aspect_ratio: "1:1", duration_ms: durMs },
    }) });
    const gid = g.id || g.generation_id, t0 = Date.now();
    for (;;) {
      await new Promise((r) => setTimeout(r, 5000));
      const st = await hedra(`/generations/${gid}/status`), s = String(st.status || "").toLowerCase();
      if (typeof st.progress === "number") job.progress = Math.max(job.progress, Math.min(0.97, st.progress));
      if (["complete", "completed", "succeeded"].includes(s)) {
        let u = st.url || st.download_url || st.video_url || st.asset?.url;
        if (!u && st.asset_id) { const l = await hedra(`/assets?type=video&ids=${encodeURIComponent(st.asset_id)}`); const it = Array.isArray(l) ? l[0] : l?.data?.[0]; u = it?.asset?.url || it?.url; }
        if (!u) throw new Error("Hedra finished but gave no download link.");
        const r = await fetch(String(u)); if (!r.ok) throw new Error(`Could not download the Hedra video (${r.status}).`);
        fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
        job.url = `/api/media/${path.basename(out)}`; job.status = "done"; job.progress = 1; return;
      }
      if (s === "error" || s === "failed") throw new Error(`Hedra failed: ${st.error_message || st.error || "unknown error"}`);
      if (Date.now() - t0 > 20 * 60 * 1000) throw new Error("Hedra took more than 20 minutes — try again.");
    }
  } catch (e: any) { job.status = "error"; job.error = String(e?.message || e); }
}

export function registerGlobalAvatar(app: Express, ctx: Ctx) {
  app.get("/api/global/avatar/status", (_req, res) => res.json({ enabled: !!key(), provider: "Hedra" }));
  app.post("/api/global/avatar", async (req, res) => {
    try {
      if (!key()) return res.status(400).json({ message: "The AI talking video needs a Hedra API key: add HEDRA_API_KEY in Railway → Variables. The built-in animation works without it." });
      const anchor = String(req.body?.anchor || ""), audioUrl = String(req.body?.audioUrl || "");
      if (!IDS.includes(anchor)) return res.status(400).json({ message: "Unknown anchor." });
      const audio = path.join(ctx.MEDIA, path.basename(audioUrl.split("?")[0]));
      if (!fs.existsSync(audio)) return res.status(404).json({ message: "Create the voice first." });
      const h = crypto.createHash("sha1").update(`g|${anchor}|${audio}|${RES}`).digest("hex").slice(0, 16);
      const out = path.join(ctx.MEDIA, `global-avatar-${h}.mp4`);
      if (fs.existsSync(out)) return res.json({ job: h, status: "done", progress: 1, url: `/api/media/${path.basename(out)}` });
      const ex = jobs.get(h); if (ex && ex.status !== "error") return res.json({ job: h, ...ex });
      // square keyframe centred on the anchor (Hedra makes a 1:1 video)
      const img = path.join(ctx.MEDIA, `global-avatar-${anchor}.jpg`);
      if (!fs.existsSync(img)) await run("ffmpeg", ["-y", "-i", path.join(ctx.PUB, "global", "anchors", `${anchor}.jpg`), "-vf", "crop='min(iw,ih)':'min(iw,ih)',scale=1024:1024", "-q:v", "3", img]);
      const dur = Number(await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", audio])) || 0;
      const job: Job = { status: "queued", progress: 0 }; jobs.set(h, job);
      void work(job, img, audio, Math.max(1000, Math.round(dur * 1000)), out);
      res.json({ job: h, ...job });
    } catch (e) { ctx.fail(res, e); }
  });
  app.get("/api/global/avatar/:job", (req, res) => {
    const id = String(req.params.job).replace(/[^a-f0-9]/g, ""), j = jobs.get(id), out = path.join(ctx.MEDIA, `global-avatar-${id}.mp4`);
    if (!j) return fs.existsSync(out) ? res.json({ status: "done", progress: 1, url: `/api/media/${path.basename(out)}` }) : res.status(404).json({ message: "Job not found — start again." });
    res.json(j);
  });
}
