// Amharic page ONLY — Ethiopia-only live newsroom (verified sources, 12 tabs, SSE push). Isolated from the English page.
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw, ShieldCheck, ChevronDown, ChevronUp, ExternalLink, Radio } from "lucide-react";
import { Button } from "@/components/ui/button";
import { API_BASE } from "@/lib/queryClient";

export type AmStory = {
  id: string; title: string; summary: string; url: string; source: string; sourceKey: string; group: string; badge: string;
  categories: string[]; publishedAt: string; ingestedAt: string; verifiedBy: number;
  titleAm?: string; // Amharic title of an English headline (translated once on the server)
  others: { source: string; badge: string; url: string; publishedAt: string }[];
};
type Resp = { items: AmStory[]; counts: { live: number; history: number }; lastChecked: string | null; persistent: boolean };

export const AM_TABS: [string, string][] = [
  ["all", "ሁሉም"], ["ministries", "የመንግስት ሚኒስቴር መስሪያ ቤቶች"], ["universities", "ዩኒቨርሲቲዎች"], ["religious", "የሃይማኖት ተቋማት"],
  ["institutions", "ሀገራዊ ተቋማት"], ["media", "የተረጋገጡ ሚዲያዎች"], ["economy", "ኢኮኖሚና ቢዝነስ"], ["security", "ሰላምና ደህንነት"],
  ["society", "ማህበራዊና ትምህርት"], ["tech", "ቴክኖሎጂና ፈጠራ"], ["sports", "ስፖርት"], ["culture", "ባህልና ኪነጥበብ"],
];
const GROUP_CLS: Record<string, string> = {
  gov: "border-sky-500/50 bg-sky-500/15 text-sky-800 dark:text-sky-200", uni: "border-indigo-500/50 bg-indigo-500/15 text-indigo-800 dark:text-indigo-200",
  religious: "border-amber-500/50 bg-amber-500/15 text-amber-900 dark:text-amber-200", institution: "border-teal-500/50 bg-teal-500/15 text-teal-800 dark:text-teal-200",
  media: "border-zinc-500/50 bg-zinc-500/15 text-zinc-800 dark:text-zinc-200",
};
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function amWhen(iso: string, now = Date.now()) {
  const d = new Date(iso); if (isNaN(+d)) return "";
  const s = Math.max(0, Math.round((now - +d) / 1000)), h = d.getHours();
  const rel = s < 60 ? "አሁን" : s < 3600 ? `ከ${Math.floor(s / 60)} ደቂቃ በፊት` : s < 86400 ? `ከ${Math.floor(s / 3600)} ሰዓት ${Math.floor((s % 3600) / 60)} ደቂቃ በፊት` : `ከ${Math.floor(s / 86400)} ቀን በፊት`;
  return `${MON[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} · ${(h % 12) || 12}:${String(d.getMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"} · ${rel}`;
}

export function AmNewsroomPanel({ onMake, busy }: { onMake: (s: AmStory, all: AmStory[]) => void; busy: boolean }) {
  const [cat, setCat] = useState("all");
  const [view, setView] = useState<"live" | "history">("live");
  const [data, setData] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(false);
  const [conn, setConn] = useState<"connecting" | "live" | "retry">("connecting");
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [ask, setAsk] = useState<string | null>(null);
  const [lastChecked, setLastChecked] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const seq = useRef(0), catRef = useRef(cat), viewRef = useRef(view);
  catRef.current = cat; viewRef.current = view;

  const load = useCallback(async () => {
    const my = ++seq.current; setLoading(true);
    try {
      const r: Resp = await fetch(`${API_BASE}/api/amharic/news?cat=${encodeURIComponent(catRef.current)}&view=${viewRef.current}`, { cache: "no-store" }).then((x) => x.json());
      if (my !== seq.current) return; setData(r); if (r.lastChecked) setLastChecked(r.lastChecked);
    } catch { /* keep the old list */ } finally { if (my === seq.current) setLoading(false); }
  }, []);
  useEffect(() => { setData(null); setAsk(null); void load(); }, [cat, view, load]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(t); }, []);

  // live push: new stories appear without refreshing (EventSource reconnects by itself)
  useEffect(() => {
    let es: EventSource | null = null, first = true;
    try { es = new EventSource(`${API_BASE}/api/amharic/stream`); } catch { setConn("retry"); return; }
    es.addEventListener("hello", () => { setConn("live"); if (!first) void load(); first = false; });
    es.addEventListener("status", (e: MessageEvent) => { try { setLastChecked(JSON.parse(e.data).lastChecked); } catch { /* ignore */ } });
    const apply = (s: AmStory, isNew: boolean) => {
      const c = catRef.current, fits = (c === "all" || s.categories.includes(c)) && (viewRef.current === "live") === (Date.now() - +new Date(s.publishedAt) < 24 * 3600e3);
      setData((d) => {
        if (!d) return d;
        const has = d.items.some((x) => x.id === s.id);
        if (has) return { ...d, items: d.items.map((x) => (x.id === s.id ? s : x)) };
        if (!isNew || !fits) return isNew ? { ...d, counts: { ...d.counts, live: d.counts.live + 1 } } : d;
        const items = [s, ...d.items].sort((a, b) => +new Date(b.publishedAt) - +new Date(a.publishedAt));
        return { ...d, items, counts: { ...d.counts, live: d.counts.live + 1 } };
      });
      if (isNew && fits) { setFresh((f) => new Set(f).add(s.id)); setTimeout(() => setFresh((f) => { const n = new Set(f); n.delete(s.id); return n; }), 120_000); }
    };
    es.addEventListener("story", (e: MessageEvent) => { try { apply(JSON.parse(e.data), true); } catch { /* ignore */ } });
    es.addEventListener("update", (e: MessageEvent) => { try { apply(JSON.parse(e.data), false); } catch { /* ignore */ } });
    es.onerror = () => setConn("retry");
    return () => es?.close();
  }, [load]);

  const items = (data?.items || []).filter((s) => cat === "all" || s.categories.includes(cat)); // strict client-side guard too
  const ago = lastChecked ? Math.max(0, Math.round((now - +new Date(lastChecked)) / 1000)) : null;
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); n.has(id) ? n.delete(id) : n.add(id); return n; });

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4" data-testid="panel-am-newsroom">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold"><Radio className="h-4 w-4 text-primary" /> የኢትዮጵያ ቀጥታ የዜና ክፍል — የተረጋገጡ ምንጮች ብቻ</div>
        <Button size="sm" variant="ghost" onClick={() => void load()} data-testid="button-am-news-refresh"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /></Button>
      </div>
      <div className="flex items-center gap-2 rounded-lg border border-border bg-background/60 px-3 py-2 text-xs" data-testid="am-news-status">
        <span className={`inline-block h-2.5 w-2.5 rounded-full ${conn === "live" ? "animate-pulse bg-red-500" : "bg-zinc-500"}`} />
        <b>{conn === "live" ? "ቀጥታ" : "እየተገናኘ…"}</b>
        <span className="text-muted-foreground">• አዲስ ዜና ገጹን ሳያድሱ በራሱ ይመጣል • መጨረሻ የታየው {ago === null ? "—" : ago < 60 ? `ከ${ago} ሰከንድ በፊት` : `ከ${Math.floor(ago / 60)} ደቂቃ በፊት`}</span>
      </div>
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-secondary p-1 text-sm" role="tablist">
        {([["live", "ቀጥታ (0–24 ሰዓት)"], ["history", "ታሪክ (24–72 ሰዓት)"]] as const).map(([v, l]) => (
          <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} className={`rounded-md px-2 py-1.5 font-medium ${view === v ? "bg-background shadow" : "text-muted-foreground"}`} data-testid={`tab-am-news-${v}`}>
            {l} <span className="ml-1 rounded-full bg-primary/15 px-1.5 text-xs">{data ? data.counts[v] : "…"}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5" data-testid="am-news-cats">
        {AM_TABS.map(([id, l]) => <button key={id} type="button" onClick={() => setCat(id)} className={`rounded-full border px-3 py-1 text-xs ${cat === id ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-secondary"}`} data-testid={`button-am-cat-${id}`}>{l}</button>)}
      </div>
      <div className="max-h-[560px] space-y-2 overflow-y-auto pr-1" data-testid="am-news-list">
        {loading && !items.length && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> ዜናዎች እየተጫኑ…</p>}
        {!loading && data && !items.length && <p className="text-sm text-muted-foreground">{view === "live" ? "በዚህ ዘርፍ ባለፉት 24 ሰዓታት ከተረጋገጡ ምንጮች ዜና የለም — አዳዲሶቹ እዚህ በራሳቸው ይታያሉ።" : "ከ24 እስከ 72 ሰዓት ያስቆጠረ ዜና በዚህ ዘርፍ የለም።"}</p>}
        {items.map((s) => (
          <article key={s.id} className={`rounded-lg border p-3 transition-colors ${fresh.has(s.id) ? "border-red-500/60 bg-red-500/5" : ask === s.id ? "border-primary bg-primary/5" : "border-border"}`} data-testid={`am-story-${s.id}`}>
            <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px]">
              {fresh.has(s.id) && <span className="rounded bg-red-600 px-1.5 py-0.5 font-bold text-white">አዲስ</span>}
              <span className={`rounded border px-1.5 py-0.5 font-medium ${GROUP_CLS[s.group] || GROUP_CLS.media}`} data-testid="badge-am-source">{s.badge}</span>
              <span className="font-semibold">{s.source}</span>
              {s.verifiedBy > 1 && <button type="button" onClick={() => toggle(s.id)} className="flex items-center gap-1 rounded border border-emerald-500/50 bg-emerald-500/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300" data-testid="badge-am-verified"><ShieldCheck className="h-3 w-3" />በ{s.verifiedBy} ምንጮች የተረጋገጠ {open.has(s.id) ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}</button>}
            </div>
            <h3 className="break-any text-sm font-semibold leading-snug">{s.titleAm || s.title}</h3>
            {s.titleAm && <div className="break-any text-[11px] leading-snug text-muted-foreground" data-testid={`text-am-original-${s.id}`}>{s.title}</div>}
            {s.summary && <p className="mt-1 line-clamp-2 break-any text-xs text-muted-foreground">{s.summary}</p>}
            <div className="mt-1 text-[11px] text-muted-foreground">{amWhen(s.publishedAt, now)}</div>
            {open.has(s.id) && (
              <ul className="mt-2 space-y-1 border-l-2 border-emerald-500/40 pl-2 text-xs">
                {s.others.map((o) => <li key={o.url}><a href={o.url} target="_blank" rel="noopener noreferrer" className="hover:underline"><b>{o.source}</b> <span className="text-muted-foreground">({o.badge} · {amWhen(o.publishedAt, now)})</span> ↗</a></li>)}
              </ul>
            )}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <a href={s.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-xs font-medium text-sky-700 hover:underline dark:text-sky-300" data-testid="link-am-original">ዋናው ምንጭ <ExternalLink className="h-3 w-3" /></a>
              {ask === s.id ? (
                <span className="flex items-center gap-2">
                  <span className="text-xs font-medium">ይህንን ዜና ልስራው?</span>
                  <Button size="sm" className="h-7" onClick={() => { setAsk(null); onMake(s, items); }} disabled={busy} data-testid="button-am-make">አዎ፣ ስክሪፕት አዘጋጅ</Button>
                  <Button size="sm" variant="ghost" className="h-7" onClick={() => setAsk(null)}>ተወው</Button>
                </span>
              ) : <Button size="sm" className="h-7" onClick={() => setAsk(s.id)} disabled={busy} data-testid={`button-am-write-${s.id}`}>ጻፍ</Button>}
            </div>
          </article>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">ምንጮች፦ የመንግስት መስሪያ ቤቶች፣ ዩኒቨርሲቲዎች፣ የሃይማኖት ተቋማት፣ ሀገራዊ ተቋማትና የተረጋገጡ ሚዲያዎች ብቻ · ከኢትዮጵያ ውጪ ያሉ ዜናዎች ተጣርተው ይወጣሉ · ከመለጠፍህ በፊት ከዋናው ምንጭ አረጋግጥ።</p>
    </div>
  );
}
