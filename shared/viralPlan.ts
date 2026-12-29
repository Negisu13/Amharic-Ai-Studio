// Creative Viral Director — pure planning maths shared by the studio page and the server (no canvas, no network).
// Splits a finished, voiced script into 5–8 s visual beats, rotates layouts (pattern interrupts), finds the figures
// worth a kinetic pop-up and scores visual variety for the Originality Gate.

export type MediaLabel = "illustration" | "original";
/** Label of a visual. AI images are always illustrations; older items without a label: auto-fetched = illustration,
 *  uploaded by the creator = original. */
export function mediaLabelOf(m: { mediaLabel?: MediaLabel; source?: string; sourceType?: string } | null | undefined, fallback: MediaLabel = "illustration"): MediaLabel {
  if (!m) return fallback;
  if (m.source === "ai") return "illustration";
  if (m.mediaLabel === "illustration" || m.mediaLabel === "original") return m.mediaLabel;
  if (m.source === "upload" || m.sourceType === "manual") return "original";
  if (m.source === "stock" || m.sourceType === "auto") return "illustration";
  return fallback;
}
export type ViralLayout = "studio" | "full" | "pip" | "split" | "map" | "graphic" | "compare" | "timeline" | "quote" | "stat";
/** animated cards drawn by the app (no picture needed) */
export const CARD_LAYOUTS: ViralLayout[] = ["graphic", "compare", "timeline", "quote", "stat"];
export type CardData = {
  compare?: { title?: string; a: { label: string; value: string }; b: { label: string; value: string } };
  timeline?: { steps: { when: string; what: string }[] };
  quote?: { text: string; by?: string };
  stat?: { value: number; unit?: string; label: string; pct: boolean; range?: string };
};
export type ViralBeat = {
  id: string; start: number; end: number; layout: ViralLayout;
  /** media for full / pip / split beats */
  kind?: "image" | "clip"; url?: string; source?: "upload" | "stock" | "ai";
  /** what viewers are told about the picture: "illustration" shows a ምሳሌ / ILLUSTRATION badge, "original" shows none */
  mediaLabel?: MediaLabel; sourceType?: "auto" | "manual";
  /** English stock-search phrase and a cinematic image prompt for this beat (from the director) */
  query?: string; prompt?: string; text?: string;
  /** content of an animated card (compare / timeline / quote / stat) */
  card?: CardData;
  /** scene switched OFF by the creator: shown as plain studio (anchor only); its layout / media are kept for when it is switched on again */
  off?: boolean;
};
export type ViralPlace = { name: string; country?: string; lat: number; lon: number };
export type ViralPoll = { q: string; a: string; b: string };
export type ViralSettings = {
  on: boolean; beats: ViralBeat[];
  sfx: boolean; pops: boolean; map: boolean; progress: boolean; poll: boolean; loop: boolean;
  place?: ViralPlace | null; pollQ?: ViralPoll | null;
  /** Nano Banana images made for this video (capped) */
  aiImages?: number;
  /** quote-card fallback credit (the story's news source; English page) — not saved, added when drawing */
  credit?: string;
  /** on-screen language of the Director's own labels (Amharic page "am", English page "en") */
  lang?: "am" | "en";
};
export const VIRAL_DEFAULTS: Omit<ViralSettings, "beats"> = { on: true, sfx: true, pops: true, map: true, progress: true, poll: true, loop: false, place: null, pollQ: null, aiImages: 0 };
export const NANO_CAP = 4;            // Nano Banana images per video (paid, optional)
export const NANO_COST = 0.04;        // ≈ USD per image (shown on the button)
export const MAX_CLIPS = 4;           // short motion clips per video (free with a Pexels / Pixabay key)

type Seg = { start: number; end: number; kind: string; text: string; words?: [number, number][] };

/** Beat boundaries: 5–8 s pieces snapped to segment (sentence) or word edges; the closing part stays with the anchor. */
export function makeBeats(segs: Seg[], total: number): { start: number; end: number; text: string; close?: boolean }[] {
  if (!segs.length || !(total > 0)) return [];
  // the closing part (question / sign-off) stays with the anchor; with no "cta" mark the last sentence is the sign-off
  const cta = segs.find((s) => s.kind === "cta" || s.kind === "signoff") || (segs.length > 2 ? segs[segs.length - 1] : undefined);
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
const MONTHS_AM = "መስከረም|ጥቅምት|ኅዳር|ህዳር|ታኅሣሥ|ታህሳስ|ታኅሳስ|ጥር|የካቲት|መጋቢት|ሚያዝያ|ግንቦት|ሰኔ|ሐምሌ|ሀምሌ|ነሐሴ|ጳጉሜ", MONTHS_EN = "January|February|March|April|May|June|July|August|September|October|November|December", MONTHS = `${MONTHS_AM}|${MONTHS_EN}`;
/** dates are not "key figures": "19 ቀን", "ታኅሣሥ 19", "2019 ዓ.ም.", "in 2024" are removed before looking for a figure */
export const stripDates = (s: string) => String(s || "")
  .replace(/\b[A-Za-z]{1,6}-?\d+[A-Za-z]?\b/g, " ") // model names are not figures: F-35, B-52, MiG-29, G20, COVID-19
  .replace(/[^\s\d]*\b(?:1[89]|20)\d\d\b(?:\s*(?:ዓ\.ም\.?|E\.C\.?|G\.C\.?|እ\.ኤ\.አ\.?))?/gi, " ") // years first ("June 2026" is not "June 20" + 26)
  .replace(new RegExp(`(?:${MONTHS_AM})\\s*\\d{1,2}(?!\\d)`, "gi"), " ")
  .replace(new RegExp(`\\b(?:${MONTHS_EN})\\s*\\d{1,2}(?!\\d)`, "g"), " ")
  .replace(/[^\s\d]*\d{1,2}\s*(?:ቀን|ኛ[ውዋ]?|th\b|st\b|nd\b|rd\b)/gi, " ")
  .replace(/[^\s\d]*\b(?:1[89]|20)\d\d\b(?:\s*(?:ዓ\.ም\.?|E\.C\.?|G\.C\.?|እ\.ኤ\.አ\.?))?/gi, " ");
export const hasFigure = (s: string) => NUM.test(stripDates(s));
/** "money" / "%" / the unit word after the number — a comparison only puts like next to like (no "405 million" vs "$2.5 million") */
export function unitOf(v: string): string {
  const s = String(v || "").toLowerCase();
  if (/%|በመቶ|percent|per ?cent/.test(s)) return "%";
  if (/[$€£]|ብር|ዶላር|ዩሮ|birr|dollar|euro|usd|etb|eur/.test(s)) return "money";
  const w = s.replace(/[\d.,\s]+/g, " ").replace(/ሺህ|ሚሊዮን|ቢሊዮን|million|billion|thousand|trillion/g, " ").trim().split(/\s+/)[0] || "";
  return w;
}
export const sameUnit = (a: string, b: string) => unitOf(a) === unitOf(b);
/** "30 እስከ 35 በመቶ", "30–35%", "30 to 35 percent" */
const RANGE = /(\d+(?:[.,]\d+)?)\s*(?:እስከ|-|–|to)\s*(\d+(?:[.,]\d+)?)\s*(%|በመቶ|percent)/i;

// ---------------------------------------------------------------- animated cards: what fits a beat, and its content
const PCT = /(\d+(?:[.,]\d+)?)\s*(?:%|በመቶ|percent)/i;
const DATE = /\b(?:1[89]|20)\d\d\b(?:\s*(?:ዓ\.ም\.?|E\.C\.?|G\.C\.?))?|(?:መስከረም|ጥቅምት|ኅዳር|ህዳር|ታኅሣሥ|ታህሳስ|ጥር|የካቲት|መጋቢት|ሚያዝያ|ግንቦት|ሰኔ|ሐምሌ|ሀምሌ|ነሐሴ|January|February|March|April|May|June|July|August|September|October|November|December)\s*(?:\d{1,2}(?!\d))?/gi;
const QUOTE = /«[^»]{8,}»|"[^"]{8,}"|“[^”]{8,}”|ብለዋል|ብሏል|ብላለች|ገልጸዋል|\bsaid\b|\bsays\b/i;
const NUMS = /[$€£]?\d[\d,.]*\s*(?:%|በመቶ|ሺህ|ሚሊዮን|ቢሊዮን|million|billion|thousand)?/gi;
export type CardKind = "stat" | "timeline" | "compare" | "graphic" | "quote";
/** the card types a beat's text can honestly carry, best first */
export function cardsFor(text: string): CardKind[] {
  const t = String(text || ""), out: CardKind[] = [];
  if (PCT.test(t)) out.push("stat");
  // a timeline needs two different moments (two years, or two months) — "ታኅሣሥ 19 ቀን 2019 ዓ.ም." is one date
  const years = new Set((t.match(/(?:1[89]|20)\d\d/g) || [])), months = (t.match(new RegExp(MONTHS_AM, "g")) || []).length + (t.match(new RegExp(`\\b(?:${MONTHS_EN})\\b`, "g")) || []).length;
  if (years.size >= 2 || months >= 2) out.push("timeline");
  if ((stripDates(t).match(NUMS) || []).filter((x) => /\d/.test(x)).length >= 2 && deriveCard("compare", t)) out.push("compare");
  if (hasFigure(t)) out.push("graphic");
  out.push("quote"); // a bold headline / quote card fits any beat
  return out;
}
const words = (s: string, n: number) => String(s || "").replace(/[«»"“”]/g, "").replace(/[።፣፤,;:!?]+/g, " ").split(/\s+/).filter(Boolean).slice(0, n).join(" ");
/** card content from the beat's own words (used when the director gave none, so a card is never empty or invented) */
/** English headline card without a real quote: "X said that Y" → Y by X; otherwise the first clause, never cut mid-phrase */
const EN_TAIL = /^(?:of|in|the|a|an|to|and|or|for|with|at|on|by|that|from|as|its|their|his|her|is|was|were|are|has|have|had|be|been|just|into|over|after|before|than|while|which|who|this|these|those|it)$/i;
function enHeadline(t: string): { text: string; by?: string } {
  const s = String(t || "").replace(/\s+/g, " ").trim();
  const m = s.match(/^(.{3,60}?)\s+(?:said|says|stated|told reporters|announced|warned|claimed|added)\s+(?:that\s+)?(.+)$/);
  let body = s, by: string | undefined;
  if (m && /^[A-Z]/.test(m[1]) && !/^(?:The|This|It|He|She|They|We|Officials?|Reports?)\b/.test(m[1])) { body = m[2]; by = m[1].replace(/[,.;:]+$/, ""); }
  const prot = body.replace(/\b(?:[A-Z]\.){2,}|\b(?:Mr|Mrs|Ms|Dr|St|Gen|Sen|Rep|Gov|Lt|Col|No)\./g, (x) => x.replace(/\./g, "\u2024")); // U.S., Dr. … are not sentence ends
  const clause = ((prot.split(/[,;:—–.!?](?:\s|$)/)[0] || prot).trim()).replace(/\u2024/g, ".");
  const all = clause.split(" ").filter(Boolean), cut = all.length > 11;
  let ws = all.slice(0, 11);
  if (cut) { let k = -1; ws.forEach((w, j) => { if (j >= 4 && /(?:ed|ing)$/i.test(w)) k = j; }); if (k > 0) ws = ws.slice(0, k); } // stop before the last verb
  // never end on "of / the / that…", and when the clause was cut, not on a dangling verb ("…Command targeted")
  while (ws.length > 3 && (EN_TAIL.test(ws[ws.length - 1].replace(/[^A-Za-z]/g, "")) || (cut && /(?:ed|ing)$/i.test(ws[ws.length - 1])))) ws.pop();
  const text = ws.join(" ").replace(/^[a-z]/, (c) => c.toUpperCase());
  return by ? { text, by } : { text };
}
export function deriveCard(kind: ViralLayout, text: string, lang: "am" | "en" = "am"): CardData | undefined {
  let t = String(text || "");
  if (kind === "stat") {
    const r = t.match(RANGE), m = r || t.match(PCT); if (!m) return undefined;
    const after = t.slice((m.index || 0) + m[0].length), val = parseFloat((r ? r[2] : m[1]).replace(",", "."));
    return { stat: { value: Math.max(0, Math.min(100, val)), unit: "%", pct: true, label: words(after, 5) || words(t, 5), ...(r ? { range: `${r[1]}–${r[2]}%` } : {}) } };
  }
  if (kind === "timeline") {
    const ms: RegExpExecArray[] = []; const re = new RegExp(DATE.source, "gi"); let m: RegExpExecArray | null;
    while ((m = re.exec(t)) && ms.length < 4) { if (m[0].trim()) ms.push(m); else re.lastIndex++; }
    // Amharic tells the event after the date ("በ2011 ዓ.ም. ተጀመረ"), English mostly before it ("started in 2019")
    const steps = ms.map((x, k) => {
      const end = x.index + x[0].length;
      const seg = lang === "en" ? t.slice(k ? ms[k - 1].index + ms[k - 1][0].length : 0, x.index) : t.slice(end, k + 1 < ms.length ? ms[k + 1].index : t.length);
      const clean = seg.replace(/[,.;።፣]+/g, " ").replace(/\s+(?:in|on|by|at|since|from)\s*$/i, "").replace(/^\s*(?:and|then|while|ና|እና)\s+/i, "").replace(/\s*በ$/, "");
      return { when: x[0].trim(), what: lang === "en" ? clean.trim().split(/\s+/).slice(-4).join(" ") : words(clean, 4) };
    });
    return steps.length >= 2 ? { timeline: { steps } } : undefined;
  }
  if (kind === "compare") {
    t = stripDates(t); // dates are not values to compare
    const ms: RegExpExecArray[] = []; const re = new RegExp(NUMS.source, "gi"); let mm: RegExpExecArray | null;
    while ((mm = re.exec(t)) && ms.length < 2) { if (/\d/.test(mm[0])) ms.push(mm); if (mm[0] === "") re.lastIndex++; }
    if (ms.length < 2) return undefined;
    { const u = (x: RegExpExecArray) => x[0] + (t.slice(x.index + x[0].length).match(/^\s*(?:ብር|ዶላር|ዩሮ|ETB|USD|EUR|birr|dollars?)/i)?.[0] || ""); if (!sameUnit(u(ms[0]), u(ms[1]))) return undefined; }
    const CUR = /^\s*(?:ብር|ዶላር|ዩሮ|ETB|USD|EUR|birr|dollars?)/i, STOP = /^(?:ሲሆን|ደግሞ|ደርሷል|ነበር|ነው|ከ|ግን|ብቻ|እና|ና|ሲል|but|only|from|to|and|was|is|now|of|the|in)$/i;
    const val = (x: RegExpExecArray) => { const after = t.slice(x.index + x[0].length), c = after.match(CUR); return { v: (x[0].trim() + (c ? " " + c[0].trim() : "")).trim(), end: x.index + x[0].length + (c ? c[0].length : 0) }; };
    const A = val(ms[0]), B = val(ms[1]);
    const ctxWords = (s2: string, last: boolean) => { const w = s2.replace(/[,.;።፣«»"]+/g, " ").split(/\s+/).filter((x) => x && !STOP.test(x)); return (last ? w.slice(-3) : w.slice(0, 3)).join(" "); };
    // context: English after the figure ("3.6 billion USD last year"), Amharic before it ("ባለፈው ዓመት 3.6 ቢሊዮን")
    const la = lang === "en" ? ctxWords(t.slice(A.end, ms[1].index), false) : ctxWords(t.slice(0, ms[0].index), true);
    const lb = lang === "en" ? ctxWords(t.slice(B.end), false) : ctxWords(t.slice(A.end, ms[1].index), true);
    return { compare: { a: { label: la || (lang === "en" ? "Before" : "በፊት"), value: A.v }, b: { label: lb || (lang === "en" ? "Now" : "አሁን"), value: B.v } } };
  }
  if (kind === "quote") {
    const q = t.match(/«([^»]{8,})»|"([^"]{8,})"|“([^”]{8,})”/);
    if (q || lang !== "en") return { quote: { text: words(q ? q[1] || q[2] || q[3] : t, q ? 14 : 7) } };
    return { quote: enHeadline(t) };
  }
  return undefined;
}

/** Rotate layouts so the picture changes every beat and the anchor is back at least every ~15 s. */
export function rotateLayouts(beats: { start: number; end: number; text: string; close?: boolean }[], wanted: (ViralLayout | undefined)[], o: { map: boolean; place: boolean }): ViralLayout[] {
  const CYCLE: ViralLayout[] = ["full", "studio", "split", "card" as ViralLayout, "full", "pip", "card" as ViralLayout, "studio"];
  const usedCards: string[] = [];
  const pickCard = (text: string, prev?: ViralLayout): ViralLayout => {
    // rarely-used card types first, never the same card twice in a row
    const ok = cardsFor(text).filter((k) => k !== prev);
    return (ok.sort((a, b) => usedCards.filter((u) => u === a).length - usedCards.filter((u) => u === b).length)[0] || "quote") as ViralLayout;
  };
  const out: ViralLayout[] = [];
  let ci = 0, sinceAnchor = 0;
  beats.forEach((b, i) => {
    let L: ViralLayout | undefined;
    if (b.close) L = "studio";
    else if (i === 0) L = o.map && o.place ? "map" : wanted[0] === "full" ? "full" : "studio";
    else {
      L = wanted[i];
      if (L === "map" && (!o.place || out.includes("map"))) L = undefined;
      if (L && (CARD_LAYOUTS as string[]).includes(L) && !cardsFor(b.text).includes(L as CardKind)) L = undefined; // only cards the words support
      if (!L) { do { L = CYCLE[ci++ % CYCLE.length]; if ((L as string) === "card") L = pickCard(b.text, out[i - 1]); } while (L === out[i - 1]); }
      if (L === out[i - 1]) L = L === "studio" ? "full" : "studio";
      if ((CARD_LAYOUTS as string[]).includes(L)) usedCards.push(L);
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
      if (/^[«"'(]?[A-Za-z]{1,6}-?\d/.test(w)) return; // F-35, B-52, G20 … are names, not figures
      if (/\d(?:ኛ|th|st|nd|rd)\b|\dኛ/i.test(w)) return; // ordinals: 12ኛ ክፍል (grade 12), 3rd
      // dates are not figures: years, "19 ቀን", "ታኅሣሥ 19", "ዓ.ም."
      if (/^[^\d]*(?:1[89]|20)\d\d(?:[^\d]|$)/.test(w) && !/[%$€£]/.test(w) && !/^(?:%|በመቶ|ሚሊዮን|ቢሊዮን|ብር|ዶላር|million|billion|USD|ETB)/i.test(ws[i + 1] || "")) return;
      if (/^(?:ቀን|ኛው|ዓ\.ም)/.test(ws[i + 1] || "") || new RegExp(`^(?:${MONTHS})[።፣,]*$`).test(ws[i - 1] || "")) return;
      // take the figure plus its unit word(s): "2.5 ሚሊዮን ብር", "35 በመቶ", "$12 billion"
      // the figure itself (Amharic prefixes such as "በ" / "ከ" dropped) plus its unit or noun: "2.5 ቢሊዮን ብር", "11 ክፍለ ከተሞች"
      let txt = w.replace(/^[^\d$€£]+(?=[$€£]?\d)/, ""); let j = i + 1;
      const UNIT = /^(?:%|በመቶ|ሺህ|ሚሊዮን|ቢሊዮን|ብር|ዶላር|ዞኖች|ወረዳዎች|ETB|USD|EUR|Br\b|birr|dollars?|euros?|million|billion|trillion|thousand|percent|per\s?cent|ኪሎ|ሜትር|ቶን|km|kilometers?|tons?|zones?|districts?|regions?|woredas?|kebeles?|households|people|residents|students|patients|hectares?)/i;
      if (/^(?:እስከ|to|-|–)$/i.test(ws[j] || "") && /\d/.test(ws[j + 1] || "")) { txt += " " + ws[j] + " " + ws[j + 1].replace(/[።፣፤,;:!?]+$/, ""); j += 2; } // a range: "30 እስከ 35 በመቶ"
      while (j < ws.length && j <= i + 3 && UNIT.test(ws[j])) txt += " " + ws[j++];
      const NOT_NOUN = /^(?:እና|ወይም|ደግሞ|ግን|ነው|ናቸው|ነበር|ላይ|ውስጥ|ጋር|ወደ|ብቻ|ያህል|በላይ|በታች|ገደማ|አካባቢ|ሲሆን|and|or|to|of|the|in|on|a|an|at|by|for|from|with|is|are|was|were|has|have|had|will|this|that|as|than)[።፣፤,;:!?]*$/i;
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
/** the plan as it is drawn: scenes switched OFF become plain studio (same object when nothing is off; cached per plan) */
const liveCache = new WeakMap<ViralSettings, ViralSettings>();
export function liveViral<T extends ViralSettings | undefined | null>(v: T): T {
  if (!v || !v.beats?.some((b) => b.off)) return v;
  let c = liveCache.get(v as ViralSettings);
  if (!c) { c = { ...(v as ViralSettings), beats: (v as ViralSettings).beats.map((b) => (b.off ? { ...b, layout: "studio" as ViralLayout } : b)) }; liveCache.set(v as ViralSettings, c); }
  return c as T;
}
export function visualVariety(v0: ViralSettings | undefined | null): { distinct: number; missing: number; studioOnly: boolean } {
  const v = liveViral(v0);
  if (!v?.on || !v.beats?.length) return { distinct: 0, missing: 0, studioOnly: true };
  const urls = new Set<string>(); let drawn = 0, missing = 0;
  for (const b of v.beats) {
    if (b.layout === "map") drawn++;
    else if ((CARD_LAYOUTS as string[]).includes(b.layout)) drawn++;
    else if (b.layout === "full" || b.layout === "pip" || b.layout === "split") { if (b.url) urls.add(b.url); else missing++; }
  }
  return { distinct: urls.size + Math.min(drawn, 3), missing, studioOnly: urls.size + drawn === 0 };
}

/** Cut sounds: a soft whoosh where the layout changes, a pulse when the map pin lands (same for preview and export). */
export function cutTimes(v0: ViralSettings | undefined | null): { t: number; kind: "whoosh" | "pulse" }[] {
  const v = liveViral(v0);
  if (!v?.on || !v.sfx || !v.beats?.length) return [];
  const out: { t: number; kind: "whoosh" | "pulse" }[] = [];
  v.beats.forEach((b, i) => { if (i > 0 && b.layout !== v.beats[i - 1].layout) out.push({ t: Math.max(0, b.start - 0.12), kind: "whoosh" }); });
  if (v.beats[0]?.layout === "map" && v.place) out.push({ t: v.beats[0].start + 3.7, kind: "pulse" });
  return out;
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
