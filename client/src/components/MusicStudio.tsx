// Stand-alone music producer: compose instrumentals or songs from your own lyrics, listen, download, or use in the current video.
import { useState } from "react";
import { postJSON, media } from "@/lib/studio";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Loader2, Wand2, Download, Check, Music, Clapperboard } from "lucide-react";
import { LyricsVideo, type VideoExport, type LyricTrack } from "@/components/LyricsVideo";

type Track = { url: string; title: string; lyrics: string; at: number };

export function MusicStudio({ open, onOpenChange, onUse, logoUrl, onVideo }: { open: boolean; onOpenChange: (v: boolean) => void; logoUrl?: string; onVideo?: (r: VideoExport) => void; onUse: (t: { url: string; title: string; lyrics: string }) => void }) {
  const { toast } = useToast();
  const [title, setTitle] = useState("");
  const [style, setStyle] = useState("");
  const [lyrics, setLyrics] = useState("");
  const [instrumental, setInstrumental] = useState(false);
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [vt, setVt] = useState<LyricTrack | null>(null);
  const [vOpen, setVOpen] = useState(false);

  async function make() {
    setBusy(true);
    try {
      const r = await postJSON<{ url: string; lyrics?: string }>("/api/music", { style, lyrics, instrumental, full });
      setTracks((t) => [{ url: r.url, title: title.trim() || `ዘፈን ${t.length + 1}`, lyrics: r.lyrics || lyrics, at: Date.now() }, ...t]);
    } catch (e: any) {
      toast({ title: "ስህተት ተከስቷል", description: String(e?.message || e).slice(0, 220), variant: "destructive" });
    } finally { setBusy(false); }
  }

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg" data-testid="dialog-music-studio">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Music className="h-5 w-5 text-primary" /> የሙዚቃ ማምረቻ</DialogTitle>
          <DialogDescription>ግጥም ሰጥተህ የራስህን ዘፈን፣ ወይም ሙዚቃ ብቻ (instrumental) አምርት። ከቪዲዮ ነጻ ሆኖ ይሰራል፤ ሲጨርስ አውርድ ወይም በአሁኑ ቪዲዮ ተጠቀም።</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="የዘፈኑ ስም (አማራጭ)" data-testid="input-song-title" />
          <Input value={style} onChange={(e) => setStyle(e.target.value)} placeholder="ዘይቤ፦ ለምሳሌ ዘመናዊ ፖፕ፣ ኢትዮ-ጃዝ፣ የዜና መክፈቻ ምት" data-testid="input-song-style" />
          <label className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">ሙዚቃ ብቻ፣ ያለ ድምጽ (ዘፈን አይዘፈንም) <Switch checked={instrumental} onCheckedChange={setInstrumental} data-testid="switch-song-instrumental" /></label>
          {!instrumental && <Textarea rows={6} value={lyrics} onChange={(e) => setLyrics(e.target.value)} placeholder="ግጥሙን እዚህ ጻፍ (ክፍል በክፍል፣ ለምሳሌ ማዕከለ-ቃል/ዝማሬ)" data-testid="input-song-lyrics" />}
          <label className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">ሙሉ ዘፈን (ረጅም፣ ውድ) <Switch checked={full} onCheckedChange={setFull} data-testid="switch-song-full" /></label>
          <Button onClick={make} disabled={busy || (!instrumental && !lyrics.trim())} className="w-full" data-testid="button-make-song">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />} {busy ? "እየተመረተ ነው (እስከ 1–2 ደቂቃ)..." : "ዘፈኑን አምርት"}
          </Button>
          <p className="text-xs text-muted-foreground">በGemini Lyria የሚከፈልበት ኮታ ይጠቀማል። በአማርኛ ግጥም የድምጽ ጥራት ዋስትና የለውም፤ መጀመሪያ ያዳምጡ። ፋይሎቹ ከ24 ሰዓት በኋላ ከሰርቨሩ ይጸዳሉ፤ ለማቆየት አውርዱ።</p>
        </div>
        {tracks.length > 0 && (
          <div className="space-y-3 border-t border-border pt-3" data-testid="list-songs">
            {tracks.map((t) => (
              <div key={t.at} className="space-y-1.5 rounded-lg border border-border p-2.5">
                <div className="text-sm font-medium">{t.title}</div>
                <audio controls src={media(t.url)} className="h-9 w-full" />
                {t.lyrics && <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">ግጥም</summary><pre className="whitespace-pre-wrap font-sans">{t.lyrics}</pre></details>}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" asChild><a href={media(t.url)} download={`${t.title}.${t.url.split(".").pop()}`} data-testid="link-download-song"><Download className="h-4 w-4" /> አውርድ</a></Button>
                  <Button size="sm" variant="secondary" onClick={() => { setVt({ url: t.url, title: t.title, lyrics: t.lyrics }); setVOpen(true); }} data-testid="button-make-lyrics-video"><Clapperboard className="h-4 w-4" /> የሙዚቃ ቪዲዮ ስራ</Button>
                  <Button size="sm" onClick={() => { onUse({ url: t.url, title: t.title, lyrics: t.lyrics }); toast({ title: "ሙዚቃው ወደ ቪዲዮው ተጨምሯል" }); onOpenChange(false); }} data-testid="button-use-song"><Check className="h-4 w-4" /> በአሁኑ ቪዲዮ ተጠቀም</Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
    <LyricsVideo open={vOpen} onOpenChange={setVOpen} track={vt} logoUrl={logoUrl} onExported={(r) => { setVOpen(false); onOpenChange(false); onVideo?.(r); }} />
    </>
  );
}
