// Exports that keep running while another page is shown.
// The Amharic and English pages stay mounted once opened (App.tsx keeps them alive, hidden), so an export started on
// one page is never unmounted or cancelled by switching pages. Each page reports its export progress here; the page
// switch shows a small floating bar for exports running on a page that is not on screen.
import { useEffect, useState } from "react";

export type PageId = "am" | "en" | "desk" | "heal" | "net";
export type ExportJob = { page: PageId; pct: number | null; label: string };
const jobs = new Map<PageId, ExportJob>();
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

/** a page reports its running export (pct 0–100, null = unknown), or null when it has ended */
export function reportExport(page: PageId, job: { pct: number | null; label: string } | null) {
  const cur = jobs.get(page);
  if (!job) { if (cur) { jobs.delete(page); emit(); } return; }
  if (cur && cur.pct === job.pct && cur.label === job.label) return;
  jobs.set(page, { page, ...job }); emit();
}
export function useExports(): ExportJob[] {
  const [, bump] = useState(0);
  useEffect(() => { const f = () => bump((x) => x + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return Array.from(jobs.values());
}
/** the page switch tells the pages which one is on screen */
export function announcePage(page: PageId) { window.dispatchEvent(new CustomEvent("mizan:page", { detail: page })); }
/** runs fn when `page` goes off screen (used to pause a plain preview — never an export) */
export function useOnPageHidden(page: PageId, fn: () => void) {
  const ref = { fn }; // latest callback
  useEffect(() => {
    const h = (e: Event) => { if ((e as CustomEvent).detail !== page) ref.fn(); };
    window.addEventListener("mizan:page", h); return () => window.removeEventListener("mizan:page", h);
  });
}
