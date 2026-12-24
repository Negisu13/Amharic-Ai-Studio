// "ሚዛን ኔትወርክ" tab — reads published, non-confidential stories from Mizan Network (network.mmizanmedia.com).
// Separate module: touches no other page. The key stays on the server (Railway variable MIZAN_NETWORK_KEY).
import type { Express } from "express";

const NETWORK = (process.env.MIZAN_NETWORK_URL || "https://network.mmizanmedia.com").replace(/\/+$/, "");
let cache: { at: number; body: any } | null = null;

export function registerNetworkFeed(app: Express) {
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
