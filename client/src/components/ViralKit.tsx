// Growth kit (ቫይራል መሳሪያዎች): hook variants, "you decide" poll, series plan, one-topic-to-many content pack.
import { useState } from "react";
import { postJSON } from "@/lib/studio";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Loader2, Flame, Copy, Check } from "lucide-react";

type Kind = "hooks" | "poll" | "series" | "repurpose";
const KINDS: { id: Kind; am: string; hint: string }[] = [
  { id: "hooks", am: "3 መክፈቻዎች", hint: "ምርጡን የመጀመሪያ 2 ሰከንድ ምረጥ" },
  { id: "poll", am: "አንተ ትወስን ድምጽ", hint: "ኮሜንት የሚጨምር ጥያቄ A/B" },
  { id: "series", am: "ተከታታይ ክፍሎች", hint: "5 ክፍል እና አጓጊ መጨረሻ" },
  { id: "repurpose", am: "1 ርዕስ ወደ ብዙ", hint: "1 ረጅም + 3 አጫጭር + ታጎች" },
];

export function ViralKit({ open, onOpenChange, topic, onCaption }: { open: boolean; onOpenChange: (v: boolean) => void; topic: string; onCaption: (text: string) => void }) {
  const { toast } = useToast();
  const [t, setT] = useState("");
  const [kind, setKind] = useState<Kind>("hooks");
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<any>(null);
  const [copied, setCopied] = useState("");
  const subject = t.trim() || topic;

  const run = async () => {
    if (!subject) return toast({ title: "ርዕስ ጻፍ", variant: "destructive" });
    setBusy(true); setOut(null);
    try { setOut(await postJSON("/api/viral", { topic: subject, kind })); }
    catch (e: any) { toast({ title: "አልተሳካም", description: String(e?.message || e).slice(0, 200), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const copy = async (s: string, k: string) => { try { await navigator.clipboard.writeText(s); setCopied(k); setTimeout(() => setCopied(""), 1500); } catch {} };
  const Row = ({ text, k, cap }: { text: string; k: string; cap?: boolean }) => (
    <div className="flex items-start gap-2 rounded-md border border-border p-2 text-sm">
      <div className="flex-1 whitespace-pre-wrap">{text}</div>
      <div className="flex shrink-0 flex-col gap-1">
        <Button size="sm" variant="ghost" onClick={() => copy(text, k)}>{copied === k ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}</Button>
        {cap && <Button size="sm" variant="secondary" onClick={() => { onCaption(text); toast({ title: "ወደ መግለጫው ተጨምሯል" }); }}>መግለጫ</Button>}
      </div>
    </div>
  );
  const o = out;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg" data-testid="dialog-viral-kit">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Flame className="h-5 w-5 text-primary" /> የእድገት መሳሪያዎች</DialogTitle>
          <DialogDescription>ተመልካችን የሚይዙ መክፈቻዎች፣ ድምጽ መስጫ፣ ተከታታይ እና ከአንድ ርዕስ ብዙ ይዘት። እውነተኛ እና ጉዳት የሌለው ይዘት ብቻ።</DialogDescription>
        </DialogHeader>
        <Input value={t} onChange={(e) => setT(e.target.value)} placeholder={topic ? `ርዕስ (ባዶ ከሆነ: ${topic.slice(0, 40)})` : "ርዕስ ጻፍ"} data-testid="input-viral-topic" />
        <div className="grid grid-cols-2 gap-2">
          {KINDS.map((k) => (
            <button key={k.id} type="button" onClick={() => setKind(k.id)} className={`rounded-lg border p-2 text-left text-sm ${kind === k.id ? "border-primary bg-primary/10" : "border-border"}`} data-testid={`viral-${k.id}`}>
              <div className="font-medium">{k.am}</div><div className="text-[11px] text-muted-foreground">{k.hint}</div>
            </button>
          ))}
        </div>
        <Button onClick={run} disabled={busy} data-testid="button-viral-run">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Flame className="h-4 w-4" />} አመንጭ</Button>
        {o && kind === "hooks" && <div className="space-y-2">{(o.items || []).map((i: any, n: number) => <Row key={n} k={`h${n}`} text={`${i.am}\n${i.en}`} />)}</div>}
        {o && kind === "poll" && (
          <div className="space-y-2">
            <Row k="pq" text={`${o.question?.am}\n${o.question?.en}`} />
            <Row k="pa" text={`A: ${o.a?.am} / ${o.a?.en}`} /><Row k="pb" text={`B: ${o.b?.am} / ${o.b?.en}`} />
            <Row k="pc" cap text={`${o.question?.am}\nA: ${o.a?.am}  |  B: ${o.b?.am}\n${o.cta?.am}\n${o.cta?.en}`} />
          </div>
        )}
        {o && kind === "series" && (
          <div className="space-y-2"><Row k="sn" text={`${o.name?.am} · ${o.name?.en}`} />{(o.episodes || []).map((e: any, n: number) => <Row key={n} k={`e${n}`} text={`ክፍል ${e.n}: ${e.title}\n${e.teaser}`} />)}</div>
        )}
        {o && kind === "repurpose" && (
          <div className="space-y-2">
            <Row k="lt" text={`${o.long?.title}\n• ${(o.long?.points || []).join("\n• ")}`} />
            {(o.shorts || []).map((s: any, n: number) => <Row key={n} k={`s${n}`} cap text={`${s.title}\n${s.idea}\n${s.caption}`} />)}
            <Row k="ht" cap text={(o.hashtags || []).join(" ")} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
