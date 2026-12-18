import { useEffect, useRef, useState, type ReactNode } from "react";
import { Mic, Square, Upload, RotateCcw, Check, Loader2, Scissors } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * "የራስህ ድምፅ" — record the script in a real journalist's voice (with a teleprompter), or upload a recording.
 * The audio is cleaned on the server (hum/noise filter, compressor, broadcast loudness) and becomes the video's voice track.
 */
export function VoiceRecorder({ script, busy, onUse, onAutocut, canAutocut, children }: {
  children?: ReactNode;
  script: string;
  busy: boolean;
  onUse: (file: File) => Promise<void> | void;
  onAutocut?: () => void;
  canAutocut?: boolean;
}) {
  const [state, setState] = useState<"idle" | "rec" | "done">("idle");
  const [secs, setSecs] = useState(0);
  const [take, setTake] = useState<{ blob: Blob; url: string; ext: string; type: string } | null>(null);
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const [big, setBig] = useState(true);
  const rec = useRef<{ r: MediaRecorder; stream: MediaStream; chunks: Blob[]; t0: number; timer: number; raf: number; ctx?: AudioContext } | null>(null);
  const meter = useRef<HTMLDivElement>(null);
  const prompter = useRef<HTMLDivElement>(null);

  useEffect(() => () => stopAll(), []);
  useEffect(() => () => { if (take) URL.revokeObjectURL(take.url); }, [take]);

  function stopAll() {
    const c = rec.current; if (!c) return;
    clearInterval(c.timer); cancelAnimationFrame(c.raf);
    c.stream.getTracks().forEach((t) => t.stop());
    c.ctx?.close().catch(() => {});
  }

  async function start() {
    setErr("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((m) => (window as any).MediaRecorder?.isTypeSupported?.(m)) || "";
      const r = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 128000 } : undefined);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      r.onstop = () => {
        stopAll();
        const mt = r.mimeType || type || "audio/webm";
        const blob = new Blob(chunks, { type: mt.split(";")[0] });
        const ext = mt.includes("mp4") ? "m4a" : mt.includes("ogg") ? "ogg" : "webm";
        setTake((old) => { if (old) URL.revokeObjectURL(old.url); return { blob, url: URL.createObjectURL(blob), ext, type: mt.split(";")[0] }; });
        setState("done");
      };
      // live level meter so the reader sees the mic is picking them up
      let ctx: AudioContext | undefined; let raf = 0;
      try {
        ctx = new AudioContext(); const an = ctx.createAnalyser(); an.fftSize = 512;
        ctx.createMediaStreamSource(stream).connect(an);
        const buf = new Uint8Array(an.fftSize);
        const tick = () => {
          an.getByteTimeDomainData(buf); let p = 0; for (let i = 0; i < buf.length; i++) p = Math.max(p, Math.abs(buf[i] - 128));
          if (meter.current) meter.current.style.width = `${Math.min(100, (p / 90) * 100)}%`;
          raf = requestAnimationFrame(tick); if (rec.current) rec.current.raf = raf;
        };
        tick();
      } catch {}
      const t0 = Date.now();
      const timer = window.setInterval(() => setSecs((Date.now() - t0) / 1000), 200);
      rec.current = { r, stream, chunks, t0, timer, raf, ctx };
      r.start(1000); setSecs(0); setState("rec");
      prompter.current?.scrollTo({ top: 0 });
    } catch (e: any) {
      setErr(e?.name === "NotAllowedError" ? "ማይክሮፎን አልተፈቀደም። በስልክህ settings ውስጥ ለbrowser ማይክሮፎን ፍቀድና እንደገና ሞክር።" : `መቅዳት አልተቻለም፦ ${e?.message || e}`);
    }
  }
  const stop = () => { const c = rec.current; if (c && c.r.state !== "inactive") c.r.stop(); };
  const redo = () => { setTake(null); setState("idle"); setSecs(0); };
  async function use(file: File) {
    setSaving(true);
    try { await onUse(file); setTake(null); setState("idle"); } finally { setSaving(false); }
  }
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

  return (
    <div className="rounded-xl border border-border bg-card p-4 space-y-3" data-testid="card-own-voice">
      <div className="flex items-center gap-2 font-semibold"><Mic className="h-4 w-4 text-primary" /> የራስህ ድምፅ · እውነተኛ የጋዜጠኛ ድምፅ</div>
      <p className="text-sm text-muted-foreground">ስክሪፕቱን በራስህ ወይም በጋዜጠኛ ድምፅ አንብብና ቅዳ፣ ወይም የተቀዳ ድምፅ ስቀል። ድምፁ ይጸዳል (ጫጫታ፣ የድምፅ መጠን) እና የቪዲዮው ድምፅ ይሆናል።</p>

      {script && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>ማንበቢያ (Teleprompter)</span>
            <button type="button" className="underline" onClick={() => setBig(!big)}>{big ? "ፊደል አሳንስ" : "ፊደል አተልቅ"}</button>
          </div>
          <div ref={prompter} className={`max-h-64 overflow-y-auto whitespace-pre-wrap rounded-lg border p-3 leading-relaxed ${state === "rec" ? "border-red-500 bg-black text-white" : "border-border bg-secondary/40"} ${big ? "text-xl" : "text-base"}`} data-testid="text-teleprompter">
            {script}
          </div>
        </div>
      )}

      {state === "rec" && (
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5 text-sm font-semibold text-red-600"><span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-600" /> እየተቀዳ ነው · <span className="font-num">{mmss(secs)}</span></span>
          <div className="h-2 flex-1 overflow-hidden rounded bg-secondary"><div ref={meter} className="h-full bg-green-500 transition-[width] duration-75" style={{ width: "0%" }} /></div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {state !== "rec" ? (
          <Button onClick={start} disabled={busy || saving} data-testid="button-record-voice"><Mic className="h-4 w-4" /> {take ? "እንደገና ቅዳ" : "🎙️ ድምፄን ቅዳ"}</Button>
        ) : (
          <Button variant="destructive" onClick={stop} data-testid="button-stop-record"><Square className="h-4 w-4" /> አቁም</Button>
        )}
        <label className={`inline-flex cursor-pointer items-center gap-2 rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-secondary ${busy || saving || state === "rec" ? "pointer-events-none opacity-50" : ""}`} data-testid="button-upload-voice">
          <Upload className="h-4 w-4" /> 📁 ድምፅ ስቀል
          <input type="file" accept="audio/*,.mp3,.m4a,.wav,.aac,.ogg,.opus,.webm" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) use(f); }} />
        </label>
        {onAutocut && <Button variant="secondary" onClick={onAutocut} disabled={busy || !canAutocut} data-testid="button-own-autocut"><Scissors className="h-4 w-4" /> ጸጥታዎችን ቁረጥ</Button>}
      </div>

      {state === "done" && take && (
        <div className="space-y-2 rounded-lg border border-border p-3" data-testid="card-take">
          <div className="text-sm font-medium">የቀዳኸው ድምፅ · <span className="font-num">{mmss(secs)}</span></div>
          <audio controls src={take.url} className="w-full" />
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => use(new File([take.blob], `voice.${take.ext}`, { type: take.type }))} disabled={busy || saving} data-testid="button-use-take">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} ይህንን ተጠቀም
            </Button>
            <Button variant="ghost" onClick={redo} disabled={saving}><RotateCcw className="h-4 w-4" /> ሰርዝ</Button>
          </div>
        </div>
      )}
      {children && <div className="space-y-2 border-t border-border pt-3"><div className="text-sm font-medium">ወይም በቪዲዮ፦ ራስህ በስቱዲዮው ውስጥ እንደ አቅራቢ ቅረብ</div>{children}</div>}
      {saving && <p className="text-xs text-muted-foreground">ድምፁ እየተጫነና እየጸዳ ነው...</p>}
      {err && <p className="text-sm text-red-600">{err}</p>}
      <p className="text-xs text-muted-foreground">ምክር፦ ጸጥ ባለ ክፍል፣ ስልኩን ከአፍህ 15–20 ሳ.ሜ. አርቀህ፣ በዜና አቅራቢ ፍጥነት (ቀስ ብለህ፣ በግልጽ) አንብብ። የሌላ ሰው ድምፅ ከሆነ ፈቃዳቸውን አግኝ።</p>
    </div>
  );
}
