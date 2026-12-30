// Source-video sound bites: the narration pauses, the clip plays full screen WITH its own sound, then the studio comes back.
import { useRef, useState } from "react";
import { type ProjectData, type Clip, media, isPersonClip } from "@/lib/studio";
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

/** Find the real picture inside a video: sample frames and take the union of all non-black pixels (drops baked-in black bars). */
async function detectCrop(url: string, start: number, len: number): Promise<{ x: number; y: number; w: number; h: number } | undefined> {
  return new Promise((resolve) => {
    const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.preload = "auto"; v.crossOrigin = "anonymous"; v.src = media(url);
    const bail = setTimeout(() => resolve(undefined), 12000);
    v.onerror = () => { clearTimeout(bail); resolve(undefined); };
    v.onloadeddata = async () => {
      try {
        const vw = v.videoWidth, vh = v.videoHeight; if (!vw || !vh) throw 0;
        const cw = 160, ch = Math.max(16, Math.round((160 * vh) / vw)); const c = document.createElement("canvas"); c.width = cw; c.height = ch;
        const g = c.getContext("2d", { willReadFrequently: true })!;
        let x0 = cw, y0 = ch, x1 = 0, y1 = 0; const dur = Number.isFinite(v.duration) ? v.duration : start + len;
        for (let k = 0; k < 5; k++) {
          v.currentTime = Math.min(Math.max(0, dur - 0.2), start + (len * k) / 4);
          await new Promise<void>((r) => { const t = setTimeout(r, 1500); v.onseeked = () => { clearTimeout(t); r(); }; });
          g.drawImage(v, 0, 0, cw, ch); const px = g.getImageData(0, 0, cw, ch).data;
          const rowOn = (y: number) => { let n = 0; for (let x = 0; x < cw; x++) { const i = (y * cw + x) * 4; if (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11 > 28) n++; } return n > cw * 0.06; };
          const colOn = (x: number) => { let n = 0; for (let y = 0; y < ch; y++) { const i = (y * cw + x) * 4; if (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11 > 28) n++; } return n > ch * 0.06; };
          let a = 0; while (a < ch - 1 && !rowOn(a)) a++; let b = ch - 1; while (b > a && !rowOn(b)) b--;
          let l = 0; while (l < cw - 1 && !colOn(l)) l++; let r = cw - 1; while (r > l && !colOn(r)) r--;
          x0 = Math.min(x0, l); y0 = Math.min(y0, a); x1 = Math.max(x1, r + 1); y1 = Math.max(y1, b + 1);
        }
        clearTimeout(bail);
        const w = (x1 - x0) / cw, h = (y1 - y0) / ch;
        if (w < 0.3 || h < 0.3 || (w > 0.97 && h > 0.97)) return resolve(undefined); // nothing to crop (or detection looks wrong)
        resolve({ x: x0 / cw, y: y0 / ch, w, h });
      } catch { clearTimeout(bail); resolve(undefined); }
    };
  });
}

export function ClipsPanel({ data, up }: { data: ProjectData; up: Up }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const clips = data.clips || [];
  const n = data.segments.length;
  const set = (i: number, p: Partial<Clip>) => up({ clips: clips.map((c, k) => (k === i ? { ...c, ...p } : c)) });
  const num = (s: string) => { const v = parseFloat(s); return Number.isFinite(v) && v >= 0 ? v : 0; };
  // host / guest cut-away: the whole take (up to 3 minutes) from its start; a source excerpt keeps its 30 s limit
  const closeAt = (() => { const k = data.segments.findIndex((g) => g.kind === "cta"); return k >= 0 ? k : Math.max(0, n - 1); })();
  async function setKind(i: number, kind: NonNullable<Clip["kind"]>) {
    const c = clips[i]; if (!c) return;
    if (kind === "source") return set(i, { kind, len: Math.min(30, c.len ?? 8) });
    const dur = await probe(c.url).catch(() => 0);
    set(i, { kind, start: 0, len: Math.max(1, Math.min(180, dur > 0 ? Math.round(dur * 10) / 10 : c.len ?? 30)), role: c.role || (kind === "guest" ? "እንግዳ" : "ጋዜጠኛ"), ...(kind === "host" && !c.person ? { person: "ቃላአብ ሲሳይ" } : {}) });
  }

  async function add(f: File) {
    setBusy(true);
    try {
      const r = await uploadVideo(f);
      const dur = await probe(r.url);
      const pick = await autoPick(r.audioUrl, dur);
      // insert after the opening hook; further clips go after later lines so they never stack together
      const used = new Set(clips.map((c) => c.at)); let at = Math.min(n >= 3 ? 2 : 1, n);
      while (used.has(at) && at < n) at++;
      const crop = await detectCrop(r.url, pick.start, pick.len);
      up({ clips: [...clips, { at, url: r.url, start: pick.start, len: pick.len, name: f.name, crop, autoCrop: true, rot: 0 }] });
      toast({ title: "ቅንጭቡ በራሱ ተመርጧል", description: `ከ${pick.start}ሰ ጀምሮ ${pick.len}ሰ፣ ከመስመር ${at + 1} በፊት። ከፈለግህ ከታች ማስተካከል ትችላለህ።` });
    } catch (e: any) {
      toast({ title: "ቪዲዮው አልተጫነም", description: String(e?.message || e).slice(0, 200), variant: "destructive" });
    } finally { setBusy(false); }
  }

  return (
    <div className="space-y-3 rounded-lg border border-border p-3" data-testid="panel-source-clips">
      <div className="flex items-center gap-2 text-sm font-medium"><Clapperboard className="h-4 w-4 text-primary" /> የምንጭ ቪዲዮ ቅንጭብ (በራሱ ድምጽ)</div>
      <p className="text-xs text-muted-foreground">አቅራቢው ዜናውን ሲያቀርብ በመካከል ቪዲዮው በራሱ ድምጽ ይጫወታል፤ ሲያልቅ ወደ ስቱዲዮ ይመለሳል። የራስዎን (ጋዜጠኛ) ወይም የእንግዳ/ባለሙያ ቪዲዮ ሲጭኑ «ጋዜጠኛ» ወይም «እንግዳ» ይምረጡ፦ ሙሉው ቪዲዮ (እስከ 3 ደቂቃ) በሚዛን ሚዲያ ሽግግርና በስም መለያ ይገባል፣ ሲያልቅ አቅራቢዋ ተመልሳ ታጠቃልላለች። ስክሪፕቱ ባለበት መስመር ድምጽ ፍጠር፤ ቅንጭቦቹ የሚሠሩት ድምጹ ከተፈጠረ በኋላ ነው። ቅንጭቡ የሌላ ሰው ከሆነ ባለቤቱን መጥቀስና መብት ማረጋገጥ የእርስዎ ኃላፊነት ነው።</p>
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
          <div className="grid grid-cols-3 gap-1.5" data-testid={`row-clip-kind-${i}`}>
            {([["source", "የምንጭ ቅንጭብ"], ["host", "ጋዜጠኛ (እኔ)"], ["guest", "እንግዳ / ባለሙያ"]] as const).map(([k, l]) => (
              <button key={k} type="button" onClick={() => void setKind(i, k)} className={`rounded-md border px-2 py-1.5 text-xs font-medium ${(c.kind || "source") === k ? "border-primary bg-primary text-primary-foreground" : "border-border"}`} data-testid={`button-clip-kind-${k}-${i}`}>{l}</button>
            ))}
          </div>
          {isPersonClip(c) && (
            <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
              <label>ስም (በስክሪኑ ላይ)<Input value={c.person ?? ""} maxLength={40} placeholder={c.kind === "guest" ? "የእንግዳው ስም" : "ቃላአብ ሲሳይ"} onChange={(e) => set(i, { person: e.target.value })} className="mt-1 h-8" data-testid={`input-clip-person-${i}`} /></label>
              <label>ኃላፊነት<Input value={c.role ?? ""} maxLength={40} placeholder={c.kind === "guest" ? "የኢኮኖሚ ባለሙያ" : "ጋዜጠኛ"} onChange={(e) => set(i, { role: e.target.value })} className="mt-1 h-8" data-testid={`input-clip-role-${i}`} /></label>
            </div>
          )}
          <label className="block text-xs text-muted-foreground">የሚገባበት ቦታ
            <select value={Math.min(c.at, n)} onChange={(e) => set(i, { at: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground" data-testid={`select-clip-at-${i}`}>
              {data.segments.map((g, k) => <option key={k} value={k}>ከመስመር {k + 1} በፊት — {g.text.slice(0, 28)}…</option>)}
              <option value={n}>ከመጨረሻው በኋላ</option>
            </select>
          </label>
          {n > 1 && <Button size="sm" variant={c.at === closeAt ? "default" : "outline"} onClick={() => set(i, { at: closeAt })} data-testid={`button-clip-before-close-${i}`}>ከማጠቃለያው በፊት (አቅራቢዋ ከዚያ ታጠቃልላለች)</Button>}
          <label className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1.5 text-xs">
            <span>ጥቁር ጠርዞችን በራስ ቆርጦ ክፈፉን ሙላ {c.crop ? `(ተገኝቷል: ${Math.round(c.crop.w * 100)}×${Math.round(c.crop.h * 100)}%)` : "(ምንም ጥቁር ጠርዝ አልተገኘም)"}</span>
            <input type="checkbox" checked={c.autoCrop !== false} onChange={(e) => set(i, { autoCrop: e.target.checked })} data-testid={`check-clip-crop-${i}`} />
          </label>
          <label className="block text-xs text-muted-foreground">ዘንበል ማስተካከያ: {(c.rot || 0).toFixed(1)}°
            <input type="range" min={-15} max={15} step={0.5} value={c.rot || 0} onChange={(e) => set(i, { rot: Number(e.target.value) })} className="mt-1 w-full" data-testid={`slider-clip-rot-${i}`} />
          </label>
          <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
            <label>ከሰከንድ (መጀመሪያ)<Input type="number" min={0} step={0.5} value={c.start ?? 0} onChange={(e) => set(i, { start: num(e.target.value) })} className="mt-1 h-8" data-testid={`input-clip-start-${i}`} /></label>
            <label>ርዝመት (ሰከንድ{isPersonClip(c) ? "፣ እስከ 180" : ""})<Input type="number" min={1} max={isPersonClip(c) ? 180 : 30} step={0.5} value={c.len ?? 8} onChange={(e) => set(i, { len: Math.min(isPersonClip(c) ? 180 : 30, Math.max(1, num(e.target.value))) })} className="mt-1 h-8" data-testid={`input-clip-len-${i}`} /></label>
          </div>
        </div>
      ))}
    </div>
  );
}
