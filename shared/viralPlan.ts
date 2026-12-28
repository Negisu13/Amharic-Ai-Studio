// Creative Viral Director — pure planning maths shared by the studio page and the server (no canvas, no network).
// Splits a finished, voiced script into 5–8 s visual beats, rotates layouts (pattern interrupts), finds the figures
// worth a kinetic pop-up and scores visual variety for the Originality Gate.

export type ViralLayout = "studio" | "full" | "pip" | "split" | "map" | "graphic";
export type ViralBeat = {
  id: string; start: number; end: number; layout: ViralLayout;
  /** media for full / pip / split beats */
  kind?: "image" | "clip"; url?: string; source?: "upload" | "stock" | "ai";
  /** English stock-search phrase and a cinematic image prompt for this beat (from the director) */
  query?: string; prompt?: string; text?: string;
};
export type ViralPlace = { name: string; country?: string; lat: number; lon: number };
export type ViralPoll = { q: string; a: string; b: string };
export type ViralSettings = {
  on: boolean; beats: ViralBeat[];
  sfx: boolean; pops: boolean; map: boolean; progress: boolean; poll: boolean; loop: boolean;
  place?: ViralPlace | null; pollQ?: ViralPoll | null;
  /** Nano Banana images made for this video (capped) */
  aiImages?: number;
};
export const VIRAL_DEFAULTS: Omit<ViralSettings, "beats"> = { on: true, sfx: true, pops: true, map: true, progress: true, poll: true, loop: false, place: null, pollQ: null, aiImages: 0 };
export const NANO_CAP = 4;            // Nano Banana images per video (paid, optional)
export const NANO_COST = 0.04;        // ≈ USD per image (shown on the button)
export const MAX_CLIPS = 4;           // short motion clips per video (free with a Pexels / Pixabay key)

type Seg = { start: number; end: number; kind: string; text: string; words?: [number, number][] };

/** Beat boundaries: 5–8 s pieces snapped to segment (sentence) or word edges; the closing part stays with the anchor. */
export function makeBeats(segs: Seg[], total: number): { start: number; end: number; text: string; close?: boolean }[] {
  if (!segs.length || !(total > 0)) return [];
  const cta = segs.find((s) => s.kind === "cta");
  const end = cta ? Math.max(0, cta.start) : total;
  const edges = new Set<number>([0]);
  for (const s of segs) { edges.add(+s.start.toFixed(2)); edges.add(+s.end.toFixed(2)); for (const w of s.words || []) edges.add(+w[0].toFixed(2)); }
  const cand = Array.from(edges).filter((x) => x > 0 && x < end).sort((a, b) => a - b);
  const out: { start: number; end: number; text: string; close?: boolean }[] = [];
  let t = 0;
  while (end - t > 0.5) {
    if (end - t <= 9) { out.push({ start: t, end, text: "" }); break; }
    // prefer a sentence end between 5 and 8 s, else the word edge nearest 6.5 s
    const sentence = segs.map((s) => s.end).filter((x) => x >= t + 5 && x <= t + 8 && x < end - 3);
    let cut = sentence.length ? sentence.reduce((a, b) => (Math.abs(b - (t + 6.5)) < Math.abs(a - (t + 6.5)) ? b : a)) : 0;
    if (!cut) { const near = cand.filter((x) => x >= t + 5 && x <= t + 8); cut = near.length ? near.reduce((a, b) => (Math.abs(b - (t + 6.5)) < Math.abs(a - (t + 6.5)) ? b : a)) : t + 6.5; }
    out.push({ start: t, end: cut, text: "" }); t = cut;
  }
  if (cta) out.push({ start: cta.start, end: total, text: cta.text, close: true });
  for (const b of out) if (!b.text) b.text = segs.filter((s) => s.end > b.start + 0.2 && s.start < b.end - 0.2).map((s) => s.text).join(" ");
  return out;
}

const NUM = /(\d[\d,.]*\s*(?:%|በመቶ|percent)?|[$€£]\s?\d[\d,.]*|\d[\d,.]*\s*(?:ብር|ETB|USD|ዶላር|ሚሊዮን|ቢሊዮን|million|billion))/i;
export const hasFigure = (s: string) => NUM.test(s || "");

/** Rotate layouts so the picture changes every beat and the anchor is back at least every ~15 s. */
export function rotateLayouts(beats: { start: number; end: number; text: string; close?: boolean }[], wanted: (ViralLayout | undefined)[], o: { map: boolean; place: boolean }): ViralLayout[] {
  const CYCLE: ViralLayout[] = ["full", "studio", "split", "full", "pip", "graphic", "studio"];
  const out: ViralLayout[] = [];
  let ci = 0, sinceAnchor = 0;
  beats.forEach((b, i) => {
    let L: ViralLayout | undefined;
    if (b.close) L = "studio";
    else if (i === 0) L = o.map && o.place ? "map" : wanted[0] === "full" ? "full" : "studio";
    else {
      L = wanted[i];
      if (L === "map" && (!o.place || out.includes("map"))) L = undefined;
      if (L === "graphic" && !hasFigure(b.text)) L = undefined;
      if (!L) { do { L = CYCLE[ci++ % CYCLE.length]; } while ((L === "graphic" && !hasFigure(b.text)) || L === out[i - 1]); }
      if (L === out[i - 1]) L = L === "studio" ? "full" : "studio";
      const anchor = (x: ViralLayout) => x === "studio" || x === "pip" || x === "split";
      if (!anchor(L) && sinceAnchor + (b.end - b.start) > 16) L = out[i - 1] === "pip" ? "split" : "pip";
    }
    out.push(L);
    sinceAnchor = L === "studio" || L === "pip" || L === "split" ? 0 : sinceAnchor + (b.end - b.start);
  });
  return out;
}

/** Which beats may carry a short motion clip: the first picture beat (hook) and the one nearest the middle (climax). */
export function clipBeats(beats: ViralBeat[]): string[] {
  const pic = beats.filter((b) => b.layout === "full" || b.layout === "pip");
  if (!pic.length) return [];
  const mid = (beats[beats.length - 1]?.end || 0) / 2;
  const climax = pic.slice(1).reduce<ViralBeat | null>((a, b) => (!a || Math.abs((b.start + b.end) / 2 - mid) < Math.abs((a.start + a.end) / 2 - mid) ? b : a), null);
  const rest = pic.filter((b) => b.layout === "full" && b.id !== pic[0].id && b.id !== climax?.id).map((b) => b.id);
  return Array.from(new Set([pic[0].id, climax?.id, ...rest].filter(Boolean) as string[])).slice(0, MAX_CLIPS);
}

/** Spoken figures with their exact time: [time, text]. Uses word times when the voice gave them. */
export function figureMoments(segs: Seg[]): { t: number; text: string }[] {
  const out: { t: number; text: string }[] = [];
  for (const s of segs) {
    const ws = String(s.text || "").split(/\s+/).filter(Boolean);
    ws.forEach((w, i) => {
      if (!/\d/.test(w)) return;
      // take the figure plus its unit word(s): "2.5 ሚሊዮን ብር", "35 በመቶ", "$12 billion"
      // the figure itself (Amharic prefixes such as "በ" / "ከ" dropped) plus its unit or noun: "2.5 ቢሊዮን ብር", "11 ክፍለ ከተሞች"
      let txt = w.replace(/^[^\d$€£]+(?=[$€£]?\d)/, ""); let j = i + 1;
      const UNIT = /^(?:%|በመቶ|ሺህ|ሚሊዮን|ቢሊዮን|ብር|ዶላር|ETB|USD|million|billion|thousand|percent|ዓ\.ም\.?|ኪሎ|ሜትር|ቶን)/i;
      while (j < ws.length && j <= i + 2 && UNIT.test(ws[j])) txt += " " + ws[j++];
      const NOT_NOUN = /^(?:እና|ወይም|ደግሞ|ግን|ነው|ናቸው|ነበር|ላይ|ውስጥ|ጋር|ወደ|ብቻ|ያህል|በላይ|በታች|ገደማ|አካባቢ|ሲሆን|and|or|to|of|the|in|on)[።፣፤,;:!?]*$/i;
      if (j === i + 1 && j < ws.length && !/\d/.test(ws[j]) && !NOT_NOUN.test(ws[j]) && !/[።፣፤,;:!?]$/.test(w)) txt += " " + ws[j++]; // bare number: add its noun
      txt = txt.replace(/[።፣፤,;:!?"'«»()]+$/g, "").replace(/^[«"'(]+/, "");
      if (/^\d{1,2}$/.test(txt)) return; // a lone small number ("2", "15") is rarely a key figure
      const t = s.words?.[i]?.[0] ?? s.start + (s.end - s.start) * (i / Math.max(1, ws.length));
      if (!out.some((o) => Math.abs(o.t - t) < 3)) out.push({ t, text: txt });
    });
  }
  return out;
}

/** Distinct visuals (pictures, clips, app-drawn map/graphics) — the Originality Gate wants ≥ 4 for 60 s+ videos. */
export function visualVariety(v: ViralSettings | undefined | null): { distinct: number; missing: number; studioOnly: boolean } {
  if (!v?.on || !v.beats?.length) return { distinct: 0, missing: 0, studioOnly: true };
  const urls = new Set<string>(); let drawn = 0, missing = 0;
  for (const b of v.beats) {
    if (b.layout === "map") drawn++;
    else if (b.layout === "graphic") drawn++;
    else if (b.layout === "full" || b.layout === "pip" || b.layout === "split") { if (b.url) urls.add(b.url); else missing++; }
  }
  return { distinct: urls.size + Math.min(drawn, 3), missing, studioOnly: urls.size + drawn === 0 };
}

/** Ken Burns move for a beat (deterministic, so preview and export match): scale and offset at progress p (0..1). */
export function kenBurns(i: number, p: number): { s: number; dx: number; dy: number } {
  const e = p * p * (3 - 2 * p), m = i % 4;
  if (m === 0) return { s: 1.06 + 0.1 * e, dx: 0, dy: 0 };            // slow push in
  if (m === 1) return { s: 1.16 - 0.1 * e, dx: 0, dy: 0 };            // slow pull out
  if (m === 2) return { s: 1.14, dx: -0.05 + 0.1 * e, dy: 0 };         // pan left → right
  return { s: 1.14, dx: 0.05 - 0.1 * e, dy: -0.02 + 0.04 * e };        // pan right → left, slight drift
}

/** Keyword sets for the duplicate-topic check (numbers, Latin names, Amharic words ≥ 3 letters). */
export function topicKeys(s: string): Set<string> {
  const stop = new Set(["the", "and", "for", "with", "that", "this", "from", "have", "has", "was", "were", "will", "said", "says", "news", "ሚዛን", "ሚዲያ", "ዜና", "እንደ", "ይህ", "ነው", "ናቸው", "ላይ", "ውስጥ", "ጋር", "እና", "ወደ"]);
  const out = new Set<string>();
  for (const w of String(s || "").toLowerCase().replace(/[^0-9a-z\u00c0-\u024f\u1200-\u137f\s]/g, " ").split(/\s+/)) {
    if (!w || stop.has(w)) continue;
    if (/^\d[\d.,]*$/.test(w) ? w.length >= 2 : /[\u1200-\u137F]/.test(w) ? w.length >= 3 : w.length >= 4) out.add(w);
  }
  return out;
}
export function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0; let n = 0; a.forEach((x) => { if (b.has(x)) n++; });
  return n / Math.min(a.size, b.size);
}
