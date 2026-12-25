// "ሚዛን ኔትወርክ" tab — reads published, non-confidential stories from Mizan Network (network.mmizanmedia.com).
// Separate module: touches no other page. The key stays on the server (Railway variable MIZAN_NETWORK_KEY).
import type { Express } from "express";
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

const NETWORK = (process.env.MIZAN_NETWORK_URL || "https://network.mmizanmedia.com").replace(/\/+$/, "");
let cache: { at: number; body: any } | null = null;

/** Remux audio/video without any metadata (GPS, device, dates, chapters). Throws if ffmpeg fails, so an unstripped file is never used. */
function stripAv(input: string, output: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const ff = spawn("ffmpeg", ["-y", "-v", "error", "-i", input, "-map", "0:v?", "-map", "0:a?", "-map_metadata", "-1", "-map_metadata:s:v", "-1", "-map_metadata:s:a", "-1",
      "-map_chapters", "-1", "-c", "copy", "-movflags", "+faststart", output]);
    let err = ""; ff.stderr.on("data", (d) => { err += d; });
    ff.on("error", reject);
    ff.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err.slice(0, 300) || `ffmpeg ${code}`))));
  });
}

export function registerNetworkFeed(app: Express) {
  // one evidence file, for the studio's own inputs (images already stripped by Mizan Network; audio/video stripped here)
  app.get("/api/network/evidence/:id", async (req, res) => {
    const key = process.env.MIZAN_NETWORK_KEY || "", id = String(req.params.id);
    if (!key) return res.status(503).json({ message: "MIZAN_NETWORK_KEY ገና አልተቀመጠም።" });
    if (!/^[0-9a-f-]{36}$/.test(id)) return res.status(404).json({ message: "አልተገኘም።" });
    let dir = "";
    try {
      const r = await fetch(`${NETWORK}/api/feed/evidence/${id}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(120_000) });
      if (!r.ok) return res.status(r.status === 404 ? 404 : 502).json({ message: "ፋይሉን ማምጣት አልተቻለም።" });
      const type = r.headers.get("content-type") || "";
      const buf = Buffer.from(await r.arrayBuffer());
      if (type.startsWith("image/")) { res.setHeader("Content-Type", type); res.setHeader("Cache-Control", "no-store"); return res.end(buf); }
      if (!type.startsWith("video/") && !type.startsWith("audio/")) return res.status(415).json({ message: "ይህ ዓይነት ፋይል አይደገፍም።" });
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "mzn-"));
      const video = type.startsWith("video/");
      const inExt = (type.split("/")[1] || "bin").replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
      const src = path.join(dir, `in.${inExt}`), out = path.join(dir, video ? "out.mp4" : "out.m4a");
      fs.writeFileSync(src, buf);
      try { await stripAv(src, out); }
      catch {
        // not remuxable as-is (e.g. webm/ogg/mp3 audio): re-encode, still without metadata
        const args = video ? ["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac"] : ["-vn", "-c:a", "aac", "-b:a", "160k"];
        await new Promise<void>((ok, bad) => { const ff = spawn("ffmpeg", ["-y", "-v", "error", "-i", src, "-map_metadata", "-1", "-map_chapters", "-1", ...args, "-movflags", "+faststart", out]); ff.on("error", bad); ff.on("close", (c) => (c === 0 ? ok() : bad(new Error("ffmpeg")))); });
      }
      res.setHeader("Content-Type", video ? "video/mp4" : "audio/mp4"); res.setHeader("Cache-Control", "no-store");
      res.end(fs.readFileSync(out));
    } catch {
      if (!res.headersSent) res.status(502).json({ message: "ፋይሉን ማዘጋጀት አልተቻለም።" });
    } finally {
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  app.get("/api/network/stories", async (req, res) => {
    const key = process.env.MIZAN_NETWORK_KEY || "";
    if (!key) return res.status(503).json({ ok: false, setup: true, message: "MIZAN_NETWORK_KEY ገና አልተቀመጠም።" });
    if (cache && Date.now() - cache.at < 60_000 && req.query.fresh !== "1") return res.json(cache.body);
    try {
      const r = await fetch(`${NETWORK}/api/feed/stories`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
      const j: any = await r.json().catch(() => ({}));
      if (r.status === 401) return res.status(502).json({ ok: false, setup: true, message: "ቁልፉ ትክክል አይደለም — ከሚዛን ኔትወርክ መገለጫ ገጽ እንደገና ይገልብጡት።" });
      if (!r.ok || !j.ok) return res.status(502).json({ ok: false, message: "ሚዛን ኔትወርክ አሁን አልመለሰም።" });
      cache = { at: Date.now(), body: j };
      res.json(j);
    } catch {
      res.status(502).json({ ok: false, message: "ሚዛን ኔትወርክ አሁን አልመለሰም።" });
    }
  });
}
