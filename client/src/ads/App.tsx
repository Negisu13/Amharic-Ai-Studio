import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SCENE_SEC, SECTION_IDS, MAX_SEC, MIN_SEC, USD_PER_IMAGE, USD_PER_SEC, type AdProject, type Clip, type Engine, type Scene, type StoryStyle, type PostKit, type Product, type ScriptPart, type SectionId, type Style, type Voice } from "@shared/ads/types";
import { guard, unknownNumbers, type Hit } from "@shared/ads/policy";
import { amount, discountNote, money, tidy } from "@shared/ads/money";
import { isGlovas, plan, shares, spoken, videoLength } from "@shared/ads/timeline";
import { aiInfo, askMix, askScript, askVoice, media, readShots, renderState, sceneState, shrinkPhoto, startRender, startScenes, upload } from "./api";
import Player from "./Player";
import SceneMine from "./SceneMine";
import { keep, prune, restore } from "./vault";

const PART: Record<SectionId, [string, string]> = { hook: ["መክፈቻ", "Hook"], problem: ["ችግሩ", "Problem"], demo: ["ምርቱ ሲሠራ", "Demo"], offer: ["ዋጋና ቅናሽ", "Offer"], cta: ["የግዢ ጥሪ", "CTA"] };
const VOICES = { en: [["ava", "Ava · ሴት"], ["emma", "Emma · ሴት"], ["andrew", "Andrew · ወንድ"], ["brian", "Brian · ወንድ"]], am: [["mekdes", "መቅደስ · ሴት"], ["ameha", "አምሃ · ወንድ"]] } as const;
const STYLES: [StoryStyle, string, string][] = [["cinematic", "Cinematic ታሪክ", "ሚኒ-ፊልም ከያልተጠበቀ መጨረሻ ጋር"], ["pov", "POV · የዕለት ተዕለት", "ተመልካቹ ራሱ የሚኖረው ቀን"], ["slideshow", "ፈጣን Slideshow", "በፎቶዎችህ ብቻ፣ ነጻ"]];
const ENGINES: [Engine, string, string][] = [["video", "Cinematic AI Video", "እውነተኛ የሚንቀሳቀስ ቪዲዮ (Gemini Omni፣ የVeo ተተኪ) · 3–8 ደቂቃ"], ["image", "Fast Storyboard", "AI ምስሎች ከካሜራ እንቅስቃሴ ጋር · 1–2 ደቂቃ"], ["stock", "ነጻ ስቶክ", "ነጻ የስቶክ ቪዲዮ ወይም ፎቶ · 1 ደቂቃ"]];
const COST: Record<Engine, number> = { video: SCENE_SEC * USD_PER_SEC, image: USD_PER_IMAGE, stock: 0 };
const usd = (n: number) => `$${n.toFixed(2)}`;
const ACCENTS = [["#FFC533", "ቢጫ"], ["#5CE1A5", "አረንጓዴ"], ["#6FD3FF", "ሰማያዊ"], ["#FF9FC4", "ሮዝ"]];
const STEPS = ["ምርት", "ስክሪፕት", "ቅድመ-እይታ", "ማውጫ"];
type Saved = { step: number; product: Product; clips: Clip[]; parts: ScriptPart[]; kit: PostKit; voice: Voice | null; voiceId: string; style: Style; variant: number; job: Job | null; scenes: Scene[]; cast: string; engine: Engine; filming: string; sceneErr: Record<string, string>; ops: Record<string, string> };
/** The export runs on the server: it is remembered, so leaving the page or opening TikTok does not lose the video. */
type Job = { id: string; pct: number; file?: string };
const START: Saved = {
  step: 0, clips: [], parts: SECTION_IDS.map((id) => ({ id, text: "" })), kit: { caption: "", hashtags: [] }, voice: null, voiceId: "ava", variant: 0, job: null, scenes: [], cast: "", engine: "stock", filming: "", sceneErr: {}, ops: {},
  product: { shop: "Glovas Pickup", name: "", price: "", oldPrice: "", discount: "", benefits: "", lang: "en", cur: "USD", cta: "shop", contact: "", limited: false, proof: "" },
  style: { accent: "#FFC533", badgeOffer: true, badgeTrending: false, badgeCta: true, endLogo: true, pace: "fast", story: "cinematic", music: "cinematic", sfx: true, aiLabel: true },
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
  const [ai, setAi] = useState<Awaited<ReturnType<typeof aiInfo>> | null>(null), [shots, setShots] = useState<string[]>([]), [readMsg, setReadMsg] = useState(""), [sound, setSound] = useState("");
  const [rec, setRec] = useState<{ on: boolean; sec: number; blob?: Blob }>({ on: false, sec: 0 }), recorder = useRef<MediaRecorder | null>(null), [own, setOwn] = useState(false);
  const { product: p, style, job } = s, setJob = (j: Job | null) => setS((o) => ({ ...o, job: j })), seq = useRef(0), top = useRef<HTMLDivElement>(null);
  const patch = (x: Partial<Saved>) => setS((o) => ({ ...o, ...x }));
  // product facts drawn or checked in the video change it: the finished MP4 is then out of date
  const prod = (x: Partial<Product>) => { setJob(null); setS((o) => ({ ...o, product: { ...o.product, ...x } })); };
  const look = (x: Partial<Style>) => { setJob(null); setS((o) => ({ ...o, style: { ...o.style, ...x } })); };
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode: the draft is just not kept */ } }, [s]);
  const ops = useRef(s.ops), latest = useRef(s); ops.current = s.ops; latest.current = s;
  const files = (o: Saved) => [...o.clips.map((c) => c.id), ...o.scenes.flatMap((c) => [c.clip?.id, c.spare?.id, c.clipSound?.id, c.voice?.id].filter((x): x is string => !!x)), ...(o.voice ? [o.voice.audio] : []), ...(o.job?.file ? [o.job.file] : [])];
  const names = files(s).join(" ");
  useEffect(() => { if (names) keep(names.split(" ")); }, [names]);
  /** Puts missing files back from the phone; true when the ad is whole again. What is gone for good is taken out and said plainly. */
  const mend = async (o: Saved): Promise<boolean> => {
    const lost = await restore(files(o)); if (!lost.length) return true;
    const clip = o.clips.some((c) => lost.includes(c.id)), voice = !!o.voice && lost.includes(o.voice.audio);
    setS((x) => ({ ...x, clips: x.clips.filter((c) => !lost.includes(c.id)), scenes: x.scenes.map((c) => ({ ...c, clip: c.clip && lost.includes(c.clip.id) ? null : c.clip, own: c.own && !lost.includes(c.clip?.id || ""), spare: c.spare && lost.includes(c.spare.id) ? null : c.spare, clipSound: c.clipSound && lost.includes(c.clipSound.id) ? null : c.clipSound, voice: c.voice && lost.includes(c.voice.id) ? null : c.voice })), voice: voice ? null : x.voice, job: x.job?.file && lost.includes(x.job.file) ? null : x.job, step: clip ? 0 : voice ? Math.min(x.step, 1) : x.step }));
    if (clip || voice) setErr(clip ? "ሰርቨሩ ስለታደሰ አንዳንድ ክሊፖች ጠፍተዋል። ስክሪፕትህ አለ፤ ቪዲዮና ፎቶዎቹን ብቻ እንደገና ጫን።" : "ሰርቨሩ ስለታደሰ ድምፁ ጠፍቷል። «ድምፁን ፍጠርና አሳየኝ» ንካ።");
    return !(clip || voice);
  };
  /** Runs a call; if the server lost its files, mends them and tries once more. */
  const sure = async <T,>(fn: () => Promise<T>): Promise<T | null> => { try { return await fn(); } catch (e) { if ((e as { status?: number }).status !== 410) throw e; return (await mend(latest.current)) ? fn() : null; } };
  useEffect(() => { prune(files(s)).then(() => mend(s)); }, []);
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
    const variant = s.variant + 1, r = await askScript(p, variant, style.story);
    setHits(r.hits); setJob(null); patch({ parts: r.parts, kit: r.kit, voice: null, variant, scenes: r.scenes, cast: r.cast, filming: "", sceneErr: {} });
  });
  const addShots = (files: FileList | null) => task("read", async () => {
    const list = Array.from(files || []).slice(0, 6); if (!list.length) return; setReadMsg("");
    const ids: string[] = []; for (const f of list) ids.push((await upload<{ id: string }>("shot", await shrinkPhoto(f), () => {})).id);
    setShots(ids); const r = await readShots(ids), names: Record<string, string> = { name: "ስም", price: "ዋጋ", oldPrice: "የቀድሞ ዋጋ", discount: "ቅናሽ", benefits: "ጥቅሞች", proof: "ማስረጃ" };
    const got = Object.fromEntries(Object.entries(r).filter(([k, v]) => names[k] && v)) as Partial<Product>; for (const k of ["price", "oldPrice"] as const) if (got[k]) got[k] = money(got[k]!, p); prod(got);
    setReadMsg(Object.keys(got).length ? `ተሞልቷል፦ ${Object.keys(got).map((k) => names[k]).join("፣ ")}።${got.price ? " ዋጋው የዚያ ገጽ ነው፤ ያንተ ዋጋ ካልሆነ ቀይረው።" : ""}` : "በስክሪንሾቱ ላይ የምርት መረጃ አልተገኘም።");
  });

  // ---- storyboard scenes ----
  const storyOn = style.story !== "slideshow" && s.scenes.length > 0, todo = s.scenes.filter((x) => x.kind === "story" && !x.clip), stories = s.scenes.filter((x) => x.kind === "story" && !x.own);
  /** the words of the script heard over one scene */
  const line = (x: Scene) => { const list = s.scenes.filter((y) => y.part === x.part), w = spoken(s.parts.find((y) => y.id === x.part)?.text || ""), i = list.findIndex((y) => y.id === x.id), c = shares(w, list.length); return w.slice(c[i], c[i + 1]).join(" "); };
  useEffect(() => { if (s.step === 1) aiInfo().then(setAi).catch(() => {}); }, [s.step, s.filming]);
  const film = (list: Scene[]) => {
    const price = COST[s.engine] * list.length;
    if (price && !confirm(`${list.length} ትዕይንት · ወደ ${usd(price)} ከGoogle አካውንትህ ይከፈላል። ልጀምር?`)) return;
    task("film", async () => {
      const first = s.scenes.find((x) => x.kind === "story" && x.clip?.ai && !list.some((y) => y.id === x.id)); // keeps the same person when one scene is remade
      const r = await sure(() => startScenes(s.engine, s.cast, s.engine === "stock" ? "" : first?.clip?.id || "", list)); if (!r) return;
      setJob(null); setS((o) => ({ ...o, filming: r.job, sceneErr: {}, ops: {}, scenes: o.scenes.map((x) => (list.some((y) => y.id === x.id) ? { ...x, clip: null, own: false, spare: null, clipSound: null, clipMode: "mute" as const } : x)) }));
    });
  };
  useEffect(() => {
    if (!s.filming) return; const id = s.filming; let off = false, miss = 0;
    (async () => {
      while (!off) {
        try {
          const r = await sceneState(id); miss = 0; if (off) return;
          setS((o) => (o.filming !== id ? o : { ...o, filming: r.done ? "" : id, ops: Object.fromEntries(r.items.filter((x) => x.op && x.state === "run").map((x) => [x.id, x.op])), sceneErr: Object.fromEntries(r.items.filter((x) => x.message).map((x) => [x.id, x.message])), scenes: o.scenes.map((x) => { const y = r.items.find((z) => z.id === x.id); return y?.clip && x.clip?.id !== y.clip.id ? { ...x, clip: { ...y.clip, label: x.shot.slice(0, 40) } } : x; }) }));
          if (r.done) return;
        } catch (e) {
          if ((e as { status?: number }).status === 410) { // the server lost the job; clips Google is already making are picked up by their number, not bought again
            const left = s.scenes.filter((x) => x.id in ops.current); // only those with a number: anything else might already have been started
            const r = left.length ? await sure(() => startScenes(s.engine, s.cast, s.engine === "stock" ? "" : latest.current.scenes.find((x) => x.clip?.ai)?.clip?.id || "", left, ops.current)).catch(() => null) : null;
            setS((o) => (o.filming === id ? { ...o, filming: r?.job || "" } : o)); if (!r) setErr("ሰርቨሩ ስለታደሰ የትዕይንት ሥራው ተቋርጧል። የቀሩትን ትዕይንቶች እንደገና ጀምር።"); return;
          }
          if (++miss > 5) { setS((o) => (o.filming === id ? { ...o, filming: "" } : o)); setErr(msg(e)); return; } }
        await new Promise((r) => setTimeout(r, 4000));
      }
    })();
    return () => { off = true; };
  }, [s.filming]);
  const scene = (id: string, x: Partial<Scene>) => { setJob(null); setS((o) => ({ ...o, scenes: o.scenes.map((y) => (y.id === id ? { ...y, ...x } : y)) })); };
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

  const project = useMemo<AdProject | null>(() => (s.voice && s.clips.length ? { product: tidy(p), clips: s.clips, voice: s.voice, style, scenes: style.story === "slideshow" ? [] : s.scenes } : null), [p, s.clips, s.voice, style, s.scenes]), planned = useMemo(() => project && plan(project), [project]);
  // the sound follows the picture: a new mix whenever the cuts, the music or the voice change
  useEffect(() => {
    if (s.step !== 2 || !project) return; let off = false;
    const t = setTimeout(() => sure(() => askMix(project)).then((r) => !off && setSound(r?.audio || "")).catch((e) => { if (!off) { setSound(""); setErr(msg(e)); } }), 500);
    return () => { off = true; clearTimeout(t); };
  }, [project, s.step]);
  const make = () => task("render", async () => {
    if (!project) return; const r = await sure(() => startRender(project)); if (r) setJob({ id: r.job, pct: 0 });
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
        } catch (e) { if ((e as { final?: boolean }).final || (e as { status?: number }).status === 410 || ++miss > 4) { put(null); setErr(msg(e)); return; } }
      }
    })();
    return () => { off = true; };
  }, [running, job?.id]);
  const tags = s.kit.hashtags.filter((h) => h.trim().length > 1), post = `${s.kit.caption}\n\n${tags.slice(0, 5).join(" ")}`.trim();
  const copy = async (what: string, v: string) => { try { await navigator.clipboard.writeText(v); setCopied(what); setTimeout(() => setCopied(""), 1800); } catch { setErr("መቅዳት አልተቻለም። ጽሑፉን ጫን ብለህ ምረጥና ቅዳ።"); } };
  const share = () => task("share", async () => {
    const f = new File([await (await fetch(media(job!.file!))).blob()], "glovas-ad.mp4", { type: "video/mp4" });
    if (!navigator.canShare?.({ files: [f] })) throw new Error("ይህ Browser በቀጥታ ማጋራት አይችልም። ቪዲዮውን አውርደህ በTikTok ክፈት።");
    try { await navigator.share({ files: [f] }); } catch (e) { if ((e as Error).name !== "AbortError") throw new Error("ማጋራት አልተሳካም። ቪዲዮውን አውርደህ በTikTok ክፈት።"); }
  });

  const okProduct = !!p.name.trim() && !!p.benefits.trim() && (p.cta === "shop" || p.cta === "organic" || !!p.contact.trim()), okScript = s.parts.every((x) => x.text.trim());
  const reach = [true, okProduct, !!project, !!project], live = s.parts.map((x) => guard(x.text, p).hits), odd = unknownNumbers(s.parts.map((x) => x.text), { ...p, benefits: `${p.benefits} ${tidy(p).discount}` });
  const words = s.parts.reduce((n, x) => n + x.text.split(/\s+/).filter(Boolean).length, 0), est = Math.round(words / (p.lang === "am" ? 1.85 : 3.05) + 2), secs = planned ? videoLength(planned) : 0;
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
            <h2>ከስክሪንሾት አንብብ</h2>
            <label className="drop small"><input type="file" accept="image/*" multiple disabled={!!busy} onChange={(e) => { addShots(e.target.files); e.target.value = ""; }} /><b>{busy === "read" ? "እያነበበ ነው…" : "የምርት ገጽ ወይም Review ስክሪንሾት ምረጥ"}</b><small>ስም፣ ዋጋ፣ ጥቅምና የReview ቁጥር በራሱ ይሞላል። እስከ 6 ምስል፤ በቪዲዮው ውስጥ አይገቡም።</small></label>
            {shots.length > 0 && <div className="shots">{shots.map((n) => <img key={n} src={media(n)} alt="የተነበበ ስክሪንሾት" />)}</div>}
            {readMsg && <p className="quiet" role="status">{readMsg}</p>}
          </section>
          <section>
            <Field label="የምርቱ ስም"><input value={p.name} maxLength={120} onChange={(e) => prod({ name: e.target.value })} placeholder="Portable Blender" /></Field>
            <div className="row"><Field label="ዋጋ"><input value={p.price} maxLength={30} onChange={(e) => prod({ price: e.target.value })} onBlur={() => prod({ price: money(p.price, p) })} placeholder="$19.99" /></Field><Field label="የቀድሞ ዋጋ"><input value={p.oldPrice} maxLength={30} onChange={(e) => prod({ oldPrice: e.target.value })} onBlur={() => prod({ oldPrice: money(p.oldPrice, p) })} placeholder="$32.99" /></Field></div>
            <Field label="ቅናሽ" hint={discountNote(p) || (tidy(p).discount ? `ባጁ ላይ «${tidy(p).discount}» ይታያል` : "ከላይ በባጅ ይታያል")}><input value={p.discount} maxLength={24} onChange={(e) => prod({ discount: e.target.value })} placeholder="40% OFF" /></Field>
            <Field label="ዋና ጥቅሞቹ ወይም መግለጫው" hint="በጥድፊያ የተጻፈ ማስታወሻም ይበቃል፤ AI ፊደሉን ያስተካክላል እንጂ አዲስ መረጃ አይፈጥርም"><textarea rows={5} value={p.benefits} maxLength={3000} onChange={(e) => prod({ benefits: e.target.value })} placeholder={"USB-C charging\nBlends a smoothie in 40 seconds\nFits a car cup holder"} /></Field>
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
            <Choice label="ገዢው ወዴት ይሂድ" value={p.cta} set={(cta) => prod({ cta })} items={[["shop", "TikTok Shop"], ["organic", "ኦርጋኒክ (ያለ ጋሪ)"], ["link", "ሊንክ"], ["phone", "ስልክ"]]} />
            {p.cta === "organic" && <p className="quiet">ቪዲዮው በኮሜንት ጥያቄ ያልቃል፤ የጋሪ ባጅ አይታይም።</p>}
            {p.lang === "am" && <Choice label="ገንዘብ" value={p.cur} set={(cur) => prod({ cur, ...Object.fromEntries((["price", "oldPrice"] as const).filter((k) => amount(p[k]) !== null).map((k) => [k, money(String(amount(p[k])), { cur })])) })} items={[["USD", "ዋጋው በ$"], ["ETB", "ዋጋው በብር"]]} />}
            {(p.cta === "link" || p.cta === "phone") && <Field label={p.cta === "phone" ? "ስልክ ቁጥር" : "ሊንክ"} hint="በቪዲዮው መጨረሻ ላይ ይታያል"><input value={p.contact} maxLength={80} inputMode={p.cta === "phone" ? "tel" : "url"} onChange={(e) => prod({ contact: e.target.value })} placeholder={p.cta === "phone" ? "+251 9…" : "myshop.com"} /></Field>}
            <Field label="የሱቁ ስም"><input value={p.shop} maxLength={40} onChange={(e) => prod({ shop: e.target.value })} /></Field>
            <details><summary>እውነተኛ ማስረጃ (አማራጭ)</summary>
              <Field label="የሽያጭ ወይም የአስተያየት መረጃ" hint="ካልሞላህ ቪዲዮው «ተወዳጅ»፣ «viral» ወይም «Trending» አይልም"><input value={p.proof} maxLength={300} onChange={(e) => prod({ proof: e.target.value })} placeholder="4.7 stars from 320 reviews" /></Field>
              <label className="check"><input type="checkbox" checked={p.limited} onChange={(e) => prod({ limited: e.target.checked })} /> ክምችቱ በእርግጥ ውስን ነው («before it sells out» ማለት ይችላል)</label>
            </details>
          </section>
          <div className="act"><button type="button" className="main" disabled={!okProduct || uploading || !!busy} onClick={() => go(1)}>{uploading ? "ፋይሎች እየተጫኑ ነው…" : "ወደ ስክሪፕት"}</button>{!okProduct && <small>ስሙንና ጥቅሞቹን{p.cta === "link" || p.cta === "phone" ? "፣ እንዲሁም ሊንኩን ወይም ስልኩን" : ""} አስገባ</small>}</div>
        </>}

        {s.step === 1 && <>
          <h1>ስክሪፕት</h1>
          <section><h2>የታሪክ ዘይቤ</h2><div className="cards" role="group" aria-label="የታሪክ ዘይቤ">{STYLES.map(([v, n, d]) => <button type="button" key={v} aria-pressed={style.story === v} disabled={!!busy} onClick={() => look({ story: v })}><b>{n}</b><small>{d}</small></button>)}</div></section>
          <button type="button" className={okScript ? "second" : "main"} disabled={!!busy} onClick={write}>{busy === "script" ? style.story === "slideshow" ? "Gemini እየጻፈ ነው…" : "ታሪኩን እየፈጠረ ነው…" : okScript ? (style.story === "slideshow" ? "ሌላ ስክሪፕት ጻፍ" : "ሌላ ታሪክ ፍጠር") : style.story === "slideshow" ? "ስክሪፕቱን በAI ጻፍ" : "ታሪኩን በAI ፍጠር"}</button>
          <Hits hits={hits} />
          <section className="script">
            {s.parts.map((x, i) => <label key={x.id}><span><b>{PART[x.id][0]}</b> {PART[x.id][1]}</span>
              <textarea rows={x.id === "demo" ? 4 : 2} lang={p.lang} value={x.text} maxLength={600} disabled={busy === "script"} onChange={(e) => text(x.id, e.target.value)} />
              {live[i].map((h, k) => <small className="warn" key={k}>«{h.found}» → «{h.safe}» ይሆናል · {h.why}</small>)}</label>)}
            {okScript && <p className={est < MIN_SEC || est > MAX_SEC ? "warn" : "quiet"}>በግምት {est} ሰከንድ{est < MIN_SEC ? "፤ ከ25 በታች ነው፣ ትንሽ ጨምር" : est > MAX_SEC ? "፤ ከ45 በላይ ነው፣ ትንሽ ቀንስ" : ""}</p>}
            {odd.length > 0 && <p className="warn">እነዚህ ቁጥሮች በምርቱ መረጃ ውስጥ የሉም፦ {odd.join("፣ ")}። ትክክል መሆናቸውን አረጋግጥ።</p>}
          </section>
          {storyOn && <section>
            <h2>ትዕይንቶች</h2>
            <div className="cards" role="group" aria-label="የትዕይንት ምንጭ">{ENGINES.map(([v, n, d]) => <button type="button" key={v} aria-pressed={s.engine === v} disabled={!!s.filming || !!busy} onClick={() => patch({ engine: v })}><b>{n}</b><small>{d}</small><em>{COST[v] ? `ወደ ${usd(COST[v] * s.scenes.filter((x) => x.kind === "story").length)}` : "$0"}</em></button>)}</div>
            {s.engine !== "stock" && ai && <p className="quiet">{ai.paidKey ? "" : "ይህ billing ያለው Google key ይፈልጋል (በRailway ላይ ADS_GEMINI_API_KEY)። ነጻው key ከሆነ ያለክፍያ ይቆማል። "}ዛሬ {usd(ai.spent)} ከ{usd(ai.daily)} ገደብ።</p>}
            {s.engine === "stock" && ai && !ai.stockVideo && <p className="quiet">አሁን የሚገኙት የሕዝብ ፎቶዎች ናቸው። ለነጻ ቪዲዮ በRailway ላይ PEXELS_API_KEY ጨምር (pexels.com/api፣ ነጻ)።</p>}
            <ol className="board">{s.scenes.map((x) => <li key={x.id}>
              <div className="thumb">{x.kind === "product" && !x.clip ? (s.clips[0] ? s.clips[0].kind === "photo" ? <img src={media(s.clips[0].id)} alt="" /> : <video src={`${media(s.clips[0].id)}#t=0.3`} muted playsInline preload="metadata" /> : null) : x.clip ? x.clip.kind === "photo" ? <img src={media(x.clip.id)} alt="" /> : <video src={`${media(x.clip.id)}#t=1`} muted playsInline preload="metadata" /> : <span>{s.filming && !s.sceneErr[x.id] ? "እየተሠራ…" : "—"}</span>}</div>
              <div><small>{PART[x.part][0]} · {x.own ? "የራስህ ፋይል" : x.kind === "product" ? "የራስህ ምርት" : x.clip ? (x.clip.ai ? "AI" : "ስቶክ") : "ታሪክ"}</small><p>{x.shot}</p>
                {s.sceneErr[x.id] && <small className="warn">{s.sceneErr[x.id]}</small>}
                {x.kind === "story" && <details><summary>መግለጫውን ቀይር</summary><textarea rows={3} lang="en" value={s.engine === "stock" ? x.search : x.prompt} maxLength={s.engine === "stock" ? 60 : 900} aria-label="የትዕይንቱ መግለጫ" onChange={(e) => scene(x.id, s.engine === "stock" ? { search: e.target.value } : { prompt: e.target.value })} /><button type="button" className="second" disabled={!!s.filming || !!busy} onClick={() => film([x])}>ይህን ብቻ ሥራ{COST[s.engine] ? ` · ${usd(COST[s.engine])}` : ""}</button></details>}
                <SceneMine scene={x} line={line(x)} disabled={!!s.filming || !!busy} set={(y) => scene(x.id, y)} /></div>
            </li>)}</ol>
            <button type="button" className={todo.length ? "main" : "second"} disabled={!!s.filming || !!busy || (!todo.length && !stories.length)} onClick={() => film(todo.length ? todo : stories)}>{s.filming ? "ትዕይንቶቹ እየተሠሩ ነው…" : `${todo.length ? "ትዕይንቶቹን ሥራ" : "ሁሉንም እንደገና ሥራ"}${COST[s.engine] ? ` · ወደ ${usd(COST[s.engine] * (todo.length || stories.length))}` : ""}`}</button>
            {s.filming && <p className="quiet">ገጹን ብትዘጋውም ይቀጥላል። እስከዚያ ድምፁን መፍጠር ትችላለህ።</p>}
            {!s.filming && todo.length > 0 && <p className="quiet">ያልተሠሩ ትዕይንቶች በምርትህ ምስል ይተካሉ።</p>}
          </section>}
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
          <Player project={planned!} sound={sound} />
          <div>
            <h1>ቅድመ-እይታ</h1>
            {(secs > MAX_SEC + 0.5 || secs < MIN_SEC) && <p className="warn">ቪዲዮው {Math.round(secs)} ሰከንድ ነው። ለ25–45 ሰከንድ ስክሪፕቱን {secs < MIN_SEC ? "አስረዝም" : "አሳጥር"}።</p>}
            {project.voice.engine !== "edge" && <p className="quiet">ይህ ድምፅ የቃል ሰዓት ስለሌለው captionዎቹ በግምት ተቀምጠዋል።</p>}
            <Hits hits={hits} />
            <section>
              <h2>ገጽታ</h2>
              <div className="swatches" role="group" aria-label="የcaption ቀለም">{ACCENTS.map(([c, n]) => <button type="button" key={c} aria-label={n} aria-pressed={style.accent === c} style={{ background: c }} onClick={() => look({ accent: c })} />)}</div>
              <Choice label="የክሊፕ ፍጥነት" value={style.pace} set={(pace) => look({ pace })} items={[["fast", "ፈጣን ቅይይር"], ["normal", "ረጋ ያለ"]]} />
              <Choice label="ሙዚቃ" value={style.music} set={(music) => look({ music })} items={[["cinematic", "Cinematic ሙዚቃ"], ["upbeat", "ፈጣን ሙዚቃ"], ["off", "ያለ ሙዚቃ"]]} />
              <label className="check"><input type="checkbox" checked={style.sfx} onChange={(e) => look({ sfx: e.target.checked })} /> የሽግግር ድምፆች (whoosh / impact)</label>
              {s.scenes.some((x) => x.clip?.ai) && <label className="check"><input type="checkbox" checked={style.aiLabel} onChange={(e) => look({ aiLabel: e.target.checked })} /> በAI ትዕይንቶች ላይ ትንሽ «AI» መለያ</label>}
              <label className="check"><input type="checkbox" checked={style.badgeOffer} disabled={!p.discount.trim()} onChange={(e) => look({ badgeOffer: e.target.checked })} /> የቅናሽ ባጅ</label>
              <label className="check"><input type="checkbox" checked={style.badgeTrending && !!p.proof.trim()} disabled={!p.proof.trim()} onChange={(e) => look({ badgeTrending: e.target.checked })} /> «{p.lang === "am" ? "ተወዳጅ" : "Trending"}» ባጅ{!p.proof.trim() && " (በደረጃ 1 ማስረጃ ይፈልጋል)"}</label>
              <label className="check"><input type="checkbox" checked={style.badgeCta && p.cta !== "organic"} disabled={p.cta === "organic"} onChange={(e) => look({ badgeCta: e.target.checked })} /> የግዢ ጥሪ ባጅ{p.cta === "organic" && " (በኦርጋኒክ አይታይም)"}</label>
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
            <Field label="Hashtags" hint={tags.length > 5 ? `TikTok 5 ብቻ ይቀበላል፤ የመጀመሪያዎቹ 5 ይቀዳሉ (አሁን ${tags.length})` : `${tags.length} ከ5 · 4 ከምርቱ ዘርፍ + የሱቅህ`}><textarea rows={2} value={s.kit.hashtags.join(" ")} onChange={(e) => patch({ kit: { ...s.kit, hashtags: e.target.value.split(" ") } })} /></Field>
            <button type="button" className="second" disabled={!post} onClick={() => copy("post", post)}>{copied === "post" ? "ተቀድቷል" : "ሁሉንም ቅዳ"}</button>
          </section>
          <section className="before">
            <h2>ከመለጠፍህ በፊት</h2>
            <ul>{(project.voice.engine !== "own" || s.scenes.some((x) => x.clip?.ai)) && <li>{s.scenes.some((x) => x.clip?.ai) ? "ትዕይንቶቹና ድምፁ በAI ስለተሠሩ" : "ድምፁ በAI የተሠራ ስለሆነ"} በTikTok ላይ <b>AI-generated content</b> የሚለውን አብራ።</li>}<li><b>Content disclosure</b> ላይ ምርት እያስተዋወቅህ መሆኑን ግለጽ።</li>{p.cta === "shop" && <li>ምርቱን ከቪዲዮው ጋር አያይዝ፤ አለበለዚያ የግዢ ቁልፉ አይታይም።</li>}{p.cta === "organic" && <li>ለኮሜንት ጥያቄው የመጀመሪያውን ምላሽ ራስህ ጻፍ፤ ውይይቱን ይጀምራል።</li>}{(p.cta === "link" || p.cta === "phone") && <li>ይህን ቪዲዮ ለTikTok Shop አትጠቀምበት፤ ገዢውን ወደ ውጭ ይመራል።</li>}<li>ዋጋውና ቅናሹ ከምርቱ ገጽ ጋር አንድ መሆኑን አረጋግጥ።</li></ul>
          </section>
          <button type="button" className="link" disabled={!!busy} onClick={() => { if (confirm("አሁን ያለው ምርት፣ ክሊፕና ስክሪፕት ከዚህ ገጽ ይጠፋል። አዲስ ልጀምር?")) { setS({ ...START, product: { ...START.product, shop: p.shop, lang: p.lang, cur: p.cur, cta: p.cta }, style, engine: s.engine, voiceId: s.voiceId }); setHits([]); setShots([]); setReadMsg(""); setSound(""); window.scrollTo(0, 0); } }}>አዲስ ማስታወቂያ ጀምር</button>
        </>}
      </main>
    </div>
  );
}
