// Full Mode ONLY: 3 title + 3 hook suggestions for a pasted Amharic text (one free Gemini call). Suggestions only —
// the body and CTA are never sent back or changed. Any failure returns empty lists, so Full Mode is never blocked.
import type { Express, Request, Response } from "express";

type Ctx = { llmJSON: (s: string, p: string) => Promise<any> };
const ETH = /[\u1200-\u137F]/;
const leadIn = (x: string) => { let t = x; for (let k = 0; k < 2; k++) t = t.replace(/^\s*[^\s:：፡፦።]{1,24}(?:\s+[^\s:：፡፦።]{1,24}){0,2}\s*[:：፡፦]+(?!\d)\s*[-–—]*\s*(?=\S)/, ""); return t; };
const clean = (x: any, max: number) => leadIn(String(x || "").replace(/[“”"«»]/g, "").replace(/\s*[(（]\s*[A-Za-z][A-Za-z0-9 .&'\-]{0,24}\s*[)）]/g, "").replace(/\s{2,}/g, " ").trim()).slice(0, max);
const SYS = `You are the senior headline editor of an Ethiopian national broadcaster (ETV / EBC / Fana). Write in formal, natural, broadcast-grade Amharic (Ge'ez script only). Never invent a fact, number, name or place that is not in the text. Never start with a tag ending in ":" "፦" or ":-" (no "ሰበር፦", "BBC:-", "የኢትዮጵያ፦"). No English acronyms in brackets. Output JSON only.`;

export function registerAmHeadlines(app: Express, ctx: Ctx) {
  app.post("/api/amharic/full-suggest", async (req: Request, res: Response) => {
    const text = String(req.body?.text || "").slice(0, 6000);
    if (!ETH.test(text)) return res.json({ titles: [], hooks: [] });
    try {
      const r = await ctx.llmJSON(SYS, `News text:\n${text}\n\nGive 3 different short, punchy breaking-news TITLES (4–9 words, no full stop) and 3 different HOOKS: each ONE complete sentence of at most 10 words (≈3 seconds) that states the core news and ends with ።.\nReturn JSON: {"titles":["...","...","..."],"hooks":["...","...","..."]}`);
      const pick = (a: any, max: number, stop: boolean) => Array.from(new Set((Array.isArray(a) ? a : []).map((x: any) => clean(x, max)).filter((x: string) => x.length > 4 && ETH.test(x))
        .map((x: string) => (stop ? x.replace(/[.።]*$/, "።") : x.replace(/[።.]+$/, ""))))).slice(0, 3);
      res.json({ titles: pick(r?.titles, 90, false), hooks: pick(r?.hooks, 140, true) });
    } catch { res.json({ titles: [], hooks: [] }); }
  });
}
