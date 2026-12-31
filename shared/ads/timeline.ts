// Which clip is on screen at every moment. Pure and deterministic: the phone preview and the server MP4 build the same list.
import { END_CARD, TAIL, type AdProject, type Clip, type SectionId, type TimedPart } from "./types";

export type Shot = { start: number; end: number; clip: Clip; offset: number; part: SectionId; n: number };

/** Cut points inside one part: every ~2–3 s, moved to the nearest word start so a cut lands on a word. */
function cuts(p: TimedPart, end: number, target: number): number[] {
  const out = [p.start]; let t = p.start;
  while (end - t > target * 1.5) {
    const want = t + target;
    let best = want, d = 0.55;
    for (const w of p.words) { const x = Math.abs(w.s - want); if (x < d) { d = x; best = w.s; } }
    out.push(best); t = best;
  }
  return out;
}

export function buildShots(p: AdProject): Shot[] {
  const { parts } = p.voice, total = adLength(p);
  if (!p.clips.length || !parts.length) return [];
  const shots: Shot[] = [], used = new Map<string, number>(), at = new Map<string, number>();
  let last = "";
  parts.forEach((part, i) => {
    const end = i < parts.length - 1 ? parts[i + 1].start : total;
    const base = p.style.pace === "fast" ? 2 : 2.7, target = part.id === "hook" ? Math.min(base, 1.8) : base;
    const mine = p.clips.filter((c) => c.use === part.id), free = p.clips.filter((c) => c.use === "auto");
    const pool = mine.length ? mine : free.length ? free : p.clips;
    const cs = cuts(part, end, target);
    cs.forEach((s, k) => {
      const e = k < cs.length - 1 ? cs[k + 1] : end, len = e - s;
      // least used first, never the same clip twice in a row when there is a choice
      const pick = [...pool].sort((a, b) => (a.id === last ? 1 : 0) - (b.id === last ? 1 : 0) || (used.get(a.id) || 0) - (used.get(b.id) || 0))[0];
      let offset = 0;
      if (pick.kind === "video") {
        offset = at.get(pick.id) || 0;
        if (offset + len > pick.dur) offset = 0; // start the clip again rather than freeze
        at.set(pick.id, offset + len);
      }
      used.set(pick.id, (used.get(pick.id) || 0) + 1); last = pick.id;
      shots.push({ start: i === 0 && k === 0 ? 0 : s, end: e, clip: pick, offset, part: part.id, n: shots.length });
    });
  });
  return shots;
}
/** The Glovas Pickup logo closes the shop's own ads only: another seller's video never carries it. */
export const isGlovas = (shop: string) => shop.replace(/\s+/g, "").toLowerCase() === "glovaspickup";
export const hasEndCard = (p: AdProject) => p.style.endLogo && isGlovas(p.product.shop);
/** the ad itself, then the logo card */
export const adLength = (p: AdProject) => p.voice.total + TAIL;
export const videoLength = (p: AdProject) => adLength(p) + (hasEndCard(p) ? END_CARD : 0);
export const shotAt = (shots: Shot[], t: number) => { let r = shots[0]; for (const s of shots) if (s.start <= t + 1e-6) r = s; return r; };
