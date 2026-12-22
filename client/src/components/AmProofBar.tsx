// Amharic page ONLY — "Source Proof & Archive" bar under the export button. Everything is built in the browser.
import { useState } from "react";
import { Check, Copy, FileText, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { buildAmProof, copyAmProof, downloadAmProof, amProofFilename, type AmProofInput } from "@/lib/amProof";
import type { ProjectData } from "@/lib/studio";
import { scriptText } from "@/lib/studio";

export function AmProofBar({ data, exported }: { data: ProjectData; exported: boolean }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const ns = data.newsSource || null;
  const input = (): AmProofInput => ({
    title: ns?.titleAm || ns?.title || data.script?.title || data.topic || "ዜና",
    topic: data.script?.title || data.topic,
    summary: ns?.summary || "",
    primary: ns ? { name: ns.source, badge: ns.badge, url: ns.link, publishedAt: ns.at, ingestedAt: ns.ingestedAt } : null,
    others: (ns?.others || []).map((o) => ({ name: o.source, badge: o.badge, url: o.url, publishedAt: o.publishedAt })),
    script: scriptText(data.script),
    caption: data.check ? `${data.check.caption || ""}\n${(data.check.hashtags || []).join(" ")}`.trim() : "",
    exportedAt: new Date(), exported, brand: "ሚዛን ሚዲያ / Mizan Media",
    readNote: ns?.read ? `${ns.read.full ? "ሙሉ ጽሑፍ" : "አጭር መረጃ ብቻ"} · ${ns.read.pulledWords} ቃላት ከ${ns.read.sources.map((x) => `${x.name} (${x.words})`).join("፣ ")} → ስክሪፕት ${ns.read.scriptWords} ቃላት` : "",
  });
  const copy = async () => {
    const d = buildAmProof(input());
    const ok = await copyAmProof(d.html, d.text);
    if (ok) { setCopied(true); setTimeout(() => setCopied(false), 2500); }
    toast({ title: ok ? "ተቀድቷል ✓ — Google Docs ውስጥ Paste ያድርጉ" : "መቅዳት አልተቻለም", variant: ok ? undefined : "destructive" });
  };
  const download = () => {
    const inp = input(), d = buildAmProof(inp);
    downloadAmProof(d.docx, amProofFilename(inp));
    toast({ title: "ማረጋገጫው ወርዷል" });
  };
  return (
    <div className={`space-y-2 rounded-lg border p-2.5 ${exported ? "border-amber-500/70 bg-amber-500/10 ring-2 ring-amber-400/60" : "border-border bg-secondary/40"}`} data-testid="panel-am-proof">
      <div className="flex items-center gap-1.5 text-xs font-semibold"><ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /> የምንጭ ማረጋገጫና ማህደር (Source Proof &amp; Archive)</div>
      <p className="text-[11px] text-muted-foreground">
        {ns ? <>{ns.badge ? `${ns.badge} · ` : ""}{ns.source}{ns.others?.length ? ` · በ${ns.others.length + 1} ምንጮች የተረጋገጠ` : ""}</> : "ከቀጥታው የዜና ክፍል ያልተመረጠ (የራስ ርዕስ) — ራስዎ ያረጋግጡ"}
        {exported ? " · ቪዲዮው ወጥቷል — አሁን ማረጋገጫውን ያስቀምጡ።" : ""}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Button size="sm" variant={exported ? "default" : "outline"} onClick={copy} data-testid="button-am-proof-copy">{copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied ? "ተቀድቷል ✓" : "Copy for Google Docs"}</Button>
        <Button size="sm" variant="outline" onClick={download} data-testid="button-am-proof-download"><FileText className="h-4 w-4" /> Download Proof (.docx)</Button>
      </div>
    </div>
  );
}
