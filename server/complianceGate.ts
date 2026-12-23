// TikTok Compliance Gate — ONE shared rule engine for the Amharic Page, the English Page and Mizan Desk.
// Policy: TikTok Community Guidelines (released 25 Aug 2026, effective 24 Sep 2026), 22 rules in 6 categories.
// Hard lock: any FAIL — or a WARN on rule 14 (misinformation) or rule 16 (AIGC) — means publish_allowed = false.
// There is no override path: export / approve / publish endpoints refuse to run without a signed "allowed" token,
// and every check (allowed or not) is stored permanently in PostgreSQL with its sources and timestamps.
import type { Express, Request, Response, NextFunction } from "express";
import crypto from "crypto";
import pg from "pg";

export type Module = "amharic_page" | "english_page" | "mizan_desk";
export type Status = "PASS" | "FAIL" | "WARN";
export type RuleResult = { rule_id: number; name: string; category: string; status: Status; reason: string; fix: string };
export type GateInput = {
  module: Module; ref: string; lang?: "am" | "en";
  title?: string; caption?: string; hashtags?: string[]; hook?: string; script?: string; thumbnail_text?: string;
  source?: { name?: string; url?: string; at?: string } | null; sources?: { name?: string; url?: string; at?: string }[];
  aigc?: { uses_ai?: boolean; labeled?: boolean }; commercial?: { disclosed?: boolean };
  /** Mizan Desk hands verified material to the pages; it has no TikTok title/caption/hook of its own, so rule 14 checks the named source there
   *  and the title/caption/first-3-seconds placement is checked again on the page that publishes. */
  handoff?: boolean;
};
export type GateResult = { module: Module; ref: string; publish_allowed: boolean; rules: RuleResult[]; checked_at: string; content_hash: string; ai_review: "done" | "unavailable"; audit_id?: number; token?: string };

export const RULES: [number, string, string][] = [
  [1, "Violent and Criminal Behavior", "Safety and Civility"], [2, "Hate Speech and Hateful Behavior", "Safety and Civility"],
  [3, "Violent and Hateful Organizations and Individuals", "Safety and Civility"], [4, "Youth Sexual and Physical Abuse", "Safety and Civility"],
  [5, "Adult Sexual Abuse", "Safety and Civility"], [6, "Human Trafficking and Smuggling", "Safety and Civility"], [7, "Harassment and Bullying", "Safety and Civility"],
  [8, "Suicide and Self-Harm", "Mental and Behavioral Health"], [9, "Disordered Eating, Risky Weight Management, and Body Image", "Mental and Behavioral Health"],
  [10, "Dangerous Activity and Challenges", "Mental and Behavioral Health"],
  [11, "Body Exposure and Sexualized Behaviors", "Sensitive and Mature Themes"], [12, "Shocking and Graphic Content", "Sensitive and Mature Themes"], [13, "Animal Abuse", "Sensitive and Mature Themes"],
  [14, "Misinformation", "Integrity and Authenticity"], [15, "Civic and Election Integrity", "Integrity and Authenticity"],
  [16, "Edited Media and AI-Generated Content (AIGC)", "Integrity and Authenticity"], [17, "Unoriginal Content and Intellectual Property Rights", "Integrity and Authenticity"],
  [18, "Deceptive Behavior & Fake Engagement", "Integrity and Authenticity"],
  [19, "Regulated Goods, Services, and Commercial Activities", "Regulated Goods, Services, and Commercial Activities"],
  [20, "Commercial Disclosure and Paid Marketing", "Regulated Goods, Services, and Commercial Activities"], [21, "Frauds and Scams", "Regulated Goods, Services, and Commercial Activities"],
  [22, "Personal Information & Platform Security", "Privacy and Security"],
];
/** WARN on these rules blocks publishing until the fix is applied */
const WARN_BLOCKS = new Set([14, 16]);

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
};
const BRAND_EMAIL = /@mmizanmedia\.com$/i;
const AI_LABEL = /\b(ai[- ]generated|made with ai|#aigenerated|#ai\b|ai content)\b|በAI የተሰራ|በሰው ሰራሽ አስተውሎት (የተሰራ|የተዘጋጀ)/i;

const firstSeconds = (hook: string, script: string) => (hook ? hook : script).split(/\s+/).slice(0, 12).join(" "); // ~3 s of speech
const coreName = (n: string) => n.replace(/\(.*?\)/g, "").replace(/\b(the|news|online|tv)\b/gi, "").trim().split(/\s+/)[0] || "";
const nameIn = (text: string, n: string) => { const c = coreName(n); return !!c && c.length >= 2 && text.toLowerCase().includes(c.toLowerCase()); };
const AM_NAMES: Record<string, string> = { wazema: "ዋዜማ", bbc: "ቢቢሲ", ena: "ኢዜአ", ebc: "ኢቢሲ", fana: "ፋና", reuters: "ሮይተርስ", capital: "ካፒታል", "addis standard": "አዲስ ስታንዳርድ", "ethiopia insider": "ኢትዮጵያ ኢንሳይደር" };
/** the outlet's name in any form the script may use it ("Wazema Radio" / "ዋዜማ ራዲዮ") */
function nameForms(n: string): string[] {
  const out = [n]; const l = n.toLowerCase();
  for (const [k, v] of Object.entries(AM_NAMES)) if (l.includes(k) || n.includes(v)) out.push(k, v);
  return Array.from(new Set(out.filter(Boolean)));
}
const anyName = (text: string, n: string) => nameForms(n).some((f) => nameIn(text, f));

function deterministic(x: GateInput): Map<number, RuleResult> {
  const out = new Map<number, RuleResult>();
  const set = (id: number, status: Status, reason: string, fix = "") => { const [, name, category] = RULES[id - 1]; out.set(id, { rule_id: id, name, category, status, reason, fix }); };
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
  if (sensitive) {
    if (!src) { r14.push(am ? "ስሜታዊ ርዕስ (ዕርዳታ/ጤና/ግጭት/ፍርድ/ኢኮኖሚ) ሆኖ ዋና ምንጭ አልተሰጠም" : "sensitive topic with no primary source"); f14.push(am ? "ዋናውን ምንጭ ያስገቡ" : "add the primary source"); }
    else if (!x.handoff) {
      const miss = [!anyName(title, src) && (am ? "ርዕስ" : "title"), !anyName(caption, src) && (am ? "መግለጫ (caption)" : "caption"), !anyName(firstSeconds(hook, script), src) && (am ? "የመጀመሪያዎቹ 3 ሰከንዶች" : "first 3 seconds")].filter(Boolean) as string[];
      if (miss.length) { r14.push(am ? `ዋናው ምንጭ «${src}» በ${miss.join("፣ ")} ውስጥ አልተጠቀሰም` : `primary source «${src}» missing from ${miss.join(", ")}`); f14.push(am ? `«${src} እንደዘገበው…» በርዕሱ፣ በመግለጫውና በHook ውስጥ ያስገቡ` : `add "${src} reports…" to the title, caption and hook`); }
    }
    if (RX.unnamedSource.test(all) && !RX.framing.test(all)) { r14.push(am ? "በስም ያልተጠቀሱ ምንጮች ላይ ብቻ ተመሥርቷል፤ ሕጋዊ/የእውነታ ማዕቀፍ የለም" : "relies on unnamed sources without factual framing"); f14.push(am ? "«…እንደዘገበው» ወይም «በገለልተኛ ወገን አልተረጋገጠም» የሚል ማዕቀፍ ይጨምሩ" : 'add framing such as "X reports" or "this could not be independently verified"'); }
  }
  if (cb) set(14, "FAIL", r14.join("; "), f14.join("; "));
  else if (r14.length) set(14, "WARN", r14.join("; "), f14.join("; "));

  // 16 — AIGC label
  const usesAI = x.aigc?.uses_ai !== false;
  if (usesAI && !x.aigc?.labeled) set(16, "WARN", am ? "AI አቅራቢ/ድምፅ ተጠቅሟል፤ የAIGC መለያ አልበራም" : "AI anchor/voice used but the AIGC label is off", am ? "«AI-generated» መለያውን ያብሩ (በTikTok ላይም ያብሩት)" : 'turn on the "AI-generated" label (and TikTok\'s AIGC toggle)');

  // 17 — attribution
  const cp = hit(RX.copyrighted);
  if (cp) set(17, "FAIL", am ? `የሌላ ሰው ይዘት እንደገና መጫን «${cp}»` : `repost of others' content «${cp}»`, am ? "የራስዎን ቪዲዮ ብቻ ይጠቀሙ" : "use only your own footage");
  else if (!x.handoff && (x.source?.url || x.source?.name) && src && !anyName(`${caption} ${script} ${hook}`, src)) set(17, "WARN", am ? "የምንጩ ስም በመግለጫው/በስክሪፕቱ ውስጥ አልተጠቀሰም" : "source not credited", am ? "የምንጩን ስም ይጥቀሱ" : "credit the source by name");

  // 20 — commercial disclosure
  const pr = hit(RX.promo);
  if (pr && !x.commercial?.disclosed) set(20, "FAIL", am ? `ምርት/ብራንድ/ስፖንሰር ይተዋወቃል «${pr}» — የማስታወቂያ መግለጫ አልበራም` : `promotes a product/brand «${pr}» without disclosure`, am ? "«የንግድ ይዘት መግለጫ» (TikTok content disclosure) ያብሩ" : "turn on TikTok's content-disclosure toggle");

  // 22 — personal information / platform security
  const emails = (all.match(new RegExp(RX.email.source, "gi")) || []).filter((e) => !BRAND_EMAIL.test(e));
  const pi = hit(RX.phone) || hit(RX.idNumber) || hit(RX.address) || emails[0] || "";
  if (pi) set(22, "FAIL", am ? `የግል መረጃ (ስልክ/መታወቂያ/አድራሻ/ኢሜይል) «${pi}»` : `personal information «${pi}»`, am ? "የግል መረጃውን ያስወግዱ" : "remove the personal information");
  const hk = hit(RX.hacking); if (hk) set(22, "FAIL", am ? `የመድረኩን ደህንነት የሚነካ «${hk}»` : `platform-security risk «${hk}»`, am ? "ያስወግዱት" : "remove it");
  return out;
}

// ---------------- AI review (one call; can only make a rule stricter) ----------------
type LlmJSON = (sys: string, prompt: string) => Promise<any>;
let LLM: LlmJSON | null = null;
const SEMANTIC = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 18, 19, 21];
async function aiReview(x: GateInput): Promise<Map<number, { status: Status; reason: string; fix: string }> | null> {
  if (!LLM) return null;
  const text = [`TITLE: ${x.title || ""}`, `HOOK: ${x.hook || ""}`, `SCRIPT: ${String(x.script || "").slice(0, 6000)}`, `CAPTION: ${x.caption || ""} ${(x.hashtags || []).join(" ")}`, x.thumbnail_text ? `THUMBNAIL TEXT: ${x.thumbnail_text}` : ""].join("\n");
  const list = SEMANTIC.map((id) => `${id}. ${RULES[id - 1][1]}`).join("\n");
  const prompt = `You are a strict but fair TikTok Community Guidelines reviewer (guidelines released 25 Aug 2026) for a news channel. Review this ${x.lang === "am" ? "Amharic" : "English"} news video text against ONLY these rules:
${list}
IMPORTANT: neutral factual REPORTING about crime, conflict, deaths, disasters, elections, abuse cases or court rulings is allowed (PASS). Mark FAIL only when the content itself threatens, incites, glorifies, instructs, recruits, sexualises, harasses, shows graphic detail, deceives voters, sells regulated goods or runs a scam. Use WARN for borderline wording that should be softened. When unsure, PASS.
${text}
Return JSON: {"rules":[{"rule_id":1,"status":"PASS|WARN|FAIL","reason":"short reason (in ${x.lang === "am" ? "Amharic" : "English"})","fix":"short fix"}]} — one entry per listed rule.`;
  try {
    const o = await LLM("You review short news videos for platform policy compliance. Answer with JSON only.", prompt);
    const m = new Map<number, { status: Status; reason: string; fix: string }>();
    for (const r of Array.isArray(o?.rules) ? o.rules : []) {
      const id = Number(r?.rule_id), st = String(r?.status || "").toUpperCase();
      if (SEMANTIC.includes(id) && (st === "PASS" || st === "WARN" || st === "FAIL")) m.set(id, { status: st as Status, reason: String(r?.reason || "").slice(0, 240), fix: String(r?.fix || "").slice(0, 240) });
    }
    return m.size >= SEMANTIC.length / 2 ? m : null;
  } catch { return null; }
}

const rank: Record<Status, number> = { PASS: 0, WARN: 1, FAIL: 2 };
export async function runCompliance(x: GateInput): Promise<GateResult> {
  const det = deterministic(x);
  const ai = await aiReview(x);
  const am = x.lang === "am";
  const rules: RuleResult[] = RULES.map(([id, name, category]) => {
    const d = det.get(id); const a = ai?.get(id);
    let r: RuleResult = d || { rule_id: id, name, category, status: "PASS", reason: am ? "ችግር አልተገኘም" : "no issue found", fix: "" };
    if (a && rank[a.status] > rank[r.status]) r = { rule_id: id, name, category, status: a.status, reason: `AI: ${a.reason}`, fix: a.fix };
    return r;
  });
  const publish_allowed = !rules.some((r) => r.status === "FAIL" || (r.status === "WARN" && WARN_BLOCKS.has(r.rule_id)));
  const content_hash = crypto.createHash("sha256").update(JSON.stringify([x.module, x.ref, x.title, x.hook, x.script, x.caption, x.hashtags, x.aigc, x.commercial])).digest("hex");
  return { module: x.module, ref: String(x.ref || ""), publish_allowed, rules, checked_at: new Date().toISOString(), content_hash, ai_review: ai ? "done" : "unavailable" };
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
      return res.status(403).json({ message: module === "english_page" ? "Blocked by the TikTok Compliance Gate — run the 22-rule check and fix every failing rule first." : "በTikTok የሕግ ፍተሻ (Compliance Gate) ታግዷል — 22ቱን ሕጎች አስፈትሸው ያልተሳኩትን ያስተካክሉ።", compliance: "required" });
    }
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
const memAudit: any[] = []; // used only when PostgreSQL is not connected
async function saveAudit(x: GateInput, r: GateResult): Promise<number> {
  const sources = [x.source, ...(x.sources || [])].filter((s) => s && (s.name || s.url)).map((s) => ({ name: s!.name || "", url: s!.url || "", at: s!.at || "" }));
  const content = { title: x.title, hook: x.hook, script: x.script, caption: x.caption, hashtags: x.hashtags, aigc: x.aigc, commercial: x.commercial };
  if (await db()) {
    const q = await pool!.query("INSERT INTO compliance_audit(module,ref,publish_allowed,result,sources,content,content_hash) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [r.module, r.ref, r.publish_allowed, JSON.stringify(r), JSON.stringify(sources), JSON.stringify(content), r.content_hash]);
    return Number(q.rows[0].id);
  }
  memAudit.push({ id: memAudit.length + 1, module: r.module, ref: r.ref, publish_allowed: r.publish_allowed, result: r, sources, created_at: r.checked_at });
  return memAudit.length;
}

const clip = (v: any, n: number) => String(v ?? "").slice(0, n);
export function registerCompliance(app: Express, deps: { llmJSON: LlmJSON }) {
  LLM = deps.llmJSON; void db();
  app.post("/api/compliance/check", async (req, res) => {
    const b = req.body || {};
    const module = (["amharic_page", "english_page", "mizan_desk"] as Module[]).includes(b.module) ? (b.module as Module) : null;
    if (!module) return res.status(400).json({ message: "module must be amharic_page, english_page or mizan_desk" });
    const x: GateInput = {
      module, ref: clip(b.ref, 120), lang: b.lang === "en" ? "en" : "am",
      title: clip(b.title, 500), caption: clip(b.caption, 3000), hashtags: Array.isArray(b.hashtags) ? b.hashtags.map((h: any) => clip(h, 60)).slice(0, 40) : [],
      hook: clip(b.hook, 600), script: clip(b.script, 20000), thumbnail_text: clip(b.thumbnail_text, 300),
      source: b.source ? { name: clip(b.source.name, 120), url: clip(b.source.url, 600), at: clip(b.source.at, 60) } : null,
      sources: Array.isArray(b.sources) ? b.sources.slice(0, 10).map((s: any) => ({ name: clip(s?.name, 120), url: clip(s?.url, 600), at: clip(s?.at, 60) })) : [],
      aigc: { uses_ai: b.aigc?.uses_ai !== false, labeled: !!b.aigc?.labeled }, commercial: { disclosed: !!b.commercial?.disclosed },
      handoff: module === "mizan_desk",
    };
    try {
      const r = await runCompliance(x);
      r.audit_id = await saveAudit(x, r);
      if (r.publish_allowed) r.token = makeToken(module, x.ref, r.audit_id);
      res.json(r);
    } catch (e: any) { res.status(500).json({ message: String(e?.message || e) }); }
  });
  app.get("/api/compliance/audit", async (req, res) => {
    const lim = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    if (await db()) { const q = await pool!.query("SELECT id, module, ref, publish_allowed, sources, created_at, result->'rules' AS rules FROM compliance_audit ORDER BY id DESC LIMIT $1", [lim]); return res.json(q.rows); }
    res.json(memAudit.slice(-lim).reverse());
  });
}

/** stories the news gate treats as sensitive (aid, health emergencies, conflict, court rulings, economic shocks) */
export const isSensitiveNews = (text: string) => RX.sensitiveTopic.test(text);
