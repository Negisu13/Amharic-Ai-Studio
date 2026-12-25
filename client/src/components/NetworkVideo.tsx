// One-tap news video for a Mizan Network story, made right here in the studio (no other page involved).
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";

type Ev = { id: string; type: "image" | "video" | "audio"; n: number };
type Story = { id: string; ref_no: string; title: string; summary: string; language: string };
const W = 1080, H = 1920;
const FONT = `"Noto Sans Ethiopic", "Abyssinica SIL", "Nyala", system-ui, sans-serif`;

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number, lines: number): string[] {
  const words = text.trim().split(/\s+/), out: string[] = [];
  let cur = "";
  for (const w of words) { const nx = cur ? `${cur} ${w}` : w; if (ctx.measureText(nx).width > max && cur) { out.push(cur); cur = w; if (out.length === lines) break; } else cur = nx; }
  if (out.length < lines && cur) out.push(cur);
  if (out.length === lines && words.join(" ").length > out.join(" ").length) out[lines - 1] = out[lines - 1].replace(/\s*\S*$/, "") + "…";
  return out;
}
export function sentences(text: string): string[] {
  const out: string[] = [];
  const cut = (x: string) => {
    if (x.length <= 170) { out.push(x); return; }
    const mid = x.length / 2; let best = -1;
    for (const m of Array.from(x.matchAll(/[፣፤,;]\s*/g))) if (best < 0 || Math.abs((m.index ?? 0) - mid) < Math.abs(best - mid)) best = (m.index ?? 0) + m[0].length;
    if (best < 20 || best > x.length - 20) { const sp = x.lastIndexOf(" ", mid); best = sp > 20 ? sp + 1 : Math.floor(mid); }
    cut(x.slice(0, best).trim()); cut(x.slice(best).trim());
  };
  text.replace(/\s+/g, " ").split(/(?<=[።?!፧])\s*|(?<=\.)\s+(?=\S)/).map((x) => x.trim()).filter((x) => x.length > 1).forEach(cut);
  return out;
}
function drawSub(c: HTMLCanvasElement, text: string): string {
  c.width = W; c.height = 300;
  const ctx = c.getContext("2d")!; ctx.clearRect(0, 0, W, 300);
  let size = 54, lines: string[] = [];
  for (; size >= 38; size -= 4) { ctx.font = `700 ${size}px ${FONT}`; lines = wrap(ctx, text, 960, size > 46 ? 3 : 4); if (lines.join(" ").length >= text.trim().length - 1) break; }
  const lh = size * 1.32, h = lines.length * lh + 36, y = (300 - h) / 2;
  ctx.fillStyle = "rgba(0,0,0,.62)"; ctx.beginPath(); ctx.roundRect(40, y, 1000, h, 22); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  lines.forEach((l, i) => ctx.fillText(l, W / 2, y + 18 + lh * (i + 0.5)));
  return c.toDataURL("image/png");
}
async function drawOverlay(c: HTMLCanvasElement, headline: string, ref: string, anchor: string, en: boolean) {
  c.width = W; c.height = H;
  const ctx = c.getContext("2d")!; ctx.clearRect(0, 0, W, H);
  try { await document.fonts.ready; } catch { /* ignore */ }
  const logo = await new Promise<HTMLImageElement | null>((r) => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = "./brand/mizan-media-logo.png"; });
  if (logo) { ctx.shadowColor = "rgba(0,0,0,.5)"; ctx.shadowBlur = 24; ctx.drawImage(logo, W - 300, 70, 240, 240); ctx.shadowBlur = 0; }
  ctx.font = `700 36px ${FONT}`; const aw = ctx.measureText(anchor).width + 56;
  ctx.fillStyle = "rgba(10,20,16,.82)"; ctx.fillRect(60, 120, aw, 64); ctx.fillStyle = "#E0B53A"; ctx.fillRect(60, 120, 8, 64);
  ctx.fillStyle = "#fff"; ctx.textBaseline = "middle"; ctx.fillText(anchor, 88, 153);
  ctx.font = `700 62px ${FONT}`;
  const lines = wrap(ctx, headline || " ", 860, 3), lh = 84, boxH = 60 + lines.length * lh, y = H - 330 - boxH;
  ctx.font = `700 38px ${FONT}`;
  const tag = `● ${en ? "MIZAN NETWORK" : "ሚዛን ኔትወርክ"}`, tw = ctx.measureText(tag).width + 48;
  ctx.fillStyle = "#C8102E"; ctx.beginPath(); ctx.moveTo(60, y - 64); ctx.lineTo(60 + tw + 24, y - 64); ctx.lineTo(60 + tw, y); ctx.lineTo(60, y); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.fillText(tag, 84, y - 31);
  ctx.shadowColor = "rgba(0,0,0,.45)"; ctx.shadowBlur = 30; ctx.fillStyle = "#fff"; ctx.fillRect(60, y, 960, boxH); ctx.shadowBlur = 0;
  ctx.fillStyle = "#E0B53A"; ctx.fillRect(60, y, 14, boxH);
  ctx.fillStyle = "#111"; ctx.font = `700 62px ${FONT}`; ctx.textBaseline = "alphabetic";
  lines.forEach((l, i) => ctx.fillText(l, 110, y + 30 + (i + 1) * lh - 18));
  ctx.fillStyle = "rgba(10,20,16,.88)"; ctx.fillRect(60, y + boxH, 960, 70);
  ctx.fillStyle = "#E0B53A"; ctx.font = `600 34px ${FONT}`; ctx.textBaseline = "middle";
  ctx.fillText(`${en ? "✓ Verified" : "✓ የተረጋገጠ"} · ${ref}`, 100, y + boxH + 36);
}

export function NetworkVideo({ s, picks }: { s: Story; picks: Ev[] }) {
  const en = s.language === "en";
  const outro = en ? "For more verified news, follow Mizan Media." : "ለተጨማሪ የተረጋገጡ ዜናዎች ሚዛን ሚዲያን ይከታተሉ።";
  const [gender, setGender] = useState<"f" | "m">("f");
  const [script, setScript] = useState(() => [s.title.trim(), ...sentences(s.summary), outro].join("\n"));
  const [edit, setEdit] = useState(false);
  const [job, setJob] = useState<{ pct: number; url?: string } | null>(null);
  const [err, setErr] = useState("");
  const cv = useRef<HTMLCanvasElement>(null), sc = useRef<HTMLCanvasElement>(null);
  const anchors = { f: en ? "Betelhem Weynshet · News Anchor" : "ቤተልሔም ወይንሸት · የዜና አቅራቢ", m: en ? "Dawit Alemu · News Anchor" : "ዳዊት አለሙ · የዜና አቅራቢ" };
  const lines = script.split("\n").map((x) => x.trim()).filter(Boolean);
  const secs = Math.round(lines.join(" ").split(/\s+/).length / (en ? 2.5 : 1.9) + lines.length * 0.4);
  const field = picks.find((e) => e.type === "video") || picks.find((e) => e.type === "audio");
  const photos = picks.filter((e) => e.type === "image");

  async function make() {
    setErr(""); setJob({ pct: 0 });
    try {
      await drawOverlay(cv.current!, s.title, s.ref_no, anchors[gender], en);
      const body = JSON.stringify({ gender, overlay: cv.current!.toDataURL("image/png"), av: field?.id || null, fieldAt: Math.min(2, lines.length), photos: photos.map((p) => p.id),
        lines: lines.slice(0, 80).map((t) => ({ text: t, sub: drawSub(sc.current!, t) })) });
      const r = await fetch("/api/network/video", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.message || "ቪዲዮውን መጀመር አልተቻለም።");
      for (;;) {
        await new Promise((ok) => setTimeout(ok, 2500));
        const st = await fetch(`/api/network/video/${j.job}`).then((x) => x.json());
        if (st.state === "error") throw new Error(`ቪዲዮውን መሥራት አልተቻለም — ${st.error || ""}`);
        setJob({ pct: st.pct, url: st.url });
        if (st.state === "done") return;
      }
    } catch (e: any) { setJob(null); setErr(String(e?.message || e)); }
  }
  const working = !!job && !job.url;

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-primary/40 bg-primary/5 p-3" data-testid={`panel-network-video-${s.ref_no}`}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <b>የዜና አቅራቢ፦</b>
        {(["f", "m"] as const).map((g) => (
          <button key={g} type="button" disabled={working} onClick={() => setGender(g)} className={`rounded-full border px-3 py-1 ${gender === g ? "border-primary bg-primary text-primary-foreground" : "border-border"}`}>{anchors[g].split(" · ")[0]}</button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        አቅራቢው ሙሉውን ዜና ያነባል ({lines.length} ዓረፍተ ነገር · ≈ {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")})
        {field ? ` · ${field.type === "video" ? "ቪዲዮው" : "ድምጹ"} በራሱ ድምጽ ከ2ኛው ዓረፍተ ነገር በኋላ ይገባል` : ""}
        {photos.length ? ` · ${photos.length} ፎቶ በመሃል ይታያል` : ""}።{" "}
        <button type="button" className="underline" onClick={() => setEdit(!edit)} disabled={working}>{edit ? "ስክሪፕቱን ዝጋ" : "✏️ ስክሪፕቱን ማስተካከል"}</button>
      </p>
      {edit && <textarea value={script} onChange={(e) => setScript(e.target.value)} rows={10} className="w-full rounded-md border border-border bg-background p-2 text-sm leading-relaxed" disabled={working} />}
      {!job && <Button className="w-full" onClick={make} disabled={!lines.length} data-testid={`button-network-make-${s.ref_no}`}>🎬 ቪዲዮውን ሥራ</Button>}
      {working && (
        <div className="space-y-1">
          <div className="h-2.5 overflow-hidden rounded-full bg-secondary"><div className="h-full bg-primary transition-all" style={{ width: `${Math.max(3, job!.pct)}%` }} /></div>
          <p className="text-xs text-muted-foreground">⏳ ቪዲዮው እየተሠራ ነው… {job!.pct}% — ገጹን አይዝጉት</p>
        </div>
      )}
      {job?.url && (
        <div className="space-y-2">
          <video src={job.url} controls playsInline className="mx-auto max-h-[70vh] rounded-xl border border-border" />
          <a href={job.url} download={`mizan-network-${s.ref_no}.mp4`} className="block rounded-md bg-primary py-2.5 text-center text-sm font-semibold text-primary-foreground" data-testid={`link-network-download-${s.ref_no}`}>⬇ ቪዲዮውን አውርድ (MP4)</a>
          <button type="button" className="w-full text-xs underline" onClick={() => setJob(null)}>እንደገና ሥራ</button>
        </div>
      )}
      {err && <p className="text-sm text-destructive">{err}</p>}
      <canvas ref={cv} className="hidden" /><canvas ref={sc} className="hidden" />
    </div>
  );
}
