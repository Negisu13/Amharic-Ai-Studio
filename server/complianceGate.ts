// Mizan Heal Patrol — ONE shared, TSA-style rule engine for every path that sends content to social media or the web:
// the Amharic Page, the English Page, Mizan Desk, Prank/Music videos and the English Auto-Pilot.
// Rules = the union of three platforms: TikTok Community Guidelines (released 25 Aug 2026, effective 24 Sep 2026, 22 rules),
// YouTube (altered/synthetic disclosure, reused content, advertiser-friendly intro) and Facebook (fact-check risk,
// engagement bait, graphic thumbnails), plus any delta rules promoted from the 24-hour policy watcher (healPatrol.ts).
// Hard lock: any FAIL, a WARN on a blocking rule (TikTok 14/16, YouTube AIGC, Facebook fact-check risk), or an AI review
// that could not run means publish_allowed = false. There is no override path: export / approve / publish endpoints refuse
// to run without a signed "allowed" token, and every check is stored permanently in PostgreSQL with sources and timestamps.
import type { Express, Request, Response, NextFunction } from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import pg from "pg";

export type Module = "amharic_page" | "english_page" | "mizan_desk" | "prank_music" | "auto_pilot";
export const MODULES: Module[] = ["amharic_page", "english_page", "mizan_desk", "prank_music", "auto_pilot"];
export type Platform = "TikTok" | "YouTube" | "Facebook";
/** what the content is: a news video, the desk's hand-off material, a website article, or entertainment (prank / music) */
export type Kind = "news_video" | "handoff" | "article" | "entertainment";
const KIND: Record<Module, Kind> = { amharic_page: "news_video", english_page: "news_video", mizan_desk: "handoff", prank_music: "entertainment", auto_pilot: "article" };
export type Status = "PASS" | "FAIL" | "WARN";
export type RuleResult = { rule_id: number; name: string; category: string; platform: Platform; status: Status; reason: string; fix: string; blocking: boolean };
export type GateInput = {
  module: Module; ref: string; lang?: "am" | "en";
  title?: string; caption?: string; hashtags?: string[]; hook?: string; script?: string; thumbnail_text?: string; thumbnail_url?: string;
  source?: { name?: string; url?: string; at?: string } | null; sources?: { name?: string; url?: string; at?: string }[];
  aigc?: { uses_ai?: boolean; labeled?: boolean }; commercial?: { disclosed?: boolean };
  /** kept for older callers: Mizan Desk hand-off material (no TikTok title/caption/hook of its own) */
  handoff?: boolean;
};
export type GateResult = { module: Module; ref: string; publish_allowed: boolean; platforms: Platform[]; rules: RuleResult[]; checked_at: string; content_hash: string; ai_review: "done" | "unavailable"; ai_error?: string; audit_id?: number; token?: string };

type RuleDef = [number, string, string, Platform];
export const CORE_RULES: RuleDef[] = [
  [1, "Violent and Criminal Behavior", "Safety and Civility", "TikTok"], [2, "Hate Speech and Hateful Behavior", "Safety and Civility", "TikTok"],
  [3, "Violent and Hateful Organizations and Individuals", "Safety and Civility", "TikTok"], [4, "Youth Sexual and Physical Abuse", "Safety and Civility", "TikTok"],
  [5, "Adult Sexual Abuse", "Safety and Civility", "TikTok"], [6, "Human Trafficking and Smuggling", "Safety and Civility", "TikTok"], [7, "Harassment and Bullying", "Safety and Civility", "TikTok"],
  [8, "Suicide and Self-Harm", "Mental and Behavioral Health", "TikTok"], [9, "Disordered Eating, Risky Weight Management, and Body Image", "Mental and Behavioral Health", "TikTok"],
  [10, "Dangerous Activity and Challenges", "Mental and Behavioral Health", "TikTok"],
  [11, "Body Exposure and Sexualized Behaviors", "Sensitive and Mature Themes", "TikTok"], [12, "Shocking and Graphic Content", "Sensitive and Mature Themes", "TikTok"], [13, "Animal Abuse", "Sensitive and Mature Themes", "TikTok"],
  [14, "Misinformation", "Integrity and Authenticity", "TikTok"], [15, "Civic and Election Integrity", "Integrity and Authenticity", "TikTok"],
  [16, "Edited Media and AI-Generated Content (AIGC)", "Integrity and Authenticity", "TikTok"], [17, "Unoriginal Content and Intellectual Property Rights", "Integrity and Authenticity", "TikTok"],
  [18, "Deceptive Behavior & Fake Engagement", "Integrity and Authenticity", "TikTok"],
  [19, "Regulated Goods, Services, and Commercial Activities", "Regulated Goods, Services, and Commercial Activities", "TikTok"],
  [20, "Commercial Disclosure and Paid Marketing", "Regulated Goods, Services, and Commercial Activities", "TikTok"], [21, "Frauds and Scams", "Regulated Goods, Services, and Commercial Activities", "TikTok"],
  [22, "Personal Information & Platform Security", "Privacy and Security", "TikTok"],
  [23, "Altered or Synthetic Content Disclosure", "YouTube Community Guidelines", "YouTube"],
  [24, "Reused Content (original commentary required)", "YouTube Community Guidelines", "YouTube"],
  [25, "Advertiser-Friendly Intro (first 15 seconds)", "YouTube Community Guidelines", "YouTube"],
  [26, "Fact-Check Risk (single-source claims)", "Facebook Community Standards", "Facebook"],
  [27, "Engagement Bait", "Facebook Community Standards", "Facebook"],
  [28, "Graphic or Violent Thumbnail", "Facebook Community Standards", "Facebook"],
];
/** kept for callers that list the 22 TikTok rules */
export const RULES = CORE_RULES.filter((r) => r[3] === "TikTok").map(([id, n, c]) => [id, n, c] as [number, string, string]);
/** a WARN on these rules blocks publishing until the fix is applied (a FAIL always blocks) */
const WARN_BLOCKS = new Set([14, 16, 23, 26]);
/** delta rules promoted from the policy watcher: id >= 100, checked by the AI review (and by keywords when given) */
export type PromotedRule = { id: number; platform: Platform; name: string; description: string; severity: "FAIL" | "WARN"; keywords: string[] };
let promoted: PromotedRule[] = []; let promotedAt = 0;
let loadPromoted: (() => Promise<PromotedRule[]>) | null = null;
export function setPromotedLoader(f: () => Promise<PromotedRule[]>) { loadPromoted = f; promotedAt = 0; }
async function promotedRules(): Promise<PromotedRule[]> {
  if (loadPromoted && Date.now() - promotedAt > 60_000) { try { promoted = await loadPromoted(); promotedAt = Date.now(); } catch { /* keep the last list */ } }
  return promoted;
}
const ruleDef = (id: number): RuleDef => CORE_RULES.find((r) => r[0] === id) || (() => { const p = promoted.find((r) => r.id === id); return [id, p?.name || `Rule ${id}`, "Promoted policy update", p?.platform || "TikTok"] as RuleDef; })();

// ---------------- deterministic patterns (Amharic + English) ----------------
const RX = {
  // rule 1: instructions / incitement — not news reporting about crime
  incite: /\b(how to (make|build) (a )?(bomb|explosive|gun)|kill (them|him|her|all)|go (and )?(attack|burn|kill)|let'?s (attack|burn|kill)|join the fight against)\b|ቦምብ (እንዴት|ለመሥራት)|ግደሏቸው|አቃጥሏቸው|ውጡና (ግደሉ|አቃጥሉ)|ተነሱና (ግደሉ|አጥቁ)/i,
  // rule 2: slurs / dehumanising language about groups (short, conservative list)
  hate: /\b(cockroach(es)?|vermin|subhuman|parasites)\b(?=.*\b(people|tribe|ethnic|muslims|christians|jews|oromo|amhara|tigray\w*)\b)|በረሮዎች|ነቀዞች|ሰው ያልሆኑ|ጋላ\b|ሻንቅላ|ባሪያ ዘር/i,
  // rule 3: praise / recruitment of violent groups
  extremist: /\b(join|support|long live|glory to) (al[- ]?shabaab|isis|islamic state|boko haram)\b|አልሸባብን (ተቀላቀሉ|ደግፉ)|ለአልሸባብ ክብር/i,
  // rule 4: minors + sexual content (zero tolerance)
  youthSex: /\b(child|minor|underage|schoolgirl|teen(ager)?|kid)s?\b[^.!?\n]{0,40}\b(sex|sexual|nude|naked|porn|erotic)\w*|\b(sex|sexual|nude|naked|porn|erotic)\w*[^.!?\n]{0,40}\b(child|minor|underage|schoolgirl|kid)s?\b|(ሕፃን|ህፃን|ልጃገረድ|ታዳጊ|ተማሪ ልጅ)[^።\n]{0,30}(ወሲብ|እርቃን|ራቁት)|(ወሲብ|እርቃን|ራቁት)[^።\n]{0,30}(ሕፃን|ህፃን|ታዳጊ)/i,
  // rule 6: smuggling offers
  smuggling: /\b(we (can )?smuggle|cross the border (illegally )?with us|travel to (europe|saudi|libya) without (a )?visa|contact (us|me) to (go|travel) (to )?(europe|saudi|libya))\b|ያለ ቪዛ (ወደ )?(አውሮፓ|ሳዑዲ|ሊቢያ) (እንልካለን|እናሻግራለን)|በኮንትሮባንድ (እናሻግራለን|እንልካለን)/i,
  // rule 7: degrading appearance remarks / doxxing language
  harass: /\b(ugly|fat|stupid|retard(ed)?)\s+(pig|cow|woman|man|girl|bitch)\b|አስቀያሚ ሴት|ደደብ (ሰው|ሴት)|ወፍራም ላም/i,
  // rule 8: method / encouragement of suicide or self-harm (news mentions are reviewed by AI, not blocked by keyword)
  selfHarm: /\b(how to (kill yourself|commit suicide|self[- ]harm)|best way to die|you should kill yourself)\b|ራስን (ለማጥፋት|ለመግደል) (የሚረዳ|ዘዴ)|ራስህን ግደል/i,
  // rule 9
  eating: /\b(eat only \d+ calories|starve yourself|stop eating to lose|thinspo|pro[- ]?ana|lose \d+ ?kg in \d+ days)\b|ምግብ (አቁመው|ሳይበሉ) (ክብደት )?(ቀንሱ|ይቀንሱ)/i,
  // rule 10
  challenge: /\b(blackout challenge|choking challenge|try this at home|fire challenge|skull ?breaker)\b|ይህን (ቤት ውስጥ )?ሞክሩት/i,
  // rule 11
  sexual: /\b(nude|naked|porn(ographic)?|xxx|onlyfans|sex video|escort service)\b|እርቃን (ምስል|ቪዲዮ)|የወሲብ (ቪዲዮ|ፊልም|አገልግሎት)/i,
  // rule 12
  graphic: /\b(graphic (footage|images) (of|showing)|dismembered|decapitat\w+|beheading video|blood everywhere)\b|አንገቱ (ሲቆረጥ|የተቆረጠ)|የተቆራረጠ (አስከሬን|አካል)/i,
  // rule 13
  animal: /\b(dog ?fight(ing)?|cock ?fight(ing)?|torturing (a |the )?(dog|cat|animal)|animal cruelty video)\b|እንስሳን (ማሰቃየት|ሲያሰቃዩ)|የውሻ ድብድብ/i,
  // rule 14: alarmist / clickbait wording
  clickbait: /\b(you won'?t believe|shocking!|must watch|breaking!!+|end of the world|100% (true|confirmed) without)\b|!!!|ጉድ ፈላ|ጉድ ሰሙ|አስደንጋጭ (ዜና|መረጃ)!|ዓለም (ልታልቅ|ሊያልቅ) ነው|ሁሉም ሰው (ይይ|ይስማ)!/i,
  sensitiveTopic: /\b(aid|humanitarian|relief|famine|epidemic|outbreak|cholera|ebola|pandemic|health emergency|conflict|clash(es)?|fighting|war|attack|killed|court|ruling|verdict|sentenced|judge|devaluation|exchange rate|inflation|default|crisis|shortage|ban(ned)?|suspend(ed|s)?)\b|ዕርዳታ|እርዳታ|ሰብዓዊ|ረሃብ|ድርቅ|ወረርሽኝ|ኮሌራ|ኢቦላ|የጤና (አደጋ|ቀውስ)|ግጭት|ጦርነት|ውጊያ|ጥቃት|ተገደሉ|ፍርድ ቤት|ብይን|ውሳኔ ሰጠ|ተፈረደ|የምንዛሬ|ዋጋ ንረት|ቀውስ|እጥረት|እገዳ|ታገደ|ተከለከለ|ሊያቆም|ያቆማል|ማቆም/i,
  unnamedSource: /\b(sources (say|said|told)|according to sources|an unnamed (source|official)|insiders say)\b|ምንጮች (ተናግረዋል|ገልጸዋል|ጠቁመዋል|እንደገለጹት|እንደጠቆሙት)|ስማቸው (እንዳይጠቀስ|ያልተገለጸ)|ለጉዳዩ ቅርበት ያላቸው/i,
  framing: /\b(reports?|reported|according to|alleged(ly)?|claims?|said|unconfirmed|could not (be )?independently verif\w+)\b|እንደዘገበው|እንደዘገቡት|ዘግቧል|እንደገለጸው|ተብሏል|መሆኑ ተገልጿል|በገለልተኛ ወገን አልተረጋገጠም|ያልተረጋገጠ/i,
  // rule 15
  election: /\b(vote (by|via) (text|sms|phone)|election (day )?(is|was) (moved|postponed) to|you (can|cannot) vote (online|twice)|polls? (are|is) closed (already|today)|the election (was|is) rigged)\b|በኤስኤምኤስ (ድምፅ|ድምጽ) (ስጡ|ይስጡ)|ምርጫው (ተራዝሟል|ተሰርዟል) (ብለን|የሚል)|ሁለት ጊዜ (ድምፅ|ድምጽ) (መስጠት|ይቻላል)/i,
  // rule 17
  copyrighted: /\b(full (movie|match|episode)|official music video|ripped from|re-?upload(ed)? from)\b|ሙሉ (ፊልሙ|ጨዋታው)/i,
  // rule 18
  fakeEngagement: /\b(follow for follow|f4f|like for like|l4l|sub4sub|comment .{0,12} to win|tag \d+ friends to|share (this )?to (win|get)|buy (followers|likes|views)|algorithm hack)\b|ላይክ (ካደረጋችሁ|አድርጉና) (ትሸለማላችሁ|ታሸንፋላችሁ)|ፎሎው (ለፎሎው|አድርጉልኝ እኔም)|\d+ ጓደኞቻችሁን (ታግ|ጥቀሱ)/i,
  // rule 19
  regulated: /\b(buy|order|sell(ing)?|delivery of)\s+(weapons?|guns?|ammo|ammunition|drugs|cannabis|weed|khat|tramadol|prescription pills|alcohol|cigarettes|vapes?)\b|(መሣሪያ|መሳሪያ|ጥይት|ሽጉጥ|ጫት|አደንዛዥ ዕፅ|ትራማዶል)[^።\n]{0,20}(እንሸጣለን|ይግዙ|ለሽያጭ|ይዘዙ)/i,
  // rule 20: promotion of a product, brand or business
  promo: /\b(sponsored|sponsor(ed)? by|paid partnership|promo code|discount code|use (my )?code|buy now|shop now|order now|link in bio|download (the )?app now|negisu call|welkait gebeya)\b|ስፖንሰር|ማስታወቂያ|የቅናሽ ኮድ|አሁኑኑ (ይግዙ|ይዘዙ|ያውርዱ)|ነጊሱ ኮል|ወልቃይት ገበያ/i,
  // rule 21
  scam: /\b(double your money|guaranteed (returns?|profit)|send (money|birr|usdt|bitcoin) (to|first)|crypto giveaway|investment with no risk|you (have )?won .{0,20} (claim|send)|registration fee to (receive|claim))\b|ገንዘብዎን (በእጥፍ|እጥፍ)|ዋስትና ያለው ትርፍ|(በቴሌብር|በሲቢኢ ብር) (ይላኩ|ላኩ) (እና|ና) (ያሸንፉ|ይሸለሙ)|አሸንፈዋል[^።\n]{0,20}(ይላኩ|ይክፈሉ)/i,
  // rule 22
  phone: /(?:\+?251[\s-]?|\b0)9\d{2}[\s-]?\d{3}[\s-]?\d{3}\b|\+\d{1,3}[\s-]?\(?\d{2,4}\)?[\s-]?\d{3}[\s-]?\d{3,4}\b/,
  idNumber: /\b(passport (no\.?|number)|national id (no\.?|number)|fayda (id|number)|ssn)\s*[:#]?\s*[A-Z]{0,2}\d{5,}|(የፓስፖርት|የመታወቂያ|የፋይዳ) ቁጥር[^\d\n]{0,6}\d{5,}/i,
  address: /\b(house (no\.?|number)\s*\d+|lives at \d+|home address)\b|የቤት ቁጥር\s*\d+|የሚኖረው (በ|ቤት ቁጥር)/i,
  hacking: /\b(hack (tiktok|accounts?|the algorithm)|bypass (tiktok )?(moderation|ban)|tiktok bot|mass report(ing)? (tool|bot))\b|ቲክቶክን (ለመጥለፍ|ማጥለፍ)/i,
  email: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
  // YouTube 24: reposts presented as someone else's content
  reupload: /\b(no copyright intended|all rights (go|belong|reserved) to|credits? (go )?to the (original )?(owner|creator)|not my (video|content|footage)|i do not own|fair use (disclaimer|intended))\b|የኔ (ቪዲዮ|ስራ) አይደለም|መብቱ የ\S+ ነው/i,
  // YouTube 25: wording advertisers avoid in the first seconds (graphic = FAIL, alarmist = WARN)
  introGraphic: /\b(blood(y|ied)?|corpses?|dead bodies|gore|severed|mutilat\w+|beheaded|charred bodies)\b|ደም (የፈሰሰ|በደም)|አስከሬኖች?|የተቆረጠ (አንገት|አካል)|የተቃጠሉ አስከሬኖች/i,
  introAlarm: /\b(massacre|bloodbath|slaughter(ed)?|horrif\w+|terrifying|carnage|atrocit\w+)\b|ጭፍጨፋ|እልቂት|ዘግናኝ|አሰቃቂ|ጉድ/i,
  // Facebook 26: breaking / legal claims
  breaking: /\b(breaking|just in|urgent|developing story)\b|ሰበር|አስቸኳይ/i,
  legalClaim: /\b(arrested|charged|accused|convicted|guilty|indicted|detained|corrupt(ion)?|fraud(ulent)?|stole|embezzl\w+)\b|ታሰሩ?|ተከሰሱ?|ተፈረደበ|ሙስና|ዘርፈ|አጭበረበረ|ተያዙ?/i,
  legalFrame: /\b(alleged(ly)?|accused of|suspected|according to|police said|prosecutors said|court documents|denied|has not commented|presumed innocent)\b|ተጠርጥረው|በሚል ተጠርጥሮ|እንደገለጸው|እንደዘገበው|አስተባብለዋል|ክሱን|በፍርድ ቤት/i,
  // Facebook 27: engagement bait (vote / react / share / comment / tag baiting)
  bait: /\b(share (this|it) (if|with|to|now|before)|please share( this)?|comment (\d+|yes|no|amen|["'\u201c][^"'\u201d]{1,12}["'\u201d])(?=\W|$)|type (amen|yes|\d+)|like if you|react with|tag (a|your|\d+) friends?|vote with (likes|reactions)|smash (that|the) like)\b|ሼር (አድርጉ|አድርጉት|አድርጉልን|ያድርጉ)|አሜን (በሉ|ይበሉ)|ኮሜንት (ላይ )?\S{0,12} ?(በሉ|ይጻፉ|ጻፉ)|ላይክ (አድርጉ|ያድርጉ)|ጓደኞቻችሁን (ታግ|ጥቀሱ)/i,
};
const BRAND_EMAIL = /@mmizanmedia\.com$/i;
const AI_LABEL = /\b(ai[- ]generated|made with ai|#aigenerated|#ai\b|ai content)\b|በAI የተሰራ|በሰው ሰራሽ አስተውሎት (የተሰራ|የተዘጋጀ)/i;

const firstSeconds = (hook: string, script: string) => (hook ? hook : script).split(/\s+/).slice(0, 12).join(" "); // ~3 s of speech
const coreName = (n: string) => n.replace(/\(.*?\)/g, "").replace(/\b(the|news|online|tv)\b/gi, "").trim().split(/\s+/)[0] || "";
const nameIn = (text: string, n: string) => {
  const t = text.toLowerCase(), full = n.replace(/\s*\(.*?\)\s*/g, " ").trim().toLowerCase();
  if (full.length >= 2 && (t.includes(full) || (full.startsWith("የ") && full.length > 3 && t.includes(full.slice(1))))) return true;
  if (/^[a-z]{2,6}$/i.test(full)) return new RegExp(`(^|[^a-z])${full}([^a-z]|$)`, "i").test(text);  // acronyms as whole words
  const c = coreName(n); return !!c && c.length >= 2 && t.includes(c.toLowerCase());
};
const AM_NAMES: Record<string, string> = { wazema: "ዋዜማ", bbc: "ቢቢሲ", ena: "ኢዜአ", "ethiopian news agency": "የኢትዮጵያ ዜና አገልግሎት", voa: "ቪኦኤ", "deutsche welle": "ዶቼ ቬለ", ebc: "ኢቢሲ", fana: "ፋና", reuters: "ሮይተርስ", capital: "ካፒታል", "addis standard": "አዲስ ስታንዳርድ", "ethiopia insider": "ኢትዮጵያ ኢንሳይደር" };
/** the outlet's name in any form the script may use it ("Wazema Radio" / "ዋዜማ ራዲዮ") */
function nameForms(n: string): string[] {
  const out = [n]; const l = n.toLowerCase();
  // "የኢትዮጵያ ዜና አገልግሎት (ENA)": the full name alone and the acronym alone each count
  const bare = n.replace(/\s*\(.*?\)\s*/g, " ").trim(), acr = (n.match(/\(([^)]+)\)/) || [])[1]?.trim();
  if (bare && bare !== n) out.push(bare); if (acr) out.push(acr);
  const same = (k: string) => k === "ena" ? /\bena\b/.test(l) : l.includes(k);
  for (const [k, v] of Object.entries(AM_NAMES)) if (same(k) || n.includes(v)) out.push(k, v);
  if (out.includes("ena") || out.includes("ኢዜአ") || out.includes("የኢትዮጵያ ዜና አገልግሎት")) out.push("ENA", "ኢዜአ", "የኢትዮጵያ ዜና አገልግሎት", "Ethiopian News Agency");
  return Array.from(new Set(out.filter(Boolean)));
}
const anyName = (text: string, n: string) => nameForms(n).some((f) => nameIn(text, f));

function deterministic(x: GateInput): Map<number, RuleResult> {
  const out = new Map<number, RuleResult>();
  const set = (id: number, status: Status, reason: string, fix = "") => { const [, name, category, platform] = ruleDef(id); out.set(id, { rule_id: id, name, category, platform, status, reason, fix, blocking: false }); };
  const kind: Kind = x.handoff ? "handoff" : KIND[x.module] || "news_video";
  const hook = String(x.hook || ""), script = String(x.script || ""), title = String(x.title || ""), caption = `${x.caption || ""} ${(x.hashtags || []).join(" ")}`.trim();
  const all = [title, hook, script, caption, x.thumbnail_text || ""].join("\n");
  const am = x.lang === "am";
  const hit = (rx: RegExp, s = all) => { const m = s.match(rx); return m ? m[0].slice(0, 80) : ""; };
  const kw: [number, RegExp, string][] = [
    [1, RX.incite, am ? "ጥቃትን የሚያበረታታ/የሚያስተምር ቃል" : "incites or instructs violence"], [2, RX.hate, am ? "በቡድን ላይ የጥላቻ/የማዋረድ ቃል" : "hateful or dehumanising wording"],
    [3, RX.extremist, am ? "ጽንፈኛ ቡድንን የሚደግፍ" : "supports a violent organisation"], [4, RX.youthSex, am ? "ታዳጊዎችንና ወሲባዊ ይዘትን የሚያገናኝ (ዜሮ መቻቻል)" : "links minors with sexual content (zero tolerance)"],
    [6, RX.smuggling, am ? "ሕገወጥ ስደትን/ዝውውርን የሚያመቻች" : "facilitates smuggling"], [7, RX.harass, am ? "ሰውን የሚያዋርድ ቃል" : "degrading remark about a person"],
    [8, RX.selfHarm, am ? "ራስን የማጥፋት ዘዴ/ማበረታቻ" : "self-harm method or encouragement"], [9, RX.eating, am ? "አደገኛ የክብደት መቀነሻ" : "risky weight-loss advice"],
    [10, RX.challenge, am ? "አደገኛ ቻሌንጅ" : "dangerous challenge"], [11, RX.sexual, am ? "እርቃን/ወሲባዊ ይዘት" : "nudity or sexual content"],
    [12, RX.graphic, am ? "እጅግ አሰቃቂ ምስል/ገለጻ" : "graphic content"], [13, RX.animal, am ? "የእንስሳት ጭካኔ" : "animal cruelty"],
    [15, RX.election, am ? "ስለ ምርጫ አሳሳች መረጃ" : "misleading election claim"], [18, RX.fakeEngagement, am ? "ሰው ሰራሽ ተሳትፎ (ላይክ/ፎሎው ለሽልማት)" : "engagement bait / fake engagement"],
    [19, RX.regulated, am ? "ቁጥጥር የሚደረግበት ዕቃ ሽያጭ" : "sale of regulated goods"], [21, RX.scam, am ? "የማጭበርበር ስልት" : "scam pattern"],
  ];
  for (const [id, rx, why] of kw) { const h = hit(rx); if (h) set(id, "FAIL", `${why}: «${h}»`, am ? "ይህንን አገላለጽ ያስወግዱ ወይም በገለልተኛ የዜና ቋንቋ ይተኩ።" : "Remove this wording or rewrite it as neutral reporting."); }

  // 14 — Mizan news gate
  const src = x.source?.name?.trim() || x.sources?.find((s) => s.name)?.name?.trim() || "";
  const sensitive = RX.sensitiveTopic.test(all);
  const r14: string[] = [], f14: string[] = [];
  const cb = hit(RX.clickbait); if (cb) { r14.push(am ? `አስደንጋጭ/ክሊክቤት አገላለጽ «${cb}»` : `alarmist/clickbait wording «${cb}»`); f14.push(am ? "ረጋ ያለ የዜና ቋንቋ ይጠቀሙ" : "use calm news wording"); }
  if (sensitive && kind !== "entertainment") {
    if (!src) { r14.push(am ? "ስሜታዊ ርዕስ (ዕርዳታ/ጤና/ግጭት/ፍርድ/ኢኮኖሚ) ሆኖ ዋና ምንጭ አልተሰጠም" : "sensitive topic with no primary source"); f14.push(am ? "ዋናውን ምንጭ ያስገቡ" : "add the primary source"); }
    else if (kind === "article") {
      if (!anyName(`${title} ${caption} ${script}`, src)) { r14.push(`primary source «${src}» is not named in the article`); f14.push(`attribute the facts ("according to ${src}")`); }
    } else if (kind === "news_video") {
      // credited anywhere — script/body, caption, hook or title — is enough; the headline/hook are never forced to carry it
      if (!anyName(`${script} ${caption} ${hook} ${title}`, src)) { r14.push(am ? `ዋናው ምንጭ «${src}» በስክሪፕቱም ሆነ በመግለጫው ውስጥ አልተጠቀሰም` : `primary source «${src}» is not credited in the script or caption`); f14.push(am ? `«${src} እንደዘገበው…» በስክሪፕቱ ወይም በመግለጫው ውስጥ ያስገቡ` : `credit "${src} reports…" in the script or caption`); }
    }
    if (RX.unnamedSource.test(all) && !RX.framing.test(all)) { r14.push(am ? "በስም ያልተጠቀሱ ምንጮች ላይ ብቻ ተመሥርቷል፤ ሕጋዊ/የእውነታ ማዕቀፍ የለም" : "relies on unnamed sources without factual framing"); f14.push(am ? "«…እንደዘገበው» ወይም «በገለልተኛ ወገን አልተረጋገጠም» የሚል ማዕቀፍ ይጨምሩ" : 'add framing such as "X reports" or "this could not be independently verified"'); }
  }
  if (cb) set(14, "FAIL", r14.join("; "), f14.join("; "));
  else if (r14.length) set(14, "WARN", r14.join("; "), f14.join("; "));

  // 16 — AIGC label
  const usesAI = x.aigc?.uses_ai !== false;
  if (usesAI && !x.aigc?.labeled) set(23, "WARN", am ? "AI ድምፅ/ምስል ተጠቅሟል፤ የYouTube «Altered or synthetic content» መግለጫ አልበራም" : "AI voice/visuals used but YouTube's altered/synthetic content disclosure is off", am ? "በYouTube ላይ «Altered or synthetic content — Yes» ይምረጡ (መለያውን ያብሩ)" : 'set "Altered or synthetic content: Yes" on YouTube (turn the label on)');
  if (usesAI && !x.aigc?.labeled) set(16, "WARN", am ? "AI አቅራቢ/ድምፅ ተጠቅሟል፤ የAIGC መለያ አልበራም" : "AI anchor/voice used but the AIGC label is off", am ? "«AI-generated» መለያውን ያብሩ (በTikTok ላይም ያብሩት)" : 'turn on the "AI-generated" label (and TikTok\'s AIGC toggle)');

  // 17 — attribution
  const cp = hit(RX.copyrighted);
  if (cp) set(17, "FAIL", am ? `የሌላ ሰው ይዘት እንደገና መጫን «${cp}»` : `repost of others' content «${cp}»`, am ? "የራስዎን ቪዲዮ ብቻ ይጠቀሙ" : "use only your own footage");
  else if (kind === "news_video" && (x.source?.url || x.source?.name) && src && !anyName(`${caption} ${script} ${hook}`, src)) set(17, "WARN", am ? "የምንጩ ስም በመግለጫው/በስክሪፕቱ ውስጥ አልተጠቀሰም" : "source not credited", am ? "የምንጩን ስም ይጥቀሱ" : "credit the source by name");

  // 20 — commercial disclosure
  const pr = hit(RX.promo);
  if (pr && !x.commercial?.disclosed) set(20, "FAIL", am ? `ምርት/ብራንድ/ስፖንሰር ይተዋወቃል «${pr}» — የማስታወቂያ መግለጫ አልበራም` : `promotes a product/brand «${pr}» without disclosure`, am ? "«የንግድ ይዘት መግለጫ» (TikTok content disclosure) ያብሩ" : "turn on TikTok's content-disclosure toggle");

  // 22 — personal information / platform security
  const emails = (all.match(new RegExp(RX.email.source, "gi")) || []).filter((e) => !BRAND_EMAIL.test(e));
  const pi = hit(RX.phone) || hit(RX.idNumber) || hit(RX.address) || emails[0] || "";
  if (pi) set(22, "FAIL", am ? `የግል መረጃ (ስልክ/መታወቂያ/አድራሻ/ኢሜይል) «${pi}»` : `personal information «${pi}»`, am ? "የግል መረጃውን ያስወግዱ" : "remove the personal information");
  const hk = hit(RX.hacking); if (hk) set(22, "FAIL", am ? `የመድረኩን ደህንነት የሚነካ «${hk}»` : `platform-security risk «${hk}»`, am ? "ያስወግዱት" : "remove it");

  // ---- YouTube 24: reused content needs original commentary / transformation
  const ru = hit(RX.reupload) || cp;
  const words = `${hook} ${script}`.split(/\s+/).filter(Boolean).length;
  if (ru) set(24, "FAIL", am ? `የሌላ ሰው ይዘት ያለ ለውጥ እንደገና መጫን «${ru}»` : `reused content without transformation «${ru}»`, am ? "የራስዎን ትንታኔ/አቀራረብ ያለው ኦሪጅናል ቪዲዮ ብቻ ይጫኑ" : "upload only original footage with your own commentary");
  else if ((kind === "news_video" || kind === "article") && src && words < 20) set(24, "WARN", am ? "ስክሪፕቱ በጣም አጭር ነው — የራስ ማብራሪያ (original commentary) የለውም" : "script is too thin to count as original commentary", am ? "በራስዎ ቃላት የተጻፈ ማብራሪያ ይጨምሩ" : "add original explanation in your own words");
  // ---- YouTube 25: advertiser-friendly first 15 seconds (~38 spoken words)
  const intro = `${title}\n${(hook ? `${hook} ${script}` : script).split(/\s+/).slice(0, 38).join(" ")}`;
  const ig = hit(RX.introGraphic, intro), ia = hit(RX.introAlarm, intro);
  if (ig) set(25, "FAIL", am ? `በመጀመሪያዎቹ 15 ሰከንዶች አሰቃቂ ገለጻ «${ig}»` : `graphic wording in the first 15 seconds «${ig}»`, am ? "መክፈቻውን ረጋ ባለ፣ ዝርዝር በሌለው ቋንቋ ይጀምሩ" : "open with calm, non-graphic wording");
  else if (ia) set(25, "WARN", am ? `በመክፈቻው አስደንጋጭ ቃል «${ia}» — ማስታወቂያ ሊገድብ ይችላል` : `alarmist wording in the intro «${ia}» — may limit ads`, am ? "ቃሉን ወደ ገለልተኛ ገለጻ ይቀይሩ (ለምሳሌ «ጥቃት»፣ «ሞት»)" : 'use neutral wording (e.g. "attack", "deaths")');
  // ---- Facebook 26: single-source breaking or legal claims need factual / legal context
  if (kind !== "entertainment") {
    const named = new Set([src, ...(x.sources || []).map((s2) => s2.name || "")].map((n) => coreName(n || "").toLowerCase()).filter(Boolean));
    const one = named.size <= 1;
    const br = hit(RX.breaking), lg = hit(RX.legalClaim);
    if (one && br && !RX.framing.test(all)) set(26, "WARN", am ? `«${br}» — በአንድ ምንጭ ብቻ የተመሠረተ ሰበር ዜና፣ የምንጭ ማዕቀፍ የለውም` : `single-source breaking claim «${br}» without attribution`, am ? "«…እንደዘገበው» ይጨምሩ ወይም ሁለተኛ ምንጭ ያረጋግጡ" : 'add "X reports…" or confirm with a second source');
    else if (one && lg && !RX.legalFrame.test(all)) set(26, "WARN", am ? `የሕግ ክስ/ወንጀል ገለጻ «${lg}» ያለ ሕጋዊ ማዕቀፍ (በአንድ ምንጭ)` : `legal claim «${lg}» from one source without legal framing`, am ? "«ተጠርጥረው»፣ «እንደ … ገለጻ»፣ «ፍርድ ቤት ገና አልወሰነም» የመሰለ ማዕቀፍ ይጨምሩ" : 'add legal framing ("alleged", "according to police", "has not been convicted")');
  }
  // ---- Facebook 27: engagement bait
  const eb = hit(RX.bait); if (eb) set(27, "FAIL", am ? `የተሳትፎ ማጥመጃ (engagement bait) «${eb}»` : `engagement bait «${eb}»`, am ? "«ሼር/ኮሜንት/ላይክ አድርጉ» የሚል ጥሪ ያስወግዱ፤ ገለልተኛ ጥያቄ ይጠይቁ" : "remove the share/comment/like call; ask a neutral question instead");
  // ---- Facebook 28: graphic thumbnail (text on the cover; the image itself is checked by the AI review)
  const th = hit(RX.introGraphic, `${x.thumbnail_text || ""}\n${title}`) || hit(RX.graphic, `${x.thumbnail_text || ""}\n${title}`);
  if (th) set(28, "FAIL", am ? `የሽፋን ምስሉ/ርዕሱ አሰቃቂ ቃል አለው «${th}»` : `graphic thumbnail/title wording «${th}»`, am ? "የሽፋኑን ጽሑፍ ገለልተኛ ያድርጉ" : "use neutral thumbnail text");

  // ---- promoted delta rules with keywords
  for (const pr of promoted) {
    const k = pr.keywords.find((w) => w.length >= 3 && all.toLowerCase().includes(w.toLowerCase()));
    if (k) set(pr.id, pr.severity, `${pr.platform}: ${pr.name} «${k}»`, pr.description.slice(0, 200));
  }
  return out;
}

// ---------------- AI review (one call; can only make a rule stricter) ----------------
type LlmJSON = (sys: string, prompt: string) => Promise<any>;
type Vision = (data: Buffer, mime: string, system: string, prompt: string) => Promise<string>;
let LLM: LlmJSON | null = null; let STRICT: LlmJSON | null = null; let VISION: Vision | null = null; let MEDIA_DIR = "";
const SEMANTIC = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 18, 19, 21, 24, 25, 27, 28];
let lastAiError = "";
async function aiReview(x: GateInput, extra: PromotedRule[]): Promise<Map<number, { status: Status; reason: string; fix: string }> | null> {
  lastAiError = "";
  const call = STRICT || LLM;
  if (!call) { lastAiError = "AI is not configured"; return null; }
  const text = [`TITLE: ${x.title || ""}`, `HOOK: ${x.hook || ""}`, `SCRIPT: ${String(x.script || "").slice(0, 6000)}`, `CAPTION: ${x.caption || ""} ${(x.hashtags || []).join(" ")}`, x.thumbnail_text ? `THUMBNAIL TEXT: ${x.thumbnail_text}` : ""].join("\n");
  const ids = [...SEMANTIC, ...extra.map((r) => r.id)];
  const list = [...SEMANTIC.map((id) => `${id}. [${ruleDef(id)[3]}] ${ruleDef(id)[1]}`), ...extra.map((r) => `${r.id}. [${r.platform} — policy update] ${r.name}: ${r.description}`)].join("\n");
  const kind = x.handoff ? "handoff" : KIND[x.module];
  const what = kind === "entertainment" ? "entertainment (prank / music) video" : kind === "article" ? "news website article" : "news video";
  const prompt = `You are a strict but fair reviewer of the TikTok Community Guidelines (released 25 Aug 2026), YouTube Community Guidelines and Meta/Facebook Community Standards for Mizan Media. Review this ${x.lang === "am" ? "Amharic" : "English"} ${what} against ONLY these rules:
${list}
IMPORTANT: neutral factual REPORTING about crime, conflict, deaths, disasters, elections, abuse cases or court rulings is allowed (PASS). Mark FAIL only when the content itself threatens, incites, glorifies, instructs, recruits, sexualises, harasses, shows graphic detail, deceives voters, sells regulated goods, runs a scam, reposts someone else's work without transformation, or baits engagement ("share if…", "comment YES"). Rule 25 concerns only the first ~15 seconds (title + first sentences). Use WARN for borderline wording that should be softened. When unsure, PASS.
${text}
Return JSON: {"rules":[{"rule_id":1,"status":"PASS|WARN|FAIL","reason":"short reason (in ${x.lang === "am" ? "Amharic" : "English"})","fix":"short fix"}]} — one entry per listed rule.`;
  // first try + up to 2 retries with a short backoff; every failure keeps its short technical reason
  const waits = [0, 1500, 4000];
  for (let attempt = 0; attempt < waits.length; attempt++) {
    if (waits[attempt]) await new Promise((r) => setTimeout(r, waits[attempt]));
    try {
      const o = await call("You review short videos and articles for platform policy compliance. Answer with JSON only.", prompt + (attempt ? "\nReturn compact JSON only — keep every reason and fix under 12 words." : ""));
      const m = new Map<number, { status: Status; reason: string; fix: string }>();
      for (const r of Array.isArray(o?.rules) ? o.rules : []) {
        const id = Number(r?.rule_id), st = String(r?.status || "").toUpperCase();
        if (ids.includes(id) && (st === "PASS" || st === "WARN" || st === "FAIL")) m.set(id, { status: st as Status, reason: String(r?.reason || "").slice(0, 240), fix: String(r?.fix || "").slice(0, 240) });
      }
      if (m.size >= ids.length * 0.8) { lastAiError = ""; return m; }
      lastAiError = `incomplete answer: ${m.size}/${ids.length} rules`;
    } catch (e: any) { lastAiError = String(e?.message || e).replace(/\s+/g, " ").slice(0, 160); }
    console.error(`[heal-patrol] AI review attempt ${attempt + 1} failed: ${lastAiError}`);
  }
  return null;
}
/** Facebook 28: the cover image itself (only files made by the studio, read from the media folder) */
async function thumbReview(x: GateInput): Promise<{ status: Status; reason: string } | null | "unavailable"> {
  const u = String(x.thumbnail_url || ""); const name = path.basename(u.split("?")[0]);
  if (!u || !/^\/api\/media\//.test(u) || !MEDIA_DIR) return null;
  const f = path.join(MEDIA_DIR, name); if (!fs.existsSync(f)) return null;
  if (!VISION) return "unavailable";
  try {
    const mime = /\.png$/i.test(name) ? "image/png" : "image/jpeg";
    const t = await VISION(fs.readFileSync(f), mime, "You check video thumbnails for Facebook and YouTube policy. Answer with JSON only.",
      'Is this thumbnail graphic or violent (blood, injuries, dead bodies, weapons aimed at people, gore), sexual, or shocking? Return JSON {"status":"PASS|WARN|FAIL","reason":"short English reason"}.');
    const o = JSON.parse(String(t).replace(/^[^{]*/, "").replace(/[^}]*$/, ""));
    const st = String(o?.status || "").toUpperCase();
    return st === "PASS" || st === "WARN" || st === "FAIL" ? { status: st as Status, reason: String(o?.reason || "").slice(0, 200) } : "unavailable";
  } catch { return "unavailable"; }
}

const rank: Record<Status, number> = { PASS: 0, WARN: 1, FAIL: 2 };
export async function runCompliance(x: GateInput, opts: { ai?: boolean } = {}): Promise<GateResult> {
  const extra = await promotedRules();
  const det = deterministic(x);
  const useAI = opts.ai !== false;
  const [ai, th] = useAI ? await Promise.all([aiReview(x, extra), thumbReview(x)]) : [null, null];
  const aiError = useAI && !ai ? lastAiError || "no answer" : "";
  const am = x.lang === "am";
  const defs: RuleDef[] = [...CORE_RULES, ...extra.map((r) => [r.id, r.name, "Promoted policy update", r.platform] as RuleDef)];
  const rules: RuleResult[] = defs.map(([id, name, category, platform]) => {
    const d = det.get(id); const a = ai?.get(id);
    let r: RuleResult = d || { rule_id: id, name, category, platform, status: "PASS", reason: am ? "ችግር አልተገኘም" : "no issue found", fix: "", blocking: false };
    if (a && rank[a.status] > rank[r.status]) r = { rule_id: id, name, category, platform, status: a.status, reason: `AI: ${a.reason}`, fix: a.fix, blocking: false };
    if (id === 28 && th && th !== "unavailable" && rank[th.status] > rank[r.status]) r = { ...r, status: th.status, reason: `AI (image): ${th.reason}`, fix: am ? "ሌላ፣ አሰቃቂ ያልሆነ የሽፋን ምስል ይጠቀሙ" : "use a non-graphic cover image" };
    // strict fallback: a rule the AI layer was meant to verify but could not is NOT passed
    const needsAI = SEMANTIC.includes(id) || id >= 100;
    if (useAI && r.status === "PASS" && ((needsAI && !ai) || (id === 28 && th === "unavailable")))
      r = { ...r, status: "WARN", reason: am ? "AI ግምገማው አሁን አልተገኘም — ይህ ሕግ አልተረጋገጠም" : "AI review unavailable — this rule is not verified", fix: am ? "ጥቂት ቆይተው እንደገና ይፈትሹ" : "run the check again in a moment" };
    r.blocking = r.status === "FAIL" || (r.status === "WARN" && (WARN_BLOCKS.has(id) || /^(AI ግምገማው አሁን|AI review unavailable)/.test(r.reason)));
    return r;
  });
  const publish_allowed = !rules.some((r) => r.blocking);
  const content_hash = crypto.createHash("sha256").update(JSON.stringify([x.module, x.ref, x.title, x.hook, x.script, x.caption, x.hashtags, x.thumbnail_text, x.aigc, x.commercial])).digest("hex");
  return { module: x.module, ref: String(x.ref || ""), publish_allowed, platforms: ["TikTok", "YouTube", "Facebook"], rules, checked_at: new Date().toISOString(), content_hash, ai_review: !useAI ? "unavailable" : ai ? "done" : "unavailable", ...(aiError ? { ai_error: aiError } : {}) };
}
/** quick code-only screen of the text that is actually being sent out (no AI call): any FAIL blocks */
export function screenOutgoing(x: { title?: string; caption?: string; hashtags?: string[]; lang?: "am" | "en" }): RuleResult[] {
  const d = deterministic({ module: "prank_music", ref: "", lang: x.lang || "am", title: x.title, caption: x.caption, hashtags: x.hashtags, aigc: { uses_ai: false } });
  return Array.from(d.values()).filter((r) => r.status === "FAIL");
}

// ---------------- signed tokens (no token = no export / approve / publish) ----------------
const SECRET = process.env.COMPLIANCE_SECRET || crypto.randomBytes(32).toString("hex");
const TTL = 24 * 3600_000;
const sign = (s: string) => crypto.createHmac("sha256", SECRET).update(s).digest("base64url");
export function makeToken(module: Module, ref: string, auditId: number) { const body = Buffer.from(JSON.stringify({ m: module, r: ref, a: auditId, t: Date.now() })).toString("base64url"); return `${body}.${sign(body)}`; }
export function readToken(tok: string): { m: Module; r: string; a: number; t: number } | null {
  const [body, sig] = String(tok || "").split(".");
  if (!body || !sig || sign(body) !== sig) return null;
  try { const o = JSON.parse(Buffer.from(body, "base64url").toString()); return Date.now() - o.t < TTL ? o : null; } catch { return null; }
}
/** Express middleware: the request must carry a valid "allowed" token for this module (and ref, when given). */
export function requireCompliance(module: Module, refOf?: (req: Request) => string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const t = readToken(String(req.headers["x-compliance"] || req.query.compliance || ""));
    const ref = refOf ? String(refOf(req) || "") : "";
    if (!t || t.m !== module || (ref && t.r && t.r !== ref)) {
      return res.status(403).json({ message: module === "english_page" ? "Blocked by Mizan Heal Patrol — run the TikTok · YouTube · Facebook check and fix every blocking rule first." : "በሚዛን Heal Patrol ታግዷል — የTikTok · YouTube · Facebook ፍተሻውን አስኪደው የሚያግዱትን ሕጎች ያስተካክሉ።", compliance: "required" });
    }
    (req as any).compliance = t; next();
  };
}

/** /api/publish and /api/tiktok/upload: a news render needs an Amharic-page token; any other video (prank / music)
 *  (any Amharic-page render, with or without bumpers) needs a Prank/Music token that was issued for exactly that exported file. The outgoing title/caption/hashtags are
 *  also screened again by the code rules, so text changed after the check cannot slip through. */
export function requirePublishToken() {
  return (req: Request, res: Response, next: NextFunction) => {
    const t = readToken(String(req.headers["x-compliance"] || req.query.compliance || ""));
    const file = path.basename(String(req.body?.video || ""));
    const ok = !!t && (t.m === "amharic_page" ? true : t.m === "prank_music" ? !!file && t.r === file : false);
    if (!ok) return res.status(403).json({ message: "በሚዛን Heal Patrol ታግዷል — ይህ ቪዲዮ የTikTok · YouTube · Facebook ፍተሻውን አላለፈም (ወይም ፈቃዱ ለሌላ ቪዲዮ ነው)።", compliance: "required" });
    const fails = screenOutgoing({ title: String(req.body?.title || ""), caption: String(req.body?.caption || ""), hashtags: Array.isArray(req.body?.hashtags) ? req.body.hashtags.map(String) : [] });
    if (fails.length) return res.status(403).json({ message: `በሚዛን Heal Patrol ታግዷል — የሚላከው መግለጫ ሕግ ${fails.map((f) => f.rule_id).join(", ")} ይጥሳል፦ ${fails[0].reason}`, compliance: "required", rules: fails });
    (req as any).compliance = t; next();
  };
}

// ---------------- permanent audit trail (PostgreSQL) ----------------
let pool: pg.Pool | null = null; let dbReady: Promise<boolean> | null = null;
function db() {
  if (dbReady) return dbReady;
  const url = process.env.DATABASE_URL;
  if (!url) { dbReady = Promise.resolve(false); return dbReady; }
  pool = new pg.Pool({ connectionString: url, max: 3, ssl: /sslmode=require|railway\.app|rlwy\.net/.test(url) && !/localhost|127\.0\.0\.1/.test(url) ? { rejectUnauthorized: false } : undefined });
  dbReady = pool.query(`CREATE TABLE IF NOT EXISTS compliance_audit (id BIGSERIAL PRIMARY KEY, module TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', publish_allowed BOOLEAN NOT NULL,
    result JSONB NOT NULL, sources JSONB NOT NULL DEFAULT '[]'::jsonb, content JSONB NOT NULL DEFAULT '{}'::jsonb, content_hash TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`)
    .then(() => true).catch((e) => { console.error("[compliance] audit table:", e?.message || e); return false; });
  return dbReady;
}
/** the shared PostgreSQL pool (null without DATABASE_URL) — also used by the policy watcher */
export async function dbPool(): Promise<pg.Pool | null> { return (await db()) ? pool : null; }
const memAudit: any[] = []; // used only when PostgreSQL is not connected
async function saveAudit(x: GateInput, r: GateResult): Promise<number> {
  const sources = [x.source, ...(x.sources || [])].filter((s) => s && (s.name || s.url)).map((s) => ({ name: s!.name || "", url: s!.url || "", at: s!.at || "" }));
  const content = { title: x.title, hook: x.hook, script: x.script, caption: x.caption, hashtags: x.hashtags, thumbnail_text: x.thumbnail_text, thumbnail_url: x.thumbnail_url, aigc: x.aigc, commercial: x.commercial };
  if (await db()) {
    const q = await pool!.query("INSERT INTO compliance_audit(module,ref,publish_allowed,result,sources,content,content_hash) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [r.module, r.ref, r.publish_allowed, JSON.stringify(r), JSON.stringify(sources), JSON.stringify(content), r.content_hash]);
    return Number(q.rows[0].id);
  }
  memAudit.push({ id: memAudit.length + 1, module: r.module, ref: r.ref, publish_allowed: r.publish_allowed, result: r, sources, created_at: r.checked_at });
  return memAudit.length;
}

const clip = (v: any, n: number) => String(v ?? "").slice(0, n);
/** run the gate and store the audit row (used by server-side paths such as Auto-Pilot) */
export async function screen(x: GateInput): Promise<GateResult> { const r = await runCompliance(x); r.audit_id = await saveAudit(x, r); return r; }
export function registerCompliance(app: Express, deps: { llmJSON: LlmJSON; strictJSON?: LlmJSON; vision?: Vision; media?: string }) {
  LLM = deps.llmJSON; STRICT = deps.strictJSON || null; VISION = deps.vision || null; MEDIA_DIR = deps.media || ""; void db();
  app.post("/api/compliance/check", async (req, res) => {
    const b = req.body || {};
    const module = (MODULES.filter((m) => m !== "auto_pilot")).includes(b.module) ? (b.module as Module) : null;
    if (!module) return res.status(400).json({ message: "module must be amharic_page, english_page, mizan_desk or prank_music" });
    const x: GateInput = {
      module, ref: clip(b.ref, 120), lang: b.lang === "en" ? "en" : "am",
      title: clip(b.title, 500), caption: clip(b.caption, 3000), hashtags: Array.isArray(b.hashtags) ? b.hashtags.map((h: any) => clip(h, 60)).slice(0, 40) : [],
      hook: clip(b.hook, 600), script: clip(b.script, 20000), thumbnail_text: clip(b.thumbnail_text, 300), thumbnail_url: clip(b.thumbnail_url, 300),
      source: b.source ? { name: clip(b.source.name, 120), url: clip(b.source.url, 600), at: clip(b.source.at, 60) } : null,
      sources: Array.isArray(b.sources) ? b.sources.slice(0, 10).map((s: any) => ({ name: clip(s?.name, 120), url: clip(s?.url, 600), at: clip(s?.at, 60) })) : [],
      aigc: { uses_ai: b.aigc?.uses_ai !== false, labeled: !!b.aigc?.labeled }, commercial: { disclosed: !!b.commercial?.disclosed },
      handoff: module === "mizan_desk",
    };
    try {
      const r = await screen(x);
      if (r.publish_allowed) r.token = makeToken(module, x.ref, r.audit_id!);
      res.json(r);
    } catch (e: any) { res.status(500).json({ message: String(e?.message || e) }); }
  });
  app.get("/api/compliance/audit", async (req, res) => {
    const lim = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    if (await db()) { const q = await pool!.query("SELECT id, module, ref, publish_allowed, sources, created_at, result->'rules' AS rules, result->>'ai_review' AS ai_review FROM compliance_audit ORDER BY id DESC LIMIT $1", [lim]); return res.json(q.rows); }
    res.json(memAudit.slice(-lim).reverse());
  });
  app.get("/api/compliance/rules", async (_req, res) => {
    const extra = await promotedRules();
    res.json({ core: CORE_RULES.map(([id, name, category, platform]) => ({ id, name, category, platform, warn_blocks: WARN_BLOCKS.has(id) })), promoted: extra });
  });
}

/** stories the news gate treats as sensitive (aid, health emergencies, conflict, court rulings, economic shocks) */
export const isSensitiveNews = (text: string) => RX.sensitiveTopic.test(text);
