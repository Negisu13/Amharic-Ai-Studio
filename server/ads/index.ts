// Glovas Studio — product-ad videos at /ads. Own page, own routes (/api/ads/*), own folder (media/ads).
// It only reuses the Gemini connection and the Amharic number reader; it changes nothing in the other studios.
import type { Express, Request, Response } from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { guard, type Hit } from "@shared/ads/policy";
import { moneyInText, tidy } from "@shared/ads/money";
import { MAX_STORY, SECTION_IDS, type AdProject, type Clip, type Product, type Scene, type ScriptPart } from "@shared/ads/types";
import { plan, videoLength } from "@shared/ads/timeline";
import { registerAdsPin } from "./pin";
import { readProduct, writeScript } from "./script";
import { DAILY, sceneJob, spendReady, spent, startScenes, type SceneJob } from "./scenes";
import { paidKeySet } from "./google";
import { mix } from "./sound";
import { makeVoice, ownVoice, VOICES } from "./voice";
import { renderAd } from "./render";
import { ff, oneAtATime, run, UserError } from "./util";

const MB = 1 << 20, LIMIT = { video: 250 * MB, photo: 15 * MB, shot: 15 * MB, audio: 30 * MB, own: 250 * MB, mine: 30 * MB }, DISK = 4096 * MB, TTL = 24 * 3600_000;
const NAME = /^(?:clip|photo|voice|take|ad|mix|shot|snd)-[0-9a-f]{16}\.(?:mp4|jpg|wav|bin)$/;
const id = () => crypto.randomBytes(8).toString("hex");
const str = (x: unknown, n: number) => String(x ?? "").replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, n);
type Job = { state: "wait" | "run" | "done" | "error"; pct: number; file?: string; message?: string; at: number };

function product(b: any): Product {
  const p: Product = {
    shop: str(b?.shop, 40), name: str(b?.name, 120), price: str(b?.price, 30), oldPrice: str(b?.oldPrice, 30), discount: str(b?.discount, 24), benefits: str(b?.benefits, 3000),
    lang: b?.lang === "am" ? "am" : "en", cur: b?.cur === "ETB" ? "ETB" : "USD", cta: ["link", "phone", "organic"].includes(b?.cta) ? b.cta : "shop", contact: str(b?.contact, 80), limited: b?.limited === true, proof: str(b?.proof, 300),
  };
  if (!p.name || !p.benefits) throw new UserError("የምርቱን ስም እና ጥቅሞቹን አስገባ።");
  if ((p.cta === "link" || p.cta === "phone") && !p.contact) throw new UserError(p.cta === "phone" ? "ስልክ ቁጥሩን አስገባ።" : "ሊንኩን አስገባ።");
  return tidy(p); // prices with their sign, the true discount
}
function script(b: any, p: Product): { parts: ScriptPart[]; hits: Hit[] } {
  const hits: Hit[] = [];
  const parts = SECTION_IDS.map((sid) => {
    const g = guard(moneyInText(str((Array.isArray(b) ? b : []).find((x: any) => x?.id === sid)?.text, 600), p), p); hits.push(...g.hits);
    if (!new RegExp("[\\p{L}\\p{N}]", "u").test(g.text)) throw new UserError("አምስቱም የስክሪፕት ክፍሎች ጽሑፍ ያስፈልጋቸዋል።");
    return { id: sid, text: g.text };
  });
  return { parts, hits };
}

export function registerAds(app: Express, MEDIA: string, PUB: string) {
  const DIR = path.join(MEDIA, "ads"); fs.mkdirSync(DIR, { recursive: true });
  const jobs = new Map<string, Job>();
  const clean = () => {
    try { for (const n of fs.readdirSync(DIR)) { const f = path.join(DIR, n); if (n !== "spend.json" && Date.now() - fs.statSync(f).mtimeMs > TTL) fs.rmSync(f, { recursive: true, force: true }); } } catch (e) { console.error("[ads] cleanup", e); }
    for (const [k, j] of Array.from(jobs)) if (Date.now() - j.at > TTL) jobs.delete(k);
  };
  clean(); setInterval(clean, 3600_000).unref();
  const have = (n: unknown, re = NAME) => { const s = String(n || ""); if (!re.test(s) || !fs.existsSync(path.join(DIR, s))) throw new UserError("ፋይሉ በሰርቨሩ ላይ የለም (ከ24 ሰዓት በኋላ ይጠፋል)። እንደገና ጫነው።", 410); return s; };
  const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
    fn(req, res).catch((e: any) => {
      if (res.headersSent) return res.end();
      if (e instanceof UserError) return res.status(e.status).json({ message: e.message });
      console.error("[ads]", e); res.status(500).json({ message: "ያልተጠበቀ ስህተት ተፈጠረ። እንደገና ሞክር።" });
    });
  };

  // the page itself (a second page of the same build)
  app.get("/ads", (req, res, next) => {
    if (req.path !== "/ads") return res.redirect(302, "/ads"); // "/ads/" would break the page's relative file addresses
    const f = path.resolve(process.cwd(), "dist/public/ads.html");
    if (process.env.NODE_ENV !== "production" || !fs.existsSync(f)) return next();
    res.setHeader("Cache-Control", "no-cache"); res.sendFile(f);
  });

  registerAdsPin(app); // everything below needs the PIN
  app.post("/api/ads/upload", wrap(async (req, res) => {
    const kind = String(req.query.kind) as keyof typeof LIMIT, max = LIMIT[kind];
    if (!max) throw new UserError("ያልታወቀ የፋይል ዓይነት።");
    const used = fs.readdirSync(DIR).reduce((n, x) => n + (fs.statSync(path.join(DIR, x), { throwIfNoEntry: false })?.size || 0), 0);
    if (used > DISK) throw new UserError("የሰርቨሩ ማከማቻ ለጊዜው ሞልቷል። የቆዩ ፋይሎች በ24 ሰዓት ውስጥ ይጠፋሉ።", 507);
    const raw = `take-${id()}.bin`, rf = path.join(DIR, raw); let n = 0;
    try {
      await pipeline(req, new Transform({ transform(c, _e, cb) { n += c.length; n > max ? cb(new UserError(`ፋይሉ ከ${max / MB} MB በላይ ነው።`, 413)) : cb(null, c); } }), fs.createWriteStream(rf));
      if (n < 100) throw new UserError("ባዶ ፋይል ነው።");
      if (kind === "audio") return res.json({ id: raw });
      if (kind === "shot") { // a screenshot to read: kept apart from the clips, so it can never appear in the video
        const n = `shot-${id()}.jpg`, f = path.join(DIR, n);
        try { await oneAtATime(() => ff(["-i", rf, "-vf", "scale='min(1600,iw)':-1", "-frames:v", "1", "-q:v", "3", f])); } catch { throw new UserError("ይህን ምስል ማንበብ አልተቻለም።", 415); }
        return res.json({ id: n });
      }
      // a sound for one scene: cleaned up, same loudness as the narrator
      const sound = async (from: string, voice: boolean) => {
        const n = `snd-${id()}.wav`, f = path.join(DIR, n);
        try {
          await ff(["-i", from, "-t", voice ? "30" : "20", "-map", "0:a:0", "-af", `${voice ? "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05,areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.1,areverse," : ""}loudnorm=I=-14:TP=-1.5:LRA=11`, "-ar", "48000", "-ac", "1", f]);
          const dur = Number(JSON.parse(String(await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "json", f]))).format?.duration) || 0;
          if (dur >= 0.4) return { id: n, dur: +dur.toFixed(3) };
        } catch { /* no usable sound */ }
        fs.rmSync(f, { force: true }); return null;
      };
      if (kind === "mine") { const s = await sound(rf, true); if (!s) throw new UserError("በዚህ ፋይል ውስጥ ድምፅ አልተሰማም። MP3፣ M4A ወይም WAV ሞክር፤ ወይም እንደገና ቅዳ።", 415); return res.json(s); }
      const video = kind === "video" || kind === "own";
      const name = video ? `clip-${id()}.mp4` : `photo-${id()}.jpg`, f = path.join(DIR, name);
      // phone clips come in many formats (HEVC, HDR, variable frame rate): one light H.264 copy serves the preview and the export
      try {
        await oneAtATime(() => video
          ? ff(["-i", rf, "-t", "60", "-map", "0:v:0", "-an", "-vf", "scale='if(gt(iw,ih),-2,min(1080,iw))':'if(gt(iw,ih),min(1080,ih),-2)',scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,fps=30,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-g", "15", "-movflags", "+faststart", f])
          : ff(["-i", rf, "-vf", "scale='min(2160,iw)':-1", "-frames:v", "1", "-q:v", "2", f]));
      } catch { fs.rmSync(f, { force: true }); throw new UserError("ይህን ፋይል ማንበብ አልተቻለም። MP4፣ WebM ወይም ፎቶ ሞክር።", 415); }
      const j = JSON.parse(String(await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "json", f])));
      const s = j.streams?.[0], dur = video ? Number(j.format?.duration) || 0 : 0;
      if (!s?.width || (video && dur < 0.5)) { fs.rmSync(f, { force: true }); throw new UserError("ክሊፑ በጣም አጭር ነው ወይም ምስል የለውም።", 415); }
      const clip: Clip = { id: name, kind: video ? "video" : "photo", dur, w: s.width, h: s.height, use: "auto", label: "" };
      if (kind === "own") return res.json({ clip, sound: await sound(rf, false) }); // the video's own sound, kept apart so it can be switched
      res.json(clip);
    } finally { if (kind !== "audio" || !res.headersSent) fs.rmSync(rf, { force: true }); }
  }));

  // the phone sends back a file it kept, under its own name (after a redeploy emptied this folder)
  app.post("/api/ads/restore/:name", wrap(async (req, res) => {
    const n = String(req.params.name), f = path.join(DIR, n), part = `${f}.${id()}.part`;
    if (!/^(?:clip|photo|voice|ad|snd)-[0-9a-f]{16}\.(?:mp4|jpg|wav)$/.test(n)) throw new UserError("ያልታወቀ ፋይል።");
    if (fs.existsSync(f)) return res.json({ ok: true });
    let size = 0;
    try {
      await pipeline(req, new Transform({ transform(c, _e, cb) { size += c.length; size > LIMIT.video ? cb(new UserError("ፋይሉ በጣም ትልቅ ነው።", 413)) : cb(null, c); } }), fs.createWriteStream(part));
      const type = String(await run("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", part]).catch(() => ""));
      if (!type.includes(n.endsWith(".wav") ? "audio" : "video")) throw new UserError("ፋይሉ ተበላሽቷል።", 415);
      fs.renameSync(part, f); res.json({ ok: true });
    } finally { fs.rmSync(part, { force: true }); }
  }));

  app.get("/api/ads/media/:name", wrap(async (req, res) => {
    const n = have(req.params.name), dl = req.query.dl === "1";
    res.setHeader("Cache-Control", "private, max-age=86400"); res.setHeader("X-Content-Type-Options", "nosniff");
    if (dl) res.setHeader("Content-Disposition", `attachment; filename="glovas-${n}"`);
    res.sendFile(path.join(DIR, n), { dotfiles: "allow" });
  }));

  app.post("/api/ads/script", wrap(async (req, res) => res.json(await writeScript(product(req.body?.product), Math.max(1, Math.min(50, Number(req.body?.variant) || 1)), ["cinematic", "pov"].includes(req.body?.style) ? req.body.style : "slideshow"))));

  app.post("/api/ads/read", wrap(async (req, res) => {
    const list = (Array.isArray(req.body?.shots) ? req.body.shots : []).slice(0, 6).map((n: unknown) => have(n, /^shot-[0-9a-f]{16}\.jpg$/));
    if (!list.length) throw new UserError("መጀመሪያ ስክሪንሾት ምረጥ።");
    res.json(await readProduct(list.map((n: string) => ({ mime: "image/jpeg", data: fs.readFileSync(path.join(DIR, n)).toString("base64") }))));
  }));

  // storyboard scenes: start answers at once, the page asks for progress
  const view = (j: SceneJob) => ({ job: j.id, done: j.items.every((x) => x.state === "done" || x.state === "error"), items: j.items.map((x) => ({ id: x.id, state: x.state, clip: x.clip || null, message: x.message || "", op: x.op || "" })) });
  app.get("/api/ads/ai", wrap(async (_req, res) => { await spendReady(DIR); res.json({ paidKey: paidKeySet(), daily: DAILY, spent: spent(DIR), stockVideo: !!(process.env.PEXELS_API_KEY || process.env.PIXABAY_API_KEY) }); }));
  app.post("/api/ads/scenes", wrap(async (req, res) => {
    const engine = ["video", "image", "stock"].includes(req.body?.engine) ? req.body.engine : "stock", hex = /^[0-9a-f]{8}$/;
    const list = (Array.isArray(req.body?.scenes) ? req.body.scenes : []).slice(0, MAX_STORY).map((s: any) => ({ id: String(s?.id || ""), prompt: str(s?.prompt, 900), search: str(s?.search, 60), ...(engine === "video" && s?.op ? { op: str(s.op, 300) } : {}) })).filter((s: any) => hex.test(s.id) && s.prompt);
    if (!list.length) throw new UserError("የሚሠራ ትዕይንት የለም።");
    const ref = req.body?.ref ? have(req.body.ref, /^(?:clip|photo)-[0-9a-f]{16}\.(?:mp4|jpg)$/) : "";
    await spendReady(DIR); res.json(view(startScenes(DIR, engine, str(req.body?.cast, 300), ref, list)));
  }));
  app.get("/api/ads/scenes/:id", wrap(async (req, res) => { const j = await sceneJob(DIR, String(req.params.id)); if (!j) throw new UserError("የትዕይንት ሥራው አልተገኘም። እንደገና ጀምር።", 410); res.json(view(j)); }));

  app.post("/api/ads/voice", wrap(async (req, res) => {
    const p = product(req.body?.product), s = script(req.body?.parts, p);
    const take = req.body?.take ? have(req.body.take, /^take-[0-9a-f]{16}\.bin$/) : "";
    if (!take && VOICES[String(req.body?.voice)]?.lang !== p.lang) throw new UserError("ለዚህ ቋንቋ የሚሆን ድምፅ ምረጥ።");
    const voice = take ? await ownVoice(DIR, s.parts, path.join(DIR, take)) : await makeVoice(DIR, s.parts, String(req.body.voice), req.body?.fast !== false);
    res.json({ voice, hits: s.hits });
  }));

  /** the page's project, checked again: used for the sound mix and for the MP4 */
  const project = (b: any): AdProject => {
    const p = product(b?.product), v = b?.voice || {};
    const num = (x: unknown) => { const n = Number(x); if (!Number.isFinite(n) || n < 0 || n > 90) throw new UserError("የድምፁ ሰዓት ተበላሽቷል። ድምፁን እንደገና ፍጠር።"); return n; };
    const total = num(v.total); if (total < 3 || total > 75) throw new UserError("የቪዲዮው ርዝመት ትክክል አይደለም።");
    const s = script(v.parts, p); let words = 0;
    // the words on screen are checked too, not only the text they came from
    const parts = s.parts.map((x) => { const o = v.parts.find((y: any) => y?.id === x.id); return { ...x, start: num(o.start), end: num(o.end), words: (Array.isArray(o.words) ? o.words : []).slice(0, 200).map((w: any) => { words++; return { w: str(w?.w, 60), s: num(w?.s), e: num(w?.e) }; }) }; });
    const shown = parts.map((x) => x.words.map((w: any) => w.w).join(" ")).join(" . ");
    if (!words || s.hits.length || guard(shown, p).hits.length) throw new UserError("ጽሑፉ TikTok የሚገድበውን ቃል ይዟል ወይም ተቀይሯል። ድምፁን እንደገና ፍጠር።", 422);
    const clipOf = (c: any): Clip => {
      const kind = c?.kind === "photo" ? "photo" as const : "video" as const, w = Math.round(Number(c?.w)), h = Math.round(Number(c?.h)), dur = Number(c?.dur) || 0;
      if (!(w > 0 && w <= 4096 && h > 0 && h <= 8192) || w / h > 5 || h / w > 5 || (kind === "video" && !(dur > 0 && dur <= 61))) throw new UserError("ከክሊፖቹ አንዱ ተበላሽቷል ወይም ቅርጹ አይሆንም። አስወግደው እንደገና ጫን።");
      return { id: have(c?.id, kind === "photo" ? /^photo-[0-9a-f]{16}\.jpg$/ : /^clip-[0-9a-f]{16}\.mp4$/), kind, dur, w, h, use: SECTION_IDS.includes(c?.use) ? c.use : "auto", label: "", ...(c?.ai === true ? { ai: true } : {}) };
    };
    const soundOf = (x: any) => { if (!x) return null; const dur = num(x.dur); if (dur < 0.3 || dur > 31) throw new UserError("የትዕይንቱ ድምፅ ተበላሽቷል። እንደገና ጫነው።"); return { id: have(x.id, /^snd-[0-9a-f]{16}\.wav$/), dur }; };
    const clips = (Array.isArray(b.clips) ? b.clips : []).slice(0, 15).map(clipOf);
    const scenes: Scene[] = (Array.isArray(b.scenes) ? b.scenes : []).slice(0, 10).filter((x: any) => SECTION_IDS.includes(x?.part)).map((x: any) => ({ id: str(x.id, 8), part: x.part, kind: x.kind === "story" ? "story" : "product", shot: "", prompt: "", search: "", clip: x.clip ? clipOf(x.clip) : null, own: x.own === true, clipSound: soundOf(x.clipSound), clipMode: ["under", "voice"].includes(x.clipMode) ? x.clipMode : "mute", voice: soundOf(x.voice), voiceMode: ["replace", "add"].includes(x.voiceMode) ? x.voiceMode : "read" }));
    if (!clips.length) throw new UserError("ቢያንስ አንድ ቪዲዮ ወይም ፎቶ ጫን።");
    const st = b.style || {};
    const made: AdProject = { product: p, clips, voice: { audio: have(v.audio, /^voice-[0-9a-f]{16}\.wav$/), total, engine: "", parts }, style: { accent: /^#[0-9a-f]{6}$/i.test(st.accent) ? st.accent : "#FFC533", badgeOffer: st.badgeOffer !== false, badgeTrending: st.badgeTrending === true, badgeCta: st.badgeCta !== false, endLogo: st.endLogo !== false, pace: st.pace === "normal" ? "normal" : "fast", story: ["cinematic", "pov"].includes(st.story) ? st.story : "slideshow", music: ["cinematic", "upbeat"].includes(st.music) ? st.music : "off", sfx: st.sfx === true, aiLabel: st.aiLabel !== false }, scenes };
    if (videoLength(plan(made)) > 100) throw new UserError("ከራስህ ድምፆች ጋር ቪዲዮው ከ100 ሰከንድ በላይ ሆኗል። አንዳንዶቹን አሳጥር።");
    return made;
  };
  app.post("/api/ads/mix", wrap(async (req, res) => { const p = plan(project(req.body)); res.json({ audio: await mix(DIR, p), total: videoLength(p) }); }));

  app.post("/api/ads/render", wrap(async (req, res) => {
    if (Array.from(jobs.values()).some((j) => j.state === "wait" || j.state === "run")) throw new UserError("ሌላ ማስታወቂያ እየተሠራ ነው። ሲያልቅ ሞክር።", 429);
    const proj = project(req.body);
    const jid = id(), job: Job = { state: "wait", pct: 0, at: Date.now() }, file = `ad-${jid}.mp4`; jobs.set(jid, job);
    res.json({ job: jid, seconds: videoLength(plan(proj)) });
    oneAtATime(async () => { job.state = "run"; await renderAd(proj, DIR, PUB, path.join(DIR, file), (n) => (job.pct = n)); job.file = file; job.state = "done"; })
      .catch((e) => { console.error("[ads] render", e); job.state = "error"; job.message = "ቪዲዮውን መሥራት አልተቻለም። እንደገና ሞክር።"; });
  }));
  app.get("/api/ads/render/:id", wrap(async (req, res) => {
    const j = jobs.get(String(req.params.id)); if (!j) throw new UserError("ሰርቨሩ እንደገና ስለተነሳ ሥራው ተቋርጧል። እንደገና «MP4 ሥራ» ንካ።", 410);
    res.json(j);
  }));
}
