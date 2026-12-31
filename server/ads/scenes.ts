// Storyboard scenes: generated video (Gemini Omni), generated pictures, or free stock footage.
// The work is a background job written to disk after every step: the page only asks "how far?", so no request can time out,
// and after a restart the job picks up the clips Google is already making instead of paying for them again.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { SCENE_SEC, USD_PER_IMAGE, USD_PER_SEC, type Clip, type Engine } from "@shared/ads/types";
import { dbPool } from "../complianceGate";
import { makeImage, NoBilling, makeVideo, pollVideo, type Ref } from "./google";
import { ff, oneAtATime, run, UserError } from "./util";

type Item = { id: string; prompt: string; search: string; state: "wait" | "run" | "done" | "error"; op?: string; at?: number; clip?: Clip; message?: string };
export type SceneJob = { id: string; engine: Engine; cast: string; ref: string; items: Item[]; at: number };
const live = new Map<string, SceneJob>();
const COST: Record<Engine, number> = { video: SCENE_SEC * USD_PER_SEC, image: USD_PER_IMAGE, stock: 0 };
export const DAILY = Math.max(0, Number(process.env.ADS_AI_DAILY_USD ?? 5) || 0);
const file = (dir: string, id: string) => path.join(dir, `job-${id}.json`);
let stored: Promise<unknown> = Promise.resolve();
const table = () => dbPool().then(async (db) => { if (db) await db.query("CREATE TABLE IF NOT EXISTS ads_jobs (id TEXT PRIMARY KEY, data JSONB NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now())"); return db; });
let jobsDb: ReturnType<typeof table> | null = null;
/** Every step goes to disk and to PostgreSQL: a redeploy empties the disk, and Google's job numbers must survive it. */
const save = (dir: string, j: SceneJob) => {
  const text = JSON.stringify(j);
  stored = stored.then(async () => { const db = await (jobsDb ||= table()); await db?.query("INSERT INTO ads_jobs(id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data", [j.id, text]); }).catch((e) => { jobsDb = null; console.error("[ads] job:", e?.message || e); });
  fs.writeFileSync(file(dir, j.id) + ".tmp", JSON.stringify(j)); fs.renameSync(file(dir, j.id) + ".tmp", file(dir, j.id)); };

// ---- daily spending limit, kept on disk ----
const today = () => new Date().toISOString().slice(0, 10);
export function spent(dir: string): number { try { const s = JSON.parse(fs.readFileSync(path.join(dir, "spend.json"), "utf8")); return s.day === today() ? Number(s.usd) || 0 : 0; } catch { return 0; } }
const note = (dir: string, usd: number) => fs.writeFileSync(path.join(dir, "spend.json"), JSON.stringify({ day: today(), usd: Math.max(0, +usd.toFixed(4)) }));
const spend = (dir: string, usd: number) => {
  note(dir, spent(dir) + usd);
  // a redeploy empties the disk: the database remembers what was spent today
  dbPool().then((db) => db?.query("INSERT INTO ads_spend(day, usd) VALUES ($1, GREATEST(0, $2::numeric)) ON CONFLICT (day) DO UPDATE SET usd = GREATEST(0, ads_spend.usd + $2::numeric)", [today(), usd])).catch((e) => console.error("[ads] spend:", e?.message || e));
};
let loaded: Promise<void> | null = null;
/** Today's spending from the database, read once after a start and before anything can be bought. */
export const spendReady = (dir: string) => (loaded ||= (async () => {
  try {
    const db = await dbPool(); if (!db) return;
    await db.query("CREATE TABLE IF NOT EXISTS ads_spend (day TEXT PRIMARY KEY, usd NUMERIC NOT NULL DEFAULT 0)");
    const r = await db.query("SELECT usd FROM ads_spend WHERE day = $1", [today()]); note(dir, Math.max(spent(dir), Number(r.rows[0]?.usd) || 0));
  } catch (e: any) { loaded = null; console.error("[ads] spend:", e?.message || e); }
})());

/** `fill` cuts a wide picture to 9:16 so it covers the whole screen (stock scenes; a product is never cropped). */
export async function toClip(dir: string, raw: string, kind: "video" | "photo", ai: boolean, fill = false): Promise<Clip> {
  const name = kind === "video" ? `clip-${crypto.randomBytes(8).toString("hex")}.mp4` : `photo-${crypto.randomBytes(8).toString("hex")}.jpg`, f = path.join(dir, name);
  const cut = fill ? "crop='min(iw,trunc(ih*9/16/2)*2)':ih," : "";
  await oneAtATime(() => kind === "video"
    ? ff(["-i", raw, "-t", "20", "-map", "0:v:0", "-an", "-vf", cut + "scale='if(gt(iw,ih),-2,min(1080,iw))':'if(gt(iw,ih),min(1080,ih),-2)',scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,fps=30,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-g", "15", "-movflags", "+faststart", f])
    : ff(["-i", raw, "-vf", cut + "scale='min(2160,iw)':-1", "-frames:v", "1", "-q:v", "2", f]));
  const j = JSON.parse(String(await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "json", f]))), s = j.streams?.[0];
  if (!s?.width) { fs.rmSync(f, { force: true }); throw new Error("no picture"); }
  return { id: name, kind, dur: kind === "video" ? Number(j.format?.duration) || 0 : 0, w: s.width, h: s.height, use: "auto", label: "", ...(ai ? { ai: true } : {}) };
}
async function keep(dir: string, data: Buffer, kind: "video" | "photo", ai: boolean, fill = false) {
  const raw = path.join(dir, `take-${crypto.randomBytes(8).toString("hex")}.bin`); fs.writeFileSync(raw, data);
  try { return await toClip(dir, raw, kind, ai, fill); } finally { fs.rmSync(raw, { force: true }); }
}
/** A frame of the first scene keeps the same person and mood in the next ones. */
async function refOf(dir: string, clip: string): Promise<Ref | null> {
  if (!clip || !fs.existsSync(path.join(dir, clip))) return null;
  try { const b = await run("ffmpeg", ["-hide_banner", "-loglevel", "error", ...(clip.endsWith(".mp4") ? ["-ss", "2"] : []), "-i", path.join(dir, clip), "-frames:v", "1", "-vf", "scale=720:-2", "-f", "mjpeg", "-q:v", "3", "pipe:1"]); return b.length > 1000 ? { data: b.toString("base64"), mime: "image/jpeg" } : null; } catch { return null; }
}

const LOOK = "Vertical 9:16, photorealistic, shot on a cinema camera, natural light with contrast, shallow depth of field, real skin texture, believable everyday acting. All people are fictional adults. No text, captions, logos, brand names or readable labels anywhere. Never show a product close-up: if an item is held it is small, plain and turned away.";
const promptOf = (j: SceneJob, it: Item, ref: boolean) => `${ref ? "Use the attached image only as reference: same main person, same clothes, same colour mood; new location and action as described. " : ""}${it.prompt}${j.cast ? ` Main person: ${j.cast}.` : ""} ${j.engine === "video" ? `One continuous ${SCENE_SEC}-second shot with clear movement and a dynamic camera move; the key action happens in the first two seconds. No speech, natural sound only.` : "A single dramatic film still that catches the moment of action."} ${LOOK}`;

// ---- free stock ----
async function getJSON(url: string, headers: Record<string, string> = {}) { const r = await fetch(url, { headers: { "user-agent": "GlovasStudio/1.0", ...headers }, signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error(`${new URL(url).hostname} ${r.status}`); return r.json() as Promise<any>; }
/** Drawn or rendered footage has no place next to a real product, whatever the site calls it. */
const DRAWN = /cartoon|animat|anime\b|illustrat|\b[23]-?d\b|render|cgi|vector|clip ?art|drawing|sketch|mascot|character|motion graphic|green ?screen|chroma|emoji|avatar|pixel|game/i;
async function stock(dir: string, q: string, used: Set<string>): Promise<Clip> {
  const c: { url: string; kind: "video" | "photo" }[] = [], e = encodeURIComponent(q), why: string[] = [];
  if (process.env.PEXELS_API_KEY) try {
    const j = await getJSON(`https://api.pexels.com/videos/search?query=${e}&orientation=portrait&per_page=10`, { Authorization: process.env.PEXELS_API_KEY });
    for (const v of j.videos || []) { if (DRAWN.test(String(v.url || ""))) continue; const f = (v.video_files || []).filter((x: any) => x.height > x.width && x.width >= 540 && x.width <= 1440).sort((a: any, b: any) => Math.abs(a.width - 1080) - Math.abs(b.width - 1080))[0]; if (f && v.duration >= 3) c.push({ url: f.link, kind: "video" }); }
  } catch (x: any) { why.push(x.message); }
  if (!c.length && process.env.PIXABAY_API_KEY) try {
    const j = await getJSON(`https://pixabay.com/api/videos/?key=${process.env.PIXABAY_API_KEY}&q=${e}&video_type=film&safesearch=true&per_page=30`);
    const real = (j.hits || []).filter((h: any) => h.type !== "animation" && !DRAWN.test(`${h.tags || ""} ${h.pageURL || ""}`));
    // upright footage first
    for (const h of real.sort((a: any, b: any) => (b.videos?.medium?.height > b.videos?.medium?.width ? 1 : 0) - (a.videos?.medium?.height > a.videos?.medium?.width ? 1 : 0))) { const f = h.videos?.medium?.url ? h.videos.medium : h.videos?.small; if (f?.url) c.push({ url: f.url, kind: "video" }); }
  } catch (x: any) { why.push(x.message); }
  if (!c.length) for (const s of [q, q.split(" ").slice(-2).join(" ")]) { if (c.length) break; try {
    const j = await getJSON(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(s)}&license=cc0,pdm&category=photograph&mature=false&page_size=12`);
    for (const r of j.results || []) if (r.url && (r.width || 1000) >= 700 && !DRAWN.test(`${r.title || ""} ${(r.tags || []).map((x: any) => x.name).join(" ")}`)) c.push({ url: r.url, kind: "photo" });
  } catch (x: any) { why.push(x.message); } }
  for (const x of c.filter((x) => !used.has(x.url)).slice(0, 5)) try {
    used.add(x.url);
    const r = await fetch(x.url, { headers: { "user-agent": "GlovasStudio/1.0" }, signal: AbortSignal.timeout(60_000) }); if (!r.ok || Number(r.headers.get("content-length") || 0) > 120 << 20) continue;
    return await keep(dir, Buffer.from(await r.arrayBuffer()), x.kind, false, true);
  } catch (y: any) { why.push(y.message); }
  if (why.length) console.warn("[ads] stock:", q, why.join(" · "));
  throw new UserError("ለዚህ ትዕይንት ነጻ ቪዲዮ አልተገኘም፤ በምርትህ ፎቶ ይተካል።", 404);
}

// ---- the job ----
async function one(dir: string, j: SceneJob, it: Item, used: Set<string>) {
  const paidStep = async <T,>(fn: () => Promise<T>): Promise<T> => {
    if (spent(dir) + COST[j.engine] > DAILY + 1e-6) throw new NoBilling(`የዛሬው የAI ወጪ ገደብ ($${DAILY}) ሞልቷል። ነገ ሞክር፤ ወይም በRailway ላይ ADS_AI_DAILY_USD ከፍ አድርግ።`, 402);
    spend(dir, COST[j.engine]);
    // a clear refusal costs nothing; a lost connection may have started the work, so it stays counted
    try { return await fn(); } catch (e) { if (e instanceof UserError && !(e as any).counted) spend(dir, -COST[j.engine]); throw e; }
  };
  try {
    if (j.engine === "stock") { it.state = "run"; save(dir, j); it.clip = await stock(dir, it.search || it.prompt.slice(0, 60), used); }
    else if (j.engine === "image") {
      it.state = "run"; save(dir, j); const ref = await refOf(dir, j.ref);
      it.clip = await keep(dir, await paidStep(() => makeImage(promptOf(j, it, !!ref), ref)), "photo", true);
    } else {
      if (!it.op) {
        it.state = "run"; it.at = Date.now(); save(dir, j); const ref = await refOf(dir, j.ref);
        const make = (r: Ref | null) => paidStep(() => makeVideo(promptOf(j, it, !!r), SCENE_SEC, r));
        const v = await make(ref).catch((e) => { if (ref && e instanceof UserError && !(e instanceof NoBilling) && !(e as any).counted) return make(null); throw e; }); // a refused reference picture: once more without it
        it.clip = await keep(dir, v.data, "video", true); it.op = v.id || undefined;
      } else for (let miss = 0; ;) {
        await new Promise((r) => setTimeout(r, Number(process.env.ADS_POLL_MS) || 6000));
        if (Date.now() - (it.at || 0) > 15 * 60_000) throw new UserError("Google ከ15 ደቂቃ በላይ ወሰደ። ይህን ትዕይንት እንደገና ሞክር።", 504);
        let r; try { r = await pollVideo(it.op!); miss = 0; } catch (e) { if (++miss > 8) throw e; continue; }
        if (r.state === "error") { spend(dir, -COST.video); throw r.error; }
        if (r.state === "done") { it.clip = await keep(dir, r.data, "video", true); break; }
      }
    }
    it.state = "done";
  } catch (e: any) { it.state = "error"; it.message = e instanceof UserError ? e.message : "ይህ ትዕይንት አልተሠራም። እንደገና ሞክር።"; if (!(e instanceof UserError)) console.error("[ads] scene", e); save(dir, j); if (e instanceof NoBilling) throw e; }
  save(dir, j);
}
async function work(dir: string, j: SceneJob) {
  const used = new Set<string>(); let stop: string | null = null;
  const next = async () => { for (;;) { const it = stop ? null : j.items.find((x) => x.state === "wait" || (x.state === "run" && x.op && !busy.has(x))); if (!it) return; busy.add(it); try { await one(dir, j, it, used); } catch (e: any) { stop = e.message; } } };
  const busy = new Set<Item>();
  // the first scene alone: it sets the person and the look for the others
  if (j.engine !== "stock" && !j.ref && !j.items.some((x) => x.clip)) { const it = j.items.find((x) => x.state === "wait" || (x.state === "run" && x.op)); if (it) { busy.add(it); try { await one(dir, j, it, used); } catch (e: any) { stop = e.message; } } }
  if (!j.ref) j.ref = j.items.find((x) => x.clip)?.clip?.id || "";
  await Promise.all([next(), next()]);
  if (stop) for (const x of j.items) if (x.state === "wait") { x.state = "error"; x.message = stop; } // no money, no point in asking three more times
  save(dir, j); live.delete(j.id);
}
export function startScenes(dir: string, engine: Engine, cast: string, ref: string, list: { id: string; prompt: string; search: string; op?: string }[]): SceneJob {
  if (live.size) throw new UserError("ሌላ የትዕይንት ሥራ እየሄደ ነው። ሲያልቅ ሞክር።", 429);
  if (engine !== "stock" && spent(dir) + COST[engine] * list.filter((x) => !x.op).length > DAILY + 1e-6) throw new UserError(`ይህ ሥራ ወደ $${(COST[engine] * list.length).toFixed(2)} ነው፤ የዛሬው ገደብ ($${DAILY}) አይበቃም። በRailway ላይ ADS_AI_DAILY_USD መቀየር ትችላለህ።`, 402);
  const j: SceneJob = { id: crypto.randomBytes(8).toString("hex"), engine, cast, ref, at: Date.now(), items: list.map((x) => ({ ...x, state: x.op ? "run" : "wait", ...(x.op ? { at: Date.now() } : {}) })) };
  save(dir, j); live.set(j.id, j); work(dir, j).catch((e) => { console.error("[ads] scenes", e); live.delete(j.id); });
  return j;
}
export async function sceneJob(dir: string, id: string): Promise<SceneJob | null> {
  if (!/^[0-9a-f]{16}$/.test(id)) return null;
  const now = live.get(id); if (now) return now;
  let j: SceneJob;
  try { j = JSON.parse(fs.readFileSync(file(dir, id), "utf8")); } catch {
    const r = await (jobsDb ||= table()).then((db) => db?.query("SELECT data FROM ads_jobs WHERE id = $1 AND at > now() - interval '1 day'", [id])).catch(() => { jobsDb = null; return null; });
    if (!r?.rows[0]) return null; j = r.rows[0].data as SceneJob;
    if (live.has(id)) return live.get(id)!; // another request brought it back meanwhile
    for (const x of j.items) if (x.op && x.clip && !fs.existsSync(path.join(dir, x.clip.id))) { x.state = "run"; x.at = Date.now(); x.clip = undefined; } // fetched from Google again: free
  }
  if (j.items.some((x) => x.state === "wait" || x.state === "run")) { // the server restarted in the middle
    for (const x of j.items) if (x.state === "run" && !x.op) { if (j.engine === "stock") x.state = "wait"; else { x.state = "error"; x.message = "ሰርቨሩ ሲነሳ ተቋርጧል። ይህን ትዕይንት ብቻ እንደገና ሥራ።"; } }
    live.set(id, j); work(dir, j).catch((e) => { console.error("[ads] scenes", e); live.delete(id); });
  }
  return j;
}
