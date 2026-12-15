// Source-video sound bites: the narration pauses, the clip plays full screen WITH its own sound, then the studio comes back.
import { useRef, useState } from "react";
import { type ProjectData, type Clip, media } from "@/lib/studio";
import { API_BASE } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2, Upload, Trash2, Clapperboard } from "lucide-react";

type Up = (p: Partial<ProjectData>) => void;

async function uploadVideo(file: File): Promise<{ url: string; audioUrl?: string }> {
  const ext = (file.name.split(".").pop() || "mp4").toLowerCase();
  const r = await fetch(`${API_BASE}/api/upload?ext=${encodeURIComponent(ext)}`, { method: "POST", headers: { "Content-Type": file.type || "video/mp4" }, body: file });
  if (!r.ok) { let m = r.statusText; try { m = (await r.json()).message; } catch {} throw new Error(m); }
  return r.json();
}
const probe = (url: string) => new Promise<number>((res) => {
  const v = document.createElement("video"); v.preload = "metadata"; v.crossOrigin = "anonymous";
  const t = setTimeout(() => res(0), 8000);
  v.onloadedmetadata = () => { clearTimeout(t); res(Number.isFinite(v.duration) ? v.duration : 0); };
  v.onerror = () => { clearTimeout(t); res(0); };
  v.src = media(url);
});

/** Pick the best sound bite automatically: the loudest (most speech-like) window, starting at a quiet moment so no word is cut. */
async function autoPick(audioUrl: string | undefined, dur: number): Promise<{ start: number; len: number }> {
  const len = Math.max(3, Math.min(12, dur > 0 ? Math.round(dur) : 8));
  if (!audioUrl || dur <= len + 1) return { start: 0, len: dur > 0 ? Math.min(len, Math.round(dur * 10) / 10) : len };
  try {
    const buf = await (await fetch(media(audioUrl))).arrayBuffer();
    const Ctx = window.AudioContext || (window as any).webkitAudioContext; const ac = new Ctx();
    const ab = await ac.decodeAudioData(buf); try { ac.close(); } catch {}
    const ch = ab.getChannelData(0), step = Math.floor(ab.sampleRate * 0.25), n = Math.floor(ch.length / step);
    const rms: number[] = [];
    for (let i = 0; i < n; i++) { let sum = 0; for (let j = i * step; j < (i + 1) * step; j += 4) sum += ch[j] * ch[j]; rms.push(Math.sqrt(sum / (step / 4))); }
    const w = Math.round(len / 0.25); let best = 0, bs = -1;
    for (let i = 0; i + w <= rms.length; i++) { let sum = 0; for (let k = 0; k < w; k++) sum += rms[i + k]; if (sum > bs) { bs = sum; best = i; } }
    let b = best; const lo = Math.max(0, best - 6); // within 1.5s before: snap to the quietest moment (sentence boundary)
    for (let i = lo; i <= best; i++) if (rms[i] < rms[b]) b = i;
    const start = Math.max(0, Math.round(b * 0.25 * 2) / 2);
    return { start, len: Math.min(len, Math.round((dur - start) * 10) / 10) };
  } catch { return { start: 0, len: Math.min(len, Math.round(dur * 10) / 10) }; }
}

export function ClipsPanel({ data, up }: { data: ProjectData; up: Up }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const clips = data.clips || [];
  const n = data.segments.length;
  const set = (i: number, p: Partial<Clip>) => up({ clips: clips.map((c, k) => (k === i ? { ...c, ...p } : c)) });
  const num = (s: string) => { const v = parseFloat(s); return Number.isFinite(v) && v >= 0 ? v : 0; };

  async function add(f: File) {
    setBusy(true);
    try {
      const r = await uploadVideo(f);
      const dur = await probe(r.url);
      const pick = await autoPick(r.audioUrl, dur);
      // insert after the opening hook; further clips go after later lines so they never stack together
      const used = new Set(clips.map((c) => c.at)); let at = Math.min(n >= 3 ? 2 : 1, n);
      while (used.has(at) && at < n) at++;
      up({ clips: [...clips, { at, url: r.url, start: pick.start, len: pick.len, name: f.name }] });
      toast({ title: "ቅንጭቡ በራሱ ተመርጧል", description: `ከ${pick.start}ሰ ጀምሮ ${pick.len}ሰ፣ ከመስመር ${at + 1} በፊት። ከፈለግህ ከታች ማስተካከል ትችላለህ።` });
    } catch (e: any) {
      toast({ title: "ቪዲዮው አልተጫነም", description: String(e?.message || e).slice(0, 200), variant: "destructive" });
    } finally { setBusy(false); }
  }

  return (
    <div className="space-y-3 rounded-lg border border-border p-3" data-testid="panel-source-clips">
      <div className="flex items-center gap-2 text-sm font-medium"><Clapperboard className="h-4 w-4 text-primary" /> የምንጭ ቪዲዮ ቅንጭብ (በራሱ ድምጽ)</div>
      <p className="text-xs text-muted-foreground">አቅራቢው ዜናውን ሲያቀርብ በመካከል ከምንጩ ቪዲዮ ቅንጭብ በድምጹ ይጫወታል፤ ሲያልቅ ወደ ስቱዲዮ ይመለሳል። ስክሪፕቱ ባለበት መስመር ድምጽ ፍጠር፤ ቅንጭቦቹ የሚሠሩት ድምጹ ከተፈጠረ በኋላ ነው። ቅንጭቡ የሌላ ሰው ከሆነ ባለቤቱን መጥቀስና መብት ማረጋገጥ የእርስዎ ኃላፊነት ነው።</p>
      <input ref={file} type="file" accept="video/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) add(f); e.target.value = ""; }} data-testid="input-clip-file" />
      <Button size="sm" variant="secondary" onClick={() => file.current?.click()} disabled={busy || !n} data-testid="button-add-clip">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} ቪዲዮ ጫን (ቅንጭቡ በራሱ ይመረጣል)
      </Button>
      {!n && <div className="text-xs text-muted-foreground">መጀመሪያ ስክሪፕት ፍጠር።</div>}
      {clips.map((c, i) => (
        <div key={i} className="space-y-2 rounded-md border border-border p-2.5" data-testid={`row-clip-${i}`}>
          <div className="flex items-center justify-between gap-2 text-sm"><span className="truncate">{c.name || `ቅንጭብ ${i + 1}`}</span>
            <Button size="icon" variant="ghost" onClick={() => up({ clips: clips.filter((_, k) => k !== i) })} aria-label="አስወግድ" data-testid={`button-remove-clip-${i}`}><Trash2 className="h-4 w-4" /></Button></div>
          <video src={media(c.url)} controls playsInline preload="metadata" className="max-h-40 w-full rounded bg-black" />
          <label className="block text-xs text-muted-foreground">የሚገባበት ቦታ
            <select value={Math.min(c.at, n)} onChange={(e) => set(i, { at: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground" data-testid={`select-clip-at-${i}`}>
              {data.segments.map((g, k) => <option key={k} value={k}>ከመስመር {k + 1} በፊት — {g.text.slice(0, 28)}…</option>)}
              <option value={n}>ከመጨረሻው በኋላ</option>
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
            <label>ከሰከንድ (መጀመሪያ)<Input type="number" min={0} step={0.5} value={c.start ?? 0} onChange={(e) => set(i, { start: num(e.target.value) })} className="mt-1 h-8" data-testid={`input-clip-start-${i}`} /></label>
            <label>ርዝመት (ሰከንድ)<Input type="number" min={1} max={30} step={0.5} value={c.len ?? 8} onChange={(e) => set(i, { len: Math.min(30, Math.max(1, num(e.target.value))) })} className="mt-1 h-8" data-testid={`input-clip-len-${i}`} /></label>
          </div>
        </div>
      ))}
    </div>
  );
}
