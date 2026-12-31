// Glovas Studio (/ads) — types shared by the page and the server. Nothing here is used by the other studios.
export type Lang = "en" | "am";
export const SECTION_IDS = ["hook", "problem", "demo", "offer", "cta"] as const;
export type SectionId = (typeof SECTION_IDS)[number];
/** organic = an ordinary post: no cart, no link, the ad ends with a question for the comments */
export type CtaKind = "shop" | "organic" | "link" | "phone";
export type StoryStyle = "cinematic" | "pov" | "slideshow";
export type Engine = "video" | "image" | "stock";
export type Music = "off" | "cinematic" | "upbeat";

export type Product = {
  shop: string; name: string; price: string; oldPrice: string; discount: string; benefits: string;
  lang: Lang; cur: "USD" | "ETB"; cta: CtaKind; contact: string;
  /** the seller confirms the stock really is limited: only then may the ad say "before it sells out" */
  limited: boolean;
  /** true, checkable popularity facts (reviews, units sold). Empty = the ad makes no popularity claim */
  proof: string;
};
export type Clip = { id: string; kind: "video" | "photo"; dur: number; w: number; h: number; use: "auto" | SectionId; label: string; /** made by AI (a person or place that is not real) */ ai?: boolean };
/** One storyboard beat. "story" = a generated or stock scene; "product" = the seller's own footage. */
export type Scene = { id: string; part: SectionId; kind: "story" | "product"; shot: string; prompt: string; search: string; clip: Clip | null;
  /** the seller put their own file here: never replaced by AI or stock, never cut away from */ own?: boolean;
  /** what was there before (perhaps paid for), to go back to */ spare?: Clip | null;
  /** the sound that came with the seller's video: off, softly under the narrator, or instead of the narrator */ clipSound?: Sound | null; clipMode?: "mute" | "under" | "voice";
  /** the seller's own voice for this scene. read = they read the same line (captions stay), replace = other words, add = heard before the narrator goes on */
  voice?: Sound | null; voiceMode?: "read" | "replace" | "add" };
export type Sound = { id: string; dur: number };
export type ScriptPart = { id: SectionId; text: string };
export type Word = { w: string; s: number; e: number };
export type TimedPart = ScriptPart & { start: number; end: number; words: Word[] };
export type Voice = { audio: string; total: number; engine: string; parts: TimedPart[] };
export type Style = { accent: string; badgeOffer: boolean; badgeTrending: boolean; badgeCta: boolean; endLogo: boolean; pace: "fast" | "normal"; story: StoryStyle; music: Music; sfx: boolean; aiLabel: boolean };
export type AdProject = { product: Product; clips: Clip[]; voice: Voice; style: Style; scenes: Scene[] };
export type PostKit = { caption: string; hashtags: string[] };

export const W = 1080, H = 1920, FPS = 30, TAIL = 0.6, END_CARD = 1.5;
/** length of one generated clip, and what it costs (Gemini API paid tier, Dec 2026) */
export const SCENE_SEC = 5, USD_PER_SEC = 0.07, USD_PER_IMAGE = 0.067, MAX_STORY = 4;
export const MIN_SEC = 25, MAX_SEC = 45;
