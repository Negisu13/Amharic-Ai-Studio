// "ወደ ድረ-ገጽ አትም / Publish to Website" — sends the finished story to the mmizanmedia.com news site as a DRAFT.
// Nothing goes live until an admin approves it on the website's admin page (/site/admin).
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { API_BASE } from "@/lib/queryClient";

export type SiteDraft = { title: string; summary: string; body: string; category: string; lang: "am" | "en"; source_name: string; source_url: string; video_url?: string; origin: string };
const CATS: [string, string][] = [["ethiopia", "ኢትዮጵያ · Ethiopia & Africa"], ["world", "ዓለም · World"], ["us", "አሜሪካ · U.S."], ["politics", "ፖለቲካ · Politics"], ["economy", "ኢኮኖሚ · Business"], ["tech", "ቴክኖሎጂ · Tech & AI"], ["sports", "ስፖርት · Sports"], ["social", "ማኅበራዊ · Health & Society"], ["viral", "ቫይራል እና መዝናኛ · Viral & Entertainment"], ["diaspora", "ዲያስፖራ · Diaspora"], ["news", "ዜና · News"]];

/** studio / page category names → website categories */
export function siteCategory(c?: string) {
  const k = String(c || "").toLowerCase();
  if (/sport/.test(k)) return "sports";
  if (/econ|business|money|market/.test(k)) return "economy";
  if (/polit|leader|official|government/.test(k)) return "politics";
  if (/tech|science/.test(k)) return "tech";
  if (/social|society|culture|health|education/.test(k)) return "social";
  return "news";
}

// the story's own words decide the section (e.g. Eurobond / bank → ኢኮኖሚ), the studio tab is only the fallback
const KEYWORDS: [string, RegExp][] = [
  ["economy", /ኢኮኖሚ|ባንክ|ብር(?![\u1200-\u137F])|ዶላር|ዩሮቦንድ|ቦንድ|ምንዛሬ|ብድር|ዕዳ|እዳ|ኢንቨስትመንት|ገበያ|ዋጋ ግሽበት|ግብር|ታክስ|በጀት|ንግድ|ኤክስፖርት|ወጪ ንግድ|ገቢ|ኩባንያ|ፋይናንስ|አይኤምኤፍ|\b(econom\w*|banks?|banking|bonds?|eurobond|debt|loans?|forex|currency|birr|dollars?|inflation|markets?|stocks?|invest\w*|budget|tax\w*|trade|exports?|imports?|revenue|imf|world bank|financ\w*|business|compan(y|ies)|gdp)\b/gi],
  ["sports", /ስፖርት|እግር ኳስ|ኳስ|ሊግ|ዋንጫ|ማራቶን|ሩጫ|አትሌት|ኦሎምፒክ|ጨዋታ|ክለብ|ቡድኑ|ጎል|\b(sports?|football|soccer|league|cup|marathon|athlet\w*|olympic\w*|match|goal|club|coach|tournament|fifa|caf)\b/gi],
  ["tech", /ቴክኖሎጂ|ዲጂታል|ኢንተርኔት|ቴሌኮም|ሶፍትዌር|ሳይበር|ሳተላይት|ሞባይል|ኤአይ|ሰው ሰራሽ አስተውሎት|\b(tech\w*|digital|internet|telecom\w*|software|cyber\w*|satellite|mobile|AI|artificial intelligence|startups?|app)\b/g],
  ["politics", /ፖለቲካ|ፓርላማ|ምርጫ|ፓርቲ|ሕገ መንግሥት|ህገ መንግስት|ምክር ቤት|ጠቅላይ ሚኒስትር|ፕሬዚዳንት|ዲፕሎማሲ|ስምምነት ተፈራረሙ|ግጭት|ሰላም|\b(politic\w*|parliament|elections?|part(y|ies)|constitution\w*|prime minister|president|diplomac\w*|conflict|peace talks|government)\b/gi],
  ["diaspora", /ዲያስፖራ|በውጭ (?:ሀገር|አገር) የሚኖሩ|ትውልደ ኢትዮጵያውያን|\b(diaspora|ethiopian-americans?|expatriates?|abroad)\b/gi],
  ["viral", /ሙዚቃ|ዘፈን|ድምፃዊ|ዘፋኝ|ፊልም|ተዋናይ|ኮሜዲ|መዝናኛ|ፌስቲቫል|ኮንሰርት|ቫይራል|ቲክቶክ|\b(music|singer|songs?|albums?|film|movie|actor|actress|celebrit\w*|entertainment|festival|concert|viral|tiktok|comedy)\b/gi],
  ["social", /ጤና|ሆስፒታል|ትምህርት|ተማሪ|ዩኒቨርሲቲ|ማኅበራዊ|ማህበራዊ|ሰብዓዊ|ስደተኛ|ረሃብ|ድርቅ|በሽታ|ክትባት|\b(health|hospital|education|schools?|students?|universit\w*|humanitarian|refugees?|famine|drought|disease|vaccin\w*|society)\b/gi],
];
export function guessCategory(text: string, fallback: string) {
  const scores = KEYWORDS.map(([k, rx]) => [k, (text.match(rx) || []).length] as [string, number]).sort((a, b) => b[1] - a[1]);
  return scores[0][1] >= 2 ? scores[0][0] : fallback;
}

async function fitJpeg(file: Blob, max = 1600): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const s = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement("canvas"); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("photo"))), "image/jpeg", 0.85));
  } finally { URL.revokeObjectURL(url); }
}

/** branded 16:9 studio card (logo + headline) used when there is no photo — also becomes the link preview image */
async function studioCard(title: string, category: string): Promise<Blob> {
  const W = 1200, H = 675, c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d")!;
  const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, "#071426"); g.addColorStop(1, "#0E223D"); x.fillStyle = g; x.fillRect(0, 0, W, H);
  x.strokeStyle = "rgba(34,184,207,.55)"; x.lineWidth = 3; x.strokeRect(24, 24, W - 48, H - 48);
  x.fillStyle = "#D4AF37"; x.fillRect(24, H - 92, W - 48, 6);
  await (document as any).fonts?.load('800 60px "Noto Sans Ethiopic"', "ሀለ").catch(() => {});
  const logo = await new Promise<HTMLImageElement | null>((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = `${API_BASE}/site/static/logo.png`; });
  if (logo) x.drawImage(logo, 60, 56, 120, 120);
  x.fillStyle = "#D4AF37"; x.font = '800 44px "Noto Sans Ethiopic", sans-serif'; x.fillText("ሚዛን ሚዲያ", 200, 112);
  x.fillStyle = "#22B8CF"; x.font = '700 24px "Noto Sans Ethiopic", sans-serif'; x.fillText(`MIZAN MEDIA · ${CATS.find((k) => k[0] === category)?.[1] || ""}`, 200, 152);
  // headline, wrapped
  x.fillStyle = "#EEF2F8"; let size = 62; const words = title.split(/\s+/); let lines: string[] = [];
  for (; size >= 38; size -= 4) {
    x.font = `800 ${size}px "Noto Sans Ethiopic", sans-serif`; lines = []; let cur = "";
    for (const w of words) { const t = cur ? cur + " " + w : w; if (x.measureText(t).width > W - 140 && cur) { lines.push(cur); cur = w; } else cur = t; }
    if (cur) lines.push(cur); if (lines.length * size * 1.3 <= H - 330) break;
  }
  lines.slice(0, 5).forEach((l, i) => x.fillText(l, 70, 250 + i * size * 1.3));
  x.fillStyle = "#F2C94C"; x.font = '700 24px "Noto Sans Ethiopic", sans-serif'; x.fillText("mmizanmedia.com", 60, H - 46);
  return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("card"))), "image/jpeg", 0.9));
}

async function post(path: string, body: BodyInit, type: string) {
  const r = await fetch(`${API_BASE}${path}`, { method: "POST", headers: { "Content-Type": type }, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || `HTTP ${r.status}`);
  return j;
}

export function PublishToSite({ make, label = "ወደ ድረ-ገጽ አትም", disabled }: { make: () => SiteDraft | null; label?: string; disabled?: boolean }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [f, setF] = useState<SiteDraft>({ title: "", summary: "", body: "", category: "news", lang: "am", source_name: "", source_url: "", video_url: "", origin: "studio" });
  const [tk, setTk] = useState(""), [why, setWhy] = useState("");
  const [photo, setPhoto] = useState<File | null>(null), [card, setCard] = useState(true), [done, setDone] = useState<number | null>(null);
  const en = f.lang === "en";
  useEffect(() => { if (open) { const d = make(); if (d) setF({ video_url: "", ...d, category: guessCategory(`${d.title}\n${d.title}\n${d.summary}\n${d.body}`, d.category) }); setTk(""); setWhy(""); setPhoto(null); setCard(true); setDone(null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const up = (p: Partial<SiteDraft>) => setF((x) => ({ ...x, ...p }));
  async function send() {
    if (f.title.trim().length < 4) { toast({ title: en ? "A title is needed" : "ርዕስ ያስፈልጋል", variant: "destructive" }); return; }
    setBusy(true);
    try {
      let image_id: number | null = null;
      if (photo) image_id = (await post("/api/site/image", await fitJpeg(photo), "image/jpeg")).id;
      else if (card) image_id = (await post("/api/site/image", await studioCard(f.title.trim(), f.category), "image/jpeg")).id;
      const r = await post("/api/site/draft", JSON.stringify({ ...f, image_id, studio_card: !photo, extras: { takeaways: tk.split(/\n+/).map((s) => s.trim()).filter(Boolean).slice(0, 3), why: why.trim() } }), "application/json");
      setDone(r.id);
      toast({ title: en ? `Draft #${r.id} sent to the website` : `ረቂቅ #${r.id} ወደ ድረ-ገጹ ተልኳል`, description: en ? "It goes live only after an admin publishes it." : "አድሚን ካጸደቀው በኋላ ብቻ ይታተማል።" });
    } catch (e: any) { toast({ title: en ? "Could not send" : "መላክ አልተቻለም", description: e.message, variant: "destructive" }); }
    finally { setBusy(false); }
  }
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} disabled={disabled} data-testid="button-publish-site">🌐 {label}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{en ? "Publish to Website (mmizanmedia.com)" : "ወደ ድረ-ገጽ አትም (mmizanmedia.com)"}</DialogTitle>
            <DialogDescription>{en ? "This sends a draft. Nothing appears on the website until an admin publishes it." : "ይህ ረቂቅ ይልካል። አድሚን እስኪያጸድቀው ድረስ በድረ-ገጹ ላይ ምንም አይታይም።"}</DialogDescription>
          </DialogHeader>
          {done ? (
            <div className="space-y-3 text-sm" data-testid="text-publish-done">
              <p>✅ {en ? `Draft #${done} is waiting for approval.` : `ረቂቅ #${done} ለማጽደቅ እየጠበቀ ነው።`}</p>
              <a className="text-primary underline" href={`${API_BASE}/site/admin`} target="_blank" rel="noopener noreferrer">{en ? "Open the website admin page ↗" : "የድረ-ገጹን አድሚን ገጽ ክፈት ↗"}</a>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1.5"><Label>{en ? "Title" : "ርዕስ"}</Label><Input value={f.title} maxLength={220} onChange={(e) => up({ title: e.target.value })} data-testid="input-site-title" /></div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5"><Label>{en ? "Category" : "ምድብ"}</Label>
                  <Select value={f.category} onValueChange={(v) => up({ category: v })}><SelectTrigger data-testid="select-site-category"><SelectValue /></SelectTrigger>
                    <SelectContent>{CATS.map(([k, n]) => <SelectItem key={k} value={k}>{n}</SelectItem>)}</SelectContent></Select></div>
                <div className="space-y-1.5"><Label>{en ? "Language" : "ቋንቋ"}</Label>
                  <Select value={f.lang} onValueChange={(v) => up({ lang: v as "am" | "en" })}><SelectTrigger data-testid="select-site-lang"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="am">አማርኛ (AM)</SelectItem><SelectItem value="en">English (EN)</SelectItem></SelectContent></Select></div>
              </div>
              <div className="space-y-1.5"><Label>{en ? "Short summary" : "አጭር ማጠቃለያ"}</Label><Textarea rows={2} maxLength={600} value={f.summary} onChange={(e) => up({ summary: e.target.value })} data-testid="input-site-summary" /></div>
              <div className="space-y-1.5"><Label>{en ? "Full story text (one paragraph per line)" : "የዜናው ሙሉ ጽሑፍ (በየአንቀጹ አዲስ መስመር)"}</Label><Textarea rows={8} value={f.body} onChange={(e) => up({ body: e.target.value })} data-testid="input-site-body" /></div>
              <div className="space-y-1.5 rounded-lg border border-[#D4AF37]/60 p-2"><Label>{en ? "⏱ 15-second read — 3 key points (one per line, optional)" : "⏱ በ15 ሰከንድ ጨርሰው — 3 ዋና ነጥቦች (በየመስመሩ አንድ፤ አማራጭ)"}</Label>
                <Textarea rows={3} value={tk} onChange={(e) => setTk(e.target.value)} placeholder={en ? "Empty = taken from the story automatically" : "ባዶ ከሆነ ከዜናው በራሱ ይወሰዳል"} data-testid="input-site-takeaways" />
                <Label>{en ? "Why it matters (1 sentence, optional)" : "ለምን አስፈላጊ ሆነ? (1 ዓረፍተ ነገር፤ አማራጭ)"}</Label><Input value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} data-testid="input-site-why" /></div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5"><Label>{en ? "Source name" : "የምንጭ ስም"}</Label><Input value={f.source_name} maxLength={120} placeholder={en ? "e.g. Reuters" : "ለምሳሌ ኢዜአ"} onChange={(e) => up({ source_name: e.target.value })} data-testid="input-site-source" /></div>
                <div className="space-y-1.5"><Label>{en ? "Source link (optional)" : "የምንጭ ሊንክ (አማራጭ)"}</Label><Input value={f.source_url} placeholder="https://" onChange={(e) => up({ source_url: e.target.value })} data-testid="input-site-source-url" /></div>
              </div>
              <div className="space-y-1.5"><Label>{en ? "Video link (YouTube / TikTok / studio .mp4 — optional)" : "የቪዲዮ ሊንክ (YouTube / TikTok / የስቱዲዮ .mp4 — አማራጭ)"}</Label><Input value={f.video_url || ""} placeholder="https://" onChange={(e) => up({ video_url: e.target.value })} data-testid="input-site-video" /></div>
              <div className="space-y-1.5"><Label>{en ? "Photo" : "ፎቶ"}</Label>
                <Input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setPhoto(e.target.files?.[0] || null)} data-testid="input-site-photo" />
                {!photo && <label className="flex items-center gap-2 text-sm"><Switch checked={card} onCheckedChange={setCard} data-testid="switch-site-card" /> {en ? "No photo: use a Mizan Media studio card (logo + headline)" : "ፎቶ ከሌለ፦ የሚዛን ሚዲያ የስቱዲዮ ካርድ (ሎጎ + ርዕስ) ተጠቀም"}</label>}
              </div>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>{done ? (en ? "Close" : "ዝጋ") : (en ? "Cancel" : "ተወው")}</Button>
            {!done && <Button onClick={send} disabled={busy} data-testid="button-site-send">{busy ? (en ? "Sending…" : "በመላክ ላይ…") : (en ? "Send as draft" : "እንደ ረቂቅ ላክ")}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
