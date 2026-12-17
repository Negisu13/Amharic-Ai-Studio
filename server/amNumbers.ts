// Spoken-Amharic preprocessor for TTS: digits, %, currency, ordinals and times become words,
// so the voice never reads "3000" digit by digit. On-screen text keeps the digits; only the audio uses this.

const ONES = ["", "አንድ", "ሁለት", "ሦስት", "አራት", "አምስት", "ስድስት", "ሰባት", "ስምንት", "ዘጠኝ"];
const TENS = ["", "አስር", "ሃያ", "ሠላሳ", "አርባ", "ሃምሳ", "ስልሳ", "ሰባ", "ሰማንያ", "ዘጠና"];

function under1000(n: number): string {
  const h = Math.floor(n / 100), r = n % 100, t = Math.floor(r / 10), o = r % 10;
  const out: string[] = [];
  if (h) out.push(h === 1 ? "መቶ" : `${ONES[h]} መቶ`);
  if (t === 1) out.push(o ? `አስራ ${ONES[o]}` : "አስር");
  else { if (t) out.push(TENS[t]); if (o) out.push(ONES[o]); }
  return out.join(" ");
}

/** 2026 -> "ሁለት ሺህ ሃያ ስድስት", 3000 -> "ሦስት ሺህ", 15 -> "አስራ አምስት". */
export function amNumber(n: number): string {
  if (!Number.isFinite(n)) return "";
  if (n < 0) return `አሉታዊ ${amNumber(-n)}`;
  n = Math.floor(n);
  if (n === 0) return "ዜሮ";
  const scales: [number, string][] = [[1e12, "ትሪሊዮን"], [1e9, "ቢሊዮን"], [1e6, "ሚሊዮን"], [1e3, "ሺህ"]];
  const out: string[] = [];
  for (const [v, w] of scales) {
    if (n >= v) { const q = Math.floor(n / v); out.push(v === 1e3 && q === 1 ? "አንድ ሺህ" : `${amNumber(q)} ${w}`); n %= v; }
  }
  if (n) out.push(under1000(n));
  return out.join(" ").replace(/\s+/g, " ").trim();
}

const ORD: Record<string, string> = {
  "አንድ": "አንደኛ", "ሁለት": "ሁለተኛ", "ሦስት": "ሦስተኛ", "አራት": "አራተኛ", "አምስት": "አምስተኛ", "ስድስት": "ስድስተኛ",
  "ሰባት": "ሰባተኛ", "ስምንት": "ስምንተኛ", "ዘጠኝ": "ዘጠነኛ", "አስር": "አስረኛ", "ሺህ": "ሺኛ",
};
/** 1ኛ -> "አንደኛ", 15ኛ -> "አስራ አምስተኛ", 20ኛ -> "ሃያኛ". */
export function amOrdinal(n: number): string {
  const w = amNumber(n).split(" ");
  const last = w.pop() || "";
  return [...w, ORD[last] || `${last}ኛ`].join(" ");
}

function amDecimal(s: string): string {
  const [i, f = ""] = s.split(".");
  const whole = amNumber(Number(i));
  if (!f) return whole;
  // "3.5" -> ሦስት ነጥብ አምስት, "2.75" -> ሁለት ነጥብ ሰባ አምስት, "1.05" / long fractions -> digit by digit
  const frac = f.length <= 2 && !f.startsWith("0") ? amNumber(Number(f)) : f.split("").map((d) => (d === "0" ? "ዜሮ" : ONES[+d])).join(" ");
  return `${whole} ነጥብ ${frac}`;
}

const ABBR: [string, string][] = [
  ["ዓ.ም.", "ዓመተ ምሕረት"], ["ዓ.ም", "ዓመተ ምሕረት"], ["ዓ.ዓ.", "ዓመተ ዓለም"], ["ዶ/ር", "ዶክተር"], ["ጠ/ሚ", "ጠቅላይ ሚኒስትር"], ["ጠ/ሚኒስትር", "ጠቅላይ ሚኒስትር"],
  ["ወ/ሮ", "ወይዘሮ"], ["ወ/ሪት", "ወይዘሪት"], ["ፕ/ር", "ፕሮፌሰር"], ["አ.አ.", "አዲስ አበባ"], ["ኪ.ሜ", "ኪሎ ሜትር"], ["ኪ.ግ", "ኪሎ ግራም"],
];
const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const clean = (x: string) => x.replace(/,/g, "");

/** Rewrite every number in Amharic text as spoken words. English (Latin) text is returned unchanged. */
export function speakableAmharic(text: string): string {
  let s = String(text || "");
  const eth = (s.match(/[\u1200-\u139f]/g) || []).length, lat = (s.match(/[A-Za-z]/g) || []).length;
  if (eth < lat) return s; // English script: the English voice reads numbers itself
  // common written abbreviations, read in full
  for (const [a, b] of ABBR) s = s.split(a).join(b);
  s = s
    // times 7:30 -> "ሰባት ሰዓት ከሠላሳ ደቂቃ"
    .replace(/\b(\d{1,2}):(\d{2})\b(\s*ሰዓት)?/g, (_, h, m) => `${amNumber(+h)} ሰዓት${+m ? ` ከ${amNumber(+m)} ደቂቃ` : ""}`)
    // ranges 2018-2019 / 10–15 -> "ከ… እስከ …"
    .replace(new RegExp(`(?:ከ\\s*)?(${NUM})\\s*[-–—]\\s*(${NUM})`, "g"), (_, a, b) => `ከ${amDecimal(clean(a))} እስከ ${amDecimal(clean(b))}`)
    // currency signs
    .replace(new RegExp(`\\$\\s*(${NUM})`, "g"), (_, a) => `${amDecimal(clean(a))} ዶላር`)
    .replace(new RegExp(`€\\s*(${NUM})`, "g"), (_, a) => `${amDecimal(clean(a))} ዩሮ`)
    .replace(new RegExp(`£\\s*(${NUM})`, "g"), (_, a) => `${amDecimal(clean(a))} ፓውንድ`)
    // percent
    .replace(new RegExp(`(${NUM})\\s*%`, "g"), (_, a) => `${amDecimal(clean(a))} በመቶ`)
    // ordinals 1ኛ / 3rd
    .replace(/(\d+)\s*(?:ኛ|st|nd|rd|th)\b/g, (_, a) => amOrdinal(+a))
    .replace(/(\d+)ኛ/g, (_, a) => amOrdinal(+a))
    // anything left
    .replace(new RegExp(NUM, "g"), (a) => amDecimal(clean(a)))
    .replace(/%/g, " በመቶ")
    .replace(/\s{2,}/g, " ");
  return s.trim();
}
