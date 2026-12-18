// "Mizan Media Global" — English page data. Separate from the Amharic page (studio.ts is not touched).
import { API_BASE } from "@/lib/queryClient";

export type GlobalAnchor = {
  id: string; name: string; title: string; gender: "m" | "f";
  voice: string;                  // free Microsoft Edge neural voice
  photo: string; thumb: string;   // clean studio photos (no text / no logos)
  focus: [number, number, number]; // face centre x, y and face height (0..1 of the photo)
  set?: { photo: string; focus: [number, number, number] }; // same anchor seated in the Mizan Media studio
};
const B = (f: string) => `${API_BASE}/api/assets/backdrops/${f}`;

const P = (id: string) => `${API_BASE}/api/assets/global/anchors/${id}.jpg`;
const T = (id: string) => `${API_BASE}/api/assets/global/anchors/${id}-thumb.jpg`;

/** English-page anchors (the Amharic page keeps its own nine anchors and names). */
export const GLOBAL_ANCHORS: GlobalAnchor[] = [
  { id: "bereket", name: "Bereket Tesfaye", title: "News Anchor", gender: "m", voice: "en-US-GuyNeural", photo: P("bereket"), thumb: T("bereket"), focus: [0.503, 0.273, 0.186], set: { photo: B("mizan-anchor-m.jpg"), focus: [0.627, 0.439, 0.074] } },
  { id: "emily", name: "Emily Carter", title: "Senior Anchor", gender: "f", voice: "en-US-JennyNeural", photo: P("emily"), thumb: T("emily"), focus: [0.49, 0.287, 0.182] },
  { id: "daniel", name: "Daniel Brooks", title: "Chief Anchor", gender: "m", voice: "en-US-ChristopherNeural", photo: P("daniel"), thumb: T("daniel"), focus: [0.503, 0.273, 0.186] },
  { id: "liya", name: "Liya Haile", title: "News Anchor", gender: "f", voice: "en-US-AvaNeural", photo: P("liya"), thumb: T("liya"), focus: [0.506, 0.303, 0.224], set: { photo: B("mizan-anchor-f.jpg"), focus: [0.502, 0.437, 0.089] } },
  { id: "marcus", name: "Marcus Johnson", title: "U.S. Correspondent", gender: "m", voice: "en-US-AndrewNeural", photo: P("marcus"), thumb: T("marcus"), focus: [0.493, 0.279, 0.224] },
  { id: "anjali", name: "Anjali Mehta", title: "World Affairs Anchor", gender: "f", voice: "en-US-AriaNeural", photo: P("anjali"), thumb: T("anjali"), focus: [0.506, 0.279, 0.224] },
  { id: "omar", name: "Omar Haddad", title: "Middle East Correspondent", gender: "m", voice: "en-US-EricNeural", photo: P("omar"), thumb: T("omar"), focus: [0.503, 0.273, 0.186] },
  { id: "grace", name: "Grace Lin", title: "Asia-Pacific Correspondent", gender: "f", voice: "en-US-EmmaNeural", photo: P("grace"), thumb: T("grace"), focus: [0.503, 0.294, 0.186] },
];
export const GLOBAL_BRAND = "Mizan Media Global";
export const anchorTitleLine = (a: GlobalAnchor) => `${a.title}, ${GLOBAL_BRAND}`;
export const globalSignOff = (a: GlobalAnchor) => `I'm ${a.name}, for ${GLOBAL_BRAND}.`;

export type GlobalPack = { title: string; hook: string; body: string[]; cta: string; banner: string; caption: string; hashtags: string[]; ticker: string[] };
export type GlobalSeg = { text: string; start: number; end: number; kind: "hook" | "body" | "cta" | "signoff" };
export type GlobalProject = {
  anchorId: string;
  topic: string;
  source: { title: string; summary?: string; source?: string; at?: string; link?: string } | null;
  seconds: number;
  studio: "newsroom" | "mizan"; // anchor's own newsroom photo, or the Mizan Media studio set (where available)
  pack: GlobalPack | null;
  audioUrl: string; duration: number; voiceKey: string;
};
export const emptyGlobal = (): GlobalProject => ({ anchorId: "bereket", topic: "", source: null, seconds: 45, studio: "newsroom", pack: null, audioUrl: "", duration: 0, voiceKey: "" });

const KEY = "mizanGlobalProject";
export const loadGlobal = (): GlobalProject => { try { return { ...emptyGlobal(), ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { return emptyGlobal(); } };
export const saveGlobal = (p: GlobalProject) => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* storage full/blocked */ } };

/** The lines the anchor reads, in order: 3-second hook, body, engagement question, sign-off. */
export function spokenLines(p: GlobalPack, a: GlobalAnchor): { text: string; kind: GlobalSeg["kind"] }[] {
  return [
    { text: p.hook, kind: "hook" as const },
    ...p.body.map((text) => ({ text: text.trim(), kind: "body" as const })),
    { text: p.cta, kind: "cta" as const },
    { text: globalSignOff(a), kind: "signoff" as const },
  ].filter((l) => l.text && l.text.trim());
}
export const spokenText = (p: GlobalPack, a: GlobalAnchor) => spokenLines(p, a).map((l) => l.text).join(" ");

/** Caption timing: each line gets a share of the voice length by its length (with a small lead-in). */
export function timeLines(lines: { text: string; kind: GlobalSeg["kind"] }[], duration: number): GlobalSeg[] {
  const total = lines.reduce((s, l) => s + l.text.length + 8, 0) || 1;
  let t = 0;
  return lines.map((l) => { const d = ((l.text.length + 8) / total) * duration; const seg = { ...l, start: t, end: t + d }; t += d; return seg; });
}

export const wordCount = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

/** Viral + safety checklist (TikTok / Reels / Shorts). */
export function viralChecks(p0: GlobalPack | null, a: GlobalAnchor, duration: number) {
  if (!p0) return [];
  const p = { ...p0, body: p0.body.map((b) => b.trim()).filter(Boolean), hashtags: p0.hashtags.filter(Boolean) };
  const words = wordCount(spokenText(p, a));
  const est = duration || words / 2.5;
  const avg = p.body.length ? p.body.reduce((s, b) => s + wordCount(b), 0) / p.body.length : 0;
  const all = [p.hook, p.banner, p.title, p.caption, ...p.body].join(" ");
  return [
    { ok: wordCount(p.hook) >= 5 && wordCount(p.hook) <= 12, label: "3-second hook (6–12 words)", tip: `${wordCount(p.hook)} words` },
    { ok: !/^(hello|hi|hey|welcome|good (morning|evening))/i.test(p.hook), label: "No slow intro / greeting", tip: "Open with the news itself" },
    { ok: est >= 30 && est <= 62, label: "Length 35–60 s", tip: `≈ ${Math.round(est)} s` },
    { ok: avg > 0 && avg <= 16, label: "Short, punchy sentences", tip: `avg ${avg.toFixed(1)} words` },
    { ok: /\?\s*$/.test(p.cta), label: "Ends with a comment question", tip: p.cta || "—" },
    { ok: p.hashtags.length >= 3 && p.hashtags.length <= 5, label: "3–5 targeted hashtags", tip: p.hashtags.join(" ") },
    { ok: !/\b(shocking|you won'?t believe|insane|destroyed|must see|gone wrong|exposed|jaw[- ]dropping)\b/i.test(all), label: "No clickbait / restricted wording", tip: "Policy & monetization safe" },
    { ok: !/[\u1200-\u139F]/.test(all + p.cta + p.hashtags.join("")), label: "English only (no Amharic mixed in)", tip: "" },
    { ok: /\b(according to|said|reported|reports|officials|announced)\b/i.test(p.body.join(" ")), label: "Attributed facts (original summary)", tip: "Credits the source in your own words" },
  ];
}
