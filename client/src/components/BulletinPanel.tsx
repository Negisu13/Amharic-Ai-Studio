// Multi-story news bulletin: several stories in one video, every story with its own headline + evidence photos.
import { useRef, useState } from "react";
import { type ProjectData, type Bulletin, type EvItem, postJSON, media } from "@/lib/studio";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Loader2, Upload, Trash2, Plus, Newspaper } from "lucide-react";

type Up = (p: Partial<ProjectData>) => void;
const MAX_STORIES = 5, MAX_PHOTOS = 3;
const blank = (): Bulletin["stories"][number] => ({ title: "", evidence: [] });

export function BulletinPanel({ data, up, uploadFile, onGenerate, busy }: { data: ProjectData; up: Up; uploadFile: (f: File) => Promise<any>; onGenerate: () => void; busy: boolean }) {
  const b = data.bulletin;
  const [working, setWorking] = useState<string | null>(null);
  const inp = useRef<HTMLInputElement>(null);
  const target = useRef(0);
  const latest = useRef(b); latest.current = b;
  const setStories = (stories: Bulletin["stories"]) => up({ bulletin: { ...(latest.current || { stories: [] }), stories } });
  const patchStory = (i: number, p: Partial<Bulletin["stories"][number]>) => setStories((latest.current?.stories || []).map((s, j) => (j === i ? { ...s, ...p } : s)));
  const toggle = (on: boolean) => {
    if (on) up({ bulletin: { stories: [blank(), blank()], secondsEach: 20 }, studio: data.studio === "solo" ? "news" : data.studio });
    else up({ bulletin: undefined, script: data.script ? { ...data.script, stories: undefined } : data.script, segments: data.segments.map(({ story, ...r }) => r) });
  };
  const describe = async (si: number, url: string, note = "") => {
    setWorking(url);
    try {
      const r = await postJSON<{ desc: string; caution?: string }>("/api/evidence-describe", { url, note });
      const st = latest.current?.stories[si];
      if (st) patchStory(si, { evidence: st.evidence.map((e) => (e.url === url ? { ...e, desc: r.desc, caution: r.caution } : e)) });
    } catch {} finally { setWorking(null); }
  };
  const add = async (si: number, files: FileList | null) => {
    if (!files) return;
    const room = Math.max(0, MAX_PHOTOS - (latest.current?.stories[si]?.evidence.length || 0));
    for (const f of Array.from(files).filter((x) => x.type.startsWith("image/")).slice(0, room)) {
      setWorking("upload" + si);
      try {
        const r = await uploadFile(f);
        const st = latest.current?.stories[si];
        if (st) patchStory(si, { evidence: [...st.evidence, { url: r.url } as EvItem] });
        describe(si, r.url);
      } catch {}
    }
    setWorking((w) => (w === "upload" + si ? null : w));
  };
  const ready = !!b && b.stories.filter((s) => s.title.trim()).length >= 2;
  return (
    <div className="space-y-3 rounded-lg border border-border p-3" data-testid="panel-bulletin">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-sm font-medium"><Newspaper className="h-4 w-4" /> የዜና ቡለቲን (ከአንድ ዜና በላይ)</div>
          <div className="text-xs text-muted-foreground">በአንድ ቪዲዮ ውስጥ 2-5 ዜናዎች፤ እያንዳንዱ የራሱ ርዕስና የራሱ የማስረጃ ፎቶ አለው፤ በመካከላቸው እንደ ቴሌቪዥን ጣቢያ የሽግግር ግራፊክ ይገባል።</div>
        </div>
        <Switch checked={!!b} onCheckedChange={toggle} data-testid="switch-bulletin" />
      </div>
      {b && (
        <div className="space-y-3">
          <input ref={inp} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { add(target.current, e.target.files); e.target.value = ""; }} data-testid="input-bulletin-photo" />
          {b.stories.map((s, i) => (
            <div key={i} className="space-y-2 rounded-md border border-border p-2" data-testid={`row-story-${i}`}>
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-primary text-sm font-bold text-primary-foreground">{i + 1}</span>
                <Input value={s.title} placeholder="የዜናው ርዕስ ወይም ጉዳይ" onChange={(e) => patchStory(i, { title: e.target.value })} data-testid={`input-story-title-${i}`} />
                <Button size="icon" variant="ghost" aria-label="ዜናውን አስወግድ" disabled={b.stories.length <= 2} onClick={() => setStories(b.stories.filter((_, j) => j !== i))} data-testid={`button-story-remove-${i}`}><Trash2 className="h-4 w-4" /></Button>
              </div>
              <Input value={s.note || ""} placeholder="ተጨማሪ መረጃ (አማራጭ)፦ ምንጭ፣ ቁጥሮች፣ ማስታወሻ" onChange={(e) => patchStory(i, { note: e.target.value })} className="h-8 text-xs" data-testid={`input-story-note-${i}`} />
              <div className="flex flex-wrap items-center gap-2">
                {s.evidence.map((e, k) => (
                  <div key={e.url} className="relative">
                    <img src={media(e.url)} alt={`ማስረጃ ${k + 1}`} className="h-16 w-16 rounded bg-black object-contain" />
                    {working === e.url && <Loader2 className="absolute inset-0 m-auto h-4 w-4 animate-spin text-white" />}
                    <button type="button" aria-label="ፎቶውን አስወግድ" className="absolute -right-1 -top-1 rounded-full bg-destructive px-1 text-[10px] text-white" onClick={() => patchStory(i, { evidence: s.evidence.filter((_, j) => j !== k) })}>×</button>
                  </div>
                ))}
                {s.evidence.length < MAX_PHOTOS && (
                  <Button size="sm" variant="secondary" onClick={() => { target.current = i; inp.current?.click(); }} disabled={working === "upload" + i} data-testid={`button-story-photo-${i}`}>
                    {working === "upload" + i ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} ፎቶ
                  </Button>
                )}
              </div>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={b.stories.length >= MAX_STORIES} onClick={() => setStories([...b.stories, blank()])} data-testid="button-story-add"><Plus className="h-4 w-4" /> ዜና ጨምር</Button>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">በአንድ ዜና ሰከንድ
              <Input type="number" min={10} max={45} className="h-8 w-16" value={b.secondsEach ?? 20} onChange={(e) => up({ bulletin: { ...b, secondsEach: Math.min(45, Math.max(10, Number(e.target.value) || 20)) } })} data-testid="input-story-seconds" />
            </label>
          </div>
          <Button onClick={onGenerate} disabled={busy || !ready} data-testid="button-bulletin-generate">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Newspaper className="h-4 w-4" />} የቡለቲን ስክሪፕት ፍጠር</Button>
          {!ready && <p className="text-xs text-muted-foreground">ቢያንስ ለሁለት ዜናዎች ርዕስ ጻፍ።</p>}
        </div>
      )}
    </div>
  );
}
