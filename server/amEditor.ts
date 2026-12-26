// Amharic page ONLY: a second-pass "broadcast editor" (ETV/EBC style) that cleans a finished script before the voice is
// made. Separate module: one free Gemini call (the existing llmJSON), with guards so it can only improve the wording —
// facts, numbers, names and the number of lines never change. If the model is unavailable, the fixed rules below still run.
import type { Express, Request, Response } from "express";

type Ctx = { llmJSON: (s: string, p: string) => Promise<any>; fail: (res: Response, e: any) => void };
type Sc = { title?: string; hook?: string; body?: string[]; cta?: string; [k: string]: any };

const ETH = /[\u1200-\u137F]/;
/** literal-translation slips the editor always fixes (also applied when the model is down) */
const PHRASES: [RegExp, string][] = [
  [/የቀንዱ\s+አፍሪካ/g, "የአፍሪካ ቀንድ"], [/የአፍሪካ\s+ቀንዱ/g, "የአፍሪካ ቀንድ"],
  [/የክልል\s+ወጣቶች\s+መድረክ/g, "ቀጠናዊ የወጣቶች መድረክ"],
  [/በፖሊሲ\s+ማቀናጀት/g, "በፖሊሲ ቀረጻ"],
  [/በፈረንጅ\s*(?:አመታት|ዓመታት|አመት|ዓመት|አቆጣጠር)\s*(?:በ)?(\d{4})/g, "እ.ኤ.አ. በ$1"],
  [/በፈረንጆ(?:ቹ|ች)\s*(?:አቆጣጠር|ዘመን\s*አቆጣጠር)\s*(?:በ)?(\d{4})/g, "እ.ኤ.አ. በ$1"],
  [/የተወጣው/g, "የወጣው"],
];
const leadIn = (x: string) => { let t = x; for (let k = 0; k < 2; k++) t = t.replace(/^\s*[^\s:：፡፦።]{1,24}(?:\s+[^\s:：፡፦።]{1,24}){0,2}\s*[:：፡፦]+(?!\d)\s*[-–—]*\s*(?=\S)/, ""); return t; };
/** "(ENA)", "(UNEP)", "( UN )" after an Amharic name: the voice would read the Latin letters — drop them */
const noLatinParens = (x: string) => x.replace(/\s*[(（]\s*[A-Za-z][A-Za-z0-9 .&'\-]{0,24}\s*[)）]/g, "");
const tidy = (x: string) => { let t = noLatinParens(String(x || "")); for (const [re, b] of PHRASES) t = t.replace(re, b); return t.replace(/\s{2,}/g, " ").replace(/\s+([።፣፤])/g, "$1").trim(); };

const ATTR = /^(.{3,60}?)\s+(?:እንደዘገበው|እንዳስታወቀው|እንደገለጸው|እንደዘገበ)[፣,]?\s*/;
/** the outlet is credited once: a later line that opens with the same "X እንደዘገበው፣" loses that opening */
function dedupeSource(body: string[]): string[] {
  let seen = "";
  return body.map((l, i) => {
    const m = l.match(ATTR);
    if (!m) return l;
    const who = m[1].replace(/^የ/, "").trim();
    if (!seen) { seen = who; return l; }
    if (i > 0 && who === seen) { const rest = l.slice(m[0].length).trim(); return rest.split(/\s+/).length >= 4 ? rest : l; }
    return l;
  });
}
const nums = (l: string) => (l.match(/\d[\d,.]*\d|\d/g) || []).map((n) => n.replace(/,/g, "")).sort().join("|");

const EDITOR = `You are the senior Amharic news editor of a national broadcaster (ETV / EBC / Fana). You receive a finished Amharic TV news script and return the same script, line by line, edited to broadcast quality. Edit ONLY the language:
- Fix literal / word-for-word translations into the standard Amharic news term (e.g. "የቀንዱ አፍሪካ" → "የአፍሪካ ቀንድ", "የክልል ወጣቶች መድረክ" → "ቀጠናዊ የወጣቶች መድረክ", "በፖሊሲ ማቀናጀት" → "በፖሊሲ ቀረጻ", "በፈረንጅ አመታት 2019" → "እ.ኤ.አ. በ2019", "የተወጣው ሪፖርት" → "የወጣው ሪፖርት"). Replace any invented or non-standard word with a common, correct one.
- Remove English acronyms in brackets after an Amharic name — "(ENA)", "(UNEP)", "(UN)" — the voice reads Amharic only. Keep the Amharic name.
- Credit the source ONCE: if one line says "የኢትዮጵያ ዜና አገልግሎት እንደዘገበው፣", do not repeat that attribution in later lines.
- "title" and "hook" start directly with the sentence — never with a tag ending in ":" "፦" or ":-".
- Keep formal, smooth, natural Amharic, clear subject + verb, each line ending with ።.
NEVER change a fact, number, date, name, place, quantity or unit; never add or drop information; keep exactly the same number of body lines in the same order; Ge'ez script only.
Return JSON only: {"title":"...","hook":"...","body":["..."]}`;

export async function editAmScript(sc: Sc, llmJSON: Ctx["llmJSON"] | null): Promise<{ script: Sc; ai: boolean; changed: number }> {
  const body0 = (Array.isArray(sc.body) ? sc.body : []).map((x) => String(x || ""));
  let title = String(sc.title || ""), hook = String(sc.hook || ""), body = body0.slice(), ai = false;
  if (llmJSON && [title, hook, ...body].some((x) => ETH.test(x))) {
    try {
      const r = await llmJSON(EDITOR, `Script:\n${JSON.stringify({ title, hook, body })}`);
      const rb = Array.isArray(r?.body) ? r.body.map((x: any) => String(x || "").trim()) : [];
      // guards: a line is taken only if it stays Amharic, keeps its numbers and keeps a sensible length
      const ok = (a: string, b: string) => !!b && ETH.test(b) && nums(a) === nums(b) && b.length >= a.length * 0.6 && b.length <= a.length * 1.4 + 10;
      if (rb.length === body.length) { body = body.map((l, i) => (ok(l, rb[i]) ? rb[i] : l)); ai = true; }
      if (ok(title, String(r?.title || "").trim())) title = String(r.title).trim();
      if (ok(hook, String(r?.hook || "").trim())) hook = String(r.hook).trim();
    } catch { /* model unavailable: the fixed rules below still run */ }
  }
  title = tidy(leadIn(title)).replace(/[።]+$/, ""); hook = tidy(leadIn(hook));
  body = dedupeSource(body.map(tidy)).filter(Boolean);
  const cta = sc.cta ? tidy(String(sc.cta)) : sc.cta;   // the sign-off line: only the fixed rules
  const out = { ...sc, title, hook, body, cta };
  const changed = [title !== sc.title, hook !== sc.hook, cta !== sc.cta, ...body.map((l, i) => l !== body0[i])].filter(Boolean).length;
  return { script: out, ai, changed };
}

export function registerAmEditor(app: Express, ctx: Ctx) {
  app.post("/api/amharic/polish", async (req: Request, res: Response) => {
    try {
      const sc = req.body?.script;
      if (!sc || typeof sc !== "object") return res.status(400).json({ message: "ስክሪፕት አልተገኘም" });
      res.json(await editAmScript(sc, ctx.llmJSON));
    } catch (e) { ctx.fail(res, e); }
  });
}
