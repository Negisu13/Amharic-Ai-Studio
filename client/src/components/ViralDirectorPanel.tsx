// Creative Viral Director panel (Amharic page, phase 1): plan beats after the voice, fill every beat with a free picture /
// clip (or the creator's own upload, or an optional capped Nano Banana image), switch the retention extras on/off, and
// the Originality Gate (visual variety + duplicate topic) for 60 s+ videos.
import { useEffect, useRef, useState } from "react";
import type { ProjectData } from "@/lib/studio";
import { postJSON, media } from "@/lib/studio";
import { VIRAL_DEFAULTS, NANO_CAP, NANO_COST, MAX_CLIPS, visualVariety, type ViralBeat, type ViralLayout, type ViralSettings } from "@shared/viralPlan";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { Clapperboard, Wand2, Upload, Sparkles, Loader2, ShieldCheck, AlertTriangle, CheckCircle2, MapPin } from "lucide-react";

const LAYOUT_LABEL: Record<ViralLayout, string> = { studio: "ስቱዲዮ", full: "ሙሉ ምስል", pip: "ምስል + አቅራቢ", split: "ስፕሊት", map: "ካርታ", graphic: "አሃዝ ካርድ" };
const NEEDS_MEDIA = (b: ViralBeat) => b.layout === "full" || b.layout === "pip" || b.layout === "split";
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export type DupResult = { dups: { title: string; module: string; when: string; score: number }[]; checked: number } | null;
/** the gate's verdict for 60 s+ videos (used by the page's approval checklist) */
export function originalityOk(d: ProjectData): { ok: boolean; why: string } {
  const long = (d.duration || 0) >= 60;
  if (!long) return { ok: true, why: "" };
  const v = d.viral, vv = visualVariety(v);
  if (!v?.on || !v.beats?.length) return { ok: false, why: "1 ደቂቃ በላይ ቪዲዮ፦ Creative Director ያስፈልጋል (≥ 4 የተለያዩ ምስሎች)" };
  if (vv.missing) return { ok: false, why: `${vv.missing} ትዕይንቶች ምስል የላቸውም — «ሁሉንም የጎደሉትን ሙላ»ን ይጫኑ` };
  if (vv.distinct < 4) return { ok: false, why: `የተለያዩ ምስሎች ${vv.distinct} ብቻ ናቸው (ቢያንስ 4)` };
  return { ok: true, why: "" };
}

export function ViralDirectorPanel({ data, up, upload, projects, pid }: {
  data: ProjectData; up: (p: Partial<ProjectData>) => void; upload: (f: File) => Promise<any>;
  projects: { id: number | string; title: string; updatedAt?: any }[]; pid: number | string | null;
}) {
  const { toast } = useToast();
  const [busy, setBusy] = useState<string>("");
  const [dup, setDup] = useState<DupResult>(null);
  const v = data.viral;
  const ready = !!data.audioUrl && data.segments.length > 0 && data.duration > 0;
  const long = (data.duration || 0) >= 60;
  const set = (p: Partial<ViralSettings>) => up({ viral: { ...(VIRAL_DEFAULTS as ViralSettings), beats: [], ...(v || {}), ...p } });
  const setBeat = (id: string, p: Partial<ViralBeat>) => v && set({ beats: v.beats.map((b) => (b.id === id ? { ...b, ...p } : b)) });
  const latest = useRef(v); latest.current = v;
  const patchBeat = (id: string, p: Partial<ViralBeat>) => { const cur = latest.current; if (!cur) return; const nv = { ...cur, beats: cur.beats.map((b) => (b.id === id ? { ...b, ...p } : b)) }; latest.current = nv; up({ viral: nv }); };

  async function plan() {
    setBusy("plan");
    try {
      const r = await postJSON<{ beats: ViralBeat[]; place: any; pollQ: any; ai: boolean }>("/api/viral/plan", { segments: data.segments, duration: data.duration, title: data.script?.title || data.topic, map: v?.map ?? true });
      const nv: ViralSettings = { ...(VIRAL_DEFAULTS as ViralSettings), ...(v || {}), on: true, beats: r.beats, place: r.place, pollQ: r.pollQ };
      latest.current = nv; up({ viral: nv });
      toast({ title: `🎬 ${r.beats.length} ትዕይንቶች ታቅደዋል`, description: r.ai ? "አሁን «ሁሉንም የጎደሉትን ሙላ»ን ይጫኑ።" : "AI ዳይሬክተሩ አልተገኘም፤ በቋሚ ሕጎች ታቅዷል።" });
      void checkDup();
    } catch (e: any) { toast({ title: "ማቀድ አልተቻለም", description: String(e?.message || e), variant: "destructive" }); }
    setBusy("");
  }
  const clipOk = useRef(true); // false once the server says there is no free video key
  async function autoOne(b: ViralBeat, prefer?: "clip" | "image") {
    // live motion first (full-screen / picture-in-picture beats, up to MAX_CLIPS a video), photos otherwise
    const clips = (latest.current?.beats || []).filter((x) => x.kind === "clip" && x.url && x.id !== b.id).length;
    const want = prefer || ((b.kind === "clip" || b.layout === "full" || b.layout === "pip") && clipOk.current && clips < MAX_CLIPS ? "clip" : "image");
    if (want === "clip") {
      try { const r = await postJSON<{ url: string }>("/api/viral/clip", { query: b.query || "" }); if (r?.url) { patchBeat(b.id, { url: r.url, kind: "clip", source: "stock" }); return true; } }
      catch (e: any) { if (/PEXELS_API_KEY|PIXABAY_API_KEY/.test(String(e?.message || e))) clipOk.current = false; /* fall back to a photo */ }
    }
    const seed = Math.max(0, (latest.current?.beats || []).findIndex((x) => x.id === b.id));
    try {
      const r = await postJSON<{ url: string }>("/api/viral/photo", { query: b.query || data.script?.title || "news", seed });
      if (r?.url) { patchBeat(b.id, { url: r.url, kind: "image", source: "stock" }); return true; }
    } catch (e: any) { lastWhy.current = String(e?.message || e); }
    return false;
  }
  const lastWhy = useRef("");
  async function fillAll() {
    if (!v) return; setBusy("fill");
    const need = v.beats.filter((b) => NEEDS_MEDIA(b) && !b.url);
    let ok = 0, cards = 0;
    // three at a time: photo (shorter / broader words on the server), else an app-drawn editorial card — never empty
    const queue = [...need];
    await Promise.all([0, 1, 2].map(async () => {
      for (let b = queue.shift(); b; b = queue.shift()) {
        if (await autoOne(b)) ok++;
        else { patchBeat(b.id, { layout: "graphic", url: undefined, kind: undefined, source: undefined }); cards++; }
      }
    }));
    setBusy("");
    toast({ title: `✅ ${ok + cards} ትዕይንቶች ተሞልተዋል`, description: cards ? `${ok} በነጻ ምስል፣ ${cards} በሚንቀሳቀስ የዜና ካርድ (ምስል አልተገኘም${lastWhy.current ? ` — ${lastWhy.current.slice(0, 80)}` : ""})።` : "ቅድመ-እይታውን ያጫውቱ።" });
  }
  async function nano(b: ViralBeat) {
    if (!v || (v.aiImages || 0) >= NANO_CAP) return;
    setBusy(`ai-${b.id}`);
    try {
      const r = await postJSON<{ url: string }>("/api/viral/image", { prompt: b.prompt || b.query || "" });
      const cur = latest.current!; const nv = { ...cur, aiImages: (cur.aiImages || 0) + 1, beats: cur.beats.map((x) => (x.id === b.id ? { ...x, url: r.url, kind: "image" as const, source: "ai" as const } : x)) };
      latest.current = nv; up({ viral: nv });
    } catch (e: any) { toast({ title: "Nano Banana አልሠራም", description: String(e?.message || e), variant: "destructive" }); }
    setBusy("");
  }
  async function onUpload(b: ViralBeat, f: File | undefined) {
    if (!f) return; setBusy(`up-${b.id}`);
    try { const r = await upload(f); const isV = /^video\//.test(f.type); patchBeat(b.id, { url: r.url, kind: isV ? "clip" : "image", source: "upload" }); }
    catch (e: any) { toast({ title: "መጫን አልተቻለም", description: String(e?.message || e), variant: "destructive" }); }
    setBusy("");
  }
  async function checkDup() {
    try {
      const text = [data.script?.hook, ...(data.script?.body || [])].filter(Boolean).join(" ");
      const r = await postJSON<DupResult>("/api/viral/dupcheck", { title: data.script?.title || data.topic, text, ref: String(pid ?? ""), projects: projects.filter((p) => String(p.id) !== String(pid)).slice(0, 60).map((p) => ({ id: p.id, title: p.title, updatedAt: p.updatedAt })) });
      setDup(r);
    } catch { setDup(null); }
  }
  useEffect(() => { if (v?.beats?.length && !dup) void checkDup(); }, [pid]);

  const vv = visualVariety(v), gate = originalityOk(data);
  const sw = (k: keyof ViralSettings, label: string, sub?: string) => (
    <label className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
      <span><span className="block text-sm">{label}</span>{sub && <span className="block text-[11px] text-muted-foreground">{sub}</span>}</span>
      <Switch checked={!!(v as any)?.[k]} onCheckedChange={(x) => set({ [k]: x } as any)} data-testid={`switch-viral-${String(k)}`} />
    </label>
  );

  return (
    <div className="rounded-xl border border-border bg-card p-4" data-testid="panel-viral-director">
      <div className="mb-1 flex items-center gap-2 font-semibold"><Clapperboard className="h-4 w-4 text-primary" /> Creative Viral Director</div>
      <p className="mb-3 text-xs text-muted-foreground">ከድምጹ በኋላ ስክሪፕቱን በ5–8 ሰከንድ ትዕይንቶች ከፍሎ ለእያንዳንዱ ምስል፣ ቪዲዮ፣ ካርታ ወይም የአሃዝ ካርድ ይመርጣል — ነጻ ምስሎች በነባሪ።</p>
      {!ready ? <p className="text-sm text-muted-foreground">መጀመሪያ «ድምጽ ፍጠር» — ትክክለኛ ጊዜዎቹ ያስፈልጋሉ።</p> : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button onClick={plan} disabled={!!busy} data-testid="button-viral-plan">{busy === "plan" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />} {v?.beats?.length ? "እንደገና አቅድ" : "Creative Director ፍጠር"}</Button>
            {!!v?.beats?.length && <Button variant="outline" onClick={fillAll} disabled={!!busy} data-testid="button-viral-fill">{busy === "fill" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} ሁሉንም የጎደሉትን ሙላ</Button>}
          </div>

          {!!v?.beats?.length && (<>
            {Math.abs((v.beats[v.beats.length - 1]?.end || 0) - data.duration) > 0.6 && (
              <div className="flex items-center gap-2 rounded-md bg-amber-500/10 p-2 text-xs" data-testid="viral-stale"><AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" /> ድምጹ ከታቀደ በኋላ ተቀይሯል — ጊዜዎቹ እንዲገጥሙ «እንደገና አቅድ»ን ይጫኑ።</div>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              {sw("on", "Viral Director በቪዲዮው ላይ", "ሲጠፋ ቪዲዮው እንደበፊቱ ይሆናል")}
              {sw("map", "የካርታ መግቢያ", "ዓለም → ሀገር → ከተማ፣ ፒን ይወርዳል")}
              {sw("pops", "የአሃዝ ብቅ-ባዮች", "ቁጥር፣ %፣ ብር ሲነገር")}
              {sw("sfx", "ለስላሳ የሽግግር ድምጾች", "whoosh / news pulse")}
              {sw("progress", "የታሪክ ሂደት አሞሌ + «ፋክት 2/5»")}
              {sw("poll", "የአስተያየት ካርድ (በ70%)", "ኮመንቶችን ይጨምራል")}
              {sw("loop", "እንከን የለሽ መመለሻ (Loop)", "መጨረሻው ወደ መጀመሪያው ይፈሳል · ሲበራ የሚዛን መግቢያ/መውጫ አይጨመርም")}
            </div>

            {v.place && v.map && (
              <div className="flex items-center gap-2"><MapPin className="h-4 w-4 shrink-0 text-primary" />
                <Input value={v.place.name} onChange={(e) => set({ place: { ...v.place!, name: e.target.value } })} className="h-9" data-testid="input-viral-place" />
                <span className="shrink-0 text-[11px] text-muted-foreground font-num">{v.place.lat.toFixed(2)}, {v.place.lon.toFixed(2)}</span>
              </div>
            )}
            {v.poll && v.pollQ && (
              <div className="grid gap-2 sm:grid-cols-3">
                <Input value={v.pollQ.q} onChange={(e) => set({ pollQ: { ...v.pollQ!, q: e.target.value } })} className="h-9 sm:col-span-3" data-testid="input-viral-poll-q" />
                <Input value={v.pollQ.a} onChange={(e) => set({ pollQ: { ...v.pollQ!, a: e.target.value } })} className="h-9" placeholder="A" data-testid="input-viral-poll-a" />
                <Input value={v.pollQ.b} onChange={(e) => set({ pollQ: { ...v.pollQ!, b: e.target.value } })} className="h-9" placeholder="B" data-testid="input-viral-poll-b" />
              </div>
            )}

            <ul className="space-y-2">
              {v.beats.map((b, i) => (
                <li key={b.id} className="rounded-lg border border-border p-2" data-testid={`viral-beat-${i}`}>
                  <div className="flex items-start gap-2">
                    <div className="h-16 w-10 shrink-0 overflow-hidden rounded bg-muted">
                      {b.url ? (b.kind === "clip" ? <video src={media(b.url)} muted playsInline className="h-full w-full object-cover" /> : <img src={media(b.url)} alt="" className="h-full w-full object-cover" />)
                        : <div className="flex h-full items-center justify-center text-[10px] text-muted-foreground">{b.layout === "map" ? "🗺️" : b.layout === "graphic" ? "📊" : b.layout === "studio" ? "🎙️" : "—"}</div>}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                        <span className="font-num">{fmt(b.start)}–{fmt(b.end)}</span>
                        {(Object.keys(LAYOUT_LABEL) as ViralLayout[]).filter((L) => L !== "map" || i === 0).map((L) => (
                          <button key={L} type="button" onClick={() => setBeat(b.id, { layout: L, kind: NEEDS_MEDIA({ ...b, layout: L }) ? b.kind || "image" : b.kind })}
                            className={`rounded-full border px-2 py-0.5 ${b.layout === L ? "border-primary bg-primary/10 text-foreground" : "border-border"}`} data-testid={`button-viral-layout-${i}-${L}`}>{LAYOUT_LABEL[L]}</button>
                        ))}
                      </div>
                      <div className="mt-1 line-clamp-2 text-xs">{b.text}</div>
                      {NEEDS_MEDIA(b) && (
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <Input value={b.query || ""} onChange={(e) => setBeat(b.id, { query: e.target.value })} className="h-8 max-w-[11rem] text-xs" placeholder="search words" data-testid={`input-viral-query-${i}`} />
                          <label className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border border-border px-2 text-xs">
                            {busy === `up-${b.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />} የራሴ
                            <input type="file" accept="image/*,video/*" className="hidden" onChange={(e) => onUpload(b, e.target.files?.[0])} data-testid={`input-viral-upload-${i}`} />
                          </label>
                          <Button size="sm" variant="outline" className="h-8 px-2 text-xs" disabled={!!busy} onClick={async () => { setBusy(`auto-${b.id}`); const ok = await autoOne(b); setBusy(""); if (!ok) toast({ title: "አልተገኘም", description: "የፍለጋ ቃሉን ይቀይሩ ወይም የራስዎን ይጫኑ።" }); }} data-testid={`button-viral-auto-${i}`}>
                            {busy === `auto-${b.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />} Auto{b.kind === "clip" ? " (ቪዲዮ)" : ""}
                          </Button>
                          <Button size="sm" variant="ghost" className="h-8 px-2 text-xs" disabled={!!busy || (v.aiImages || 0) >= NANO_CAP} onClick={() => nano(b)} data-testid={`button-viral-nano-${i}`}>
                            {busy === `ai-${b.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />} Nano Banana ≈${NANO_COST.toFixed(2)}
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-muted-foreground">Nano Banana የሚከፈልበት ነው (≈${NANO_COST.toFixed(2)}/ምስል)፤ በቪዲዮ እስከ {NANO_CAP}፦ እስካሁን {v.aiImages || 0} · ቀሪ {Math.max(0, NANO_CAP - (v.aiImages || 0))}</p>
          </>)}

          {/* Heal Patrol — Originality Gate */}
          <div className={`rounded-lg border p-3 ${gate.ok ? "border-border" : "border-destructive/50 bg-destructive/5"}`} data-testid="viral-originality-gate">
            <div className="mb-1 flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="h-4 w-4 text-primary" /> Heal Patrol — Originality Gate</div>
            <div className="flex items-start gap-2 text-sm">
              {gate.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />}
              <span>{!long ? "ከ1 ደቂቃ በታች — ፍተሻው አያስፈልግም" : gate.ok ? `የምስል ልዩነት ✓ — ${vv.distinct} የተለያዩ ምስሎች` : gate.why}</span>
            </div>
            {dup?.dups?.length ? (
              <div className="mt-2 rounded-md bg-amber-500/10 p-2 text-xs" data-testid="viral-dup-warning">
                <div className="mb-1 flex items-center gap-1 font-semibold"><AlertTriangle className="h-3.5 w-3.5 text-amber-600" /> ይህ ታሪክ ከዚህ በፊት ተሠርቶ ሊሆን ይችላል፦</div>
                {dup.dups.map((x, k) => <div key={k}>• {x.title} <span className="text-muted-foreground">({x.module}{x.when ? ` · ${new Date(x.when).toLocaleDateString()}` : ""})</span></div>)}
                <div className="mt-1 text-muted-foreground">በአንድ የTikTok መለያ ላይ ተመሳሳይ ታሪክ (በሌላ ቋንቋም ቢሆን) መለጠፍ «Unoriginal» ሊያስብል ይችላል።</div>
              </div>
            ) : dup ? <div className="mt-1 text-xs text-muted-foreground">ተመሳሳይ ታሪክ አልተገኘም ({dup.checked} ተፈትሸዋል)</div> : null}
            {!!v?.beats?.length && <Button size="sm" variant="ghost" className="mt-1 h-7 px-2 text-xs" onClick={checkDup} data-testid="button-viral-dupcheck">ተመሳሳይ ታሪክ እንደገና ፈትሽ</Button>}
          </div>
        </div>
      )}
    </div>
  );
}
