// Prices and discounts as buyers should read them: "130.00" → "$130", "25" → "$25 OFF" or "25% OFF" worked out from the prices.
import { guard } from "./policy";
import type { Product } from "./types";

const OTHER = /[€£¥₹]|ብር|birr|etb|eur|gbp/i;
export const amount = (s: string): number | null => { const m = /\d[\d,]*(?:\.\d+)?/.exec(String(s || "")); return m ? Number(m[0].replace(/,/g, "")) : null; };
const num = (n: number) => (Number.isInteger(n) ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

export function money(s: string, p: Pick<Product, "cur">): string {
  const t = String(s || "").trim(), n = amount(t);
  // anything that is more than one plain price ("from $5 each", "€20") stays as the seller wrote it
  if (n === null || OTHER.test(t) || !/^\s*(?:us)?\s*\$?\s*\d[\d,]*(?:\.\d+)?\s*(?:\$|usd|dollars?)?\s*$/i.test(t)) return t;
  return p.cur === "ETB" ? `${num(n)} ብር` : `$${num(n)}`;
}

const PLAIN = /^[\s$]*\d[\d,.]*\s*(?:%|\$|usd|dollars?|percent|ብር)?\s*(?:off|ቅናሽ)?\s*$/i;
/** what the two prices really say, when both are plain prices */
function real(p: Product) {
  const now = amount(p.price), was = amount(p.oldPrice);
  if (now === null || was === null || was <= now || OTHER.test(p.price + p.oldPrice) !== (p.cur === "ETB" && /ብር|birr|etb/i.test(p.price + p.oldPrice))) return null;
  return { diff: +(was - now).toFixed(2), pct: Math.round(((was - now) / was) * 100) };
}
export function discount(p: Product): string {
  const t = p.discount.trim(); if (!t) return "";
  const off = p.lang === "am" ? "ቅናሽ" : "OFF", n = amount(t), r = real(p);
  if (n === null || !PLAIN.test(t)) return t;
  // with both prices known the badge always shows the true figure, in the form the seller meant
  if (/%|percent/i.test(t)) return `${r && Math.abs(r.pct - n) > 1 ? r.pct : n}% ${off}`;
  if (/\$|usd|dollar|ብር/i.test(t)) return `${money(String(r ? r.diff : n), p)} ${off}`;
  if (r) return n === r.pct && n !== r.diff ? `${r.pct}% ${off}` : `${money(String(r.diff), p)} ${off}`;
  return ""; // a bare number without both prices could mean $ or %: no badge rather than a wrong claim
}
/** What the page should tell the seller about the discount they typed. */
export function discountNote(p: Product): string {
  const t = p.discount.trim(), n = amount(t); if (!t || n === null || !PLAIN.test(t)) return "";
  if (!discount(p)) return "«%» ወይም «$» ጨምርበት፤ ወይም ዋጋውንና የቀድሞ ዋጋውን ሙላ።";
  const r = real(p); if (!r) return "";
  const isPct = /%|percent/i.test(t), bad = isPct ? Math.abs(n - r.pct) > 1 : Math.abs(n - r.diff) > 0.5 && Math.abs(n - r.pct) > 1;
  return bad ? `ከዋጋው ጋር ስላልገጠመ ባጁ ትክክለኛውን «${discount(p)}» ያሳያል።` : "";
}

const UNIT = "(?:%|\\s?(?:%|ml|oz|fl|g|kg|lbs?|cm|mm|in|inch(?:es)?|ft|w|v|mah|seconds?|secs?|minutes?|mins?|hours?|days?|weeks?|months?|years?|stars?|reviews?|people|pieces?|pcs|pack|colou?rs?|times|x)\\b)";
/** In spoken text a price never stands bare: "105" / "105.00" / "105 dollars" → "$105". Other numbers are left alone. */
export function moneyInText(text: string, p: Product): string {
  let out = text;
  for (const v of [p.price, p.oldPrice]) {
    const n = amount(v), good = money(v, p); if (n === null || OTHER.test(p.cur === "ETB" ? v.replace(/ብር|birr|etb/gi, "") : v)) continue;
    const plain = String(n).replace(".", "\\."), comma = n.toLocaleString("en-US").replace(".", "\\.");
    const re = new RegExp(`(^|[^\\d.,$])(?:\\$\\s?)?(?:${comma}|${plain})(?:\\.0+)?(?![\\d]|[.,]\\d)(?!${UNIT})(?:\\s?(?:dollars?|usd|ብር|ዶላር))?`, "gi");
    out = out.replace(re, (_m, pre) => `${pre === "$" ? "" : pre}${pre && !/\s$/.test(pre) && new RegExp("\\p{L}", "u").test(pre) ? " " : ""}${good}`);
  }
  return out;
}

/** The product as every part of the app uses it (script, badges, price card). */
export function tidy(p: Product): Product {
  const q = { ...p, price: money(p.price, p), oldPrice: money(p.oldPrice, p) };
  const now = amount(q.price), was = amount(q.oldPrice);
  if (now !== null && was !== null && was <= now) q.oldPrice = ""; // "was $20, now $25" is not an offer
  return { ...q, discount: guard(discount({ ...p, oldPrice: q.oldPrice }), p).text };
}
