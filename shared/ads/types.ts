// Glovas Studio (/ads) — types shared by the page and the server. Nothing here is used by the other studios.
export type Lang = "en" | "am";
export const SECTION_IDS = ["hook", "problem", "demo", "offer", "cta"] as const;
export type SectionId = (typeof SECTION_IDS)[number];
export type CtaKind = "shop" | "link" | "phone";

export type Product = {
  shop: string; name: string; price: string; oldPrice: string; discount: string; benefits: string;
  lang: Lang; cta: CtaKind; contact: string;
  /** the seller confirms the stock really is limited: only then may the ad say "before it sells out" */
  limited: boolean;
  /** true, checkable popularity facts (reviews, units sold). Empty = the ad makes no popularity claim */
  proof: string;
};
export type Clip = { id: string; kind: "video" | "photo"; dur: number; w: number; h: number; use: "auto" | SectionId; label: string };
export type ScriptPart = { id: SectionId; text: string };
export type Word = { w: string; s: number; e: number };
export type TimedPart = ScriptPart & { start: number; end: number; words: Word[] };
export type Voice = { audio: string; total: number; engine: string; parts: TimedPart[] };
export type Style = { accent: string; badgeOffer: boolean; badgeTrending: boolean; badgeCta: boolean; endLogo: boolean; pace: "fast" | "normal" };
export type AdProject = { product: Product; clips: Clip[]; voice: Voice; style: Style };
export type PostKit = { caption: string; hashtags: string[] };

export const W = 1080, H = 1920, FPS = 30, TAIL = 0.6, END_CARD = 1.5;
export const MIN_SEC = 25, MAX_SEC = 45;
