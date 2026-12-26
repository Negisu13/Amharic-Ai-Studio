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

/** Downloads the finished video into memory ahead of time, so the share tap needs no await (see shareReadyFile).
 *  Chrome on Android shares at most 50 MB: a bigger video is fetched as the server's share-size copy (still 1080×1920). */
export async function prefetchVideoFile(name: string): Promise<File | null> {
  try {
    let use = name;
    try { const c = await fetch(`${API_BASE}/api/share-copy/${encodeURIComponent(name)}`); if (c.ok) use = (await c.json()).name || name; } catch { /* share the original */ }
    const r = await fetch(`${API_BASE}/api/download/${encodeURIComponent(use)}`);
    if (!r.ok) return null;
    const blob = await r.blob();
    return new File([blob], name.endsWith(".mp4") ? name : `${name}.mp4`, { type: "video/mp4" });
  } catch { return null; }
}
/** Share with the file already in memory: navigator.share is the FIRST call in the tap (no await before it), otherwise
 *  Android refuses with "Permission denied". If sharing is blocked or not possible, the video is downloaded and the caption
 *  copied instead — never a dead end. */
export function shareReadyFile(file: File | null, name: string, caption: string, pending = false): Promise<{ ok: boolean; fallback?: boolean; pending?: boolean; message: string }> {
  const nav: any = navigator;
  const copy = () => { try { void nav.clipboard?.writeText(caption).catch(() => {}); } catch { /* clipboard blocked */ } };
  const fallback = () => {
    copy();
    try { const a = document.createElement("a"); a.href = `${API_BASE}/api/download/${encodeURIComponent(name)}`; a.download = name; document.body.appendChild(a); a.click(); a.remove(); } catch { /* ignore */ }
    return { ok: false, fallback: true, message: "ቪዲዮው ወርዷል፤ መግለጫው ተቀድቷል — TikTok / YouTube / Instagram / Facebook ከፍተው ቪዲዮውን ይጫኑና መግለጫውን ይለጥፉ።" };
  };
  // still being prepared: never download instead — the share sheet opens with the next tap
  if (!file && pending && nav.share) { copy(); return Promise.resolve({ ok: false, pending: true, message: "ቪዲዮው ለማጋራት እየተዘጋጀ ነው… «ዝግጁ ነው» ሲል አጋራን እንደገና ይንኩ።" }); }
  let can = false;
  try { can = !!(file && nav.share && (!nav.canShare || nav.canShare({ files: [file] }))); } catch { can = false; }
  if (!can) return Promise.resolve(fallback());
  let p: Promise<void>;
  try { p = nav.share({ files: [file], text: caption }); } catch { return Promise.resolve(fallback()); }
  copy();
  return p.then(() => ({ ok: true, message: "የማጋሪያ ዝርዝሩ ተከፍቷል፤ መግለጫው ተቀድቷል — ለጥፈው።" }))
    .catch((e: any) => (e?.name === "AbortError" ? { ok: false, message: "ማጋራት ተሰርዟል።" } : fallback()));
}
