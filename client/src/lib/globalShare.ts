// English page share step (own copy — the Amharic page keeps its share.ts unchanged).
/** Opens the phone's share sheet (TikTok, YouTube, Instagram, Facebook, WhatsApp…) with the finished video attached.
 *  The caption is copied first, because most apps ignore shared text when a file is attached. */
export async function shareGlobalVideo(blob: Blob, fileName: string, caption: string): Promise<{ ok: boolean; message: string }> {
  try { await navigator.clipboard.writeText(caption); } catch { /* clipboard blocked */ }
  try {
    const file = new File([blob], fileName, { type: blob.type || "video/mp4" });
    const nav: any = navigator;
    if (!nav.share || (nav.canShare && !nav.canShare({ files: [file] }))) return { ok: false, message: "This browser can't share files — use Download. The caption has been copied." };
    await nav.share({ files: [file], title: "Mizan Media Global", text: caption });
    return { ok: true, message: "Share menu opened — pick TikTok, YouTube, Instagram or Facebook. The caption is copied: paste it." };
  } catch (e: any) {
    if (e?.name === "AbortError") return { ok: false, message: "Sharing cancelled." };
    return { ok: false, message: String(e?.message || e).slice(0, 160) };
  }
}

/** Upload pages for each platform (open after downloading / sharing). */
export const PLATFORMS = [
  { id: "tiktok", label: "TikTok", url: "https://www.tiktok.com/upload" },
  { id: "youtube", label: "YouTube Shorts", url: "https://studio.youtube.com" },
  { id: "instagram", label: "Instagram Reels", url: "https://www.instagram.com/" },
  { id: "facebook", label: "Facebook Reels", url: "https://www.facebook.com/reels/create" },
  { id: "x", label: "X", url: "https://x.com/compose/post" },
];
