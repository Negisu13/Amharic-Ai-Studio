// Creative Viral Director (Amharic page, phase 1) — its own routes, nothing else changes:
//   POST /api/viral/plan      beats + layout per beat, stock queries, map place, poll   (free Gemini Flash; rule fallback)
//   POST /api/viral/clip      a short portrait motion clip from Pexels / Pixabay video (free keys)
//   POST /api/viral/image     ONE Nano Banana image (paid, optional, capped per day)
//   POST /api/viral/dupcheck  same story already produced? (Heal Patrol history + the creator's own projects)
import type { Express, Request, Response } from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { spawn } from "child_process";
import { satMap } from "./viralSat";
import { makeBeats, rotateLayouts, clipBeats, topicKeys, overlap, cardsFor, NANO_COST, type ViralBeat, type ViralLayout, type CardData, sameUnit, deriveCard } from "@shared/viralPlan";

type Ctx = {
  llmJSON: (s: string, p: string) => Promise<any>; fail: (res: Response, e: any) => void; MEDIA: string;
  geminiImage: (prompt: string, ratio?: string) => Promise<Buffer>; geminiEnabled: () => boolean;
  dbPool: () => Promise<any | null>;
};
const rid = () => crypto.randomBytes(6).toString("hex");
const LAYOUTS: ViralLayout[] = ["studio", "full", "pip", "split", "map", "graphic", "compare", "timeline", "quote", "stat"];
const clean = (s: any, n: number) => String(s || "").replace(/[<>"#%{}|\\^`\[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

const DIRECTOR = `You are the creative director of a fast, premium TV-news channel making vertical 9:16 videos for TikTok. For every beat of a news script you choose ONE layout and the B-roll or animated card that makes viewers keep watching, without ever showing anything untrue.
Layouts: "full" = full-screen picture/clip; "pip" = full-screen picture with the anchor in a small live window; "split" = picture left / anchor right; "studio" = the anchor alone; "map" = animated locator map (only the first beat, only when the story happens in a real, specific place).
Animated cards (no picture needed — use them generously for local stories with few photos): "graphic" = one big figure counting up; "stat" = a percentage ring (only when the beat states a %); "compare" = two sides with their values (before/after, old/new, two places — only when the beat gives two values); "timeline" = 2–4 dated steps (only when the beat names 2+ dates or years); "quote" = a bold kinetic headline (a punchy 4–8 word summary of the beat in new words — NOT a copy of the spoken sentence, which is already in the subtitles) or a short real quote (any beat). Every card's words must come from the beat itself — never invent a number, date or quote.
Rules: change layout every beat; stock-search phrases are 2–5 concrete, visual English words that look CURRENT and LIVE: start them with "modern" or "contemporary" and, when the story is in Ethiopia/Africa, end them with "Addis Ababa", "Ethiopia" or "Africa" (e.g. "modern office documents Africa", "contemporary Addis Ababa street"); never historical, archival, vintage, black-and-white, military, soldiers, weapons, war, Europe-only scenes, real people's names or logos; prefer "graphic" for beats built on figures and dates; image prompts describe a cinematic, photorealistic, vertical 9:16 editorial scene with no text, no logos, no watermark, no recognisable real person. Output JSON only.`;

export function registerViralDirector(app: Express, ctx: Ctx) {
  // ---------------- plan ----------------
  app.post("/api/viral/plan", async (req: Request, res: Response) => {
    try {
      const segs = (Array.isArray(req.body?.segments) ? req.body.segments : []).map((s: any) => ({ start: +s.start || 0, end: +s.end || 0, kind: String(s.kind || "body"), text: String(s.text || ""), words: Array.isArray(s.words) ? s.words : undefined }));
      const total = Number(req.body?.duration) || Math.max(0, ...segs.map((s: any) => s.end));
      const title = clean(req.body?.title, 200), mapOn = req.body?.map !== false, lang = req.body?.lang === "en" ? "en" : "am";
      const LANGN = lang === "en" ? "English" : "Amharic";
      const raw = makeBeats(segs, total);
      if (!raw.length) return res.status(400).json({ message: "መጀመሪያ ድምጽ ይፍጠሩ — ጊዜዎቹ ያስፈልጋሉ" });
      let ai: any = null;
      try {
        ai = await ctx.llmJSON(DIRECTOR, `Script language: ${LANGN}\nHeadline: ${title}\nBeats (seconds — ${LANGN} text):\n${raw.map((b, i) => `${i + 1}. [${b.start.toFixed(1)}–${b.end.toFixed(1)}] ${b.text.slice(0, 400)}`).join("\n")}\n\nReturn JSON: {"beats":[{"layout":"full|pip|split|studio|map|graphic|stat|compare|timeline|quote","query":"2-5 English words","prompt":"cinematic 9:16 scene, no text","card":{"stat":{"value":80,"label":"short ${LANGN} label"}} or {"compare":{"title":"short","a":{"label":"","value":""},"b":{"label":"","value":""}}} or {"timeline":{"steps":[{"when":"","what":"max 4 words"}]}} or {"quote":{"text":"max 12 words","by":"speaker or empty"}} or null}], "place": {"name":"the place in ${LANGN}","country":"English country name","lat":0,"lon":0} or null, "poll": {"q":"a short neutral ${LANGN} question about the story (max 10 words)","a":"short ${LANGN} option","b":"short ${LANGN} option"}}
All on-screen words (card labels, place name, poll) are in ${LANGN}.\nThe "beats" array must have exactly ${raw.length} items in the same order.`);
      } catch { ai = null; }
      const wanted = raw.map((_, i) => { const L = String(ai?.beats?.[i]?.layout || ""); return (LAYOUTS as string[]).includes(L) ? (L as ViralLayout) : undefined; });
      const pl = ai?.place && Number.isFinite(+ai.place.lat) && Number.isFinite(+ai.place.lon) && Math.abs(+ai.place.lat) <= 85 && Math.abs(+ai.place.lon) <= 180 && (+ai.place.lat || +ai.place.lon)
        ? { name: clean(ai.place.name, 40), country: clean(ai.place.country, 60), lat: +ai.place.lat, lon: +ai.place.lon } : null;
      const layouts = rotateLayouts(raw, wanted, { map: mapOn, place: !!pl });
      const fallbackQ = ["modern Addis Ababa skyline", "contemporary African city street", "modern government building Africa", "press conference microphones", "busy market Africa", "modern road traffic Africa", "documents laptop office", "technology screen data"];
      // card content from the director, checked against the beat's own words (numbers must appear in the text)
      const cardOk = (L: ViralLayout, c: any, text: string): CardData | undefined => {
        if (!c || typeof c !== "object") return undefined;
        const has = (s: any) => { const n = String(s || "").match(/\d[\d,.]*/)?.[0]; return !n || text.replace(/,/g, "").includes(n.replace(/,/g, "")); };
        if (L === "stat") { const dr = deriveCard("stat", text, lang); if (dr?.stat?.range) return dr; } // "30 እስከ 35 በመቶ" stays a range
        if (L === "stat" && c.stat && Number.isFinite(+c.stat.value) && has(c.stat.value)) return { stat: { value: Math.max(0, Math.min(100, +c.stat.value)), label: clean(c.stat.label, 60), unit: "%", pct: true } };
        if (L === "compare" && c.compare?.a && c.compare?.b && has(c.compare.a.value) && has(c.compare.b.value) && sameUnit(String(c.compare.a.value), String(c.compare.b.value))) return { compare: { title: clean(c.compare.title, 40), a: { label: clean(c.compare.a.label, 40), value: clean(c.compare.a.value, 24) }, b: { label: clean(c.compare.b.label, 40), value: clean(c.compare.b.value, 24) } } };
        if (L === "timeline" && Array.isArray(c.timeline?.steps) && c.timeline.steps.length >= 2) return { timeline: { steps: c.timeline.steps.slice(0, 4).map((s: any) => ({ when: clean(s.when, 30), what: clean(s.what, 40) })) } };
        if (L === "quote" && c.quote?.text) return { quote: { text: clean(c.quote.text, 120), by: clean(c.quote.by, 40) } };
        return undefined;
      };
      const beats: ViralBeat[] = raw.map((b, i) => ({
        id: rid(), start: +b.start.toFixed(2), end: +b.end.toFixed(2), layout: layouts[i], text: b.text.slice(0, 300),
        query: clean(ai?.beats?.[i]?.query, 60) || fallbackQ[i % fallbackQ.length],
        prompt: clean(ai?.beats?.[i]?.prompt, 400) || `Cinematic photorealistic vertical 9:16 editorial news scene about: ${title}. No text, no logos, no watermark.`,
        card: cardOk(layouts[i], ai?.beats?.[i]?.card, b.text),
      }));
      void cardsFor;
      const clips = new Set(clipBeats(beats));
      beats.forEach((b) => { if (clips.has(b.id)) b.kind = "clip"; else if (b.layout === "full" || b.layout === "pip" || b.layout === "split") b.kind = "image"; });
      const poll = ai?.poll?.q && ai.poll.a && ai.poll.b ? { q: clean(ai.poll.q, 90), a: clean(ai.poll.a, 30), b: clean(ai.poll.b, 30) }
        : lang === "en" ? { q: "What do you think about this story?", a: "Good news", b: "Concerning" } : null; // English default poll card
      res.json({ beats, place: pl, pollQ: poll, ai: !!ai });
    } catch (e) { ctx.fail(res, e); }
  });

  // ---------------- free photo for one beat: never empty-handed ----------------
  // Pexels / Pixabay (free keys) → Openverse (CC0 / public domain, no key) → Wikimedia Commons (PD / CC0 only, no key);
  // each with the full query, then shorter, then broad words. Every failure is logged and reported, never silent.
  const UA = "MizanMediaStudio/1.0 (https://mmizanmedia.com; contact@mmizanmedia.com)";
  const photoSeen = new Set<string>();
  const BROAD = ["modern city Africa", "modern office", "documents laptop", "Addis Ababa", "modern building", "busy street Africa", "business meeting Africa", "city skyline night", "technology screen", "government building modern"];
  // old, archival, monochrome or military pictures are never what a current news story needs
  // pictures that are mostly text / screens / graphics are never news photos
  const JUNK = /green.?screen|blue.?screen|chroma|screen.?shot|screen.?capture|\btext\b|file ?path|file ?name|quicktime|software|interface|\bcode\b|source code|font|typograph|diagram|chart|graph\b|infographic|\blogo|\bicon|clip.?art|vector|scan\b|scanned|document page|page \d|letter\b|signage|poster|banner|meme|qr code|keyboard shortcut/i;
  const WILD = /zebra|giraffe|lion\b|lions\b|elephant|leopard|cheetah|antelope|gazelle|wildebeest|hippo|rhino|monkey|baboon|gorilla|chimp|wildlife|safari|savanna|animal|bird\b|birds\b|cattle|cow\b|cows\b|goat|sheep|camel|donkey|horse/i;
  // computer-art backgrounds (neon globes, "digital world", 3D renders) and posed single-person shots are not news B-roll
  const STYLE = /abstract|futuristic|3d render|\brender(?:ing|ed)?\b|\bcgi\b|neon|cyber|hologra|digital art|digital world|fantasy|sci-?fi|galaxy|planet|outer space|wallpaper|background|bokeh|particles|glowing lines/i;
  const POSED = /portrait|selfie|posing|headshot|\bmodel\b|fashion|beauty|^\s*(?:a |an )?(?:young |smiling |happy |beautiful )?(?:woman|man|girl|boy|lady|guy|person)\b/i;
  const PEOPLEQ = /people|person|woman|women|man\b|men\b|crowd|official|worker|student|farmer|doctor|nurse|teacher|portrait/i;
  const offTopic = (meta: string, q: string) => { const m = meta.replace(/\bFile:/gi, " ").replace(/Files with[^|]*/gi, " "); return JUNK.test(m) || STYLE.test(m) || (POSED.test(m) && !PEOPLEQ.test(q)) || (WILD.test(m) && !WILD.test(q)); };
  const STALE = /black.?and.?white|\bb&w\b|\bb\/w\b|monochrome|grayscale|greyscale|sepia|vintage|retro|antique|histor|archiv|\bold\b|1[89]\d\d|\b200[0-9]\b|world war|\bwar\b|soldier|military|army|troop|weapon|rifle|tank\b|battle|museum|postcard|engraving|painting|drawing|illustration|map of/i;
  async function getJSON(url: string, h: Record<string, string> = {}) {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json", ...h }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw new Error(`${new URL(url).host} ${r.status}`);
    return r.json() as any;
  }
  async function candidates(q: string, why: string[]): Promise<{ url: string; alt?: string; from: string }[]> {
    const out: { url: string; alt?: string; from: string }[] = [], e = encodeURIComponent(q);
    if (process.env.PEXELS_API_KEY) {
      try { const j = await getJSON(`https://api.pexels.com/v1/search?query=${e}&orientation=portrait&per_page=10`, { Authorization: process.env.PEXELS_API_KEY }); for (const p of j.photos || []) { if (offTopic(String(p.alt || ""), q)) continue; out.push({ url: p.src?.portrait || p.src?.large, from: "pexels" }); } }
      catch (x: any) { why.push(`pexels: ${x?.message || x}`); }
    }
    if (!out.length && process.env.PIXABAY_API_KEY) {
      try { const j = await getJSON(`https://pixabay.com/api/?key=${process.env.PIXABAY_API_KEY}&q=${e}&image_type=photo&safesearch=true&per_page=12`); for (const h of j.hits || []) { if (offTopic(String(h.tags || ""), q)) continue; out.push({ url: h.largeImageURL || h.webformatURL, from: "pixabay" }); } }
      catch (x: any) { why.push(`pixabay: ${x?.message || x}`); }
    }
    if (!out.length) {
      try {
        const j = await getJSON(`https://api.openverse.org/v1/images/?q=${e}&license=cc0,pdm&category=photograph&mature=false&page_size=30`);
        for (const r of j.results || []) {
          const tags = (r.tags || []).map((t: any) => t?.name || "").join(" ");
          if (STALE.test(`${r.title || ""} ${tags}`) || offTopic(`${r.title || ""} ${tags}`, q)) continue;
          if (r.height && r.width && Math.max(r.width, r.height) < 900) continue; // low resolution
          out.push({ url: r.url, alt: r.thumbnail, from: "openverse" });
        }
        if (!(j.results || []).length) why.push(`openverse: 0 for "${q}"`);
      } catch (x: any) { why.push(`openverse: ${x?.message || x}`); }
    }
    if (!out.length) {
      try {
        const j = await getJSON(`https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=20&gsrsearch=${encodeURIComponent(`filetype:bitmap ${q}`)}&prop=imageinfo&iiprop=url|extmetadata|size&iiurlwidth=1080`);
        for (const pg of Object.values<any>(j.query?.pages || {})) {
          const ii = pg.imageinfo?.[0]; if (!ii) continue;
          const lic = String(ii.extmetadata?.LicenseShortName?.value || ii.extmetadata?.License?.value || "").toLowerCase();
          if (!/public domain|^pd|cc0|cc-zero/.test(lic)) continue; // no-attribution licences only
          if ((ii.width || 0) < 1000) continue;
          const md = ii.extmetadata || {}, when = String(md.DateTimeOriginal?.value || md.DateTime?.value || ""), yr = Number((when.match(/(19|20)\d\d/) || [])[0] || 0);
          if (yr && yr < 2012) continue; // recent photos only
          if (STALE.test(`${pg.title || ""} ${md.Categories?.value || ""} ${md.ImageDescription?.value || ""}`) || offTopic(`${pg.title || ""} ${md.Categories?.value || ""} ${md.ImageDescription?.value || ""}`, q)) continue;
          out.push({ url: ii.thumburl || ii.url, from: "wikimedia" });
        }
        if (!out.length) why.push(`wikimedia: 0 for "${q}"`);
      } catch (x: any) { why.push(`wikimedia: ${x?.message || x}`); }
    }
    return out.filter((c) => c.url);
  }
  /** true for a vivid colour photo: mean saturation of a 32×32 thumbnail (black-and-white / sepia archive shots fail) */
  async function colourful(buf: Buffer): Promise<boolean> {
    try {
      const NC = await import("@napi-rs/canvas");
      const img = await NC.loadImage(buf), c = NC.createCanvas(32, 32), x = c.getContext("2d");
      x.drawImage(img, 0, 0, 32, 32);
      const d = x.getImageData(0, 0, 32, 32).data; let sat = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) { const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]); if (mx > 25) { sat += (mx - mn) / mx; n++; } }
      // green-screen / blue-screen plates (a big flat chroma colour) are not news pictures
      let key = 0; for (let i = 0; i < d.length; i += 4) { const r = d[i], g = d[i + 1], b = d[i + 2]; if ((g > 170 && g - Math.max(r, b) > 100) || (b > 170 && r < 60 && b - Math.max(r, g) > 110)) key++; }
      if (key / (d.length / 4) > 0.22) return false;
      return n > 50 && sat / n > 0.14;
    } catch { return true; } // cannot read it here: don't block
  }
  /** one small frame (1 s in) of a downloaded clip, as PNG */
  function clipFrame(file: string): Promise<Buffer | null> {
    return new Promise((ok) => {
      const p = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-ss", "1", "-i", file, "-frames:v", "1", "-vf", "scale=64:-2", "-f", "image2pipe", "-vcodec", "png", "-"]);
      const out: Buffer[] = []; p.stdout.on("data", (d) => out.push(d)); p.on("error", () => ok(null));
      p.on("close", (c) => ok(c === 0 && out.length ? Buffer.concat(out) : null));
    });
  }
  async function download(c: { url: string; alt?: string }, why: string[]): Promise<string> {
    for (const u of [c.url, c.alt].filter(Boolean) as string[]) {
      try {
        const r = await fetch(u, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15000) });
        const type = r.headers.get("content-type") || "";
        if (!r.ok || !type.startsWith("image/")) { why.push(`download ${new URL(u).host} ${r.status}`); continue; }
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length < 8000 || buf.length > 15_000_000) continue;
        if (!(await colourful(buf))) { why.push("skipped a black-and-white / faded photo"); continue; }
        const n = `viral-photo-${rid()}.${type.includes("png") ? "png" : type.includes("webp") ? "webp" : "jpg"}`;
        fs.writeFileSync(path.join(ctx.MEDIA, n), buf); return n;
      } catch (x: any) { why.push(`download: ${x?.message || x}`); }
    }
    return "";
  }
  app.post("/api/viral/photo", async (req: Request, res: Response) => {
    try {
      const full = clean(req.body?.query, 60), seed = Math.abs(Number(req.body?.seed) || 0);
      const words = full.split(" ").filter(Boolean);
      const tries = Array.from(new Set([full, words.slice(-2).join(" "), words.slice(0, 2).join(" "), words[words.length - 1] || "", BROAD[seed % BROAD.length], BROAD[(seed + 3) % BROAD.length]].filter((x) => x && x.length > 1)));
      const why: string[] = [];
      for (const q of tries) {
        const list = await candidates(q, why);
        // rotate by seed so neighbouring beats don't get the same picture
        const fresh = list.filter((c) => !photoSeen.has(c.url)), pick = (fresh.length ? fresh : list);
        for (let k = 0; k < Math.min(pick.length, 5); k++) {
          const c = pick[(seed + k) % pick.length], n = await download(c, why);
          if (n) { photoSeen.add(c.url); if (photoSeen.size > 600) photoSeen.clear(); return res.json({ url: `/api/media/${n}`, source: c.from, query: q }); }
        }
      }
      console.error("[viral/photo] nothing for", full, why.slice(-6).join(" | "));
      res.status(404).json({ message: "ነጻ ምስል አልተገኘም", why: why.slice(-6) });
    } catch (e) { ctx.fail(res, e); }
  });

  // ---------------- free motion clip (Pexels → Pixabay video) ----------------
  const seen = new Set<string>();
  app.post("/api/viral/clip", async (req: Request, res: Response) => {
    try {
      const q = clean(req.body?.query, 60);
      if (!q) return res.status(400).json({ message: "የፍለጋ ቃል የለም" });
      if (!process.env.PEXELS_API_KEY && !process.env.PIXABAY_API_KEY) return res.status(404).json({ message: "ነጻ ቪዲዮ ቁልፍ (PEXELS_API_KEY ወይም PIXABAY_API_KEY) አልተዘጋጀም — ምስል ይጠቀሙ", nokey: true });
      const cands: string[] = [];
      const get = async (url: string, h: Record<string, string> = {}) => { const r = await fetch(url, { headers: { "User-Agent": "MizanMediaStudio/1.0", ...h } }); if (!r.ok) throw new Error(`clip ${r.status}`); return r.json() as any; };
      if (process.env.PEXELS_API_KEY) {
        try {
          const j = await get(`https://api.pexels.com/videos/search?query=${encodeURIComponent(q)}&orientation=portrait&size=medium&per_page=8`, { Authorization: process.env.PEXELS_API_KEY });
          for (const v of j.videos || []) {
            if (v.duration && v.duration > 40) continue;
            const slug = String(v.url || "").replace(/[-/]/g, " "); if (STALE.test(slug) || offTopic(slug, q)) continue; // "black and white", "vintage"… in the title
            const f = (v.video_files || []).filter((x: any) => x.link && /mp4/.test(x.file_type || "") && (x.height || 0) >= 640 && (x.height || 0) <= 1920 && (x.height || 0) >= (x.width || 0))
              .sort((a: any, b: any) => Math.abs((a.height || 0) - 1280) - Math.abs((b.height || 0) - 1280))[0];
            if (f) cands.push(f.link);
          }
        } catch (e) { console.error("pexels video", e); }
      }
      if (!cands.length && process.env.PIXABAY_API_KEY) {
        try {
          const j = await get(`https://pixabay.com/api/videos/?key=${process.env.PIXABAY_API_KEY}&q=${encodeURIComponent(q)}&safesearch=true&per_page=8`);
          for (const h of j.hits || []) { const v = h.videos?.medium || h.videos?.small; if (v?.url && h.duration <= 40 && !STALE.test(String(h.tags || "")) && !offTopic(String(h.tags || ""), q)) cands.push(v.url); }
        } catch (e) { console.error("pixabay video", e); }
      }
      for (const u of cands) {
        if (seen.has(u)) continue;
        try {
          const r = await fetch(u, { headers: { "User-Agent": "MizanMediaStudio/1.0" } });
          if (!r.ok || !/video\//.test(r.headers.get("content-type") || "video/mp4")) continue;
          const buf = Buffer.from(await r.arrayBuffer());
          if (buf.length < 50_000 || buf.length > 25_000_000) continue;
          const n = `viral-clip-${rid()}.mp4`; fs.writeFileSync(path.join(ctx.MEDIA, n), buf);
          // colour check on a frame of the clip (black-and-white / sepia footage is skipped, like photos)
          const fr = await clipFrame(path.join(ctx.MEDIA, n));
          if (fr && !(await colourful(fr))) { try { fs.unlinkSync(path.join(ctx.MEDIA, n)); } catch { /* ignore */ } seen.add(u); continue; }
          seen.add(u); if (seen.size > 400) seen.clear();
          return res.json({ url: `/api/media/${n}`, source: process.env.PEXELS_API_KEY ? "pexels" : "pixabay" });
        } catch { /* next */ }
      }
      res.status(404).json({ message: "ለዚህ ቃል ቪዲዮ አልተገኘም — ምስል ይጠቀሙ" });
    } catch (e) { ctx.fail(res, e); }
  });

  // ---------------- Nano Banana (paid, optional): daily cap protects the bill ----------------
  const day = { d: "", n: 0 };
  const DAILY = Math.max(0, Number(process.env.VIRAL_AI_DAILY || 20));
  app.post("/api/viral/image", async (req: Request, res: Response) => {
    try {
      if (!ctx.geminiEnabled()) return res.status(400).json({ message: "Gemini ቁልፍ አልተዘጋጀም" });
      const today = new Date().toISOString().slice(0, 10); if (day.d !== today) { day.d = today; day.n = 0; }
      if (day.n >= DAILY) return res.status(429).json({ message: `የዛሬው የAI ምስል ገደብ (${DAILY}) ደርሷል — ነጻ ምስል ይጠቀሙ` });
      const p = clean(req.body?.prompt, 500);
      if (!p) return res.status(400).json({ message: "መግለጫ የለም" });
      const prompt = `${p}\nStyle: cinematic, photorealistic editorial news photograph, vertical 9:16, dramatic but natural light, shallow depth of field. Absolutely no text, letters, captions, logos, watermarks or recognisable real people.`;
      const buf = await ctx.geminiImage(prompt, "9:16");
      day.n++;
      const n = `viral-ai-${rid()}.png`; fs.writeFileSync(path.join(ctx.MEDIA, n), buf);
      res.json({ url: `/api/media/${n}`, cost: NANO_COST, left: DAILY - day.n });
    } catch (e: any) {
      if (/429|quota|exceeded|limit: ?0|billing/i.test(String(e?.message || e))) return res.status(402).json({ message: "Nano Banana በነጻው Gemini ደረጃ አይሠራም (ክፍያ ያስፈልጋል) — ነጻ ምስል ይጠቀሙ" });
      ctx.fail(res, e);
    }
  });

  // ---------------- duplicate topic check ----------------
  // ---------------- satellite map card (Esri imagery + labels, free, no key; 404 = use the vector map) ----------------
  app.post("/api/viral/satmap", async (req: Request, res: Response) => {
    try {
      const lat = Number(req.body?.lat), lon = Number(req.body?.lon);
      const info = await satMap(ctx.MEDIA, { lat, lon, name: clean(req.body?.name, 80), country: clean(req.body?.country, 80) });
      if (!info) return res.status(404).json({ message: "satellite tiles unavailable", fallback: true });
      res.json({ kind: info.kind, attribution: info.attribution, levels: info.levels.map(({ file, ...l }) => l) });
    } catch (e) { ctx.fail(res, e); }
  });
  app.post("/api/viral/dupcheck", async (req: Request, res: Response) => {
    try {
      const title = clean(req.body?.title, 300), text = String(req.body?.text || "").slice(0, 4000), ref = String(req.body?.ref || "");
      const srcUrl = String(req.body?.sourceUrl || "");
      const mine = topicKeys(`${title} ${text}`);
      type Row = { title: string; module: string; when: string; keys: Set<string>; url: string };
      const rows: Row[] = [];
      const pool = await ctx.dbPool().catch(() => null);
      if (pool) {
        try {
          const q = await pool.query("SELECT module, ref, created_at, content, sources FROM compliance_audit WHERE created_at > now() - interval '21 days' ORDER BY id DESC LIMIT 300");
          const byRef = new Set<string>();
          for (const r of q.rows) {
            const key = `${r.module}:${r.ref}`; if (byRef.has(key) || (ref && String(r.ref) === ref)) continue; byRef.add(key);
            const c = r.content || {};
            rows.push({ title: String(c.title || c.hook || "").slice(0, 200), module: r.module, when: new Date(r.created_at).toISOString(), keys: topicKeys(`${c.title || ""} ${c.hook || ""} ${c.script || ""}`), url: String((r.sources || [])[0]?.url || "") });
          }
        } catch (e) { console.error("dupcheck db", e); }
      }
      for (const p of Array.isArray(req.body?.projects) ? req.body.projects.slice(0, 60) : []) {
        if (!p?.title || String(p.id) === ref) continue;
        rows.push({ title: String(p.title).slice(0, 200), module: "amharic_page", when: String(p.updatedAt || ""), keys: topicKeys(`${p.title} ${p.text || ""}`), url: String(p.sourceUrl || "") });
      }
      const scored = rows.map((r) => ({ r, s: srcUrl && r.url && r.url === srcUrl ? 1 : overlap(mine, r.keys) })).sort((a, b) => b.s - a.s);
      const sure = scored.filter((x) => x.s >= 0.5).slice(0, 5);
      // other language (English page) can't share Amharic words: one free Flash call decides "same event?" for the closest few
      const others = scored.filter((x) => x.s < 0.5 && x.r.module !== "amharic_page").slice(0, 12);
      let cross: typeof sure = [];
      if (others.length && title) {
        try {
          const j = await ctx.llmJSON("You compare news headlines across languages. Output JSON only.", `Story: "${title}"\nWhich of these headlines report the SAME news event (not just the same topic)?\n${others.map((x, i) => `${i + 1}. ${x.r.title}`).join("\n")}\nReturn JSON: {"same":[numbers]}`);
          cross = (Array.isArray(j?.same) ? j.same : []).map((n: any) => others[Number(n) - 1]).filter(Boolean).slice(0, 3);
        } catch { /* skip */ }
      }
      const dups = [...sure, ...cross].map((x) => ({ title: x.r.title, module: x.r.module === "english_page" ? "English page" : x.r.module === "amharic_page" ? "የአማርኛ ገጽ" : x.r.module, when: x.r.when, score: +x.s.toFixed(2) }));
      res.json({ dups, checked: rows.length });
    } catch (e) { ctx.fail(res, e); }
  });
}
