import { API_BASE } from "@/lib/queryClient";

/** Opens the phone's share sheet (TikTok, YouTube, Instagram, WhatsApp…) with the finished video file attached.
 *  The caption is copied to the clipboard first, because most apps ignore shared text when a file is attached. */
export async function shareVideoFile(name: string, caption: string): Promise<{ ok: boolean; message: string }> {
  try { await navigator.clipboard.writeText(caption); } catch { /* ignore */ }
  try {
    const r = await fetch(`${API_BASE}/api/download/${encodeURIComponent(name)}`);
    if (!r.ok) throw new Error("ቪዲዮው አልወረደም");
    const blob = await r.blob();
    const file = new File([blob], name.endsWith(".mp4") ? name : `${name}.mp4`, { type: blob.type || "video/mp4" });
    const nav: any = navigator;
    if (!nav.share || (nav.canShare && !nav.canShare({ files: [file] }))) return { ok: false, message: "ይህ አሳሽ ፋይል ማጋራት አይደግፍም — «አውርድ»ን ተጠቀም። መግለጫው ተቀድቷል።" };
    await nav.share({ files: [file], title: "ሚዛን ሚዲያ Mizan Media", text: caption });
    return { ok: true, message: "የማጋሪያ ዝርዝሩ ተከፍቷል — TikTok ምረጥ፤ መግለጫው ተቀድቷል፣ ለጥፈው።" };
  } catch (e: any) {
    if (e?.name === "AbortError") return { ok: false, message: "ማጋራት ተሰርዟል።" };
    return { ok: false, message: String(e?.message || e).slice(0, 160) };
  }
}
