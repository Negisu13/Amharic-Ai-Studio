// One-shot handoff from the ሚዛን ኔትወርክ tab to the Amharic / English page (kept in memory only, taken once).
export type Handoff = { page: "am" | "en" | "net"; text: string; files: File[]; ref: string };
let pending: Handoff | null = null;
export const setHandoff = (h: Handoff) => { pending = h; };
export function takeHandoff(page: "am" | "en" | "net"): Handoff | null {
  if (!pending || pending.page !== page) return null;
  const h = pending; pending = null; return h;
}
