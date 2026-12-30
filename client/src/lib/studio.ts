import { API_BASE, setToken, authHeaders } from "./queryClient";

/** what the Amharic "ጻፍ" reader pulled from the source(s) */
export type AmRead = { full: boolean; feedOnly?: boolean; pulledWords: number; primaryWords: number; scriptWords: number; unverifiedRemoved: number; figuresMissing?: string[]; unitWarnings?: string[]; repairedLines?: number; verified?: { sources: number; errors: number; fixed: number; notes?: string[] }; notice: string; sources: { name: string; badge?: string; url: string; words: number; method: string; status: string; error?: string; role: string }[] };
export type Script = { title: string; hook: string; body: string[]; cta: string; altHooks?: string[]; speakers?: ("A" | "B")[]; ctaCustom?: boolean };
export type Segment = { text: string; start: number; end: number; kind: "hook" | "body" | "cta"; speaker?: "A" | "B";
  /** exact [start, end] of every written word (whitespace split of `text`), from the voice itself */
  words?: [number, number][] };
export type CheckItem = { rule: string; ok: boolean; note: string };
export type Check = {
  status: "green" | "yellow" | "red"; summary: string; items: CheckItem[];
  caption: string; hashtags: string[]; thumbnailText: string; replies: string[];
};
export type Brand = { name: string; tone: string; audience: string; banned: string; samples?: string };
export type Style = {
  fontSize: number; position: "low" | "mid"; lowerName: string; lowerRole: string; accent: string; showHookTitle: boolean;
  font?: string; textAnim?: "none" | "pop" | "karaoke"; transition?: "fade" | "slide" | "zoom" | "cut";
  // panel shows: name + title lower-third for each presenter (A uses lowerName; B falls back to lowerRole for old projects)
  nameB?: string; titleA?: string; titleB?: string;
  hookSecs?: number; // seconds the opening hook headline stays on screen (default 10)
  framing?: "wide" | "medium" | "close"; // studio framing: wide shows the whole set (sign, desk, cameras), close = tight on the anchor
};
export type PlatformPrediction = { platform: string; views: number; viewsLow?: number; viewsHigh?: number; retention: number; score: number; note?: string };
export type Prediction = { retention: number; hookHold: number; engagement: string; score: number; reasons: string[]; fixes: string[]; altTitles: string[]; bestTime: string; at?: string; views?: number; platforms?: PlatformPrediction[] };
export type Avatar = { skin: string; hair: string; shirt: string; style: "short" | "long" | "wrap" };
export type Music = { style: "none" | "calm" | "upbeat" | "news" | "custom"; volume: number; duck: boolean; url?: string; lyrics?: string; name?: string };
/** Translation of on-screen text into the "other" language (English when the main language is not English, otherwise Amharic). */
/** Source-video sound bite: plays full-screen WITH its own sound before segment `at` (segments.length = after the last one); narration pauses meanwhile. */
export type Clip = { at: number; url: string; start?: number; len?: number; name?: string; crop?: { x: number; y: number; w: number; h: number }; rot?: number; autoCrop?: boolean;
  /** "source" = news-source excerpt (default, unchanged); "host" = the journalist's own take; "guest" = a guest / expert —
   *  host and guest get a branded transition in and out and a name + role lower-third */
  kind?: "source" | "host" | "guest"; person?: string; role?: string };
/** host / guest cut-away (anchor hands over, then takes back) */
export const isPersonClip = (c?: Clip | null) => !!c && (c.kind === "host" || c.kind === "guest");
export type I18n = { to: "en" | "am"; segments: string[]; hook?: string; title?: string; ticker: string[] };
export type Approval = { approved: boolean; by: string; at: string; note: string; aiLabel: boolean };

import type { ViralSettings } from "@shared/viralPlan";
export type ProjectData = {
  /** Creative Viral Director (Amharic page): visual beats, map, pop-ups, SFX, poll, loop — optional, off when absent */
  viral?: ViralSettings;
  niche: string; topic: string; studio: "solo" | "news" | "panel"; seconds: number;
  script: Script | null; voice: string; audioUrl: string; duration: number;
  bgUrl: string; presenterUrl: string; segments: Segment[]; style: Style;
  check: Check | null; checkedText: string; approval: Approval; brand: Brand;
  // proposal features (all optional for backwards compatibility)
  language?: "am" | "ti" | "om" | "en";
  voiceB?: string; presenterBUrl?: string;
  sponsor?: Sponsor;              // paid ad: mid-roll commercial break and/or rotating sponsor card
  brollQueries?: string[];        // English stock-photo search words per line (from the one-click pack)
  ttsEngine?: "edge" | "gemini"; // "edge" (default) = free Microsoft Edge neural voices, no quota; "gemini" = Gemini TTS preview
  presenterMode?: "auto" | "real" | "photo" | "avatar" | "wave" | "none";
  anchorView?: AnchorView;        // "wave" photo cards · "scene" seated in the studio · "ai" Hedra talking-avatar video
  showBroll?: boolean;            // AI/stock B-roll pictures during playback (off = studio + anchors only)
  avatarVideos?: { A?: string; B?: string; key?: string }; // lip-synced talking-head MP4s for the current voice
  presenterVideoUrl?: string;     // creator's own camera take (video teleprompter) shown in the anchor slot
  stockA?: string; stockB?: string;          // photorealistic AI presenter ids (see PRESENTERS)
  desk?: string;                              // studio desk: news | podcast | cultural | office | none
  lighting?: string;                          // studio lighting preset (see LIGHTING)
  camera?: boolean;                           // multi-camera cuts (wide / close-up)
  smartCuts?: boolean;                        // TV-style cutaways every few seconds: key-fact cards / keyword lower-thirds (default on)
  fullMode?: boolean;                         // "Full / No-Cut": the long text is read in full, sentence by sentence (no AI shortening)
  fieldReport?: boolean;                      // Mizan Network: the contributor's own video fills the frame the whole time (no studio intro/outro, no picture cuts over it)
  tickerLabel?: string;                       // news ticker label, default "ሰበር ዜና"
  // TikTok Mizan
  category?: string;                          // news | sport | economic | political | tech | social
  newsSource?: { title: string; titleAm?: string; summary?: string; link: string; source: string; at: string; badge?: string; ingestedAt?: string; storyId?: string; others?: { source: string; badge: string; url: string; publishedAt: string }[]; read?: AmRead } | null;
  evidence?: { url: string; note?: string; desc?: string; caution?: string; mediaLabel?: import("@shared/viralPlan").MediaLabel; sourceType?: "auto" | "manual" }[]; // photos shown on the studio monitor (no label = original upload)
  overlay?: { logo?: boolean; brandText?: string; clock?: boolean; weather?: boolean; ticker?: boolean }; // broadcast branding
  tickerItems?: string[];                     // extra headlines for the scrolling ticker
  tickerMode?: "news" | "social" | "off";     // ticker: picked headlines / our channels / hidden (unset = news)
  tickerChannels?: string[];                  // "our channels" ticker: picked channel ids (shared/tickerChannels)
  backdrop?: string;                          // studio backdrop id, "ai" = generated bgUrl, "color" = solid colour
  bgColor?: string; bgTint?: number;          // backdrop colour / tint strength 0..1
  platforms?: string[];                       // multi-platform targets
  posted?: Record<string, { at: string; ref?: string; manual?: boolean }>;
  avatar?: Avatar; avatarB?: Avatar;
  bgVideoUrl?: string; kenBurns?: boolean; ownVoice?: boolean;
  broll?: string[]; logoUrl?: string; music?: Music;
  prediction?: Prediction | null;
  variantB?: string; activeVariant?: "A" | "B";
  schedule?: { at: string; platform: string };
  consentId?: number | null;
  review?: { by: string; comment: string; at: string } | null;
  thumbUrl?: string; template?: string;
  // on-screen language, logo size and studio intro animation
  textLang?: "main" | "other" | "both"; i18n?: I18n;
  logoScale?: number;
  clips?: Clip[];
  safeArea?: boolean; // keep captions/ticker above TikTok's caption + buttons (default on)
  intro?: { on?: boolean; text?: string; sub?: string };
  tickerLabelEn?: string;
};
export const LANGUAGES = [
  { id: "am", label: "አማርኛ" }, { id: "ti", label: "ትግርኛ" }, { id: "om", label: "Afaan Oromoo" }, { id: "en", label: "English" },
];
export const FONTS = [
  { id: "Noto Sans Ethiopic", label: "Noto Sans Ethiopic (ዘመናዊ)" },
  { id: "Noto Serif Ethiopic", label: "Noto Serif Ethiopic (ባህላዊ)" },
  { id: "Abyssinica SIL", label: "Abyssinica SIL (የመጽሐፍ)" },
  { id: "Menbere", label: "Menbere (ቀላል)" },
];
export const defaultAvatar: Avatar = { skin: "#8d5a3b", hair: "#1b1410", shirt: "#1F5C4A", style: "short" };
export const defaultAvatarB: Avatar = { skin: "#6e4429", hair: "#120c08", shirt: "#7a2f2a", style: "wrap" };

export type StockPresenter = { id: string; url: string; gender: "m" | "f"; label: string; name: string; fullName: string; title: string };
export const PRESENTERS: StockPresenter[] = [
  { id: "saba", url: "./presenters/saba.jpg", gender: "f", name: "ሳባ", fullName: "ሳባ ተስፋዬ", title: "ዋና የዜና አቅራቢ", label: "ሹሩባ · ቀይ ወይን ጠጅ ኮት" },
  { id: "meron", url: "./presenters/meron.jpg", gender: "f", name: "ሜሮን", fullName: "ሜሮን ታደሰ", title: "የዜና አቅራቢ", label: "ሞገዳማ ፀጉር · አረንጓዴ ኮት" },
  { id: "kalkidan", url: "./presenters/kalkidan.jpg", gender: "f", name: "ቃልኪዳን", fullName: "ቃልኪዳን በላይ", title: "የዜና አቅራቢ", label: "የተሰበሰበ ፀጉር · ጥቁር ሰማያዊ ኮት" },
  { id: "selam", url: "./presenters/selam.jpg", gender: "f", name: "ሰላም", fullName: "ሰላም ታደሰ", title: "የዜና አቅራቢ", label: "ሹሩባ · ጥቁር ኮት" },
  { id: "betelhem", url: "./presenters/betelhem.jpg", gender: "f", name: "ቤተልሔም", fullName: "ቤተልሔም ወይንሸት", title: "ዋና የዜና አቅራቢ", label: "ከርል ፀጉር · ቀይ ኮት" },
  { id: "rahel", url: "./presenters/rahel.jpg", gender: "f", name: "ራሔል", fullName: "ራሔል አበበ", title: "የውጭ ዜና አቅራቢ", label: "የተሰበሰበ ፀጉር · ሰማያዊ ኮት" },
  { id: "marta", url: "./presenters/marta.jpg", gender: "f", name: "ማርታ", fullName: "ማርታ ገብረመድኅን", title: "የኢኮኖሚና ቢዝነስ አቅራቢ", label: "ሹሩባ · ቢጫ ኮት ከጥለት ጋር" },
  { id: "nardos", url: "./presenters/nardos.jpg", gender: "f", name: "ናርዶስ", fullName: "ናርዶስ ብርሃኑ", title: "የስፖርትና መዝናኛ አቅራቢ", label: "ከርል ፀጉር · አረንጓዴ ኮት" },
  { id: "priya", url: "./presenters/priya.jpg", gender: "f", name: "ፕሪያ", fullName: "ፕሪያ ሻርማ", title: "የቴክኖሎጂ ዜና አቅራቢ", label: "ረጅም ፀጉር · ጥቁር ኮት" },
  { id: "dawit", url: "./presenters/dawit.jpg", gender: "m", name: "ዳዊት", fullName: "ዳዊት አለሙ", title: "ዋና የዜና አቅራቢ", label: "ሰማያዊ ሱፍና ክራቫት" },
  { id: "samuel", url: "./presenters/samuel.jpg", gender: "m", name: "ሳሙኤል", fullName: "ሳሙኤል ከበደ", title: "የፖለቲካ ተንታኝ እና አቅራቢ", label: "ኮትና ሰማያዊ ሸሚዝ" },
  { id: "arjun", url: "./presenters/arjun.jpg", gender: "m", name: "አርጁን", fullName: "አርጁን ፓቴል", title: "የዓለም አቀፍ ዜና አቅራቢ", label: "ግራጫ ሱፍና ክራቫት" },
];
// older presenter ids → the current anchors (saved projects keep working)
const RETIRED: Record<string, string> = { f1: "selam", f2: "betelhem", f3: "rahel", f4: "marta", f5: "nardos", f6: "priya", m1: "dawit", m2: "samuel", m3: "arjun", m4: "samuel", m5: "dawit" };
export const presenterId = (id?: string) => (id && RETIRED[id]) || id;
export const DEFAULT_A = "saba", DEFAULT_B = "dawit";
export const stockOf = (id?: string) => PRESENTERS.find((p) => p.id === presenterId(id));
/** How the anchors appear: fast photo cards with a voice wave, seated in the 3-D studio, or a real talking-avatar video. */
export type AnchorView = "wave" | "scene" | "ai";
export const anchorViewOf = (d: { anchorView?: AnchorView; studio?: string }): AnchorView => d.anchorView || (d.studio === "panel" ? "wave" : "scene");
/** Lower-third fields filled in when an anchor is picked (still editable afterwards). */
export function lowerThirdFor(d: any, k: "A" | "B", id: string) {
  const p = stockOf(id); if (!p) return {};
  const st = d.style || {};
  if (k === "B") return { style: { ...st, nameB: p.fullName, titleB: p.title } };
  return { style: d.studio === "panel" ? { ...st, lowerName: p.fullName, titleA: p.title } : { ...st, lowerName: p.fullName, lowerRole: p.title } };
}
/** Spoken full name of anchor A/B (typed name wins, else the stock anchor's full name). */
export function anchorFull(d: any, k: "A" | "B") {
  const typed = k === "A" ? d.style?.lowerName : d.style?.nameB;
  if (typed) return String(typed).trim();
  const own = k === "A" ? d.presenterUrl || d.presenterVideoUrl : d.presenterBUrl;
  return own ? "" : stockOf((k === "A" ? d.stockA : d.stockB) || (k === "A" ? DEFAULT_A : DEFAULT_B))?.fullName || "";
}
/** Mizan Media sign-off read by the anchor at the very end of every script. */
export const SIGN_TAIL = "ለተጨማሪ ትኩስና ሚዛናዊ ዜናዎች ሚዛን ሚዲያን ይከተሉ።";
export const signOff = (fullName: string) => (fullName ? `እኔ ${fullName} ነበርኩ፤ ${SIGN_TAIL}` : SIGN_TAIL);
// matches the current sign-off and the older "… ነበርኩ። … መከተል አይርሱ!" one, so old scripts are updated too
const SIGN_RE = /(እኔ\s+[^።፤]{1,60}?\s+ነበርኩ[።፤]\s*)?ለተጨማሪ ትኩስና ሚዛናዊ ዜናዎች ሚዛን ሚዲያን (?:መከተል አይርሱ!|ይከተሉ።)/;
/** The CTA with the current anchor's sign-off: replaces an earlier sign-off, or ends the creator's own CTA with it. */
export function ctaWithSignOff(cta: string, fullName: string, custom?: boolean) {
  const want = signOff(fullName);
  if (SIGN_RE.test(cta || "")) return cta.replace(SIGN_RE, want);
  if (!custom || !(cta || "").trim()) return want;
  return `${cta.trim()} ${want}`;
}
/** Who reads the CTA line (panel: the last speaker). */
export const ctaSpeaker = (s: { speakers?: ("A" | "B")[] } | null): "A" | "B" => (s?.speakers?.length ? (s.speakers[s.speakers.length - 1] === "B" ? "B" : "A") : "A");
/** On-screen name of anchor A/B: a typed name wins, else the chosen stock anchor's own name. */
export function anchorName(d: any, k: "A" | "B") {
  const typed = k === "A" ? d.style?.lowerName : d.style?.nameB ?? d.style?.lowerRole;
  if (typed) return String(typed);
  const own = k === "A" ? d.presenterUrl : d.presenterBUrl;
  if (!own) return stockOf((k === "A" ? d.stockA : d.stockB) || (k === "A" ? DEFAULT_A : DEFAULT_B))?.name || "";
  return k === "A" ? "አቅራቢ A" : "አቅራቢ B";
}
export const stockUrl = (id?: string) => stockOf(id)?.url || "";
export const isStock = (url?: string) => !!url && url.includes("presenters/");
export type Backdrop = { id: string; url: string; label: string; swatch: string; thumb?: string };
/** LOCKED studio asset: the 9:16 3D studio film, used exactly as delivered (1080×1920, looped, never cropped, blurred or re-encoded). */
export const STUDIO_VIDEO = { id: "mizan-studio-9x16", url: "./backdrops/mizan-studio-9x16.webm", poster: "./backdrops/mizan-studio-9x16-poster.jpg", w: 1080, h: 1920, dur: 44.482, fps: 479 / 44.482,
  /** seated anchor in this studio (720×1280 layout units): sits behind the film's own desk (top edge y=795), drawn 500 px
   *  tall (~58 % of the usual 860) so her head stays below the overhead ሚዛን ሚዲያ sign (ends y≈400) and clear of the side walls */
  seat: { deskY: 795, ph: 500 },
  /** presenters photographed with real arms and clasped hands: hair top at y=430 (clear of the sign), hands resting on
   *  the desk top (y≈798); the whole figure is drawn, nothing clipped */
  handsSeat: { headY: 430, handsY: 798 } };
export const isLockedStudio = (d: { backdrop?: string; studio: string; bgVideoUrl?: string }) => (d.backdrop ?? defaultBackdrop(d.studio)) === STUDIO_VIDEO.id && !d.bgVideoUrl;
export const BACKDROPS: Backdrop[] = [
  { id: STUDIO_VIDEO.id, url: STUDIO_VIDEO.url, thumb: STUDIO_VIDEO.poster, label: "ሚዛን ሚዲያ — 9:16 3D ስቱዲዮ (ቪዲዮ)", swatch: "#0c2a5c" },
  { id: "mizan-3d", url: "./backdrops/mizan-3d.jpg", label: "ሚዛን ሚዲያ — 3D ስቱዲዮ (አኒሜሽን ስክሪኖች)", swatch: "#0c2a5c" },
  { id: "mizan-live", url: "./backdrops/mizan-live.jpg", label: "ሚዛን ሚዲያ — ሁለት አቅራቢዎች (ቀጥታ)", swatch: "#d4a72c" },
  { id: "mizan-media", url: "./backdrops/mizan-media.jpg", label: "ሚዛን ሚዲያ ስቱዲዮ", swatch: "#e0b53a" },
  { id: "mizan-anchor-m", url: "./backdrops/mizan-anchor-m.jpg", label: "ሚዛን ሚዲያ ስቱዲዮ — በረከት (ወንድ አቅራቢ)", swatch: "#1e3a6b" },
  { id: "mizan-anchor-f", url: "./backdrops/mizan-anchor-f.jpg", label: "ሚዛን ሚዲያ ስቱዲዮ — ሊያ (ሴት አቅራቢ)", swatch: "#2a4fa8" },
  { id: "mizan-desk", url: "./backdrops/mizan-desk.jpg", label: "ሚዛን ሚዲያ — ወርቃማ ስቱዲዮ (አዲስ)", swatch: "#1d3f7a" },
  { id: "mizan-studio", url: "./backdrops/mizan-studio.jpg", label: "የቲክቶክ ሚዛን ስቱዲዮ (የቀድሞ)", swatch: "#c9a23a" },
  { id: "talk-green", url: "./backdrops/talk-green.jpg", label: "ኤመራልድ ቶክ-ሾው", swatch: "#14513f" },
  { id: "news-blue", url: "./backdrops/news-blue.jpg", label: "ሰማያዊ የዜና ስቱዲዮ", swatch: "#1b4f9c" },
  { id: "podcast-warm", url: "./backdrops/podcast-warm.jpg", label: "ሞቃት ፖድካስት", swatch: "#8a5a2b" },
  { id: "neon-purple", url: "./backdrops/neon-purple.jpg", label: "ኒዮን ቴክ", swatch: "#6b2fa3" },
  { id: "gold-luxury", url: "./backdrops/gold-luxury.jpg", label: "ወርቃማ ፕሪሚየም", swatch: "#a5812e" },
  { id: "bright-white", url: "./backdrops/bright-white.jpg", label: "ብሩህ ነጭ", swatch: "#dfe7e6" },
  { id: "cultural", url: "./backdrops/cultural.jpg", label: "ባህላዊ የኢትዮጵያ ስቱዲዮ", swatch: "#9a5b26" },
  { id: "office", url: "./backdrops/office.jpg", label: "ሚኒማሊስት ቢሮ", swatch: "#c9ccd0" },
];
export const BG_COLORS = ["#0f3d30", "#123a6b", "#5b1f1f", "#3d1f5b", "#6b4a12", "#111111", "#e8ece9", "#b3261e"];
export const defaultBackdrop = (studio: string) => (studio === "news" ? "mizan-studio-9x16" : studio === "panel" ? "mizan-live" : "");
/** The live Mizan Media studio with both anchors seated at the desk (used for two-anchor news and the intro/outro). */
export const LIVE_STUDIO_URL = "./backdrops/mizan-live.jpg";
/** LOCKED logo asset: the full circular master emblem (1:1, drawn whole — never cropped) */
export const MIZAN_LOGO_URL = "./brand/mizan-logo-master.webp";
/** Where the two seated anchors are in the live studio photo (fractions of width/height). */
export const LIVE_SEATS = { A: { x: 0.388, y: 0.36 }, B: { x: 0.6, y: 0.37 } };
/** Mizan Media studio photos with one anchor already seated at the desk (camera moves over the photo, no overlay presenter). */
export const PHOTO_DESKS: Record<string, { seat: { x: number; y: number }; name: string; title: string }> = {
  "mizan-anchor-m": { seat: { x: 0.627, y: 0.44 }, name: "በረከት ተስፋዬ", title: "የዜና አቅራቢ" },
  "mizan-anchor-f": { seat: { x: 0.502, y: 0.44 }, name: "ሊያ ኃይሌ", title: "የዜና አቅራቢ" },
};
/** Name/title shown for a photo-desk anchor: a name the creator typed wins; names auto-filled from the stock anchors do not apply to this face. */
export function photoDeskName(d: { style: any }, pd: { name: string; title: string }) {
  const typed = String(d.style?.lowerName || "").trim();
  const auto = !typed || PRESENTERS.some((p) => p.fullName === typed || p.name === typed);
  return { name: auto ? pd.name : typed, title: auto ? pd.title : String(d.style?.lowerRole || d.style?.titleA || "") };
}
export const backdropUrl = (d: { backdrop?: string; bgUrl: string; studio: string; anchorView?: AnchorView }) => {
  let id = d.backdrop ?? defaultBackdrop(d.studio);
  // the live two-anchor photo already has people in it: behind our own anchor cards use the empty studio instead
  if (id === "mizan-live" && anchorViewOf(d) !== "scene") id = "mizan-media";
  if (!id || id === "ai") return d.bgUrl;
  if (id === "color") return "";
  return BACKDROPS.find((b) => b.id === id)?.url || d.bgUrl;
};
export const DESKS = [
  { id: "news", label: "የዜና ጠረጴዛ" },
  { id: "podcast", label: "የፖድካስት ጠረጴዛ" },
  { id: "cultural", label: "ባህላዊ ጠረጴዛ" },
  { id: "office", label: "የቢሮ ጠረጴዛ" },
  { id: "none", label: "ጠረጴዛ የለም" },
];
export const deskOf = (d: { desk?: string; studio: string; backdrop?: string }) =>
  d.desk || (["mizan-3d", "mizan-studio", "mizan-media", "mizan-live", "mizan-anchor-m", "mizan-anchor-f"].includes(d.backdrop ?? defaultBackdrop(d.studio)) ? "none" : d.backdrop === "cultural" ? "cultural" : d.backdrop === "office" ? "office" : d.studio === "panel" ? "podcast" : d.studio === "news" ? "news" : "office");
export const MIZAN_CATEGORIES = [
  { id: "news", label: "ዜና", en: "News", color: "#b3261e" },
  { id: "sport", label: "ስፖርት", en: "Sport", color: "#1f8a4c" },
  { id: "economic", label: "ኢኮኖሚ", en: "Economic", color: "#a5812e" },
  { id: "political", label: "ፖለቲካ", en: "Political", color: "#1b4f9c" },
  { id: "tech", label: "ቴክኖሎጂ", en: "Tech", color: "#6b2fa3" },
  { id: "social", label: "ማህበራዊ", en: "Social", color: "#c2185b" },
];
export const catOf = (id?: string) => MIZAN_CATEGORIES.find((c) => c.id === id);
/** Broadcast overlay defaults: on for news and panel shows. */
export const overlayOf = (d: { overlay?: ProjectData["overlay"]; studio: string }) => {
  const on = d.studio !== "solo";
  return { logo: d.overlay?.logo ?? true, brandText: !d.overlay?.brandText || /^tiktok mizan$/i.test(d.overlay.brandText.trim()) ? "Mizan Media" : d.overlay.brandText, clock: d.overlay?.clock ?? on, weather: d.overlay?.weather ?? d.studio === "news", ticker: d.overlay?.ticker ?? d.studio === "news" };
};
/** Which languages are shown on screen: "main" = the video's own language, "other" = its translation, "both". */
export const langShow = (d: { language?: string; textLang?: string }) => {
  const tl = d.textLang || "main", en = d.language === "en";
  return { am: tl === "both" || (tl === "main" ? !en : en), en: tl === "both" || (tl === "main" ? en : !en) };
};
/** A fixed label in the shown language(s), e.g. bi(d, "ሰበር ዜና", "BREAKING NEWS"). */
export const bi = (d: { language?: string; textLang?: string }, am: string, en: string) => {
  const s = langShow(d);
  return s.am && s.en ? `${am} · ${en}` : s.en ? en : am;
};
export const i18nOk = (d: { i18n?: I18n; segments: any[] }) => !!d.i18n && Array.isArray(d.i18n.segments) && d.i18n.segments.length === d.segments.length;
/** Pieces of a text to show: [main], [translation] or [main, translation]. Falls back to main when no translation exists. */
const ETH = /[\u1200-\u139f\u2d80-\u2ddf\uab00-\uab2f]/g;
const ethShare = (x: string) => { const l = x.replace(/[\s\d!-\/:-@[-`{-~\u1360-\u1368\u00ab\u00bb\u2013-\u201d\u2026]/g, ""); return l.length ? (l.match(ETH) || []).length / l.length : 0; };
/** The translation only if it really is one: not a copy of the main text and written in the target script
 *  (projects translated earlier may hold Amharic echoed back as "English", which showed every line twice). */
export function realOther(d: { i18n?: I18n }, main: string, other?: string): string {
  const o = (other || "").trim();
  if (!o || o === main.trim()) return "";
  const to = d.i18n?.to;
  if (to === "en" && ethShare(o) >= 0.1) return "";
  if (to === "am" && ethShare(o) <= 0.5) return "";
  return o;
}
/** On-screen headlines never start (or end) with a source tag — "BBC:-", "VOA:", "Reuters -", "ዋዜማ:-", "(ቢቢሲ)" …
 *  The source is named in the spoken report only. */
const SOURCE_NAMES = "BBC|BBC News|BBC Amharic|VOA|VOA Amharic|Reuters|AP|AFP|Al Jazeera|Aljazeera|CNN|DW|Deutsche Welle|ESAT|EBC|EBS|FBC|Fana|ENA|Addis Standard|The Reporter|Reporter|Wazema|Borkena|Tikvah|Ethiopia Insight|Capital|Bloomberg|Xinhua|Sky News|France 24|Anadolu|ቢቢሲ|ቢቢሲ አማርኛ|ቪኦኤ|የአሜሪካ ድምፅ|ሮይተርስ|አሶሼትድ ፕሬስ|ኤኤፍፒ|አልጀዚራ|አል ጀዚራ|ሲኤንኤን|ዶቼ ቬለ|ዶይቼ ቬለ|ኢሳት|ኢቢሲ|ኢቢኤስ|ፋና|ፋና ብሮድካስቲንግ|ኢዜአ|አዲስ ስታንዳርድ|ሪፖርተር|ዋዜማ|ቲክቫህ|ቦርከና|ካፒታል";
const SRC_HEAD = new RegExp(`^\\s*[\\[(«"“]?\\s*(?:${SOURCE_NAMES})\\s*[\\])»"”]?\\s*(?::\\s*[-–—]*|[-–—|•]+|።)\\s*`, "i");
const SRC_BRACKET = new RegExp(`^\\s*[\\[(]\\s*(?:${SOURCE_NAMES})\\s*[\\])]\\s*`, "i");
const SRC_TAIL = new RegExp(`\\s*(?:[-–—|•]\\s*|\\(\\s*|\\[\\s*)(?:${SOURCE_NAMES})\\s*[)\\]]?\\s*$`, "i");
export function stripSource(text: string): string {
  let t = String(text || "");
  for (let k = 0; k < 2; k++) t = t.replace(SRC_HEAD, "").replace(SRC_BRACKET, "");
  // any short lead-in tag ending in a colon — "የኢትዮጵያ:- ", "ሰበር: ", "BBC፡-", "ዜና፦ " (ASCII, full-width or Ethiopic colon)
  for (let k = 0; k < 2; k++) t = t.replace(/^\s*[^\s:：፡፦።]{1,24}(?:\s+[^\s:：፡፦።]{1,24}){0,2}\s*[:：፡፦]+(?!\d)\s*[-–—]*\s*(?=\S)/, "");
  return t.replace(SRC_TAIL, "").trim();
}
export function textPieces(d: { textLang?: string; i18n?: I18n }, main: string, other?: string): string[] {
  const tl = d.textLang || "main", o = realOther(d, main, other);
  if (tl === "main" || !o) return [main];
  return tl === "other" ? [o] : [main, o];
}
export const INTRO_DUR = 2.3;
/** Seconds of full, uncropped studio shown at the very start and the very end of a video. */
export const STUDIO_HOLD = 2;
export type Sponsor = {
  on?: boolean; url?: string; isVideo?: boolean; name?: string;
  text?: string; textEn?: string;  // short ad line (Amharic) + optional English line
  midroll?: boolean; secs?: number; at?: number; // commercial break: 3-5 s, around 15 s in
  banner?: boolean;                // rotating sponsor card above the ticker
};
/** The ad only runs when it has something to show. */
export const sponsorOf = (d: { sponsor?: Sponsor }): Sponsor | null => {
  const sp = d.sponsor;
  return sp && sp.on && (sp.url || (sp.text || "").trim() || (sp.name || "").trim()) ? sp : null;
};
const SHOT_KINDS = ["wide", "ots", "full", "anchor"] as const;
const SHOT_LENS = [6, 5, 7, 6];
export type ShotKind = (typeof SHOT_KINDS)[number];
/** Camera plan for the main part of the broadcast: wide studio -> anchor with news screen -> full-frame picture -> anchor, 5-7 s each. */
export function shotCycle(u: number): { i: number; kind: ShotKind; start: number; end: number } | null {
  if (!(u >= 0)) return null;
  let s = 0;
  for (let i = 0; i < 5000; i++) { const L = SHOT_LENS[i % 4]; if (u < s + L) return { i, kind: SHOT_KINDS[i % 4], start: s, end: s + L }; s += L; }
  return null;
}
/** How long the opening hook headline stays on screen over the studio (seconds), like TV news openers. */
export const hookSecsOf = (d: { style: { hookSecs?: number; showHookTitle?: boolean }; script?: { hook?: string } | null }) =>
  d.style.showHookTitle && d.script?.hook ? Math.max(3, Math.min(20, d.style.hookSecs ?? 10)) : 0;
export const introOf = (d: { intro?: ProjectData["intro"]; studio: string; overlay?: ProjectData["overlay"] }) => ({
  on: d.intro?.on ?? d.studio !== "solo",
  text: d.intro?.text || overlayOf(d).brandText,
  sub: d.intro?.sub ?? (d.studio === "news" ? "የዜና ስቱዲዮ" : d.studio === "panel" ? "የውይይት መድረክ" : ""),
});
export const ALL_PLATFORMS = ["TikTok", "YouTube Shorts", "Instagram Reels", "Facebook Reels"];
export const platformsOf = (d: { platforms?: string[] }) => (d.platforms && d.platforms.length ? d.platforms : ALL_PLATFORMS);

export const defaultBrand: Brand = { name: "", tone: "ተግባቢና ቀላል", audience: "ኢትዮጵያውያን ወጣቶች", banned: "" };

export const emptyProject = (): ProjectData => ({
  niche: "", topic: "", studio: "solo", seconds: 45, script: null, voice: "kore", audioUrl: "", duration: 0,
  bgUrl: "", presenterUrl: "", segments: [],
  style: { fontSize: 46, position: "low", lowerName: "", lowerRole: "", accent: "#E0B53A", showHookTitle: true },
  check: null, checkedText: "", approval: { approved: false, by: "", at: "", note: "", aiLabel: true },
  brand: { ...defaultBrand },
});

export const media = (u: string) => (u && u.startsWith("/api/") ? `${API_BASE}${u}` : u);
/** Canvas-safe URL: bundled stock assets are loaded via the API (CORS) so recording works on the deployed site. */
export const canvasUrl = (u: string) => {
  const m = u && u.match(/^\.?\/?(presenters|backdrops|studio)\/([\w.-]+)$/);
  return m ? `${API_BASE}/api/assets/${m[1]}/${m[2]}` : media(u);
};

export function scriptText(s: Script | null) {
  if (!s) return "";
  return [stripSource(s.hook || ""), ...s.body, s.cta].filter(Boolean).join(" ");
}

/** Distribute segment times proportional to character length across the audio duration. */
export function buildSegments(s: Script, duration: number): Segment[] {
  const parts = scriptParts(s);
  const total = parts.reduce((a, p) => a + p.text.length, 0) || 1;
  const d = duration > 0 ? duration : Math.max(10, total / 9);
  let t = 0;
  return parts.map((p) => {
    const len = (p.text.length / total) * d;
    const seg: Segment = { text: p.text, kind: p.kind, start: +t.toFixed(2), end: +(t + len).toFixed(2), ...(p.speaker ? { speaker: p.speaker } : {}) };
    t += len;
    return seg;
  });
}

/** Transparent rule-based hook score (Phase 1 heuristic, not an ML prediction). */
export function scoreHook(hook: string, seconds: number, hasSubs: boolean) {
  const reasons: { ok: boolean; text: string }[] = [];
  const words = hook.trim().split(/\s+/).filter(Boolean).length;
  let score = 40;
  if (words > 0 && words <= 9) { score += 15; reasons.push({ ok: true, text: `Hook አጭር ነው (${words} ቃላት)` }); }
  else reasons.push({ ok: false, text: `Hook ረጅም ነው (${words} ቃላት) — ከ9 ቃላት በታች አሳጥር` });
  if (/[?？፧]/.test(hook)) { score += 12; reasons.push({ ok: true, text: "በጥያቄ ይጀምራል" }); }
  else reasons.push({ ok: false, text: "ጥያቄ ወይም ድፍረት ያለው አረፍተ ነገር ጨምር" });
  if (/[0-9፩-፼]|!/.test(hook)) { score += 8; reasons.push({ ok: true, text: "ቁጥር ወይም ጠንካራ አጽንኦት አለው" }); }
  if (/(እናንተ|አንተ|አንቺ|ታውቃላችሁ|ታውቃለህ|ታውቂያለሽ|ልንገራችሁ|ስንት)/.test(hook)) { score += 10; reasons.push({ ok: true, text: "ተመልካቹን በቀጥታ ያናግራል" }); }
  if (seconds <= 60) { score += 8; reasons.push({ ok: true, text: `ርዝመቱ ለShort ተስማሚ ነው (${seconds} ሰ.)` }); }
  else reasons.push({ ok: false, text: "ከ60 ሰከንድ በላይ — ለTikTok መቆያ ሊቀንስ ይችላል" });
  if (hasSubs) { score += 7; reasons.push({ ok: true, text: "የአማርኛ ንዑስ-ርዕስ አለው" }); }
  return { score: Math.min(100, score), reasons };
}

export async function postJSON<T = any>(url: string, body: any): Promise<T> {
  const r = await fetch(`${API_BASE}${url}`, { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders() }, body: JSON.stringify(body) });
  if (!r.ok) {
    let msg = r.statusText, j: any = {};
    try { j = await r.json(); msg = j.message || msg; } catch {}
    const e: any = new Error(r.status === 429 && !j.quota ? "በጣም ብዙ ጥያቄ በአንድ ጊዜ ተልኳል፤ ትንሽ ቆይተህ እንደገና ሞክር።" : msg);
    e.status = r.status; e.retryAfter = Number(j.retryAfter) || 0;
    throw e;
  }
  return r.json();
}
/** postJSON with a small client cache and one automatic, friendly retry when the free quota is briefly busy. */
export async function postCached<T = any>(url: string, body: any, opts: { ttlMs?: number; onWait?: (sec: number) => void } = {}): Promise<T> {
  const key = `pc:${url}:${JSON.stringify(body)}`.slice(0, 2000);
  try { const c = JSON.parse(localStorage.getItem(key) || "null"); if (c && Date.now() - c.at < (opts.ttlMs ?? 6 * 3600 * 1000)) return c.v as T; } catch { /* no storage */ }
  let v: T;
  try { v = await postJSON<T>(url, body); }
  catch (e: any) {
    if (e?.status !== 429 || !(e.retryAfter > 0 && e.retryAfter <= 40)) throw e;
    opts.onWait?.(e.retryAfter);
    await new Promise((r) => setTimeout(r, e.retryAfter * 1000 + 500));
    v = await postJSON<T>(url, body);
  }
  try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), v })); } catch { /* full */ }
  return v;
}

/** Free Edge neural voices. The value stays a Gemini voice id of the same gender, so switching engines keeps the choice. */
export const EDGE_VOICES = [
  { id: "kore", label: "መቅደስ — ሴት (am-ET-Mekdes, ነጻ)" },
  { id: "charon", label: "አምሃ — ወንድ (am-ET-Ameha, ነጻ)" },
];
const FEMALE = new Set(["kore", "aoede", "leda", "zephyr", "callirrhoe", "autonoe", "despina", "erinome", "laomedeia", "achernar", "gacrux", "pulcherrima", "sulafat", "vindemiatrix"]);
export const edgeVoiceId = (v?: string) => (!v || FEMALE.has(v) ? "kore" : "charon");
export const VOICES = [
  { id: "kore", label: "ኮሬ — ሴት፣ ጠንካራ" },
  { id: "aoede", label: "አዮዴ — ሴት፣ ለስላሳ" },
  { id: "leda", label: "ሌዳ — ሴት፣ ወጣት" },
  { id: "charon", label: "ካሮን — ወንድ፣ የዜና ቃና" },
  { id: "puck", label: "ፑክ — ወንድ፣ ደስተኛ" },
  { id: "fenrir", label: "ፌንሪር — ወንድ፣ ጉልበት ያለው" },
];


/** Repairs projects saved with bad numbers (e.g. Infinity audio duration stored as null). */
export function sanitizeProject<T extends { duration: any; segments: any[]; script: any }>(d: T): T {
  const dur = Number(d.duration);
  const duration = Number.isFinite(dur) && dur > 0 ? dur : 0;
  const segs = Array.isArray(d.segments) ? d.segments : [];
  const broken = segs.some((g) => !Number.isFinite(Number(g?.start)) || !Number.isFinite(Number(g?.end)) || g?.start === null || g?.end === null);
  const segments = broken && d.script ? buildSegments(d.script, duration) : segs;
  // once: news projects on the older Mizan studio photo move to the 3D studio with the animated walls
  const x: any = d;
  // once: news projects on an older Mizan studio picture move to the locked 9:16 3D studio film
  if (!x.studio9x16 && (x.studio ?? "news") === "news" && ["mizan-media", "mizan-desk", "mizan-3d"].includes(x.backdrop)) return { ...d, duration, segments, backdrop: STUDIO_VIDEO.id, studio3d: true, studio9x16: true };
  return { ...d, duration, segments, ...(x.studio === "news" || x.studio === undefined ? { studio3d: true, studio9x16: true } : {}) };
}

/** Ordered script lines with kind and (for panel) speaker. */
export function scriptParts(s: Script): { text: string; kind: Segment["kind"]; speaker?: "A" | "B" }[] {
  const raw = [
    { text: stripSource(s.hook || ""), kind: "hook" as const }, ...s.body.map((t) => ({ text: t, kind: "body" as const })), { text: s.cta, kind: "cta" as const },
  ];
  const sp = s.speakers && s.speakers.length ? s.speakers : undefined;
  return raw.map((p, i) => ({ ...p, ...(sp ? { speaker: (sp[i] === "B" ? "B" : "A") as "A" | "B" } : {}) })).filter((p) => p.text && p.text.trim());
}
/** Segments from exact per-line timings (panel per-line TTS). */
export function segmentsFromTimings(s: Script, timings: { start: number; end: number }[]): Segment[] {
  return scriptParts(s).map((p, i) => ({ text: p.text, kind: p.kind, start: timings[i]?.start ?? 0, end: timings[i]?.end ?? 0, ...(p.speaker ? { speaker: p.speaker } : {}) }));
}
/** Session token kept in memory only (sandbox blocks storage APIs). */
export { setToken, authHeaders };
export async function api<T = any>(method: string, url: string, body?: any, extra: Record<string, string> = {}): Promise<T> {
  const r = await fetch(`${API_BASE}${url}`, { method, headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...authHeaders(), ...extra }, body: body !== undefined ? JSON.stringify(body) : undefined });
  if (!r.ok) { let m = r.statusText; try { m = (await r.json()).message; } catch {} throw new Error(m); }
  return r.json();
}
/** Simple ridge regression (closed form) for the personal performance model. */
export function ridgeFit(X: number[][], y: number[], lambda = 1) {
  const n = X[0]?.length || 0;
  const A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => X.reduce((a, r) => a + r[i] * r[j], 0) + (i === j && i > 0 ? lambda : 0)));
  const b = Array.from({ length: n }, (_, i) => X.reduce((a, r, k) => a + r[i] * y[k], 0));
  // Gaussian elimination
  for (let i = 0; i < n; i++) {
    let p = i; for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    const d = A[i][i] || 1e-9;
    for (let k = i + 1; k < n; k++) { const f = A[k][i] / d; for (let j = i; j < n; j++) A[k][j] -= f * A[i][j]; b[k] -= f * b[i]; }
  }
  const w = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let j = i + 1; j < n; j++) s -= A[i][j] * w[j]; w[i] = s / (A[i][i] || 1e-9); }
  return w;
}

export type Metric = { id: number; project_id: number | null; title: string; variant: string; platform: string; posted_at: string; views: number | null; retention: number | null; likes: number | null; shares: number | null; comments: number | null; features: string; created_at: string };
export type Me = { id: number; name: string; role: "creator" | "reviewer" | "approver" | "admin" } | null;
export const ROLES: Record<string, string> = { creator: "ፈጣሪ (Creator)", reviewer: "ገምጋሚ (Reviewer)", approver: "አጽዳቂ (Approver)", admin: "አስተዳዳሪ (Admin)" };
export const PLATFORMS = ["TikTok", "YouTube Shorts", "Instagram Reels", "Facebook Reels"];
export const UPLOAD_LINKS: Record<string, string> = {
  TikTok: "https://www.tiktok.com/upload",
  "YouTube Shorts": "https://studio.youtube.com",
  "Instagram Reels": "https://www.instagram.com",
  "Facebook Reels": "https://www.facebook.com/reels/create",
};

/** Feature vector recorded with each metric and used by the personal model. */
export function featuresOf(d: ProjectData, hookScore: number) {
  return {
    hook: hookScore / 100, len: (d.duration || d.seconds) / 60,
    news: d.studio === "news" ? 1 : 0, panel: d.studio === "panel" ? 1 : 0,
    broll: (d.broll || []).filter(Boolean).length ? 1 : 0, music: d.music && d.music.style !== "none" ? 1 : 0,
    video: d.bgVideoUrl ? 1 : 0, ownVoice: d.ownVoice ? 1 : 0,
  };
}
const FKEYS = ["hook", "len", "news", "panel", "broll", "music", "video", "ownVoice"] as const;
export function personalModel(metrics: Metric[], current: Record<string, number>) {
  const rows = metrics.filter((m) => Number.isFinite(Number(m.views)) && m.features);
  if (rows.length < 5) return { ready: false as const, n: rows.length };
  const X = rows.map((m) => { let f: any = {}; try { f = JSON.parse(m.features); } catch {} return [1, ...FKEYS.map((k) => Number(f[k]) || 0)]; });
  const y = rows.map((m) => Math.log1p(Number(m.views)));
  const w = ridgeFit(X, y, 1);
  const pred = (x: number[]) => x.reduce((a, v, i) => a + v * w[i], 0);
  const mean = y.reduce((a, b) => a + b, 0) / y.length;
  const ssTot = y.reduce((a, b) => a + (b - mean) ** 2, 0) || 1;
  const ssRes = X.reduce((a, x, i) => a + (y[i] - pred(x)) ** 2, 0);
  const cur = [1, ...FKEYS.map((k) => Number(current[k]) || 0)];
  const effects = FKEYS.map((k, i) => ({ k, w: w[i + 1] })).sort((a, b) => Math.abs(b.w) - Math.abs(a.w));
  return { ready: true as const, n: rows.length, r2: 1 - ssRes / ssTot, views: Math.round(Math.expm1(pred(cur))), effects };
}
export const FEATURE_LABELS: Record<string, string> = { hook: "የHook ጥንካሬ", len: "ርዝመት", news: "የዜና ስቱዲዮ", panel: "የውይይት ስቱዲዮ", broll: "B-roll ምስሎች", music: "የጀርባ ሙዚቃ", video: "የቪዲዮ ዳራ", ownVoice: "የራስ ድምጽ" };

/** The key phrase of a sentence for a fact card: the words around the first number, else its opening words. */
/** The key-fact card text: the WHOLE sentence being spoken (from the voice's word times), else the sentence with the
 *  first number, else the first sentence — never a cut-off fragment and never the paragraph twice. */
export function keyFact(seg: { text: string; words?: [number, number][] } | undefined, t?: number): string {
  const text = String(seg?.text || "").replace(/[“”"«»]/g, "").trim();
  const sents = text.split(/(?<=[።?!፧])\s+/).filter(Boolean);
  if (sents.length <= 1) return text;
  if (seg?.words && t != null && seg.words.length === text.split(/\s+/).filter(Boolean).length) {
    let wi = seg.words.findIndex((w, i) => t < (seg.words![i + 1]?.[0] ?? Infinity)); if (wi < 0) wi = 0;
    let c = 0; for (const s of sents) { c += s.split(/\s+/).filter(Boolean).length; if (wi < c) return s; }
  }
  return sents.find((s) => /\d|[፩-፼]/.test(s)) || sents[0];
}
export function keyPhrase(text: string): string {
  const w = String(text || "").replace(/[“”"«»()]/g, "").split(/\s+/).filter(Boolean);
  if (!w.length) return "";
  const n = w.findIndex((x) => /\d|[፩-፼]/.test(x));
  const pick = n >= 0 ? w.slice(Math.max(0, n - 2), n + 5) : w.slice(0, 7);
  let out = pick.join(" ").replace(/[።፣፤,;:.!?]+$/, "");
  if (out.length > 60) out = out.slice(0, 58).replace(/\s+\S*$/, "") + "…";
  return out;
}

const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec";
/** Smart auto-clean for Full Mode: drops reference / byline / date / source lines and the sources block, never story text. */
export function cleanNewsText(text: string): string[] {
  const out: string[] = [];
  for (let raw of String(text || "").replace(/\r/g, "").split(/\n/)) {
    let x = raw.trim();
    if (/^[-—_=~·•*]{3,}$/.test(x)) break;                                               // "————" starts the sources block
    if (/^(ምንጮች|ምንጭ|Sources?|Source)\s*[:፡፦]/i.test(x) && x.length < 40) break;
    x = x.replace(/^\[(ዜና|NEWS|ሰበር ዜና|BREAKING)\]\s*/i, "");                              // handoff tag
    if (!x) continue;
    if (/\bMZN-\d{4}-\d+/.test(x) && x.length < 120) continue;                            // Mizan Network reference line
    if (/^(✓\s*)?MZ[0-9A-Z]{4,7}$/.test(x)) continue;                                      // bare MZ ID
    if (new RegExp(`^(?:(?:${MONTHS})\\.? \\d{1,2},? \\d{4}|\\d{1,2} (?:${MONTHS}) \\d{4}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}/\\d{2,4})$`, "i").test(x)) continue; // bare English dates
    if (/^(Source|Sources|Photo|Credit|By|Via|Read more|Reported|Primary|Verified by)\s*[:፡፦-]/i.test(x) && x.length < 120) continue;
    if (/^(ፎቶ|ምስል|ምንጭ|ዘጋቢ|ያረጋገጠው|የተዘገበበት|ዋና ምንጭ|ቦታ)\s*[:፡፦-]+/.test(x) && x.length < 90) continue;   // photo credit / byline lines
    if (/^(https?:\/\/|www\.)\S+$/.test(x) || /^#\S+(\s+#\S+)*$/.test(x)) continue;     // bare links / hashtag lines
    out.push(x);
  }
  return out;
}

/** The story's primary source for the Heal Patrol rule 14: a trailing "(Outlet)" attribution, a "Source:/ምንጭ:" line,
 *  "X እንደዘገበው", or — for a Mizan Network story — Mizan Network itself. Empty when none is named. */
export function detectSource(text: string): string {
  const t = String(text || "");
  const paren = Array.from(t.matchAll(/\(([^()]{2,40})\)\s*[።.]?\s*$/gm)).pop();
  if (paren && !/\d{3,}|ፎቶ|ምስል|photo/i.test(paren[1])) return paren[1].trim();
  const line = /^(?:ዋና ምንጭ|ምንጭ|Primary|Source)\s*[:፡፦]\s*([^—\-\n]{2,60})/im.exec(t);
  if (line) return line[1].trim();
  const rep = /([ሀ-᎟A-Za-z][^\s።፣]{1,20}(?:\s[^\s።፣]{1,20}){0,2})\s+እንደዘገበው/.exec(t);
  if (rep) return rep[1].trim();
  return /\bMZN-\d{4}-\d+/.test(t) ? "ሚዛን ኔትወርክ" : "";
}

/** "Full / No-Cut" mode: the pasted text becomes the script word for word — first sentence is the hook, every other
 *  sentence its own line (long ones split at ፣ / ፤), nothing summarised or dropped. */
export function fullScript(text: string, cta: string): Script {
  const out: string[] = [];
  const cut = (x: string) => {
    if (x.length <= 190) { out.push(x); return; }
    const mid = x.length / 2; let best = -1;
    for (const m of Array.from(x.matchAll(/[፣፤,;]\s*/g))) if (best < 0 || Math.abs((m.index ?? 0) - mid) < Math.abs(best - mid)) best = (m.index ?? 0) + m[0].length;
    if (best < 25 || best > x.length - 25) { const sp = x.lastIndexOf(" ", mid); best = sp > 25 ? sp + 1 : Math.floor(mid); }
    cut(x.slice(0, best).trim()); cut(x.slice(best).trim());
  };
  const paras = cleanNewsText(text);
  // the real headline: the first short line without a full stop (else the first sentence)
  const head = paras.find((x) => x.length <= 140 && !/[።?!]\s*$/.test(x) && x.split(/\s+/).length >= 2);
  const title = (head || paras[0] || "").replace(/[።.!?]+$/, "").slice(0, 120);
  // every line break ends a sentence too (a headline line has no ።), then each paragraph is split into its sentences
  paras.forEach((pa) => pa.replace(/\s+/g, " ").split(/(?<=[።?!፧])\s*|(?<=[^\u1200-\u137F.]\.)\s+(?=\S)/).map((x) => x.trim()).filter((x) => x.length > 1).forEach(cut));
  // no repeated sentences (pasted text sometimes holds a paragraph twice) and a single ። at the end
  const seenS = new Set<string>();
  for (let i = 0; i < out.length; i++) {
    out[i] = out[i].replace(/(?:\s*።){2,}/g, "።").replace(/\s{2,}/g, " ").trim();
    const k = out[i].replace(/[\s።፣፤.,!?"“”«»]/g, "");
    if (k && seenS.has(k)) { out.splice(i, 1); i--; } else seenS.add(k);
  }
  // a bare attribution like "(ኢትዮጵያ ኢንሳይደር)" stays with the sentence before it
  for (let i = out.length - 1; i > 0; i--) if (/^\([^)]{1,60}\)[።.]?$/.test(out[i])) { out[i - 1] = `${out[i - 1]} ${out[i]}`; out.splice(i, 1); }
  const [hook, ...body] = out.length ? out : [title];
  return { title: title || hook.slice(0, 80), hook, body: body.length ? body : [hook], cta, ctaCustom: true };
}
/** Rough reading time of a script at a calm news pace (seconds). */
export function readSecs(s: Script): number {
  const words = [s.hook, ...s.body, s.cta].join(" ").split(/\s+/).filter(Boolean).length;
  return Math.round(words / 1.9 + (s.body.length + 2) * 0.45);
}
