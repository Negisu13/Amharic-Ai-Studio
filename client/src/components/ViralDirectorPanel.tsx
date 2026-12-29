// Creative Viral Director panel (Amharic page, phase 1): plan beats after the voice, fill every beat with a free picture /
// clip (or the creator's own upload, or an optional capped Nano Banana image), switch the retention extras on/off, and
// the Originality Gate (visual variety + duplicate topic) for 60 s+ videos.
import { useEffect, useRef, useState } from "react";
import { postJSON, media } from "@/lib/studio";
import { VIRAL_DEFAULTS, NANO_CAP, NANO_COST, MAX_CLIPS, visualVariety, cardsFor, type ViralBeat, type ViralLayout, type ViralSettings, mediaLabelOf } from "@shared/viralPlan";
import { useMediaLabelPrompt, MediaLabelToggle } from "@/components/MediaLabel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { Clapperboard, Wand2, Upload, Sparkles, Loader2, ShieldCheck, AlertTriangle, CheckCircle2, MapPin } from "lucide-react";

const LAYOUT_LABEL: Record<"am" | "en", Record<ViralLayout, string>> = {
  am: { studio: "ስቱዲዮ", full: "ሙሉ ምስል", pip: "ምስል + አቅራቢ", split: "ስፕሊት", map: "ካርታ", graphic: "አሃዝ ካርድ", stat: "በመቶ ካርድ", compare: "ንጽጽር", timeline: "የጊዜ ሰሌዳ", quote: "ርዕስ/ጥቅስ" },
  en: { studio: "Studio", full: "Full picture", pip: "Picture + anchor", split: "Split", map: "Map", graphic: "Figure card", stat: "Stat ring", compare: "Comparison", timeline: "Timeline", quote: "Headline/quote" },
};
/** what the page gives the panel (Amharic page and English page alike) */
export type ViralHost = { viral?: ViralSettings; segments: any[]; duration: number; audioUrl?: string; title: string; scriptText: string; lang: "am" | "en" };
const NEEDS_MEDIA = (b: ViralBeat) => b.layout === "full" || b.layout === "pip" || b.layout === "split";
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export type DupResult = { dups: { title: string; module: string; when: string; score: number }[]; checked: number } | null;
/** the gate's verdict for 60 s+ videos (used by the page's approval checklist) */
export function originalityOk(d: { duration?: number; viral?: ViralSettings }, lang: "am" | "en" = "am"): { ok: boolean; why: string } {
  const long = (d.duration || 0) >= 60, en = lang === "en";
  if (!long) return { ok: true, why: "" };
  const v = d.viral, vv = visualVariety(v);
  if (!v?.on || !v.beats?.length) return { ok: false, why: en ? "1 min+ video: run the Creative Director (≥ 4 different visuals)" : "1 ደቂቃ በላይ ቪዲዮ፦ Creative Director ያስፈልጋል (≥ 4 የተለያዩ ምስሎች)" };
  if (vv.missing) return { ok: false, why: en ? `${vv.missing} scenes have no picture — tap "Auto-fill all missing"` : `${vv.missing} ትዕይንቶች ምስል የላቸውም — «ሁሉንም የጎደሉትን ሙላ»ን ይጫኑ` };
  if (vv.distinct < 4) return { ok: false, why: en ? `Only ${vv.distinct} different visuals (need 4)` : `የተለያዩ ምስሎች ${vv.distinct} ብቻ ናቸው (ቢያንስ 4)` };
  return { ok: true, why: "" };
}

export function ViralDirectorPanel({ host, onViral, upload, projects, pid }: {
  host: ViralHost; onViral: (v: ViralSettings) => void; upload: (f: File) => Promise<any>;
  projects: { id: number | string; title: string; updatedAt?: any }[]; pid: number | string | null;
}) {
  const { toast } = useToast();
  const [busy, setBusy] = useState<string>("");
  const [dup, setDup] = useState<DupResult>(null);
  const labelPrompt = useMediaLabelPrompt(host.lang);
  const v = host.viral, en = host.lang === "en", tr = (am: string, eng: string) => (en ? eng : am);
  const up = (p: { viral: ViralSettings }) => onViral({ ...p.viral, lang: host.lang });
  const ready = !!host.audioUrl && host.segments.length > 0 && host.duration > 0;
  const long = (host.duration || 0) >= 60;
  const set = (p: Partial<ViralSettings>) => up({ viral: { ...(VIRAL_DEFAULTS as ViralSettings), beats: [], ...(v || {}), ...p } });
  const setBeat = (id: string, p: Partial<ViralBeat>) => v && set({ beats: v.beats.map((b) => (b.id === id ? { ...b, ...p } : b)) });
  const latest = useRef(v); latest.current = v;
  const patchBeat = (id: string, p: Partial<ViralBeat>) => { const cur = latest.current; if (!cur) return; const nv = { ...cur, beats: cur.beats.map((b) => (b.id === id ? { ...b, ...p } : b)) }; latest.current = nv; up({ viral: nv }); };

  async function plan() {
    setBusy("plan");
    try {
      const r = await postJSON<{ beats: ViralBeat[]; place: any; pollQ: any; ai: boolean }>("/api/viral/plan", { segments: host.segments, duration: host.duration, title: host.title, map: v?.map ?? true, lang: host.lang });
      const nv: ViralSettings = { ...(VIRAL_DEFAULTS as ViralSettings), ...(v || {}), on: true, beats: r.beats, place: r.place, pollQ: r.pollQ };
      latest.current = nv; up({ viral: nv });
      toast({ title: tr(`🎬 ${r.beats.length} ትዕይንቶች ታቅደዋል`, `🎬 ${r.beats.length} scenes planned`), description: r.ai ? tr("አሁን «ሁሉንም የጎደሉትን ሙላ»ን ይጫኑ።", "Now tap \"Auto-fill all missing\".") : tr("AI ዳይሬክተሩ አልተገኘም፤ በቋሚ ሕጎች ታቅዷል።", "AI director unavailable — planned with built-in rules.") });
      void checkDup();
    } catch (e: any) { toast({ title: tr("ማቀድ አልተቻለም", "Could not plan"), description: String(e?.message || e), variant: "destructive" }); }
    setBusy("");
  }
  const clipOk = useRef(true); // false once the server says there is no free video key
  async function autoOne(b: ViralBeat, prefer?: "clip" | "image") {
    // live motion first (full-screen / picture-in-picture beats, up to MAX_CLIPS a video), photos otherwise
    const clips = (latest.current?.beats || []).filter((x) => x.kind === "clip" && x.url && x.id !== b.id).length;
    const want = prefer || ((b.kind === "clip" || b.layout === "full" || b.layout === "pip") && clipOk.current && clips < MAX_CLIPS ? "clip" : "image");
    if (want === "clip") {
      try { const r = await postJSON<{ url: string }>("/api/viral/clip", { query: b.query || "" }); if (r?.url) { patchBeat(b.id, { url: r.url, kind: "clip", source: "stock", mediaLabel: "illustration", sourceType: "auto" }); return true; } }
      catch (e: any) { if (/PEXELS_API_KEY|PIXABAY_API_KEY/.test(String(e?.message || e))) clipOk.current = false; /* fall back to a photo */ }
    }
    const seed = Math.max(0, (latest.current?.beats || []).findIndex((x) => x.id === b.id));
    try {
      const r = await postJSON<{ url: string }>("/api/viral/photo", { query: b.query || host.title || "news", seed });
      if (r?.url) { patchBeat(b.id, { url: r.url, kind: "image", source: "stock", mediaLabel: "illustration", sourceType: "auto" }); return true; }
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
        else { // no photo anywhere: the animated card that fits the scene's words best (figure, %, dates, two values, headline)
          const prev = latest.current?.beats[latest.current.beats.findIndex((x) => x.id === b.id) - 1]?.layout;
          const L = cardsFor(b.text || "").find((k) => k !== prev) || "quote";
          patchBeat(b.id, { layout: L as ViralLayout, url: undefined, kind: undefined, source: undefined }); cards++;
        }
      }
    }));
    setBusy("");
    toast({ title: tr(`✅ ${ok + cards} ትዕይንቶች ተሞልተዋል`, `✅ ${ok + cards} scenes filled`), description: cards ? tr(`${ok} በነጻ ምስል፣ ${cards} በሚንቀሳቀስ የዜና ካርድ (ምስል አልተገኘም${lastWhy.current ? ` — ${lastWhy.current.slice(0, 80)}` : ""})።`, `${ok} with free media, ${cards} with animated cards (no photo found${lastWhy.current ? ` — ${lastWhy.current.slice(0, 80)}` : ""}).`) : tr("ቅድመ-እይታውን ያጫውቱ።", "Play the preview.") });
  }
  async function nano(b: ViralBeat) {
    if (!v || (v.aiImages || 0) >= NANO_CAP) return;
    setBusy(`ai-${b.id}`);
    try {
      const r = await postJSON<{ url: string }>("/api/viral/image", { prompt: b.prompt || b.query || "" });
      const cur = latest.current!; const nv = { ...cur, aiImages: (cur.aiImages || 0) + 1, beats: cur.beats.map((x) => (x.id === b.id ? { ...x, url: r.url, kind: "image" as const, source: "ai" as const, mediaLabel: "illustration" as const, sourceType: "auto" as const } : x)) };
      latest.current = nv; up({ viral: nv });
    } catch (e: any) { toast({ title: tr("Nano Banana አልሠራም", "Nano Banana failed"), description: String(e?.message || e), variant: "destructive" }); }
    setBusy("");
  }
  async function onUpload(b: ViralBeat, f: File | undefined) {
    if (!f) return;
    const label = await labelPrompt.ask(f); if (!label) return; // nothing is attached until Original / Illustration is chosen
    setBusy(`up-${b.id}`);
    try { const r = await upload(f); const isV = /^video\//.test(f.type); patchBeat(b.id, { url: r.url, kind: isV ? "clip" : "image", source: "upload", mediaLabel: label, sourceType: "manual" }); }
    catch (e: any) { toast({ title: tr("መጫን አልተቻለም", "Upload failed"), description: String(e?.message || e), variant: "destructive" }); }
    setBusy("");
  }
  async function checkDup() {
    try {
      const text = host.scriptText;
      const r = await postJSON<DupResult>("/api/viral/dupcheck", { title: host.title, text, ref: String(pid ?? ""), projects: projects.filter((p) => String(p.id) !== String(pid)).slice(0, 60).map((p) => ({ id: p.id, title: p.title, updatedAt: p.updatedAt })) });
      setDup(r);
    } catch { setDup(null); }
  }
  useEffect(() => { if (v?.beats?.length && !dup) void checkDup(); }, [pid]);

  const vv = visualVariety(v), gate = originalityOk(host, host.lang);
  const sw = (k: keyof ViralSettings, label: string, sub?: string) => (
    <label className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
      <span><span className="block text-sm">{label}</span>{sub && <span className="block text-[11px] text-muted-foreground">{sub}</span>}</span>
      <Switch checked={!!(v as any)?.[k]} onCheckedChange={(x) => set({ [k]: x } as any)} data-testid={`switch-viral-${String(k)}`} />
    </label>
  );

  return (
    <div className="rounded-xl border border-border bg-card p-4" data-testid="panel-viral-director">
      {labelPrompt.el}
      <div className="mb-1 flex items-center gap-2 font-semibold"><Clapperboard className="h-4 w-4 text-primary" /> Creative Viral Director</div>
      <p className="mb-3 text-xs text-muted-foreground">{tr("ከድምጹ በኋላ ስክሪፕቱን በ5–8 ሰከንድ ትዕይንቶች ከፍሎ ለእያንዳንዱ ምስል፣ ቪዲዮ፣ ካርታ ወይም የአሃዝ ካርድ ይመርጣል — ነጻ ምስሎች በነባሪ።", "After the voice, the script is split into 5–8 s scenes; each gets a picture, clip, map or animated card — free media by default.")}</p>
      {!ready ? <p className="text-sm text-muted-foreground">{tr("መጀመሪያ «ድምጽ ፍጠር» — ትክክለኛ ጊዜዎቹ ያስፈልጋሉ።", "Make the voice first — the exact timings are needed.")}</p> : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button onClick={plan} disabled={!!busy} data-testid="button-viral-plan">{busy === "plan" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />} {v?.beats?.length ? tr("እንደገና አቅድ", "Re-plan") : tr("Creative Director ፍጠር", "Run Creative Director")}</Button>
            {!!v?.beats?.length && <Button variant="outline" onClick={fillAll} disabled={!!busy} data-testid="button-viral-fill">{busy === "fill" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} {tr("ሁሉንም የጎደሉትን ሙላ", "Auto-fill all missing")}</Button>}
          </div>

          {!!v?.beats?.length && (<>
            {Math.abs((v.beats[v.beats.length - 1]?.end || 0) - host.duration) > 0.6 && (
              <div className="flex items-center gap-2 rounded-md bg-amber-500/10 p-2 text-xs" data-testid="viral-stale"><AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" /> {tr("ድምጹ ከታቀደ በኋላ ተቀይሯል — ጊዜዎቹ እንዲገጥሙ «እንደገና አቅድ»ን ይጫኑ።", "The voice changed after planning — tap Re-plan so the timings match.")}</div>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              {sw("on", tr("Viral Director በቪዲዮው ላይ", "Viral Director on this video"), tr("ሲጠፋ ቪዲዮው እንደበፊቱ ይሆናል", "Off = the video stays as before"))}
              {sw("map", tr("የካርታ መግቢያ", "Map zoom intro"), tr("ዓለም → ሀገር → ከተማ፣ ፒን ይወርዳል", "World → country → city, pin drops"))}
              {sw("pops", tr("የአሃዝ ብቅ-ባዮች", "Kinetic figure pop-ups"), tr("ቁጥር፣ %፣ ብር ሲነገር", "When a number, % or money is spoken"))}
              {sw("sfx", tr("ለስላሳ የሽግግር ድምጾች", "Soft transition sounds"), "whoosh / news pulse")}
              {sw("progress", tr("የታሪክ ሂደት አሞሌ + «ፋክት 2/5»", "Story progress bar + \"FACT 2/5\""))}
              {sw("poll", tr("የአስተያየት ካርድ (በ70%)", "Poll card (at 70%)"), tr("ኮመንቶችን ይጨምራል", "Drives comments"))}
              {sw("loop", tr("እንከን የለሽ መመለሻ (Loop)", "Seamless loop ending"), tr("መጨረሻው ወደ መጀመሪያው ይፈሳል · ሲበራ የሚዛን መግቢያ/መውጫ አይጨመርም", "The end flows into the start · no Mizan intro/outro when on"))}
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
                <li key={b.id} className={`relative rounded-lg border p-2 ${b.off ? "border-dashed border-border bg-muted/40" : "border-border"}`} data-testid={`viral-beat-${i}`}>
                  {/* ON / OFF: OFF shows this time as plain studio (anchor only); the chosen visual is kept for ON */}
                  <label className="absolute right-2 top-2 z-10 flex items-center gap-1 text-[10px] font-medium text-muted-foreground">
                    {b.off ? tr("ጠፍቷል", "Off") : tr("በርቷል", "On")}
                    <Switch checked={!b.off} onCheckedChange={(c) => setBeat(b.id, { off: !c })} className="scale-75" data-testid={`switch-viral-beat-${i}`} />
                  </label>
                  <div className={`flex items-start gap-2 pr-16 transition-opacity ${b.off ? "opacity-50" : ""}`}>
                    <div className="h-16 w-10 shrink-0 overflow-hidden rounded bg-muted">
                      {b.url ? (b.kind === "clip" ? <video src={media(b.url)} muted playsInline className="h-full w-full object-cover" /> : <img src={media(b.url)} alt="" className="h-full w-full object-cover" />)
                        : <div className="flex h-full items-center justify-center text-[10px] text-muted-foreground">{b.layout === "map" ? "🗺️" : b.layout === "studio" ? "🎙️" : NEEDS_MEDIA(b) ? "—" : "📊"}</div>}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                        <span className="font-num">{fmt(b.start)}–{fmt(b.end)}</span>
                        {(Object.keys(LAYOUT_LABEL.am) as ViralLayout[]).filter((L) => L !== "map" || i === 0).map((L) => (
                          <button key={L} type="button" onClick={() => setBeat(b.id, { layout: L, kind: NEEDS_MEDIA({ ...b, layout: L }) ? b.kind || "image" : b.kind })}
                            className={`rounded-full border px-2 py-0.5 ${b.layout === L ? "border-primary bg-primary/10 text-foreground" : "border-border"}`} data-testid={`button-viral-layout-${i}-${L}`}>{LAYOUT_LABEL[host.lang][L]}</button>
                        ))}
                      </div>
                      <div className="mt-1 line-clamp-2 text-xs">{b.text}</div>
                      {NEEDS_MEDIA(b) && (
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <Input value={b.query || ""} onChange={(e) => setBeat(b.id, { query: e.target.value })} className="h-8 max-w-[11rem] text-xs" placeholder="search words" data-testid={`input-viral-query-${i}`} />
                          <label className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border border-border px-2 text-xs">
                            {busy === `up-${b.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />} {tr("የራሴ", "Mine")}
                            <input type="file" accept="image/*,video/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void onUpload(b, f); }} data-testid={`input-viral-upload-${i}`} />
                          </label>
                          <Button size="sm" variant="outline" className="h-8 px-2 text-xs" disabled={!!busy} onClick={async () => { setBusy(`auto-${b.id}`); const ok = await autoOne(b); setBusy(""); if (!ok) toast({ title: tr("አልተገኘም", "Nothing found"), description: tr("የፍለጋ ቃሉን ይቀይሩ ወይም የራስዎን ይጫኑ።", "Change the search words or upload your own.") }); }} data-testid={`button-viral-auto-${i}`}>
                            {busy === `auto-${b.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />} Auto{b.kind === "clip" ? tr(" (ቪዲዮ)", " (video)") : ""}
                          </Button>
                          <Button size="sm" variant="ghost" className="h-8 px-2 text-xs" disabled={!!busy || (v.aiImages || 0) >= NANO_CAP} onClick={() => nano(b)} data-testid={`button-viral-nano-${i}`}>
                            {busy === `ai-${b.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />} Nano Banana ≈${NANO_COST.toFixed(2)}
                          </Button>
                          {b.url && <MediaLabelToggle lang={host.lang} value={mediaLabelOf(b)} aiLocked={b.source === "ai"} onChange={(m) => setBeat(b.id, { mediaLabel: m })} testId={`toggle-viral-label-${i}`} />}
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-muted-foreground">{tr(`Nano Banana የሚከፈልበት ነው (≈$${NANO_COST.toFixed(2)}/ምስል)፤ በቪዲዮ እስከ ${NANO_CAP}፦ እስካሁን ${v.aiImages || 0} · ቀሪ ${Math.max(0, NANO_CAP - (v.aiImages || 0))}`, `Nano Banana is paid (≈$${NANO_COST.toFixed(2)}/image); up to ${NANO_CAP} per video: used ${v.aiImages || 0} · left ${Math.max(0, NANO_CAP - (v.aiImages || 0))}`)}</p>
          </>)}

          {/* Heal Patrol — Originality Gate */}
          <div className={`rounded-lg border p-3 ${gate.ok ? "border-border" : "border-destructive/50 bg-destructive/5"}`} data-testid="viral-originality-gate">
            <div className="mb-1 flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="h-4 w-4 text-primary" /> Heal Patrol — Originality Gate</div>
            <div className="flex items-start gap-2 text-sm">
              {gate.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />}
              <span>{!long ? tr("ከ1 ደቂቃ በታች — ፍተሻው አያስፈልግም", "Under 1 minute — not required") : gate.ok ? tr(`የምስል ልዩነት ✓ — ${vv.distinct} የተለያዩ ምስሎች`, `Visual variety ✓ — ${vv.distinct} different visuals`) : gate.why}</span>
            </div>
            {dup?.dups?.length ? (
              <div className="mt-2 rounded-md bg-amber-500/10 p-2 text-xs" data-testid="viral-dup-warning">
                <div className="mb-1 flex items-center gap-1 font-semibold"><AlertTriangle className="h-3.5 w-3.5 text-amber-600" /> {tr("ይህ ታሪክ ከዚህ በፊት ተሠርቶ ሊሆን ይችላል፦", "This story may already have been produced:")}</div>
                {dup.dups.map((x, k) => <div key={k}>• {x.title} <span className="text-muted-foreground">({x.module}{x.when ? ` · ${new Date(x.when).toLocaleDateString()}` : ""})</span></div>)}
                <div className="mt-1 text-muted-foreground">{tr("በአንድ የTikTok መለያ ላይ ተመሳሳይ ታሪክ (በሌላ ቋንቋም ቢሆን) መለጠፍ «Unoriginal» ሊያስብል ይችላል።", "Posting the same story twice on one TikTok account (even in another language) can be flagged as Unoriginal.")}</div>
              </div>
            ) : dup ? <div className="mt-1 text-xs text-muted-foreground">{tr(`ተመሳሳይ ታሪክ አልተገኘም (${dup.checked} ተፈትሸዋል)`, `No duplicate found (${dup.checked} checked)`)}</div> : null}
            {!!v?.beats?.length && <Button size="sm" variant="ghost" className="mt-1 h-7 px-2 text-xs" onClick={checkDup} data-testid="button-viral-dupcheck">{tr("ተመሳሳይ ታሪክ እንደገና ፈትሽ", "Check duplicates again")}</Button>}
          </div>
        </div>
      )}
    </div>
  );
}
