// Own music: upload a track, or let AI compose an instrumental bed / a song from your lyrics (Lyria).
import { useRef, useState } from "react";
import { type ProjectData, postJSON, media } from "@/lib/studio";
import { API_BASE } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Upload, Wand2, Trash2, Music } from "lucide-react";

type Up = (p: Partial<ProjectData>) => void;

async function uploadAudio(file: File): Promise<{ url: string }> {
  const ext = (file.name.split(".").pop() || "mp3").toLowerCase();
  const r = await fetch(`${API_BASE}/api/upload?ext=${encodeURIComponent(ext)}`, { method: "POST", headers: { "Content-Type": file.type || "audio/mpeg" }, body: file });
  if (!r.ok) { let m = r.statusText; try { m = (await r.json()).message; } catch {} throw new Error(m); }
  return r.json();
}

export function MusicPanel({ data, up }: { data: ProjectData; up: Up }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState("");
  const [style, setStyle] = useState("");
  const [lyrics, setLyrics] = useState(data.music?.lyrics || "");
  const [instrumental, setInstrumental] = useState(true);
  const [full, setFull] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const m = data.music;
  const setMusic = (p: Partial<NonNullable<ProjectData["music"]>>) => up({ music: { volume: 0.3, duck: true, ...(m || {}), style: "custom", ...p } as any });
  const fail = (e: any) => toast({ title: "ስህተት ተከስቷል", description: String(e?.message || e).slice(0, 220), variant: "destructive" });

  async function onFile(f: File) {
    setBusy("upload");
    try { const r = await uploadAudio(f); setMusic({ url: r.url, name: f.name, lyrics: "" }); } catch (e) { fail(e); } finally { setBusy(""); }
  }
  async function compose() {
    setBusy("compose");
    try {
      const r = await postJSON<{ url: string; lyrics?: string }>("/api/music", { style, lyrics, instrumental, full });
      setMusic({ url: r.url, name: "AI ሙዚቃ", lyrics: r.lyrics || (instrumental ? "" : lyrics) });
      toast({ title: "ሙዚቃው ተፈጥሯል", description: "ከታች ያዳምጡ፤ በቅድመ-እይታ ውስጥም ይጫወታል።" });
    } catch (e) { fail(e); } finally { setBusy(""); }
  }

  return (
    <div className="space-y-3 rounded-lg border border-border p-3 sm:col-span-3" data-testid="panel-own-music">
      <div className="flex items-center gap-2 text-sm font-medium"><Music className="h-4 w-4 text-primary" /> የራስህ ሙዚቃ (ከቅጂ መብት ነጻ)</div>
      <div className="flex flex-wrap items-center gap-2">
        <input ref={file} type="file" accept="audio/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} data-testid="input-music-file" />
        <Button size="sm" variant="secondary" onClick={() => file.current?.click()} disabled={!!busy} data-testid="button-upload-music">
          {busy === "upload" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} የራስህን ሙዚቃ ጫን (mp3/wav)
        </Button>
        {m?.url && <Button size="sm" variant="ghost" onClick={() => up({ music: { ...(m as any), style: "none", url: "", name: "", lyrics: "" } })} data-testid="button-remove-music"><Trash2 className="h-4 w-4" /> አስወግድ</Button>}
      </div>
      {m?.url && (
        <div className="space-y-1">
          <div className="text-xs text-muted-foreground">{m.name || "ሙዚቃ"} — ይደጋገማል፤ ድምጽ ሲኖር ይቀንሳል።</div>
          <audio controls src={media(m.url)} className="h-9 w-full" data-testid="audio-own-music" />
        </div>
      )}
      <div className="space-y-2 border-t border-border pt-3">
        <Label className="text-sm">በAI ሙዚቃ ፍጠር</Label>
        <Input value={style} onChange={(e) => setStyle(e.target.value)} placeholder="ዘይቤ፦ ለምሳሌ ዘመናዊ የዜና ምት፣ ከኢትዮጵያ ጣዕም ጋር" data-testid="input-music-style" />
        <label className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">የድምጽ (ዘፈን) ሳይኖር፣ ሙዚቃ ብቻ <Switch checked={instrumental} onCheckedChange={setInstrumental} data-testid="switch-music-instrumental" /></label>
        {!instrumental && <Textarea rows={4} value={lyrics} onChange={(e) => setLyrics(e.target.value)} placeholder="ግጥሞቹን እዚህ ጻፍ — AI በግጥሙ ዘፈን ይሠራል" data-testid="input-music-lyrics" />}
        <label className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">ሙሉ ዘፈን (ረጅም፣ ዋጋው ከፍ ይላል) <Switch checked={full} onCheckedChange={setFull} data-testid="switch-music-full" /></label>
        <Button size="sm" onClick={compose} disabled={!!busy || (!instrumental && !lyrics.trim())} data-testid="button-compose-music">
          {busy === "compose" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />} ሙዚቃ አመንጭ
        </Button>
        <p className="text-xs text-muted-foreground">የ30 ሰከንድ ቅንጭብ ነባሪ ነው፤ ይደጋገማል። AI ሙዚቃ የሚከፈልበት የGemini (Lyria) ኮታ ይጠቀማል። በአማርኛ ግጥም የድምጽ ጥራት ዋስትና የለውም፤ መጀመሪያ ያዳምጡ።</p>
      </div>
    </div>
  );
}
