// TikTok Mizan UI: category tabs + AI guardrail, hourly news radar, evidence photos, broadcast branding.
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { queryClient, API_BASE } from "@/lib/queryClient";
import { type ProjectData, MIZAN_CATEGORIES, catOf, overlayOf, postJSON, media, introOf, i18nOk } from "@/lib/studio";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { useMediaLabelPrompt, MediaLabelToggle } from "@/components/MediaLabel";
import { mediaLabelOf } from "@shared/viralPlan";
import { TICKER_CHANNELS, DEFAULT_TICKER_CHANNELS, drawChannelIcon } from "@shared/tickerChannels";

/** The same drawn icon the ticker uses, for the channel picker. */
function ChannelIcon({ id, size = 22 }: { id: string; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { const c = ref.current; if (!c) return; const k = 2, x = c.getContext("2d"); if (!x) return; x.setTransform(k, 0, 0, k, 0, 0); x.clearRect(0, 0, size, size); drawChannelIcon(x, id, size / 2, size / 2, size / 2); }, [id, size]);
  return <canvas ref={ref} width={size * 2} height={size * 2} style={{ width: size, height: size }} aria-hidden />;
}
import { Loader2, Radar, RefreshCw, ExternalLink, ShieldCheck, AlertTriangle, Upload, Trash2, Wand2, Tv } from "lucide-react";

type Up = (p: Partial<ProjectData>) => void;
export type RadarItem = { id: string; title: string; titleAm: string; summary: string; link: string; source: string; scope: "et" | "world"; at: string; category: string };
export type Guard = { best: string; match: boolean; confidence: number; reason: string; bestAm: string; selectedAm: string; selected: string; topic: string } | null;

function ago(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 60) return `ከ${m} ደቂቃ በፊት`;
  const h = Math.round(m / 60); return h < 24 ? `ከ${h} ሰዓት በፊት` : `ከ${Math.round(h / 24)} ቀን በፊት`;
}

/** Calls the AI guardrail; returns the result (also when the category matches). */
export async function checkCategory(topic: string, category: string, script = ""): Promise<Guard> {
  if (!topic.trim()) return null;
  try {
    const r = await postJSON<any>("/api/category-check", { topic, category, script });
    return { ...r, topic };
  } catch { return null; }
}

export function CategoryTabs({ data, up, guard, setGuard, onProceed }: { data: ProjectData; up: Up; guard: Guard; setGuard: (g: Guard) => void; onProceed?: (cat: string) => void }) {
  const cur = data.category || "news";
  const [checking, setChecking] = useState(false);
  const pick = async (id: string) => {
    up({ category: id });
    if (data.topic) { setChecking(true); const g = await checkCategory(data.topic, id, data.script?.title || ""); setChecking(false); setGuard(g && !g.match ? g : null); }
  };
  return (
    <div className="space-y-2 rounded-xl border border-border bg-card p-4" data-testid="panel-mizan-category">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-semibold">ሚዛን ሚዲያ — የዜና ዘርፍ</div>
        {checking ? <span className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> AI እየፈተሸ ነው...</span> : <span className="flex items-center gap-1 text-xs text-muted-foreground"><ShieldCheck className="h-3 w-3" /> AI አራሚ በርቷል</span>}
      </div>
      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6" role="tablist">
        {MIZAN_CATEGORIES.map((c) => (
          <button key={c.id} type="button" role="tab" aria-selected={cur === c.id} onClick={() => pick(c.id)}
            className={`rounded-lg border px-2 py-2 text-center text-sm font-medium transition ${cur === c.id ? "border-transparent text-white" : "border-border hover:border-primary"}`}
            style={cur === c.id ? { background: c.color } : undefined} data-testid={`tab-category-${c.id}`}>
            {c.label}<div className={`text-[10px] ${cur === c.id ? "text-white/80" : "text-muted-foreground"}`}>{c.en}</div>
          </button>
        ))}
      </div>
      {guard && !guard.match && (
        <div className="space-y-2 rounded-lg border border-[#E0B53A] bg-[#E0B53A]/10 p-3" data-testid="card-category-guard">
          <div className="flex items-start gap-2 text-sm"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#a5812e]" />
            <div><b>ይህ ርዕስ የ{guard.selectedAm} ሳይሆን የ{guard.bestAm} ክፍል ነው፤ ወደ {guard.bestAm} ልቀይረው?</b>{guard.reason ? <div className="mt-1 text-xs text-muted-foreground">{guard.reason}</div> : null}</div></div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => { up({ category: guard.best }); setGuard(null); onProceed?.(guard.best); }} data-testid="button-guard-accept">አዎ፣ ወደ {guard.bestAm} ቀይር</Button>
            <Button size="sm" variant="ghost" onClick={() => { setGuard(null); onProceed?.(guard.selected); }} data-testid="button-guard-keep">አይ፣ {guard.selectedAm} ይቆይ</Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function NewsRadar({ data, onMake, busy }: { data: ProjectData; onMake: (it: RadarItem, all: RadarItem[]) => void; busy: boolean }) {
  const [scope, setScope] = useState<"all" | "et" | "world">("all");
  const [onlyCat, setOnlyCat] = useState(false);
  const [ask, setAsk] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // refresh every time the app is opened / brought back, and every 20 min while open
  const q = useQuery<any>({ queryKey: ["/api/news-radar"], staleTime: 10 * 60 * 1000, refetchOnMount: "always", refetchOnWindowFocus: true, refetchInterval: 20 * 60 * 1000 });
  const refresh = async () => {
    setRefreshing(true);
    try { const r = await fetch(`${(await import("@/lib/queryClient")).API_BASE}/api/news-radar?refresh=1`).then((x) => x.json()); queryClient.setQueryData(["/api/news-radar"], r); } finally { setRefreshing(false); }
  };
  // drop stories older than 3 h whenever enough newer ones exist (a phone may show an old cached list)
  const raw: RadarItem[] = q.data?.items || [];
  const fresh = raw.filter((x) => Date.now() - new Date(x.at).getTime() <= 3 * 3600 * 1000);
  const all: RadarItem[] = fresh.length >= 6 ? fresh : raw;
  const cat = data.category || "news";
  const list = all.filter((x) => (scope === "all" || x.scope === scope) && (!onlyCat || cat === "news" || x.category === cat)).slice(0, 24);
  return (
    <div className="rounded-xl border border-border bg-card p-4" data-testid="panel-news-radar">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold"><Radar className="h-4 w-4 text-primary" /> የዓለምና የኢትዮጵያ ትኩስ ክስተቶች (በየሰዓቱ)</div>
        <Button size="sm" variant="ghost" onClick={refresh} disabled={refreshing} data-testid="button-radar-refresh">{refreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} አሁን አድስ</Button>
      </div>
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        {([["all", "ሁሉም"], ["et", "ኢትዮጵያ"], ["world", "ዓለም"]] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setScope(k)} className={`rounded-full border px-3 py-1 text-xs ${scope === k ? "border-primary bg-primary text-primary-foreground" : "border-border"}`} data-testid={`button-radar-scope-${k}`}>{l}</button>
        ))}
        {cat !== "news" && <label className="ml-1 flex items-center gap-1.5 text-xs"><Switch checked={onlyCat} onCheckedChange={setOnlyCat} data-testid="switch-radar-only-cat" /> {catOf(cat)?.label} ብቻ</label>}
      </div>
      {q.isLoading ? <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> ዜናዎችን እየሰበሰብኩ ነው...</div> :
        !list.length ? <div className="text-sm text-muted-foreground">በዚህ ምርጫ ዜና አልተገኘም።</div> : (
          <ul className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
            {list.map((it) => {
              const c = catOf(it.category);
              return (
                <li key={it.id} className={`rounded-lg border p-3 ${ask === it.id ? "border-primary bg-primary/5" : "border-border"}`}>
                  <button type="button" className="w-full text-left" onClick={() => setAsk(ask === it.id ? null : it.id)} data-testid={`card-radar-${it.id}`}>
                    <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                      {c && <span className="rounded px-1.5 py-0.5 font-semibold text-white" style={{ background: c.color }}>{c.label}</span>}
                      <Badge variant="outline" className="text-[10px]">{it.scope === "et" ? "ኢትዮጵያ" : "ዓለም"}</Badge>
                      <span className="text-muted-foreground">{it.source} · {ago(it.at)}</span>
                    </div>
                    <div className="break-any text-sm font-semibold leading-snug">{it.titleAm || it.title}</div>
                    {it.titleAm && it.titleAm !== it.title && <div className="break-any mt-0.5 text-xs text-muted-foreground">{it.title}</div>}
                  </button>
                  {ask === it.id && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border pt-2" data-testid="card-radar-confirm">
                      <span className="text-sm font-medium">ይህንን ዜና ልስራው?</span>
                      <Button size="sm" onClick={() => { setAsk(null); onMake(it, all); }} disabled={busy} data-testid="button-radar-make">አዎ፣ ስክሪፕት አዘጋጅ</Button>
                      <Button size="sm" variant="ghost" onClick={() => setAsk(null)} data-testid="button-radar-cancel">ተወው</Button>
                      {it.link && <a href={it.link} target="_blank" rel="noopener noreferrer" className="ml-auto flex items-center gap-1 text-xs text-primary hover:underline">ምንጩን ክፈት <ExternalLink className="h-3 w-3" /></a>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      {q.data?.observed_at && <p className="mt-2 text-xs text-muted-foreground">የተሰበሰበበት፦ {new Date(q.data.observed_at).toLocaleString()} · መተግበሪያው ሲከፈት እና በየ20 ደቂቃው ይታደሳል · ከ3 ሰዓት በላይ የቆዩ በአዳዲሶች ይተካሉ · ምንጮች፦ {(q.data.sources || []).filter((s: any) => s.ok).map((s: any) => s.name).join("፣ ")}</p>}
      <p className="mt-1 text-xs text-muted-foreground">ከመለጠፍህ በፊት ዜናውን ከዋናው ምንጭ አረጋግጥ፤ ስክሪፕቱ ምንጩን በስም ይጠቅሳል።</p>
    </div>
  );
}

export function EvidencePanel({ data, up, uploadFile, onRewrite, busy }: { data: ProjectData; up: Up; uploadFile: (f: File) => Promise<any>; onRewrite: () => void; busy: boolean }) {
  const ev = data.evidence || [];
  const [working, setWorking] = useState<string | null>(null);
  const inp = useRef<HTMLInputElement>(null);
  const latest = useRef(ev); latest.current = ev;
  const labelPrompt = useMediaLabelPrompt("am");
  const describe = async (url: string, note = "") => {
    setWorking(url);
    try {
      const r = await postJSON<{ desc: string; caution?: string }>("/api/evidence-describe", { url, note });
      up({ evidence: latest.current.map((e) => (e.url === url ? { ...e, desc: r.desc, caution: r.caution } : e)) });
    } catch {} finally { setWorking(null); }
  };
  const add = async (files: FileList | null) => {
    if (!files) return;
    const room = Math.max(0, 4 - ev.length);
    const arr = Array.from(files).filter((f) => f.type.startsWith("image/")).slice(0, room);
    let next = [...ev];
    for (const f of arr) {
      const label = await labelPrompt.ask(f); if (!label) continue; // ኦርጅናል / ምሳሌ first — Cancel skips this photo
      setWorking("upload");
      try { const r = await uploadFile(f); next = [...latest.current, { url: r.url, mediaLabel: label, sourceType: "manual" as const }]; up({ evidence: next }); latest.current = next; describe(r.url); } catch {}
    }
    setWorking(null);
  };
  return (
    <div className="space-y-2 rounded-lg border border-border p-3" data-testid="panel-evidence">
      {labelPrompt.el}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><div className="text-sm font-medium">የማስረጃ ፎቶ (Evidence Photo)</div><div className="text-xs text-muted-foreground">በስቱዲዮው ትልቅ ስክሪን ላይ ሳይዛነፍ ይታያል፤ አቅራቢዎቹ ወደ ስክሪኑ እየጠቆሙ ይተነትናሉ (እስከ 4 ፎቶ)።</div></div>
        <input ref={inp} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ""; }} data-testid="input-evidence" />
        <Button size="sm" onClick={() => inp.current?.click()} disabled={ev.length >= 4 || working === "upload"} data-testid="button-upload-evidence">{working === "upload" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} ፎቶ ጫን</Button>
      </div>
      {ev.length > 0 && (
        <div className="space-y-2">
          {ev.map((e, i) => (
            <div key={e.url} className="flex gap-2 rounded-md border border-border p-2" data-testid={`row-evidence-${i}`}>
              <img src={media(e.url)} alt={`ማስረጃ ${i + 1}`} className="h-16 w-16 shrink-0 rounded object-contain bg-black" />
              <div className="min-w-0 flex-1 space-y-1">
                <Input value={e.note || ""} placeholder="ማስታወሻ (አማራጭ)፦ ለምሳሌ የሰነዱ ምንጭ" onChange={(x) => up({ evidence: ev.map((y, j) => (j === i ? { ...y, note: x.target.value } : y)) })} className="h-8 text-xs" data-testid={`input-evidence-note-${i}`} />
                <MediaLabelToggle lang="am" value={mediaLabelOf(e, "original")} onChange={(m) => up({ evidence: ev.map((y, j) => (j === i ? { ...y, mediaLabel: m } : y)) })} testId={`toggle-evidence-label-${i}`} />
                <div className="break-any text-xs text-muted-foreground">{working === e.url ? <span className="flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" /> AI ፎቶውን እያነበበ ነው...</span> : e.desc ? <>AI፦ {e.desc}{e.caution ? <span className="block text-[#a5812e]">{e.caution}</span> : null}</> : <button type="button" className="text-primary hover:underline" onClick={() => describe(e.url, e.note)} data-testid={`button-evidence-describe-${i}`}>AI ይግለጸው</button>}</div>
              </div>
              <Button size="icon" variant="ghost" aria-label="አስወግድ" onClick={() => up({ evidence: ev.filter((_, j) => j !== i) })} data-testid={`button-evidence-remove-${i}`}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
          <Button size="sm" variant="secondary" onClick={onRewrite} disabled={busy || !data.topic} data-testid="button-evidence-rewrite"><Wand2 className="h-4 w-4" /> ስክሪፕቱን በማስረጃው መሰረት አድስ</Button>
        </div>
      )}
    </div>
  );
}

export function BroadcastPanel({ data, up, onLogo, radarHeads, onTranslate, translating }: { data: ProjectData; up: Up; onLogo: (f: File) => void; radarHeads: () => string[]; onTranslate?: (textLang?: ProjectData["textLang"]) => void; translating?: boolean }) {
  const ov = overlayOf(data);
  const set = (p: Partial<NonNullable<ProjectData["overlay"]>>) => up({ overlay: { ...(data.overlay || {}), ...p } });
  const inp = useRef<HTMLInputElement>(null);
  const [heads, setHeads] = useState((data.tickerItems || []).join("\n"));
  useEffect(() => setHeads((data.tickerItems || []).join("\n")), [data.tickerItems?.join("|")]);
  // ticker mode: picked headlines / our channels / off
  const tMode: "news" | "social" | "off" = data.tickerMode === "off" || !ov.ticker ? "off" : data.tickerMode === "social" ? "social" : "news";
  const setMode = (m: "news" | "social" | "off") => up({ tickerMode: m, overlay: { ...(data.overlay || {}), ticker: m !== "off" } });
  // every story in the Ethiopia live newsroom (Amharic and English, newest first), then the world radar — the creator taps the ones to show
  const roomQ = useQuery<any>({ queryKey: ["ticker-newsroom"], staleTime: 60 * 1000, enabled: tMode === "news",
    queryFn: () => fetch(`${API_BASE}/api/amharic/news?cat=all&view=live`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : { items: [] })) });
  const radarQ = useQuery<any>({ queryKey: ["/api/news-radar"], staleTime: 10 * 60 * 1000, enabled: tMode === "news" });
  const picked = data.tickerItems || [];
  type Pick = { h: string; src?: string; at?: string };
  const pool: Pick[] = [
    ...((roomQ.data?.items || []) as any[]).map((x) => ({ h: String(x.titleAm || x.title || "").trim(), src: x.source, at: x.publishedAt })),
    ...((radarQ.data?.items || []) as any[]).map((x) => ({ h: String(x.titleAm || x.title || "").trim(), src: x.source, at: x.at })),
    ...radarHeads().map((h) => ({ h })),
  ].filter((x) => x.h);
  const seenH = new Set<string>(), choices: Pick[] = [];
  for (const x of [...picked.filter((h) => !pool.some((p) => p.h === h)).map((h) => ({ h })), ...pool]) { /* list order stays put when tapping */ if (seenH.has(x.h)) continue; seenH.add(x.h); choices.push(x); if (choices.length >= 40) break; }
  const loadingList = roomQ.isLoading || radarQ.isLoading;
  const togglePick = (h: string) => up({ tickerItems: picked.includes(h) ? picked.filter((x) => x !== h) : [...picked, h].slice(0, 8) });
  const chosenCh = data.tickerChannels && data.tickerChannels.length ? data.tickerChannels : DEFAULT_TICKER_CHANNELS;
  const toggleCh = (id: string) => { const n = chosenCh.includes(id) ? chosenCh.filter((x) => x !== id) : TICKER_CHANNELS.map((c) => c.id).filter((x) => x === id || chosenCh.includes(x)); if (n.length) up({ tickerChannels: n }); };
  return (
    <div className="space-y-3 rounded-lg border border-border p-3" data-testid="panel-broadcast">
      <div className="flex items-center gap-2 text-sm font-medium"><Tv className="h-4 w-4 text-primary" /> የቴሌቪዥን ብራንዲንግ (Broadcast Overlay)</div>
      <div className="flex items-center justify-between gap-3">
        <div><div className="text-sm">የሚዛን ሚዲያ ሎጎ (ከላይ በቀኝ)</div><div className="text-xs text-muted-foreground">{data.logoUrl ? "የጫንከው ሎጎ ይታያል" : "የሚዛን ሚዲያ አርማ በራሱ ይታያል — መጫን አያስፈልግም"}</div></div>
        <Switch checked={ov.logo} onCheckedChange={(v) => set({ logo: v })} data-testid="switch-overlay-logo" />
      </div>
      {ov.logo && (
        <div className="flex flex-wrap items-center gap-2">
          <Input value={ov.brandText} maxLength={24} onChange={(e) => set({ brandText: e.target.value })} className="h-8 max-w-[200px]" aria-label="የሎጎ ጽሑፍ" data-testid="input-brand-text" />
          <input ref={inp} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onLogo(f); e.target.value = ""; }} data-testid="input-brand-logo" />
          <Button size="sm" variant="secondary" onClick={() => inp.current?.click()} data-testid="button-upload-brand-logo"><Upload className="h-4 w-4" /> ሎጎ ጫን</Button>
          {data.logoUrl && <Button size="sm" variant="ghost" onClick={() => up({ logoUrl: "" })} data-testid="button-remove-brand-logo">የሚዛን ሚዲያ ሎጎ ተጠቀም</Button>}
        </div>
      )}
      <label className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">
        <span>TikTok ደህንነቱ የተጠበቀ ቦታ <span className="block text-xs text-muted-foreground">የዜና መስመሩና ንዑስ-ርዕሱ ከTikTok መግለጫና አዝራሮች በላይ ይቀመጣሉ</span></span>
        <Switch checked={data.safeArea ?? true} onCheckedChange={(v) => up({ safeArea: v })} data-testid="switch-safe-area" />
      </label>
      {ov.logo && (
        <div className="space-y-1.5">
          <div className="text-xs text-muted-foreground">የሎጎ መጠን፦ <span className="font-num">{Math.round((data.logoScale ?? 1.6) * 100)}%</span></div>
          <Slider min={0.3} max={2.6} step={0.1} value={[data.logoScale ?? 1.6]} onValueChange={([v]) => up({ logoScale: v })} data-testid="slider-logo-size" />
        </div>
      )}
      <div className="space-y-1.5 rounded-md border border-border p-2.5" data-testid="panel-text-language">
        <div className="text-sm">በማያ ገጽ ላይ የሚታየው ቋንቋ (ንዑስ-ርዕስ፣ የዜና መስመር፣ መለያዎች)</div>
        <div className="flex flex-wrap gap-1.5">
          {([["main", data.language === "en" ? "English" : "አማርኛ"], ["other", data.language === "en" ? "አማርኛ" : "English"], ["both", data.language === "en" ? "English + አማርኛ" : "አማርኛ + English"]] as const).map(([k, label]) => (
            <button key={k} type="button" onClick={() => { up({ textLang: k }); if (k !== "main" && !i18nOk(data)) onTranslate?.(k); }} className={`rounded-full border px-3 py-1 text-sm ${(data.textLang || "main") === k ? "border-primary bg-primary text-primary-foreground" : "border-border"}`} data-testid={`button-textlang-${k}`}>{label}</button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {translating ? <span className="flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" /> እየተተረጎመ ነው...</span> : <span>{i18nOk(data) ? "ትርጉም ተዘጋጅቷል ✓" : "ትርጉም ገና አልተፈጠረም"}</span>}
          <Button size="sm" variant="ghost" onClick={() => onTranslate?.()} disabled={translating || !data.segments.length} data-testid="button-translate-text"><Wand2 className="h-3.5 w-3.5" /> {i18nOk(data) ? "ትርጉሙን አድስ" : "ተርጉም"}</Button>
        </div>
      </div>
      <div className="space-y-1.5 rounded-md border border-border p-2.5" data-testid="panel-intro">
        <label className="flex items-center justify-between gap-2 text-sm">የስቱዲዮ መክፈቻ አኒሜሽን (ሲጀመር) <Switch checked={introOf(data).on} onCheckedChange={(v) => up({ intro: { ...(data.intro || {}), on: v } })} data-testid="switch-intro" /></label>
        {introOf(data).on && (
          <div className="grid gap-2 sm:grid-cols-2">
            <Input value={data.intro?.text ?? ""} placeholder={`ርዕስ፦ ${introOf(data).text}`} maxLength={28} onChange={(e) => up({ intro: { ...(data.intro || {}), text: e.target.value } })} className="h-8" data-testid="input-intro-text" />
            <Input value={data.intro?.sub ?? introOf(data).sub} placeholder="ንዑስ መስመር" maxLength={32} onChange={(e) => up({ intro: { ...(data.intro || {}), sub: e.target.value } })} className="h-8" data-testid="input-intro-sub" />
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-2" data-testid="row-overlay-presets">
        <Button size="sm" variant="secondary" onClick={() => set({ clock: false, weather: false, ticker: false })} data-testid="button-overlay-simple">ቀላል እይታ (ርዕስ + ሎጎ ብቻ)</Button>
        <Button size="sm" variant="ghost" onClick={() => up({ overlay: { ...(data.overlay || {}), clock: true, weather: true, ticker: true }, ...(data.tickerMode === "off" ? { tickerMode: "news" as const } : {}) })} data-testid="button-overlay-full">ሙሉ የዜና እይታ</Button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">የቀጥታ ሰዓት <Switch checked={ov.clock} onCheckedChange={(v) => set({ clock: v })} data-testid="switch-overlay-clock" /></label>
        <label className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">የአየር ሁኔታ <Switch checked={ov.weather} onCheckedChange={(v) => set({ weather: v })} data-testid="switch-overlay-weather" /></label>
      </div>
      <div className="space-y-2 rounded-md border border-border p-2.5" data-testid="panel-ticker-mode">
        <div className="text-sm font-medium">ከታች የሚሮጠው ቢጫ መስመር (Ticker)</div>
        <div className="grid grid-cols-3 gap-1.5">
          {([["news", "ዜናዎች"], ["social", "የኛ ቻናሎች"], ["off", "ሙሉ በሙሉ ዝጋ"]] as const).map(([k, l]) => (
            <button key={k} type="button" onClick={() => setMode(k)} className={`rounded-md border px-2 py-2 text-xs font-medium ${tMode === k ? "border-primary bg-primary text-primary-foreground" : "border-border"}`} data-testid={`button-ticker-mode-${k}`}>{l}</button>
          ))}
        </div>
        {tMode === "social" && (
          <div className="space-y-1.5" data-testid="list-ticker-channels">
            <p className="text-xs text-muted-foreground">የሚታዩትን ቻናሎች ይንኩ (ቢያንስ አንድ)። ከአይከናቸው ጋር ይሮጣሉ።</p>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {TICKER_CHANNELS.map((c) => { const on = chosenCh.includes(c.id); return (
                <button key={c.id} type="button" onClick={() => toggleCh(c.id)} className={`flex items-center gap-2 rounded-md border px-2.5 py-2 text-left text-sm ${on ? "border-primary bg-primary/10" : "border-border opacity-60"}`} data-testid={`button-ticker-channel-${c.id}`}>
                  <ChannelIcon id={c.id} /><span className="min-w-0 flex-1"><span className="block text-xs text-muted-foreground">{c.name}</span><span className="block truncate font-medium">{c.text}</span></span><span className="text-base">{on ? "✓" : ""}</span>
                </button>); })}
            </div>
          </div>
        )}
      </div>
      {tMode === "news" && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-3"><span className="w-24 text-xs text-muted-foreground">የመስመሩ ስም</span>
            <Input value={data.tickerLabel ?? "ሰበር ዜና"} maxLength={16} onChange={(e) => up({ tickerLabel: e.target.value })} className="h-8" data-testid="input-ticker-label-ov" /></div>
          <div className="flex flex-wrap gap-1.5">{["ሰበር ዜና", "ሰበር መረጃ", "አዲስ ዜና", "ቀጥታ"].map((l) => <button key={l} type="button" onClick={() => up({ tickerLabel: l })} className={`rounded-full border px-2.5 py-0.5 text-xs ${(data.tickerLabel ?? "ሰበር ዜና") === l ? "border-primary bg-primary text-primary-foreground" : "border-border"}`} data-testid={`button-ticker-preset-${l}`}>{l}</button>)}</div>
          <div className="text-xs text-muted-foreground">በመስመሩ ላይ እንዲሮጡ የሚፈልጓቸውን ርዕሶች ይንኩ (እስከ 8)። ያልመረጡት አይታይም፤ ምንም ካልመረጡ የዜናው ርዕስ ብቻ ይታያል።</div>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{choices.length ? `${choices.length} ዜናዎች · ${picked.length}/8 ተመርጠዋል` : ""}</span>
            <button type="button" className="underline" onClick={() => { void roomQ.refetch(); void radarQ.refetch(); }} data-testid="button-ticker-refresh">{roomQ.isFetching ? "እየታደሰ…" : "አድስ"}</button>
          </div>
          <div className="h-80 space-y-1 overflow-y-auto overscroll-contain rounded-md border border-border bg-muted/30 p-1.5" data-testid="list-ticker-picks">
            {choices.length ? choices.map((x, i) => { const on = picked.includes(x.h); return (
              <button key={x.h} type="button" onClick={() => togglePick(x.h)} className={`flex w-full items-start gap-2 rounded-md border px-2.5 py-1.5 text-left text-sm ${on ? "border-primary bg-primary/10" : "border-border bg-background"}`} data-testid={`button-ticker-pick-${i}`}>
                <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] ${on ? "border-primary bg-primary text-primary-foreground" : "border-border"}`}>{on ? "✓" : ""}</span>
                <span className="min-w-0 flex-1"><span className="block">{x.h}</span>{(x.src || x.at) && <span className="block text-[11px] text-muted-foreground">{[x.src, x.at ? new Date(x.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : ""].filter(Boolean).join(" · ")}</span>}</span>
              </button>); }) : <p className="p-2 text-xs text-muted-foreground">{loadingList ? "ዜናዎች እየተጫኑ ነው…" : "ለመምረጥ ዜና የለም — ከታች በእጅ መጻፍ ይችላሉ።"}</p>}
          </div>
          {picked.length > 0 && <Button size="sm" variant="ghost" onClick={() => up({ tickerItems: [] })} data-testid="button-ticker-clear">የመረጥኳቸውን አጽዳ ({picked.length})</Button>}
          <Textarea rows={2} value={heads} placeholder="ወይም በእጅ ይጻፉ — በየመስመሩ አንድ ርዕስ" onChange={(e) => setHeads(e.target.value)} onBlur={() => up({ tickerItems: heads.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 8) })} data-testid="input-ticker-items" />
        </div>
      )}
      <p className="text-xs text-muted-foreground">የሰዓቱ እና የቀኑ መረጃ የአዲስ አበባ ሰዓት (EAT) እና የኢትዮጵያ ዘመን አቆጣጠር ነው፤ የአየር ሁኔታው ከOpen-Meteo በየ30 ደቂቃው ይታደሳል።</p>
    </div>
  );
}
