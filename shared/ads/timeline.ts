// Which clip is on screen at every moment. Pure and deterministic: the phone preview and the server MP4 build the same list.
import { END_CARD, TAIL, type AdProject, type Clip, type Scene, type SectionId, type TimedPart } from "./types";

export type Shot = { start: number; end: number; clip: Clip; offset: number; part: SectionId; n: number;
  /** how the shot comes in and how it leaves (the next shot's way in) */ inn: Cut; out: Cut;
  /** extra crop: a second, closer framing of the same clip */ crop: number };
export type Cut = "cut" | "whip" | "zoom";

/** Cut points from a to b: every ~2–3 s, moved to the nearest word start so a cut lands on a word. */
function cuts(p: TimedPart, end: number, target: number, from = p.start): number[] {
  const out = [from]; let t = from;
  while (end - t > target * 1.5) {
    const want = t + target;
    let best = want, d = 0.55;
    for (const w of p.words) { const x = Math.abs(w.s - want); if (x < d) { d = x; best = w.s; } }
    out.push(best); t = best;
  }
  return out;
}

const isStory = (p: AdProject) => p.style.story !== "slideshow" && p.scenes.length > 0;

/** Which words of a part are heard over each of its scenes: even shares, moved to the end of a sentence or phrase when one is near. */
export function shares(words: string[], n: number): number[] {
  const out = [0];
  for (let b = 1; b < n; b++) {
    const want = (words.length * b) / n, room = Math.max(1, (words.length / n) * 0.4), lo = out[b - 1]; let best = Math.round(want), score = 1e9;
    for (let i = 1; i < words.length; i++) {
      const end = words[i - 1], d = Math.abs(i - want) - (/[.!?።?፧]["'”]?$/.test(end) ? room : /[,;:፣፤]$/.test(end) ? room * 0.6 : 0);
      if (i > lo && Math.abs(i - want) <= room + 0.5 && d < score) { score = d; best = i; }
    }
    out.push(Math.min(words.length, Math.max(best, lo)));
  }
  return [...out, words.length];
}
export const spoken = (text: string) => text.split(/\s+/).filter((w) => new RegExp("[\\p{L}\\p{N}]", "u").test(w));

/** One piece of the voice track: from the narrator's file, or one of the seller's own sounds. */
export type Edit = { src: string; from: number; len: number; at: number };
export type Beat = { scene: Scene; part: SectionId; start: number; end: number };
/** The project with the seller's own scene voices worked in: words and parts are moved, and `edits` says how to build the sound. */
export type Plan = AdProject & { beats: Beat[]; edits: Edit[]; under: Edit[] };
export const ownSounds = (p: AdProject) => isStory(p) && p.scenes.some((s) => s.voice || (s.clipSound && s.clipMode && s.clipMode !== "mute"));

export function plan(p: AdProject): Plan {
  const { voice } = p, edits: Edit[] = [], under: Edit[] = [], beats: Beat[] = [];
  if (!isStory(p)) return { ...p, beats, under, edits: [{ src: voice.audio, from: 0, len: voice.total, at: 0 }] };
  let t = 0;
  const narrator = (from: number, to: number) => {
    if (to - from < 0.02) return; const l = edits[edits.length - 1];
    if (l && l.src === voice.audio && Math.abs(l.from + l.len - from) < 0.001) l.len += to - from; else edits.push({ src: voice.audio, from, len: to - from, at: t });
    t += to - from;
  };
  const parts = voice.parts.map((part, i): TimedPart => {
    const a0 = i ? part.start : 0, z = i < voice.parts.length - 1 ? voice.parts[i + 1].start : voice.total, start = t, words: TimedPart["words"] = [];
    const list = p.scenes.filter((s) => s.part === part.id), cut = shares(part.words.map((w) => w.w), Math.max(1, list.length));
    for (let b = 0; b < Math.max(1, list.length); b++) {
      const scene = list[b], from = b ? Math.max(a0, (part.words[cut[b]]?.s ?? z) - 0.02) : a0, to = b < list.length - 1 ? Math.max(from, (part.words[cut[b + 1]]?.s ?? z) - 0.02) : z, mine = part.words.slice(cut[b], cut[b + 1]), begin = t;
      const lead = scene?.voice ? { s: scene.voice, mode: scene.voiceMode || "read" } : scene?.clipSound && scene.clipMode === "voice" ? { s: scene.clipSound, mode: "replace" as const } : null;
      if (lead) {
        const at = t; edits.push({ src: lead.s.id, from: 0, len: lead.s.dur, at }); t += lead.s.dur + 0.12;
        if (lead.mode === "read") { const tot = mine.reduce((n, w) => n + w.w.length + 1.5, 0) || 1; let acc = 0; for (const w of mine) { const s = at + (acc / tot) * lead.s.dur; acc += w.w.length + 1.5; words.push({ w: w.w, s, e: at + ((acc - 0.5) / tot) * lead.s.dur }); } }
      }
      if (!lead || lead.mode === "add") { const d = t - from; for (const w of mine) words.push({ w: w.w, s: w.s + d, e: w.e + d }); narrator(from, to); }
      if (scene) {
        if (scene.clipSound && scene.clipMode === "under") under.push({ src: scene.clipSound.id, from: 0, len: Math.min(scene.clipSound.dur, t - begin), at: begin });
        beats.push({ scene, part: part.id, start: begin, end: t });
      }
    }
    return { ...part, start, end: t, words };
  });
  return { ...p, voice: { ...voice, parts, total: t }, beats, edits, under };
}

/** Takes a planned project: see plan(). */
export function buildShots(p: Plan): Shot[] {
  const { parts } = p.voice, total = adLength(p);
  if (!p.clips.length || !parts.length) return [];
  const shots: Shot[] = [], used = new Map<string, number>(), at = new Map<string, number>();
  let last = "";
  const product = (pool: Clip[], len: number) => {
    // least used first, never the same clip twice in a row when there is a choice
    const pick = [...pool].sort((a, b) => (a.id === last ? 1 : 0) - (b.id === last ? 1 : 0) || (used.get(a.id) || 0) - (used.get(b.id) || 0))[0];
    let offset = 0;
    if (pick.kind === "video") {
      offset = at.get(pick.id) || 0;
      if (offset + len > pick.dur) offset = 0; // start the clip again rather than freeze
      at.set(pick.id, offset + len);
    }
    used.set(pick.id, (used.get(pick.id) || 0) + 1); last = pick.id;
    return { clip: pick, offset };
  };
  const push = (start: number, end: number, part: SectionId, x: { clip: Clip; offset: number }, inn: Cut, crop = 1) => shots.push({ start: shots.length ? start : 0, end, ...x, part, n: shots.length, inn: shots.length ? inn : "cut", out: "cut", crop });
  const story = isStory(p);
  parts.forEach((part, i) => {
    const end = i < parts.length - 1 ? parts[i + 1].start : total;
    const base = p.style.pace === "fast" ? 2 : 2.7, target = part.id === "hook" ? Math.min(base, 1.8) : base;
    const mine = p.clips.filter((c) => c.use === part.id), free = p.clips.filter((c) => c.use === "auto");
    const pool = mine.length ? mine : free.length ? free : p.clips;
    if (story) {
      const list = p.beats.filter((x) => x.part === part.id);
      (list.length ? list : [{ scene: null, start: part.start, end }]).forEach(({ scene, start, end: stop }, b, all) => {
        const to = b === all.length - 1 ? end : stop; if (to - start < 0.05) return;
        // when the seller's own video speaks, it runs without interruption
        const talks = !!scene?.clipSound && scene.clipMode === "voice" && !scene.voice, cs = talks ? [start] : cuts(part, to, Math.max(target, 2.1), start), clip = scene?.clip || null; let off = 0;
        cs.forEach((s, k) => {
          const e = k < cs.length - 1 ? cs[k + 1] : to, len = e - s;
          if (clip && scene?.own && clip.kind === "video" && k && off + len > clip.dur) off = 0; // the seller's own clip starts again rather than being cut away
          // a generated clip while it lasts (a still for two framings at most), then the real product
          if (clip && (scene?.own || (clip.kind === "video" ? off + len <= clip.dur + 0.12 || !k : k < 2))) { push(s, e, part.id, { clip, offset: clip.kind === "video" ? off : 0 }, k ? "cut" : scene?.kind === "product" ? "zoom" : "whip", k % 2 ? 1.2 : 1); off += len; last = clip.id; }
          else push(s, e, part.id, product(pool, len), k && !clip ? "cut" : "zoom");
        });
      });
      return;
    }
    const cs = cuts(part, end, target);
    cs.forEach((s, k) => {
      const e = k < cs.length - 1 ? cs[k + 1] : end, len = e - s;
      push(s, e, part.id, product(pool, len), k ? "cut" : i % 2 ? "whip" : "zoom");
    });
  });
  shots.forEach((s, i) => { if (shots[i + 1]) s.out = shots[i + 1].inn; });
  return shots;
}
/** The Glovas Pickup logo closes the shop's own ads only: another seller's video never carries it. */
export const isGlovas = (shop: string) => shop.replace(/\s+/g, "").toLowerCase() === "glovaspickup";
export const hasEndCard = (p: AdProject) => p.style.endLogo && isGlovas(p.product.shop);
/** the ad itself, then the logo card */
export const adLength = (p: AdProject) => p.voice.total + TAIL;
export const videoLength = (p: AdProject) => adLength(p) + (hasEndCard(p) ? END_CARD : 0);
export const shotAt = (shots: Shot[], t: number) => { let r = shots[0]; for (const s of shots) if (s.start <= t + 1e-6) r = s; return r; };
