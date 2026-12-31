// Which clip is on screen at every moment. Pure and deterministic: the phone preview and the server MP4 build the same list.
import { END_CARD, TAIL, type AdProject, type Clip, type SectionId, type TimedPart } from "./types";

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

const isStory = (p: AdProject) => p.style.story !== "slideshow" && p.scenes.some((s) => s.kind === "story" && s.clip);
export function buildShots(p: AdProject): Shot[] {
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
      const beats = p.scenes.filter((s) => s.part === part.id && (s.kind === "product" || s.clip)), list = beats.length ? beats : [null];
      const step = (end - part.start) / list.length, edge = [part.start];
      for (let b = 1; b < list.length; b++) { const want = part.start + step * b, w = part.words.reduce((m, x) => (Math.abs(x.s - want) < Math.abs(m - want) ? x.s : m), want + 9); edge.push(Math.abs(w - want) < 0.7 ? w : want); }
      edge.push(end);
      list.forEach((beat, b) => {
        const cs = cuts(part, edge[b + 1], Math.max(target, 2.1), edge[b]), clip = beat?.clip && beat.kind === "story" ? beat.clip : null; let off = 0;
        cs.forEach((s, k) => {
          const e = k < cs.length - 1 ? cs[k + 1] : edge[b + 1], len = e - s;
          // the generated clip while it lasts (a still for two framings at most), then the real product
          if (clip && (clip.kind === "video" ? off + len <= clip.dur + 0.12 || !k : k < 2)) { push(s, e, part.id, { clip, offset: clip.kind === "video" ? off : 0 }, k ? "cut" : "whip", k % 2 ? 1.2 : 1); off += len; last = clip.id; }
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
