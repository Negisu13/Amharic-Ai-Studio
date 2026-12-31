import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SECTION_IDS, MAX_SEC, MIN_SEC, type AdProject, type Clip, type PostKit, type Product, type ScriptPart, type SectionId, type Style, type Voice } from "@shared/ads/types";
import { guard, unknownNumbers, type Hit } from "@shared/ads/policy";
import { isGlovas, videoLength } from "@shared/ads/timeline";
import { askScript, askVoice, media, renderState, shrinkPhoto, startRender, upload } from "./api";
import Player from "./Player";

const PART: Record<SectionId, [string, string]> = { hook: ["መክፈቻ", "Hook"], problem: ["ችግሩ", "Problem"], demo: ["ምርቱ ሲሠራ", "Demo"], offer: ["ዋጋና ቅናሽ", "Offer"], cta: ["የግዢ ጥሪ", "CTA"] };
const VOICES = { en: [["ava", "Ava · ሴት"], ["emma", "Emma · ሴት"], ["andrew", "Andrew · ወንድ"], ["brian", "Brian · ወንድ"]], am: [["mekdes", "መቅደስ · ሴት"], ["ameha", "አምሃ · ወንድ"]] } as const;
const ACCENTS = [["#FFC533", "ቢጫ"], ["#5CE1A5", "አረንጓዴ"], ["#6FD3FF", "ሰማያዊ"], ["#FF9FC4", "ሮዝ"]];
const STEPS = ["ምርት", "ስክሪፕት", "ቅድመ-እይታ", "ማውጫ"];
type Saved = { step: number; product: Product; clips: Clip[]; parts: ScriptPart[]; kit: PostKit; voice: Voice | null; voiceId: string; style: Style; variant: number; job: Job | null };
/** The export runs on the server: it is remembered, so leaving the page or opening TikTok does not lose the video. */
type Job = { id: string; pct: number; file?: string };
const START: Saved = {
  step: 0, clips: [], parts: SECTION_IDS.map((id) => ({ id, text: "" })), kit: { caption: "", hashtags: [] }, voice: null, voiceId: "ava", variant: 0, job: null,
  product: { shop: "Glovas Pickup", name: "", price: "", oldPrice: "", discount: "", benefits: "", lang: "en", cta: "shop", contact: "", limited: false, proof: "" },
  style: { accent: "#FFC533", badgeOffer: true, badgeTrending: false, badgeCta: true, endLogo: true, pace: "fast" },
};
const KEY = "glovas-draft-1";
const load = (): Saved => { try { const s = JSON.parse(localStorage.getItem(KEY) || "null"); return s ? { ...START, ...s, product: { ...START.product, ...s.product }, style: { ...START.style, ...s.style } } : START; } catch { return START; } };
const msg = (e: unknown) => String((e as Error)?.message || e);

const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
const Choice = <T extends string>({ value, set, items, label }: { value: T; set: (v: T) => void; items: readonly (readonly [T, string])[]; label: string }) => (
  <div className="choice" role="group" aria-label={label}>{items.map(([v, l]) => <button type="button" key={v} aria-pressed={v === value} onClick={() => set(v)}>{l}</button>)}</div>
);
function Hits({ hits }: { hits: Hit[] }) {
  if (!hits.length) return null;
  return <div className="guard"><strong>Policy Guard {hits.length} ቃል ቀይሯል</strong><ul>{hits.map((h, i) => <li key={i}><s>{h.found}</s> → <b>{h.safe}</b><small>{h.why}</small></li>)}</ul></div>;
}

export default function App() {
  const [s, setS] = useState<Saved>(load), [busy, setBusy] = useState(""), [err, setErr] = useState(""), [hits, setHits] = useState<Hit[]>([]);
  const [ups, setUps] = useState<{ id: number; name: string; pct: number; err?: string }[]>([]), [copied, setCopied] = useState("");
  const [rec, setRec] = useState<{ on: boolean; sec: number; blob?: Blob }>({ on: false, sec: 0 }), recorder = useRef<MediaRecorder | null>(null), [own, setOwn] = useState(false);
  const { product: p, style, job } = s, setJob = (j: Job | null) => setS((o) => ({ ...o, job: j })), seq = useRef(0), top = useRef<HTMLDivElement>(null);
  const patch = (x: Partial<Saved>) => setS((o) => ({ ...o, ...x }));
  // product facts drawn or checked in the video change it: the finished MP4 is then out of date
  const prod = (x: Partial<Product>) => { setJob(null); setS((o) => ({ ...o, product: { ...o.product, ...x } })); };
  const look = (x: Partial<Style>) => { setJob(null); setS((o) => ({ ...o, style: { ...o.style, ...x } })); };
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode: the draft is just not kept */ } }, [s]);
  useEffect(() => { // clips and voices live 24 h on the server: a returning visitor is told, not shown a black video
    const gone = async (n: string) => { try { return (await fetch(media(n), { method: "HEAD" })).status === 410; } catch { return false; } };
    (async () => {
      const lost = (await Promise.all(s.clips.map(async (c) => ((await gone(c.id)) ? c.id : "")))).filter(Boolean), noVoice = !!s.voice && (await gone(s.voice.audio)); if (s.job?.file && (await gone(s.job.file))) setJob(null);
      if (lost.length || noVoice) { setS((o) => ({ ...o, step: lost.length ? 0 : Math.min(o.step, 1), clips: o.clips.filter((c) => !lost.includes(c.id)), voice: noVoice ? null : o.voice })); setErr("የቀድሞ ፋይሎችህ ጊዜያቸው አልፎ ጠፍተዋል (24 ሰዓት)። ክሊፖቹን ወይም ድምፁን እንደገና አስገባ።"); }
    })();
  }, []);
  const go = (n: number) => { setErr(""); patch({ step: n }); requestAnimationFrame(() => { window.scrollTo(0, 0); top.current?.focus({ preventScroll: true }); }); };
  const task = async (name: string, fn: () => Promise<void>) => { setBusy(name); setErr(""); try { await fn(); } catch (e) { setErr(msg(e)); } finally { setBusy(""); } };

  const addFiles = async (files: FileList | null) => {
    const list = Array.from(files || []).slice(0, Math.max(0, 15 - s.clips.length)); setErr("");
    for (const f of list) {
      const id = ++seq.current, photo = f.type.startsWith("image/"), set = (x: object) => setUps((u) => u.map((y) => (y.id === id ? { ...y, ...x } : y)));
      setUps((u) => [...u, { id, name: f.name, pct: 0 }]);
      try {
        const c = await upload(photo ? "photo" : "video", photo ? await shrinkPhoto(f) : f, (pct) => set({ pct }));
        setJob(null); setS((o) => ({ ...o, clips: [...o.clips, { ...c, label: f.name.slice(0, 40) }] })); setUps((u) => u.filter((y) => y.id !== id));
      } catch (e) { set({ err: msg(e) }); }
    }
  };
  const write = () => task("script", async () => {
    const variant = s.variant + 1, r = await askScript(p, variant);
    setHits(r.hits); patch({ parts: r.parts, kit: r.kit, voice: null, variant }); setJob(null);
  });
  const text = (id: SectionId, v: string) => { setJob(null); setS((o) => ({ ...o, voice: null, parts: o.parts.map((x) => (x.id === id ? { ...x, text: v } : x)) })); };
  const speak = () => task("voice", async () => {
    let take: string | undefined;
    if (own) { if (!rec.blob) throw new Error("መጀመሪያ ድምፅህን ቅዳ ወይም የድምፅ ፋይል ምረጥ።"); take = (await upload<{ id: string }>("audio", rec.blob, () => {})).id; }
    const r = await askVoice(p, s.parts, s.voiceId, style.pace === "fast", take);
    setHits(r.hits); setJob(null); setS((o) => ({ ...o, voice: r.voice, parts: r.voice.parts.map(({ id, text }) => ({ id, text })), step: 2 })); window.scrollTo(0, 0);
  });
  const record = async () => {
    if (rec.on) { recorder.current?.stop(); return; }
    setErr("");
    try {
      const st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true } }), r = new MediaRecorder(st), parts: Blob[] = [], t0 = Date.now();
      recorder.current = r; r.ondataavailable = (e) => parts.push(e.data);
      const iv = setInterval(() => { const sec = Math.floor((Date.now() - t0) / 1000); setRec((o) => ({ ...o, sec })); if (sec >= 65 && r.state === "recording") r.stop(); }, 250);
      r.onstop = () => { clearInterval(iv); st.getTracks().forEach((x) => x.stop()); setRec((o) => ({ ...o, on: false, blob: new Blob(parts, { type: r.mimeType }) })); };
      r.start(); setRec({ on: true, sec: 0 }); patch({ voice: null });
    } catch { setErr("ማይክሮፎኑ አልተከፈተም። በBrowser ቅንብር ለዚህ ገጽ ማይክሮፎን ፍቀድ፤ ወይም የድምፅ ፋይል ምረጥ።"); }
  };
  const recUrl = useMemo(() => (rec.blob ? URL.createObjectURL(rec.blob) : ""), [rec.blob]); useEffect(() => () => { if (recUrl) URL.revokeObjectURL(recUrl); }, [recUrl]);

  const project = useMemo<AdProject | null>(() => (s.voice && s.clips.length ? { product: { ...p, discount: guard(p.discount, p).text }, clips: s.clips, voice: s.voice, style } : null), [p, s.clips, s.voice, style]);
  const make = () => task("render", async () => {
    if (project) setJob({ id: (await startRender(project)).job, pct: 0 });
  });
  const running = !!job && !job.file;
  useEffect(() => {
    if (!running) return; const id = job!.id; let miss = 0, off = false;
    const put = (x: Job | null) => setS((o) => (o.job?.id === id ? { ...o, job: x } : o)); // ignored if the ad was changed meanwhile
    (async () => {
      while (!off) {
        await new Promise((r) => setTimeout(r, 1500)); if (off) return;
        try {
          const j = await renderState(id); miss = 0;
          if (j.state === "error") throw Object.assign(new Error(j.message), { final: true });
          put({ id, pct: j.pct, file: j.file }); if (j.state === "done") return;
        } catch (e) { if ((e as { final?: boolean }).final || ++miss > 4) { put(null); setErr(msg(e)); return; } }
      }
    })();
    return () => { off = true; };
  }, [running, job?.id]);
  const post = `${s.kit.caption}\n\n${s.kit.hashtags.join(" ")}`.trim();
  const copy = async (what: string, v: string) => { try { await navigator.clipboard.writeText(v); setCopied(what); setTimeout(() => setCopied(""), 1800); } catch { setErr("መቅዳት አልተቻለም። ጽሑፉን ጫን ብለህ ምረጥና ቅዳ።"); } };
  const share = () => task("share", async () => {
    const f = new File([await (await fetch(media(job!.file!))).blob()], "glovas-ad.mp4", { type: "video/mp4" });
    if (!navigator.canShare?.({ files: [f] })) throw new Error("ይህ Browser በቀጥታ ማጋራት አይችልም። ቪዲዮውን አውርደህ በTikTok ክፈት።");
    try { await navigator.share({ files: [f] }); } catch (e) { if ((e as Error).name !== "AbortError") throw new Error("ማጋራት አልተሳካም። ቪዲዮውን አውርደህ በTikTok ክፈት።"); }
  });

  const okProduct = !!p.name.trim() && !!p.benefits.trim() && (p.cta === "shop" || !!p.contact.trim()), okScript = s.parts.every((x) => x.text.trim());
  const reach = [true, okProduct, !!project, !!project], live = s.parts.map((x) => guard(x.text, p).hits), odd = unknownNumbers(s.parts.map((x) => x.text), p);
  const words = s.parts.reduce((n, x) => n + x.text.split(/\s+/).filter(Boolean).length, 0), est = Math.round(words / (p.lang === "am" ? 1.85 : 3.05) + 2), secs = project ? videoLength(project) : 0;
  const uploading = ups.some((u) => !u.err);

  return (
    <div className="app">
      <header>
        <a className="brand" href="/ads"><img src="/ads/icon-192.png" alt="" width={34} height={34} />Glovas Studio</a>
        <nav aria-label="ደረጃዎች">{STEPS.map((n, i) => <button type="button" key={n} disabled={!reach[i]} aria-current={i === s.step ? "step" : undefined} onClick={() => go(i)}><i>{i + 1}</i>{n}</button>)}</nav>
      </header>
      <main ref={top} tabIndex={-1}>
        {err && <p className="err" role="alert">{err}</p>}

        {s.step === 0 && <>
          <h1>ምን እንሽጥ?</h1>
          <section>
            <Field label="የምርቱ ስም"><input value={p.name} maxLength={120} onChange={(e) => prod({ name: e.target.value })} placeholder="Portable Blender" /></Field>
            <div className="row"><Field label="ዋጋ"><input value={p.price} maxLength={30} onChange={(e) => prod({ price: e.target.value })} placeholder="$19.99" /></Field><Field label="የቀድሞ ዋጋ"><input value={p.oldPrice} maxLength={30} onChange={(e) => prod({ oldPrice: e.target.value })} placeholder="$32.99" /></Field></div>
            <Field label="ቅናሽ" hint="ከላይ በባጅ ይታያል"><input value={p.discount} maxLength={24} onChange={(e) => prod({ discount: e.target.value })} placeholder="40% OFF" /></Field>
            <Field label="ዋና ጥቅሞቹ ወይም መግለጫው" hint="ስክሪፕቱ የሚጻፈው እዚህ ካለው እውነተኛ መረጃ ብቻ ነው"><textarea rows={5} value={p.benefits} maxLength={3000} onChange={(e) => prod({ benefits: e.target.value })} placeholder={"USB-C charging\nBlends a smoothie in 40 seconds\nFits a car cup holder"} /></Field>
          </section>
          <section>
            <h2>ቪዲዮዎችና ፎቶዎች</h2>
            <label className="drop"><input type="file" accept="video/*,image/*" multiple disabled={s.clips.length >= 15} onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} /><b>ፋይሎች ምረጥ</b><small>እስከ 15 ክሊፕ፤ ከእያንዳንዱ ቪዲዮ የመጀመሪያው 60 ሰከንድ ይወሰዳል</small></label>
            <p className="quiet">የምርቱን ንጹህ ፎቶ ወይም ቪዲዮ ተጠቀም። የሌላ ሱቅ ገጽ screenshot የሌላ ሻጭ ዋጋና ስም በማስታወቂያህ ላይ ያሳያል።</p>
            {ups.map((u) => <div className="up" key={u.id}><span>{u.name}</span>{u.err ? <><em>{u.err}</em><button type="button" onClick={() => setUps((x) => x.filter((y) => y.id !== u.id))}>ዝጋ</button></> : <><progress max={100} value={u.pct} /><small>{u.pct < 100 ? `${u.pct}%` : "እያዘጋጀ ነው…"}</small></>}</div>)}
            <ul className="clips">{s.clips.map((c) => <li key={c.id}>
              {c.kind === "photo" ? <img src={media(c.id)} alt={c.label} loading="lazy" /> : <video src={`${media(c.id)}#t=0.3`} muted playsInline preload="metadata" aria-label={c.label} />}
              <div><small>{c.kind === "photo" ? "ፎቶ" : `ቪዲዮ · ${Math.round(c.dur)} ሰከንድ`}</small>
                <select value={c.use} aria-label="የሚታይበት ክፍል" onChange={(e) => { setJob(null); patch({ clips: s.clips.map((x) => (x.id === c.id ? { ...x, use: e.target.value as Clip["use"] } : x)) }); }}><option value="auto">በራሱ ይመረጥ</option>{SECTION_IDS.map((k) => <option key={k} value={k}>{PART[k][0]} ላይ</option>)}</select>
                <button type="button" className="link" onClick={() => { setJob(null); patch({ clips: s.clips.filter((x) => x.id !== c.id) }); }}>አስወግድ</button></div>
            </li>)}</ul>
          </section>
          <section>
            <h2>ለማንና ወዴት?</h2>
            <Choice label="ቋንቋ" value={p.lang} set={(lang) => { if (lang !== p.lang) { prod({ lang }); patch({ voice: null, voiceId: VOICES[lang][0][0] }); } }} items={[["en", "English"], ["am", "አማርኛ"]]} />
            <Choice label="ገዢው ወዴት ይሂድ" value={p.cta} set={(cta) => prod({ cta })} items={[["shop", "TikTok Shop"], ["link", "ሊንክ"], ["phone", "ስልክ"]]} />
            {p.cta !== "shop" && <Field label={p.cta === "phone" ? "ስልክ ቁጥር" : "ሊንክ"} hint="በቪዲዮው መጨረሻ ላይ ይታያል"><input value={p.contact} maxLength={80} inputMode={p.cta === "phone" ? "tel" : "url"} onChange={(e) => prod({ contact: e.target.value })} placeholder={p.cta === "phone" ? "+251 9…" : "myshop.com"} /></Field>}
            <Field label="የሱቁ ስም"><input value={p.shop} maxLength={40} onChange={(e) => prod({ shop: e.target.value })} /></Field>
            <details><summary>እውነተኛ ማስረጃ (አማራጭ)</summary>
              <Field label="የሽያጭ ወይም የአስተያየት መረጃ" hint="ካልሞላህ ቪዲዮው «ተወዳጅ»፣ «viral» ወይም «Trending» አይልም"><input value={p.proof} maxLength={300} onChange={(e) => prod({ proof: e.target.value })} placeholder="4.7 stars from 320 reviews" /></Field>
              <label className="check"><input type="checkbox" checked={p.limited} onChange={(e) => prod({ limited: e.target.checked })} /> ክምችቱ በእርግጥ ውስን ነው («before it sells out» ማለት ይችላል)</label>
            </details>
          </section>
          <div className="act"><button type="button" className="main" disabled={!okProduct || uploading || !!busy} onClick={() => go(1)}>{uploading ? "ፋይሎች እየተጫኑ ነው…" : "ወደ ስክሪፕት"}</button>{!okProduct && <small>ስሙንና ጥቅሞቹን{p.cta !== "shop" ? "፣ እንዲሁም ሊንኩን ወይም ስልኩን" : ""} አስገባ</small>}</div>
        </>}

        {s.step === 1 && <>
          <h1>ስክሪፕት</h1>
          <button type="button" className={okScript ? "second" : "main"} disabled={!!busy} onClick={write}>{busy === "script" ? "Gemini እየጻፈ ነው…" : okScript ? "ሌላ ስክሪፕት ጻፍ" : "ስክሪፕቱን በAI ጻፍ"}</button>
          <Hits hits={hits} />
          <section className="script">
            {s.parts.map((x, i) => <label key={x.id}><span><b>{PART[x.id][0]}</b> {PART[x.id][1]}</span>
              <textarea rows={x.id === "demo" ? 4 : 2} lang={p.lang} value={x.text} maxLength={600} disabled={busy === "script"} onChange={(e) => text(x.id, e.target.value)} />
              {live[i].map((h, k) => <small className="warn" key={k}>«{h.found}» → «{h.safe}» ይሆናል · {h.why}</small>)}</label>)}
            {okScript && <p className={est < MIN_SEC || est > MAX_SEC ? "warn" : "quiet"}>በግምት {est} ሰከንድ{est < MIN_SEC ? "፤ ከ25 በታች ነው፣ ትንሽ ጨምር" : est > MAX_SEC ? "፤ ከ45 በላይ ነው፣ ትንሽ ቀንስ" : ""}</p>}
            {odd.length > 0 && <p className="warn">እነዚህ ቁጥሮች በምርቱ መረጃ ውስጥ የሉም፦ {odd.join("፣ ")}። ትክክል መሆናቸውን አረጋግጥ።</p>}
          </section>
          <section>
            <h2>ድምፅ</h2>
            <Choice label="የድምፅ ምንጭ" value={own ? "own" : "ai"} set={(v) => { setOwn(v === "own"); patch({ voice: null }); }} items={[["ai", "AI ድምፅ"], ["own", "የራሴ ድምፅ"]]} />
            {!own ? <Choice label="ድምፅ" value={s.voiceId} set={(voiceId) => patch({ voiceId, voice: null })} items={VOICES[p.lang]} /> : <>
              <p className="quiet">ከላይ ያለውን ስክሪፕት በቅደም ተከተል አንብብ።</p>
              <div className="row"><button type="button" className={rec.on ? "main" : "second"} onClick={record}>{rec.on ? `አቁም · ${rec.sec} ሰከንድ` : rec.blob ? "እንደገና ቅዳ" : "ቅዳ"}</button>
                <label className="second file">የድምፅ ፋይል ምረጥ<input type="file" accept="audio/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) { setRec({ on: false, sec: 0, blob: f }); patch({ voice: null }); } e.target.value = ""; }} /></label></div>
              {recUrl && !rec.on && <audio controls src={recUrl} />}
            </>}
          </section>
          <div className="act"><button type="button" className="main" disabled={!okScript || !!busy || rec.on || !s.clips.length} onClick={speak}>{busy === "voice" ? "ድምፁ እየተሠራ ነው…" : "ድምፁን ፍጠርና አሳየኝ"}</button>{!s.clips.length && <small>መጀመሪያ በደረጃ 1 ቪዲዮ ወይም ፎቶ ጫን</small>}</div>
        </>}

        {s.step === 2 && project && <div className="split">
          <Player project={project} />
          <div>
            <h1>ቅድመ-እይታ</h1>
            {(secs > MAX_SEC + 0.5 || secs < MIN_SEC) && <p className="warn">ቪዲዮው {Math.round(secs)} ሰከንድ ነው። ለ25–45 ሰከንድ ስክሪፕቱን {secs < MIN_SEC ? "አስረዝም" : "አሳጥር"}።</p>}
            {project.voice.engine !== "edge" && <p className="quiet">ይህ ድምፅ የቃል ሰዓት ስለሌለው captionዎቹ በግምት ተቀምጠዋል።</p>}
            <Hits hits={hits} />
            <section>
              <h2>ገጽታ</h2>
              <div className="swatches" role="group" aria-label="የcaption ቀለም">{ACCENTS.map(([c, n]) => <button type="button" key={c} aria-label={n} aria-pressed={style.accent === c} style={{ background: c }} onClick={() => look({ accent: c })} />)}</div>
              <Choice label="የክሊፕ ፍጥነት" value={style.pace} set={(pace) => look({ pace })} items={[["fast", "ፈጣን ቅይይር"], ["normal", "ረጋ ያለ"]]} />
              <label className="check"><input type="checkbox" checked={style.badgeOffer} disabled={!p.discount.trim()} onChange={(e) => look({ badgeOffer: e.target.checked })} /> የቅናሽ ባጅ</label>
              <label className="check"><input type="checkbox" checked={style.badgeTrending && !!p.proof.trim()} disabled={!p.proof.trim()} onChange={(e) => look({ badgeTrending: e.target.checked })} /> «{p.lang === "am" ? "ተወዳጅ" : "Trending"}» ባጅ{!p.proof.trim() && " (በደረጃ 1 ማስረጃ ይፈልጋል)"}</label>
              <label className="check"><input type="checkbox" checked={style.badgeCta} onChange={(e) => look({ badgeCta: e.target.checked })} /> የግዢ ጥሪ ባጅ</label>
              <label className="check"><input type="checkbox" checked={style.endLogo && isGlovas(p.shop)} disabled={!isGlovas(p.shop)} onChange={(e) => look({ endLogo: e.target.checked })} /> የGlovas Pickup ሎጎ በመጨረሻ{!isGlovas(p.shop) && " (ለGlovas Pickup ሱቅ ብቻ)"}</label>
            </section>
            <div className="act"><button type="button" className="main" onClick={() => go(3)}>ወደ ማውጫ</button></div>
          </div>
        </div>}

        {s.step === 3 && project && <>
          <h1>ማውጫ</h1>
          <section>
            {job?.file ? <>
              <video className="final" src={media(job.file)} controls playsInline />
              <a className="main" href={`${media(job.file)}?dl=1`} download="glovas-ad.mp4">MP4 አውርድ</a>
              <button type="button" className="second" disabled={!!busy} onClick={share}>{busy === "share" ? "እየተዘጋጀ ነው…" : "ወደ TikTok አጋራ"}</button>
            </> : <>
              <p>1080×1920 · {Math.round(secs)} ሰከንድ · ድምፅ፣ caption እና ባጅ ያለው</p>
              {job && <div className="up"><progress max={100} value={job.pct} /><small>{job.pct}%</small></div>}
              <button type="button" className="main" disabled={!!busy || running} onClick={make}>{busy === "render" || running ? "ቪዲዮው እየተሠራ ነው…" : "MP4 ሥራ"}</button>
              {running && <p className="quiet">ሥራው በሰርቨሩ ላይ ነው። ገጹን ብትዘጋውም ይቀጥላል፤ ተመልሰህ ስትከፍተው ታገኘዋለህ።</p>}
            </>}
          </section>
          <section>
            <h2>የፖስት መግለጫ</h2>
            <Field label="Caption"><textarea rows={3} value={s.kit.caption} maxLength={500} onChange={(e) => patch({ kit: { ...s.kit, caption: e.target.value } })} /></Field>
            {guard(s.kit.caption, p).hits.map((h, i) => <small className="warn" key={i}>«{h.found}» ፋንታ «{h.safe}» ተጠቀም · {h.why}</small>)}
            <Field label="Hashtags" hint="ከምርቱ ጋር የሚሄዱ ናቸው። በዛሬው ቀን trending መሆናቸውን TikTok ላይ አረጋግጥ"><textarea rows={2} value={s.kit.hashtags.join(" ")} onChange={(e) => patch({ kit: { ...s.kit, hashtags: e.target.value.split(" ") } })} /></Field>
            <button type="button" className="second" disabled={!post} onClick={() => copy("post", post)}>{copied === "post" ? "ተቀድቷል" : "ሁሉንም ቅዳ"}</button>
          </section>
          <section className="before">
            <h2>ከመለጠፍህ በፊት</h2>
            <ul>{project.voice.engine !== "own" && <li>ድምፁ በAI የተሠራ ስለሆነ በTikTok ላይ <b>AI-generated content</b> የሚለውን አብራ።</li>}<li><b>Content disclosure</b> ላይ ምርት እያስተዋወቅህ መሆኑን ግለጽ።</li>{p.cta === "shop" && <li>ምርቱን ከቪዲዮው ጋር አያይዝ፤ አለበለዚያ የግዢ ቁልፉ አይታይም።</li>}{p.cta !== "shop" && <li>ይህን ቪዲዮ ለTikTok Shop አትጠቀምበት፤ ገዢውን ወደ ውጭ ይመራል።</li>}<li>ዋጋውና ቅናሹ ከምርቱ ገጽ ጋር አንድ መሆኑን አረጋግጥ።</li></ul>
          </section>
          <button type="button" className="link" disabled={!!busy} onClick={() => { if (confirm("አሁን ያለው ምርት፣ ክሊፕና ስክሪፕት ከዚህ ገጽ ይጠፋል። አዲስ ልጀምር?")) { setS({ ...START, product: { ...START.product, shop: p.shop, lang: p.lang }, voiceId: s.voiceId }); setHits([]); setJob(null); window.scrollTo(0, 0); } }}>አዲስ ማስታወቂያ ጀምር</button>
        </>}
      </main>
    </div>
  );
}
