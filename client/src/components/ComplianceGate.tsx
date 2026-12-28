// Mizan Heal Patrol panel — the same component on the Amharic Page, the English Page, Mizan Desk, Prank Studio and the
// music/lyrics video. It sends the content to the shared engine (/api/compliance/check): TikTok 22 + YouTube 3 + Facebook 3
// rules plus any promoted policy updates. Only an "allowed" result returns a signed
// token; the export / approve / publish endpoints refuse to run without it, so there is no manual override.
import { useEffect, useMemo, useState } from "react";
import { API_BASE } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Loader2, ShieldCheck, ShieldX, ChevronDown, ChevronUp, Wrench } from "lucide-react";

export type GateModule = "amharic_page" | "english_page" | "mizan_desk" | "prank_music";
export type GatePayload = {
  ref: string; lang: "am" | "en"; title?: string; caption?: string; hashtags?: string[]; hook?: string; script?: string;
  source?: { name?: string; url?: string; at?: string } | null; sources?: { name?: string; url?: string; at?: string }[];
  aigc?: { uses_ai?: boolean; labeled?: boolean }; thumbnail_text?: string; thumbnail_url?: string;
};
type Rule = { rule_id: number; name: string; category: string; platform?: string; status: "PASS" | "FAIL" | "WARN"; reason: string; fix: string; blocking?: boolean };
type Result = { publish_allowed: boolean; rules: Rule[]; checked_at: string; ai_review: string; ai_error?: string; audit_id?: number; token?: string };

export function ComplianceGate({ module, payload, onToken, aiLabeled, onAiLabeled, usesAI = true, autoFix, compact = false }: {
  module: GateModule; payload: GatePayload | null; onToken: (token: string | null) => void;
  aiLabeled?: boolean; onAiLabeled?: (v: boolean) => void; usesAI?: boolean;
  /** optional one-tap fix for rule 14 (puts the source into the title/caption/hook) */
  autoFix?: () => void; compact?: boolean;
}) {
  const am = payload?.lang !== "en";
  const T = (a: string, e: string) => (am ? a : e);
  const [disclosed, setDisclosed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Result | null>(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState(false);
  const key = useMemo(() => JSON.stringify([payload, aiLabeled, disclosed, usesAI]), [payload, aiLabeled, disclosed, usesAI]);
  // any change to the content invalidates the previous result and its token
  useEffect(() => { setRes(null); setErr(""); onToken(null); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run() {
    if (!payload) return;
    setBusy(true); setErr("");
    try {
      const r = await fetch(`${API_BASE}/api/compliance/check`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ module, ...payload, aigc: { uses_ai: usesAI, labeled: !!aiLabeled }, commercial: { disclosed } }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.message || `HTTP ${r.status}`);
      setRes(j); onToken(j.publish_allowed && j.token ? j.token : null);
      if (!j.publish_allowed) setOpen(true);
    } catch (e: any) { setErr(String(e?.message || e)); onToken(null); } finally { setBusy(false); }
  }
  const isAiGap = (r: Rule) => /^(AI ግምገማው አሁን|AI review unavailable)/.test(r.reason);
  const aiGap = (res?.rules || []).filter(isAiGap);
  const bad = (res?.rules || []).filter((r) => r.status !== "PASS" && !isAiGap(r)).sort((a, b) => Number(!!b.blocking) - Number(!!a.blocking));
  const counts = { PASS: 0, WARN: 0, FAIL: 0 } as Record<string, number>;
  (res?.rules || []).forEach((r) => { counts[r.status]++; });
  const r14 = bad.find((r) => r.rule_id === 14);
  const color = (s: string) => (s === "FAIL" ? "text-red-600" : s === "WARN" ? "text-[#9a7414]" : "text-emerald-600");
  return (
    <div className={`rounded-xl border p-3 text-sm ${res ? (res.publish_allowed ? "border-emerald-500/50 bg-emerald-500/5" : "border-red-500/50 bg-red-500/5") : "border-border bg-card"}`} data-testid={`panel-compliance-${module}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold">
          {res?.publish_allowed ? <ShieldCheck className="h-5 w-5 text-emerald-600" /> : res ? <ShieldX className="h-5 w-5 text-red-600" /> : <ShieldCheck className="h-5 w-5 text-muted-foreground" />}
          {T("ሚዛን Heal Patrol — TikTok · YouTube · Facebook", "Mizan Heal Patrol — TikTok · YouTube · Facebook")}
        </div>
        <Button size="sm" variant={res?.publish_allowed ? "secondary" : "default"} onClick={run} disabled={busy || !payload} data-testid={`button-compliance-run-${module}`}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />} {res ? T("እንደገና ፈትሽ", "Re-check") : T("ፍተሻ አስኪድ", "Run check")}
        </Button>
      </div>
      {!compact && (
        <div className="mt-2 grid gap-1.5 text-xs">
          {usesAI && onAiLabeled && <label className="flex items-center gap-2"><Checkbox checked={!!aiLabeled} onCheckedChange={(v) => onAiLabeled(!!v)} data-testid={`check-compliance-aigc-${module}`} /> {T("«AI-generated» መለያ በርቷል (TikTok AIGC፣ YouTube «altered/synthetic»፣ Facebook «AI info»)", "\"AI-generated\" label is ON (TikTok AIGC, YouTube altered/synthetic, Facebook AI info)")}</label>}
          <label className="flex items-center gap-2"><Checkbox checked={disclosed} onCheckedChange={(v) => setDisclosed(!!v)} data-testid={`check-compliance-commercial-${module}`} /> {T("ምርት/ብራንድ/ስፖንሰር ካለ የንግድ ይዘት መግለጫው በርቷል (TikTok · YouTube paid promotion · Facebook branded content)", "If a product/brand/sponsor appears, the paid-promotion disclosure is ON (TikTok · YouTube · Facebook)")}</label>
        </div>
      )}
      {err && <p className="mt-2 text-xs text-red-600">{err}</p>}
      {res && (
        <div className="mt-2 space-y-1.5">
          <div className={`text-xs font-semibold ${res.publish_allowed ? "text-emerald-700" : "text-red-700"}`} data-testid={`text-compliance-result-${module}`}>
            {res.publish_allowed ? T("✅ ሁሉም ሕጎች አልፈዋል — ማተም/Export ተፈቅዷል", "✅ All rules passed — publish/export allowed") : T("⛔ ታግዷል — ማተም/Export ተቆልፏል (ማለፍ አይቻልም)", "⛔ Blocked — publish/export is locked (no override)")}
            {" "}· PASS {counts.PASS} · WARN {counts.WARN} · FAIL {counts.FAIL}{res.audit_id ? ` · #${res.audit_id}` : ""}
          </div>
          {aiGap.length > 0 && <div className="rounded-md border border-red-500/40 bg-background/60 p-2 text-xs" data-testid={`compliance-ai-gap-${module}`}><b className="text-red-600">WARN · {T("AI ግምገማ አልተገኘም", "AI review unavailable")}</b><div>{T(`${aiGap.length} ሕጎች በAI አልተረጋገጡም፤ ስለዚህ ታግዷል (ያለ ማረጋገጫ አይታለፍም)። ጥቂት ቆይተው «እንደገና ፈትሽ»ን ይጫኑ።`, `${aiGap.length} rules could not be verified by the AI layer, so publishing is blocked (nothing passes unverified). Re-check in a moment.`)}</div>{res?.ai_error && <div className="mt-1 font-mono text-[11px] text-muted-foreground" data-testid={`compliance-ai-error-${module}`}>{T("ምክንያት", "Reason")}: {res.ai_error}</div>}</div>}
          {bad.map((r) => (
            <div key={r.rule_id} className="rounded-md border border-border bg-background/60 p-2 text-xs" data-testid={`compliance-rule-${module}-${r.rule_id}`}>
              <b className={color(r.status)}>{r.status}{r.blocking ? T(" · ያግዳል", " · blocks") : T(" · ምክር", " · advisory")} · {r.platform || "TikTok"} {T("ሕግ", "rule")} {r.rule_id} — {r.name}</b>
              <div>{r.reason}</div>{r.fix && <div className="text-muted-foreground">{T("ማስተካከያ፦", "Fix:")} {r.fix}</div>}
            </div>
          ))}
          {r14 && autoFix && <Button size="sm" variant="secondary" onClick={() => autoFix()} data-testid={`button-compliance-fix-${module}`}><Wrench className="h-4 w-4" /> {T("ምንጩን በራስ-ሰር ጨምር", "Add the source automatically")}</Button>}
          <button type="button" className="flex items-center gap-1 text-xs text-primary hover:underline" onClick={() => setOpen(!open)}>{open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />} {T(`ሁሉንም ${res.rules.length} ሕጎች አሳይ`, `Show all ${res.rules.length} rules`)}</button>
          {open && <ul className="grid gap-0.5 text-[11px]">{res.rules.map((r) => <li key={r.rule_id}><span className={`font-semibold ${color(r.status)}`}>{r.status}</span> {r.rule_id}. <span className="text-muted-foreground">[{r.platform || "TikTok"}]</span> {r.name}</li>)}</ul>}
        </div>
      )}
    </div>
  );
}
