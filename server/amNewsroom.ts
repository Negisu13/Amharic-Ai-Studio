// Amharic page ONLY — Ethiopia-only live newsroom.
// Isolated from the English newsroom (server/newsroom.ts): own sources, own memory store, own table (am_news), own SSE stream.
// Routes: GET /api/amharic/news · GET /api/amharic/stream (SSE) · GET /api/amharic/sources
import type { Express, Request, Response } from "express";
import crypto from "node:crypto";
import pg from "pg";
import { geminiEnabled, geminiJSON } from "./gemini";

// ======================================================================= groups & badges
export type Group = "gov" | "uni" | "religious" | "institution" | "media";
const BADGE: Record<string, string> = {
  gov: "✅ ኦፊሴላዊ መንግስት", uni: "🎓 ዩኒቨርሲቲ", church: "✝️ የሃይማኖት ተቋም", mosque: "🕌 የሃይማኖት ተቋም", religious: "✝️/🕌 የሃይማኖት ተቋም",
  institution: "🏢 ሀገራዊ ተቋም", press: "📰 ሚዲያ", intl: "🌍 ሚዲያ", tv: "📺 ሚዲያ",
};
type Pub = { name: string; group: Group; badge: string; domestic: boolean };
// Verified Ethiopia-focused publishers (by domain). Anything outside this list is dropped.
const PUBS: Record<string, Pub> = {
  "pmo.gov.et": { name: "የጠቅላይ ሚኒስትር ጽሕፈት ቤት (PMO)", group: "gov", badge: BADGE.gov, domestic: true },
  "gcs.gov.et": { name: "የመንግስት ኮሙኒኬሽን አገልግሎት (GCS)", group: "gov", badge: BADGE.gov, domestic: true },
  "mfa.gov.et": { name: "የውጭ ጉዳይ ሚኒስቴር (MoFA)", group: "gov", badge: BADGE.gov, domestic: true },
  "mofa.gov.et": { name: "የውጭ ጉዳይ ሚኒስቴር (MoFA)", group: "gov", badge: BADGE.gov, domestic: true },
  "mofed.gov.et": { name: "የገንዘብ ሚኒስቴር (MoF)", group: "gov", badge: BADGE.gov, domestic: true },
  "mof.gov.et": { name: "የገንዘብ ሚኒስቴር (MoF)", group: "gov", badge: BADGE.gov, domestic: true },
  "nbe.gov.et": { name: "የኢትዮጵያ ብሔራዊ ባንክ (NBE)", group: "gov", badge: BADGE.gov, domestic: true },
  "moe.gov.et": { name: "የትምህርት ሚኒስቴር (MoE)", group: "gov", badge: BADGE.gov, domestic: true },
  "moh.gov.et": { name: "የጤና ሚኒስቴር (MoH)", group: "gov", badge: BADGE.gov, domestic: true },
  "mint.gov.et": { name: "የኢኖቬሽንና ቴክኖሎጂ ሚኒስቴር (MInT)", group: "gov", badge: BADGE.gov, domestic: true },
  "ena.et": { name: "የኢትዮጵያ ዜና አገልግሎት (ENA)", group: "gov", badge: BADGE.gov, domestic: true },
  "aau.edu.et": { name: "አዲስ አበባ ዩኒቨርሲቲ", group: "uni", badge: BADGE.uni, domestic: true },
  "bdu.edu.et": { name: "ባሕር ዳር ዩኒቨርሲቲ", group: "uni", badge: BADGE.uni, domestic: true },
  "ju.edu.et": { name: "ጅማ ዩኒቨርሲቲ", group: "uni", badge: BADGE.uni, domestic: true },
  "hu.edu.et": { name: "ሀዋሳ ዩኒቨርሲቲ", group: "uni", badge: BADGE.uni, domestic: true },
  "mu.edu.et": { name: "መቐለ ዩኒቨርሲቲ", group: "uni", badge: BADGE.uni, domestic: true },
  "uog.edu.et": { name: "ጎንደር ዩኒቨርሲቲ", group: "uni", badge: BADGE.uni, domestic: true },
  "eotc.org.et": { name: "የኢትዮጵያ ኦርቶዶክስ ተዋሕዶ ቤተ ክርስቲያን", group: "religious", badge: BADGE.church, domestic: true },
  "ethiopianorthodox.org": { name: "የኢትዮጵያ ኦርቶዶክስ ተዋሕዶ ቤተ ክርስቲያን", group: "religious", badge: BADGE.church, domestic: true },
  "eiasc.org": { name: "የኢትዮጵያ እስልምና ጉዳዮች ጠቅላይ ምክር ቤት (መጅሊስ)", group: "religious", badge: BADGE.mosque, domestic: true },
  "ecfe.org": { name: "የኢትዮጵያ ወንጌላውያን አብያተ ክርስቲያናት ካውንስል", group: "religious", badge: BADGE.church, domestic: true },
  "ecs.org.et": { name: "የኢትዮጵያ ካቶሊክ ቤተ ክርስቲያን", group: "religious", badge: BADGE.church, domestic: true },
  "irce.org.et": { name: "የኢትዮጵያ የሃይማኖቶች ጉባኤ (IRCE)", group: "religious", badge: BADGE.religious, domestic: true },
  "ethiopianairlines.com": { name: "የኢትዮጵያ አየር መንገድ", group: "institution", badge: BADGE.institution, domestic: true },
  "ethiotelecom.et": { name: "ኢትዮ ቴሌኮም", group: "institution", badge: BADGE.institution, domestic: true },
  "ess.gov.et": { name: "የኢትዮጵያ ስታቲስቲክስ አገልግሎት", group: "institution", badge: BADGE.institution, domestic: true },
  "statsethiopia.gov.et": { name: "የኢትዮጵያ ስታቲስቲክስ አገልግሎት", group: "institution", badge: BADGE.institution, domestic: true },
  "eep.com.et": { name: "የኢትዮጵያ ኤሌክትሪክ ኃይል", group: "institution", badge: BADGE.institution, domestic: true },
  "combanketh.et": { name: "የኢትዮጵያ ንግድ ባንክ", group: "institution", badge: BADGE.institution, domestic: true },
  "bbc.com": { name: "BBC አማርኛ", group: "media", badge: BADGE.intl, domestic: false },
  "bbc.co.uk": { name: "BBC አማርኛ", group: "media", badge: BADGE.intl, domestic: false },
  "amharic.voanews.com": { name: "VOA አማርኛ", group: "media", badge: BADGE.intl, domestic: false },
  "dw.com": { name: "DW አማርኛ", group: "media", badge: BADGE.intl, domestic: false },
  "ethiopiainsider.com": { name: "ኢትዮጵያ ኢንሳይደር", group: "media", badge: BADGE.press, domestic: true },
  "thereporterethiopia.com": { name: "ሪፖርተር (The Reporter)", group: "media", badge: BADGE.press, domestic: true },
  "wazemaradio.com": { name: "ዋዜማ ራዲዮ", group: "media", badge: BADGE.press, domestic: true },
  "addisstandard.com": { name: "Addis Standard", group: "media", badge: BADGE.press, domestic: true },
  "capitalethiopia.com": { name: "Capital Ethiopia", group: "media", badge: BADGE.press, domestic: true },
  "ebc.et": { name: "EBC (ኢቢሲ)", group: "media", badge: BADGE.tv, domestic: true },
  "fanabc.com": { name: "ፋና (FBC)", group: "media", badge: BADGE.tv, domestic: true },
  "fanamc.com": { name: "ፋና (FBC)", group: "media", badge: BADGE.tv, domestic: true },
};
const hostOf = (u: string) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };
const pubOf = (host: string): (Pub & { key: string }) | null => {
  const k = Object.keys(PUBS).find((d) => host === d || host.endsWith("." + d)); return k ? { ...PUBS[k], key: k } : null;
};
// BBC/DW also publish other languages: only their Amharic sections count
const sectionOk = (key: string, url: string) => key === "bbc.com" || key === "bbc.co.uk" ? /\/amharic\b/.test(url) : key === "dw.com" ? /\/am(\/|$)/.test(url) : true;

// ======================================================================= feeds
type Src = { id: string; url: string; every: number; gn?: boolean };
const GN = (q: string) => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}+when:3d&hl=en-US&gl=US&ceid=US:en`;
const SITE = (...d: string[]) => d.map((x) => `site:${x}`).join(" OR ");
const SOURCES: Src[] = [
  // direct feeds (fast)
  { id: "bbc-am", url: "https://feeds.bbci.co.uk/amharic/rss.xml", every: 60 },
  { id: "insider", url: "https://ethiopiainsider.com/feed/", every: 60 },
  { id: "reporter", url: "https://www.thereporterethiopia.com/feed/", every: 90 },
  { id: "wazema", url: "https://wazemaradio.com/feed/", every: 90 },
  { id: "addis-standard", url: "https://addisstandard.com/feed/", every: 90 },
  { id: "capital", url: "https://www.capitalethiopia.com/feed/", every: 120 },
  { id: "fbc", url: "https://www.fanabc.com/feed/", every: 60 },
  // Google News, restricted to verified domains (official sites rarely publish RSS)
  { id: "gn-gov-1", url: GN(SITE("pmo.gov.et", "mfa.gov.et", "mofa.gov.et", "mofed.gov.et", "nbe.gov.et")), every: 300, gn: true },
  { id: "gn-gov-2", url: GN(SITE("moe.gov.et", "moh.gov.et", "mint.gov.et", "gcs.gov.et", "ena.et")), every: 300, gn: true },
  { id: "gn-uni", url: GN(SITE("aau.edu.et", "bdu.edu.et", "ju.edu.et", "hu.edu.et", "mu.edu.et", "uog.edu.et")), every: 600, gn: true },
  { id: "gn-inst", url: GN(SITE("ethiopianairlines.com", "ethiotelecom.et", "ess.gov.et", "eep.com.et", "combanketh.et")), every: 600, gn: true },
  { id: "gn-media-1", url: GN(SITE("amharic.voanews.com", "dw.com/am", "ebc.et", "fanabc.com")), every: 240, gn: true },
  { id: "gn-media-2", url: GN(SITE("addisstandard.com", "thereporterethiopia.com", "capitalethiopia.com", "wazemaradio.com")), every: 300, gn: true },
  { id: "gn-religion", url: GN(`Ethiopia (Orthodox Church OR Mejlis OR "Islamic Affairs" OR Evangelical OR Catholic OR "Inter-Religious Council")`), every: 600, gn: true },
];

// ======================================================================= parsing (copied, not shared, to keep the page isolated)
const unxml = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/<\/li>\s*(?=<li[\s>])/gi, " • ").replace(/<\/(p|h\d|div)>\s*(?=<(p|ul|ol|div|h\d)[\s>])/gi, " • ").replace(/<\/?(ul|ol)[^>]*>/gi, " ")
  .replace(/<(script|style|figure|blockquote)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/gi, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&amp;/g, "&").replace(/\s+/g, " ").replace(/\s*\[…\]\s*$|\s*\[\.\.\.\]\s*$/, "…").replace(/\s*(The post .* appeared first on .*)$/i, "")
  .replace(/(\s•\s*)+$/, "").replace(/^(\s*•\s)+/, "").replace(/(\s•){2,}\s/g, " • ").trim();
const tagText = (x: string, t: string) => unxml(unxml((x.match(new RegExp(`<${t}(?:\\s[^>]*)?>([\\s\\S]*?)</${t}>`, "i")) || [])[1] || ""));
const attr = (x: string, t: string, a: string) => { const m = x.match(new RegExp(`<${t}\\b([^>]*)/?>`, "i")); const v = m?.[1].match(new RegExp(`${a}\\s*=\\s*["']([^"']+)["']`, "i")); return v ? v[1].replace(/&amp;/g, "&") : ""; };
type Parsed = { title: string; link: string; summary: string; published: string; outlet: string; outletUrl: string; content: string };
function parseFeed(xml: string): Parsed[] {
  return Array.from(xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)).slice(0, 50).map((m) => {
    const x = m[2];
    const link = tagText(x, "link") || attr(x, "link", "href") || (/isPermaLink\s*=\s*["']true/i.test(x) ? tagText(x, "guid") : "");
    return {
      title: tagText(x, "title"), link: link.trim(),
      summary: (tagText(x, "description") || tagText(x, "summary") || tagText(x, "content:encoded")).slice(0, 700),
      published: tagText(x, "pubDate") || tagText(x, "published") || tagText(x, "updated") || tagText(x, "dc:date"),
      outlet: tagText(x, "source"), outletUrl: attr(x, "source", "url"),
      content: tagText(x, "content:encoded").slice(0, 20_000), // full article body when the feed carries it (WordPress sites)
    };
  });
}
const TRACK = /^(utm_|fbclid|gclid|mc_cid|mc_eid|ref$|ref_src|mibextid|at_medium|at_campaign|ocid|traffic_source)/i;
function canonical(u: string) {
  try {
    const x = new URL(u.trim()); x.hash = ""; x.hostname = x.hostname.toLowerCase().replace(/^www\./, "");
    for (const k of Array.from(x.searchParams.keys())) if (TRACK.test(k)) x.searchParams.delete(k);
    let s = x.toString(); if (s.endsWith("/") && x.pathname !== "/") s = s.slice(0, -1); return s.replace(/^http:/, "https:");
  } catch { return ""; }
}

// ======================================================================= Ethiopia filter + categories
const ET_RX = /ኢትዮጵያ|ኢትዮጲያ|አዲስ አበባ|አማራ|ኦሮሚያ|ትግራይ|አፋር|ሶማሌ ክልል|ሲዳማ|ጋምቤላ|ቤኒሻንጉል|ሐረሪ|ሀረሪ|ድሬዳዋ|ድሬ ዳዋ|ደቡብ ኢትዮጵያ|ማዕከላዊ ኢትዮጵያ|ደቡብ ምዕራብ|ባሕር ዳር|ባህር ዳር|መቐለ|መቀሌ|ጎንደር|ሀዋሳ|ሐዋሳ|ጅማ|አዳማ|ደሴ|ፋኖ|ብልጽግና|ህወሓት|ሕወሓት|ዐቢይ|አብይ|ታላቁ የኢትዮጵያ ህዳሴ|ህዳሴ ግድብ|\bEthiopia|\bEthiopian|Addis Ababa|Amhara|Oromia|Tigray|\bAfar\b|Sidama|Gambella|Benishangul|Harari|Dire Dawa|Bahir Dar|Mekelle|Gondar|Hawassa|Jimma|Adama|\bFano\b|\bTPLF\b|Prosperity Party|Abiy|\bGERD\b|\bbirr\b/i;
const TOPIC: Record<string, RegExp> = {
  economy: /ኢኮኖሚ|ብሔራዊ ባንክ|ባንክ|ዶላር|ምንዛሪ|የውጭ ምንዛሬ|ንግድ|ኢንቨስት|ገበያ|የዋጋ ንረት|ዋጋ|ግብር|ታክስ|በጀት|ብድር|አይ ኤም ኤፍ|ዓለም ባንክ|የዓለም ባንክ|ወጪ ንግድ|ኤክስፖርት|ቢዝነስ|ፋብሪካ|ኢንዱስትሪ|ነዳጅ|\beconom|\bbank|\bbirr\b|inflation|invest|\btrade\b|budget|\btax|\bIMF\b|World Bank|export|business|market|\bloan|\bdebt|fuel|industr|forex|currency/i,
  security: /ሰላም|ጸጥታ|ፀጥታ|ግጭት|ጦርነት|ውጊያ|ጥቃት|ታጣቂ|መከላከያ|ሰራዊት|ፖሊስ|ድሮን|ተገደሉ|ተገደለ|የተኩስ|እገታ|ታገቱ|የሰዓት እላፊ|ሰልፍ|የሰላም ስምምነት|ሽብር|\bsecurity|\bpeace\b|conflict|\bclash|attack|militar|\barmy\b|police|drone|militia|insurgen|ceasefire|killed|\bwar\b|abduct|curfew|terror/i,
  society: /ትምህርት|ተማሪ|ፈተና|ጤና|ሆስፒታል|ስደተኛ|ተፈናቃ|ሰብአዊ|ረሃብ|ድርቅ|የምግብ እጥረት|ውሃ|ሴቶች|ሕፃናት|ህጻናት|ማህበራዊ|ማኅበራዊ|ወረርሽኝ|በሽታ|ኮሌራ|ወባ|ጎርፍ|የመሬት መንሸራተት|የመሬት መንቀጥቀጥ|education|school|student|\bexam|health|hospital|refugee|displaced|humanitarian|famine|drought|\bfood\b|women|children|disease|cholera|malaria|flood|landslide|earthquake/i,
  tech: /ቴክኖሎጂ|ዲጂታል|ኢንተርኔት|ቴሌኮም|ሳይበር|ሞባይል|ፈጠራ|ሳተላይት|ሰው ሰራሽ አስተውሎት|ቴሌብር|ስታርትአፕ|ሶፍትዌር|technolog|digital|internet|telecom|cyber|mobile|startup|innovat|satellite|fintech|telebirr|M-Pesa|\bAI\b|artificial intelligence|software/i,
  sports: /ስፖርት|እግር ኳስ|አትሌቲክስ|አትሌት|ሩጫ|ማራቶን|ዋልያ|ፕሪሚየር ሊግ|ኦሊምፒክ|ኦሎምፒክ|ሻምፒዮና|ፌዴሬሽን|\bsport|football|athlet|marathon|olympic|premier league|\bWalia\b|championship|half marathon|world record/i,
  culture: /ባህል|ኪነ ጥበብ|ኪነጥበብ|ሙዚቃ|ፊልም|ቴአትር|ቲያትር|ቅርስ|በዓል|ገና|ጥምቀት|መስቀል|ኢሬቻ|አሸንዳ|ቱሪዝም|ስነ ጽሑፍ|ሥነ ጽሑፍ|መጽሐፍ|አርቲስት|ድምፃዊ|ድምጻዊ|\bcultur|music|\bfilm|heritage|festival|Timket|Timkat|Meskel|Irreecha|tourism|\bart\b|artist|literature|\bbook\b/i,
};
const GROUP_HINT: Record<string, RegExp> = {
  ministries: /\bPM\b|ሚኒስቴር|ሚኒስትር|ጽሕፈት ቤት|ጽህፈት ቤት|ብሔራዊ ባንክ|ኮሙኒኬሽን አገልግሎት|ፓርላማ|ምክር ቤት|ministry|minister|prime minister|national bank of ethiopia|parliament|government communication/i,
  universities: /ዩኒቨርሲቲ|ዩኒቨርስቲ|ከፍተኛ ትምህርት|university|universities|higher education/i,
  religious: /ቤተ ክርስቲያን|ቤተክርስቲያን|ኦርቶዶክስ|ፓትርያርክ|ሲኖዶስ|መጅሊስ|እስልምና ጉዳዮች|ሙስሊም|መስጊድ|ወንጌላውያን|ካቶሊክ|የሃይማኖት|ሃይማኖቶች ጉባኤ|ጳጳስ|orthodox|church|patriarch|synod|mejlis|islamic affairs|muslim|mosque|evangelical|catholic|religious|inter-religious|archbishop|bishop/i,
  institutions: /አየር መንገድ|ኢትዮ ቴሌኮም|ኢትዮቴሌኮም|ስታቲስቲክስ|ኤሌክትሪክ ኃይል|ንግድ ባንክ|ethiopian airlines|ethio telecom|statistics service|ethiopian electric|commercial bank of ethiopia/i,
};
const G2TAB: Record<Group, string> = { gov: "ministries", uni: "universities", religious: "religious", institution: "institutions", media: "media" };
export const AM_CATS = ["all", "ministries", "universities", "religious", "institutions", "media", "economy", "security", "society", "tech", "sports", "culture"] as const;
function classify(group: Group, title: string, summary: string, key = ""): string[] {
  const set = new Set<string>([key === "ena.et" ? "media" : G2TAB[group]]), head = `${title} ${summary.slice(0, 260)}`;
  for (const [k, rx] of Object.entries(GROUP_HINT)) if (rx.test(title)) set.add(k);
  for (const [k, rx] of Object.entries(TOPIC)) if (rx.test(k === "sports" || k === "culture" ? title : head)) set.add(k);
  if (set.has("sports")) set.delete("security");
  return AM_CATS.filter((c) => set.has(c));
}
const JUNK = /^(vacanc|job |tender|ጨረታ|የስራ ማስታወቂያ|ክፍት የሥራ|ክፍት የስራ)|\b(vacancy|vacancies|tender notice|call for (applications|proposals)|invitation to bid|invitation for bids?|bid security)\b|^(home|homepage|news|ዜና|introduction)$|^browsing\b|\bdspace\b|reviewer account|help ?& ?support|reporting system|^\s*[-–|]|english news\s*[–-]|broadcasting corporation$|^(the )?(effects?|assessment|determinants|impacts?|factors|evaluation|analysis) (of|on)\b|\bin the case of\b|\b(thesis|dissertation)\b/i;
// world news carried by Ethiopian outlets (kept only when Ethiopia is in the headline)
const FOREIGN_RX = /ukrain|russia|gaza|israel|\biran\b|\bg20\b|\bg7\b|un chief|guterres|trump|putin|\bchina\b|europe|global (weekly )?roundup|ዩክሬን|ሩሲያ|ጋዛ|እስራኤል|ኢራን|ትራምፕ|ፑቲን|ቻይና|አውሮፓ/i;
const ETHIOPIC = /[\u1200-\u137F]/;
const EN_STOP = /\b(the|of|and|for|with|from|says?|after|over|is|are|was|has|its|on|by|amid|into|new)\b/gi;
/** Amharic or English only (ENA and others also publish Afaan Oromo, Somali, Afar, Tigrinya in Latin script). */
function languageOk(title: string) {
  if (ETHIOPIC.test(title)) return title.split(/\s+/).length >= 3;
  const words = title.split(/\s+/).filter(Boolean); if (words.length < 5) return false;
  const doubled = words.filter((w) => /(aa|ee|ii|oo|uu)|[a-z]'[a-z]/i.test(w)).length / words.length;
  const stops = (title.match(EN_STOP) || []).length;
  return !(doubled >= 0.25 && stops < 2);
}
function accept(title: string, summary: string, pub: Pub) {
  if (!title || title.length < 8 || JUNK.test(title) || JUNK.test(summary.slice(0, 200)) || !languageOk(title)) return false;
  const et = ET_RX.test(`${title} ${pub.domestic ? "" : summary}`);
  if (!pub.domestic) return et;                    // BBC/VOA/DW Amharic: must be about Ethiopia
  return et || !FOREIGN_RX.test(title);            // Ethiopian outlets: drop clearly foreign stories
}

// ======================================================================= store
export type AmItem = {
  id: string; title: string; summary: string; url: string; source: string; sourceKey: string; group: Group; badge: string;
  categories: string[]; publishedAt: string; ingestedAt: string; tokens: string[];
  /** Amharic title for an English headline (translated once on the server, stored) */
  titleAm?: string;
  others: { source: string; badge: string; url: string; publishedAt: string }[];
};
const KEEP_H = 72, MAX = 1500;
const items: AmItem[] = []; // newest first
const byUrl = new Map<string, AmItem>();
const tokensOf = (t: string) => Array.from(new Set(t.toLowerCase().replace(/[።፣፤፥፦፧፨፡"“”‘’'«»()\[\]:;,.!?|–—-]/g, " ").split(/\s+/).filter((w) => w.length > 2)));
const sim = (a: string[], b: string[]) => { if (!a.length || !b.length) return 0; const B = new Set(b); let n = 0; for (const w of a) if (B.has(w)) n++; return n / (a.length + b.length - n); };
// full RSS article text (memory only, capped) — the writer uses it when the page itself cannot be read
const rssFull = new Map<string, string>();
function prune() {
  const cut = Date.now() - KEEP_H * 3600e3;
  while (items.length && (items.length > MAX || +new Date(items[items.length - 1].publishedAt) < cut)) { const x = items.pop()!; byUrl.delete(x.url); rssFull.delete(x.id); }
}
/** for the "ጻፍ" writer (server/amWrite.ts) */
export const amStory = (id: string) => items.find((x) => x.id === id) || null;
export const amRssText = (id: string) => rssFull.get(id) || "";
export function amRelated(x: AmItem, limit = 3): AmItem[] {
  const t = +new Date(x.publishedAt);
  return items.filter((y) => y.id !== x.id && y.sourceKey !== x.sourceKey && Math.abs(+new Date(y.publishedAt) - t) < 48 * 3600e3 && sim(y.tokens, x.tokens) >= 0.3)
    .sort((a, b) => sim(b.tokens, x.tokens) - sim(a.tokens, x.tokens)).slice(0, limit);
}
export { PUBS, pubOf, hostOf };
function insertSorted(x: AmItem) {
  const t = +new Date(x.publishedAt); let i = 0; while (i < items.length && +new Date(items[i].publishedAt) > t) i++; items.splice(i, 0, x); byUrl.set(x.url, x);
}

// ---------- optional persistence (Railway Postgres) so a redeploy does not empty the feed
const DB_URL = process.env.DATABASE_URL || "";
let pool: pg.Pool | null = null;
if (DB_URL) {
  try {
    const u = new URL(DB_URL), local = ["localhost", "127.0.0.1"].includes(u.hostname) || u.hostname.endsWith(".railway.internal"); u.searchParams.delete("sslmode");
    pool = new pg.Pool({ connectionString: u.toString(), max: 2, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000, ssl: local ? undefined : { rejectUnauthorized: false } });
    pool.on("error", (e) => console.error("[am-news] postgres:", e.message));
  } catch { pool = null; }
}
const SCHEMA = `CREATE TABLE IF NOT EXISTS am_news (
  id TEXT PRIMARY KEY, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL, source_key TEXT NOT NULL, grp TEXT NOT NULL, badge TEXT NOT NULL, categories TEXT[] NOT NULL DEFAULT '{}',
  published_at TIMESTAMPTZ NOT NULL, ingested_at TIMESTAMPTZ NOT NULL DEFAULT now(), others JSONB NOT NULL DEFAULT '[]'
); CREATE INDEX IF NOT EXISTS am_news_pub ON am_news (published_at DESC);
ALTER TABLE am_news ADD COLUMN IF NOT EXISTS title_am TEXT;`;
async function loadStored() {
  if (!pool) return;
  try {
    await pool.query(SCHEMA);
    await pool.query("DELETE FROM am_news WHERE published_at < now() - interval '72 hours'");
    const r = await pool.query("SELECT * FROM am_news ORDER BY published_at DESC LIMIT $1", [MAX]);
    let dropped = 0;
    for (const x of r.rows) {
      if (byUrl.has(x.url)) continue;
      const pub = PUBS[x.source_key];
      if (!pub || !accept(x.title, x.summary, pub)) { dropped++; void pool.query("DELETE FROM am_news WHERE id=$1", [x.id]).catch(() => {}); continue; }
      const it: AmItem = { id: x.id, title: x.title, summary: x.summary, url: x.url, source: x.source, sourceKey: x.source_key, group: x.grp, badge: x.badge,
        categories: classify(x.grp, x.title, x.summary, x.source_key), publishedAt: new Date(x.published_at).toISOString(), ingestedAt: new Date(x.ingested_at).toISOString(), tokens: tokensOf(x.title), others: x.others || [], ...(x.title_am ? { titleAm: x.title_am } : {}) };
      items.push(it); byUrl.set(it.url, it);
    }
    console.log(`[am-news] loaded ${items.length} stored stories, dropped ${dropped}`);
  } catch (e: any) { console.error("[am-news] load:", e.message); }
}
const save = (x: AmItem) => pool?.query(`INSERT INTO am_news (id,url,title,summary,source,source_key,grp,badge,categories,published_at,ingested_at,others) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
  ON CONFLICT (id) DO UPDATE SET others=EXCLUDED.others, categories=EXCLUDED.categories`,
  [x.id, x.url, x.title, x.summary, x.source, x.sourceKey, x.group, x.badge, x.categories, x.publishedAt, x.ingestedAt, JSON.stringify(x.others)]).catch(() => {});

const saveAm = (x: AmItem) => pool?.query("UPDATE am_news SET title_am=$2 WHERE id=$1", [x.id, x.titleAm || null]).catch(() => {});

// ======================================================================= SSE
const clients = new Set<Response>();
function broadcast(event: string, data: unknown) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const r of Array.from(clients)) { try { r.write(msg); } catch { clients.delete(r); } }
}
const view = (x: AmItem) => { const { tokens, ...rest } = x; return { ...rest, verifiedBy: 1 + new Set(x.others.map((o) => o.source)).size }; };

function ingest(src: Src, list: Parsed[]): number {
  let added = 0; const now = Date.now();
  for (const p of list) {
    let title = p.title.replace(/\s+/g, " ").trim();
    if (!title) continue;
    let url = canonical(p.link); if (!url) continue;
    // which publisher? Google News carries the real outlet in <source url>; direct feeds use the article host
    const host = src.gn ? hostOf(p.outletUrl || "") : hostOf(url);
    const pub = pubOf(host); if (!pub) continue;
    if (!src.gn && !sectionOk(pub.key, url)) continue;
    if (src.gn) title = title.replace(/\s[-–|]\s[^-–|]{2,60}$/, "").trim(); // drop " - Outlet" suffix
    let summary = src.gn ? "" : p.summary.replace(/\s+/g, " ").trim();
    if (summary && summary.toLowerCase().startsWith(title.toLowerCase().slice(0, 40))) summary = summary.slice(title.length).trim();
    if (!accept(title, summary, pub)) continue; // Ethiopia-only, Amharic/English, real news
    const pubT = +new Date(p.published); const at = isNaN(pubT) ? now : Math.min(pubT, now);
    if (now - at > KEEP_H * 3600e3) continue;
    if (byUrl.has(url)) continue;
    const tokens = tokensOf(title);
    // same story from another publisher → attach as corroboration instead of a duplicate card
    const twin = items.find((x) => x.sourceKey !== pub.key && Math.abs(+new Date(x.publishedAt) - at) < 18 * 3600e3 && sim(x.tokens, tokens) >= 0.5);
    if (twin) {
      if (!twin.others.some((o) => o.url === url)) { twin.others.push({ source: pub.name, badge: pub.badge, url, publishedAt: new Date(at).toISOString() }); void save(twin); broadcast("update", view(twin)); }
      byUrl.set(url, twin); continue;
    }
    if (items.some((x) => x.sourceKey === pub.key && sim(x.tokens, tokens) >= 0.8)) continue; // same outlet, re-titled
    const it: AmItem = { id: crypto.createHash("sha1").update(url).digest("hex").slice(0, 16), title, summary: summary.slice(0, 600), url, source: pub.name, sourceKey: pub.key,
      group: pub.group, badge: pub.badge, categories: classify(pub.group, title, summary, pub.key), publishedAt: new Date(at).toISOString(), ingestedAt: new Date(now).toISOString(), tokens, others: [] };
    insertSorted(it); void save(it); added++;
    if (p.content && p.content.length > summary.length + 200) rssFull.set(it.id, p.content.slice(0, 12_000));
    broadcast("story", view(it)); // pushed to every open phone immediately
  }
  if (added) prune();
  return added;
}

// ---------- Amharic titles for English headlines (ENA, EBC, Capital, AAU …): translated ONCE on the server, in batches,
// stored with the story (Postgres when present) — a page refresh never calls Gemini. Capped per day; pauses on quota errors.
const ETH_ALL = /[\u1200-\u137F]/g;
const ethShare = (s: string) => { const l = s.replace(/[\s\d!-\/:-@[-`{-~\u1360-\u1368\u00ab\u00bb\u2013-\u201d\u2026]/g, ""); return l.length ? (l.match(ETH_ALL) || []).length / l.length : 0; };
const needsAm = (x: AmItem) => !x.titleAm && !ETHIOPIC.test(x.title);
const TR_BATCH = 25, TR_EVERY = 90_000, TR_DAY = 80;
const TR_SYS = "You translate Ethiopian news headlines from English into Amharic (ፊደል). Write each as a short, natural Amharic news headline, faithful to the English: keep every name, place, number, date and organisation correct (well-known Ethiopian names in their usual Amharic spelling), add nothing, drop nothing important, no source names, no quotes around it. Return JSON only: {\"t\":[{\"i\":<index>,\"am\":\"<Amharic headline>\"}]}";
let trBusy = false, trPauseUntil = 0, trDay = "", trCalls = 0;
async function translateTitles() {
  if (trBusy || Date.now() < trPauseUntil || !geminiEnabled()) return;
  const day = new Date().toISOString().slice(0, 10); if (day !== trDay) { trDay = day; trCalls = 0; }
  if (trCalls >= TR_DAY) return;
  const cut = Date.now() - 24 * 3600e3;
  const todo = items.filter((x) => needsAm(x) && +new Date(x.publishedAt) >= cut).slice(0, TR_BATCH);
  if (!todo.length) return;
  trBusy = true; trCalls++;
  try {
    const j = await geminiJSON(TR_SYS, JSON.stringify(todo.map((x, i) => ({ i, en: x.title }))), { maxTokens: 6000, timeoutMs: 60_000 });
    const arr: any[] = Array.isArray(j) ? j : Array.isArray(j?.t) ? j.t : [];
    let n = 0;
    for (const r of arr) {
      const x = todo[Number(r?.i)], am = String(r?.am || "").replace(/\s+/g, " ").trim();
      if (!x || !am || am.length > 240 || ethShare(am) < 0.5) continue;
      x.titleAm = am; void saveAm(x); broadcast("update", view(x)); n++;
    }
    if (!n) trPauseUntil = Date.now() + 10 * 60_000;
  } catch (e: any) {
    const m = String(e?.message || e);
    trPauseUntil = Date.now() + (/429|quota|prepay|RESOURCE_EXHAUSTED/i.test(m) ? 30 : 10) * 60_000;
    console.warn("[am-news] translate:", m.slice(0, 160));
  } finally { trBusy = false; }
}

// ======================================================================= polling
type St = { next: number; fails: number; running: boolean; etag?: string; lm?: string; ok?: string; err?: string; items: number; added: number };
const state = new Map<string, St>(SOURCES.map((s, i) => [s.id, { next: Date.now() + i * 1500, fails: 0, running: false, items: 0, added: 0 }]));
const UA = "Mozilla/5.0 (compatible; MizanMediaAmharic/1.0; +https://mmizanmedia.com)";
let gnNext = 0, lastChecked = 0;
async function poll(src: Src) {
  const st = state.get(src.id)!; if (st.running) return; st.running = true;
  try {
    if (src.gn) { const at = Math.max(Date.now(), gnNext); gnNext = at + 6000; if (at > Date.now()) await new Promise((r) => setTimeout(r, at - Date.now())); }
    const h: Record<string, string> = { "User-Agent": UA, Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5" };
    if (st.etag) h["If-None-Match"] = st.etag; if (st.lm) h["If-Modified-Since"] = st.lm;
    const r = await fetch(src.url, { headers: h, signal: AbortSignal.timeout(12_000), redirect: "follow" });
    if (r.status !== 304) {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const xml = (await r.text()).slice(0, 3_000_000);
      st.etag = r.headers.get("etag") || undefined; st.lm = r.headers.get("last-modified") || undefined;
      if (!/<(rss|feed|rdf:RDF)\b/i.test(xml)) throw new Error("not a feed");
      const list = parseFeed(xml); st.items = list.length; st.added = ingest(src, list);
    }
    st.fails = 0; st.ok = new Date().toISOString(); st.err = undefined;
  } catch (e: any) { st.fails++; st.err = String(e?.message || e).slice(0, 160); }
  finally {
    const wait = st.fails ? Math.min(3600, src.every * 2 ** Math.min(st.fails, 5)) : src.every;
    st.next = Date.now() + wait * 1000 * (0.9 + Math.random() * 0.2); st.running = false; lastChecked = Date.now();
    broadcast("status", { lastChecked: new Date(lastChecked).toISOString() });
  }
}
let started = false;
function start() {
  if (started) return; started = true;
  void loadStored().then(() => {
    setInterval(() => { const now = Date.now(); for (const s of SOURCES) { const st = state.get(s.id)!; if (!st.running && st.next <= now) void poll(s); } }, 1000).unref();
    setInterval(prune, 10 * 60_000).unref();
    setTimeout(() => void translateTitles(), 20_000).unref();
    setInterval(() => void translateTitles(), TR_EVERY).unref();
  });
}

// ======================================================================= routes
export function registerAmNewsroom(app: Express) {
  start();
  app.get("/api/amharic/news", (req: Request, res: Response) => {
    const cat = String(req.query.cat || "all"), view24 = String(req.query.view || "live");
    const cut24 = Date.now() - 24 * 3600e3;
    const pool0 = items.filter((x) => view24 === "history" ? +new Date(x.publishedAt) < cut24 : +new Date(x.publishedAt) >= cut24);
    const list = (cat === "all" ? pool0 : pool0.filter((x) => x.categories.includes(cat))).slice(0, 150).map(view);
    const counts = { live: items.filter((x) => +new Date(x.publishedAt) >= cut24).length, history: items.filter((x) => +new Date(x.publishedAt) < cut24).length };
    res.setHeader("Cache-Control", "no-store");
    res.json({ items: list, counts, lastChecked: lastChecked ? new Date(lastChecked).toISOString() : null, persistent: !!pool });
  });
  app.get("/api/amharic/stream", (req: Request, res: Response) => {
    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    res.write(`retry: 2000\nevent: hello\ndata: ${JSON.stringify({ lastChecked: lastChecked ? new Date(lastChecked).toISOString() : null })}\n\n`);
    clients.add(res);
    const ping = setInterval(() => { try { res.write(": ping\n\n"); } catch { /* closed */ } }, 20_000);
    req.on("close", () => { clearInterval(ping); clients.delete(res); });
  });
  app.get("/api/amharic/sources", (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ stories: items.length, clients: clients.size, persistent: !!pool, sources: SOURCES.map((s) => { const st = state.get(s.id)!; return { id: s.id, ok: st.ok || null, error: st.err || null, fails: st.fails, items: st.items, added: st.added }; }) });
  });
}
