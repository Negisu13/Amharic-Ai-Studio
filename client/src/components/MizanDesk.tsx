// "Mizan Desk / ሚዛን ዴስክ" — editorial & verification desk. Standalone: talks only to /api/desk/*; the handoff to the
// Amharic and English pages is the one-click Copy (ኮፒ) of verified text.
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { API_BASE } from "@/lib/queryClient";
import { Loader2, ShieldCheck, PenLine, LogOut, RefreshCw, Copy, ExternalLink, Archive, History, Send, Undo2, Trash2, Sparkles, CheckSquare, Square, Upload, Bell, Settings, TrendingUp } from "lucide-react";

type Role = "editor" | "auditor";
type Item = {
  id: string; stream: string; kind: string; title: string; body: string; url: string; source: string; published_at: string; archive_url: string; link_status: string;
  secondary_url: string; media_url: string; status: string; priority: string; format: string; balance: string; analysis: any; tags: string[]; checklist: Record<string, { by: string; at: string } | null>;
  created_by: string; created_at: string; updated_at: string; copied_at: string; hidden_until: string; copyReady?: boolean;
};
type View = "queue" | "review" | "drafts" | "trends" | "new" | "archive" | "log" | "settings";
const TOKEN = "mizanDeskToken";

const CHECKS: { key: string; am: string; en: string }[] = [
  { key: "primary", am: "ዋና ምንጩ ተረጋግጧል", en: "Primary source link confirmed, intact and accessible" },
  { key: "secondary", am: "በሁለተኛ ታማኝ ምንጭ ተረጋግጧል", en: "Core claims cross-checked against at least one credible secondary source" },
  { key: "quotes", am: "ጥቅሶች፣ ቁጥሮችና ስሞች ተረጋግጠዋል", en: "Direct quotes, numbers and names validated" },
  { key: "neutral", am: "ገለልተኝነት ተረጋግጧል", en: "Neutrality: no unverified speculation, bias or sensationalism" },
];
const STREAM: Record<string, string> = { leaders: "መሪዎች/ባለሙያዎች", manual: "በእጅ የገባ", trends: "ትሬንድ" };
const STATUS_AM: Record<string, string> = { Draft: "ረቂቅ", "Under Review": "በግምገማ ላይ", Verified: "ተረጋግጧል", Uncompleted: "ያልተሰራ", Published: "ታትሟል", Purged: "ተሰርዟል" };
const fmtT = (s: string) => (s ? new Date(s).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const ago = (s: string) => { const m = Math.round((Date.now() - new Date(s).getTime()) / 60000); return !s ? "" : m < 60 ? `${m} ደቂቃ በፊት` : `${Math.round(m / 60)} ሰዓት በፊት`; };

export default function MizanDesk() {
  const { toast } = useToast();
  const [tok, setTok] = useState(() => { try { return localStorage.getItem(TOKEN) || ""; } catch { return ""; } });
  const [me, setMe] = useState<{ name: string; role: Role } | null>(null);
  const api = async (p: string, o: RequestInit = {}) => {
    const r = await fetch(`${API_BASE}/api/desk${p}`, { ...o, headers: { "Content-Type": "application/json", "x-desk-token": tok, ...(o.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { setTok(""); setMe(null); try { localStorage.removeItem(TOKEN); } catch { /* ignore */ } }
    if (!r.ok) throw new Error(j.message || `Error ${r.status}`);
    return j;
  };
  useEffect(() => { if (tok) api("/me").then(setMe).catch(() => setMe(null)); }, [tok]);
  if (!tok || !me) return <Login onIn={(t, w) => { setTok(t); setMe(w); try { localStorage.setItem(TOKEN, t); } catch { /* ignore */ } }} />;
  return <Desk me={me} api={api} toast={toast} onOut={() => { setTok(""); setMe(null); try { localStorage.removeItem(TOKEN); } catch { /* ignore */ } }} />;
}

function Login({ onIn }: { onIn: (t: string, w: { name: string; role: Role }) => void }) {
  const { toast } = useToast();
  const [role, setRole] = useState<Role>("editor"), [name, setName] = useState(""), [pin, setPin] = useState(""), [busy, setBusy] = useState(false);
  const [cfg, setCfg] = useState<any>(null);
  useEffect(() => { fetch(`${API_BASE}/api/desk/config`).then((r) => r.json()).then(setCfg).catch(() => {}); }, []);
  const go = async () => {
    setBusy(true);
    try {
      const r = await fetch(`${API_BASE}/api/desk/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role, name, pin }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.message);
      onIn(j.token, { name: j.name, role: j.role });
    } catch (e: any) { toast({ title: "መግባት አልተቻለም", description: e.message, variant: "destructive" }); } finally { setBusy(false); }
  };
  const missing = cfg && (role === "editor" ? !cfg.editorPin : !cfg.auditorPin);
  return (
    <div className="mx-auto max-w-sm space-y-4 px-4 py-10" data-testid="page-desk-login">
      <div className="text-center"><ShieldCheck className="mx-auto h-10 w-10 text-primary" /><h1 className="mt-2 text-xl font-bold">ሚዛን ዴስክ · Mizan Desk</h1><p className="text-sm text-muted-foreground">የዜና ማረጋገጫ ዴስክ · Editorial & verification</p></div>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setRole("editor")} className={`rounded-lg border p-3 text-sm ${role === "editor" ? "border-primary bg-primary text-primary-foreground" : "border-border"}`} data-testid="button-desk-role-editor"><PenLine className="mx-auto mb-1 h-5 w-5" />አዘጋጅ<br /><span className="text-xs opacity-80">Editor</span></button>
        <button type="button" onClick={() => setRole("auditor")} className={`rounded-lg border p-3 text-sm ${role === "auditor" ? "border-primary bg-primary text-primary-foreground" : "border-border"}`} data-testid="button-desk-role-auditor"><ShieldCheck className="mx-auto mb-1 h-5 w-5" />ኦዲተር / አራሚ<br /><span className="text-xs opacity-80">Auditor / Reviewer</span></button>
      </div>
      <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="ስምህ / Your name" data-testid="input-desk-name" />
      <Input value={pin} onChange={(e) => setPin(e.target.value)} type="password" inputMode="numeric" autoComplete="off" placeholder="PIN" onKeyDown={(e) => e.key === "Enter" && go()} data-testid="input-desk-pin" />
      {missing && <p className="rounded-md bg-amber-100 p-2 text-xs text-amber-900">PIN ገና አልተቀመጠም፦ Railway → Variables ውስጥ <b>{role === "editor" ? "EDITOR_PIN" : "AUDITOR_PIN"}</b> ጨምር።</p>}
      <Button className="w-full" onClick={go} disabled={busy || !name.trim() || !pin} data-testid="button-desk-login">{busy && <Loader2 className="h-4 w-4 animate-spin" />} ግባ · Sign in</Button>
    </div>
  );
}

function Desk({ me, api, toast, onOut }: { me: { name: string; role: Role }; api: (p: string, o?: RequestInit) => Promise<any>; toast: any; onOut: () => void }) {
  const auditor = me.role === "auditor";
  const [view, setView] = useState<View>(auditor ? "review" : "drafts");
  const [items, setItems] = useState<Item[]>([]), [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(false), [running, setRunning] = useState(false);
  const [queueFilter, setQueueFilter] = useState<"all" | "breaking" | "standard">("all");
  const [streamFilter, setStreamFilter] = useState<string>("all");
  const load = async (v: View = view) => {
    if (["new", "log", "settings"].includes(v)) return;
    setLoading(true);
    try { const j = await api(`/items?view=${v}`); setItems(j.items); setCounts(j.counts || {}); } catch (e: any) { toast({ title: "ስህተት", description: e.message, variant: "destructive" }); } finally { setLoading(false); }
  };
  useEffect(() => { void load(view); }, [view]);
  const n = (status: string, pr?: string, stream?: string) => Object.entries(counts).reduce((s, [k, v]) => { const [st, sm, p] = k.split("|"); return s + (st === status && (!pr || p === pr) && (!stream || (stream === "!trends" ? sm !== "trends" : sm === stream)) ? v : 0); }, 0);

  // instant notice for auditors: new breaking items waiting for review
  const seen = useRef<number | null>(null);
  useEffect(() => {
    if (!auditor) return;
    try { if ("Notification" in window && Notification.permission === "default") void Notification.requestPermission(); } catch { /* ignore */ }
    const tick = async () => {
      try {
        const j = await api(`/items?view=review`);
        const br = (j.items as Item[]).filter((i) => i.priority === "breaking").length;
        if (seen.current !== null && br > seen.current) {
          toast({ title: "🔴 BREAKING — ለግምገማ ደርሷል", description: (j.items as Item[]).find((i) => i.priority === "breaking")?.title });
          try { if ("Notification" in window && Notification.permission === "granted") new Notification("Mizan Desk · BREAKING", { body: (j.items as Item[]).find((i) => i.priority === "breaking")?.title || "" }); } catch { /* ignore */ }
        }
        seen.current = br; setCounts(j.counts || {});
        if (view === "review") setItems(j.items);
      } catch { /* offline */ }
    };
    void tick(); const t = setInterval(tick, 30000); return () => clearInterval(t);
  }, [auditor, view]);

  const run = async () => {
    setRunning(true);
    try { const r = await api("/run", { method: "POST" }); toast({ title: "ስብሰባ ተጠናቋል", description: `መሪዎች፦ ${r.leaders} · ትሬንድ፦ ${r.trends} · ወደ ወረፋ፦ ${r.queued} · ተሰረዙ፦ ${r.purged}` }); await load(); }
    catch (e: any) { toast({ title: "ስህተት", description: e.message, variant: "destructive" }); } finally { setRunning(false); }
  };
  const replace = (it: Item) => setItems((xs) => xs.map((x) => (x.id === it.id ? { ...x, ...it } : x)));
  const drop = (id: string) => setItems((xs) => xs.filter((x) => x.id !== id));
  const shown = useMemo(() => items.filter((i) => (queueFilter === "all" || i.priority === queueFilter) && (streamFilter === "all" || i.stream === streamFilter)), [items, queueFilter, streamFilter]);

  const tabs: { id: View; label: string; badge?: number; hot?: number; only?: Role }[] = [
    { id: "queue", label: "ወረፋ · Queue", badge: n("Uncompleted") },
    { id: "review", label: "ኦዲት · Review", badge: n("Under Review"), hot: n("Under Review", "breaking") },
    { id: "drafts", label: "ረቂቅ · Drafts", badge: n("Draft", undefined, "!trends"), hot: n("Draft", "breaking", "!trends") },
    { id: "trends", label: "ትሬንድ · Trends", badge: n("Draft", undefined, "trends") },
    { id: "new", label: "+ አዲስ · New", only: "editor" },
    { id: "archive", label: "Archive" },
    { id: "log", label: "Log" },
    { id: "settings", label: "⚙", only: "auditor" },
  ];
  return (
    <div className="mx-auto max-w-3xl space-y-4 px-3 py-4" data-testid="page-desk">
      <div className="flex flex-wrap items-center gap-2">
        <ShieldCheck className="h-6 w-6 text-primary" />
        <div className="flex-1"><h1 className="text-lg font-bold leading-tight">ሚዛን ዴስክ · Mizan Desk</h1>
          <p className="text-xs text-muted-foreground">{me.name} · <b>{auditor ? "ኦዲተር / Auditor" : "አዘጋጅ / Editor"}</b></p></div>
        <Button size="sm" variant="secondary" onClick={run} disabled={running} data-testid="button-desk-run">{running ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} ሰብስብ</Button>
        <Button size="sm" variant="ghost" onClick={onOut} data-testid="button-desk-logout"><LogOut className="h-4 w-4" /></Button>
      </div>
      <div className="flex gap-1 overflow-x-auto pb-1">
        {tabs.filter((t) => !t.only || t.only === me.role).map((t) => (
          <button key={t.id} type="button" onClick={() => setView(t.id)} className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium ${view === t.id ? "border-primary bg-primary text-primary-foreground" : "border-border"}`} data-testid={`tab-desk-${t.id}`}>
            {t.label}{!!t.badge && <span className="ml-1 rounded-full bg-black/15 px-1.5">{t.badge}</span>}{!!t.hot && <span className="ml-1 rounded-full bg-red-600 px-1.5 text-white">{t.hot}</span>}
          </button>
        ))}
      </div>

      {["drafts", "review", "queue"].includes(view) && (
        <div className="flex flex-wrap gap-1.5 text-xs">
          {(["all", "breaking", "standard"] as const).map((q) => <button key={q} type="button" onClick={() => setQueueFilter(q)} className={`rounded-full border px-2.5 py-1 ${queueFilter === q ? "border-red-600 bg-red-600 text-white" : "border-border"}`}>{q === "all" ? "ሁሉም" : q === "breaking" ? "🔴 Breaking News Priority" : "Standard Queue"}</button>)}
          {view === "drafts" && ["all", "leaders", "manual"].map((s) => <button key={s} type="button" onClick={() => setStreamFilter(s)} className={`rounded-full border px-2.5 py-1 ${streamFilter === s ? "border-primary bg-secondary" : "border-border"}`}>{s === "all" ? "ሁሉም ምንጭ" : STREAM[s]}</button>)}
        </div>
      )}
      {view === "queue" && <p className="text-xs text-muted-foreground">የተረጋገጡ ዜናዎች በየሰዓቱ ይገባሉ (Breaking → ዜና → ስቱዲዮ ፓነል)። ኮፒ ስታደርግ “ታትሟል” ይሆናል፤ ከወረፋው ይጠፋል፤ Archive ውስጥ ለጊዜው ይቆያል።</p>}
      {view === "trends" && <p className="text-xs text-muted-foreground">Google Trends (US · ET){""} እና YouTube trending። TikTok/Facebook ትሬንዶችን በ“+ አዲስ” ውስጥ በእጅ አስገባ።</p>}

      {view === "new" && <NewItem api={api} toast={toast} onDone={() => setView("drafts")} />}
      {view === "log" && <LogView api={api} auditor={auditor} />}
      {view === "settings" && <SettingsView api={api} toast={toast} />}
      {!["new", "log", "settings"].includes(view) && (
        <div className="space-y-3">
          {loading && <p className="text-sm text-muted-foreground"><Loader2 className="mr-1 inline h-4 w-4 animate-spin" /> በመጫን ላይ…</p>}
          {!loading && !shown.length && <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">ምንም የለም።{view === "drafts" || view === "trends" ? " “ሰብስብ” ን ተጫን ወይም አዲስ አስገባ።" : ""}</p>}
          {shown.map((it) => <ItemCard key={it.id} it={it} me={me} api={api} toast={toast} onChange={replace} onGone={drop} />)}
        </div>
      )}
    </div>
  );
}

function Badge({ children, tone = "gray" }: { children: any; tone?: "gray" | "red" | "green" | "blue" | "amber" }) {
  const c = { gray: "bg-secondary text-foreground", red: "bg-red-600 text-white", green: "bg-green-600 text-white", blue: "bg-blue-700 text-white", amber: "bg-amber-500 text-black" }[tone];
  return <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold ${c}`}>{children}</span>;
}
const balanceTone = (b: string) => (b === "Balanced" ? "green" : b === "Skewed" ? "red" : b ? "amber" : "gray");

function ItemCard({ it, me, api, toast, onChange, onGone }: { it: Item; me: { name: string; role: Role }; api: any; toast: any; onChange: (i: Item) => void; onGone: (id: string) => void }) {
  const auditor = me.role === "auditor";
  const [open, setOpen] = useState(it.status === "Under Review" && auditor);
  const [busy, setBusy] = useState("");
  const [edit, setEdit] = useState(false), [draft, setDraft] = useState({ title: it.title, body: it.body, url: it.url, source: it.source, published_at: it.published_at, priority: it.priority });
  const [sec, setSec] = useState(it.secondary_url), [note, setNote] = useState("");
  const [format, setFormat] = useState<string>(it.format || it.analysis?.format || "");
  const [log, setLog] = useState<any[] | null>(null);
  const a = it.analysis || {};
  const act = async (k: string, p: string, body?: any, method = "POST") => {
    setBusy(k);
    try { const r = await api(p, { method, body: body ? JSON.stringify(body) : undefined }); return r; }
    catch (e: any) { toast({ title: "ስህተት", description: e.message, variant: "destructive" }); return null; } finally { setBusy(""); }
  };
  const copy = async () => {
    const r = await act("copy", `/items/${it.id}/copy`); if (!r) return;
    try { await navigator.clipboard.writeText(r.text); toast({ title: "ኮፒ ተደርጓል ✅", description: "በአማርኛ ገጽ ወይም English Page ላይ ለጥፈው (paste)።" }); }
    catch { window.prompt("ኮፒ አድርግ (Copy):", r.text); }
    if (it.status === "Uncompleted") onGone(it.id); else onChange(r.item);
  };
  const checks = CHECKS.filter((c) => it.checklist?.[c.key]).length;
  const graceLeft = it.hidden_until ? Math.max(0, Math.round((new Date(it.hidden_until).getTime() - Date.now()) / 3600000 * 10) / 10) : 0;

  return (
    <div className={`rounded-xl border bg-card p-3 ${it.priority === "breaking" ? "border-red-500" : "border-border"}`} data-testid={`card-desk-${it.id}`}>
      <div className="flex flex-wrap items-center gap-1">
        {it.priority === "breaking" ? <Badge tone="red">🔴 BREAKING</Badge> : <Badge>STANDARD</Badge>}
        <Badge tone="blue">{STATUS_AM[it.status] || it.status} · {it.status}</Badge>
        {it.format && <Badge tone="green">{it.format === "panel" ? "ስቱዲዮ ፓነል" : "ዜና"}</Badge>}
        {(it.format === "panel" || (!it.format && a.format === "panel")) && (it.balance || a.balance) && <Badge tone={balanceTone(it.balance || a.balance) as any}>⚖ {it.balance || a.balance}</Badge>}
        <span className="ml-auto text-[10px] text-muted-foreground">{STREAM[it.stream] || it.stream} · {ago(it.created_at)}</span>
      </div>
      <button type="button" onClick={() => setOpen(!open)} className="mt-1 block w-full text-left">
        <div className="font-semibold leading-snug">{it.title}</div>
        <div className="text-xs text-muted-foreground">{[it.source, it.published_at && fmtT(it.published_at), a.speaker && `· ${a.speaker}`, it.analysis?.sentiment && `· mood: ${it.analysis.sentiment}`, it.analysis?.demand ? `· demand ${it.analysis.demand}/10` : ""].filter(Boolean).join(" ")}</div>
      </button>
      {!!it.tags?.length && <div className="mt-1 flex flex-wrap gap-1">{it.tags.slice(0, 8).map((t) => <span key={t} className="rounded bg-secondary px-1.5 text-[10px]">{t}</span>)}</div>}

      {open && (
        <div className="mt-2 space-y-2 text-sm">
          {/* evidence bundle: one click to each source */}
          <div className="flex flex-wrap gap-1.5 text-xs">
            {it.url && <a href={it.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded border border-border px-2 py-1"><ExternalLink className="h-3 w-3" /> ዋና ምንጭ</a>}
            {it.archive_url && <a href={it.archive_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded border border-border px-2 py-1"><Archive className="h-3 w-3" /> Archive snapshot</a>}
            {it.secondary_url && <a href={it.secondary_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded border border-border px-2 py-1"><ExternalLink className="h-3 w-3" /> ሁለተኛ ምንጭ</a>}
            {it.media_url && <a href={`${API_BASE}${it.media_url}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded border border-border px-2 py-1"><Upload className="h-3 w-3" /> ሚዲያ</a>}
            {it.link_status && <span className={`rounded px-2 py-1 ${it.link_status.startsWith("OK") ? "bg-green-100 text-green-900" : "bg-red-100 text-red-900"}`}>link: {it.link_status}</span>}
          </div>
          {!edit && <p className="whitespace-pre-wrap text-sm">{it.body || a.summary}</p>}

          {edit && (
            <div className="space-y-1.5 rounded-lg bg-secondary/50 p-2">
              <Input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="Title" />
              <Textarea value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} className="min-h-[200px]" />
              <Input value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} placeholder="Source URL" />
              <div className="grid grid-cols-2 gap-1.5"><Input value={draft.source} onChange={(e) => setDraft({ ...draft, source: e.target.value })} placeholder="Source name" /><Input value={draft.published_at} onChange={(e) => setDraft({ ...draft, published_at: e.target.value })} placeholder="Published (time)" /></div>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={draft.priority === "breaking"} onChange={(e) => setDraft({ ...draft, priority: e.target.checked ? "breaking" : "standard" })} /> 🔴 Breaking News</label>
              <div className="flex gap-2"><Button size="sm" onClick={async () => { const r = await act("save", `/items/${it.id}`, draft, "PATCH"); if (r) { onChange(r); setEdit(false); } }} disabled={!!busy}>አስቀምጥ · Save</Button><Button size="sm" variant="ghost" onClick={() => setEdit(false)}>ተው</Button></div>
            </div>
          )}

          {/* Auditor workspace */}
          {auditor && it.status === "Under Review" && (
            <div className="space-y-2 rounded-lg border border-border p-2">
              <Button size="sm" variant="secondary" onClick={async () => { const r = await act("an", `/items/${it.id}/analyze`); if (r) { onChange(r); if (!format && r.analysis?.format) setFormat(r.analysis.format); } }} disabled={!!busy} data-testid={`button-desk-analyze-${it.id}`}>{busy === "an" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} ጥልቅ ትንተና · Deep analysis</Button>
              {a.summary && (
                <div className="space-y-1 rounded bg-secondary/50 p-2 text-xs">
                  <p><b>Summary:</b> {a.summary}</p>
                  {a.entities && <p><b>Entities:</b> {[...(a.entities.people || []), ...(a.entities.organizations || []), ...(a.entities.places || [])].join(", ")}</p>}
                  {!!a.claims?.length && <div><b>Claims to check:</b><ul className="ml-4 list-disc">{a.claims.map((c: string, i: number) => <li key={i}>{c}</li>)}</ul></div>}
                  {!!a.quotes?.length && <div><b>Quotes:</b><ul className="ml-4 list-disc">{a.quotes.map((c: string, i: number) => <li key={i}>{c}</li>)}</ul></div>}
                  {!!a.numbers?.length && <div><b>Numbers:</b><ul className="ml-4 list-disc">{a.numbers.map((c: string, i: number) => <li key={i}>{c}</li>)}</ul></div>}
                  {!!a.neutrality_issues?.length && <div className="text-red-700"><b>Neutrality flags:</b><ul className="ml-4 list-disc">{a.neutrality_issues.map((c: string, i: number) => <li key={i}>{c}</li>)}</ul></div>}
                  {!!a.secondary_sources?.length && <p><b>Confirm with:</b> {a.secondary_sources.join("; ")}</p>}
                  {a.format && <p><b>Suggested format:</b> {a.format === "panel" ? "ስቱዲዮ ፓነል" : "ዜና"} — {a.format_reason}</p>}
                  {!!a.perspectives?.length && <div><b>Perspectives:</b> <Badge tone={balanceTone(a.balance) as any}>⚖ {a.balance}</Badge><ul className="ml-4 list-disc">{a.perspectives.map((c: string, i: number) => <li key={i}>{c}</li>)}</ul></div>}
                </div>
              )}
              <div className="flex gap-1.5">
                <Input value={sec} onChange={(e) => setSec(e.target.value)} placeholder="ሁለተኛ ታማኝ ምንጭ (URL)" className="h-8 text-xs" data-testid={`input-desk-secondary-${it.id}`} />
                <Button size="sm" variant="secondary" onClick={async () => { const r = await act("sec", `/items/${it.id}/sources`, { secondary_url: sec }); if (r) onChange(r); }} disabled={!!busy || sec === it.secondary_url}>አስቀምጥ</Button>
              </div>
              <div className="space-y-1">
                <div className="text-xs font-semibold">4-Point Cross-Check ({checks}/4)</div>
                {CHECKS.map((c) => {
                  const on = !!it.checklist?.[c.key];
                  return (
                    <button key={c.key} type="button" onClick={async () => { const r = await act(`c-${c.key}`, `/items/${it.id}/check`, { key: c.key, value: !on }); if (r) onChange(r); }} disabled={!!busy} className="flex w-full items-start gap-2 rounded border border-border p-1.5 text-left text-xs" data-testid={`check-desk-${c.key}-${it.id}`}>
                      {on ? <CheckSquare className="h-4 w-4 shrink-0 text-green-600" /> : <Square className="h-4 w-4 shrink-0" />}
                      <span><b>{c.am}</b> · {c.en}{on && <span className="block text-[10px] text-muted-foreground">✓ {it.checklist[c.key]!.by} · {fmtT(it.checklist[c.key]!.at)}</span>}</span>
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="font-semibold">Format:</span>
                <button type="button" onClick={() => setFormat("news")} className={`rounded-full border px-2.5 py-1 ${format === "news" ? "border-green-600 bg-green-600 text-white" : "border-border"}`}>ዜና · Daily News</button>
                <button type="button" onClick={() => setFormat("panel")} className={`rounded-full border px-2.5 py-1 ${format === "panel" ? "border-green-600 bg-green-600 text-white" : "border-border"}`}>ስቱዲዮ ፓነል · Studio Panel</button>
              </div>
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="ማስታወሻ (Log notes)" className="h-8 text-xs" />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={async () => { const r = await act("v", `/items/${it.id}/verify`, { format, note }); if (r) { onGone(it.id); toast({ title: "ተረጋግጧል ✅", description: r.status === "Uncompleted" ? "Breaking: ወዲያውኑ ወደ ወረፋ ገብቷል" : "በሚቀጥለው ሰዓት ወደ ወረፋ ይገባል" }); } }} disabled={!!busy || checks < 4 || !format} data-testid={`button-desk-verify-${it.id}`}><ShieldCheck className="h-4 w-4" /> Verified ({checks}/4)</Button>
                <Button size="sm" variant="ghost" onClick={async () => { const r = await act("ret", `/items/${it.id}/return`, { note }); if (r) onGone(it.id); }} disabled={!!busy}><Undo2 className="h-4 w-4" /> ወደ ረቂቅ መልስ</Button>
              </div>
            </div>
          )}

          {/* panel content preview in queue */}
          {it.format === "panel" && (it.status === "Uncompleted" || it.status === "Published") && a.background && (
            <div className="rounded bg-secondary/50 p-2 text-xs"><b>Background:</b> {a.background}{!!a.panel_prompts?.length && <ol className="ml-4 mt-1 list-decimal">{a.panel_prompts.map((c: string, i: number) => <li key={i}>{c}</li>)}</ol>}</div>
          )}

          {log && (
            <div className="rounded border border-border p-2 text-[11px]">
              {log.map((l) => <div key={l.seq} className="border-b border-border/50 py-0.5 last:border-0"><b>{l.action}</b> · {l.user} ({l.role}) · {new Date(l.at).toISOString().replace("T", " ").slice(0, 19)} UTC{l.notes ? ` — ${l.notes}` : ""}</div>)}
            </div>
          )}
        </div>
      )}

      <div className="mt-2 flex flex-wrap gap-2">
        {!auditor && it.status === "Draft" && (<>
          <Button size="sm" variant="secondary" onClick={() => { setOpen(true); setEdit(true); }} disabled={!!busy}><PenLine className="h-4 w-4" /> አርም · Edit</Button>
          <Button size="sm" onClick={async () => { const r = await act("sub", `/items/${it.id}/submit`, {}); if (r) { onGone(it.id); toast({ title: "ለኦዲተር ተልኳል" }); } }} disabled={!!busy} data-testid={`button-desk-submit-${it.id}`}><Send className="h-4 w-4" /> ለግምገማ ላክ</Button>
          <Button size="sm" variant="ghost" onClick={async () => { if (!confirm("ይህን ረቂቅ ልጣለው?")) return; const r = await act("del", `/items/${it.id}`, {}, "DELETE"); if (r) onGone(it.id); }} disabled={!!busy}><Trash2 className="h-4 w-4" /></Button>
        </>)}
        {it.copyReady && it.format && (
          <Button size="sm" onClick={copy} disabled={!!busy} className="bg-green-700 hover:bg-green-800" data-testid={`button-desk-copy-${it.id}`}>{busy === "copy" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />} ኮፒ · {it.format === "panel" ? "ስቱዲዮ ፓነል" : "ዜና"}{it.status === "Published" ? ` (${graceLeft} ሰዓት ቀርቷል)` : ""}</Button>
        )}
        <Button size="sm" variant="ghost" onClick={async () => { if (log) { setLog(null); return; } const r = await act("log", `/log?item=${it.id}`, undefined, "GET"); if (r) { setLog(r.items); setOpen(true); } }}><History className="h-4 w-4" /> Log</Button>
      </div>
    </div>
  );
}

function NewItem({ api, toast, onDone }: { api: any; toast: any; onDone: () => void }) {
  const [f, setF] = useState({ kind: "text", title: "", body: "", url: "", source: "", published_at: "", priority: "standard", media_url: "" });
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const kinds = [["text", "ጽሑፍ / Text draft"], ["script", "ስክሪፕት / Script"], ["video", "ቪዲዮ (ፋይል/ሊንክ)"], ["screenshot", "Screenshot"], ["trend", "TikTok/Facebook ትሬንድ"]];
  const upload = async (fl: FileList | null) => {
    const x = fl?.[0]; if (!x) return; setBusy(true);
    try {
      const r = await fetch(`${API_BASE}/api/desk/upload`, { method: "POST", headers: { "Content-Type": x.type || "application/octet-stream", "x-desk-token": localStorage.getItem(TOKEN) || "" }, body: x });
      const j = await r.json(); if (!r.ok) throw new Error(j.message); setF((s) => ({ ...s, media_url: j.url })); toast({ title: "ተሰቅሏል" });
    } catch (e: any) { toast({ title: "መስቀል አልተቻለም", description: e.message, variant: "destructive" }); } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true);
    try { await api("/items", { method: "POST", body: JSON.stringify({ ...f, kind: f.kind === "trend" ? "trend" : f.kind }) }); toast({ title: "ረቂቅ ተቀምጧል (Draft)" }); onDone(); }
    catch (e: any) { toast({ title: "ስህተት", description: e.message, variant: "destructive" }); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2 rounded-xl border border-border bg-card p-3" data-testid="form-desk-new">
      <h2 className="font-semibold">አዲስ ግብዓት · Manual editorial input</h2>
      <div className="flex flex-wrap gap-1.5">{kinds.map(([k, l]) => <button key={k} type="button" onClick={() => setF({ ...f, kind: k })} className={`rounded-full border px-2.5 py-1 text-xs ${f.kind === k ? "border-primary bg-primary text-primary-foreground" : "border-border"}`}>{l}</button>)}</div>
      <Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="ርዕስ / Title" data-testid="input-desk-title" />
      <Textarea value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} placeholder="ጽሑፍ፣ ስክሪፕት ወይም transcript…" className="min-h-[240px] text-base" data-testid="input-desk-body" />
      <Input value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="የዋና ምንጭ ሊንክ (URL) / video link" />
      <div className="grid grid-cols-2 gap-2"><Input value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} placeholder="ምንጭ (e.g. Reuters)" /><Input type="datetime-local" value={f.published_at} onChange={(e) => setF({ ...f, published_at: e.target.value })} /></div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" onClick={() => file.current?.click()} disabled={busy}><Upload className="h-4 w-4" /> ቪዲዮ / Screenshot</Button>
        <input ref={file} type="file" accept="image/*,video/*" className="hidden" onChange={(e) => upload(e.target.files)} />
        {f.media_url && <span className="text-xs text-green-700">✓ ሚዲያ ተያይዟል</span>}
        <label className="ml-auto flex items-center gap-1 text-xs"><input type="checkbox" checked={f.priority === "breaking"} onChange={(e) => setF({ ...f, priority: e.target.checked ? "breaking" : "standard" })} /> 🔴 Breaking News</label>
      </div>
      <p className="text-[11px] text-muted-foreground">ሁሉም ግብዓት “ረቂቅ (Draft)” ሆኖ ይቀመጣል፤ ኦዲተር ሳያረጋግጠው ወደ ወረፋ አይገባም።</p>
      <Button onClick={save} disabled={busy || !f.title.trim()} data-testid="button-desk-save">{busy && <Loader2 className="h-4 w-4 animate-spin" />} ረቂቅ አስቀምጥ · Save Draft</Button>
    </div>
  );
}

function LogView({ api, auditor }: { api: any; auditor: boolean }) {
  const [rows, setRows] = useState<any[]>([]), [chain, setChain] = useState<any>(null);
  useEffect(() => { api("/log").then((r: any) => setRows(r.items)).catch(() => {}); if (auditor) api("/log/verify").then(setChain).catch(() => {}); }, []);
  return (
    <div className="space-y-2">
      {chain && <p className={`rounded p-2 text-xs ${chain.ok ? "bg-green-100 text-green-900" : "bg-red-100 text-red-900"}`}>{chain.ok ? `✓ Audit trail intact — ${chain.entries} entries, hash chain verified` : "⚠ Audit trail integrity check FAILED"}</p>}
      <div className="rounded-xl border border-border bg-card text-[11px]">
        {rows.map((l) => <div key={l.seq} className="border-b border-border/60 px-2 py-1 last:border-0"><b>{l.action}</b> · {l.user} ({l.role}) · {new Date(l.at).toISOString().replace("T", " ").slice(0, 19)} UTC{l.item_id !== "-" ? ` · #${l.item_id}` : ""}{l.notes ? <span className="text-muted-foreground"> — {l.notes}</span> : null}</div>)}
      </div>
    </div>
  );
}

function SettingsView({ api, toast }: { api: any; toast: any }) {
  const [s, setS] = useState<any>(null);
  useEffect(() => { api("/settings").then(setS).catch(() => {}); }, []);
  if (!s) return <Loader2 className="h-5 w-5 animate-spin" />;
  const field = (k: string, label: string) => (
    <div><label className="text-xs font-semibold">{label}</label>
      <Textarea value={(s[k] || []).join("\n")} onChange={(e) => setS({ ...s, [k]: e.target.value.split("\n") })} className="min-h-[110px] text-xs" /></div>
  );
  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-3">
      <h2 className="flex items-center gap-1 font-semibold"><Settings className="h-4 w-4" /> ቅንብሮች · Settings</h2>
      <div className="flex items-center gap-2 text-sm"><label>Archive grace period (ሰዓት):</label><Input type="number" min={1} max={72} value={s.graceHours} onChange={(e) => setS({ ...s, graceHours: Number(e.target.value) })} className="h-8 w-20" /></div>
      {field("leaders", "የሚከታተሉ መሪዎች (በየመስመሩ አንድ) · Leaders")}
      {field("experts", "ባለሙያዎች / ኢኮኖሚስቶች · Experts")}
      {field("nations", "ቅድሚያ የሚሰጣቸው ሀገራት · Priority nations")}
      {field("breakingWords", "Breaking ቃላት (Priority triage)")}
      <Button onClick={async () => { try { setS(await api("/settings", { method: "POST", body: JSON.stringify({ ...s, leaders: s.leaders.filter(Boolean), experts: s.experts.filter(Boolean), nations: s.nations.filter(Boolean), breakingWords: s.breakingWords.filter(Boolean) }) })); toast({ title: "ተቀምጧል" }); } catch (e: any) { toast({ title: "ስህተት", description: e.message, variant: "destructive" }); } }}>አስቀምጥ · Save</Button>
    </div>
  );
}
