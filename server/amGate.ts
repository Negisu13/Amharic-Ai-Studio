// Amharic page ONLY — "Multi-Source Verification & Auto-Fix Gate" for the "ጻፍ" writer (server/amWrite.ts).
// Pure code checks + automatic fixes: Ethiopian dates and weekdays (computed, never guessed by the model),
// hook length/completeness, Amharic punctuation, known spelling slips, glued words, institution names, number rounding.
import { ethiopian } from "./site";

export const ET_MONTHS = ["መስከረም", "ጥቅምት", "ኅዳር", "ታኅሣሥ", "ጥር", "የካቲት", "መጋቢት", "ሚያዝያ", "ግንቦት", "ሰኔ", "ሐምሌ", "ነሐሴ", "ጳጉሜ"];
export const ET_DAYS = ["እሑድ", "ሰኞ", "ማክሰኞ", "ረቡዕ", "ሐሙስ", "ዓርብ", "ቅዳሜ"];
const EN_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const EN_DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const E = "[\\u1200-\\u137F]";
const NB = `(?<!${E})`, NA = `(?!${E})`; // Ethiopic word boundaries
const NBP = `(?<=^|[^\\u1200-\\u137F]|[በየከለ]|እስከ)`; // boundary that also allows a prefix particle (በታኅሣሥ, የዲሴምበር)

// Ethiopian month spellings → month number (1–13)
const ETM_ALT: [RegExp, number][] = [
  [/መስከረም/, 1], [/ጥቅምት/, 2], [/[ኅህሕ]ዳር/, 3], [/ታ[ኅህሕ][ሣሳሠ][ሥስሰ]/, 4], [/ጥር/, 5], [/የካቲት/, 6], [/መጋቢት/, 7],
  [/ሚያ[ዝዚ]ያ/, 8], [/ግንቦት/, 9], [/ሰኔ/, 10], [/[ሐሀኀ]ምሌ/, 11], [/ነ[ሐሀ]ሴ/, 12], [/ጳጉሜ[ን]?/, 13],
];
const ETM_RX = "(መስከረም|ጥቅምት|[ኅህሕ]ዳር|ታ[ኅህሕ][ሣሳሠ][ሥስሰ]|ጥር|የካቲት|መጋቢት|ሚያ[ዝዚ]ያ|ግንቦት|ሰኔ|[ሐሀኀ]ምሌ|ነ[ሐሀ]ሴ|ጳጉሜን?)";
const etMonthNo = (s: string) => ETM_ALT.find(([rx]) => rx.test(s))?.[1] || 0;
// Gregorian month names written in Ge'ez letters
const GM_AM: [RegExp, number][] = [
  [/ጃን[ዋዩ]ዋ?ሪ/, 1], [/ፌብ[ሩሯ]ዋ?ሪ/, 2], [/ማርች/, 3], [/ኤፕ[ሪረ]ል/, 4], [/ሜይ/, 5], [/ጁን/, 6], [/ጁላይ/, 7], [/[ኦኡ]ገስት/, 8],
  [/ሴፕቴ?ም?በር|ሴፕተምበር/, 9], [/ኦክቶበር|ኦክተውበር/, 10], [/ኖቬምበር|ኖቨምበር/, 11], [/ዲሴምበር|ዲሰምበር/, 12],
];
const GM_RX = "(ጃን[ዋዩ]ዋ?ሪ|ፌብ[ሩሯ]ዋ?ሪ|ማርች|ኤፕ[ሪረ]ል|ሜይ|ጁን|ጁላይ|[ኦኡ]ገስት|ሴፕቴ?ም?በር|ሴፕተምበር|ኦክቶበር|ኦክተውበር|ኖቬምበር|ኖቨምበር|ዲሴምበር|ዲሰምበር)";
const gmNo = (s: string) => GM_AM.find(([rx]) => rx.test(s))?.[1] || 0;
const WD_RX = "(ማክሰኞ|ሰኞ|እ[ሑሁ]ድ|ረቡ[ዕእ]|[ሐሀ]ሙስ|[ዓአ]ርብ|ቅዳሜ)";
const wdNo = (s: string) => /ማክሰኞ/.test(s) ? 2 : /ሰኞ/.test(s) ? 1 : /እ[ሑሁ]ድ/.test(s) ? 0 : /ረቡ/.test(s) ? 3 : /ሙስ/.test(s) ? 4 : /ርብ/.test(s) ? 5 : 6;

type GDate = { y: number; m: number; d: number };
const eth = (g: GDate) => ethiopian(new Date(Date.UTC(g.y, g.m - 1, g.d, 0, 0)));
const wdOf = (g: GDate) => new Date(Date.UTC(g.y, g.m - 1, g.d)).getUTCDay();
const valid = (g: GDate) => g.m >= 1 && g.m <= 12 && g.d >= 1 && g.d <= 31 && g.y > 1900 && g.y < 2100 && new Date(Date.UTC(g.y, g.m - 1, g.d)).getUTCDate() === g.d;
/** Ethiopian calendar date → Gregorian (search around the Ethiopian new year; exact via the site's converter) */
export function ethToGreg(y: number, m: number, d: number): GDate | null {
  const base = Date.UTC(y + 7, 8, 11) + ((m - 1) * 30 + (d - 1)) * 86400_000;
  for (let k = -3; k <= 3; k++) {
    const t = new Date(base + k * 86400_000), e = ethiopian(t);
    if (e.year === y && e.month === m && e.day === d) return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
  }
  return null;
}
export const etText = (g: GDate) => { const e = eth(g); return `${ET_MONTHS[e.month - 1]} ${e.day} ቀን ${e.year} ዓ.ም.`; };
export const etWithDay = (g: GDate) => `${ET_DAYS[wdOf(g)]}፣ ${etText(g)}`;
const currentEtYear = () => ethiopian(new Date()).year;

export type DateFact = { g: GDate; label: string; weekday: number };
/** every calendar date named in the sources (English or Amharic, Gregorian or Ethiopian) with its true Ethiopian date and weekday */
export function dateFacts(texts: string[], publishedAt?: string): DateFact[] {
  const out = new Map<string, DateFact>();
  const pub = publishedAt && !isNaN(+new Date(publishedAt)) ? new Date(publishedAt) : new Date();
  const defY = pub.getUTCFullYear();
  const add = (g: GDate, label: string) => { if (!valid(g)) return; const k = `${g.y}-${g.m}-${g.d}`; if (!out.has(k)) out.set(k, { g, label, weekday: wdOf(g) }); };
  const mon = `(${EN_MONTHS.map((m) => m.slice(0, 3)).join("|")})[a-z]*\\.?`;
  for (const t of texts) {
    const s = t.slice(0, 40_000);
    for (const m of Array.from(s.matchAll(new RegExp(`\\b${mon}\\s+(\\d{1,2})(?!\\d)(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?`, "gi")))) add({ y: m[3] ? +m[3] : defY, m: EN_MONTHS.findIndex((x) => x.startsWith(m[1].toLowerCase())) + 1, d: +m[2] }, m[0]);
    for (const m of Array.from(s.matchAll(new RegExp(`\\b(\\d{1,2})(?!\\d)(?:st|nd|rd|th)?\\s+(?:of\\s+)?${mon}(?:,?\\s+(\\d{4}))?`, "gi")))) add({ y: m[3] ? +m[3] : defY, m: EN_MONTHS.findIndex((x) => x.startsWith(m[2].toLowerCase())) + 1, d: +m[1] }, m[0]);
    for (const m of Array.from(s.matchAll(/\b(20\d\d)-(\d\d)-(\d\d)\b/g))) add({ y: +m[1], m: +m[2], d: +m[3] }, m[0]);
    for (const m of Array.from(s.matchAll(new RegExp(`${GM_RX}\\s*(\\d{1,2})(?:\\s*ቀን)?(?:[፣,]?\\s*(\\d{4}))?`, "g")))) add({ y: m[3] ? +m[3] : defY, m: gmNo(m[1]), d: +m[2] }, m[0]);
    for (const m of Array.from(s.matchAll(new RegExp(`${ETM_RX}\\s*(\\d{1,2})(?:\\s*ቀን)?(?:[፣,/]?\\s*(\\d{4}))?`, "g")))) {
      const ey = m[3] ? +m[3] : currentEtYear(); if (ey > currentEtYear() + 1) continue;
      const g = ethToGreg(ey, etMonthNo(m[1]), +m[2]); if (g) add(g, m[0]);
    }
    for (const m of Array.from(s.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(20\d\d)\b/g))) { /* ambiguous d/m — skipped on purpose */ void m; }
  }
  // the publication day itself (stories say "on Tuesday" without the date)
  add({ y: pub.getUTCFullYear(), m: pub.getUTCMonth() + 1, d: pub.getUTCDate() }, "publication date");
  return Array.from(out.values()).slice(0, 25);
}
export const dateTable = (facts: DateFact[]) => facts.map((f) => `- ${f.label === "publication date" ? `(publication day) ${EN_MONTHS[f.g.m - 1]} ${f.g.d}, ${f.g.y}` : f.label} = ${EN_DAYS[f.weekday]} = ${etWithDay(f.g)}`).join("\n");
/** weekdays the sources actually name (English or Amharic) */
export function sourceWeekdays(texts: string[]): Set<number> {
  const s = texts.join(" ").slice(0, 120_000), out = new Set<number>();
  EN_DAYS.forEach((d, i) => { if (new RegExp(`\\b${d}\\b`, "i").test(s)) out.add(i); });
  for (const m of Array.from(s.matchAll(new RegExp(`${NB}${WD_RX}${NA}`, "g")))) out.add(wdNo(m[1]));
  return out;
}

/** dates in one Amharic output line → correct Ethiopian date; wrong weekday → corrected (returns the new line and how many fixes) */
export function fixDates(line: string, facts: DateFact[], srcDays: Set<number>): { line: string; fixes: number; unsupportedDay: boolean } {
  let l = line, fixes = 0;
  const cy = currentEtYear();
  const factEt = new Set(facts.map((f) => { const e = eth(f.g); return `${e.month}-${e.day}`; }));
  // 1) Gregorian month written in Ge'ez letters → Ethiopian date
  l = l.replace(new RegExp(`${NBP}(?:እ\\.?\\s?ኤ\\.?\\s?አ\\.?\\s*)?${GM_RX}\\s*(\\d{1,2})(?:\\s*ቀን)?(?:[፣,]?\\s*(\\d{4}))?(?:\\s*(?:ዓ\\.?\\s?ም\\.?|እ\\.?\\s?ኤ\\.?\\s?አ\\.?))?`, "g"), (all, mn, d, y) => {
    const g = { y: y ? +y : (facts[0]?.g.y || new Date().getUTCFullYear()), m: gmNo(mn), d: +d };
    if (!valid(g)) return all; fixes++; return etText(g);
  });
  // 2) Ethiopian month with a Gregorian year ("ታህሳስ 22 ቀን 2026") or a Gregorian day under an Ethiopian month name → true Ethiopian date
  l = l.replace(new RegExp(`${NBP}${ETM_RX}\\s*(\\d{1,2})(\\s*ቀን)?(?:[፣,]?\\s*(\\d{4}))?(?:\\s*(?:ዓ\\.?\\s?ም\\.?|እ\\.?\\s?ኤ\\.?\\s?አ\\.?))?`, "g"), (all, mn, d, _q, y) => {
    const em = etMonthNo(mn), day = +d;
    const gm = em === 13 ? 0 : ((em + 7) % 12) + 1; // month name loosely used for the Gregorian month (ታኅሣሥ ≈ December)
    if (y && +y > cy + 1) { const g = { y: +y, m: gm, d: day }; if (!valid(g)) return all; fixes++; return etText(g); }
    if (!factEt.has(`${em}-${day}`)) {
      const hit = facts.find((f) => f.g.m === gm && f.g.d === day && f.label !== "publication date") || facts.find((f) => f.g.m === gm && f.g.d === day);
      if (hit) { fixes++; return etText(hit.g); }
    }
    if (y && +y <= cy + 1 && !/ዓ\.?\s?ም/.test(all)) return `${all.trim()} ዓ.ም.`.replace(/ዓ\.ም\.\s*ዓ\.ም\./, "ዓ.ም.");
    return all;
  });
  // 2b) a Gregorian year marked as Ethiopian ("እስከ 2029 ዓ.ም." for a 2029 maturity) → marked Gregorian (እ.ኤ.አ.)
  l = l.replace(/(?<![\d.,])(\d{4})\s*ዓ\.?\s?ም\.?/g, (all, y) => (+y > cy + 1 ? (fixes++, `እ.ኤ.አ. ${y}`) : all));
  // 3) weekday next to a date must be that date's weekday
  let unsupportedDay = false;
  const dateRx = new RegExp(`${ETM_RX}\\s*(\\d{1,2})(?:\\s*ቀን)?(?:\\s*(\\d{4}))?`);
  const dm = l.match(dateRx);
  l = l.replace(new RegExp(`${NB}${WD_RX}${NA}`, "g"), (w) => {
    let right: number | null = null;
    if (dm) { const g = ethToGreg(dm[3] ? +dm[3] : cy, etMonthNo(dm[1]), +dm[2]); if (g) right = wdOf(g); }
    else if (!srcDays.has(wdNo(w))) {
      const real = facts.filter((f) => f.label !== "publication date");
      if (real.length === 1) right = real[0].weekday; else if (srcDays.size === 1) right = Array.from(srcDays)[0]; else unsupportedDay = true;
    }
    if (right === null || right === wdNo(w)) return w;
    fixes++; return ET_DAYS[right];
  });
  return { line: l, fixes, unsupportedDay };
}
/** Ethiopian dates in a line that are not any date named in the sources (dates may never be invented) */
export function unverifiedDates(line: string, facts: DateFact[]): string[] {
  const known = facts.map((f) => eth(f.g)), cy = currentEtYear(), out: string[] = [];
  for (const m of Array.from(line.matchAll(new RegExp(`${NBP}${ETM_RX}\\s*(\\d{1,2})(?:\\s*ቀን)?(?:[፣,]?\\s*(\\d{4}))?`, "g")))) {
    const mo = etMonthNo(m[1]), d = +m[2], y = m[3] ? +m[3] : 0;
    if (y > cy + 1) continue; // handled by fixDates
    if (!known.some((e) => e.month === mo && e.day === d && (!y || e.year === y))) out.push(m[0].trim());
  }
  return out;
}
/** remove a weekday the sources never name (used only after the model failed to fix it) */
export const dropWeekday = (l: string) => l.replace(new RegExp(`${NB}(?:ዕለተ\\s*)?${WD_RX}(?:\\s*ዕለት)?[፣,]?\\s*`, "g"), "").replace(/\s{2,}/g, " ").trim();

// ---------------------------------------------------------------- punctuation, spelling, names, numbers
const TYPOS: [RegExp, string][] = [
  [new RegExp(`${NB}ሆረዋል${NA}`, "g"), "ሆነዋል"], [new RegExp(`${NB}ማገገምቢያ${NA}`, "g"), "ማገገሚያ"], [new RegExp(`${NB}ሆናዋል${NA}`, "g"), "ሆኗል"], [/ጥቀማ/g, "ጥቅማ"],
  [new RegExp(`${NB}ለአደጋ(?:ው)?\\s+ማገቢያ${NA}`, "g"), "ለአደጋ ምላሽ"], [new RegExp(`${NB}ብቅ\\s+(?:እንደሚሉ|ብለው|ይላሉ|አሉ)${NA}`, "g"), "ቀርበው ማብራሪያ እንደሚሰጡ"],
];
// a verb glued to the word before it: "አጠናክረውቀጥለዋል" → "አጠናክረው ቀጥለዋል"
const GLUED_VERB = new RegExp(`(${E}{3,}?(?:ው|ት|ሽ|ን|ም))(ቀጥለዋል|ቀጥሏል|ቀጥላለች|ጀምረዋል|ጀምሯል|ጀምራለች|ይገኛሉ|ይገኛል|ቆይተዋል|ቆይቷል|ነበር|ነበሩ|ሰጥተዋል|አድርገዋል|ገልጸዋል)(?![\\u1200-\\u135A])`, "g"); // letters only: "።" (U+1362) may follow
// "ኢትዮጵያልዩ" → "ኢትዮጵያ ልዩ" (a name glued to the next word; real suffixes of ኢትዮጵያ are kept)
const GLUE = new RegExp(`(ኢትዮጵያ)(?=[^ንናምዊውዉ\\s።፣])(${E}{2,})`, "g");
export function punct(l: string): string {
  return l.replace(/\s*(?:::|፡፡|:\s:)\s*/g, "። ").replace(/\s+([።፣፤፥፦])/g, "$1").replace(/።\s*።/g, "።").replace(/\s{2,}/g, " ").trim();
}
export function spelling(l: string): { line: string; fixes: number } {
  let out = l, fixes = 0;
  for (const [rx, to] of TYPOS) out = out.replace(rx, () => { fixes++; return to; });
  out = out.replace(GLUE, (_a, a, b) => { fixes++; return `${a} ${b}`; });
  out = out.replace(GLUED_VERB, (_a, a, b) => { fixes++; return `${a} ${b}`; });
  return { line: out, fixes };
}
/** "ማዕከላዊ ባንክ" → "የኢትዮጵያ ብሔራዊ ባንክ" when the story is about Ethiopia's central bank */
export function institutions(l: string, nbeStory: boolean): { line: string; fixes: number } {
  if (!nbeStory) return { line: l, fixes: 0 };
  let fixes = 0;
  const out = l.replace(new RegExp(`${NB}(የ|በ|ለ|ከ|እንደ)?ማዕከላዊ(?:ው)?\\s+ባንክ`, "g"), (_a, p) => { fixes++; return `${p || "የ"}ኢትዮጵያ ብሔራዊ ባንክ`; })
    .replace(/የየኢትዮጵያ/g, "የኢትዮጵያ");
  return { line: out, fixes };
}
export const isNbeStory = (src: string) => /national bank of ethiopia|\bNBE\b|ብሔራዊ ባንክ|ብሄራዊ ባንክ/i.test(src);
/** long decimals (4+ places, e.g. 160.7764) → 2 places (160.78); 156.0000 → 156 */
export function roundLong(l: string): { line: string; fixes: number } {
  let fixes = 0;
  const out = l.replace(/(?<![\d.])(\d[\d,]*)\.(\d{4,})(?![\d])/g, (_a, i, f) => {
    fixes++; const n = Number(`${i.replace(/,/g, "")}.${f}`); let s = n.toFixed(2).replace(/\.00$/, "");
    if (i.includes(",")) { const [a, b] = s.split("."); s = Number(a).toLocaleString("en-US") + (b ? `.${b}` : ""); }
    return s;
  });
  return { line: out, fixes };
}
/** 1000000000 → 1,000,000,000 (amounts of 5+ digits are easier to read and to check) */
export function groupThousands(l: string): string {
  return l.replace(/(?<![\d.,+])(\d{5,})(?![\d,]|\.\d)/g, (n) => Number(n).toLocaleString("en-US"));
}
/** rounded forms of the source's long decimals (so the number checks accept 160.78 for 160.7764) */
export const roundedForms = (src: string) => Array.from(src.matchAll(/(\d[\d,]*)\.(\d{4,})/g)).map((m) => roundLong(m[0]).line).join(" ");

// ---------------------------------------------------------------- hook
const FRAGMENT_START = new RegExp(`^(?:እንዳ|እንደ)${E}*(?:ው|ት|ነው)[፣,]|^(?:በተጨማሪም|እንዲሁም|ይህም|ይሁን እንጂ|ሆኖም|ስለዚህ)${NA}`);
export const hookWords = (h: string) => h.trim().split(/\s+/).filter(Boolean).length;
export function hookProblems(h: string): string[] {
  const t = h.trim(), p: string[] = [];
  if (!t) return ["empty"];
  const core = t.replace(/^[^\s፦]{2,20}፦\s*/, ""); // an outlet tag ("ዋዜማ፦") is not counted
  if (hookWords(core) > 9) p.push(`it has ${hookWords(core)} words — the limit is 9`);
  if (FRAGMENT_START.test(t)) p.push("it starts with a dangling clause (e.g. \"እንዳስታወቀው፣\") — it must be one complete sentence");
  if (/[፣,፤]\s*$/.test(t)) p.push("it ends in the middle of a sentence");
  return p;
}
export const endStop = (l: string) => { const t = l.trim(); return !t || /[።?!፧]$/.test(t) ? t : `${t}።`; };

// ---------------------------------------------------------------- other checks
export const LONG_TOKEN = new RegExp(`${E}{14,}`); // very long Ethiopic "word" = usually two glued words

// ---------------- originality, tense, list length, place scope, Gregorian years ----------------
const PUN = /[።፣፤፥፦፧፨,.:;!?"'«»“”‘’()\[\]—–-]/g;
const words = (s: string) => s.replace(PUN, " ").split(/\s+/).filter(Boolean);
/** every run of n consecutive words in the sources (punctuation ignored) */
export function ngramIndex(texts: string[], n = 8): Set<string> {
  const set = new Set<string>();
  for (const t of texts) { const w = words(t); for (let i = 0; i + n <= w.length; i++) set.add(w.slice(i, i + n).join(" ")); }
  return set;
}
/** the longest stretch of ≥n words a line copies verbatim from the sources ("" if none) */
export function copiedRun(line: string, idx: Set<string>, n = 8): string {
  const w = words(line); let best = "";
  for (let i = 0; i + n <= w.length; i++) {
    if (!idx.has(w.slice(i, i + n).join(" "))) continue;
    let j = i + n; while (j < w.length && idx.has(w.slice(j - n + 1, j + 1).join(" "))) j++;
    const run = w.slice(i, j).join(" "); if (run.length > best.length) best = run; i = j - 1;
  }
  return best;
}

/** today as an Ethiopian date, e.g. "ታኅሣሥ 14 ቀን 2019 ዓ.ም." */
export const todayEt = () => { const n = new Date(); return etText({ y: n.getUTCFullYear(), m: n.getUTCMonth() + 1, d: n.getUTCDate() }); };
/** dates from the sources that are still in the future (planned / scheduled) */
export const futureFacts = (facts: DateFact[]) => { const now = Date.now() - 86400_000; return facts.filter((f) => Date.UTC(f.g.y, f.g.m - 1, f.g.d) > now); };
// completed-action endings vs. plan/future markers
const DONE_RX = /(አጠናቀ|አጠናቃ|ተጠናቀ|ተጠናቋል|ተካሂ[ዷደ]|አካሄ[ደዱ]|ተጀም[ሯረ]|ጀም[ሯረራ]|ጀመረ|አቁ[ሟማ]|አቆመ|አቆሙ|አቋረ[ጠጡ]|ተቋር[ጧጠ]|ተፈጽ[ሟመ]|ፈጸ[መሙ]|ተዘጋ|ዘጋ[ች]?|ተከፈተ|ከፈተ|ዋለ|ገባ[ች]?|ሆኗል|ሆነ)/;
const PLAN_RX = /(ይጠበቃል|ታቅ[ዷደ]|ተይ[ዟዘ]|ቀጠሮ|ይካሄዳል|ይጀመራል|ይጠናቀቃል|ታስቧል|በጊዜያዊነት|ተዘጋጅ|ዕቅድ|እቅድ|ይሆናል|(?:^|\s)(?:ሊ|የሚ)[\u1200-\u137F]+|(?:^|\s)[ይት][\u1200-\u137F]+(?:ል|ለች)[።\s]*$)/;
const PLAN_ANY = /(በጊዜያዊነት|ታቅ[ዷደ]|ይጠበቃል|ተይ[ዟዘ]|ቀጠሮ|ታስቧል|ዕቅድ|እቅድ)/;
/** a line that reports a future/planned date as if it had already happened */
export function futureAsPast(line: string, future: DateFact[]): string {
  for (const f of future) {
    const e = eth(f.g), md = `${ET_MONTHS[e.month - 1]}\\s*${e.day}(?!\\d)`;
    if (!new RegExp(md).test(line)) continue;
    const end = line.replace(/[።\s]+$/, "").split(/\s+/).slice(-3).join(" ");
    // explicit plan words anywhere in the line, or a future verb at the end; a completed verb at the end otherwise means "done"
    if (DONE_RX.test(end.split(/\s+/).slice(-2).join(" ")) && !PLAN_ANY.test(line) && !PLAN_RX.test(end)) return `${ET_MONTHS[e.month - 1]} ${e.day}`;
  }
  return "";
}

/** a line that lists too many items (6+ parts separated by ፣) */
export const longList = (line: string) => line.split("፣").length >= 6;

const ETH_NORM = (s: string) => s.replace(/[ሐኀ]/g, "ሀ").replace(/[ሑኁ]/g, "ሁ").replace(/[ሒኂ]/g, "ሂ").replace(/[ሓኃ]/g, "ሃ").replace(/[ሔኄ]/g, "ሄ").replace(/[ሕኅ]/g, "ህ").replace(/[ሖኆ]/g, "ሆ").replace(/ሠ/g, "ሰ").replace(/ሡ/g, "ሱ").replace(/ሢ/g, "ሲ").replace(/ሣ/g, "ሳ").replace(/ሤ/g, "ሴ").replace(/ሥ/g, "ስ").replace(/ሦ/g, "ሶ").replace(/ዐ/g, "አ").replace(/ዑ/g, "ኡ").replace(/ዒ/g, "ኢ").replace(/ዓ/g, "ኣ").replace(/ዔ/g, "ኤ").replace(/ዕ/g, "እ").replace(/ዖ/g, "ኦ").replace(/ፀ/g, "ጸ").replace(/ፁ/g, "ጹ").replace(/ፂ/g, "ጺ").replace(/ፃ/g, "ጻ").replace(/ፄ/g, "ጼ").replace(/ፅ/g, "ጽ").replace(/ፆ/g, "ጾ");
const ZONE_GENERIC = /^(ዞን|ዞኖች|ልዩ|በልዩ|በዞኑ|የዞኑ|ሁሉም|በሁሉም|በተለያዩ|ተለያዩ|በሌሎች|ሌሎች|በሁለቱ|ሁለቱ|በእነዚህ|እነዚህ|በዚሁ|በዚህ|አስተዳደር|ምሥራቅ|ምዕራብ|ሰሜን|ደቡብ|ማዕከላዊ|በምሥራቅ|በምዕራብ|በሰሜን|በደቡብ)$/;
/** names of the zones the (Amharic) sources limit a measure to, e.g. "ሐረርጌ" from "በምሥራቅና በምዕራብ ሐረርጌ ዞኖች" */
export function zoneNames(src: string): string[] {
  const out = new Set<string>();
  for (const m of Array.from(src.matchAll(/([\u1200-\u137F]{2,})\s+ዞ(?:ን|ኖች)/g))) { const w = m[1].replace(/^[በየከለ](?=[\u1200-\u137F]{3,})/, ""); if (!ZONE_GENERIC.test(m[1]) && !ZONE_GENERIC.test(w)) out.add(w); }
  return Array.from(out).slice(0, 6);
}
/** zone names from the sources that the script dropped entirely (the measure was widened to a whole region) */
export function droppedZones(src: string, script: string): string[] {
  const names = zoneNames(src); if (!names.length) return [];
  const s = ETH_NORM(script);
  return names.some((n) => s.includes(ETH_NORM(n))) ? [] : names;
}

/** zone-level limits in the sources that the script widened to a whole region */
export function widenedScope(src: string, script: string): boolean {
  const zones = (src.match(/ዞኖች|ዞን|\bzones?\b/gi) || []).length;
  return zones >= 2 && !/ዞን|ዞኖች/.test(script) && /ክልል/.test(script);
}

/** Gregorian years written without a marker in Amharic text → "እ.ኤ.አ. 2027" (years later than next Ethiopian year are certainly Gregorian) */
const UNIT_AFTER = /^\s*(ብር|ዶላር|ዩሮ|ሜትር|ኪሎ|ሄክታር|ቶን|ሊትር|ኩንታል|በመቶ|ሚሊዮን|ቢሊዮን|ሺህ|ሰው|ሰዎች|ዜጎች|ሠራተኞች|ሰራተኞች|ተማሪዎች|ቤተሰብ|ቤቶች|ተሽከርካሪ|መኪኖች|ካሬ)/;
export function gregYears(line: string): { line: string; fixes: number } {
  const cy = currentEtYear(); let fixes = 0;
  const l = line.replace(/(^|[^\d,./\u1200-\u137F]|[በከየለ]|እስከ)(\d{4})(?![\d,./]|\s*ዓ\.?\s?ም)/g, (all, pre, y, off, s) => {
    const Y = +y; if (Y <= cy + 1 || Y > 2100) return all;
    const before = s.slice(Math.max(0, off - 16), off + pre.length);
    if (/እ\.?\s?ኤ\.?\s?አ/.test(before)) return all; // "እ.ኤ.አ." already written just before the year
    if (UNIT_AFTER.test(s.slice(off + all.length))) return all; // an amount, not a year
    fixes++; return `${pre}እ.ኤ.አ. ${y}`;
  });
  // tidy doubled markers: "እ.ኤ.አ. በእ.ኤ.አ. 2027" / "እ.ኤ.አ. በ2027" → "በእ.ኤ.አ. 2027"
  const l2 = l.replace(/እ\.?\s?ኤ\.?\s?አ\.?\s*(በ|ከ|እስከ\s?|የ)?\s*(?:እ\.?\s?ኤ\.?\s?አ\.?\s*)?(?=\d{4})/g, (_m, pre) => `${(pre || "").trim()}እ.ኤ.አ. `);
  return { line: l2, fixes: fixes + (l2 !== l ? 1 : 0) };
}

// ---------------- long fee / tax lists spread over several lines; law numbers ----------------
const FEE_RX = /(ታክስ|ግብር|መዋጮ|ተቆራጭ|ክፍያ|ቀረጥ|ቀረጥ|ዕዳ|ገቢ|fee|levy|levies|tax)/gi;
const items = (l: string) => l.split(/፣|\s(?:እና|ና)\s|(?<=[\u1200-\u137F])ና\s/).filter((p) => /(ታክስ|ግብር|መዋጮ|ተቆራጭ|ክፍያ|ቀረጥ|fee|levy|tax)/i.test(p)).length;
const FEE_LINE = /(ተቆራጭ|መዋጮ|ተጨማሪ ክፍያ|ገቢ እንዲሆን|ታክስ|ክፍያ|ቀረጥ|ግብር|levy|levies|fee|tax)/i;
/** 3+ consecutive lines about payments/deductions/taxes (in a deduction story also any line with "በመቶ"/"ብር") → {from,to,count} */
export function feeListRun(body: string[], deductionStory = false): { from: number; to: number; count: number } | null {
  const isFee = (l: string) => FEE_LINE.test(l) || (deductionStory && /በመቶ|(?:\d|ሺህ|ሚሊዮን)\s*ብር/.test(l));
  let best: { from: number; to: number; count: number } | null = null;
  for (let i = 0; i < body.length; i++) {
    let j = i, n = 0;
    while (j < body.length && isFee(body[j])) { n += Math.max(1, items(body[j])); j++; }
    if (j - i >= 3 && (!best || j - i > best.to - best.from + 1)) best = { from: i, to: j - 1, count: n };
    if (j > i) i = j - 1;
  }
  return best;
}
/** a total the sources state for a list, e.g. "17 የሚጠጉ የገቢ ምንጮች" → "17" */
export function listTotals(src: string): string[] {
  const out = new Set<string>();
  for (const m of Array.from(src.matchAll(/(\d{1,3})\s*(?:የሚጠጉ|ገደማ|ያህል|በላይ|ያክል)?\s*(?:የገቢ\s+ምንጮች|የገቢ\s+አይነቶች|የገቢ\s+ዓይነቶች|ዓይነት|አይነት|ዓይነቶች|አይነቶች|ታክሶች|መዋጮዎች|ክፍያዎች|ተቆራጮች)/g))) out.add(m[1]);
  for (const m of Array.from(src.matchAll(/(\d{1,3})\s+(?:different\s+|kinds of\s+|types of\s+)?(?:taxes|levies|fees|contributions|deductions|revenue sources)/gi))) out.add(m[1]);
  return Array.from(out).slice(0, 4);
}

// heavy news concepts the model must not add when no source mentions them
const CONCEPTS: [RegExp, RegExp, string][] = [
  [/የ?ዋጋ\s*ንረት|ግሽበት|ኢንፍሌሽን/, /ዋጋ\s*ንረት|ግሽበት|ኢንፍሌሽን|inflation|price rise|rising prices/i, "የዋጋ ንረት"],
  [/እገዳ|ታገደ|ታግዷል/, /እገዳ|ታገደ|ታግዷል|ከልክ|ban|suspend|prohibit/i, "እገዳ"],
  [/ማዕቀብ|ማእቀብ/, /ማዕቀብ|ማእቀብ|sanction/i, "ማዕቀብ"],
  [/[አዓ]መፅ|[አዓ]መጽ|ሁከት|ብጥብጥ/, /[አዓ]መፅ|[አዓ]መጽ|ሁከት|ብጥብጥ|riot|unrest|violence|clash/i, "አመፅ/ሁከት"],
  [/ረሃብ|ርሃብ/, /ረሃብ|ርሃብ|famine|starv/i, "ረሃብ"],
  [/ሙስና/, /ሙስና|corrupt/i, "ሙስና"],
  [/ኪሳራ|ክስረት/, /ኪሳራ|ክስረት|loss|bankrupt/i, "ኪሳራ"],
  [/ጦርነት/, /ጦርነት|war\b|fighting/i, "ጦርነት"],
];
export function addedConcepts(line: string, src: string): string[] {
  return CONCEPTS.filter(([out, inSrc]) => out.test(line) && !inSrc.test(src)).map(([, , label]) => label);
}
/** last resort: drop an unsupported "price inflation" from a phrase ("ከባድ የምግብ ዋጋ ንረትና ቀውስ" → "ከባድ የምግብ ቀውስ") */
export const dropInflation = (l: string) => l.replace(/(?:የ)?ዋጋ\s*ንረት(?:ና|\s+እና)?\s*/g, "").replace(/\s{2,}/g, " ").trim();

/** 3+ consecutive lines that open with the same word ("ዩኒሴፍ … ዩኒሴፍ … ዩኒሴፍ …") */
export function sameOpenings(body: string[]): { from: number; to: number; word: string } | null {
  const first = (l: string) => (l.trim().split(/\s+/)[0] || "").replace(/[፣።,]/g, "").replace(/^(?:በ|የ|ከ|ለ)(?=[\u1200-\u137F]{3,})/, "");
  for (let i = 0; i + 2 < body.length; i++) { const w = first(body[i]); if (w.length < 2) continue; let j = i + 1; while (j < body.length && first(body[j]) === w) j++; if (j - i >= 3) return { from: i, to: j - 1, word: w }; }
  return null;
}
/** the opening names the country/actor instead of a vague "ሀገሪቱ" */
export const vagueOpening = (l: string) => /^(?:[^\s]+\s+){0,3}(?:ሀገሪቱ|አገሪቱ|ሃገሪቱ)/.test(l.trim()) && !/ኢትዮጵያ/.test(l);
/** proclamation / regulation / directive numbers named in the sources, e.g. "1386/2017" */
export function lawNumbers(src: string): string[] {
  const out = new Set<string>();
  for (const m of Array.from(src.matchAll(/(?:አዋጅ|ደንብ|መመሪያ|proclamation|regulation|directive)[^\d\n]{0,14}?(\d{2,4}\s?\/\s?\d{2,4})/gi))) out.add(m[1].replace(/\s/g, ""));
  return Array.from(out).slice(0, 6);
}
/** spelled-out Amharic numbers before "በመቶ" → digits ("አምስት በመቶ" → "5 በመቶ") */
const AM_NUM: Record<string, number> = { "አንድ": 1, "ሁለት": 2, "ሦስት": 3, "ሶስት": 3, "አራት": 4, "አምስት": 5, "ስድስት": 6, "ሰባት": 7, "ስምንት": 8, "ዘጠኝ": 9, "አሥር": 10, "አስር": 10, "አሥራ አምስት": 15, "አስራ አምስት": 15, "ሃያ": 20, "ሀያ": 20, "ሠላሳ": 30, "ሰላሳ": 30, "አርባ": 40, "ሃምሳ": 50, "ሀምሳ": 50, "መቶ": 100 };
export function percentDigits(l: string): { line: string; fixes: number } {
  let fixes = 0;
  const keys = Object.keys(AM_NUM).sort((a, b) => b.length - a.length).join("|");
  const line = l.replace(new RegExp(`(^|\\s|[በከየለ])(${keys})\\s+በመቶ`, "g"), (_a, pre, w) => { fixes++; return `${pre}${AM_NUM[w]} በመቶ`; });
  const line2 = line.replace(/(\d(?:[\d.,]*\d)?)\s*%/g, (_a, n) => { fixes++; return `${n} በመቶ`; });
  return { line: line2, fixes };
}

/** typed law references in the sources: [{kind:"አዋጅ"|"ደንብ"|"መመሪያ", no:"1386/2017"}] */
export function lawRefs(src: string): { kind: string; no: string }[] {
  const out: { kind: string; no: string }[] = [];
  const kindOf = (w: string) => (/አዋጅ|proclamation/i.test(w) ? "አዋጅ" : /ደንብ|regulation/i.test(w) ? "ደንብ" : "መመሪያ");
  for (const m of Array.from(src.matchAll(/(አዋጅ|ደንብ|መመሪያ|proclamation|regulation|directive)[^\d\n]{0,14}?(\d{2,4}\s?\/\s?\d{2,4})/gi))) {
    const no = m[2].replace(/\s/g, ""); if (!out.some((x) => x.no === no)) out.push({ kind: kindOf(m[1]), no });
  }
  return out.slice(0, 6);
}
/** last resort: put a missing law number right after the first bare mention of its kind ("ደንብ" → "ደንብ ቁጥር 576/2018") */
export function insertLawNumbers(body: string[], refs: { kind: string; no: string }[]): { body: string[]; fixes: number } {
  let fixes = 0; const out = [...body];
  for (const r of refs) {
    if (out.join(" ").replace(/\s/g, "").includes(r.no)) continue;
    const rx = new RegExp(`(${r.kind}(?:ው|ዎች|ዎቹ)?)(?!\\s*ቁጥር)`);
    const k = out.findIndex((l) => rx.test(l) && !/\d{2,4}\/\d{2,4}/.test(l));
    if (k < 0) continue;
    out[k] = out[k].replace(rx, (_a, w) => `${r.kind} ቁጥር ${r.no}${w.slice(r.kind.length) ? "" : ""}`); fixes++;
  }
  return { body: out, fixes };
}
/** short Amharic label for a remaining problem (shown to the creator only in the sources panel) */
export function problemLabel(p: string): string {
  const L: [RegExp, string][] = [
    [/copied word for word/, "ከምንጩ ቃል በቃል የተገለበጠ ሐረግ"], [/future\/planned date/, "የወደፊት ቀን በኃላፊ ጊዜ ተጽፏል"], [/zone/, "የዞን ገደብ/ስም ጠፍቷል"],
    [/law\/regulation/, "የአዋጅ/ደንብ ቁጥር ጠፍቷል"], [/payments\/deductions|lists too many/, "ረጅም የክፍያ/ታክስ ዝርዝር"], [/keep the total/, "የዝርዝሩ ጠቅላላ ቁጥር ጠፍቷል"],
    [/concept no source/, "በምንጩ የሌለ ፅንሰ-ሐሳብ ተጨምሯል"], [/in a row start/, "ተከታታይ ዓረፍተ ነገሮች በአንድ ቃል ይጀምራሉ"], [/ሀገሪቱ/, "መክፈቻው «ሀገሪቱ» ብቻ ይላል"],
    [/name the outlet/, "የምንጩ ሚዲያ ስም አልተጠቀሰም"], [/discount|profitable/, "ትርጉም የሚቀይር ቃል"], [/weekday/, "ያልተረጋገጠ የሳምንት ቀን"], [/date\(s\) not in/, "በምንጩ የሌለ ቀን"],
    [/numbers not in/, "በምንጩ የሌለ ቁጥር"], [/wrong unit/, "የተሳሳተ መለኪያ"], [/foreign letters/, "የውጭ ፊደል/ያልተተረጎመ ቃል"], [/glued/, "የተጣበቁ ቃላት"],
  ];
  return (L.find(([rx]) => rx.test(p)) || [, "የቋንቋ/የሃክ ችግር"])[1] as string;
}
