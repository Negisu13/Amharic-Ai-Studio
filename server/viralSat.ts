// Creative Viral Director — satellite map card (free, no API key).
// Esri World Imagery + Esri Boundaries & Places (+ Transportation on the closest level) tiles are fetched,
// cached on disk and stitched into one JPEG per zoom level, centred on the story's place. The preview and the
// FFmpeg export both draw these same pictures (shared/viralDraw.ts); if the tiles can't be fetched the card
// falls back to the vector map, so an export never breaks.
import fs from "fs";
import path from "path";
import crypto from "crypto";

const BASE = process.env.VIRAL_TILE_BASE || "https://server.arcgisonline.com/ArcGIS/rest/services"; // override only for offline tests
const IMAGERY = "World_Imagery/MapServer", PLACES = "Reference/World_Boundaries_and_Places/MapServer", ROADS = "Reference/World_Transportation/MapServer";
export const SAT_ATTRIBUTION = "Imagery © Esri, Maxar, Earthstar Geographics";
export type SatLevel = { z: number; url: string; file: string; cx: number; cy: number; w: number; h: number };
export type SatInfo = { kind: "city" | "country"; levels: SatLevel[]; attribution: string };
type Place = { name?: string; country?: string; lat: number; lon: number };

// stitched picture per level: 5 tiles wide, 8 tall (3 rows above the centre, 4 below — the pin sits in the upper-middle)
const COLS = [-2, -1, 0, 1, 2], ROWS = [-3, -2, -1, 0, 1, 2, 3, 4];
const inflight = new Map<string, Promise<SatInfo | null>>();

/** city / facility stories end on the streets (z13), country-wide stories on the whole country (z6) */
export function satKind(p: Place): "city" | "country" {
  const n = String(p.name || "").trim().toLowerCase(), c = String(p.country || "").trim().toLowerCase();
  return n && c && n !== c ? "city" : n && !c ? "city" : "country";
}
const levelsFor = (k: "city" | "country") => (k === "city" ? [5, 7, 9, 11, 13] : [3, 4, 5, 6]);
const px = (lat: number, lon: number, z: number) => {
  const n = 256 * 2 ** z, s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return { x: ((lon + 180) / 360) * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
};

async function tile(dir: string, layer: string, z: number, x: number, y: number): Promise<Buffer | null> {
  const n = 2 ** z; if (y < 0 || y >= n) return null; x = ((x % n) + n) % n;
  const ext = layer === IMAGERY ? "jpg" : "png";
  const f = path.join(dir, layer.replace(/\W+/g, "_"), String(z), String(x), `${y}.${ext}`);
  try { if (fs.existsSync(f)) return fs.readFileSync(f); } catch { /* fetch again */ }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(`${BASE}/${layer}/tile/${z}/${y}/${x}`, { headers: { "User-Agent": "MizanMediaStudio/1.0 (https://mmizanmedia.com; contact@mmizanmedia.com)" }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) { if (r.status === 404) return null; continue; }
      const b = Buffer.from(await r.arrayBuffer()); if (b.length < 100) return null;
      fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); return b;
    } catch { /* retry once */ }
  }
  return null;
}
async function pool<T>(jobs: (() => Promise<T>)[], n: number): Promise<T[]> {
  const out: T[] = new Array(jobs.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => { while (i < jobs.length) { const k = i++; out[k] = await jobs[k](); } }));
  return out;
}

/** Builds (or reads from the cache) the stitched satellite levels for a place. null = not available (use the vector map). */
export function satMap(MEDIA: string, p: Place): Promise<SatInfo | null> {
  if (!Number.isFinite(p?.lat) || !Number.isFinite(p?.lon)) return Promise.resolve(null);
  const kind = satKind(p), key = crypto.createHash("sha1").update(`${kind}|${p.lat.toFixed(4)}|${p.lon.toFixed(4)}`).digest("hex").slice(0, 14);
  const meta = path.join(MEDIA, `satmap-${key}.json`);
  try { if (fs.existsSync(meta)) { const j = JSON.parse(fs.readFileSync(meta, "utf8")) as SatInfo; if (j.levels.every((l) => fs.existsSync(l.file))) return Promise.resolve(j); } } catch { /* rebuild */ }
  if (inflight.has(key)) return inflight.get(key)!;
  const job = (async (): Promise<SatInfo | null> => {
    const NC = await import("@napi-rs/canvas");
    const tdir = path.join(MEDIA, "sat-tiles"), levels: SatLevel[] = [], zs = levelsFor(kind);
    for (const z of zs) {
      const c = px(p.lat, p.lon, z), tx = Math.floor(c.x / 256), ty = Math.floor(c.y / 256);
      const cells = ROWS.flatMap((dy) => COLS.map((dx) => ({ dx, dy })));
      const layers = [IMAGERY, PLACES, ...(z === zs[zs.length - 1] && kind === "city" ? [ROADS] : [])];
      const got = await pool(cells.flatMap((cl) => layers.map((L) => () => tile(tdir, L, z, tx + cl.dx, ty + cl.dy))), 12);
      const W = COLS.length * 256, H = ROWS.length * 256, cv = NC.createCanvas(W, H), x = cv.getContext("2d");
      x.fillStyle = "#0b1b2b"; x.fillRect(0, 0, W, H);
      let ok = 0;
      for (let li = 0; li < layers.length; li++) for (let ci = 0; ci < cells.length; ci++) {
        const b = got[ci * layers.length + li]; if (!b) continue;
        try { const im = await NC.loadImage(b); x.drawImage(im, (cells[ci].dx - COLS[0]) * 256, (cells[ci].dy - ROWS[0]) * 256, 256, 256); if (li === 0) ok++; } catch { /* bad tile */ }
      }
      if (ok < cells.length * 0.8) { if (z === zs[zs.length - 1]) return null; continue; } // too many holes: skip this level (the last one is required)
      const name = `satmap-${key}-z${z}.jpg`, file = path.join(MEDIA, name);
      fs.writeFileSync(file, await cv.encode("jpeg", 86));
      levels.push({ z, url: `/api/media/${name}`, file, cx: (tx - (tx + COLS[0])) * 256 + (c.x - tx * 256), cy: (ty - (ty + ROWS[0])) * 256 + (c.y - ty * 256), w: W, h: H });
    }
    if (levels.length < 2) return null;
    const info: SatInfo = { kind, levels, attribution: SAT_ATTRIBUTION };
    fs.writeFileSync(meta, JSON.stringify(info)); return info;
  })().catch((e) => { console.error("[viral] satellite map", e?.message || e); return null; }).finally(() => { inflight.delete(key); });
  inflight.set(key, job); return job;
}
