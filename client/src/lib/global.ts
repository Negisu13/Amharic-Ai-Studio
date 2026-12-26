// "Mizan Media Global" — English page data. Separate from the Amharic page (studio.ts is not touched).
import { API_BASE } from "@/lib/queryClient";

export type GlobalAnchor = {
  id: string; name: string; title: string; gender: "m" | "f";
  voice: string;                  // free Microsoft Edge neural voice (newest, most natural ones first)
  photo: string; thumb: string;   // clean studio photos (no text / no logos)
  focus: [number, number, number]; // face centre x, y and face height (0..1 of the photo)
  set?: { photo: string; focus: [number, number, number]; key: string }; // same anchor seated in the Mizan Media studio
};
const B = (f: string) => `${API_BASE}/api/assets/backdrops/${f}`;

const P = (id: string) => `${API_BASE}/api/assets/global/anchors/${id}.jpg`;
const T = (id: string) => `${API_BASE}/api/assets/global/anchors/${id}-thumb.jpg`;

/** English-page anchors (the Amharic page keeps its own nine anchors and names). */
export const GLOBAL_ANCHORS: GlobalAnchor[] = [
  { id: "rahwa", name: "Rahwa Abdu", title: "Senior Anchor", gender: "f", voice: "en-US-MichelleNeural", photo: P("rahwa"), thumb: T("rahwa"), focus: [0.5, 0.289, 0.183] },
  { id: "selam", name: "Selam Fisha", title: "News Anchor", gender: "f", voice: "en-US-EmmaNeural", photo: P("selam"), thumb: T("selam"), focus: [0.498, 0.306, 0.172] },
  { id: "tariku", name: "Tariku Yirsaw", title: "News Anchor", gender: "m", voice: "en-US-SteffanNeural", photo: P("tariku"), thumb: T("tariku"), focus: [0.501, 0.292, 0.185] },
  { id: "kiya", name: "Kiya Hayle", title: "News Anchor", gender: "f", voice: "en-US-AvaNeural", photo: P("kiya"), thumb: T("kiya"), focus: [0.501, 0.284, 0.174] },
  { id: "bereket", name: "Bereket Tesfaye", title: "News Anchor", gender: "m", voice: "en-US-AndrewMultilingualNeural", photo: P("bereket"), thumb: T("bereket"), focus: [0.503, 0.273, 0.186], set: { photo: B("mizan-anchor-m.jpg"), focus: [0.627, 0.439, 0.074], key: "set-m" } },
  { id: "emily", name: "Emily Carter", title: "Senior Anchor", gender: "f", voice: "en-US-EmmaMultilingualNeural", photo: P("emily"), thumb: T("emily"), focus: [0.49, 0.287, 0.182] },
  { id: "daniel", name: "Daniel Brooks", title: "Chief Anchor", gender: "m", voice: "en-US-BrianMultilingualNeural", photo: P("daniel"), thumb: T("daniel"), focus: [0.503, 0.273, 0.186] },
  { id: "liya", name: "Liya Haile", title: "News Anchor", gender: "f", voice: "en-US-AvaMultilingualNeural", photo: P("liya"), thumb: T("liya"), focus: [0.506, 0.303, 0.224], set: { photo: B("mizan-anchor-f.jpg"), focus: [0.502, 0.437, 0.089], key: "set-f" } },
  { id: "marcus", name: "Marcus Johnson", title: "U.S. Correspondent", gender: "m", voice: "en-US-ChristopherNeural", photo: P("marcus"), thumb: T("marcus"), focus: [0.493, 0.279, 0.224] },
  { id: "anjali", name: "Anjali Mehta", title: "World Affairs Anchor", gender: "f", voice: "en-US-AriaNeural", photo: P("anjali"), thumb: T("anjali"), focus: [0.506, 0.279, 0.224] },
  { id: "omar", name: "Omar Haddad", title: "Middle East Correspondent", gender: "m", voice: "en-US-GuyNeural", photo: P("omar"), thumb: T("omar"), focus: [0.503, 0.273, 0.186] },
  { id: "grace", name: "Grace Lin", title: "Asia-Pacific Correspondent", gender: "f", voice: "en-US-JennyNeural", photo: P("grace"), thumb: T("grace"), focus: [0.503, 0.294, 0.186] },
];
export const GLOBAL_BRAND = "Mizan Media Global";
/** Same length choices as the Amharic page (30 s – 6 min). */
export const GLOBAL_LENGTHS = [30, 45, 60, 90, 120, 180, 240, 300, 360];
export const fmtSec = (s: number) => { const m = Math.floor(s / 60), r = Math.round(s % 60); return m ? `${m}:${String(r).padStart(2, "0")}` : `${r} s`; };
export const lengthLabel = (s: number) => (s < 60 ? `${s} seconds` : s === 60 ? "60 seconds (1 min)" : s % 60 ? `${s} seconds (${s / 60} min)` : `${s / 60} minutes`);
export const anchorTitleLine = (a: GlobalAnchor) => `${a.title}, ${GLOBAL_BRAND}`;
/** The anchor's closing line before the outro video — always the Mizan Media Global motto. */
export const globalSignOff = (a: GlobalAnchor) => `I'm ${a.name} — truth that's noble, reach that's global. Follow ${GLOBAL_BRAND}.`;

/** Studio backdrops for the English page (the Amharic page keeps its own list). */
export const GLOBAL_BACKDROPS: { id: string; label: string; file?: string; seat?: { deskY: number; x: number; fh: number }; locked?: boolean }[] = [
  { id: "mizan-studio-9x16", label: "Mizan Media 3D Studio (9:16)", locked: true }, // the same locked 9:16 studio film + master logo as the Amharic page
  { id: "newsroom", label: "Anchor's newsroom" },
  { id: "mizan", label: "Mizan Media Studio" },
  { id: "mizan-desk", label: "Mizan Media Gold Studio", file: B("mizan-desk.jpg"), seat: { deskY: 0.6375, x: 0.5, fh: 0.036 } }, // anchor seated at the studio's own desk
  { id: "news-blue", label: "News Blue", file: B("news-blue.jpg") },
  { id: "gold-luxury", label: "Gold Studio", file: B("gold-luxury.jpg") },
  { id: "neon-purple", label: "Neon Studio", file: B("neon-purple.jpg") },
  { id: "bright-white", label: "Bright White", file: B("bright-white.jpg") },
  { id: "office", label: "Office", file: B("office.jpg") },
  { id: "talk-green", label: "Green Lounge", file: B("talk-green.jpg") },
];
export const GLOBAL_CATEGORIES = [
  { id: "breaking", label: "Breaking News" }, { id: "official", label: "Official & Gov" }, { id: "leaders", label: "Leaders" }, { id: "world", label: "World" },
  { id: "africa", label: "Africa / Ethiopia" }, { id: "us", label: "US News" }, { id: "politics", label: "Politics" },
  { id: "economy", label: "Economy" }, { id: "tech", label: "Tech" }, { id: "sports", label: "Sports" }, { id: "analysis", label: "Analysis" },
];
export type GlobalEvidence = { id: string; url: string; kind: "image" | "video"; desc: string; note: string };

export type GlobalPack = { title: string; hook: string; body: string[]; cta: string; banner: string; caption: string; hashtags: string[]; ticker: string[]; grounded?: boolean; summaryOnly?: boolean; sources?: { name: string; url: string; at?: string }[]; proof?: import("./globalProof").PackProof | null; scriptWords?: number; estSeconds?: number; read?: { primaryWords: number; corroboratingWords: number; full: boolean } | null };
export type GlobalSeg = { text: string; start: number; end: number; kind: "hook" | "body" | "cta" | "signoff"; words?: [number, number, string][] };
export type GlobalProject = {
  anchorId: string;
  topic: string;
  source: { title: string; summary?: string; source?: string; at?: string; link?: string; storyId?: number } | null;
  seconds: number;
  studio: "newsroom" | "mizan"; // (older saves) — replaced by `backdrop`
  backdrop: string;             // GLOBAL_BACKDROPS id
  framing: "full" | "medium" | "close";
  category: string;
  motion: "live" | "hedra";     // built-in animation, or the Hedra AI talking video
  avatar: { key: string; url: string } | null;
  evidence: GlobalEvidence[];
  myScript: string;             // "text to video": the creator's own script
  goldStudio?: boolean;
  pack: GlobalPack | null;
  audioUrl: string; duration: number; voiceKey: string;
  marks?: number[] | null; // real start time of each spoken line in the voice (last = end)
  words?: [number, number, string][][] | null; // per line: [start, end, word] in seconds — exact caption timing from the voice
};
export const emptyGlobal = (): GlobalProject => ({ anchorId: "bereket", topic: "", source: null, seconds: 45, studio: "newsroom", category: "breaking", motion: "live", avatar: null, evidence: [], myScript: "", goldStudio: true, backdrop: "mizan-desk", framing: "medium", pack: null, audioUrl: "", duration: 0, voiceKey: "" });

const KEY = "mizanGlobalProject";
export const loadGlobal = (): GlobalProject => {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "{}");
    const g = { ...emptyGlobal(), ...raw };
    if (!raw.backdrop && raw.studio === "mizan") g.backdrop = "mizan"; // older saves
    if (!raw.goldStudio) { g.backdrop = "mizan-desk"; g.framing = "medium"; g.goldStudio = true; } // the new Mizan gold studio is the default once
    if (!GLOBAL_BACKDROPS.some((b) => b.id === g.backdrop)) g.backdrop = "newsroom";
    if (!Array.isArray(g.evidence)) g.evidence = [];
    return g;
  } catch { return emptyGlobal(); }
};
export const saveGlobal = (p: GlobalProject) => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* storage full/blocked */ } };

/** The lines the anchor reads, in order: 3-second hook, body, engagement question, sign-off. */
export function spokenLines(p: GlobalPack, a: GlobalAnchor): { text: string; kind: GlobalSeg["kind"] }[] {
  return [
    { text: p.hook, kind: "hook" as const },
    ...p.body.map((text) => ({ text: text.trim(), kind: "body" as const })),
    // the engagement question stays; a "follow / I'm … for Mizan Media" line in it is dropped — the sign-off says it
    { text: String(p.cta || "").split(/(?<=[.!?])\s+/).filter((x) => !/(follow|subscribe)\b[^.!?]*mizan|^i'?m\s+\w+[^.!?]*mizan media/i.test(x)).join(" "), kind: "cta" as const },
    { text: globalSignOff(a), kind: "signoff" as const },
  ].filter((l) => l.text && l.text.trim());
}
export const spokenText = (p: GlobalPack, a: GlobalAnchor) => spokenLines(p, a).map((l) => l.text).join(" ");

/** Caption timing: each line gets a share of the voice length by its length (with a small lead-in). */
export function timeLines(lines: { text: string; kind: GlobalSeg["kind"] }[], duration: number, marks?: number[] | null, words?: [number, number, string][][] | null): GlobalSeg[] {
  // exact: the voice was read line by line, so we know when each sentence starts (and, with word timings, each word)
  if (marks && marks.length === lines.length + 1) return lines.map((l, i) => ({ ...l, start: marks[i], end: marks[i + 1], ...(words && words.length === lines.length && words[i]?.length ? { words: words[i] } : {}) }));
  const total = lines.reduce((s, l) => s + l.text.length + 8, 0) || 1;
  let t = 0;
  return lines.map((l) => { const d = ((l.text.length + 8) / total) * duration; const seg = { ...l, start: t, end: t + d }; t += d; return seg; });
}

export const wordCount = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

/** Viral + safety checklist (TikTok / Reels / Shorts). */
export function viralChecks(p0: GlobalPack | null, a: GlobalAnchor, duration: number, target = 45) {
  if (!p0) return [];
  const p = { ...p0, body: p0.body.map((b) => b.trim()).filter(Boolean), hashtags: p0.hashtags.filter(Boolean) };
  const words = wordCount(spokenText(p, a));
  const est = duration || words / 2.4;
  const avg = p.body.length ? p.body.reduce((s, b) => s + wordCount(b), 0) / p.body.length : 0;
  const all = [p.hook, p.banner, p.title, p.caption, ...p.body].join(" ");
  return [
    { ok: wordCount(p.hook) >= 5 && wordCount(p.hook) <= 12, label: "3-second hook (6–12 words)", tip: `${wordCount(p.hook)} words` },
    { ok: !/^(hello|hi|hey|welcome|good (morning|evening))/i.test(p.hook), label: "No slow intro / greeting", tip: "Open with the news itself" },
    target <= 60
      ? { ok: est >= 30 && est <= 62, label: "Length 35–60 s", tip: `≈ ${Math.round(est)} s` }
      : { ok: est >= target * 0.75 && est <= target * 1.25, label: `Length ≈ ${lengthLabel(target)}`, tip: `≈ ${fmtSec(est)} · long videos: YouTube / Facebook; TikTok allows up to 10 min` },
    { ok: avg > 0 && avg <= 16, label: "Short, punchy sentences", tip: `avg ${avg.toFixed(1)} words` },
    { ok: /\?\s*$/.test(p.cta), label: "Ends with a comment question", tip: p.cta || "—" },
    { ok: p.hashtags.length >= 3 && p.hashtags.length <= 5, label: "3–5 targeted hashtags", tip: p.hashtags.join(" ") },
    { ok: !/\b(shocking|you won'?t believe|insane|destroyed|must see|gone wrong|exposed|jaw[- ]dropping)\b/i.test(all), label: "No clickbait / restricted wording", tip: "Policy & monetization safe" },
    { ok: !/[\u1200-\u139F]/.test(all + p.cta + p.hashtags.join("")), label: "English only (no Amharic mixed in)", tip: "" },
    { ok: /\b(according to|said|reported|reports|officials|announced)\b/i.test(p.body.join(" ")), label: "Attributed facts (original summary)", tip: "Credits the source in your own words" },
  ];
}
