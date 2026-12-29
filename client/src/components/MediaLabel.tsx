// Original / Illustration choice for visual media (both pages).
// • useMediaLabelPrompt: after a manual upload is picked, a small dialog shows the file and asks which it is; the
//   upload is attached only after a choice (Cancel = nothing is attached).
// • MediaLabelToggle: a compact two-option switch on every scene card / B-roll item to change it any time.
import { useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { MediaLabel } from "@shared/viralPlan";

type Lang = "am" | "en";
const TXT = {
  am: {
    title: "ይህ ምስል/ቪዲዮ ምንድን ነው?", desc: "ከመያያዙ በፊት ይምረጡ።",
    orig: "ኦርጅናል (Original)", origSub: "«ምሳሌ» አይጻፍበትም (እውነተኛ ምስል / ቪዲዮ)",
    ill: "ምሳሌ (Illustration)", illSub: "ምስሉ ላይ «ምሳሌ» የሚል ምልክት ይጻፍበታል", cancel: "ሰርዝ",
    tOrig: "ኦርጅናል", tIll: "ምሳሌ", aiOnly: "በAI የተሠራ ምስል ሁልጊዜ ምሳሌ ነው",
  },
  en: {
    title: "What is this photo / video?", desc: "Choose before it is attached.",
    orig: "Original", origSub: "No “ILLUSTRATION” badge shown (real / authentic media)",
    ill: "Illustration", illSub: "Shows an “ILLUSTRATION” badge on the visual", cancel: "Cancel",
    tOrig: "Original", tIll: "Illustration", aiOnly: "An AI-made image is always an illustration",
  },
} as const;

export function useMediaLabelPrompt(lang: Lang) {
  const [st, setSt] = useState<{ url: string; video: boolean; name: string } | null>(null);
  const res = useRef<((v: MediaLabel | null) => void) | null>(null);
  const T = TXT[lang];
  const ask = (f: File) => new Promise<MediaLabel | null>((resolve) => {
    res.current?.(null); // an earlier open prompt is cancelled
    res.current = resolve;
    setSt({ url: URL.createObjectURL(f), video: /^video\//.test(f.type), name: f.name });
  });
  const done = (v: MediaLabel | null) => {
    const r = res.current; res.current = null;
    if (st) URL.revokeObjectURL(st.url);
    setSt(null); r?.(v);
  };
  const el = (
    <Dialog open={!!st} onOpenChange={(o) => { if (!o) done(null); }}>
      <DialogContent className="max-w-sm" data-testid="dialog-media-label">
        <DialogHeader>
          <DialogTitle>{T.title}</DialogTitle>
          <DialogDescription>{T.desc}</DialogDescription>
        </DialogHeader>
        {st && (
          <div className="mx-auto h-44 w-full overflow-hidden rounded-lg bg-black">
            {st.video ? <video src={st.url} muted playsInline autoPlay loop className="h-full w-full object-contain" /> : <img src={st.url} alt={st.name} className="h-full w-full object-contain" />}
          </div>
        )}
        <div className="grid gap-2">
          <button type="button" onClick={() => done("original")} className="rounded-lg border-2 border-primary bg-primary/5 p-3 text-left hover:bg-primary/10" data-testid="button-media-label-original">
            <div className="font-semibold">{T.orig}</div><div className="text-xs text-muted-foreground">{T.origSub}</div>
          </button>
          <button type="button" onClick={() => done("illustration")} className="rounded-lg border-2 border-amber-500 bg-amber-500/5 p-3 text-left hover:bg-amber-500/10" data-testid="button-media-label-illustration">
            <div className="font-semibold">{T.ill}</div><div className="text-xs text-muted-foreground">{T.illSub}</div>
          </button>
          <Button variant="ghost" onClick={() => done(null)} data-testid="button-media-label-cancel">{T.cancel}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
  return { ask, el };
}

export function MediaLabelToggle({ lang, value, onChange, aiLocked, testId }: { lang: Lang; value: MediaLabel; onChange: (v: MediaLabel) => void; aiLocked?: boolean; testId?: string }) {
  const T = TXT[lang];
  const opt = (v: MediaLabel, label: string) => {
    const on = value === v, dis = aiLocked && v === "original";
    return (
      <button type="button" disabled={dis} title={dis ? T.aiOnly : undefined} onClick={() => !on && onChange(v)}
        className={`px-2 py-0.5 text-[11px] font-semibold transition-colors ${on ? (v === "original" ? "bg-primary text-primary-foreground" : "bg-amber-500 text-black") : "bg-transparent text-muted-foreground hover:bg-muted"} ${dis ? "cursor-not-allowed opacity-40" : ""}`}
        aria-pressed={on} data-testid={testId ? `${testId}-${v}` : undefined}>{label}</button>
    );
  };
  return <span className="inline-flex h-7 items-center overflow-hidden rounded-full border border-border" data-testid={testId}>{opt("original", T.tOrig)}<span className="h-full w-px bg-border" />{opt("illustration", T.tIll)}</span>;
}
