// Mizan Media Global — live newsroom engine for the English page.
// • Tiered source matrix (Official · Wire · Major media · Leader/VIP), real RSS/Atom/RDF feeds only; Google News queries are used
//   only where an institution has no native feed, and every Google item must come from the expected verified domain.
// • Background worker: parallel, per-source timeout, retry with backoff, ETag / If-Modified-Since, WebSub push where a hub exists.
// • PostgreSQL storage (DATABASE_URL): stories survive restarts; 0–24 h = Live, 24–72 h = History, older = purged (hourly + query guard).
// • Dedup by canonical-URL hash + title similarity; independent reports of the same story are clustered ("Verified by N sources").
// • Server-Sent Events push new stories to the page the moment they are stored.
// It does not touch the Amharic page or Mizan Desk (it only imports Desk's read-only article helpers).
import type { Express, Request, Response } from "express";
import express from "express";
import crypto from "node:crypto";
import pg from "pg";
import { resolveUrl } from "./desk";
import { readArticle, findOnPublisher } from "./articleReader";

// ======================================================================= sources
export type Tier = "official" | "wire" | "major" | "leader";
export type Src = { id: string; name: string; tier: Tier; url: string; cats: string[]; every: number; domain?: string[] };
const GQ = (q: string) => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}+when:3d&hl=en-US&gl=US&ceid=US:en`;
const FAST = 45, MID = 90, SLOW = 150, GOOGLE = 180;
const WIRE_DOMAINS = ["reuters.com", "apnews.com", "bbc.com", "bbc.co.uk", "aljazeera.com", "france24.com", "afp.com", "dw.com"];
const LEADER_NAMES = ["Donald Trump", "JD Vance", "Marco Rubio", "Xi Jinping", "Vladimir Putin", "Volodymyr Zelensky", "Keir Starmer", "Emmanuel Macron", "Friedrich Merz", "Narendra Modi",
  "Recep Tayyip Erdogan", "Mohammed bin Salman", "Benjamin Netanyahu", "Masoud Pezeshkian", "Abiy Ahmed", "Isaias Afwerki", "William Ruto", "Bola Tinubu", "Cyril Ramaphosa", "Abdel Fattah al-Sisi",
  "Ursula von der Leyen", "Mark Rutte", "Jerome Powell", "Christine Lagarde", "Kristalina Georgieva", "Tedros", "Elon Musk", "Sam Altman", "Jensen Huang", "Mark Zuckerberg", "Pope Leo"];
const leaderQ = `(${LEADER_NAMES.slice(0, 16).map((n) => `"${n}"`).join(" OR ")}) (site:reuters.com OR site:apnews.com OR site:bbc.com)`;
const vipQ = `(${LEADER_NAMES.slice(16).map((n) => `"${n}"`).join(" OR ")}) (site:reuters.com OR site:apnews.com OR site:bbc.com)`;

export const SOURCES: Src[] = [
  // ---- Tier 1 — official governments, ministries, institutions ----
  { id: "un-news", name: "UN News", tier: "official", url: "https://news.un.org/feed/subscribe/en/news/all/rss.xml", cats: ["official", "world"], every: FAST },
  { id: "un-africa", name: "UN News · Africa", tier: "official", url: "https://news.un.org/feed/subscribe/en/news/region/africa/feed/rss.xml", cats: ["official", "africa", "world"], every: MID },
  { id: "un-peace", name: "UN News · Peace & Security", tier: "official", url: "https://news.un.org/feed/subscribe/en/news/topic/peace-and-security/feed/rss.xml", cats: ["official", "world", "politics"], every: MID },
  { id: "white-house", name: "The White House", tier: "official", url: "https://www.whitehouse.gov/news/feed/", cats: ["official", "us", "politics", "leaders"], every: FAST },
  { id: "state-dept", name: "U.S. State Department", tier: "official", url: "https://www.state.gov/rss-feed/press-releases/feed/", cats: ["official", "us", "politics", "world"], every: FAST },
  { id: "pentagon", name: "U.S. Department of Defense", tier: "official", url: GQ("site:defense.gov"), cats: ["official", "us", "politics"], every: GOOGLE, domain: ["defense.gov", "war.gov"] },
  { id: "fed", name: "Federal Reserve", tier: "official", url: "https://www.federalreserve.gov/feeds/press_all.xml", cats: ["official", "us", "economy"], every: SLOW },
  { id: "uk-gov", name: "GOV.UK", tier: "official", url: "https://www.gov.uk/search/news-and-communications.atom", cats: ["official", "world", "politics"], every: FAST },
  { id: "uk-pm", name: "UK Prime Minister's Office", tier: "official", url: "https://www.gov.uk/government/organisations/prime-ministers-office-10-downing-street.atom", cats: ["official", "leaders", "politics", "world"], every: MID },
  { id: "kremlin", name: "Kremlin (official)", tier: "official", url: GQ("site:en.kremlin.ru"), cats: ["official", "leaders", "world", "politics"], every: GOOGLE, domain: ["kremlin.ru"] },
  { id: "ec", name: "European Commission", tier: "official", url: GQ("site:ec.europa.eu"), cats: ["official", "world", "politics", "economy"], every: GOOGLE, domain: ["europa.eu"] },
  { id: "ecb", name: "European Central Bank", tier: "official", url: "https://www.ecb.europa.eu/rss/press.html", cats: ["official", "economy"], every: SLOW },
  { id: "nato", name: "NATO", tier: "official", url: GQ("site:nato.int"), cats: ["official", "world", "politics"], every: GOOGLE, domain: ["nato.int"] },
  { id: "imf", name: "IMF", tier: "official", url: GQ("site:imf.org"), cats: ["official", "economy", "world"], every: GOOGLE, domain: ["imf.org"] },
  { id: "worldbank", name: "World Bank", tier: "official", url: GQ("site:worldbank.org"), cats: ["official", "economy", "world"], every: GOOGLE, domain: ["worldbank.org"] },
  { id: "who", name: "WHO", tier: "official", url: "https://www.who.int/rss-feeds/news-english.xml", cats: ["official", "world"], every: 300 },
  { id: "au", name: "African Union", tier: "official", url: GQ("site:au.int"), cats: ["official", "africa", "world"], every: GOOGLE, domain: ["au.int"] },
  { id: "ethiopia-gov", name: "Ethiopian Government (ENA · MoFA · PMO)", tier: "official", url: GQ("site:ena.et OR site:mfa.gov.et OR site:pmo.gov.et"), cats: ["official", "africa"], every: GOOGLE, domain: ["ena.et", "mfa.gov.et", "pmo.gov.et"] },
  // ---- Tier 2 — wires & top-tier media ----
  { id: "reuters", name: "Reuters", tier: "wire", url: GQ("site:reuters.com"), cats: ["world"], every: MID, domain: ["reuters.com"] },
  { id: "ap", name: "AP News", tier: "wire", url: GQ("site:apnews.com"), cats: ["world", "us"], every: MID, domain: ["apnews.com"] },
  { id: "france24", name: "France 24 / AFP", tier: "wire", url: "https://www.france24.com/en/rss", cats: ["world"], every: FAST },
  { id: "bbc-world", name: "BBC World", tier: "major", url: "https://feeds.bbci.co.uk/news/world/rss.xml", cats: ["world"], every: FAST },
  { id: "bbc-us", name: "BBC US & Canada", tier: "major", url: "https://feeds.bbci.co.uk/news/world/us_and_canada/rss.xml", cats: ["us", "world"], every: MID },
  { id: "bbc-africa", name: "BBC Africa", tier: "major", url: "https://feeds.bbci.co.uk/news/world/africa/rss.xml", cats: ["africa", "world"], every: MID },
  { id: "bbc-business", name: "BBC Business", tier: "major", url: "https://feeds.bbci.co.uk/news/business/rss.xml", cats: ["economy"], every: SLOW },
  { id: "bbc-tech", name: "BBC Technology", tier: "major", url: "https://feeds.bbci.co.uk/news/technology/rss.xml", cats: ["tech"], every: SLOW },
  { id: "bbc-sport", name: "BBC Sport", tier: "major", url: "https://feeds.bbci.co.uk/sport/rss.xml", cats: ["sports"], every: SLOW },
  { id: "aljazeera", name: "Al Jazeera", tier: "major", url: "https://www.aljazeera.com/xml/rss/all.xml", cats: ["world"], every: FAST },
  { id: "dw", name: "DW", tier: "major", url: "https://rss.dw.com/rdf/rss-en-all", cats: ["world"], every: MID },
  { id: "ft", name: "Financial Times", tier: "major", url: "https://www.ft.com/world?format=rss", cats: ["world"], every: SLOW },
  { id: "bloomberg", name: "Bloomberg", tier: "major", url: GQ("site:bloomberg.com"), cats: ["economy"], every: GOOGLE, domain: ["bloomberg.com"] },
  { id: "nyt-world", name: "The New York Times", tier: "major", url: "https://rss.nytimes.com/services/xml/rss/nyt/World.xml", cats: ["world"], every: FAST },
  { id: "nyt-us", name: "The New York Times · U.S.", tier: "major", url: "https://rss.nytimes.com/services/xml/rss/nyt/US.xml", cats: ["us"], every: MID },
  { id: "nyt-politics", name: "The New York Times · Politics", tier: "major", url: "https://rss.nytimes.com/services/xml/rss/nyt/Politics.xml", cats: ["us", "politics"], every: MID },
  { id: "nyt-business", name: "The New York Times · Business", tier: "major", url: "https://rss.nytimes.com/services/xml/rss/nyt/Business.xml", cats: ["economy"], every: SLOW },
  { id: "nyt-tech", name: "The New York Times · Technology", tier: "major", url: "https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml", cats: ["tech"], every: SLOW },
  { id: "wapo", name: "The Washington Post", tier: "major", url: GQ("site:washingtonpost.com"), cats: ["us", "politics"], every: GOOGLE, domain: ["washingtonpost.com"] },
  { id: "abc", name: "ABC News", tier: "major", url: "https://abcnews.go.com/abcnews/topstories", cats: ["us"], every: MID },
  { id: "guardian-world", name: "The Guardian", tier: "major", url: "https://www.theguardian.com/world/rss", cats: ["world"], every: FAST },
  { id: "guardian-us", name: "The Guardian · US", tier: "major", url: "https://www.theguardian.com/us-news/rss", cats: ["us"], every: MID },
  { id: "guardian-business", name: "The Guardian · Business", tier: "major", url: "https://www.theguardian.com/uk/business/rss", cats: ["economy"], every: SLOW },
  { id: "guardian-tech", name: "The Guardian · Tech", tier: "major", url: "https://www.theguardian.com/uk/technology/rss", cats: ["tech"], every: SLOW },
  { id: "guardian-sport", name: "The Guardian · Sport", tier: "major", url: "https://www.theguardian.com/uk/sport/rss", cats: ["sports"], every: SLOW },
  { id: "npr", name: "NPR", tier: "major", url: "https://feeds.npr.org/1001/rss.xml", cats: ["us", "world"], every: MID },
  { id: "africa-wire", name: "Africa · wires", tier: "wire", url: GQ("(Ethiopia OR Eritrea OR Sudan OR Somalia OR \"Horn of Africa\") (site:reuters.com OR site:apnews.com OR site:bbc.com OR site:aljazeera.com)"), cats: ["world"], every: GOOGLE, domain: WIRE_DOMAINS },
  { id: "africa-press", name: "Africa · press", tier: "major", url: GQ("(Africa OR Ethiopia OR Kenya OR Nigeria OR Sudan OR Somalia OR \"African Union\") (site:aljazeera.com OR site:dw.com OR site:france24.com OR site:bbc.com)"), cats: ["world"], every: GOOGLE, domain: WIRE_DOMAINS },
  // ---- Tier 3 — leaders & high-profile figures (statements reported by wires; official offices above) ----
  { id: "leaders-wire", name: "Leaders · wires", tier: "leader", url: GQ(leaderQ), cats: ["leaders", "world", "politics"], every: GOOGLE, domain: WIRE_DOMAINS },
  { id: "vip-wire", name: "VIPs · wires", tier: "leader", url: GQ(vipQ), cats: ["leaders", "world"], every: GOOGLE, domain: WIRE_DOMAINS },
];
const sourceList = (): Src[] => { try { const x = process.env.NEWSROOM_SOURCES_JSON; if (x) return JSON.parse(x); } catch { /* bad override */ } return SOURCES; };

// ======================================================================= classification
const RX = {
  africa: /\b(ethiopian?s?|addis ababa|tigray|amhara|oromia|afar region|eritreans?|eritrea|sudan(ese)?|south sudan|khartoum|darfur|somalia|somali|mogadishu|somaliland|puntland|djibouti|kenyan?s?|nairobi|nigerian?s?|lagos|abuja|egypt(ian)?s?|cairo|dr congo|congolese|congo|kinshasa|ugandan?s?|kampala|rwandan?s?|kigali|tanzanian?s?|ghanaian?s?|ghana|senegal(ese)?|malian?|bamako|niger|niamey|burkina faso|sahel|libyan?s?|tripoli|tunisian?s?|algerian?s?|morocc(o|an)s?|south africa(n)?s?|pretoria|johannesburg|zimbabwe(an)?s?|mozambique|cameroon(ian)?s?|n'?djamena|zambian?s?|malawi|angolan?s?|namibian?s?|botswana|madagascar|burundi|horn of africa|african union|ecowas|igad|afcfta|africa|africans?)\b/i,
  us: /(\bu\.s\.|\b(usa|united states|americans?|washington|white house|congress(ional)?|senate|senators?|house of representatives|pentagon|supreme court|federal reserve|fbi|cia|ice agents?|trump|vance|rubio|hegseth|democrats?|republicans?|gop|new york|california|texas|florida|chicago|seattle|los angeles|nfl|nba|mlb)\b)/i,
  politics: /\b(elections?|electoral|votes?|voters|voting|parliament(ary)?|congress|senate|ministers?|president(ial)?|prime minister|government|policy|sanctions?|diplomat(s|ic)?|treaty|ceasefire|coalition|opposition|campaign|legislation|lawmakers|referendum|cabinet|coup|summit)\b/i,
  economy: /\b(econom(y|ic|ies|ists?)|inflation|interest rates?|rate (hike|cut)s?|central bank|gdp|recession|stock markets?|markets wrap|stocks?|shares|bonds?|oil prices?|gold prices?|trade (deal|war)|tariffs?|jobs report|unemployment|imf|world bank|budget|debt|currency|dollar|bitcoin|crypto|earnings|investors?|credit facility|bank(ing)?)\b/i,
  tech: /\b(ai|a\.i\.|artificial intelligence|openai|anthropic|chatgpt|google|apple|microsoft|nvidia|meta platforms|chips?|semiconductors?|software|cyber(attack|security)?s?|hack(ers?|ed|ing)?|smartphones?|iphone|tesla|spacex|robots?|robotics|tech(nology)?|startups?|data cent(er|re)s?|quantum)\b/i,
  sports: /\b(football|soccer|nba|nfl|mlb|nhl|premier league|champions league|la liga|serie a|bundesliga|world cup|olympics?|tennis|golf|cricket|test match|wickets?|innings|marathon|athletics|fifa|uefa|grand slam|tournament|playoffs?|super bowl|quarterback|touchdown|rugby|boxing|ufc|formula one|f1|grand prix|afl|head coach|striker|goalkeeper|transfer window|red card|hat-trick|quarter-?finals?|semi-?finals?)\b/i,
  analysis: /\b(analysis|explainer|explained|what we know|why it matters|what to know|q&a|in depth|the big picture|how .{3,40} (works|happened)|opinion)\b|\|\s*[A-Z][a-z]+ [A-Z][a-z]+$/i,
};
const LEADER_RX = new RegExp(`\\b(${LEADER_NAMES.map((n) => n.split(" ").slice(-1)[0].replace(/[-]/g, "\\-")).join("|")})\\b`, "i");
// Feeds whose whole remit is one topic may tag every item with it; everything else must earn a tag from its own headline/lede.
const SOURCE_SCOPED = new Set(["official", "leaders", "africa", "us", "economy", "tech", "sports"]);
const lede = (summary: string) => (summary.split(/(?<=[.!?])\s|\s•\s/)[0] || "").slice(0, 220);
function classify(src: Src, title: string, summary: string, url = ""): { category: string; categories: string[] } {
  const head = `${title} ${lede(summary)}`, set = new Set<string>();
  if (/\/(sports?|football|cricket|tennis|golf|rugby|athletics)\//i.test(url)) set.add("sports"); // the outlet filed it under sport
  for (const c of src.cats) if (SOURCE_SCOPED.has(c) || c === "politics") set.add(c);
  if (src.tier === "official") set.add("official"); else set.delete("official");
  if (src.tier === "leader" || LEADER_RX.test(title)) set.add("leaders");
  for (const k of ["africa", "us", "politics", "economy", "tech", "sports"] as const) if (RX[k].test(k === "us" ? head.replace(/\bUS\b/g, "U.S.") : k === "africa" ? title : head)) set.add(k);
  if (RX.analysis.test(title)) set.add("analysis");
  if (set.has("sports")) { set.delete("politics"); }
  if (!set.has("sports") && !set.has("tech") && (src.cats.includes("world") || set.has("africa") || !set.has("us"))) set.add("world");
  const order = ["official", "leaders", "africa", "us", "politics", "economy", "tech", "sports", "analysis", "world"];
  const categories = order.filter((c) => set.has(c));
  return { category: categories[0] || "world", categories };
}
// Google-News scraped official sites also return menu pages and other-language editions: keep English news headlines only.
const englishHeadline = (t: string) => !/[\u0600-\u06FF\u1200-\u137F\u0400-\u04FF]/.test(t) && /\b(the|of|and|to|in|with|for|on|at|by|from|is|as|a|an|new|says?|holds?|meets?)\b/i.test(t) && t.split(/\s+/).length >= 5;

// ======================================================================= parsing
const unxml = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/<\/li>\s*(?=<li[\s>])/gi, " • ").replace(/<\/(p|h\d|div)>\s*(?=<(p|ul|ol|div|h\d)[\s>])/gi, " • ").replace(/<\/(ul|ol)>\s*(?=<(p|div|h\d)[\s>])/gi, " • ").replace(/<\/?(ul|ol)[^>]*>/gi, " ").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/gi, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&amp;/g, "&").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").replace(/\s*Continue reading\.*…?\s*$/i, "").replace(/(\s•\s*)+$/, "").replace(/^(\s*•\s)+/, "").replace(/(\s•){2,}\s/g, " • ").trim();
const tagText = (x: string, t: string) => unxml(unxml((x.match(new RegExp(`<${t}(?:\\s[^>]*)?>([\\s\\S]*?)</${t}>`, "i")) || [])[1] || ""));
const attr = (x: string, t: string, a: string, where?: RegExp) => {
  for (const m of Array.from(x.matchAll(new RegExp(`<${t}\\b([^>]*)/?>`, "gi")))) { if (where && !where.test(m[1])) continue; const v = m[1].match(new RegExp(`${a}\\s*=\\s*["']([^"']+)["']`, "i")); if (v) return v[1].replace(/&amp;/g, "&"); }
  return "";
};
export type Parsed = { title: string; link: string; summary: string; published: string; outlet?: string; outletUrl?: string };
export function parseFeed(xml: string): { items: Parsed[]; hub: string; self: string } {
  const head = xml.slice(0, 6000);
  const hub = attr(head, "atom:link", "href", /rel\s*=\s*["']hub["']/i) || attr(head, "link", "href", /rel\s*=\s*["']hub["']/i);
  const self = attr(head, "atom:link", "href", /rel\s*=\s*["']self["']/i) || attr(head, "link", "href", /rel\s*=\s*["']self["']/i);
  const blocks = Array.from(xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)).slice(0, 60);
  const items = blocks.map((m) => {
    const x = m[2];
    const link = tagText(x, "link") || attr(x, "link", "href", /rel\s*=\s*["']alternate["']/i) || attr(x, "link", "href") || (/isPermaLink\s*=\s*["']true/i.test(x) ? tagText(x, "guid") : "");
    return {
      title: tagText(x, "title"), link: link.trim(),
      summary: (tagText(x, "description") || tagText(x, "summary") || tagText(x, "content:encoded") || tagText(x, "content")).slice(0, 1200),
      published: tagText(x, "pubDate") || tagText(x, "published") || tagText(x, "updated") || tagText(x, "dc:date"),
      outlet: tagText(x, "source"), outletUrl: attr(x, "source", "url"),
    };
  });
  return { items, hub, self };
}
const TRACK = /^(utm_|fbclid|gclid|mc_cid|mc_eid|ref$|ref_src|mibextid|rdid|cmpid|ito|at_medium|at_campaign|smid|partner|cid$|ocid)/i;
export function canonical(u: string) {
  try {
    const x = new URL(u.trim()); x.hash = ""; x.hostname = x.hostname.toLowerCase().replace(/^www\./, "");
    for (const k of Array.from(x.searchParams.keys())) if (TRACK.test(k)) x.searchParams.delete(k);
    let s = x.toString(); if (s.endsWith("/") && x.pathname !== "/") s = s.slice(0, -1); return s.replace(/^http:/, "https:");
  } catch { return ""; }
}
const STOP = new Set("a an the of to in on at for and or but with from by as is are was were be been has have had it its this that these those after over into amid says said say new will would could can than about more up out vs".split(" "));
const stem = (w: string) => w.length > 5 ? w.replace(/(ings?|ed|es|s)$/, "") : w.length > 3 ? w.replace(/s$/, "") : w;
export const titleTokens = (t: string) => Array.from(new Set(t.toLowerCase().replace(/\s[-–|]\s[^-–|]{2,40}$/, "").replace(/['’]s\b/g, "").replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)).map(stem)));
/** same-story score: Jaccard, or a strong overlap of distinctive words (needs ≥ 3 shared words) — 1 = identical */
export function similarity(a: string[], b: string[]) {
  if (!a.length || !b.length) return 0; const B = new Set(b); let n = 0; for (const w of a) if (B.has(w)) n++;
  const jac = n / (a.length + b.length - n), cover = n / Math.min(a.length, b.length);
  return n >= 3 && cover >= 0.66 ? Math.max(jac, 0.6 + (cover - 0.66) * 0.5) : jac;
}
const OUTLETS: Record<string, string> = { "reuters.com": "Reuters", "apnews.com": "AP News", "bloomberg.com": "Bloomberg", "washingtonpost.com": "The Washington Post", "bbc.com": "BBC", "bbc.co.uk": "BBC",
  "aljazeera.com": "Al Jazeera", "france24.com": "France 24", "afp.com": "AFP", "dw.com": "DW", "imf.org": "IMF", "worldbank.org": "World Bank", "nato.int": "NATO", "au.int": "African Union", "europa.eu": "European Commission",
  "defense.gov": "U.S. Department of Defense", "war.gov": "U.S. Department of War", "kremlin.ru": "Kremlin (official)", "ena.et": "Ethiopian News Agency (ENA)", "mfa.gov.et": "Ethiopia Ministry of Foreign Affairs", "pmo.gov.et": "Office of the Prime Minister of Ethiopia" };
const WIRE_SET = new Set(["reuters.com", "apnews.com", "afp.com"]);
const outletOf = (host: string) => { const k = Object.keys(OUTLETS).find((d) => host === d || host.endsWith("." + d)); return k ? { name: OUTLETS[k], key: k } : null; };
const JUNK = /\breq\.? ?id\b|^vacanc(y|ies)\b|\bjob (opening|posting)s?\b|\bregistration form\b|^browsing\b|\|\s*latest news|latest news (&|and) updates|news and current affairs from|procurement plan|terms of reference|call for (applications|proposals|expressions?)|expression of interest|^(course catalogue|news (&|and) events|writing with impact|workplace wellness)$|^(breaking news|latest news|home|homepage|news)\b.*\b(news|video|world)\b.*\bfrom\b|^(page not found|access denied|subscribe to|sign in)|\b(live updates|live blog)\s*$/i;
const hostOf = (u: string) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };
const okDomain = (host: string, list: string[]) => list.some((d) => host === d || host.endsWith("." + d));

// ======================================================================= database
const DB_URL = process.env.NEWSROOM_DATABASE_URL || process.env.DATABASE_URL || "";
function poolConfig(url: string): pg.PoolConfig {
  const u = new URL(url); const host = u.hostname; const local = host === "localhost" || host === "127.0.0.1" || host.endsWith(".railway.internal");
  u.searchParams.delete("sslmode");
  return { connectionString: u.toString(), max: 6, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000, ssl: local ? undefined : { rejectUnauthorized: false } };
}
const pool = DB_URL ? new pg.Pool(poolConfig(DB_URL)) : null;
pool?.on("error", (e) => console.error("[newsroom] postgres:", e.message));
const q = async (sql: string, a: any[] = []) => (await pool!.query(sql, a)).rows as any[];
const SCHEMA = `
CREATE TABLE IF NOT EXISTS news_items (
  id BIGSERIAL PRIMARY KEY,
  url_hash TEXT NOT NULL UNIQUE,
  source_url TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', full_text TEXT, full_text_status TEXT,
  source_id TEXT NOT NULL, source_name TEXT NOT NULL, source_tier TEXT NOT NULL,
  category TEXT NOT NULL, categories TEXT[] NOT NULL DEFAULT '{}',
  published_at TIMESTAMPTZ NOT NULL, ingested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  cluster_id BIGINT, source_count INT NOT NULL DEFAULT 1, title_tokens TEXT[] NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS news_items_published ON news_items (published_at DESC);
CREATE INDEX IF NOT EXISTS news_items_cluster ON news_items (cluster_id);
CREATE INDEX IF NOT EXISTS news_items_categories ON news_items USING GIN (categories);
CREATE TABLE IF NOT EXISTS news_sources (
  id TEXT PRIMARY KEY, etag TEXT, last_modified TEXT, checked_at TIMESTAMPTZ, last_ok TIMESTAMPTZ, last_error TEXT,
  fails INT NOT NULL DEFAULT 0, items_last INT NOT NULL DEFAULT 0, added_last INT NOT NULL DEFAULT 0, hub TEXT, websub_until TIMESTAMPTZ
);`;
let dbOk = false;

// ======================================================================= live stream (SSE)
const clients = new Set<Response>();
let lastChecked = 0;
function broadcast(event: string, data: any) { const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for (const r of Array.from(clients)) { try { r.write(msg); } catch { clients.delete(r); } } }

// ======================================================================= ingestion
const MAX_AGE_H = 72, LIVE_H = 24;
type Recent = { id: number; tokens: string[]; cluster: number; source: string; at: number };
let recent: Recent[] = []; // similarity index of the last 36 h (rebuilt from the database at start)
const state = new Map<string, { etag?: string; lm?: string; fails: number; next: number; running: boolean; hub?: string; subUntil?: number }>();

// one ingestion at a time: two feeds reporting the same story at the same moment must still land in one cluster
let ingestChain: Promise<any> = Promise.resolve();
function ingest(src: Src, parsed: Parsed[]): Promise<number> { const run = ingestChain.then(() => ingestNow(src, parsed)); ingestChain = run.catch(() => 0); return run; }
async function ingestNow(src: Src, parsed: Parsed[]): Promise<number> {
  let added = 0; const now = Date.now();
  let n = 0;
  for (const it of parsed) {
    if (++n % 10 === 0) await new Promise((r) => setImmediate(r)); // let web requests through between batches
    let title = it.title.replace(/\s+/g, " ").trim(); if (!title || title.length < 12 || JUNK.test(title) || title.split(" ").length < 4) continue;
    if (src.domain && src.tier === "official" && !englishHeadline(title)) continue;
    const published = Date.parse(it.published); if (!published || isNaN(published)) continue;          // no valid date → rejected
    const ageH = (now - published) / 3600e3; if (ageH > MAX_AGE_H || ageH < -0.25) continue;            // older than 72 h (or in the future) → rejected
    let sourceName = src.name, tier: Tier = src.tier;
    if (src.domain) { // Google News query: keep only items from the expected verified domain
      const host = hostOf(it.outletUrl || ""); if (!host || !okDomain(host, src.domain)) continue;
      const o = outletOf(host);
      if (src.tier !== "official") { sourceName = o?.name || (it.outlet || src.name).replace(/\.(com|org|net)$/i, "").slice(0, 60); tier = o && WIRE_SET.has(o.key) ? "wire" : "major"; }
      else if (src.domain.length > 1 && o) sourceName = o.name; // e.g. ENA vs MoFA inside the Ethiopian-government query
      title = title.replace(/\s[-–]\s[^-–]{2,60}$/, "");
    }
    if (title.length < 12 || JUNK.test(title) || title.split(" ").length < 4 || (src.domain && src.tier === "official" && !englishHeadline(title))) continue; // re-check once the " - Outlet" suffix is gone
    const url = canonical(it.link); if (!/^https:\/\//.test(url)) continue;
    const urlHash = crypto.createHash("sha1").update(url).digest("hex");
    let summary = it.summary.replace(/\s[-–]\s[^-–]{2,60}$/, "").replace(new RegExp(`^${title.slice(0, 40).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`), "").trim().slice(0, 900);
    if (src.domain || similarity(titleTokens(summary), titleTokens(title)) > 0.7 || summary.length < 25) summary = summary.length > title.length + 40 ? summary : ""; // Google repeats the headline as "summary"
    const tokens = titleTokens(title);
    // same story already stored? same source + near-identical title = duplicate; another outlet = join its cluster
    let cluster = 0, dup: Recent | null = null;
    for (const r of recent) {
      const s = similarity(tokens, r.tokens);
      if (r.source === sourceName && s >= 0.8) { dup = r; break; }
      if (s >= 0.55 && !cluster) cluster = r.cluster;
    }
    if (dup) { // already stored from the same outlet; a Leaders/VIP feed still marks it as a leader story
      if (src.cats.includes("leaders")) await q("UPDATE news_items SET categories = array_append(categories, 'leaders') WHERE id=$1 AND NOT ('leaders' = ANY(categories))", [dup.id]).catch(() => {});
      // the feed now gives a cleaner summary (e.g. list items joined with " • ") → refresh the stored one
      if (summary && summary.includes(" • ")) await q("UPDATE news_items SET summary=$1 WHERE id=$2 AND summary <> $1", [summary, dup.id]).catch(() => {});
      continue;
    }
    const { category, categories } = classify({ ...src, tier }, title, summary, url);
    try {
      const row = (await q(`INSERT INTO news_items (url_hash, source_url, title, summary, source_id, source_name, source_tier, category, categories, published_at, cluster_id, title_tokens)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING RETURNING id`, [urlHash, url, title.slice(0, 400), summary, src.id, sourceName, tier, category, categories, new Date(published).toISOString(), cluster || null, tokens]))[0];
      if (!row) continue;
      const id = Number(row.id); if (!cluster) { cluster = id; await q("UPDATE news_items SET cluster_id=$1 WHERE id=$1", [id]); }
      else await q(`UPDATE news_items SET source_count=(SELECT COUNT(DISTINCT source_name) FROM news_items WHERE cluster_id=$1) WHERE cluster_id=$1`, [cluster]);
      recent.push({ id, tokens, cluster, source: sourceName, at: published }); added++;
      if (/news\.google\.com/.test(url)) resolveQueue.unshift(id); // swap the Google redirect for the outlet's own article URL
      const story = await clusterView(cluster); if (story) broadcast("story", story);
    } catch (e: any) { console.error(`[newsroom] insert ${src.id}:`, e.message); }
  }
  return added;
}

const UA = "Mozilla/5.0 (compatible; MizanMediaNewsroom/1.0; +https://mmizanmedia.com)";
const hostNext = new Map<string, number>();
async function politeWait(url: string) {
  const host = hostOf(url), gap = /news\.google\.com$/.test(host) ? 6000 : 1500;
  const at = Math.max(Date.now(), hostNext.get(host) || 0); hostNext.set(host, at + gap);
  if (at > Date.now()) await new Promise((r) => setTimeout(r, at - Date.now()));
}
async function poll(src: Src) {
  const st = state.get(src.id)!; if (st.running) return; st.running = true;
  const t0 = Date.now(); let status = "", added = 0, items = 0, err = "", retryAt = 0;
  try {
    const h: Record<string, string> = { "User-Agent": UA, Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5" };
    if (st.etag) h["If-None-Match"] = st.etag; if (st.lm) h["If-Modified-Since"] = st.lm;
    await politeWait(src.url);
    const r = await fetch(src.url, { headers: h, signal: AbortSignal.timeout(10_000), redirect: "follow" });
    status = String(r.status);
    if (r.status === 304) { /* unchanged */ }
    else if (!r.ok) { if (r.status === 429 || r.status === 403) st.fails += 1; const ra = Number(r.headers.get("retry-after")); if (ra > 0) retryAt = Date.now() + Math.min(ra, 3600) * 1000; throw new Error(`HTTP ${r.status}`); }
    else {
      const xml = (await r.text()).slice(0, 3_000_000);
      st.etag = r.headers.get("etag") || undefined; st.lm = r.headers.get("last-modified") || undefined;
      const f = parseFeed(xml); items = f.items.length;
      if (!items && !/<(rss|feed|rdf:RDF)\b/i.test(xml)) throw new Error("not a feed");
      added = await ingest(src, f.items);
      if (f.hub && !st.hub) { st.hub = f.hub; void websubSubscribe(src, f.hub, f.self || src.url); }
    }
    st.fails = 0;
  } catch (e: any) { st.fails++; err = String(e?.message || e).slice(0, 200); }
  finally {
    const backoff = st.fails ? Math.min(30 * 60, src.every * 2 ** Math.min(st.fails, 5)) : src.every;
    st.next = Math.max(retryAt, Date.now() + backoff * 1000 * (0.9 + Math.random() * 0.2)); st.running = false; lastChecked = Date.now();
    q(`INSERT INTO news_sources (id, etag, last_modified, checked_at, last_ok, last_error, fails, items_last, added_last, hub) VALUES ($1,$2,$3,now(),CASE WHEN $4 THEN now() END,$5,$6,$7,$8,$9)
       ON CONFLICT (id) DO UPDATE SET etag=EXCLUDED.etag, last_modified=EXCLUDED.last_modified, checked_at=now(), last_ok=COALESCE(EXCLUDED.last_ok, news_sources.last_ok), last_error=EXCLUDED.last_error, fails=EXCLUDED.fails, items_last=CASE WHEN $7>0 THEN $7 ELSE news_sources.items_last END, added_last=EXCLUDED.added_last, hub=COALESCE(EXCLUDED.hub, news_sources.hub)`,
      [src.id, st.etag || null, st.lm || null, !err, err || null, st.fails, items, added, st.hub || null]).catch(() => {});
    if (process.env.NEWSROOM_DEBUG) console.log(`[newsroom] ${src.id} ${status || "ERR"} +${added} ${Date.now() - t0}ms ${err}`);
  }
}

// re-apply the current classifier to everything stored (fixes tags written by older rules; drops non-English/menu pages)
async function reclassifyStored() {
  try {
    const byId = new Map(sourceList().map((x) => [x.id, x]));
    const rows = await q("SELECT id, source_id, source_tier, title, summary, source_url, categories, category, cluster_id FROM news_items WHERE published_at >= now() - interval '72 hours'");
    let changed = 0, dropped = 0; const touched = new Set<number>();
    for (const r of rows) {
      const src = byId.get(r.source_id); if (!src) continue;
      if ((src.domain && src.tier === "official" && !englishHeadline(r.title)) || JUNK.test(r.title)) { await q("DELETE FROM news_items WHERE id=$1", [r.id]); dropped++; if (r.cluster_id) touched.add(Number(r.cluster_id)); continue; }
      const summary = unxml(String(r.summary || ""));
      const { category, categories } = classify({ ...src, tier: r.source_tier }, r.title, summary, r.source_url);
      if (summary !== r.summary || category !== r.category || categories.join() !== (r.categories || []).join()) { await q("UPDATE news_items SET category=$1, categories=$2, summary=$3 WHERE id=$4", [category, categories, summary, r.id]); changed++; }
    }
    for (const c of Array.from(touched)) await q(`UPDATE news_items SET source_count=(SELECT COUNT(DISTINCT source_name) FROM news_items WHERE cluster_id=$1) WHERE cluster_id=$1`, [c]);
    console.log(`[newsroom] reclassified ${changed} stored stories, dropped ${dropped} non-news/non-English rows`);
  } catch (e: any) { console.error("[newsroom] reclassify:", e.message); }
}

// ---------- Google News links → the outlet's real article URL (gentle background queue, newest first) ----------
const resolveQueue: number[] = [];
async function resolveNext() {
  const id = resolveQueue.shift(); if (!id) return;
  try {
    const row = (await q("SELECT id, source_url, cluster_id, published_at FROM news_items WHERE id=$1", [id]))[0];
    if (!row || !/news\.google\.com/.test(row.source_url) || Date.now() - +new Date(row.published_at) > LIVE_H * 3600e3) return;
    await politeWait("https://news.google.com/");
    const real = canonical(await resolveUrl(row.source_url));
    if (!real || /news\.google\./.test(real) || !/^https:\/\//.test(real)) return;
    const hash = crypto.createHash("sha1").update(real).digest("hex");
    try { await q("UPDATE news_items SET source_url=$1, url_hash=$2 WHERE id=$3", [real, hash, id]); }
    catch (e: any) { // the same article is already stored from the outlet's own feed → this copy is a duplicate
      if (e?.code !== "23505") throw e;
      await q("DELETE FROM news_items WHERE id=$1", [id]); recent = recent.filter((r) => r.id !== id);
      if (row.cluster_id) await q(`UPDATE news_items SET source_count=(SELECT COUNT(DISTINCT source_name) FROM news_items WHERE cluster_id=$1) WHERE cluster_id=$1`, [row.cluster_id]);
    }
    const story = row.cluster_id ? await clusterView(Number(row.cluster_id)) : null; if (story) broadcast("story", story);
  } catch (e: any) { if (process.env.NEWSROOM_DEBUG) console.log("[newsroom] resolve:", e.message); }
}

// ---------- WebSub (instant push where the publisher has a hub) ----------
const publicBase = () => (process.env.PUBLIC_BASE_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : "")).replace(/\/$/, "");
const hubSecret = (id: string) => crypto.createHmac("sha256", `${process.env.REWARD_SECRET || ""}|${DB_URL}|websub`).update(id).digest("hex").slice(0, 40);
async function websubSubscribe(src: Src, hub: string, topic: string) {
  const base = publicBase(); if (!base) return;
  try {
    const body = new URLSearchParams({ "hub.mode": "subscribe", "hub.topic": topic, "hub.callback": `${base}/api/newsroom/websub/${encodeURIComponent(src.id)}`, "hub.lease_seconds": String(5 * 86400), "hub.secret": hubSecret(src.id) });
    const r = await fetch(hub, { method: "POST", body, signal: AbortSignal.timeout(10_000) });
    if (process.env.NEWSROOM_DEBUG) console.log(`[newsroom] websub ${src.id} → ${hub}: ${r.status}`);
  } catch { /* polling continues anyway */ }
}

// ---------- scheduler ----------
let started = false;
async function startWorker() {
  if (started || !dbOk) return; started = true;
  const saved = new Map((await q("SELECT id, etag, last_modified, fails FROM news_sources")).map((r) => [r.id, r]));
  const list = sourceList();
  let g = 0;
  list.forEach((s, i) => { const r: any = saved.get(s.id) || {}; const google = /news\.google\.com/.test(s.url); state.set(s.id, { etag: r.etag || undefined, lm: r.last_modified || undefined, fails: 0, next: Date.now() + (google ? 2000 + (g++) * 9000 : i * 700), running: false }); });
  recent = (await q("SELECT id, title_tokens, cluster_id, source_name, published_at FROM news_items WHERE published_at >= now() - interval '36 hours'"))
    .map((r) => ({ id: Number(r.id), tokens: r.title_tokens || [], cluster: Number(r.cluster_id || r.id), source: r.source_name, at: +new Date(r.published_at) }));
  for (const r of await q("SELECT id FROM news_items WHERE source_url LIKE 'https://news.google.com/%' AND published_at >= now() - interval '24 hours' ORDER BY published_at DESC LIMIT 500")) resolveQueue.push(Number(r.id));
  let resolving = false;
  setInterval(() => { if (resolving || !resolveQueue.length) return; resolving = true; resolveNext().finally(() => { resolving = false; }); }, Number(process.env.NEWSROOM_RESOLVE_MS || 6000)).unref();
  const MAX_PAR = Number(process.env.NEWSROOM_CONCURRENCY || 6);
  setInterval(() => {
    const now = Date.now(); let running = Array.from(state.values()).filter((s) => s.running).length;
    for (const src of list) { if (running >= MAX_PAR) break; const st = state.get(src.id)!; if (!st.running && st.next <= now) { running++; void poll(src); } }
  }, 1000).unref();
  setInterval(() => { const cut = Date.now() - 36 * 3600e3; recent = recent.filter((r) => r.at >= cut); }, 10 * 60_000).unref();
  // retention: everything older than 72 h is deleted every hour (and once at start)
  const purge = async () => { try { const r = await pool!.query("DELETE FROM news_items WHERE published_at < now() - interval '72 hours'"); if (r.rowCount) console.log(`[newsroom] purged ${r.rowCount} stories older than 72 h`); } catch (e: any) { console.error("[newsroom] purge:", e.message); } };
  // tidy rows stored by the first version (escaped HTML summaries, "Bloomberg.com"-style names, homepage junk, tiers by outlet)
  await pool!.query(`UPDATE news_items SET summary='' WHERE summary LIKE '%<a href=%' OR summary LIKE '%&lt;a %' OR summary LIKE '%<font %';
    UPDATE news_items SET source_name=regexp_replace(source_name, '\\.(com|org|net)$', '') WHERE source_name ~ '\\.(com|org|net)$';
    UPDATE news_items SET source_tier=CASE WHEN source_name IN ('Reuters','AP News','AFP') THEN 'wire' ELSE 'major' END WHERE source_id IN ('africa-wire','leaders-wire','vip-wire');
    DELETE FROM news_items WHERE title ~* '(news and video from|^breaking news, world news)';`).catch((e) => console.error("[newsroom] tidy:", e.message));
  if (!(await q("SELECT 1 FROM news_sources WHERE id='__classify_v3'")).length) { await reclassifyStored(); await q("INSERT INTO news_sources (id) VALUES ('__classify_v3') ON CONFLICT DO NOTHING").catch(() => {}); }
  if (!(await q("SELECT 1 FROM news_sources WHERE id='__summary_v2'")).length) { await q("UPDATE news_sources SET etag=NULL, last_modified=NULL"); for (const v of Array.from(state.values())) { v.etag = undefined; v.lm = undefined; } await q("INSERT INTO news_sources (id) VALUES ('__summary_v2') ON CONFLICT DO NOTHING").catch(() => {}); }
  await purge(); setInterval(purge, 60 * 60_000).unref();
  setInterval(() => broadcast("status", statusPayload()), 15_000).unref();
  let tick = Date.now();
  setInterval(() => {
    const lag = Date.now() - tick - 60_000; tick = Date.now(); const m = process.memoryUsage();
    console.log(`[newsroom] health: heap ${Math.round(m.heapUsed / 1048576)}MB rss ${Math.round(m.rss / 1048576)}MB loop-delay ${lag}ms sse ${clients.size} recent ${recent.length} resolveQ ${resolveQueue.length}`);
  }, 60_000).unref();
  console.log(`[newsroom] worker started · ${list.length} sources`);
}
const statusPayload = () => ({ lastChecked: lastChecked ? new Date(lastChecked).toISOString() : null, sourceCount: state.size, clients: clients.size });

// ======================================================================= read model
const TIER_RANK: Record<string, number> = { official: 0, wire: 1, leader: 2, major: 3 };
function toStory(rows: any[]) {
  rows.sort((a, b) => (TIER_RANK[a.source_tier] ?? 9) - (TIER_RANK[b.source_tier] ?? 9) || +new Date(a.published_at) - +new Date(b.published_at));
  const rep = rows[0];
  const bySource = new Map<string, any>(); for (const r of rows) if (!bySource.has(r.source_name)) bySource.set(r.source_name, r);
  const sources = Array.from(bySource.values()).map((r) => ({ id: Number(r.id), name: r.source_name, tier: r.source_tier, url: r.source_url, published_at: new Date(r.published_at).toISOString(), title: r.title }));
  const first = rows.reduce((m, r) => Math.min(m, +new Date(r.published_at)), Infinity), latest = rows.reduce((m, r) => Math.max(m, +new Date(r.published_at)), 0);
  const tally = new Map<string, number>(); for (const r of rows) for (const c of r.categories || []) tally.set(c, (tally.get(c) || 0) + 1);
  const cats = Array.from(tally.keys()).filter((c) => (rep.categories || []).includes(c) || (tally.get(c) || 0) * 2 > rows.length);
  const independent = new Set(sources.map((s) => s.name.split(" · ")[0])).size; // one outlet counts once (NYT World + NYT US = 1)
  return {
    id: Number(rep.id), cluster_id: Number(rep.cluster_id || rep.id), title: rep.title, summary: rep.summary, source_name: rep.source_name, source_tier: rep.source_tier, source_url: rep.source_url,
    category: rep.category, categories: cats, published_at: new Date(first).toISOString(), updated_at: new Date(latest).toISOString(), ingested_at: new Date(rep.ingested_at).toISOString(),
    source_count: independent, verified: independent >= 2, leader: cats.includes("leaders"), sources,
  };
}
// One shared, lightweight snapshot of the 72 h window for every viewer (rebuilt at most every 10 s) — keeps memory/CPU flat however many people have the page open.
let snap: { at: number; data: any[] } | null = null, snapBusy: Promise<any[]> | null = null;
async function allStories(): Promise<any[]> {
  if (snap && Date.now() - snap.at < 10_000) return snap.data;
  if (snapBusy) return snapBusy;
  snapBusy = (async () => {
    const rows = await q(`SELECT id, cluster_id, title, summary, source_name, source_tier, source_url, category, categories, published_at, ingested_at FROM news_items WHERE published_at >= now() - interval '72 hours' ORDER BY published_at DESC LIMIT 4000`);
    const groups = new Map<number, any[]>(); for (const r of rows) { const k = Number(r.cluster_id || r.id); (groups.get(k) || groups.set(k, []).get(k)!).push(r); }
    const data = Array.from(groups.values()).map(toStory); snap = { at: Date.now(), data }; return data;
  })().finally(() => { snapBusy = null; });
  return snapBusy;
}
async function clusterView(cluster: number) {
  const rows = await q("SELECT id, cluster_id, title, summary, source_name, source_tier, source_url, category, categories, published_at, ingested_at FROM news_items WHERE cluster_id=$1 AND published_at >= now() - interval '72 hours'", [cluster]);
  return rows.length ? toStory(rows) : null;
}
const isBreaking = (s: any) => { const h = (Date.now() - +new Date(s.updated_at)) / 3600e3; return (h <= 2 && ["official", "wire"].includes(s.source_tier)) || (s.verified && h <= 6) || (h <= 1); };
async function stories(view: "live" | "history", cat: string, search: string, source: string, limit: number) {
  // hard guard: never return anything older than 72 h, whatever the purge job has done
  const all = await allStories();
  const liveCut = Date.now() - LIVE_H * 3600e3;
  const inView = (s: any, v: string) => v === "live" ? +new Date(s.published_at) >= liveCut : +new Date(s.published_at) < liveCut;
  const match = (s: any) => (cat === "breaking" ? isBreaking(s) : cat === "all" || !cat ? true : s.categories.includes(cat))
    && (!search || `${s.title} ${s.summary} ${s.sources.map((x: any) => x.name).join(" ")}`.toLowerCase().includes(search.toLowerCase()))
    && (!source || s.sources.some((x: any) => x.name === source));
  const counts = { live: all.filter((s) => inView(s, "live") && match(s)).length, history: all.filter((s) => inView(s, "history") && match(s)).length };
  const list = all.filter((s) => inView(s, view) && match(s)).sort((a, b) => +new Date(b.published_at) - +new Date(a.published_at)).slice(0, limit);
  const sourceNames = Array.from(new Set(all.flatMap((s) => s.sources.map((x: any) => x.name)))).sort();
  return { items: list, counts, sources: sourceNames };
}

// ======================================================================= grounded context for the script writer
export type Grounded = { id: number; title: string; summary: string; source: string; tier: string; at: string; ingestedAt: string; link: string; text: string;
  others: { source: string; tier: string; at: string; title: string; summary: string; text: string; link: string }[]; summaryOnly: boolean };
async function fullText(row: any): Promise<string> {
  // cached full article (v2 reader); older short/failed reads are tried again with the better reader
  // a failed read is tried again on the next request (it may have been a slow page or a temporary block)
  const st = String(row.full_text_status || "");
  if ((st === "v2:ok" || st === "v2:short") && (row.full_text || "").length > 0 || (row.full_text || "").length >= 4000) return row.full_text || "";
  let text = "", status = "v2:failed";
  try {
    const url = /news\.google\.com/.test(row.source_url) ? await resolveUrl(row.source_url) : row.source_url;
    // Google may refuse to decode its links from the server: look the story up on the publisher's own site by headline
    let rss = "", target = url;
    if (/news\.google\.com/.test(url)) {
      const dom = sourceList().find((x) => x.id === row.source_id)?.domain?.[0];
      const hit = dom ? await findOnPublisher(dom, row.title) : null; if (hit) { target = hit.url; rss = hit.text; }
    }
    const a = await readArticle(target, rss); text = String(a.text || "").replace(/[ \t]+/g, " ").trim().slice(0, 16000); status = `v2:${a.status}`;
    if (text.length < (row.full_text || "").length) text = row.full_text; // never replace a longer earlier read with a shorter one
  } catch { /* paywalled / blocked */ }
  await q("UPDATE news_items SET full_text=$1, full_text_status=$2 WHERE id=$3", [text, status, row.id]).catch(() => {});
  return text;
}
export async function groundedStory(id: number): Promise<Grounded | null> {
  if (!dbOk) return null;
  const row = (await q("SELECT * FROM news_items WHERE id=$1 AND published_at >= now() - interval '72 hours'", [id]))[0]; if (!row) return null;
  const sibs = (await q("SELECT * FROM news_items WHERE cluster_id=$1 AND id<>$2 AND published_at >= now() - interval '72 hours' ORDER BY published_at LIMIT 6", [row.cluster_id || row.id, row.id]))
    .filter((r, i, a) => a.findIndex((x) => x.source_name === r.source_name) === i).slice(0, 3);
  const timeout = <T,>(p: Promise<T>, ms: number, d: T) => Promise.race([p, new Promise<T>((r) => setTimeout(() => r(d), ms))]);
  const [main, ...others] = await Promise.all([row, ...sibs].map((r, i) => timeout(fullText(r), i === 0 ? 40_000 : 25_000, "")));
  const facts = (main.length + others.reduce((n, t) => n + t.length, 0));
  return {
    id: Number(row.id), title: row.title, summary: row.summary, source: row.source_name, tier: row.source_tier, at: new Date(row.published_at).toISOString(),
    ingestedAt: new Date(row.ingested_at).toISOString(), link: row.source_url, text: main,
    others: sibs.map((s, i) => ({ source: s.source_name, tier: s.source_tier, at: new Date(s.published_at).toISOString(), title: s.title, summary: s.summary, text: (others[i] || "").slice(0, main.length >= 3000 ? 3000 : 6000), link: s.source_url })),
    summaryOnly: facts < 600,
  };
}

// ======================================================================= routes
export function registerNewsroom(app: Express) {
  const ready = (async () => {
    if (!pool) { console.warn("[newsroom] DATABASE_URL not set — live newsroom disabled (the English page falls back to on-demand headlines)."); return; }
    for (let i = 0; i < 20 && !dbOk; i++) { try { await pool.query(SCHEMA); dbOk = true; } catch (e: any) { console.error(`[newsroom] postgres not ready (${e.message}) — retry`); await new Promise((r) => setTimeout(r, 3000)); } }
    if (dbOk && process.env.NEWSROOM_WORKER !== "off") await startWorker();
  })();
  const wrap = (fn: (req: Request, res: Response) => Promise<any>) => async (req: Request, res: Response) => { try { await ready; await fn(req, res); } catch (e: any) { console.error("[newsroom]", e?.message || e); if (!res.headersSent) res.status(500).json({ message: "Newsroom temporarily unavailable." }); } };

  app.get("/api/newsroom/stories", wrap(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!dbOk) return res.json({ persistent: false, items: [], counts: { live: 0, history: 0 }, sources: [], lastChecked: null });
    const view = req.query.view === "history" ? "history" : "live";
    const out = await stories(view, String(req.query.cat || "breaking"), String(req.query.q || "").slice(0, 100), String(req.query.source || "").slice(0, 100), Math.min(200, Number(req.query.limit) || 80));
    res.json({ persistent: true, view, ...out, ...statusPayload() });
  }));

  // live push: one event per new / updated story cluster, plus a status heartbeat
  app.get("/api/newsroom/stream", wrap(async (req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    res.write(`retry: 3000\nevent: status\ndata: ${JSON.stringify({ ...statusPayload(), persistent: dbOk })}\n\n`);
    clients.add(res);
    const ping = setInterval(() => { try { res.write(`: ping\n\n`); } catch { /* closed */ } }, 20_000);
    req.on("close", () => { clearInterval(ping); clients.delete(res); });
  }));

  // source health (which feeds answer, how fresh, errors) — used to verify the matrix on the live server
  // reader diagnostics: what is stored for one story and what a fresh read gets (no secrets, public article text only)
  app.get("/api/newsroom/read-debug", wrap(async (req, res) => {
    const id = Number(req.query.id); if (!id) return res.status(400).json({ message: "id required" });
    const row = (await q("SELECT id, source_id, source_url, full_text_status, length(coalesce(full_text,'')) AS stored FROM news_items WHERE id=$1", [id]))[0];
    if (!row) return res.status(404).json({ message: "not found" });
    const t0 = Date.now(); const a = await readArticle(row.source_url).catch((e: any) => ({ status: "threw", error: String(e?.message || e), words: 0 } as any));
    res.json({ ...row, fresh: { status: a.status, words: a.words, error: a.error, url: a.url, ms: Date.now() - t0 } });
  }));
  app.get("/api/newsroom/sources", wrap(async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const saved = dbOk ? new Map((await q("SELECT * FROM news_sources")).map((r) => [r.id, r])) : new Map();
    const counts = dbOk ? new Map((await q("SELECT source_id, COUNT(*)::int n, MAX(published_at) latest FROM news_items WHERE published_at >= now() - interval '72 hours' GROUP BY source_id")).map((r) => [r.source_id, r])) : new Map();
    res.json({ persistent: dbOk, ...statusPayload(), sources: sourceList().map((s) => { const r: any = saved.get(s.id) || {}, c: any = counts.get(s.id) || {};
      return { id: s.id, name: s.name, tier: s.tier, every: s.every, ok: !!r.last_ok && !r.last_error, last_ok: r.last_ok, last_error: r.last_error, fails: r.fails || 0, items_in_feed: r.items_last || 0, stored_72h: c.n || 0, latest: c.latest || null, websub: !!r.hub }; }) });
  }));

  // WebSub callbacks: hub verification (GET) and content push (POST)
  app.get("/api/newsroom/websub/:id", (req, res) => {
    const src = sourceList().find((s) => s.id === req.params.id);
    if (!src || !req.query["hub.challenge"]) return res.status(404).end();
    res.type("text/plain").send(String(req.query["hub.challenge"]));
  });
  app.post("/api/newsroom/websub/:id", express.text({ type: "*/*", limit: "3mb" }), wrap(async (req, res) => {
    const src = sourceList().find((s) => s.id === req.params.id); if (!src || !dbOk) return res.status(404).end();
    const sig = String(req.headers["x-hub-signature"] || ""); const body = typeof req.body === "string" ? req.body : "";
    const [algo, value] = sig.split("=");
    if (!algo || !value || !["sha1", "sha256", "sha384", "sha512"].includes(algo)) return res.status(202).end();
    const want = crypto.createHmac(algo, hubSecret(src.id)).update(body).digest("hex");
    if (want.length !== value.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(value))) return res.status(202).end();
    res.status(204).end();
    lastChecked = Date.now(); await ingest(src, parseFeed(body).items);
  }));
}
export const newsroomReady = () => dbOk;
export const _newsroomInternals = { parseFeed, canonical, titleTokens, similarity, classify, ingest, stories, isBreaking, purgeNow: async () => pool && (await pool.query("DELETE FROM news_items WHERE published_at < now() - interval '72 hours'")).rowCount };
