import { useEffect, useRef, useState } from "react";
import { Video, X, Play, Pause, RotateCcw, Square, Check, Loader2, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * "በካሜራ ቅዳ (Video Teleprompter)" — BIGVU-style: front camera + auto-scrolling Amharic script near the lens,
 * face-framing guide, MediaRecorder take → handed to the studio as the anchor video.
 */
const SPEEDS = [["slow", "ቀስ", 22], ["mid", "መካከለኛ", 38], ["fast", "ፈጣን", 58]] as const;

export function CameraTeleprompter({ script, busy, onUse, hasTake, onRemove }: {
  script: string;
  busy: boolean;
  onUse: (file: File) => Promise<void> | void;
  hasTake?: boolean;
  onRemove?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const [phase, setPhase] = useState<"ready" | "count" | "rec" | "review">("ready");
  const [count, setCount] = useState(3);
  const [secs, setSecs] = useState(0);
  const [scrolling, setScrolling] = useState(false);
  const [speed, setSpeed] = useState(38);
  const [font, setFont] = useState(30);
  const [take, setTake] = useState<{ blob: Blob; url: string; ext: string; type: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const cam = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const t0 = useRef(0);

  // camera on/off with the overlay
  useEffect(() => {
    if (!open) return;
    let dead = false;
    (async () => {
      setErr("");
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 720 }, height: { ideal: 1280 } },
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        if (dead) { s.getTracks().forEach((t) => t.stop()); return; }
        stream.current = s;
        if (cam.current) { cam.current.srcObject = s; cam.current.play().catch(() => {}); }
      } catch (e: any) {
        setErr(e?.name === "NotAllowedError" ? "ካሜራ ወይም ማይክሮፎን አልተፈቀደም። በስልክህ settings ውስጥ ለbrowser ፍቀድና እንደገና ሞክር።" : `ካሜራውን መክፈት አልተቻለም፦ ${e?.message || e}`);
      }
    })();
    return () => { dead = true; stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; };
  }, [open]);

  // auto-scroll the prompter
  useEffect(() => {
    if (!scrolling) return;
    let raf = 0, last = performance.now(), acc = 0;
    const tick = (now: number) => {
      const el = box.current; if (!el) return;
      acc += ((now - last) / 1000) * speed; last = now;
      if (acc >= 1) { el.scrollTop += Math.floor(acc); acc -= Math.floor(acc); }
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) { setScrolling(false); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [scrolling, speed]);

  // recording clock
  useEffect(() => {
    if (phase !== "rec") return;
    const id = window.setInterval(() => setSecs((Date.now() - t0.current) / 1000), 200);
    return () => clearInterval(id);
  }, [phase]);
  useEffect(() => () => { if (take) URL.revokeObjectURL(take.url); }, [take]);

  const restart = () => { if (box.current) box.current.scrollTop = 0; };
  function begin() {
    if (!stream.current) return;
    restart(); setScrolling(false); setPhase("count"); setCount(3);
    let n = 3;
    const id = window.setInterval(() => {
      n -= 1; setCount(n);
      if (n > 0) return;
      clearInterval(id);
      const type = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"].find((m) => (window as any).MediaRecorder?.isTypeSupported?.(m)) || "";
      const r = new MediaRecorder(stream.current!, type ? { mimeType: type, videoBitsPerSecond: 3_000_000 } : undefined);
      chunks.current = [];
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      r.onstop = () => {
        const mt = (r.mimeType || type || "video/webm").split(";")[0];
        const blob = new Blob(chunks.current, { type: mt });
        setTake((old) => { if (old) URL.revokeObjectURL(old.url); return { blob, url: URL.createObjectURL(blob), ext: mt.includes("mp4") ? "mp4" : "webm", type: mt }; });
        setPhase("review"); setScrolling(false);
      };
      rec.current = r; r.start(1000); t0.current = Date.now(); setSecs(0); setPhase("rec"); setScrolling(true);
    }, 800);
  }
  const stop = () => { if (rec.current && rec.current.state !== "inactive") rec.current.stop(); };
  const redo = () => { setTake(null); setPhase("ready"); restart(); };
  const close = () => { stop(); setOpen(false); setPhase("ready"); setScrolling(false); setTake(null); };
  async function use() {
    if (!take) return;
    setSaving(true);
    try { await onUse(new File([take.blob], `camera.${take.ext}`, { type: take.type })); close(); }
    catch (e: any) { setErr(String(e?.message || e)); }
    finally { setSaving(false); }
  }
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => setOpen(true)} disabled={busy || !script} data-testid="button-open-camera">
          <Video className="h-4 w-4" /> 📹 በካሜራ ቅዳ (Video Teleprompter)
        </Button>
        {hasTake && onRemove && <Button variant="ghost" size="sm" onClick={onRemove} data-testid="button-remove-camera">የካሜራ ቪዲዮውን አስወግድ</Button>}
        {!script && <span className="text-xs text-muted-foreground">መጀመሪያ ስክሪፕት ፍጠር</span>}
      </div>

      {open && (
        <div className="fixed inset-0 z-[100] bg-black text-white" data-testid="overlay-camera">
          {/* live camera (mirrored like a selfie) or the take */}
          {phase === "review" && take
            ? <video src={take.url} controls playsInline className="absolute inset-0 h-full w-full object-contain" />
            : <video ref={cam} muted playsInline autoPlay className="absolute inset-0 h-full w-full object-cover" style={{ transform: "scaleX(-1)" }} />}

          {/* face-framing guide: head oval + shoulders, sized for the studio anchor card */}
          {phase !== "review" && (
            <svg viewBox="0 0 100 178" preserveAspectRatio="xMidYMid slice" className="pointer-events-none absolute inset-0 h-full w-full">
              <ellipse cx="50" cy="88" rx="17" ry="22" fill="none" stroke="rgba(255,255,255,0.75)" strokeWidth="0.5" strokeDasharray="2 1.5" />
              <path d="M 18 150 C 20 124, 34 116, 43 113 M 57 113 C 66 116, 80 124, 82 150" fill="none" stroke="rgba(255,255,255,0.6)" strokeWidth="0.5" strokeDasharray="2 1.5" />
              <text x="50" y="64" textAnchor="middle" fontSize="3.2" fill="rgba(255,255,255,0.8)">ፊትህን በክቡ ውስጥ አስቀምጥ</text>
            </svg>
          )}

          {/* teleprompter near the lens (top-center) */}
          {phase !== "review" && (
            <div className="absolute inset-x-3 top-3 rounded-xl bg-black/55 backdrop-blur-[2px]">
              <div ref={box} className="h-[34vh] overflow-y-auto px-4 py-3 text-center font-semibold leading-relaxed [scrollbar-width:none]" style={{ fontSize: font }} data-testid="text-camera-prompter">
                <div className="h-[10vh]" />
                <div className="whitespace-pre-wrap">{script}</div>
                <div className="h-[30vh]" />
              </div>
              <div className="pointer-events-none absolute inset-x-0 top-[12vh] h-0.5 bg-[#E0B53A]/70" />
            </div>
          )}

          {/* controls */}
          <div className="absolute inset-x-0 bottom-0 space-y-3 bg-gradient-to-t from-black/90 to-transparent p-4 pt-10">
            {phase !== "review" && (
              <div className="flex flex-wrap items-center justify-center gap-2 text-sm">
                <div className="flex overflow-hidden rounded-full border border-white/30">
                  {SPEEDS.map(([k, l, v]) => (
                    <button key={k} type="button" onClick={() => setSpeed(v)} className={`px-3 py-1.5 ${speed === v ? "bg-white text-black" : ""}`} data-testid={`button-speed-${k}`}>{l}</button>
                  ))}
                </div>
                <button type="button" onClick={() => setFont((f) => Math.max(18, f - 3))} className="rounded-full border border-white/30 p-1.5" aria-label="ፊደል አሳንስ" data-testid="button-font-down"><Minus className="h-4 w-4" /></button>
                <span className="text-xs">ፊደል</span>
                <button type="button" onClick={() => setFont((f) => Math.min(54, f + 3))} className="rounded-full border border-white/30 p-1.5" aria-label="ፊደል አሳድግ" data-testid="button-font-up"><Plus className="h-4 w-4" /></button>
                <button type="button" onClick={() => setScrolling((x) => !x)} className="rounded-full border border-white/30 p-1.5" aria-label={scrolling ? "አቁም" : "አጫውት"} data-testid="button-scroll-toggle">{scrolling ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}</button>
                <button type="button" onClick={restart} className="rounded-full border border-white/30 p-1.5" aria-label="ከመጀመሪያ" data-testid="button-scroll-restart"><RotateCcw className="h-4 w-4" /></button>
              </div>
            )}
            <div className="flex items-center justify-center gap-3">
              {phase === "ready" && <Button size="lg" className="bg-red-600 hover:bg-red-700" onClick={begin} disabled={!!err} data-testid="button-camera-record"><span className="h-3 w-3 rounded-full bg-white" /> መቅዳት ጀምር</Button>}
              {phase === "count" && <div className="text-6xl font-bold" data-testid="text-countdown">{count}</div>}
              {phase === "rec" && (
                <>
                  <span className="flex items-center gap-1.5 font-semibold"><span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-600" /> <span className="font-num">{mmss(secs)}</span></span>
                  <Button size="lg" variant="destructive" onClick={stop} data-testid="button-camera-stop"><Square className="h-4 w-4" /> አቁም</Button>
                </>
              )}
              {phase === "review" && (
                <>
                  <Button size="lg" onClick={use} disabled={saving} data-testid="button-camera-use">{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} ወደ ስቱዲዮ አስገባ</Button>
                  <Button size="lg" variant="secondary" onClick={redo} disabled={saving} data-testid="button-camera-redo"><RotateCcw className="h-4 w-4" /> እንደገና</Button>
                </>
              )}
              <Button size="lg" variant="ghost" className="text-white" onClick={close} disabled={saving} aria-label="ዝጋ" data-testid="button-camera-close"><X className="h-5 w-5" /></Button>
            </div>
            {saving && <p className="text-center text-xs text-white/80">ቪዲዮው እየተጫነና እየተዘጋጀ ነው… (ጥቂት ሰከንዶች)</p>}
            {err && <p className="text-center text-sm text-red-300">{err}</p>}
          </div>
        </div>
      )}
    </>
  );
}
