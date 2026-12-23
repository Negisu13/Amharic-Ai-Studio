// "Mizan Heal Patrol" dashboard: the 24-hour policy watcher (TikTok · YouTube · Facebook), versioned snapshots,
// ADDED / REMOVED / CHANGED diffs with a bilingual digest, one-click promotion of delta rules into the live gate,
// and the latest gate decisions from every module (audit log).
import { useCallback, useEffect, useState } from "react";
import { API_BASE, authHeaders } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { Loader2, ShieldCheck, RefreshCw, ArrowUpCircle, ChevronDown, ChevronUp, Radar } from "lucide-react";

type Diff = { type: "ADDED" | "REMOVED" | "CHANGED"; section: string; before?: string; after?: string; added?: string[]; removed?: string[] };
type Proposed = { platform: string; name: string; description: string; severity: "FAIL" | "WARN"; keywords: string[] };
type Change = { id: number; platform: string; url: string; from_id: number | null; to_id: number; diff: Diff[]; status: string; created_at: string; promoted_at: string | null; promoted_by: string | null;
  digest: { summary_am: string; summary_en: string; changes: { type: string; section: string; what_am: string; what_en: string }[]; affected: { target: string; why_am: string; why_en: string }[]; proposed_rules: Proposed[]; by: string } };
type Status = {
  schedule: { every_hours: number; running: boolean; last_run: { at: string; trigger: string } | null; next_run: string | null };
  platforms: { platform: string; label: string; url: string; latest: { id: number; release_label: string; effective_date: string; content_hash: string; fetched_at: string; sections: number; words: number } | null; last_check: { status: string; at: string; error?: string } | null }[];
  versions: number; changes: Change[]; promoted: { id: number; platform: string; name: string; description: string; severity: string }[]; core_rules: number; storage: string;
};
type Audit = { id: number; module: string; ref: string; publish_allowed: boolean; created_at: string; ai_review?: string; rules: { rule_id: number; status: string; platform?: string; blocking?: boolean; name: string }[] };

const MOD: Record<string, string> = { amharic_page: "አማርኛ ገጽ", english_page: "English Page", mizan_desk: "ሚዛን ዴስክ", prank_music: "ፕራንክ/ሙዚቃ", auto_pilot: "Auto-Pilot" };
const when = (s?: string | null) => (s ? new Date(s).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
const CHECK: Record<string, string> = { baseline: "📌 መነሻ ቅጂ ተቀምጧል", unchanged: "✓ ለውጥ የለም", changed: "🆕 ለውጥ ተገኝቷል", error: "⚠ ማንበብ አልተቻለም", thin: "⚠ ገጹ ጽሑፍ አልሰጠም" };

async function call<T>(method: string, url: string, body?: any): Promise<T> {
  const r = await fetch(`${API_BASE}${url}`, { method, headers: { "Content-Type": "application/json", ...authHeaders() }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.message || `HTTP ${r.status}`); return j as T;
}

export default function HealPatrol() {
  const { toast } = useToast();
  const [st, setSt] = useState<Status | null>(null);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [busy, setBusy] = useState("");
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const load = useCallback(async () => {
    try { const [s, a] = await Promise.all([call<Status>("GET", "/api/heal/status"), call<Audit[]>("GET", "/api/compliance/audit?limit=20")]); setSt(s); setAudit(a); }
    catch (e: any) { toast({ title: "መጫን አልተቻለም", description: e.message, variant: "destructive" }); }
  }, [toast]);
  useEffect(() => { void load(); const t = setInterval(load, 30_000); return () => clearInterval(t); }, [load]);

  const runNow = async () => { setBusy("run"); try { await call("POST", "/api/heal/run"); toast({ title: "ፍተሻ ተጀምሯል", description: "6ቱ የፖሊሲ ገጾች እየተነበቡ ነው (1–2 ደቂቃ)።" }); setTimeout(load, 8000); setTimeout(load, 40000); } catch (e: any) { toast({ title: "አልተሳካም", description: e.message, variant: "destructive" }); } finally { setBusy(""); } };
  const promote = async (c: Change) => {
    if (!window.confirm(`${c.digest.proposed_rules.length} አዲስ ሕግ(ጎች) ወደ ቀጥታ ፍተሻው ይገባሉ። ነባሮቹ ጠንካራ እገዳዎች እንዳሉ ይቆያሉ። ይቀጥሉ?\n\nPromote ${c.digest.proposed_rules.length} delta rule(s) into the live gate? Existing hard blocks stay active.`)) return;
    setBusy(`p${c.id}`); try { const r = await call<{ promoted: number; live: number }>("POST", `/api/heal/changes/${c.id}/promote`, {}); toast({ title: "ወደ ቀጥታ ፍተሻ ገብቷል", description: `${r.promoted} ሕግ ተጨምሯል · አሁን ${r.live} የተጨመሩ ሕጎች ይሠራሉ` }); await load(); }
    catch (e: any) { toast({ title: "አልተሳካም", description: e.message, variant: "destructive" }); } finally { setBusy(""); }
  };
  const dismiss = async (c: Change) => { setBusy(`d${c.id}`); try { await call("POST", `/api/heal/changes/${c.id}/dismiss`, {}); await load(); } finally { setBusy(""); } };

  if (!st) return <div className="flex justify-center p-10"><Loader2 className="h-6 w-6 animate-spin" /></div>;
  const card = "rounded-xl border border-border bg-card p-4";
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 pb-16" data-testid="page-heal-patrol">
      <div className="flex items-center gap-3">
        <Radar className="h-9 w-9 text-primary" />
        <div><h1 className="text-xl font-bold">Mizan Heal Patrol</h1><p className="text-sm text-muted-foreground">TikTok · YouTube · Facebook — የ24 ሰዓት የፖሊሲ ጠባቂና ማለፍ የማይቻል የማተሚያ ፍተሻ</p></div>
      </div>

      <div className={card} data-testid="panel-heal-schedule">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm">
            <div className="font-semibold">⏱ በየ{st.schedule.every_hours} ሰዓቱ በራሱ ይፈትሻል {st.schedule.running && <span className="text-primary">· አሁን እየፈተሸ ነው…</span>}</div>
            <div className="text-xs text-muted-foreground">መጨረሻ፦ {when(st.schedule.last_run?.at)} ({st.schedule.last_run?.trigger || "—"}) · ቀጣይ፦ {st.schedule.next_run ? when(st.schedule.next_run) : "ከጅማሮ 90 ሰከንድ በኋላ"} · {st.versions} ቅጂዎች ({st.storage === "postgresql" ? "PostgreSQL" : "memory"})</div>
          </div>
          <Button size="sm" onClick={runNow} disabled={!!busy || st.schedule.running} data-testid="button-heal-run">{busy === "run" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} አሁን ፈትሽ</Button>
        </div>
        <div className="mt-3 grid gap-2">
          {st.platforms.map((p) => (
            <div key={p.url} className="rounded-lg border border-border p-2 text-xs" data-testid={`heal-source-${p.platform}`}>
              <div className="flex flex-wrap justify-between gap-1"><b>{p.platform} · {p.label}</b><span>{p.last_check ? CHECK[p.last_check.status] || p.last_check.status : "ገና አልተፈተሸም"}</span></div>
              {p.latest ? <div className="text-muted-foreground">{p.latest.release_label}{p.latest.effective_date ? ` · effective ${p.latest.effective_date}` : ""} · #{p.latest.content_hash.slice(0, 10)} · {p.latest.sections} ክፍሎች · {when(p.latest.fetched_at)}</div> : null}
              {p.last_check?.error && <div className="text-red-600">{p.last_check.error}</div>}
              <a href={p.url} target="_blank" rel="noopener noreferrer" className="break-all text-primary underline">{p.url}</a>
            </div>
          ))}
        </div>
      </div>

      <div className={card} data-testid="panel-heal-changes">
        <div className="font-semibold">🆕 የፖሊሲ ለውጦች (Second release diff)</div>
        {!st.changes.length && <p className="mt-1 text-sm text-muted-foreground">እስካሁን ለውጥ የለም። የመጀመሪያው ፍተሻ መነሻ ቅጂ ያስቀምጣል፤ ከዚያ በኋላ ማንኛውም አዲስ ስሪት እዚህ በአማርኛና በእንግሊዝኛ ይዘረዘራል።</p>}
        <div className="mt-2 space-y-3">
          {st.changes.map((c) => {
            const n = (t: string) => c.diff.filter((d) => d.type === t).length;
            return (
              <div key={c.id} className={`rounded-lg border p-3 text-sm ${c.status === "pending" ? "border-[#E0B53A]" : "border-border"}`} data-testid={`heal-change-${c.id}`}>
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <b>{c.platform} · <span className="text-emerald-700">+{n("ADDED")} ADDED</span> · <span className="text-[#9a7414]">{n("CHANGED")} CHANGED</span> · <span className="text-red-600">−{n("REMOVED")} REMOVED</span></b>
                  <span className="text-xs text-muted-foreground">{when(c.created_at)} · {c.status === "promoted" ? `✅ ገብቷል (${when(c.promoted_at)})` : c.status === "dismissed" ? "ተትቷል" : "⏳ ውሳኔ ይጠብቃል"}</span>
                </div>
                <p className="mt-1">{c.digest.summary_am}</p>
                <p className="text-muted-foreground">{c.digest.summary_en}</p>
                {c.digest.affected.length > 0 && <div className="mt-2"><div className="text-xs font-semibold">የሚነኩ የሚዛን ሕጎች/አብነቶች · Affected</div>
                  <ul className="list-disc pl-5 text-xs">{c.digest.affected.map((a, i) => <li key={i}><b>{a.target}</b> — {a.why_am} <span className="text-muted-foreground">/ {a.why_en}</span></li>)}</ul></div>}
                {c.digest.proposed_rules.length > 0 && <div className="mt-2"><div className="text-xs font-semibold">የሚጨመሩ ሕጎች · Delta rules</div>
                  <ul className="list-disc pl-5 text-xs">{c.digest.proposed_rules.map((r, i) => <li key={i}><b>{r.severity}</b> · {r.name} — {r.description}</li>)}</ul></div>}
                <button type="button" className="mt-2 flex items-center gap-1 text-xs text-primary" onClick={() => setOpen({ ...open, [c.id]: !open[c.id] })}>{open[c.id] ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />} ሙሉውን ልዩነት (diff) አሳይ</button>
                {open[c.id] && <div className="mt-1 max-h-80 space-y-1 overflow-y-auto text-xs">{c.diff.map((d, i) => (
                  <div key={i} className="rounded border border-border p-1.5"><b className={d.type === "ADDED" ? "text-emerald-700" : d.type === "REMOVED" ? "text-red-600" : "text-[#9a7414]"}>{d.type}</b> · {d.section}
                    {d.after && <div className="text-emerald-800">+ {d.after.slice(0, 500)}</div>}{d.before && <div className="text-red-700">− {d.before.slice(0, 500)}</div>}
                    {(d.added || []).map((x, j) => <div key={`a${j}`} className="text-emerald-800">+ {x}</div>)}{(d.removed || []).map((x, j) => <div key={`r${j}`} className="text-red-700">− {x}</div>)}</div>))}</div>}
                {c.status === "pending" && <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => promote(c)} disabled={!!busy || !c.digest.proposed_rules.length} data-testid={`button-heal-promote-${c.id}`}>{busy === `p${c.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUpCircle className="h-4 w-4" />} ወደ ቀጥታ ፍተሻ አስገባ (Promote)</Button>
                  <Button size="sm" variant="ghost" onClick={() => dismiss(c)} disabled={!!busy}>ተው</Button></div>}
              </div>
            );
          })}
        </div>
      </div>

      <div className={card} data-testid="panel-heal-rules">
        <div className="font-semibold"><ShieldCheck className="mr-1 inline h-4 w-4 text-primary" />ቀጥታ ሕጎች · Live gate</div>
        <p className="text-sm">{st.core_rules} ዋና ሕጎች (TikTok 22 · YouTube 3 · Facebook 3) + {st.promoted.length} ከፖሊሲ ለውጥ የገቡ ሕጎች። ዋናዎቹ ጠንካራ እገዳዎች ሁልጊዜ ይሠራሉ።</p>
        {st.promoted.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{st.promoted.map((r) => <li key={r.id}>#{r.id} · {r.platform} · <b>{r.severity}</b> · {r.name}</li>)}</ul>}
      </div>

      <div className={card} data-testid="panel-heal-audit">
        <div className="font-semibold">🧾 የመጨረሻ ውሳኔዎች (Audit log)</div>
        <div className="mt-2 space-y-1 text-xs">
          {audit.map((a) => {
            const bl = (a.rules || []).filter((r) => r.blocking || r.status === "FAIL");
            return <div key={a.id} className="flex flex-wrap justify-between gap-1 border-b border-border py-1"><span>#{a.id} · {MOD[a.module] || a.module} · {when(a.created_at)}</span>
              <span className={a.publish_allowed ? "text-emerald-700" : "text-red-600"}>{a.publish_allowed ? "✅ ተፈቅዷል" : `⛔ ታግዷል${bl.length ? ` (${bl.slice(0, 3).map((r) => `${r.platform || "TikTok"} ${r.rule_id}`).join(", ")})` : ""}`}</span></div>;
          })}
        </div>
      </div>
    </div>
  );
}
