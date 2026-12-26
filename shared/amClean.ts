// Amharic news script cleanup — used ONCE on the script before the voice is made, and the cleaned script is what the
// screen shows. So the words the anchor reads and the words on screen are the same string (single source of truth).
// Only abbreviations and symbols the voice stumbles on are changed; the story's own words are never rewritten.

/** Abbreviations read in full (longest first so "ጠ/ሚኒስትር" wins over "ጠ/ሚ"). */
const ABBR: [RegExp, string][] = ([
  ["ጠ/ሚኒስትር", "ጠቅላይ ሚኒስትር"], ["ጠ/ሚ", "ጠቅላይ ሚኒስትር"], ["ዶ/ር", "ዶክተር"], ["ፕ/ር", "ፕሮፌሰር"], ["ወ/ሮ", "ወይዘሮ"], ["ወ/ሪት", "ወይዘሪት"],
  ["ዓ.ም.", "ዓመተ ምሕረት"], ["ዓ.ም", "ዓመተ ምሕረት"], ["ዓ.ዓ.", "ዓመተ ዓለም"], ["አ.አ.", "አዲስ አበባ"], ["ኪ.ሜ", "ኪሎ ሜትር"], ["ኪ.ግ", "ኪሎ ግራም"],
  ["ም/ቤት", "ምክር ቤት"], ["ም/ል", "ምክትል"], ["ት/ቤት", "ትምህርት ቤት"], ["ፍ/ቤት", "ፍርድ ቤት"], ["ጽ/ቤት", "ጽሕፈት ቤት"], ["ሆ/ል", "ሆስፒታል"],
  ["ኮ/ል", "ኮሎኔል"], ["ሻ/ል", "ሻምበል"], ["ሌ/ጄ", "ሌተናል ጄኔራል"], ["ብ/ጄ", "ብርጋዴር ጄኔራል"], ["ሜ/ጄ", "ሜጀር ጄኔራል"], ["ፊ/ማ", "ፊልድ ማርሻል"],
] as [string, string][]).sort((a, b) => b[0].length - a[0].length).map(([a, b]) => [new RegExp(a.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"), "g"), b]);

/** Acronyms written as words — only as a whole word, with an optional prefix (የ/በ/ለ/ከ/እንደ) and suffix (ን/ም/ና/ው). */
const WORD_ABBR: [string, string][] = [
  ["ተመድ", "የተባበሩት መንግሥታት ድርጅት"], ["ኢሰመኮ", "የኢትዮጵያ ሰብዓዊ መብቶች ኮሚሽን"], ["ኢዜአ", "የኢትዮጵያ ዜና አገልግሎት"],
  ["ኢጋድ", "የምሥራቅ አፍሪካ የበይነ መንግሥታት ባለሥልጣን"],
];
const B0 = "(^|[\\s፣፤።(])", B1 = "(?=$|[\\s፣፤።?!)])";
const WORD_RE = WORD_ABBR.map(([a, full]) => [new RegExp(`${B0}(የ|በ|ለ|ከ|እንደ)?${a}(ን|ም|ና|ው)?${B1}`, "g"), full] as [RegExp, string]);

export function cleanAmScript(text: string): string {
  let t = String(text || "");
  if (!/[\u1200-\u139F]/.test(t)) return t.trim();
  t = t.replace(/[“”„"«»‹›‘’`]/g, "");
  for (const [re, b] of ABBR) t = t.replace(re, b);
  for (const [re, full] of WORD_RE) t = t.replace(re, (_m, pre: string, px?: string, sx?: string) => `${pre}${px ? px + full.replace(/^የ/, "") : full}${sx || ""}`);
  t = t
    .replace(/\r/g, "")
    .replace(/::/g, "።")
    .replace(/\s*(\.{3,}|…)\s*/g, "፣ ")                                   // "..." → a short pause
    .replace(/\s+[—–-]{1,2}\s+/g, "፣ ")                                   // spaced dashes between words
    .replace(/\s*[—–]\s*/g, "፣ ")                                          // em/en dash anywhere
    .replace(/(?<=[\u1200-\u139F])-(?=[\u1200-\u139F])/g, " ")             // hyphen inside Ge'ez words
    .replace(/(?<![\d])\/(?![\d])/g, " ")                                  // a slash left between words (dates 12/5 stay)
    .replace(/[“”„"«»‹›‘’`]/g, "")
    .replace(/\s*[|•·*#_~^]+\s*/g, " ")
    .replace(/\s*([።፣፤])(\s*\1)+/g, "$1")                                 // doubled punctuation (።። → ።)
    .replace(/፣\s*(?=[።?!])/g, "")
    .replace(/\s+([።፣፤?!])/g, "$1")
    .replace(/([።፣፤?!])(?=\S)/g, "$1 ")
    .replace(/[ \t]+/g, " ")
    .replace(/^\s*[፣፤]\s*/, "")
    .trim();
  return t;
}
