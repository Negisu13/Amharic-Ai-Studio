// Policy Guard: finds wording TikTok Shop restricts and swaps in a safe alternative. Runs on the page (live hints) and
// again on the server before the voice and before the MP4, so an edited script cannot skip it.
// It lowers risk; it cannot promise that TikTok will approve a video.
import type { Product } from "./types";

export type Hit = { found: string; safe: string; why: string };
type Rule = { re: RegExp; safe: string; why: string; when?: (p: Product) => boolean };

const MED = "የሕክምና ጥያቄ (medical claim)", GUAR = "ፍጹም ዋስትና (absolute guarantee)", MIR = "የተጋነነ ውጤት (exaggerated result)";
const TOP = "ያልተረጋገጠ «ምርጥ/ቁጥር 1» ንጽጽር", SCAR = "ያልተረጋገጠ «ሊያልቅ ነው» ጥድፊያ", PROOF = "ያልተረጋገጠ የሰዎች ተወዳጅነት", OFF = "ከTikTok Shop ውጭ መምራት";
const ILL = "(?:diseases?|illness(?:es)?|cancer|diabetes|arthritis|depression|anxiety|insomnia|fatigue|stress|headaches?|allerg(?:y|ies)|inflammation|eczema|psoriasis|acne|infections?|covid(?:-19)?|migraines?|(?:back|joint|chronic|knee|neck) pain|high blood pressure)";
const noLimit = (p: Product) => !p.limited, noProof = (p: Product) => !p.proof.trim(), inShop = (p: Product) => p.cta === "shop", organic = (p: Product) => p.cta === "organic";

const RULES: Rule[] = [
  // --- English
  { re: new RegExp(`\\b(?:cures?|heals?|treats?|prevents?|eliminates?|relieves?|gets? rid of)\\s+(?:[a-z']+\\s+){0,2}?${ILL}`, "gi"), safe: "fits into your daily routine", why: MED },
  { re: /\b(?:cures?|cured|curing)\b(?:\s+(?!and\b|or\b|it\b)[a-z]+)?/gi, safe: "fits into your daily routine", why: MED },
  { re: /\b(?:clinically|medically|scientifically)[ -](?:proven|tested|approved)\b|\bFDA[ -](?:approved|cleared)\b|\b(?:doctor|dermatologist|physician)s?[ -](?:recommended|approved)\b/gi, safe: "thoughtfully made", why: MED },
  { re: /\b(?:lose|drop|shed|burn)s?\s+(?:up to\s+)?(?:\d+\s*(?:lbs?|pounds?|kgs?|kilos?)|(?:belly |body )?fat|weight)\b(?:\s+(?:fast|quickly|overnight))?/gi, safe: "support your active routine", why: MED },
  { re: /\b(?:(?:100\s?%|one hundred percent|totally|completely)\s+)?guaranteed to\b/gi, safe: "designed to", why: GUAR },
  { re: /\b(?:100\s?%|one hundred percent|totally|completely)\s+(?:guaranteed?|effective|safe|risk[- ]free|results?|satisfaction)(?:\s+guaranteed?)?(?![a-z])/gi, safe: "made with care", why: GUAR },
  { re: /\b(?:results?|satisfaction)\s+guaranteed\b/gi, safe: "see the details on the product page", why: GUAR },
  { re: /\b(?:we|i)\s+guarantee(?:\s+that)?\b/gi, safe: "we hope", why: GUAR },
  { re: /\bguaranteed\b/gi, safe: "reliable", why: GUAR },
  { re: /\b(?:miracle|miraculous|life[- ]?changing)\b/gi, safe: "handy", why: MIR },
  { re: /\b(?:instant|overnight|immediate)\s+results?\b/gi, safe: "everyday results", why: MIR },
  { re: /\bpermanent(?:ly)? (?:results?|removes?|fix(?:es)?)\b/gi, safe: "helps every day", why: MIR },
  { re: /\b(?:the )?(?:#\s?1|number one|no\. ?1|world'?s best|best (?:in the world|ever|on the market))\b/gi, safe: "a great pick", why: TOP },
  { re: /\b(?:before (?:it|they|this|these)(?:'s|'re| is| are)?\s+(?:sells?|sold|runs?|gone|all gone)(?:\s+out)?|before stock runs out|while (?:supplies|stocks?) lasts?)\b/gi, safe: "today", why: SCAR, when: noLimit },
  { re: /\b(?:only \d+ left(?: in stock)?|almost (?:gone|sold out)|selling out(?: fast)?|sold out twice|last chance|ends? (?:tonight|soon))\b/gi, safe: "available now", why: SCAR, when: noLimit },
  { re: /\b(?:thousands|millions|hundreds) of (?:happy |satisfied )?(?:people|customers|buyers|reviews|users)\b/gi, safe: "people who want something simple", why: PROOF, when: noProof },
  { re: /\b(?:everyone|everybody)(?:'s| is)\s+(?:obsessed(?: with)?|buying|talking about|raving about)\b/gi, safe: "take a look at", why: PROOF, when: noProof },
  { re: /\b(?:tiktok made me buy it|best[- ]?sell(?:er|ing)|top[- ]rated|5[- ]star|five[- ]star|viral|trending)\b/gi, safe: "useful", why: PROOF, when: noProof },
  { re: /\b(?:link in (?:my |the |our )?bio|dm (?:me|us)|message us on \w+|whats\s?app|telegram)\b|https?:\/\/\S+|\bwww\.\S+/gi, safe: "the orange cart below", why: OFF, when: inShop },
  { re: /\b(?:tap|click|hit|press|grab it (?:from|in))\b[^.?!]{0,40}\b(?:cart|link|button|basket)\b[^.?!]*/gi, safe: "tell me in the comments", why: "ኦርጋኒክ ፖስት ላይ ጋሪ ወይም ሊንክ የለም", when: organic },
  { re: /\b(?:link in (?:my |the |our )?bio|dm (?:me|us))\b|https?:\/\/\S+|\bwww\.\S+/gi, safe: "the comments", why: "ኦርጋኒክ ፖስት ላይ ጋሪ ወይም ሊንክ የለም", when: organic },
  // --- Amharic (Ethiopic has no \b, so the phrases are written out)
  { re: /(?:ማንኛውንም\s+)?(?:በሽታ|ህመም|ሕመም|ካንሰር|ስኳር በሽታ|ደም ግፊት)(?:ን|ዎችን|ዎች)?\s+(?:ሙሉ በሙሉ\s+)?(?:ይፈውሳል|ያድናል|ያጠፋል|ይከላከላል|ያስወግዳል)/g, safe: "ለዕለት ተዕለት ኑሮ ይጠቅማል", why: MED },
  { re: /ይፈውሳል|ፈዋሽ|ፈውስ/g, safe: "ይጠቅማል", why: MED },
  { re: /(?:በህክምና|በሕክምና|በሳይንስ|በዶክተሮች)\s+(?:የተረጋገጠ|የተፈቀደ|የተመሰከረለት)|(?:ዶክተሮች|ሐኪሞች)\s+የሚመክሩት/g, safe: "በጥንቃቄ የተሠራ", why: MED },
  { re: /(?:100\s?%|መቶ በመቶ|ሙሉ በሙሉ)\s+ዋስትና\s+አለው/g, safe: "በጥንቃቄ ተሠርቷል", why: GUAR },
  { re: /(?:100\s?%|መቶ በመቶ|ሙሉ በሙሉ)\s+(?:ዋስትና(?:\s+ያለው|\s+አለው)?|የተረጋገጠ|ውጤታማ|አስተማማኝ)/g, safe: "በጥንቃቄ የተሠራ", why: GUAR },
  { re: /ተአምራዊ|ተዓምራዊ|ተአምረኛ|ተአምር|ተዓምር/g, safe: "ጠቃሚ", why: MIR },
  { re: /(?:በአንድ ቀን|በአንድ ሌሊት|ወዲያውኑ)\s+(?:ውጤት|ለውጥ)/g, safe: "ጥሩ ውጤት", why: MIR },
  { re: /(?:በዓለም|ከሁሉም)\s+(?:አንደኛ|ምርጥ|ምርጡ|የተሻለ)|ቁጥር\s?(?:1|አንድ)/g, safe: "ጥሩ ምርጫ", why: TOP },
  { re: /(?:ሳያልቅ(?:ብዎ|ብህ|ብሽ|ባችሁ)?|ከማለቁ በፊት|ከማለቃቸው በፊት|ሊያልቅ ነው|ጥቂት ብቻ (?:ነው )?የቀረው|ጥቂት ብቻ ቀርቷል)/g, safe: "ዛሬውኑ", why: SCAR, when: noLimit },
  { re: /(?:በሺዎች|በሺህዎች|በሚሊዮኖች|በመቶዎች)\s+የሚቆጠሩ\s+(?:ሰዎች|ደንበኞች|ገዢዎች)|ሁሉም ሰው/g, safe: "ብዙ ጊዜ የሚቸገሩ ሰዎች", why: PROOF, when: noProof },
];

export function guard(text: string, p: Product): { text: string; hits: Hit[] } {
  const hits: Hit[] = [];
  let out = String(text || "");
  for (const r of RULES) {
    if (r.when && !r.when(p)) continue;
    out = out.replace(r.re, (m, ...rest) => {
      const at = Number(rest.find((x) => typeof x === "number") ?? 1);
      // keep a capital letter at the start of a sentence
      const safe = /^[A-Z]/.test(m) && (at === 0 || /[.!?]\s*$/.test(out.slice(0, at))) ? r.safe[0].toUpperCase() + r.safe.slice(1) : r.safe;
      hits.push({ found: m.trim(), safe, why: r.why });
      return safe;
    });
  }
  return { text: hits.length ? out.replace(/\b(a|the) (a|the) /gi, "$1 ").replace(/(^|\s)(\S+)(?:\s+\2)+(?=\s|$)/g, "$1$2").replace(/\s{2,}/g, " ").trim() : out, hits };
}

/** Numbers the script states that the seller never typed (a made-up price or statistic). */
export function unknownNumbers(texts: string[], p: Product): string[] {
  const norm = (s: string) => s.replace(/,/g, "").replace(/\.0+$/, "");
  const known = new Set((`${p.name} ${p.price} ${p.oldPrice} ${p.discount} ${p.benefits} ${p.proof} ${p.contact}`.match(/\d[\d,]*(?:\.\d+)?/g) || []).map(norm));
  return Array.from(new Set((texts.join(" ").match(/\d[\d,]*(?:\.\d+)?/g) || []).map(norm).filter((n) => !known.has(n))));
}
