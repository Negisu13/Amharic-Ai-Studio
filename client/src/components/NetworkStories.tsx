// "ሚዛን ኔትወርክ" tab — verified, published stories from Mizan Network, ready to hand to the Amharic or English page.
// Own module; the other pages are untouched. Handoff = copy (same way Mizan Desk does it), then open the page.
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";

type Fact = { label: string; value: string };
type Story = {
  id: string; ref_no: string; sector: string; title: string; summary: string; language: string;
  region: { am: string; en: string } | null; occurred_at: string | null; submitted_at: string; published_at: string | null;
  verified_by: string | null; facts: { am: Fact[]; en: Fact[] };
};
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

export default function NetworkStories({ onGo }: { onGo: (page: "am" | "en") => void }) {
  const { toast } = useToast();
  const [data, setData] = useState<{ stories?: Story[]; message?: string; setup?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async (fresh = false) => {
    setBusy(true);
    try { const r = await fetch(`/api/network/stories${fresh ? "?fresh=1" : ""}`); setData(await r.json()); }
    catch { setData({ message: "ሚዛን ኔትወርክ አሁን አልመለሰም።" }); }
    setBusy(false);
  };
  useEffect(() => { void load(); }, []);

  async function hand(s: Story, l: "am" | "en") {
    const txt = script(s, l);
    try { await navigator.clipboard.writeText(txt); } catch { window.prompt("Copy:", txt); return; }
    toast({ title: l === "am" ? "ኮፒ ተደርጓል ✅" : "Copied ✅",
      description: l === "am" ? "የአማርኛ ገጽ ተከፍቷል — ስክሪፕቱን በሳጥኑ ውስጥ ለጥፈው (paste)።" : "English Page opened — paste it into the script box (edit it into English first)." });
    onGo(l);
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <div className="mb-1 flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold">ሚዛን ኔትወርክ · <span className="text-base font-normal text-muted-foreground">Mizan Network</span></h1>
        <Button variant="outline" size="sm" onClick={() => load(true)} disabled={busy} data-testid="button-network-refresh">{busy ? "…" : "↻ አድስ"}</Button>
      </div>
      <p className="mb-5 text-sm text-muted-foreground">በሚዛን ኔትወርክ የተረጋገጡና የታተሙ ዘገባዎች። አንዱን ይምረጡ — ጽሑፉ ይገለበጣል፣ ገጹም ይከፈታል፤ ከዚያ ለጥፈው ቪዲዮ ይሥሩ። ሚስጥራዊ ዘገባዎችና የአቅራቢዎች ማንነት እዚህ አይመጡም።</p>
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
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => hand(s, "am")} data-testid={`button-network-am-${s.ref_no}`}>🇪🇹 ለአማርኛ ገጽ</Button>
                  <Button size="sm" variant="outline" onClick={() => hand(s, "en")} data-testid={`button-network-en-${s.ref_no}`}>🌍 For English Page</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
