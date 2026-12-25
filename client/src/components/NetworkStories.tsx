// "ሚዛን ኔትወርክ" tab — verified, published stories from Mizan Network, ready to hand to the Amharic or English page.
// Own module; the other pages are untouched. Handoff = copy (same way Mizan Desk does it), then open the page.
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { setHandoff } from "@/lib/networkHandoff";
import { NetworkVideo } from "@/components/NetworkVideo";

type Fact = { label: string; value: string };
type Story = {
  id: string; ref_no: string; sector: string; title: string; summary: string; language: string;
  region: { am: string; en: string } | null; occurred_at: string | null; submitted_at: string; published_at: string | null;
  verified_by: string | null; facts: { am: Fact[]; en: Fact[] };
  evidence?: { id: string; type: "image" | "video" | "audio"; mime: string; size: number; n: number }[];
};
const ICON = { image: "🖼️", video: "🎬", audio: "🎙️" } as const;
const TYPE_AM = { image: "ፎቶ", video: "ቪዲዮ", audio: "ድምጽ" } as const;
const day = (d: string | null, l: "am" | "en") =>
  d ? new Date(d).toLocaleDateString(l === "am" ? "am-ET" : "en-US", { dateStyle: "medium", timeZone: "Africa/Addis_Ababa" }) : "";

/** Same shape Mizan Desk hands to the pages: tag + title, the story, then a sources block. */
function script(s: Story, l: "am" | "en") {
  const L = l === "am"
    ? { tag: "[ዜና]", h: "ምንጮች", p: "ዋና ምንጭ", net: "ሚዛን ኔትወርክ", pub: "የተዘገበበት", v: "ያረጋገጠው", where: "ቦታ" }
    : { tag: "[NEWS]", h: "Sources", p: "Primary", net: "Mizan Network", pub: "Reported", v: "Verified by", where: "Location" };
  const facts = s.facts[l].map((f) => `${f.label}: ${f.value}`);
  const src = [`${L.p}: ${L.net} — ${s.ref_no}`, `${L.pub}: ${day(s.occurred_at || s.submitted_at, l)}`,
    s.region ? `${L.where}: ${s.region[l]}` : "", s.verified_by ? `${L.v}: ${s.verified_by} (${L.net})` : ""].filter(Boolean);
  return [`${L.tag} ${s.title}`, "", s.summary, ...(facts.length ? ["", ...facts] : []), "", "————————", `${L.h}:`, ...src].join("\n").trim();
}

export default function NetworkStories({ onGo }: { onGo: (page: "en") => void }) {
  const { toast } = useToast();
  const [data, setData] = useState<{ stories?: Story[]; message?: string; setup?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [off, setOff] = useState<Record<string, boolean>>({});   // evidence the editor unticked
  const [going, setGoing] = useState("");
  const [open, setOpen] = useState("");   // story whose video panel is open
  const load = async (fresh = false) => {
    setBusy(true);
    try { const r = await fetch(`/api/network/stories${fresh ? "?fresh=1" : ""}`); setData(await r.json()); }
    catch { setData({ message: "ሚዛን ኔትወርክ አሁን አልመለሰም።" }); }
    setBusy(false);
  };
  useEffect(() => { void load(); }, []);

  // One tap: text + chosen evidence go straight into the page (no copy/paste). Audio has no slot on the English page.
  async function hand(s: Story, l: "am" | "en") {
    const picks = (s.evidence || []).filter((e) => !off[e.id] && (l === "am" || e.type !== "audio"));
    setGoing(`${s.id}:${l}`);
    const files: File[] = [];
    try {
      for (const e of picks) {
        const r = await fetch(`/api/network/evidence/${e.id}`);
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || "ፋይሉን ማምጣት አልተቻለም።");
        const blob = await r.blob(), ext = (blob.type.split("/")[1] || "bin").replace("mpeg", "mp3");
        files.push(new File([blob], `${s.ref_no}-${e.n}.${ext}`, { type: blob.type }));
      }
    } catch (err: any) {
      setGoing("");
      toast({ title: "ፋይሎቹን ማምጣት አልተቻለም", description: err.message, variant: "destructive" });
      return;
    }
    setGoing("");
    const target = "en" as const;
    setHandoff({ page: target, text: script(s, l), files, ref: s.ref_no });
    onGo(target);
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <div className="mb-1 flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold">ሚዛን ኔትወርክ · <span className="text-base font-normal text-muted-foreground">Mizan Network</span></h1>
        <div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => load(true)} disabled={busy} data-testid="button-network-refresh">{busy ? "…" : "↻ አድስ"}</Button></div>
      </div>
      <p className="mb-5 text-sm text-muted-foreground">በሚዛን ኔትወርክ የተረጋገጡና የታተሙ ዘገባዎች። አንዱን ይምረጡ — በአንድ ንክኪ ጽሑፉና ማስረጃዎቹ በገጹ ውስጥ በየቦታቸው ይገባሉ። ሚስጥራዊ ዘገባዎችና የአቅራቢዎች ማንነት እዚህ አይመጡም። «🎬 ቪዲዮ ሥራ» ሲጫኑ ቪዲዮው እዚሁ ይሠራል — ዜና አቅራቢው ሙሉውን ዜና ያነባል፤ ምልክት ያደረጉባቸው ቪዲዮና ፎቶዎች በቦታቸው ይገባሉ።</p>
      {!data ? <p className="text-sm text-muted-foreground">Loading…</p>
        : data.setup ? (
          <div className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-4 text-sm">
            <b>ግንኙነቱ ገና አልተዘጋጀም።</b> {data.message}
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>network.mmizanmedia.com → መገለጫ → «የቪዲዮ ስቱዲዮ ግንኙነት ቁልፍ» → ገልብጥ</li>
              <li>Railway → የስቱዲዮው service → Variables → New Variable → ስም፦ <code>MIZAN_NETWORK_KEY</code> → ቁልፉን ይለጥፉ → Deploy</li>
            </ol>
          </div>)
        : !data.stories ? <p className="text-sm text-destructive">{data.message}</p>
        : data.stories.length === 0 ? <p className="rounded-xl border p-4 text-sm text-muted-foreground">እስካሁን የታተመ ዘገባ የለም።</p>
        : (
          <ul className="space-y-3">
            {data.stories.map((s) => (
              <li key={s.id} className="rounded-xl border border-border p-4" data-testid={`card-network-${s.ref_no}`}>
                <div className="text-xs text-muted-foreground">{s.ref_no} · {day(s.published_at || s.submitted_at, "am")}{s.region ? ` · ${s.region.am}` : ""}{s.verified_by ? ` · ✓ ${s.verified_by}` : ""}</div>
                <h2 className="mt-1 font-semibold">{s.title}</h2>
                <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{s.summary}</p>
                {s.facts.am.length > 0 && <p className="mt-1 text-xs text-muted-foreground">{s.facts.am.map((f) => `${f.label}: ${f.value}`).join(" · ")}</p>}
                {!!s.evidence?.length && (
                  <div className="mt-2 rounded-lg bg-secondary/50 p-2">
                    <div className="flex flex-wrap gap-2">
                      {s.evidence.map((e) => (
                        <label key={e.id} className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-xs">
                          <input type="checkbox" checked={!off[e.id]} onChange={() => setOff({ ...off, [e.id]: !off[e.id] })} data-testid={`check-network-ev-${e.n}`} />
                          {ICON[e.type]} {TYPE_AM[e.type]} {e.n} · {e.size >= 1048576 ? `${(e.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(e.size / 1024))} KB`}
                        </label>
                      ))}
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">⚠ ምልክት ያደረጉባቸው ፋይሎች በቪዲዮው ውስጥ በይፋ ይታያሉ — ምንጩን (ፊት፣ ስም፣ ቦታ) እንደማያጋልጡ ያረጋግጡ። የውስጥ መረጃቸው (GPS፣ መሣሪያ፣ ቀን) ራሱ ይወገዳል።</p>
                  </div>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  
                  <Button size="sm" onClick={() => setOpen(open === s.id ? "" : s.id)} data-testid={`button-network-video-${s.ref_no}`}>🎬 ቪዲዮ ሥራ (ዜና አቅራቢ ያንብብ)</Button>
                  <Button size="sm" variant="outline" disabled={!!going} onClick={() => hand(s, "en")} data-testid={`button-network-en-${s.ref_no}`}>{going === `${s.id}:en` ? "⏳ …" : "🌍 For English Page"}</Button>
                </div>
                {open === s.id && <NetworkVideo s={s} picks={(s.evidence || []).filter((e) => !off[e.id])} />}
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
