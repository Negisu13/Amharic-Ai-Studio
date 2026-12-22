// English page · live newsroom: Live (0–24 h) / History (24–72 h) tabs, tier + verification badges, exact date & time,
// "Original Source ↗" for one-tap fact-checking, and new stories pushed in real time over Server-Sent Events.
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Sparkles, RefreshCw, Search, ShieldCheck, ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { API_BASE } from "@/lib/queryClient";
import { GLOBAL_CATEGORIES } from "@/lib/global";

export type NewsSource = { id: number; name: string; tier: string; url: string; published_at: string; title: string };
export type NewsStory = {
  id: number; cluster_id: number; title: string; summary: string; source_name: string; source_tier: string; source_url: string;
  category: string; categories: string[]; published_at: string; updated_at: string; source_count: number; verified: boolean; leader: boolean; sources: NewsSource[];
};
type Resp = { persistent: boolean; items: NewsStory[]; counts: { live: number; history: number }; sources: string[]; lastChecked: string | null };

const TIER: Record<string, { label: string; cls: string }> = {
  official: { label: "Official", cls: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/40" },
  wire: { label: "Wire", cls: "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/40" },
  major: { label: "Major Media", cls: "bg-zinc-500/15 text-zinc-700 dark:text-zinc-300 border-zinc-500/40" },
  leader: { label: "Leader / VIP", cls: "bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300 border-fuchsia-500/40" },
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function stamp(iso: string, now = Date.now()) {
  const d = new Date(iso); if (isNaN(+d)) return "";
  const h = d.getHours(), m = String(d.getMinutes()).padStart(2, "0");
  const s = Math.max(0, Math.round((now - +d) / 1000));
  const rel = s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m ago` : `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h ago`;
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} · ${(h % 12) || 12}:${m} ${h < 12 ? "AM" : "PM"} · ${rel}`;
}
const breakingNow = (s: NewsStory) => { const h = (Date.now() - +new Date(s.updated_at)) / 3600e3; return (h <= 2 && ["official", "wire"].includes(s.source_tier)) || (s.verified && h <= 6) || h <= 1; };
const matches = (s: NewsStory, cat: string) => (cat === "breaking" ? breakingNow(s) : s.categories.includes(cat));

export function NewsroomPanel({ cat, onCat, busy, onWrite, fallback, onItems, lang = "en" }: {
  lang?: "en" | "am"; cat: string; onCat: (c: string) => void; busy: boolean; onWrite: (s: NewsStory) => void;
  fallback: { items: any[]; loading: boolean; refetch: () => void; onPick: (h: any) => void }; onItems?: (items: NewsStory[]) => void;
}) {
  const [view, setView] = useState<"live" | "history">("live");
  const [data, setData] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState(""), [qq, setQq] = useState(""), [source, setSource] = useState("");
  const [now, setNow] = useState(Date.now());
  const [lastChecked, setLastChecked] = useState<string | null>(null);
  const [conn, setConn] = useState<"live" | "connecting" | "off">("connecting");
  const [fresh, setFresh] = useState<Set<number>>(new Set());
  const [open, setOpen] = useState<Set<number>>(new Set());
  const ctxRef = useRef({ view, cat, qq, source });
  ctxRef.current = { view, cat, qq, source };

  useEffect(() => { const t = setTimeout(() => setQq(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  const seq = useRef(0);
  async function load(silent = false) {
    const my = ++seq.current;
    if (!silent) setLoading(true);
    try {
      const u = new URLSearchParams({ view, cat, ...(view === "history" && qq ? { q: qq } : {}), ...(view === "history" && source ? { source } : {}) });
      const r = await fetch(`${API_BASE}/api/newsroom/stories?${u}`, { cache: "no-store" });
      const j: Resp = await r.json();
      if (my !== seq.current) return; // a newer tab/filter was chosen meanwhile — never show this older answer
      setData(j); if (j.lastChecked) setLastChecked(j.lastChecked);
    } catch { /* offline — keep what we have */ } finally { if (my === seq.current) setLoading(false); }
  }
  // switching tab/filter: clear the old list first so another category's stories are never shown under this tab
  useEffect(() => { setData((d) => d && { ...d, items: [] }); void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [view, cat, qq, source]);
  useEffect(() => { onItems?.(data?.items || []); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [data]);

  // real-time push: a new or newly-corroborated story appears at the top the moment the server stores it
  useEffect(() => {
    let es: EventSource | null = null, retry: any = null, countsTimer: any = null;
    const connect = () => {
      es = new EventSource(`${API_BASE}/api/newsroom/stream`);
      es.onopen = () => setConn("live");
      es.onerror = () => { setConn("connecting"); };
      es.addEventListener("status", (e: MessageEvent) => { try { const s = JSON.parse(e.data); if (s.lastChecked) setLastChecked(s.lastChecked); if (s.persistent === false) setConn("off"); } catch { /* ignore */ } });
      es.addEventListener("story", (e: MessageEvent) => {
        try {
          const s: NewsStory = JSON.parse(e.data); const c = ctxRef.current;
          setLastChecked(new Date().toISOString());
          if (c.view !== "live" || !matches(s, c.cat)) return;
          setData((d) => {
            if (!d) return d;
            const isNew = !d.items.some((x) => x.cluster_id === s.cluster_id);
            const items = [s, ...d.items.filter((x) => x.cluster_id !== s.cluster_id)].sort((a, b) => +new Date(b.published_at) - +new Date(a.published_at));
            return { ...d, items, counts: { ...d.counts, live: d.counts.live + (isNew ? 1 : 0) } };
          });
          setFresh((f) => new Set(f).add(s.cluster_id)); setTimeout(() => setFresh((f) => { const n = new Set(f); n.delete(s.cluster_id); return n; }), 8000);
          clearTimeout(countsTimer); countsTimer = setTimeout(() => void load(true), 20_000); // keep both tab counts exact
        } catch { /* ignore */ }
      });
    };
    connect();
    // stories cross the 24 h line while the page is open: refresh the split every minute
    const tick = setInterval(() => void load(true), 60_000);
    return () => { es?.close(); clearTimeout(retry); clearTimeout(countsTimer); clearInterval(tick); };
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, []);

  const ago = lastChecked ? Math.max(0, Math.round((now - +new Date(lastChecked)) / 1000)) : null;
  const items = (data?.items || []).filter((s) => cat === "breaking" || s.categories.includes(cat)); // strict: only this tab's category
  const persistent = data?.persistent !== false;
  const toggle = (id: number) => setOpen((o) => { const n = new Set(o); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const cats = useMemo(() => GLOBAL_CATEGORIES, []);
  const tr = (en: string, am: string) => (lang === "am" ? am : en);
  const CAT_AM: Record<string, string> = { breaking: "ሰበር ዜና", official: "መንግሥታዊ", leaders: "መሪዎች", world: "ዓለም", africa: "አፍሪካ / ኢትዮጵያ", us: "አሜሪካ", politics: "ፖለቲካ", economy: "ኢኮኖሚ", tech: "ቴክኖሎጂ", sports: "ስፖርት", analysis: "ትንታኔ" };

  return (
    <div className="space-y-3" data-testid="newsroom">
      {/* live status bar */}
      <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/60 px-3 py-2 text-xs" data-testid="newsroom-status">
        <span className="flex items-center gap-2">
          <span className={`inline-block h-2.5 w-2.5 rounded-full ${conn === "live" && persistent ? "animate-pulse bg-red-500" : "bg-zinc-500"}`} />
          <b className="tracking-wide">{persistent ? tr("LIVE", "ቀጥታ") : tr("OFFLINE", "ከመስመር ውጭ")}</b>
          <span className="text-muted-foreground">• {conn === "live" ? tr("Auto-updating", "በራሱ ይታደሳል") : conn === "off" || !persistent ? tr("Database not connected", "ዳታቤዝ አልተገናኘም") : tr("Reconnecting…", "እንደገና በመገናኘት ላይ…")} • {tr("Last checked", "መጨረሻ የታየው")} {ago === null ? "—" : ago < 60 ? tr(`${ago}s ago`, `ከ${ago} ሰከንድ በፊት`) : tr(`${Math.floor(ago / 60)}m ago`, `ከ${Math.floor(ago / 60)} ደቂቃ በፊት`)}</span>
        </span>
        <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => void load()} data-testid="button-newsroom-refresh"><RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /></Button>
      </div>

      {/* Live / History */}
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-secondary p-1 text-sm" role="tablist">
        {([["live", tr("Live (0–24h)", "ቀጥታ (0–24 ሰዓት)")], ["history", tr("History (24h–72h)", "ታሪክ (24–72 ሰዓት)")]] as const).map(([v, label]) => (
          <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} className={`rounded-md px-2 py-1.5 font-medium ${view === v ? "bg-background shadow" : "text-muted-foreground"}`} data-testid={`tab-newsroom-${v}`}>
            {label} <span className="ml-1 rounded-full bg-primary/15 px-1.5 text-xs" data-testid={`count-newsroom-${v}`}>{data ? data.counts[v] : "…"}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-1.5" data-testid="global-categories">
        {cats.map((c) => <button key={c.id} type="button" onClick={() => onCat(c.id)} className={`rounded-full border px-3 py-1 text-xs ${cat === c.id ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-secondary"}`} data-testid={`button-global-cat-${c.id}`}>{lang === "am" ? CAT_AM[c.id] || c.label : c.label}</button>)}
      </div>

      {view === "history" && (
        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-[160px] flex-1"><Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Search the last 72 hours…", "ባለፉት 72 ሰዓታት ውስጥ ፈልግ…")} className="pl-8" data-testid="input-newsroom-search" /></div>
          <select value={source} onChange={(e) => setSource(e.target.value)} className="max-w-[45%] rounded-md border border-border bg-background px-2 text-sm" data-testid="select-newsroom-source">
            <option value="">{tr("All sources", "ሁሉም ምንጮች")}</option>{(data?.sources || []).map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      )}

      {!persistent ? (
        <div className="space-y-1">
          <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-900 dark:text-amber-200">{tr("The live newsroom needs the PostgreSQL database (DATABASE_URL). Showing on-demand headlines meanwhile.", "ቀጥታው የዜና ክፍል PostgreSQL ዳታቤዝ (DATABASE_URL) ያስፈልገዋል። እስከዚያ ሲጠየቁ የሚመጡ ዜናዎች ይታያሉ።")}</p>
          {fallback.items.slice(0, 15).map((h: any) => (
            <button key={h.id} type="button" onClick={() => fallback.onPick(h)} disabled={busy} className="w-full rounded-lg border border-border px-3 py-2 text-left text-sm hover:bg-secondary"><div className="font-medium">{h.title}</div><div className="text-xs text-muted-foreground">{h.source} · {stamp(h.at, now)}</div></button>
          ))}
        </div>
      ) : (
        <div className="max-h-[560px] space-y-2 overflow-y-auto pr-1" data-testid="newsroom-list">
          {loading && !items.length && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {tr("Loading stories…", "ዜናዎች እየተጫኑ…")}</p>}
          {!loading && !items.length && <p className="text-sm text-muted-foreground">{view === "live" ? tr("No stories in the last 24 hours for this category yet — new ones appear here automatically.", "በዚህ ዘርፍ ባለፉት 24 ሰዓታት ዜና የለም — አዳዲሶቹ እዚህ በራሳቸው ይታያሉ።") : tr("No stories between 24 and 72 hours old match.", "ከ24 እስከ 72 ሰዓት ያስቆጠረ ተዛማጅ ዜና የለም።")}</p>}
          {items.map((s) => {
            const t = TIER[s.source_tier] || TIER.major, isOpen = open.has(s.cluster_id);
            return (
              <article key={s.cluster_id} className={`rounded-lg border p-3 transition-colors ${fresh.has(s.cluster_id) ? "border-red-500/60 bg-red-500/5" : "border-border"}`} data-testid={`story-${s.id}`}>
                <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                  {fresh.has(s.cluster_id) && <span className="rounded bg-red-600 px-1.5 py-0.5 font-bold text-white">{tr("NEW", "አዲስ")}</span>}
                  <span className="font-semibold">{s.source_name}</span>
                  <span className={`rounded border px-1.5 py-0.5 ${t.cls}`} data-testid="badge-tier">{t.label}</span>
                  {s.leader && s.source_tier !== "leader" && <span className={`rounded border px-1.5 py-0.5 ${TIER.leader.cls}`}>Leader / VIP</span>}
                  {s.verified && <button type="button" onClick={() => toggle(s.cluster_id)} className="flex items-center gap-1 rounded border border-emerald-500/50 bg-emerald-500/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300" data-testid="badge-verified"><ShieldCheck className="h-3 w-3" />{lang === "am" ? `በ${s.source_count} ምንጮች የተረጋገጠ` : `Verified by ${s.source_count} sources`} {isOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}</button>}
                </div>
                <h3 className="text-sm font-semibold leading-snug">{s.title}</h3>
                {s.summary && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{s.summary}</p>}
                <div className="mt-1 text-[11px] text-muted-foreground" data-testid="story-time">{stamp(s.published_at, now)}</div>
                {isOpen && (
                  <ul className="mt-2 space-y-1 border-l-2 border-emerald-500/40 pl-2 text-xs">
                    {s.sources.map((x) => <li key={x.id}><a href={x.url} target="_blank" rel="noopener noreferrer" className="hover:underline"><b>{x.name}</b> <span className="text-muted-foreground">({(TIER[x.tier] || TIER.major).label} · {stamp(x.published_at, now)})</span> ↗</a></li>)}
                  </ul>
                )}
                <div className="mt-2 flex items-center justify-between gap-2">
                  <a href={s.source_url} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-sky-700 dark:text-sky-300 hover:underline" data-testid="link-original">{tr("Original Source ↗", "ዋናው ምንጭ ↗")}</a>
                  <Button size="sm" className="h-7" onClick={() => onWrite(s)} disabled={busy} data-testid={`button-write-${s.id}`}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />} {tr("Write", "ጻፍ")}</Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
