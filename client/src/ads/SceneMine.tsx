import { useEffect, useRef, useState } from "react";
import type { Clip, Scene, Sound } from "@shared/ads/types";
import { media, shrinkPhoto, upload } from "./api";

/** "Use mine": the seller's own video, photo or voice for this one scene. Files go up at once and the phone keeps a copy. */
export default function SceneMine({ scene, line, disabled, set }: { scene: Scene; line: string; disabled: boolean; set: (x: Partial<Scene>) => void }) {
  const [busy, setBusy] = useState(""), [pct, setPct] = useState(0), [err, setErr] = useState(""), [rec, setRec] = useState(-1), recorder = useRef<MediaRecorder | null>(null);
  useEffect(() => () => { if (recorder.current?.state === "recording") recorder.current.stop(); }, []);
  const run = async (what: string, fn: () => Promise<void>) => { setBusy(what); setPct(0); setErr(""); try { await fn(); } catch (e) { setErr(String((e as Error)?.message || e)); } finally { setBusy(""); } };
  const picture = (f?: File) => f && run("clip", async () => {
    const photo = f.type.startsWith("image/") || /\.(jpe?g|png|webp|heic)$/i.test(f.name), label = f.name.slice(0, 40), spare = scene.own ? scene.spare : scene.clip;
    if (photo) set({ clip: { ...(await upload<Clip>("photo", await shrinkPhoto(f), setPct)), label }, own: true, clipSound: null, clipMode: "mute", spare });
    else { const r = await upload<{ clip: Clip; sound: Sound | null }>("own", f, setPct); set({ clip: { ...r.clip, label }, own: true, clipSound: r.sound, clipMode: r.sound ? "under" : "mute", spare }); }
  });
  const speech = (b?: Blob) => b && run("voice", async () => { set({ voice: await upload<Sound>("mine", b, setPct), voiceMode: scene.voiceMode || "read" }); });
  const record = async () => {
    if (rec >= 0) { recorder.current?.stop(); return; }
    setErr("");
    try {
      const st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true } }), r = new MediaRecorder(st), parts: Blob[] = [], t0 = Date.now();
      recorder.current = r; r.ondataavailable = (e) => parts.push(e.data);
      const iv = setInterval(() => { const s = Math.floor((Date.now() - t0) / 1000); setRec(s); if (s >= 28 && r.state === "recording") r.stop(); }, 250);
      r.onstop = () => { clearInterval(iv); st.getTracks().forEach((x) => x.stop()); setRec(-1); speech(new Blob(parts, { type: r.mimeType })); };
      r.start(); setRec(0);
    } catch { setErr("ማይክሮፎኑ አልተከፈተም። በBrowser ቅንብር ለዚህ ገጽ ማይክሮፎን ፍቀድ፤ ወይም የድምፅ ፋይል ምረጥ።"); }
  };
  const pick = (v: string, items: [string, string][], on: (v: string) => void, label: string) => <div className="choice" role="group" aria-label={label}>{items.map(([k, l]) => <button type="button" key={k} aria-pressed={k === v} onClick={() => on(k)}>{l}</button>)}</div>;
  const off = disabled || !!busy || rec >= 0;
  return (
    <details className="mine">
      <summary>የራሴን ጫን (Use Mine){scene.own || scene.voice ? " ✓" : ""}</summary>
      <div>
        <b>ቪዲዮ ወይም ፎቶ</b>
        <label className="second file" aria-disabled={off}>{busy === "clip" ? (pct < 100 ? `እየተጫነ ነው… ${pct}%` : "እያዘጋጀ ነው…") : scene.own ? "ሌላ ምረጥ" : "ከስልኬ ምረጥ"}<input type="file" accept="video/*,image/*" disabled={off} onChange={(e) => { picture(e.target.files?.[0]); e.target.value = ""; }} /></label>
        {scene.own && scene.clip && <small>{scene.clip.label || "የራስህ ፋይል"}{scene.clip.kind === "video" ? ` · ${Math.round(scene.clip.dur)} ሰከንድ` : ""}</small>}
        {scene.own && scene.clipSound && <>
          <small>የቪዲዮው ድምፅ</small>
          {pick(scene.clipMode || "mute", [["mute", "ይጥፋ (mute)"], ["under", "ከAI ድምፅ ስር"], ["voice", "በAI ድምፅ ፋንታ"]], (clipMode) => set({ clipMode: clipMode as Scene["clipMode"] }), "የቪዲዮው ድምፅ")}
          {scene.clipMode === "voice" && scene.voice && <small className="warn">ከታች የቀዳኸው ድምፅ ስላለ እሱ ይሰማል።</small>}
        </>}
        {scene.own && <button type="button" className="link" disabled={off} onClick={() => set({ clip: scene.spare || null, own: false, clipSound: null, clipMode: "mute", spare: null })}>{scene.spare ? "የቀድሞውን መልስ" : "አስወግድ"}</button>}
      </div>
      <div>
        <b>የራሴ ድምፅ</b>
        {line && <small>በዚህ ትዕይንት የሚነገረው፦ «{line}»</small>}
        <div className="row">
          <button type="button" className={rec >= 0 ? "main" : "second"} disabled={disabled || !!busy} onClick={record}>{rec >= 0 ? `አቁም · ${rec} ሰከንድ` : scene.voice ? "እንደገና ቅዳ" : "በማይክ ቅዳ"}</button>
          <label className="second file" aria-disabled={off}>{busy === "voice" ? "እያዘጋጀ ነው…" : "የድምፅ ፋይል"}<input type="file" accept="audio/*,.m4a,.mp3,.wav" disabled={off} onChange={(e) => { speech(e.target.files?.[0]); e.target.value = ""; }} /></label>
        </div>
        {scene.voice && <>
          <audio controls src={media(scene.voice.id)} />
          {pick(scene.voiceMode || "read", [["read", "ያንኑ ጽሑፍ አንብቤያለሁ"], ["replace", "ሌላ ነገር ተናግሬያለሁ"], ["add", "ከAI ድምፅ በፊት ይጨመር"]], (voiceMode) => set({ voiceMode: voiceMode as Scene["voiceMode"] }), "የራሴ ድምፅ አጠቃቀም")}
          <small>{scene.voiceMode === "replace" ? "የAI ድምፁ በዚህ ትዕይንት ዝም ይላል፤ caption አይታይም።" : scene.voiceMode === "add" ? "መጀመሪያ ያንተ ድምፅ፣ ከዚያ የAI ድምፁ ይቀጥላል።" : "የAI ድምፁን ይተካል፤ captionዎቹ በግምት ይገጥማሉ።"}</small>
          <button type="button" className="link" disabled={off} onClick={() => set({ voice: null })}>ድምፁን አስወግድ</button>
        </>}
      </div>
      {err && <small className="warn" role="alert">{err}</small>}
    </details>
  );
}
