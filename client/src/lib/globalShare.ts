// English page share step (own copy — the Amharic page keeps its share.ts unchanged).
/** Opens the phone's share sheet (TikTok, YouTube, Instagram, Facebook, WhatsApp…) with the finished video attached.
 *  navigator.share is called first thing inside the tap (no await before it), otherwise Android refuses with
 *  "Permission denied". If sharing files is blocked or unsupported, the video is downloaded and the caption copied. */
export function shareGlobalVideo(file: File | null, url: string, fileName: string, caption: string): Promise<{ ok: boolean; fallback?: boolean; message: string }> {
  const nav: any = navigator;
  const copy = () => { try { void nav.clipboard?.writeText(caption).catch(() => {}); } catch { /* clipboard blocked */ } };
  const fallback = (why: string) => {
    copy();
    try { const a = document.createElement("a"); a.href = url; a.download = fileName; document.body.appendChild(a); a.click(); a.remove(); } catch { /* ignore */ }
    return { ok: false, fallback: true, message: `${why} The video was downloaded and the caption copied — open TikTok / YouTube / Instagram / Facebook, upload the video and paste the caption.` };
  };
  let can = false;
  try { can = !!(file && nav.share && (!nav.canShare || nav.canShare({ files: [file] }))); } catch { can = false; }
  if (!can) return Promise.resolve(fallback("This browser can't share video files."));
  let p: Promise<void>;
  try { p = nav.share({ files: [file], text: caption }); } catch (e: any) { return Promise.resolve(fallback(String(e?.message || "Sharing is blocked here.") + ".")); }
  copy(); // started after the share call so the tap's permission goes to the share sheet
  return p.then(() => ({ ok: true, message: "Pick TikTok, YouTube, Instagram or Facebook. The caption is copied: paste it." }))
    .catch((e: any) => (e?.name === "AbortError" ? { ok: false, message: "Sharing cancelled." } : fallback("Sharing was blocked by the browser.")));
}

/** Upload pages for each platform (open after downloading / sharing). */
export const PLATFORMS = [
  { id: "tiktok", label: "TikTok", url: "https://www.tiktok.com/upload" },
  { id: "youtube", label: "YouTube Shorts", url: "https://studio.youtube.com" },
  { id: "instagram", label: "Instagram Reels", url: "https://www.instagram.com/" },
  { id: "facebook", label: "Facebook Reels", url: "https://www.facebook.com/reels/create" },
  { id: "x", label: "X", url: "https://x.com/compose/post" },
];
