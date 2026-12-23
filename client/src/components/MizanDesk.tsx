// "Mizan Desk / ሚዛን ዴስክ" — editorial & verification desk. Standalone: talks only to /api/desk/*; the handoff to the
// Amharic and English pages is the one-click Copy (ኮፒ) of verified text.
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ComplianceGate, type GatePayload } from "@/components/ComplianceGate";
/** every string inside a (script) object, in order */
const flatText = (x: any): string => (x == null ? "" : typeof x === "string" ? x : Array.isArray(x) ? x.map(flatText).join("\n") : typeof x === "object" ? Object.values(x).map(flatText).join("\n") : "");
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { API_BASE } from "@/lib/queryClient";
import { Loader2, ShieldCheck, PenLine, LogOut, RefreshCw, Copy, ExternalLink, Archive, History, Send, Undo2, Trash2, Sparkles, CheckSquare, Square, Upload, Settings, Languages, Search } from "lucide-react";

type Role = "editor" | "auditor";
type Item = {
  id: string; stream: string; kind: string; title: string; body: string; url: string; source: string; published_at: string; archive_url: string; link_status: string;
  secondary_url: string; media_url: string; status: string; priority: string; format: string; balance: string; analysis: any; tags: string[]; checklist: Record<string, { by: string; at: string } | null>;
  created_by: string; created_at: string; updated_at: string; copied_at: string; hidden_until: string; copyReady?: boolean;
  am?: { title?: string; summary?: string; tags?: string[]; full?: any };
  script?: { id?: string; format?: string; en?: any; am?: any; created?: string }; article_note?: string; article_url?: string; article_len?: number;
};
type View = "queue" | "review" | "drafts" | "trends" | "new" | "archive" | "log" | "settings";
const TOKEN = "mizanDeskToken";
const LANG_KEY = "mizanDeskLang";
type Lang = "am" | "en";
const LangCtx = createContext<Lang>("am");
/** t("አማርኛ", "English") — the interface text in the chosen language */
const useT = () => { const l = useContext(LangCtx); return (am: string, en: string) => (l === "am" ? am : en); };
function LangToggle({ lang, set }: { lang: Lang; set: (l: Lang) => void }) {
  return (
    <div className="inline-flex overflow-hidden rounded-full border border-border text-xs" data-testid="toggle-desk-lang">
      <button type="button" onClick={() => set("am")} className={`px-3 py-1 ${lang === "am" ? "bg-primary text-primary-foreground" : ""}`} data-testid="button-desk-lang-am">አማርኛ</button>
      <button type="button" onClick={() => set("en")} className={`px-3 py-1 ${lang === "en" ? "bg-primary text-primary-foreground" : ""}`} data-testid="button-desk-lang-en">English</button>
    </div>
  );
}

const CHECKS: { key: string; am: string; en: string }[] = [
  { key: "primary", am: "ዋና ምንጩ ተረጋግጧል", en: "Primary source link confirmed, intact and accessible" },
  { key: "secondary", am: "በሁለተኛ ታማኝ ምንጭ ተረጋግጧል", en: "Core claims cross-checked against at least one credible secondary source" },
  { key: "quotes", am: "ጥቅሶች፣ ቁጥሮችና ስሞች ተረጋግጠዋል", en: "Direct quotes, numbers and names validated" },
  { key: "neutral", am: "ገለልተኝነት ተረጋግጧል", en: "Neutrality: no unverified speculation, bias or sensationalism" },
];
const STREAM: Record<string, [string, string]> = { leaders: ["መሪዎች/ባለሙያዎች", "Leaders & experts"], manual: ["በእጅ የገባ", "Manual input"], trends: ["ትሬንድ", "Trends"] };
const STATUS: Record<string, [string, string]> = { Draft: ["ረቂቅ", "Draft"], "Under Review": ["በግምገማ ላይ", "Under Review"], Verified: ["ተረጋግጧል", "Verified"], Uncompleted: ["ያልተሰራ", "Uncompleted"], Published: ["ታትሟል", "Published"], Purged: ["ተሰርዟል", "Purged"] };
const fmtT = (s: string) => (s ? new Date(s).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const ago = (s: string, l: Lang) => { const m = Math.round((Date.now() - new Date(s).getTime()) / 60000); return !s ? "" : m < 60 ? (l === "am" ? `ከ${m} ደቂቃ በፊት` : `${m} min ago`) : (l === "am" ? `ከ${Math.round(m / 60)} ሰዓት በፊት` : `${Math.round(m / 60)} h ago`); };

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
  const [lang, setLangS] = useState<Lang>(() => { try { return localStorage.getItem(LANG_KEY) === "en" ? "en" : "am"; } catch { return "am"; } });
  const setLang = (l: Lang) => { setLangS(l); try { localStorage.setItem(LANG_KEY, l); } catch { /* ignore */ } };
  return (
    <LangCtx.Provider value={lang}>
      <div className="flex justify-end px-3 pt-3"><LangToggle lang={lang} set={setLang} /></div>
      {!tok || !me
        ? <Login onIn={(t, w) => { setTok(t); setMe(w); try { localStorage.setItem(TOKEN, t); } catch { /* ignore */ } }} />
        : <Desk me={me} api={api} toast={toast} onOut={() => { setTok(""); setMe(null); try { localStorage.removeItem(TOKEN); } catch { /* ignore */ } }} />}
    </LangCtx.Provider>
  );
}

function Login({ onIn }: { onIn: (t: string, w: { name: string; role: Role }) => void }) {
  const { toast } = useToast();
  const t = useT();
  const [role, setRole] = useState<Role>("editor"), [name, setName] = useState(""), [pin, setPin] = useState(""), [busy, setBusy] = useState(false);
  const [cfg, setCfg] = useState<any>(null);
  useEffect(() => { fetch(`${API_BASE}/api/desk/config`).then((r) => r.json()).then(setCfg).catch(() => {}); }, []);
  const go = async () => {
    setBusy(true);
    try {
      const r = await fetch(`${API_BASE}/api/desk/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role, name, pin }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.message);
      onIn(j.token, { name: j.name, role: j.role });
    } catch (e: any) { toast({ title: t("መግባት አልተቻለም", "Sign-in failed"), description: e.message, variant: "destructive" }); } finally { setBusy(false); }
  };
  const missing = cfg && (role === "editor" ? !cfg.editorPin : !cfg.auditorPin);
  return (
    <div className="mx-auto max-w-sm space-y-4 px-4 py-6" data-testid="page-desk-login">
      <div className="text-center"><ShieldCheck className="mx-auto h-10 w-10 text-primary" /><h1 className="mt-2 text-xl font-bold">{t("ሚዛን ዴስክ", "Mizan Desk")}</h1><p className="text-sm text-muted-foreground">{t("የዜና ማረጋገጫ ዴስክ", "Editorial & verification desk")}</p></div>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setRole("editor")} className={`rounded-lg border p-3 text-sm ${role === "editor" ? "border-primary bg-primary text-primary-foreground" : "border-border"}`} data-testid="button-desk-role-editor"><PenLine className="mx-auto mb-1 h-5 w-5" />{t("አዘጋጅ", "Editor")}</button>
        <button type="button" onClick={() => setRole("auditor")} className={`rounded-lg border p-3 text-sm ${role === "auditor" ? "border-primary bg-primary text-primary-foreground" : "border-border"}`} data-testid="button-desk-role-auditor"><ShieldCheck className="mx-auto mb-1 h-5 w-5" />{t("ኦዲተር / አራሚ", "Auditor / Reviewer")}</button>
      </div>
      <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("ስምህ", "Your name")} data-testid="input-desk-name" />
      <Input value={pin} onChange={(e) => setPin(e.target.value)} type="password" inputMode="numeric" autoComplete="off" placeholder="PIN" onKeyDown={(e) => e.key === "Enter" && go()} data-testid="input-desk-pin" />
      {missing && <p className="rounded-md bg-amber-100 p-2 text-xs text-amber-900">{t("PIN ገና አልተቀመጠም፦ Railway → Variables ውስጥ ", "No PIN yet: add ")}<b>{role === "editor" ? "EDITOR_PIN" : "AUDITOR_PIN"}</b>{t(" ጨምር።", " in Railway → Variables.")}</p>}
      <Button className="w-full" onClick={go} disabled={busy || !name.trim() || !pin} data-testid="button-desk-login">{busy && <Loader2 className="h-4 w-4 animate-spin" />} {t("ግባ", "Sign in")}</Button>
    </div>
  );
}

function Desk({ me, api, toast, onOut }: { me: { name: string; role: Role }; api: (p: string, o?: RequestInit) => Promise<any>; toast: any; onOut: () => void }) {
  const auditor = me.role === "auditor";
  const t = useT(), lang = useContext(LangCtx);
  const [view, setView] = useState<View>(auditor ? "review" : "drafts");
  const [items, setItems] = useState<Item[]>([]), [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(false), [running, setRunning] = useState(false);
  const [queueFilter, setQueueFilter] = useState<"all" | "breaking" | "standard">("all");
  const [streamFilter, setStreamFilter] = useState<string>("all");
  const load = async (v: View = view) => {
    if (["new", "log", "settings"].includes(v)) return;
    setLoading(true);
    try { const j = await api(`/items?view=${v}`); setItems(j.items); setCounts(j.counts || {}); } catch (e: any) { toast({ title: t("ስህተት", "Error"), description: e.message, variant: "destructive" }); } finally { setLoading(false); }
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
          toast({ title: t("🔴 አስቸኳይ ዜና ለግምገማ ደርሷል", "🔴 BREAKING — waiting for review"), description: (j.items as Item[]).find((i) => i.priority === "breaking")?.title });
          try { if ("Notification" in window && Notification.permission === "granted") new Notification("Mizan Desk · BREAKING", { body: (j.items as Item[]).find((i) => i.priority === "breaking")?.title || "" }); } catch { /* ignore */ }
        }
        seen.current = br; setCounts(j.counts || {});
        if (view === "review") setItems((old) => (j.items as Item[]).map((x) => ({ ...x, am: x.am?.title ? x.am : old.find((o) => o.id === x.id)?.am })));
      } catch { /* offline */ }
    };
    void tick(); const timer = setInterval(tick, 30000); return () => clearInterval(timer);
  }, [auditor, view]);

  const run = async () => {
    setRunning(true);
    try { const r = await api("/run", { method: "POST" }); toast({ title: t("ስብሰባ ተጠናቋል", "Collection done"), description: t(`መሪዎች፦ ${r.leaders} · ትሬንድ፦ ${r.trends} · ወደ ወረፋ፦ ${r.queued} · ተሰረዙ፦ ${r.purged}`, `Leaders: ${r.leaders} · Trends: ${r.trends} · Queued: ${r.queued} · Purged: ${r.purged}`) }); await load(); }
    catch (e: any) { toast({ title: t("ስህተት", "Error"), description: e.message, variant: "destructive" }); } finally { setRunning(false); }
  };
  const replace = (it: Item) => setItems((xs) => xs.map((x) => (x.id === it.id ? { ...x, ...it } : x)));
  const drop = (id: string) => setItems((xs) => xs.filter((x) => x.id !== id));
  // Amharic mode: translate the cards on screen (titles, summaries, tags) in small batches; cached on the server
  const [trBusy, setTrBusy] = useState(false);
  const inflight = useRef<Set<string>>(new Set()), failed = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (lang !== "am" || inflight.current.size) return;
    const need = items.filter((i) => !i.am?.title && i.status !== "Purged" && !failed.current.has(i.id)).slice(0, 15).map((i) => i.id);
    if (!need.length) return;
    need.forEach((id) => inflight.current.add(id)); setTrBusy(true);
    api("/translate", { method: "POST", body: JSON.stringify({ ids: need }) })
      .then((r: any) => {
        const m = new Map((r.items as any[]).map((x) => [x.id, x.am]));
        need.forEach((id) => { if (!m.get(id)?.title) failed.current.add(id); });
        setItems((xs) => xs.map((x) => (m.get(x.id)?.title ? { ...x, am: { ...(x.am || {}), ...m.get(x.id) } } : x)));
      })
      .catch(() => need.forEach((id) => failed.current.add(id)))
      .finally(() => { inflight.current.clear(); setTrBusy(false); });
  }, [items, lang, trBusy]);
  const shown = useMemo(() => items.filter((i) => (queueFilter === "all" || i.priority === queueFilter) && (streamFilter === "all" || i.stream === streamFilter)), [items, queueFilter, streamFilter]);

  const tabs: { id: View; label: string; badge?: number; hot?: number; only?: Role }[] = [
    { id: "queue", label: t("ወረፋ", "Queue"), badge: n("Uncompleted") },
    { id: "review", label: t("ኦዲት", "Review"), badge: n("Under Review"), hot: n("Under Review", "breaking") },
    { id: "drafts", label: t("ረቂቅ", "Drafts"), badge: n("Draft", undefined, "!trends"), hot: n("Draft", "breaking", "!trends") },
    { id: "trends", label: t("ትሬንድ", "Trends"), badge: n("Draft", undefined, "trends") },
    { id: "new", label: t("+ አዲስ", "+ New"), only: "editor" },
    { id: "archive", label: t("ማህደር", "Archive") },
    { id: "log", label: t("ታሪክ", "Log") },
    { id: "settings", label: "⚙", only: "auditor" },
  ];
  return (
    <div className="mx-auto max-w-3xl space-y-4 px-3 py-4" data-testid="page-desk">
      <div className="flex flex-wrap items-center gap-2">
        <ShieldCheck className="h-6 w-6 text-primary" />
        <div className="flex-1"><h1 className="text-lg font-bold leading-tight">{t("ሚዛን ዴስክ", "Mizan Desk")}</h1>
          <p className="text-xs text-muted-foreground">{me.name} · <b>{auditor ? t("ኦዲተር", "Auditor") : t("አዘጋጅ", "Editor")}</b>{trBusy && <span className="ml-1"><Loader2 className="inline h-3 w-3 animate-spin" /> {t("በመተርጎም ላይ…", "translating…")}</span>}</p></div>
        <Button size="sm" variant="secondary" onClick={run} disabled={running} data-testid="button-desk-run">{running ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} {t("ሰብስብ", "Collect")}</Button>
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
          {(["all", "breaking", "standard"] as const).map((q) => <button key={q} type="button" onClick={() => setQueueFilter(q)} className={`rounded-full border px-2.5 py-1 ${queueFilter === q ? "border-red-600 bg-red-600 text-white" : "border-border"}`}>{q === "all" ? t("ሁሉም", "All") : q === "breaking" ? t("🔴 አስቸኳይ ዜና", "🔴 Breaking News Priority") : t("መደበኛ ወረፋ", "Standard Queue")}</button>)}
          {view === "drafts" && ["all", "leaders", "manual"].map((s) => <button key={s} type="button" onClick={() => setStreamFilter(s)} className={`rounded-full border px-2.5 py-1 ${streamFilter === s ? "border-primary bg-secondary" : "border-border"}`}>{s === "all" ? t("ሁሉም ምንጭ", "All sources") : t(STREAM[s][0], STREAM[s][1])}</button>)}
        </div>
      )}
      {view === "queue" && <p className="text-xs text-muted-foreground">{t("የተረጋገጡ ዜናዎች በየሰዓቱ ይገባሉ (አስቸኳይ → ዜና → ስቱዲዮ ፓነል)። ኮፒ ስታደርግ “ታትሟል” ይሆናል፤ ከወረፋው ይጠፋል፤ ማህደር ውስጥ ለጊዜው ይቆያል።", "Verified items arrive every hour (Breaking → News → Studio Panel). Copy marks an item Published, hides it from the queue and keeps it in the Archive for the grace period.")}</p>}
      {view === "trends" && <p className="text-xs text-muted-foreground">{t("Google Trends (US · ኢትዮጵያ) እና YouTube trending። TikTok/Facebook ትሬንዶችን በ“+ አዲስ” ውስጥ በእጅ አስገባ።", "Google Trends (US · Ethiopia) and YouTube trending. Add TikTok/Facebook trends by hand under “+ New”.")}</p>}

      {view === "new" && <NewItem api={api} toast={toast} onDone={() => setView("drafts")} />}
      {view === "log" && <LogView api={api} auditor={auditor} />}
      {view === "settings" && <SettingsView api={api} toast={toast} />}
      {!["new", "log", "settings"].includes(view) && (
        <div className="space-y-3">
          {loading && <p className="text-sm text-muted-foreground"><Loader2 className="mr-1 inline h-4 w-4 animate-spin" /> {t("በመጫን ላይ…", "Loading…")}</p>}
          {!loading && !shown.length && <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{t("ምንም የለም።", "Nothing here.")}{view === "drafts" || view === "trends" ? t(" “ሰብስብ” ን ተጫን ወይም አዲስ አስገባ።", " Tap “Collect” or add a new item.") : ""}</p>}
          {shown.map((it) => <ItemCard key={it.id} it={it} me={me} api={api} toast={toast} onChange={replace} onGone={drop} transl={trBusy} />)}
        </div>
      )}
    </div>
  );
}

function Badge({ children, tone = "gray" }: { children: any; tone?: "gray" | "red" | "green" | "blue" | "amber" }) {
  const c = { gray: "bg-secondary text-foreground", red: "bg-red-600 text-white", green: "bg-green-600 text-white", blue: "bg-blue-700 text-white", amber: "bg-amber-500 text-black" }[tone];
  return <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold ${c}`}>{children}</span>;
}
const balanceLabel = (b: string, t: (a: string, e: string) => string) => (b === "Balanced" ? t("ሚዛናዊ", "Balanced") : b === "Skewed" ? t("ያደላ", "Skewed") : b ? t("ተቃራኒ አመለካከት ያስፈልጋል", "Needs Counter-Perspective") : "");
const balanceTone = (b: string) => (b === "Balanced" ? "green" : b === "Skewed" ? "red" : b ? "amber" : "gray");

function ItemCard({ it, me, api, toast, onChange, onGone, transl }: { it: Item; me: { name: string; role: Role }; api: any; toast: any; onChange: (i: Item) => void; onGone: (id: string) => void; transl?: boolean }) {
  const auditor = me.role === "auditor";
  const t = useT(), lang = useContext(LangCtx);
  const [orig, setOrig] = useState(false); // show the English original in Amharic mode
  const am = lang === "am" && !orig ? it.am : undefined, fam = am?.full;
  const [open, setOpen] = useState(it.status === "Under Review" && auditor);
  const [busy, setBusy] = useState("");
  const [edit, setEdit] = useState(false), [draft, setDraft] = useState({ title: it.title, body: it.body, url: it.url, source: it.source, published_at: it.published_at, priority: it.priority });
  const [sec, setSec] = useState(it.secondary_url), [note, setNote] = useState("");
  const [found, setFound] = useState<any[] | null>(null);
  const [format, setFormat] = useState<string>(it.format || it.analysis?.format || "");
  const [log, setLog] = useState<any[] | null>(null);
  const a = it.analysis || {};
  // TikTok Compliance Gate: verification and the hand-off copy need a signed "allowed" token for this item
  const [cgTok, setCgTok] = useState<string | null>(null);
  const cgPayload = useMemo<GatePayload>(() => ({
    ref: it.id, lang: lang === "en" ? "en" : "am", title: [it.title, it.am?.title].filter(Boolean).join(" / "),
    caption: [it.am?.summary, a.summary].filter(Boolean).join("\n"), hook: "",
    script: [it.body, flatText(it.script?.en), flatText(it.script?.am)].filter(Boolean).join("\n"),
    source: { name: it.source, url: it.url, at: it.published_at }, sources: it.secondary_url ? [{ name: "", url: it.secondary_url, at: "" }] : [],
  }), [it.id, it.title, it.am, it.body, it.script, it.source, it.url, it.published_at, it.secondary_url, a.summary, lang]);
  const cgH = (): Record<string, string> => (cgTok ? { "x-compliance": cgTok } : {});
  const act = async (k: string, p: string, body?: any, method = "POST", headers: Record<string, string> = {}) => {
    setBusy(k);
    try { const r = await api(p, { method, body: body ? JSON.stringify(body) : undefined, headers }); return r; }
    catch (e: any) { toast({ title: t("ስህተት", "Error"), description: e.message, variant: "destructive" }); return null; } finally { setBusy(""); }
  };
  /** handoff: Amharic text for the Amharic page, English original for the English Page */
  const copy = async (cl: "am" | "en") => {
    const r = await act(`copy-${cl}`, `/items/${it.id}/copy`, { lang: cl }, "POST", cgH()); if (!r) return;
    try { await navigator.clipboard.writeText(r.text); toast({ title: t("ኮፒ ተደርጓል ✅", "Copied ✅"), description: cl === "am" ? t("በአማርኛ ገጽ ላይ ለጥፈው (paste)።", "Paste it on the Amharic page.") : t("በEnglish Page ላይ ለጥፈው (paste)።", "Paste it on the English Page.") }); }
    catch { window.prompt(t("ኮፒ አድርግ፦", "Copy:"), r.text); }
    if (it.status === "Uncompleted") onGone(it.id); else onChange(r.item);
  };
  const copyOriginal = async () => {
    const txt = `${it.title}\n\n${it.body || ""}${it.url ? `\n\nSource: ${it.source} ${it.url}` : ""}`.trim();
    try { await navigator.clipboard.writeText(txt); toast({ title: t("የእንግሊዝኛው ኦሪጅናል ኮፒ ተደርጓል", "English original copied") }); } catch { window.prompt("Copy:", txt); }
  };
  const translateFull = async () => { const r = await act("tr", `/items/${it.id}/translate`); if (r) { onChange(r); setOrig(false); } };
  const checks = CHECKS.filter((c) => it.checklist?.[c.key]).length;
  const graceLeft = it.hidden_until ? Math.max(0, Math.round((new Date(it.hidden_until).getTime() - Date.now()) / 3600000 * 10) / 10) : 0;

  return (
    <div className={`rounded-xl border bg-card p-3 ${it.priority === "breaking" ? "border-red-500" : "border-border"}`} data-testid={`card-desk-${it.id}`}>
      <div className="flex flex-wrap items-center gap-1">
        {it.priority === "breaking" ? <Badge tone="red">{t("🔴 አስቸኳይ", "🔴 BREAKING")}</Badge> : <Badge>{t("መደበኛ", "STANDARD")}</Badge>}
        <Badge tone="blue">{STATUS[it.status] ? t(STATUS[it.status][0], STATUS[it.status][1]) : it.status}</Badge>
        {it.format && <Badge tone="green">{it.format === "panel" ? t("ስቱዲዮ ፓነል", "Studio Panel") : t("ዜና", "News")}</Badge>}
        {(it.format === "panel" || (!it.format && a.format === "panel")) && (it.balance || a.balance) && <Badge tone={balanceTone(it.balance || a.balance) as any}>⚖ {balanceLabel(it.balance || a.balance, t)}</Badge>}
        <span className="ml-auto text-[10px] text-muted-foreground">{STREAM[it.stream] ? t(STREAM[it.stream][0], STREAM[it.stream][1]) : it.stream} · {ago(it.created_at, lang)}</span>
      </div>
      <button type="button" onClick={() => setOpen(!open)} className="mt-1 block w-full text-left">
        <div className="font-semibold leading-snug">{(am?.title && am.title !== "-" ? am.title : "") || it.title}</div>
        {lang === "am" && !orig && !am?.title && it.status !== "Purged" && <div className="text-[10px] text-muted-foreground">{transl ? <><Loader2 className="inline h-3 w-3 animate-spin" /> በመተርጎም ላይ…</> : "(ገና አልተተረጎመም)"}</div>}
        {lang === "am" && !orig && am?.summary && !open && <div className="mt-0.5 text-xs">{am.summary}</div>}
        <div className="text-xs text-muted-foreground">{[it.source, it.published_at && fmtT(it.published_at), a.speaker && `· ${a.speaker}`, it.analysis?.sentiment && `· ${t("የህዝብ ስሜት", "mood")}: ${t(({ positive: "አዎንታዊ", negative: "አሉታዊ", neutral: "ገለልተኛ", mixed: "የተደባለቀ" } as any)[it.analysis.sentiment] || it.analysis.sentiment, it.analysis.sentiment)}`, it.analysis?.demand ? `· ${t("ፍላጎት", "demand")} ${it.analysis.demand}/10` : ""].filter(Boolean).join(" ")}</div>
      </button>
      {!!(am?.tags?.length ? am.tags : it.tags)?.length && <div className="mt-1 flex flex-wrap gap-1">{(am?.tags?.length ? am.tags : it.tags).slice(0, 8).map((x) => <span key={x} className="rounded bg-secondary px-1.5 text-[10px]">{x}</span>)}</div>}
      {lang === "am" && (
        <div className="mt-1 flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setOrig(!orig)} className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[10px]" data-testid={`button-desk-original-${it.id}`}><Languages className="h-3 w-3" /> {orig ? "አማርኛ" : "ኦሪጅናል / Original"}</button>
          {orig && <button type="button" onClick={copyOriginal} className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[10px]"><Copy className="h-3 w-3" /> Copy original</button>}
        </div>
      )}

      {open && (
        <div className="mt-2 space-y-2 text-sm">
          {/* evidence bundle: one click to each source */}
          <div className="flex flex-wrap gap-1.5 text-xs">
            {it.url && <a href={it.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded border border-border px-2 py-1"><ExternalLink className="h-3 w-3" /> {t("ዋና ምንጭ", "Primary source")}</a>}
            {it.archive_url && <a href={it.archive_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded border border-border px-2 py-1"><Archive className="h-3 w-3" /> {t("የማህደር ቅጂ", "Archive snapshot")}</a>}
            {it.secondary_url && <a href={it.secondary_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded border border-border px-2 py-1"><ExternalLink className="h-3 w-3" /> {t("ሁለተኛ ምንጭ", "Secondary source")}</a>}
            {it.media_url && <a href={`${API_BASE}${it.media_url}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded border border-border px-2 py-1"><Upload className="h-3 w-3" /> {t("ሚዲያ", "Media")}</a>}
            {it.link_status && <span className={`rounded px-2 py-1 ${it.link_status.startsWith("OK") ? "bg-green-100 text-green-900" : "bg-red-100 text-red-900"}`}>{t("ሊንክ", "link")}: {it.link_status}</span>}
          </div>
          {!edit && <p className="whitespace-pre-wrap text-sm">{fam?.body || (am?.summary && lang === "am" ? am.summary : "") || it.body || a.summary}</p>}
          {lang === "am" && !orig && !fam && (it.body || "").length > 0 && (
            <Button size="sm" variant="secondary" onClick={translateFull} disabled={!!busy} data-testid={`button-desk-translate-${it.id}`}>{busy === "tr" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Languages className="h-4 w-4" />} ሙሉውን ወደ አማርኛ ተርጉም</Button>
          )}

          {edit && (
            <div className="space-y-1.5 rounded-lg bg-secondary/50 p-2">
              <p className="text-[10px] text-muted-foreground">{t("የእንግሊዝኛውን ኦሪጅናል እያረምክ ነው (ለEnglish Page ይውላል)።", "You are editing the English original.")}</p>
              <Input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder={t("ርዕስ", "Title")} />
              <Textarea value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} className="min-h-[200px]" />
              {lang === "am" && (fam?.body
                ? <div className="rounded border border-border bg-background p-2 text-xs"><div className="mb-1 font-semibold">አማርኛ ትርጉም</div><p className="whitespace-pre-wrap">{fam.body}</p></div>
                : <Button size="sm" variant="secondary" onClick={translateFull} disabled={!!busy}>{busy === "tr" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Languages className="h-4 w-4" />} ሙሉውን ወደ አማርኛ ተርጉም</Button>)}
              <Input value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} placeholder={t("የምንጭ ሊንክ", "Source URL")} />
              <div className="grid grid-cols-2 gap-1.5"><Input value={draft.source} onChange={(e) => setDraft({ ...draft, source: e.target.value })} placeholder={t("የምንጭ ስም", "Source name")} /><Input value={draft.published_at} onChange={(e) => setDraft({ ...draft, published_at: e.target.value })} placeholder={t("የወጣበት ሰዓት", "Published (time)")} /></div>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={draft.priority === "breaking"} onChange={(e) => setDraft({ ...draft, priority: e.target.checked ? "breaking" : "standard" })} /> {t("🔴 አስቸኳይ ዜና", "🔴 Breaking News")}</label>
              <div className="flex gap-2"><Button size="sm" onClick={async () => { const r = await act("save", `/items/${it.id}`, draft, "PATCH"); if (r) { onChange(r); setEdit(false); } }} disabled={!!busy}>{t("አስቀምጥ", "Save")}</Button><Button size="sm" variant="ghost" onClick={() => setEdit(false)}>{t("ተው", "Cancel")}</Button></div>
            </div>
          )}

          {/* Auditor workspace */}
          {auditor && it.status === "Under Review" && (
            <div className="space-y-2 rounded-lg border border-border p-2">
              <Button size="sm" variant="secondary" onClick={async () => { const r = await act("an", `/items/${it.id}/analyze`, { lang, format: format || undefined }); if (r) { onChange(r); if (!format && r.analysis?.format) setFormat(r.analysis.format); } }} disabled={!!busy} data-testid={`button-desk-analyze-${it.id}`}>{busy === "an" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} {t("ጥልቅ ትንተና", "Deep analysis")}</Button>
              {lang === "am" && a.summary && !fam && <Button size="sm" variant="secondary" onClick={translateFull} disabled={!!busy} className="ml-2">{busy === "tr" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Languages className="h-4 w-4" />} ትንተናውን ተርጉም</Button>}
              {a.summary && (
                <div className="space-y-1 rounded bg-secondary/50 p-2 text-xs">
                  <p><b>{t("ማጠቃለያ", "Summary")}:</b> {fam?.summary || a.summary}</p>
                  {a.entities && <p><b>{t("ሰዎች፣ ድርጅቶች፣ ቦታዎች", "Entities")}:</b> {[...(a.entities.people || []), ...(a.entities.organizations || []), ...(a.entities.places || [])].join(", ")}</p>}
                  {!!a.claims?.length && <div><b>{t("የሚረጋገጡ ነጥቦች", "Claims to check")}:</b><ul className="ml-4 list-disc">{(fam?.claims?.length ? fam.claims : a.claims).map((c: string, i: number) => <li key={i}>{c}</li>)}</ul></div>}
                  {!!a.quotes?.length && <div><b>{t("ጥቅሶች", "Quotes")}:</b><ul className="ml-4 list-disc">{(fam?.quotes?.length ? fam.quotes : a.quotes).map((c: string, i: number) => <li key={i}>{c}</li>)}</ul></div>}
                  {!!a.numbers?.length && <div><b>{t("ቁጥሮች", "Numbers")}:</b><ul className="ml-4 list-disc">{(fam?.numbers?.length ? fam.numbers : a.numbers).map((c: string, i: number) => <li key={i}>{c}</li>)}</ul></div>}
                  {!!a.neutrality_issues?.length && <div className="text-red-700"><b>{t("የገለልተኝነት ማስጠንቀቂያ", "Neutrality flags")}:</b><ul className="ml-4 list-disc">{(fam?.neutrality_issues?.length ? fam.neutrality_issues : a.neutrality_issues).map((c: string, i: number) => <li key={i}>{c}</li>)}</ul></div>}
                  {!!a.secondary_sources?.length && <p><b>{t("የሚያረጋግጡ ምንጮች", "Confirm with")}:</b> {(fam?.secondary_sources?.length ? fam.secondary_sources : a.secondary_sources).join("; ")}</p>}
                  {a.format && <p><b>{t("የሚመከረው ቅርጸት", "Suggested format")}:</b> {a.format === "panel" ? t("ስቱዲዮ ፓነል", "Studio Panel") : t("ዜና", "News")} — {fam?.format_reason || a.format_reason}</p>}
                  {!!a.perspectives?.length && <div><b>{t("አመለካከቶች", "Perspectives")}:</b> <Badge tone={balanceTone(a.balance) as any}>⚖ {balanceLabel(a.balance, t)}</Badge><ul className="ml-4 list-disc">{(fam?.perspectives?.length ? fam.perspectives : a.perspectives).map((c: string, i: number) => <li key={i}>{c}</li>)}</ul></div>}
                </div>
              )}
              <ScriptPanel it={it} busy={busy} canRewrite onTranslate={async () => { const r = await act("str", `/items/${it.id}/script/translate`); if (r) onChange(r); }} onRewrite={async () => { const r = await act("script", `/items/${it.id}/script`, { format: format || it.analysis?.format || "news", lang, refetch: true }); if (r) onChange(r); }} />
              <div className="space-y-1.5">
                <Button size="sm" variant="secondary" onClick={async () => { const r = await act("find", `/items/${it.id}/find-sources`); if (r) setFound(r.results); }} disabled={!!busy} data-testid={`button-desk-find-${it.id}`}>{busy === "find" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} {t("ሁለተኛ ምንጭ ፈልግ", "Find Secondary Source")}</Button>
                {found && !found.length && <p className="text-xs text-muted-foreground">{t("ተመሳሳይ ዜና የዘገበ ሌላ ሚዲያ አልተገኘም። ሊንኩን በእጅ ለጥፍ።", "No other outlet reporting this story was found. Paste a link by hand.")}</p>}
                {found?.map((r) => (
                  <div key={r.url} className={`rounded border p-2 text-xs ${it.secondary_url === r.url ? "border-green-600 bg-green-50" : "border-border"}`} data-testid="card-desk-found">
                    <div className="flex items-center gap-1"><b>{r.outlet}</b>{r.credible && <Badge tone="green">✓ {t("ታዋቂ ሚዲያ", "Known outlet")}</Badge>}<span className="ml-auto text-[10px] text-muted-foreground">{r.published ? fmtT(r.published) : ""}</span></div>
                    <div className="mt-0.5">{r.title}</div>
                    <div className="mt-1 flex gap-2">
                      <a href={r.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded border border-border px-2 py-1"><ExternalLink className="h-3 w-3" /> {t("ክፈት / አረጋግጥ", "Open / verify")}</a>
                      <Button size="sm" className="h-7 px-2 text-xs" onClick={async () => { setSec(r.url); const x = await act("sec", `/items/${it.id}/sources`, { secondary_url: r.url, outlet: r.outlet }); if (x) { onChange(x); toast({ title: t("ሁለተኛ ምንጭ ተቀምጧል", "Secondary source saved"), description: t("ዜናውን ከፍተህ አረጋግጥ፤ ከዚያ ሳጥን ቁ.2ን ምልክት አድርግ።", "Open and verify it, then tick box 2.") }); } }} disabled={!!busy || it.secondary_url === r.url} data-testid="button-desk-select-source">{it.secondary_url === r.url ? t("✓ ተመርጧል", "✓ Selected") : t("ምረጥ", "Select")}</Button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex gap-1.5">
                <Input value={sec} onChange={(e) => setSec(e.target.value)} placeholder={t("ሁለተኛ ታማኝ ምንጭ (ሊንክ)", "Secondary credible source (URL)")} className="h-8 text-xs" data-testid={`input-desk-secondary-${it.id}`} />
                <Button size="sm" variant="secondary" onClick={async () => { const r = await act("sec", `/items/${it.id}/sources`, { secondary_url: sec }); if (r) onChange(r); }} disabled={!!busy || sec === it.secondary_url}>{t("አስቀምጥ", "Save")}</Button>
              </div>
              <div className="space-y-1">
                <div className="text-xs font-semibold">{t("የ4 ነጥብ ማረጋገጫ", "4-Point Cross-Check")} ({checks}/4)</div>
                {CHECKS.map((c) => {
                  const on = !!it.checklist?.[c.key];
                  return (
                    <button key={c.key} type="button" onClick={async () => { const r = await act(`c-${c.key}`, `/items/${it.id}/check`, { key: c.key, value: !on }); if (r) onChange(r); }} disabled={!!busy} className="flex w-full items-start gap-2 rounded border border-border p-1.5 text-left text-xs" data-testid={`check-desk-${c.key}-${it.id}`}>
                      {on ? <CheckSquare className="h-4 w-4 shrink-0 text-green-600" /> : <Square className="h-4 w-4 shrink-0" />}
                      <span>{lang === "am" ? <b>{c.am}</b> : c.en}{on && <span className="block text-[10px] text-muted-foreground">✓ {it.checklist[c.key]!.by} · {fmtT(it.checklist[c.key]!.at)}</span>}</span>
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="font-semibold">{t("ቅርጸት", "Format")}:</span>
                <button type="button" onClick={() => setFormat("news")} className={`rounded-full border px-2.5 py-1 ${format === "news" ? "border-green-600 bg-green-600 text-white" : "border-border"}`}>{t("ዜና", "Daily News")}</button>
                <button type="button" onClick={() => setFormat("panel")} className={`rounded-full border px-2.5 py-1 ${format === "panel" ? "border-green-600 bg-green-600 text-white" : "border-border"}`}>{t("ስቱዲዮ ፓነል", "Studio Panel")}</button>
              </div>
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("ማስታወሻ (ለታሪክ)", "Notes (for the log)")} className="h-8 text-xs" />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={async () => { const r = await act("v", `/items/${it.id}/verify`, { format, note }, "POST", cgH()); if (r) { onGone(it.id); toast({ title: t("ተረጋግጧል ✅", "Verified ✅"), description: r.status === "Uncompleted" ? t("አስቸኳይ፦ ወዲያውኑ ወደ ወረፋ ገብቷል", "Breaking: queued immediately") : t("በሚቀጥለው ሰዓት ወደ ወረፋ ይገባል", "Joins the queue at the next hourly run") }); } }} disabled={!!busy || checks < 4 || !format || !cgTok} data-testid={`button-desk-verify-${it.id}`}><ShieldCheck className="h-4 w-4" /> {t("አረጋግጥ", "Verify")} ({checks}/4)</Button>
                <Button size="sm" variant="ghost" onClick={async () => { const r = await act("ret", `/items/${it.id}/return`, { note }); if (r) onGone(it.id); }} disabled={!!busy}><Undo2 className="h-4 w-4" /> {t("ወደ ረቂቅ መልስ", "Return to draft")}</Button>
              </div>
            </div>
          )}

          {(it.status === "Uncompleted" || it.status === "Published" || it.status === "Verified") && <ScriptPanel it={it} busy={busy} canRewrite={auditor && it.status !== "Published"} onTranslate={async () => { const r = await act("str", `/items/${it.id}/script/translate`); if (r) onChange(r); }} onRewrite={async () => { const r = await act("script", `/items/${it.id}/script`, { format: it.format, lang, refetch: true }); if (r) onChange(r); }} />}
          {/* panel content preview in queue */}
          {it.format === "panel" && !it.script?.en && (it.status === "Uncompleted" || it.status === "Published") && a.background && (
            <div className="rounded bg-secondary/50 p-2 text-xs"><b>{t("ዳራ", "Background")}:</b> {fam?.background || a.background}{!!a.panel_prompts?.length && <ol className="ml-4 mt-1 list-decimal">{(fam?.panel_prompts?.length ? fam.panel_prompts : a.panel_prompts).map((c: string, i: number) => <li key={i}>{c}</li>)}</ol>}</div>
          )}

          {log && (
            <div className="rounded border border-border p-2 text-[11px]">
              {log.map((l) => <div key={l.seq} className="border-b border-border/50 py-0.5 last:border-0"><b>{l.action}</b> · {l.user} ({l.role}) · {new Date(l.at).toISOString().replace("T", " ").slice(0, 19)} UTC{l.notes ? ` — ${l.notes}` : ""}</div>)}
            </div>
          )}
        </div>
      )}

      {((auditor && it.status === "Under Review") || (it.copyReady && it.format)) && (
        <div className="mt-2"><ComplianceGate module="mizan_desk" payload={cgPayload} onToken={setCgTok} usesAI={false} /></div>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {!auditor && it.status === "Draft" && (<>
          <Button size="sm" variant="secondary" onClick={() => { setOpen(true); setEdit(true); }} disabled={!!busy}><PenLine className="h-4 w-4" /> {t("አርም", "Edit")}</Button>
          <Button size="sm" onClick={async () => { const r = await act("sub", `/items/${it.id}/submit`, {}); if (r) { onGone(it.id); toast({ title: t("ለኦዲተር ተልኳል", "Sent to the Auditor") }); } }} disabled={!!busy} data-testid={`button-desk-submit-${it.id}`}><Send className="h-4 w-4" /> {t("ለግምገማ ላክ", "Submit for review")}</Button>
          <Button size="sm" variant="ghost" onClick={async () => { if (!confirm(t("ይህን ረቂቅ ልጣለው?", "Discard this draft?"))) return; const r = await act("del", `/items/${it.id}`, {}, "DELETE"); if (r) onGone(it.id); }} disabled={!!busy}><Trash2 className="h-4 w-4" /></Button>
        </>)}
        {it.copyReady && it.format && (<>
          <Button size="sm" onClick={() => copy("am")} disabled={!!busy || !cgTok} className="bg-green-700 hover:bg-green-800" data-testid={`button-desk-copy-am-${it.id}`}>{busy === "copy-am" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />} {t("ኮፒ (አማርኛ)", "Copy (Amharic)")} · {it.format === "panel" ? t("ስቱዲዮ ፓነል", "Studio Panel") : t("ዜና", "News")}</Button>
          <Button size="sm" onClick={() => copy("en")} disabled={!!busy || !cgTok} className="bg-green-700 hover:bg-green-800" data-testid={`button-desk-copy-${it.id}`}>{busy === "copy-en" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />} {t("ኮፒ (English)", "Copy (English)")}</Button>
          {it.status === "Published" && <span className="self-center text-[11px] text-muted-foreground">{t(`${graceLeft} ሰዓት ቀርቷል`, `${graceLeft} h left`)}</span>}
        </>)}
        <Button size="sm" variant="ghost" onClick={async () => { if (log) { setLog(null); return; } const r = await act("log", `/log?item=${it.id}`, undefined, "GET"); if (r) { setLog(r.items); setOpen(true); } }}><History className="h-4 w-4" /> {t("ታሪክ", "Log")}</Button>
      </div>
    </div>
  );
}

const plist = (x: any): string[] => (Array.isArray(x) ? x : x ? [x] : []).map((p: any) => String(p).trim()).filter(Boolean);
/** the full broadcast script, shown with section headings (the copied text is the narration itself) */
function ScriptPanel({ it, busy, onTranslate, onRewrite, canRewrite }: { it: Item; busy: string; onTranslate: () => void; onRewrite: () => void; canRewrite: boolean }) {
  const t = useT(), lang = useContext(LangCtx);
  const [full, setFull] = useState(it.status === "Under Review");
  const sc = it.script || {};
  const useAm = lang === "am" && !!sc.am, s0 = useAm ? sc.am : sc.en;
  if (!sc.en) return canRewrite ? <Button size="sm" variant="secondary" onClick={onRewrite} disabled={!!busy}>{busy === "script" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} {t("የብሮድካስት ስክሪፕት አዘጋጅ", "Write broadcast script")}</Button> : null;
  const panel = sc.format === "panel";
  const blocks: [string, string[]][] = panel
    ? [[t("መግቢያ", "Framing"), plist(s0.framing)], [t("እውነታዎች", "The facts"), plist(s0.facts)], [s0.side_a?.label || "A", plist(s0.side_a?.arguments)], [s0.side_b?.label || "B", plist(s0.side_b?.arguments)], [t("ዋናው ጉዳይ", "What is at stake"), plist(s0.stakes)], [t("የውይይት ጥያቄዎች", "Discussion questions"), plist(s0.questions)], [t("ማጠቃለያ", "Closing takeaway"), plist(s0.takeaway)]]
    : [[t("መክፈቻ", "Opening"), plist(s0.hook)], [t("ምን ተፈጠረ", "What happened"), plist(s0.happened)], [t("ዳራ", "Context & background"), plist(s0.context)], [t("ትንተና እና አንድምታ", "Analysis & implications"), plist(s0.analysis)], [t("የተለያዩ አመለካከቶች", "Perspectives"), plist(s0.perspectives)], [t("ቀጥሎ የሚጠበቀው", "What to watch next"), plist(s0.next)]];
  const words = blocks.flatMap((b) => b[1]).join(" ").split(/\s+/).filter(Boolean).length;
  const mins = Math.max(1, Math.round(words / (useAm ? 110 : 150)));
  return (
    <div className="space-y-1.5 rounded-lg border border-primary/40 bg-primary/5 p-2" data-testid={`panel-desk-script-${it.id}`}>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <b>📰 {t("የብሮድካስት ስክሪፕት", "Broadcast script")}</b>
        <Badge tone="green">{panel ? t("ስቱዲዮ ፓነል", "Studio Panel") : t("ዜና", "News")}</Badge>
        <span className="text-muted-foreground">{words} {t("ቃላት", "words")} · ≈ {mins} {t("ደቂቃ", "min")}</span>
        {lang === "am" && !sc.am && <Button size="sm" variant="secondary" className="h-7 px-2 text-xs" onClick={onTranslate} disabled={!!busy}>{busy === "str" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Languages className="h-3 w-3" />} ወደ አማርኛ ተርጉም</Button>}
        {canRewrite && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onRewrite} disabled={!!busy}>{busy === "script" ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />} {t("እንደገና ጻፍ", "Rewrite")}</Button>}
      </div>
      {it.article_note && <p className="text-[10px] text-muted-foreground">{t("የተነበበው ጽሑፍ", "Article text read")}: {it.article_note}</p>}
      {s0.insufficient && <p className="rounded bg-amber-100 p-1.5 text-[11px] text-amber-900">⚠ {t("ምንጩ በቂ መረጃ የለውም፤ ሁለተኛ ምንጭ ጨምረህ \"እንደገና ጻፍ\" ን ተጫን።", "The source is thin — add a secondary source and tap Rewrite.")} {s0.note}</p>}
      <div className={`space-y-1.5 text-sm ${full ? "" : "max-h-40 overflow-hidden"}`}>
        {s0.title && <div className="font-semibold">{s0.title}</div>}
        {blocks.filter((b) => b[1].length).map(([h, ps]) => (
          <div key={h}><div className="text-[11px] font-bold uppercase text-primary">{h}</div>
            {ps.map((p, i) => (panel && !["Framing", "መግቢያ", "What is at stake", "ዋናው ጉዳይ", "Closing takeaway", "ማጠቃለያ"].includes(h) ? <div key={i} className="ml-3">• {p}</div> : <p key={i} className="mb-1 whitespace-pre-wrap">{p}</p>))}</div>
        ))}
      </div>
      <button type="button" onClick={() => setFull(!full)} className="text-xs font-medium text-primary">{full ? t("አሳንስ", "Show less") : t("ሙሉውን አሳይ", "Show full script")}</button>
    </div>
  );
}

function NewItem({ api, toast, onDone }: { api: any; toast: any; onDone: () => void }) {
  const [f, setF] = useState({ kind: "text", title: "", body: "", url: "", source: "", published_at: "", priority: "standard", media_url: "" });
  const [busy, setBusy] = useState(false);
  const t = useT();
  const file = useRef<HTMLInputElement>(null);
  const kinds = [["text", t("ጽሑፍ", "Text draft")], ["script", t("ስክሪፕት", "Script")], ["video", t("ቪዲዮ (ፋይል/ሊንክ)", "Video (file/link)")], ["screenshot", t("ስክሪንሾት", "Screenshot")], ["trend", t("TikTok/Facebook ትሬንድ", "TikTok/Facebook trend")]];
  const upload = async (fl: FileList | null) => {
    const x = fl?.[0]; if (!x) return; setBusy(true);
    try {
      const r = await fetch(`${API_BASE}/api/desk/upload`, { method: "POST", headers: { "Content-Type": x.type || "application/octet-stream", "x-desk-token": localStorage.getItem(TOKEN) || "" }, body: x });
      const j = await r.json(); if (!r.ok) throw new Error(j.message); setF((s) => ({ ...s, media_url: j.url })); toast({ title: t("ተሰቅሏል", "Uploaded") });
    } catch (e: any) { toast({ title: t("መስቀል አልተቻለም", "Upload failed"), description: e.message, variant: "destructive" }); } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true);
    try { await api("/items", { method: "POST", body: JSON.stringify({ ...f, kind: f.kind === "trend" ? "trend" : f.kind }) }); toast({ title: t("ረቂቅ ተቀምጧል", "Draft saved") }); onDone(); }
    catch (e: any) { toast({ title: t("ስህተት", "Error"), description: e.message, variant: "destructive" }); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2 rounded-xl border border-border bg-card p-3" data-testid="form-desk-new">
      <h2 className="font-semibold">{t("አዲስ ግብዓት", "Manual editorial input")}</h2>
      <div className="flex flex-wrap gap-1.5">{kinds.map(([k, l]) => <button key={k} type="button" onClick={() => setF({ ...f, kind: k })} className={`rounded-full border px-2.5 py-1 text-xs ${f.kind === k ? "border-primary bg-primary text-primary-foreground" : "border-border"}`}>{l}</button>)}</div>
      <Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder={t("ርዕስ", "Title")} data-testid="input-desk-title" />
      <Textarea value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} placeholder={t("ጽሑፍ፣ ስክሪፕት ወይም የንግግር ግልባጭ…", "Text, script or transcript…")} className="min-h-[240px] text-base" data-testid="input-desk-body" />
      <Input value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder={t("የዋና ምንጭ ሊንክ / የቪዲዮ ሊንክ", "Primary source URL / video link")} />
      <div className="grid grid-cols-2 gap-2"><Input value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} placeholder={t("ምንጭ (ለምሳሌ Reuters)", "Source (e.g. Reuters)")} /><Input type="datetime-local" value={f.published_at} onChange={(e) => setF({ ...f, published_at: e.target.value })} /></div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" onClick={() => file.current?.click()} disabled={busy}><Upload className="h-4 w-4" /> {t("ቪዲዮ / ስክሪንሾት", "Video / Screenshot")}</Button>
        <input ref={file} type="file" accept="image/*,video/*" className="hidden" onChange={(e) => upload(e.target.files)} />
        {f.media_url && <span className="text-xs text-green-700">✓ {t("ሚዲያ ተያይዟል", "Media attached")}</span>}
        <label className="ml-auto flex items-center gap-1 text-xs"><input type="checkbox" checked={f.priority === "breaking"} onChange={(e) => setF({ ...f, priority: e.target.checked ? "breaking" : "standard" })} /> {t("🔴 አስቸኳይ ዜና", "🔴 Breaking News")}</label>
      </div>
      <p className="text-[11px] text-muted-foreground">{t("ሁሉም ግብዓት “ረቂቅ” ሆኖ ይቀመጣል፤ ኦዲተር ሳያረጋግጠው ወደ ወረፋ አይገባም።", "Everything is saved as a Draft; nothing reaches the queue without an Auditor's verification.")}</p>
      <Button onClick={save} disabled={busy || !f.title.trim()} data-testid="button-desk-save">{busy && <Loader2 className="h-4 w-4 animate-spin" />} {t("ረቂቅ አስቀምጥ", "Save Draft")}</Button>
    </div>
  );
}

function LogView({ api, auditor }: { api: any; auditor: boolean }) {
  const t = useT();
  const [rows, setRows] = useState<any[]>([]), [chain, setChain] = useState<any>(null);
  useEffect(() => { api("/log").then((r: any) => setRows(r.items)).catch(() => {}); if (auditor) api("/log/verify").then(setChain).catch(() => {}); }, []);
  return (
    <div className="space-y-2">
      {chain && <p className={`rounded p-2 text-xs ${chain.ok ? "bg-green-100 text-green-900" : "bg-red-100 text-red-900"}`}>{chain.ok ? t(`✓ ታሪኩ ሙሉ ነው — ${chain.entries} መዝገቦች፤ አልተቀየረም`, `✓ Audit trail intact — ${chain.entries} entries, hash chain verified`) : t("⚠ የታሪኩ ማረጋገጫ አልተሳካም", "⚠ Audit trail integrity check FAILED")}</p>}
      <div className="rounded-xl border border-border bg-card text-[11px]">
        {rows.map((l) => <div key={l.seq} className="border-b border-border/60 px-2 py-1 last:border-0"><b>{l.action}</b> · {l.user} ({l.role}) · {new Date(l.at).toISOString().replace("T", " ").slice(0, 19)} UTC{l.item_id !== "-" ? ` · #${l.item_id}` : ""}{l.notes ? <span className="text-muted-foreground"> — {l.notes}</span> : null}</div>)}
      </div>
    </div>
  );
}

function SettingsView({ api, toast }: { api: any; toast: any }) {
  const t = useT();
  const [s, setS] = useState<any>(null);
  useEffect(() => { api("/settings").then(setS).catch(() => {}); }, []);
  if (!s) return <Loader2 className="h-5 w-5 animate-spin" />;
  const field = (k: string, label: string) => (
    <div><label className="text-xs font-semibold">{label}</label>
      <Textarea value={(s[k] || []).join("\n")} onChange={(e) => setS({ ...s, [k]: e.target.value.split("\n") })} className="min-h-[110px] text-xs" /></div>
  );
  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-3">
      <h2 className="flex items-center gap-1 font-semibold"><Settings className="h-4 w-4" /> {t("ቅንብሮች", "Settings")}</h2>
      <div className="flex items-center gap-2 text-sm"><label>{t("በማህደር የሚቆይበት ጊዜ (ሰዓት)", "Archive grace period (hours)")}:</label><Input type="number" min={1} max={72} value={s.graceHours} onChange={(e) => setS({ ...s, graceHours: Number(e.target.value) })} className="h-8 w-20" /></div>
      {field("leaders", t("የሚከታተሉ መሪዎች (በየመስመሩ አንድ)", "Leaders (one per line)"))}
      {field("experts", t("ባለሙያዎች / ኢኮኖሚስቶች", "Experts / economists"))}
      {field("nations", t("ቅድሚያ የሚሰጣቸው ሀገራት", "Priority nations"))}
      {field("breakingWords", t("አስቸኳይ ዜና የሚያሳዩ ቃላት (በእንግሊዝኛ)", "Breaking-news keywords"))}
      <Button onClick={async () => { try { setS(await api("/settings", { method: "POST", body: JSON.stringify({ ...s, leaders: s.leaders.filter(Boolean), experts: s.experts.filter(Boolean), nations: s.nations.filter(Boolean), breakingWords: s.breakingWords.filter(Boolean) }) })); toast({ title: t("ተቀምጧል", "Saved") }); } catch (e: any) { toast({ title: t("ስህተት", "Error"), description: e.message, variant: "destructive" }); } }}>{t("አስቀምጥ", "Save")}</Button>
    </div>
  );
}
