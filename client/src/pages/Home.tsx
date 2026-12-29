import { useEffect, useMemo, useRef, useState } from "react";
import { speakAm } from "@shared/amSpeak";
import { ComplianceGate, type GatePayload } from "@/components/ComplianceGate";
import { useQuery } from "@tanstack/react-query";
import { queryClient, apiRequest, API_BASE, authHeaders } from "@/lib/queryClient";
import type { Project } from "@shared/schema";
import { isNetworkProject } from "@/lib/projectScope";
import {
  presenterId, type ProjectData, type Script, type Check, emptyProject, postCached, buildSegments, scoreHook, scriptText, postJSON, VOICES, EDGE_VOICES, edgeVoiceId, media,
  sanitizeProject, stripSource, scriptParts, segmentsFromTimings, fullScript, readSecs, cleanNewsText, detectSource, api, LANGUAGES, FONTS, PLATFORMS, UPLOAD_LINKS, defaultAvatar, defaultAvatarB,
  featuresOf, personalModel, ROLES, type Me, type Metric, type Avatar, type Prediction,
  PRESENTERS, anchorViewOf, anchorName, lowerThirdFor, anchorFull, ctaWithSignOff, ctaSpeaker, DEFAULT_A, DEFAULT_B, type AnchorView, BACKDROPS, BG_COLORS, DESKS, deskOf, ALL_PLATFORMS, platformsOf, defaultBackdrop, stockUrl,
  catOf, type AmRead, sponsorOf, overlayOf, backdropUrl, LIVE_STUDIO_URL, isLockedStudio,
} from "@/lib/studio";
import { LIGHTING } from "@/components/studioScene";
import { Preview, type PreviewHandle, renderThumbnail } from "@/components/Preview";
import { ToolsSheet, type ToolsTab } from "@/components/ToolsSheet";
import { AmNewsroomPanel, type AmStory } from "@/components/AmNewsroomPanel";
import { AmProofBar } from "@/components/AmProofBar";
import { ViralDirectorPanel, originalityOk } from "@/components/ViralDirectorPanel";
import { PublishToSite, siteCategory } from "@/components/PublishToSite";
import { CategoryTabs, EvidencePanel, BroadcastPanel, checkCategory, type Guard, type RadarItem } from "@/components/MizanPanels";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { MusicPanel } from "@/components/MusicPanel";
import { MusicStudio } from "@/components/MusicStudio";
import { PrankStudio } from "@/components/PrankStudio";
import { ViralKit } from "@/components/ViralKit";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { shareVideoFile, shareReadyFile, prefetchVideoFile } from "@/lib/share";
import { ClipsPanel } from "@/components/ClipsPanel";
import { VoiceRecorder } from "@/components/VoiceRecorder";
import { reportExport, useOnPageHidden } from "@/lib/exportStatus";
import { mediaLabelOf } from "@shared/viralPlan";
import { safeTop } from "@/components/broadcast";
import { CameraTeleprompter } from "@/components/CameraTeleprompter";
import {
  Sparkles, TrendingUp, FileText, Mic, Film, ShieldCheck, CheckCircle2, FolderOpen, UserCog, Loader2, Wand2,
  RefreshCw, Upload, Download, ExternalLink, Copy, AlertTriangle, XCircle, Circle, Plus, Trash2, Lock,
  LayoutGrid, Music, ImageIcon, Video, Scissors, MessageSquare, CalendarDays, BarChart3, Send, Gauge, Users,
  Drama, Flame,
} from "lucide-react";

/** Normalise hashtags: one complete word per tag, leading #, no duplicates (never cut words). */
function cleanTags(tags: any): string[] {
  const out: string[] = [];
  (Array.isArray(tags) ? tags : String(tags || "").split(/[\s,]+/)).forEach((t: any) => {
    String(t || "").split(/[\s,]+/).forEach((w) => {
      const v = w.trim().replace(/^#+/, "").replace(/[.,;:!?።፣]+$/, "");
      if (v && !out.some((o) => o.toLowerCase() === `#${v}`.toLowerCase())) out.push(`#${v}`);
    });
  });
  return out;
}

type Topic = { title: string; angle: string; why: string; trend: string | null; format: string };
const STEPS = [
  { id: 1, label: "ርዕስ", icon: TrendingUp },
  { id: 2, label: "ስክሪፕት", icon: FileText },
  { id: 3, label: "ድምጽና ስቱዲዮ", icon: Mic },
  { id: 4, label: "አርትዖት", icon: Film },
  { id: 5, label: "ፍተሻ", icon: ShieldCheck },
  { id: 6, label: "ማጽደቅ", icon: CheckCircle2 },
];

function normalizeSpeakers(s: Script, studio: string): Script {
  if (studio !== "panel") return s;
  const n = 2 + (s.body?.length || 0);
  const sp = Array.from({ length: n }, (_, i) => (s.speakers?.[i] === "A" || s.speakers?.[i] === "B" ? s.speakers[i] : i % 2 ? "B" : "A")) as ("A" | "B")[];
  return { ...s, speakers: sp };
}

/** A/B test: is the B-hook about another story? (shares almost no words with the current script) */
function staleHookB(d: ProjectData): boolean {
  if (!d.variantB || !d.script) return false;
  const keys = (x: string) => new Set(String(x).toLowerCase().replace(/[^0-9a-z\u00c0-\u024f\u1200-\u137f\s]/g, " ").split(/\s+/).filter((w) => w.length >= 3));
  const b = keys(d.variantB), all = keys([d.script.title, d.script.hook, ...(d.script.body || [])].join(" "));
  if (b.size < 2) return false;
  let n = 0; b.forEach((w) => { if (all.has(w)) n++; });
  return n / b.size < 0.15;
}
/** Script from transcript lines: first line hook, last line CTA. */
function scriptFromLines(lines: { start?: number; end?: number; text: string }[], title: string): Script {
  const L = lines.map((l) => l.text.trim()).filter(Boolean);
  if (L.length === 1) return { title, hook: L[0], body: [], cta: "" };
  if (L.length === 2) return { title, hook: L[0], body: [], cta: L[1] };
  return { title, hook: L[0], body: L.slice(1, -1), cta: L[L.length - 1] };
}

async function uploadFile(file: File, opts: { clean?: boolean; remux?: boolean } = {}): Promise<any> {
  const ext = (file.name.split(".").pop() || file.type.split("/")[1] || "bin").toLowerCase();
  const r = await fetch(`${API_BASE}/api/upload?ext=${encodeURIComponent(ext)}${opts.clean ? "&clean=1" : ""}${opts.remux ? "&remux=1" : ""}`, { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file });
  if (!r.ok) { let m = r.statusText; try { m = (await r.json()).message; } catch {} throw new Error(m); }
  return r.json();
}

/** "ማስታወቂያ / Sponsor Ad": sponsor photo or clip + short ad text, shown as a mid-roll break and/or a rotating card. */
function SponsorPanel({ sp, onChange }: { sp?: ProjectData["sponsor"]; onChange: (sp: NonNullable<ProjectData["sponsor"]>) => void }) {
  const v = sp || {};
  const set = (p: Partial<NonNullable<ProjectData["sponsor"]>>) => onChange({ midroll: true, banner: true, secs: 4, ...v, ...p });
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  return (
    <div className="space-y-2 rounded-lg border border-border p-3" data-testid="group-sponsor">
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-medium">ማስታወቂያ / Sponsor Ad</div>
        <Switch checked={!!v.on} onCheckedChange={(on) => set({ on })} data-testid="switch-sponsor" />
      </div>
      {v.on && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            {v.url ? (v.isVideo
              ? <video src={media(v.url)} muted playsInline className="h-16 w-12 rounded object-cover" data-testid="video-sponsor" />
              : <img src={media(v.url)} alt="sponsor" className="h-16 w-12 rounded object-cover" data-testid="img-sponsor" />) : null}
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-3 py-2 text-xs" data-testid="button-sponsor-upload">
              {busy ? "እየተጫነ ነው..." : v.url ? "ምስል/ቪዲዮ ቀይር" : "የስፖንሰር ምስል ወይም ቪዲዮ ጫን"}
              <input type="file" accept="image/*,video/*" className="hidden" onChange={async (e) => {
                const f = e.target.files?.[0]; if (!f) return; setBusy(true);
                try { const r = await uploadFile(f); set({ url: r.url, isVideo: !!r.isVideo || f.type.startsWith("video/") }); }
                catch (er: any) { toast({ title: "መጫን አልተቻለም", description: String(er?.message || er), variant: "destructive" }); }
                finally { setBusy(false); e.target.value = ""; }
              }} />
            </label>
            {v.url && <button type="button" className="text-xs text-muted-foreground underline" onClick={() => set({ url: "", isVideo: false })} data-testid="button-sponsor-remove">አስወግድ</button>}
          </div>
          <Input value={v.name || ""} onChange={(e) => set({ name: e.target.value })} placeholder="የስፖንሰሩ ስም (ለምሳሌ፦ Negisu Call)" data-testid="input-sponsor-name" />
          <Input value={v.text || ""} onChange={(e) => set({ text: e.target.value })} placeholder="የማስታወቂያ ጽሑፍ (አማርኛ)፦ ለምሳሌ «ወልቃይት ገበያ — አሁኑኑ ይዘዙ!»" maxLength={90} data-testid="input-sponsor-text" />
          <Input value={v.textEn || ""} onChange={(e) => set({ textEn: e.target.value })} placeholder="English line (optional)" maxLength={80} data-testid="input-sponsor-text-en" />
          <label className="flex items-center justify-between gap-2 text-xs">በመሃል የማስታወቂያ ዕረፍት (~15ኛው ሰከንድ፣ ድምጹ ቆም ይላል)
            <Switch checked={v.midroll !== false} onCheckedChange={(midroll) => set({ midroll })} data-testid="switch-sponsor-midroll" /></label>
          {v.midroll !== false && (
            <div className="flex items-center justify-between gap-2 text-xs">የዕረፍቱ ርዝመት
              <div className="flex gap-1">{[3, 4, 5].map((n) => (
                <button key={n} type="button" onClick={() => set({ secs: n })} className={`rounded-full border px-3 py-1 ${(v.secs ?? 4) === n ? "border-primary bg-primary text-primary-foreground" : "border-border"}`} data-testid={`button-sponsor-secs-${n}`}>{n} ሰ.</button>
              ))}</div>
            </div>
          )}
          <label className="flex items-center justify-between gap-2 text-xs">የሚዞር የስፖንሰር ካርድ (በየ24 ሰከንዱ ለ6 ሰከንድ)
            <Switch checked={v.banner !== false} onCheckedChange={(banner) => set({ banner })} data-testid="switch-sponsor-banner" /></label>
          <p className="text-xs text-muted-foreground">ይህ ስፖንሰር ለአዲስ ቪዲዮዎችም በራሱ ይቀመጣል። የተከፈለበት ማስታወቂያ ከሆነ በመግለጫው ውስጥ #ad ወይም «Paid partnership» መጨመርን አትርሳ።</p>
        </div>
      )}
    </div>
  );
}

function Logo() {
  return (
    <svg viewBox="0 0 32 32" className="h-8 w-8" aria-label="ስቱዲዮ ሎጎ">
      <rect x="2" y="2" width="28" height="28" rx="8" fill="hsl(var(--primary))" />
      <path d="M12 10.5v11l9-5.5z" fill="#E0B53A" />
      <path d="M8 24h16" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { t: string; c: string }> = {
    draft: { t: "ረቂቅ", c: "bg-secondary text-secondary-foreground" },
    review: { t: "ለግምገማ", c: "bg-accent text-accent-foreground" },
    approved: { t: "ጸድቋል", c: "bg-primary text-primary-foreground" },
    exported: { t: "ተዘጋጅቷል", c: "bg-primary text-primary-foreground" },
    changes: { t: "ማስተካከያ ተጠይቋል", c: "bg-destructive/15 text-destructive" },
  };
  const m = map[status] || map.draft;
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${m.c}`} data-testid="status-project">{m.t}</span>;
}

export default function Home() {
  const { toast } = useToast();
  const [musicOpen, setMusicOpen] = useState(false);
  const [prankOpen, setPrankOpen] = useState(false);
  const [viralOpen, setViralOpen] = useState(false);
  const [mode, setMode] = useState<"guided" | "pro">("guided");
  const [step, setStep] = useState(1);
  const [pid, setPid] = useState<number | null>(null);
  const [cgToken, setCgToken] = useState<string | null>(null); // TikTok Compliance Gate: signed "allowed" token (none = locked)
  const cgH = (): Record<string, string> => (cgToken ? { "x-compliance": cgToken } : {});
  const [data, setData] = useState<ProjectData>(emptyProject());
  const [status, setStatus] = useState("draft");
  const [predicting, setPredicting] = useState(false);
  const [publishRes, setPublishRes] = useState<{ platform: string; ok: boolean; mode: string; message: string; ref?: string }[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [customTopic, setCustomTopic] = useState("");
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [brandOpen, setBrandOpen] = useState(false);
  const [oneClick, setOneClick] = useState<{ step: string; done: string[] } | null>(null);
  const [renderP, setRenderP] = useState<number | null>(null);
  const [renderStage, setRenderStage] = useState("");
  // finished video kept in memory, so the share tap can call navigator.share immediately (Android "Permission denied" fix)
  const readyFile = useRef<{ name: string; file: File | null; busy?: boolean; asked?: boolean } | null>(null);
  const prefetchShare = (name: string) => { if (!name || readyFile.current?.name === name) return; readyFile.current = { name, file: null, busy: true };
    void prefetchVideoFile(name).then((f) => { if (readyFile.current?.name === name) { const waiting = !!readyFile.current.asked; readyFile.current = { name, file: f, busy: false }; if (waiting && f) toast({ title: "ዝግጁ ነው ✅", description: "አሁን «አጋራ»ን ይንኩ — የማጋሪያ ዝርዝሩ ይከፈታል።" }); } }); };
  /** the in-memory file for this video, and whether it is still being prepared (then the tap waits instead of downloading) */
  const shareFile = (name: string) => { const r = readyFile.current; if (r?.name !== name) { prefetchShare(name); if (readyFile.current) readyFile.current.asked = true; return { file: null, pending: true }; } if (r.busy) r.asked = true; return { file: r.file, pending: !!r.busy }; };
  const cancelRender = useRef(false);
  const [download, setDownload] = useState<string>("");
  const preview = useRef<PreviewHandle>(null);
  // export progress for the floating bar shown on other pages; a plain preview pauses when this page is left (an export never does)
  useEffect(() => { reportExport("am", renderP !== null ? { pct: Math.round(Math.max(0, Math.min(1, renderP)) * 100), label: renderStage || "ቪዲዮ እየተዘጋጀ ነው" } : null); }, [renderP, renderStage]);
  useOnPageHidden("am", () => { if (renderP === null) preview.current?.stop(); });
  const loaded = useRef(false);
  // proposal features
  const [me, setMe] = useState<Me>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [toolsTab, setToolsTab] = useState<ToolsTab>("calendar");
  const [longText, setLongText] = useState("");
  /** Full Mode only: Gemini's tap-to-select title / hook ideas (never changes the body or CTA) */
  const [fullSugg, setFullSugg] = useState<{ titles: string[]; hooks: string[] } | null>(null);
  const [audienceText, setAudienceText] = useState("");
  const [themes, setThemes] = useState<string[]>([]);
  const [uploaded, setUploaded] = useState<{ url: string; isVideo: boolean; isAudio: boolean; audioUrl: string; duration: number } | null>(null);
  const [clipPrompt, setClipPrompt] = useState("");
  const [comment, setComment] = useState("");
  const [replyOut, setReplyOut] = useState<{ replies: string[]; flag: string } | null>(null);
  const [metricForm, setMetricForm] = useState({ views: "", retention: "", likes: "", shares: "", comments: "", variant: "A" });
  const [library, setLibrary] = useState<{ name: string; text: string }[]>([]);
  const [newTpl, setNewTpl] = useState({ name: "", text: "" });
  const [reviewComment, setReviewComment] = useState("");
  const [downloadName, setDownloadName] = useState("");
  useEffect(() => { if (downloadName) prefetchShare(downloadName); }, [downloadName]); // eslint-disable-line react-hooks/exhaustive-deps
  // title / caption / hashtags that belong to the finished video (news, prank or lyrics video), so the Post screen is never empty
  type PostMeta = { name: string; title: string; caption: string; hashtags: string[]; external?: boolean; cg?: string };
  const [postMeta, setPostMeta] = useState<PostMeta | null>(null);
  const [postAsk, setPostAsk] = useState(false);
  const [guard, setGuard] = useState<Guard>(null);
  const pendingGen = useRef(false);

  const { data: allProjects = [] } = useQuery<Project[]>({ queryKey: ["/api/projects"] });
  const projects = useMemo(() => allProjects.filter((p) => !isNetworkProject(p)), [allProjects]); // Mizan Network videos stay in their own studio
  const trends = useQuery<any>({ queryKey: ["/api/trends"], staleTime: 10 * 60 * 1000 });
  const authStatus = useQuery<{ hasUsers: boolean }>({ queryKey: ["/api/auth/status"] });
  const consents = useQuery<any[]>({ queryKey: ["/api/consents"] });
  const metrics = useQuery<Metric[]>({ queryKey: ["/api/metrics"] });
  const tiktokStatus = useQuery<any>({ queryKey: ["/api/tiktok/status"] });
  const socialStatus = useQuery<any>({ queryKey: ["/api/social/status"] });
  useEffect(() => { api<{ value: any }>("GET", "/api/settings/library").then((r) => setLibrary(Array.isArray(r.value) ? r.value : [])).catch(() => {}); }, []);
  const saveLibrary = (l: { name: string; text: string }[]) => { setLibrary(l); api("PUT", "/api/settings/library", { value: l }).catch(() => {}); };
  useEffect(() => { if (me && !data.approval.approved && data.approval.by !== me.name && (me.role === "approver" || me.role === "admin")) setData((x) => ({ ...x, approval: { ...x.approval, by: me.name } })); }, [me, pid]);

  // initial project
  useEffect(() => {
    if (loaded.current || !projects) return;
    if (projects.length) { openProject(projects[0]); loaded.current = true; }
    else if (queryClient.getQueryState(["/api/projects"])?.status === "success") { loaded.current = true; newProject(); }
  }, [projects]);

  function openProject(p: Project) {
    setPid(p.id); setStatus(p.status);
    let d: ProjectData;
    try { d = sanitizeProject({ ...emptyProject(), ...JSON.parse(p.data) }); } catch { d = emptyProject(); }
    setData(d);
    if (d.audioUrl && !d.duration) {
      const name = d.audioUrl.split("/").pop();
      fetch(`${API_BASE}/api/duration/${name}`).then((r) => r.json()).then((j) => {
        const dur = Number(j?.duration);
        if (Number.isFinite(dur) && dur > 0) setData((x) => (x.audioUrl === d.audioUrl ? { ...x, duration: dur, segments: x.script ? buildSegments(x.script, dur) : x.segments } : x));
      }).catch(() => {});
    }
    setTopics([]); setDownload(""); setDownloadName(""); setUploaded(null); setReplyOut(null); setStep(1);
  }
  async function newProject() {
    const brand = data.brand;
    let sponsor: ProjectData["sponsor"]; try { sponsor = JSON.parse(localStorage.getItem("sponsorDefault") || "null") || undefined; } catch {}
    const fresh = { ...emptyProject(), brand, ...(sponsor ? { sponsor } : {}) }; // the saved sponsor carries over to every new video
    const r = await apiRequest("POST", "/api/projects", { title: "አዲስ ቪዲዮ", status: "draft", data: JSON.stringify(fresh) });
    const p: Project = await r.json();
    await queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
    openProject(p);
    setProjectsOpen(false);
  }
  async function deleteProject(id: number) {
    await apiRequest("DELETE", `/api/projects/${id}`);
    await queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
    if (id === pid) { const rest = projects.filter((p) => p.id !== id); rest.length ? openProject(rest[0]) : newProject(); }
  }

  // autosave
  useEffect(() => {
    if (!pid) return;
    const t = setTimeout(async () => {
      await apiRequest("PATCH", `/api/projects/${pid}`, { title: data.script?.title || data.topic || "አዲስ ቪዲዮ", status, data });
      queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
    }, 700);
    return () => clearTimeout(t);
  }, [data, status, pid]);

  const up = (patch: Partial<ProjectData>) => setData((d) => ({ ...d, ...patch }));
  // picking an anchor also fills the lower-third name + title (still editable for a special broadcast)
  const pickAnchor = (key: "stockA" | "stockB", id: string) => setData((d) => ({ ...d, [key]: id, ...lowerThirdFor(d, key === "stockA" ? "A" : "B", id) }));
  // first time a studio with stock anchors is used: show their full names/titles in the lower-third fields
  useEffect(() => {
    if (data.studio === "solo") return;
    setData((d) => {
      let x = d;
      if (!d.style.lowerName && !d.presenterUrl && !d.presenterVideoUrl) x = { ...x, ...lowerThirdFor(x, "A", d.stockA || DEFAULT_A) };
      if (d.studio === "panel" && !d.style.nameB && !d.presenterBUrl) x = { ...x, ...lowerThirdFor(x, "B", d.stockB || DEFAULT_B) };
      return x;
    });
  }, [data.studio, pid]);
  // every script ends with the reading anchor's Mizan Media sign-off ("እኔ … ነበርኩ። …") — follows anchor/name changes
  useEffect(() => {
    const s = data.script;
    if (!s || (data.language && data.language !== "am")) return;
    const want = ctaWithSignOff(s.cta, anchorFull(data, ctaSpeaker(s)), s.ctaCustom);
    if (want === s.cta) return;
    setData((d) => (d.script ? { ...d, script: { ...d.script, cta: want } } : d));
    // the voice was made with the old sign-off: say so, otherwise the anchor reads a different name than the screen shows
    if (data.audioUrl && !data.ownVoice) toast({ title: "የስንብት መስመሩ ተቀይሯል", description: "አዲሱ ስም እንዲነበብ ድምፁን እንደገና ፍጠር (ደረጃ 3)።" });
  }, [data.script, data.style.lowerName, data.style.nameB, data.stockA, data.stockB, data.language, data.presenterVideoUrl]);
  const invalidateApproval = (d: ProjectData): Partial<ProjectData> => (d.approval.approved ? { approval: { ...d.approval, approved: false, at: "" } } : {});

  async function run<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(label);
    try { return await fn(); }
    catch (e: any) { toast({ title: "ስህተት ተከስቷል", description: String(e.message || e).slice(0, 200), variant: "destructive" }); }
    finally { setBusy(null); }
  }

  // --- actions
  const suggestTopics = (d = data) => run("topics", async () => {
    const r = await postJSON<{ topics: Topic[] }>("/api/topics", { niche: d.niche, brand: d.brand });
    setTopics(r.topics || []); return r.topics || [];
  });
  const genScript = (d = data, topic = d.topic) => run("script", async () => {
    const template = library.find((t) => t.name === d.template)?.text || "";
    const s0 = await postJSON<Script>("/api/script", { topic, brand: d.brand, seconds: d.seconds, studio: d.studio, language: d.language || "am", template, category: d.category || "", source: d.newsSource || null, evidence: (d.evidence || []).map((e) => ({ desc: e.desc, note: e.note })) });
    const s = signScript(d, normalizeSpeakers(await polishAm(s0, d), d.studio));
    const segs = buildSegments(s, 0);
    setData((x) => ({ ...x, script: s, segments: segs, audioUrl: "", duration: 0, ownVoice: false, prediction: null, ...invalidateApproval(x) }));
    setStatus("draft");
    return s;
  });
  // the anchor's Mizan Media sign-off must be IN the script before it is read aloud (not only after a re-render)
  /** 2nd pass: the Amharic broadcast editor (server, free Gemini). Never blocks — on any error the script is kept as it is. */
  const polishAm = async (sc: Script, d: ProjectData): Promise<Script> => {
    if (d.language && d.language !== "am") return sc;
    try { const r = await postJSON<{ script: Script }>("/api/amharic/polish", { script: sc }); return r?.script && Array.isArray(r.script.body) && r.script.body.length ? { ...sc, ...r.script } : sc; }
    catch { return sc; }
  };
  /** «አማርኛውን አርም»: run only the editor on the current (possibly hand-edited) script and show the clean text */
  const polishNow = () => run("polish", async () => {
    const sc = data.script; if (!sc) return;
    const r = await postJSON<{ script: Script; changed: number; ai: boolean }>("/api/amharic/polish", { script: sc });
    if (!r?.script) return;
    const s = { ...sc, ...r.script };
    setData((x) => ({ ...x, script: s, segments: buildSegments(s, 0), audioUrl: "", duration: 0, ownVoice: false, ...invalidateApproval(x) }));
    toast({ title: r.changed ? `✅ አማርኛው ታርሟል (${r.changed} መስመር)` : "✅ አማርኛው ንጹህ ነው — ምንም አልተለወጠም", description: r.ai ? "ጽሑፉን ይመልከቱ፤ ከዚያ «ድምጽ ፍጠር»ን ይጫኑ።" : "AI አርታዒው አሁን አልተገኘም፤ ቋሚ ሕጎቹ ብቻ ተተግብረዋል።" });
  });
  const signScript = <T extends Script | null | undefined>(d: ProjectData, sc: T): T =>
    !sc || (d.language && d.language !== "am") ? sc : ({ ...sc, cta: ctaWithSignOff(sc.cta, anchorFull(d, ctaSpeaker(sc)), sc.ctaCustom) } as T);
  const genVoice = (d = data, s0 = d.script) => run("tts", async () => {
    const s = signScript(d, s0);
    // Full Mode (Amharic): only the text the voice reads is normalised — script, subtitles and lower-thirds stay as written
    const fullAm = !!d.fullMode && (d.language || "am") === "am";
    const say = (t: string) => (fullAm ? speakAm(t) : t);
    if (!s) throw new Error("መጀመሪያ ስክሪፕት ፍጠር");
    if (d.studio === "panel") {
      const sp = normalizeSpeakers(s, "panel");
      const lines = scriptParts(sp).map((p) => ({ speaker: p.speaker || "A", text: say(p.text) }));
      const r = await postJSON<{ url: string; duration: number; timings: { start: number; end: number }[] | null }>("/api/dialogue", { lines, voices: { A: d.voice, B: d.voiceB || "charon" }, engine: d.ttsEngine || "edge", polish: true, calm: fullAm });
      const dur = Number(r.duration) || 0;
      setData((x) => ({ ...x, script: sp, audioUrl: r.url, duration: dur, ownVoice: false, segments: r.timings ? segmentsFromTimings(sp, r.timings) : buildSegments(sp, dur), ...invalidateApproval(x) }));
      return r.url;
    }
    if (d.seconds > 60 || scriptText(s).length > 2400) {
      const parts = scriptParts(s);
      const r = await postJSON<{ url: string; duration: number; timings: { start: number; end: number }[] }>("/api/tts-long", { lines: parts.map((p) => say(p.text)), voice: d.voice, engine: d.ttsEngine || "edge", polish: true, calm: fullAm });
      const dur = Number(r.duration) || 0;
      setData((x) => ({ ...x, script: s, audioUrl: r.url, duration: dur, ownVoice: false, segments: r.timings?.length === parts.length ? segmentsFromTimings(s, r.timings) : buildSegments(s, dur), ...invalidateApproval(x) }));
      return r.url;
    }
    const r = await postJSON<{ url: string; duration?: number }>("/api/tts", { text: say(scriptText(s)), voice: d.voice, engine: d.ttsEngine || "edge", polish: true, calm: fullAm });
    const measured = await new Promise<number>((res) => {
      const a = new Audio(); a.crossOrigin = "anonymous"; a.preload = "metadata";
      const t = setTimeout(() => res(0), 8000);
      a.onloadedmetadata = () => { clearTimeout(t); res(Number.isFinite(a.duration) ? a.duration : 0); };
      a.onerror = () => { clearTimeout(t); res(0); }; a.src = media(r.url);
    });
    const dur = r.duration && Number.isFinite(r.duration) && r.duration > 0 ? r.duration : measured;
    setData((x) => ({ ...x, script: s, audioUrl: r.url, duration: dur, ownVoice: false, segments: buildSegments(s, dur), ...invalidateApproval(x) }));
    return r.url;
  });
  const genBg = (d = data, asBackdrop = true) => run("image", async () => {
    const r = await postJSON<{ url: string }>("/api/image", { studio: d.studio, topic: d.script?.title || d.topic });
    up({ bgUrl: r.url, ...(asBackdrop ? { backdrop: "ai" } : {}) }); return r.url;
  });
  const runCheck = (d = data, s = d.script) => run("check", async () => {
    if (!s) throw new Error("መጀመሪያ ስክሪፕት ፍጠር");
    const text = scriptText(s);
    const c = await postJSON<Check>("/api/check", { script: text, platform: d.schedule?.platform || "TikTok", platforms: platformsOf(d), language: d.language || "am" });
    c.hashtags = cleanTags(c.hashtags);
    setData((x) => ({ ...x, check: c, checkedText: text, ...invalidateApproval(x) }));
    predictFor(d, s).catch(() => {}); // the forecast appears automatically after every check
    return c;
  });

  // ----- proposal feature actions
  const longTextToScript = () => run("longtext", async () => {
    if (data.fullMode) {
      // Full / No-Cut: every sentence of the text is read — no AI shortening; the video length follows the text
      const s0 = fullScript(longText, (data.language || "am") === "am" ? "" : "Follow Mizan Media for more news."); // Amharic: the presenter's sign-off alone (no doubled "ለተጨማሪ ዜናዎች…")
      const s1 = signScript(data, normalizeSpeakers(s0, data.studio));
      const secs = Math.max(30, readSecs(s1));
      const src = detectSource(longText); // the story's own source → Heal Patrol rule 14 (one tap "ምንጩን በራስ-ሰር ጨምር")
      setData((x) => ({ ...x, topic: s1.title, script: s1, seconds: Math.max(x.seconds, secs), segments: buildSegments(s1, 0), audioUrl: "", duration: 0, ownVoice: false, variantB: "", activeVariant: "A",
        ...(src && !x.newsSource?.source ? { newsSource: { title: s1.title, source: src, link: "", at: new Date().toISOString() } } : {}), ...invalidateApproval(x) }));
      setFullSugg(null);
      if ((data.language || "am") === "am") postJSON<{ titles: string[]; hooks: string[] }>("/api/amharic/full-suggest", { text: longText })
        .then((r) => { if (r && (r.titles?.length || r.hooks?.length)) setFullSugg({ titles: r.titles || [], hooks: r.hooks || [] }); }).catch(() => {}); // silent: Full Mode never waits for it
      toast({ title: "ሙሉ ጽሑፉ ገብቷል (Full Mode)", description: `${s1.body.length + 2} መስመሮች · ≈ ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")} — ምንም አልተቆረጠም። አሁን «ድምፅ ፍጠር»።` });
      setStep(2);
      return;
    }
    const s0 = await postJSON<Script>("/api/script-from-text", { text: cleanNewsText(longText).join("\n") || longText, brand: data.brand, seconds: data.seconds, studio: data.studio, language: data.language || "am" });
    const s1 = signScript(data, normalizeSpeakers(s0, data.studio));
    setData((x) => ({ ...x, topic: s1.title, script: s1, segments: buildSegments(s1, 0), audioUrl: "", duration: 0, ownVoice: false, variantB: "", activeVariant: "A", ...invalidateApproval(x) }));
    setStep(2);
  });
  const uploadMedia = (file: File) => run("media-upload", async () => {
    const r = await uploadFile(file);
    setUploaded(r);
    if (r.isVideo) up({ bgVideoUrl: r.url });
    if (r.audioUrl) setData((x) => ({ ...x, audioUrl: r.audioUrl, duration: Number(r.duration) || 0, ownVoice: true, segments: x.script ? buildSegments(x.script, Number(r.duration) || 0) : x.segments, ...invalidateApproval(x) }));
    toast({ title: r.isVideo ? "ቪዲዮው ተጭኗል" : "ድምጹ ተጭኗል", description: "ድምጹ የቪዲዮው ድምጽ ሆኗል። አሁን ጽሑፉን ማውጣት ትችላለህ።" });
  });
  // "የራስህ ድምፅ": recorded / uploaded journalist voice → cleaned on the server → the video's voice track
  const applyOwnVoice = (file: File) => run("own-voice", async () => {
    const r = await uploadFile(file, { clean: true });
    if (!r.audioUrl) throw new Error("ድምፁን ማንበብ አልተቻለም፤ mp3 ወይም m4a ፋይል ሞክር።");
    const dur = Number(r.duration) || 0;
    setData((x) => ({ ...x, audioUrl: r.audioUrl, duration: dur, ownVoice: true, segments: x.script ? buildSegments(x.script, dur) : x.segments, ...invalidateApproval(x) }));
    toast({ title: "ድምፅህ ገብቷል ✅", description: `${dur.toFixed(1)} ሰከንድ · ንዑስ-ርዕሶቹ በድምፅህ ርዝመት ተቀናብረዋል።` });
  });
  // "በካሜራ ቅዳ": camera take → seekable MP4 (anchor slot) + cleaned voice track (narration clock)
  const applyCameraTake = async (file: File) => {
    const r = await uploadFile(file, { clean: true, remux: true });
    if (!r.audioUrl) throw new Error("ከቪዲዮው ድምፅ ማውጣት አልተቻለም፤ እንደገና ሞክር።");
    const dur = Number(r.duration) || 0;
    setData((x) => ({ ...x, presenterVideoUrl: r.url, audioUrl: r.audioUrl, duration: dur, ownVoice: true, segments: x.script ? buildSegments(x.script, dur) : x.segments, ...invalidateApproval(x) }));
    toast({ title: "ቪዲዮህ ስቱዲዮ ውስጥ ገብቷል ✅", description: `${dur.toFixed(1)} ሰከንድ · ቅድመ-እይታውን አጫውት።` });
  };
  const transcribe = () => run("stt", async () => {
    if (!data.audioUrl) throw new Error("መጀመሪያ ድምጽ ወይም ቪዲዮ ጫን");
    const r = await postJSON<{ text: string; lines: { start: number; end: number; text: string }[] }>("/api/transcribe", { audioUrl: data.audioUrl, language: data.language || "am" });
    const lines = r.lines?.length ? r.lines : (r.text || "").split(/(?<=[።?!፧])\s*/).filter(Boolean).map((t) => ({ text: t } as any));
    if (!lines.length) throw new Error("ጽሑፍ አልተገኘም");
    const title = data.topic || lines[0].text.split(/\s+/).slice(0, 6).join(" ");
    const sc = scriptFromLines(lines, title);
    const timed = r.lines?.length && r.lines.every((l) => Number.isFinite(Number(l.start)) && Number.isFinite(Number(l.end)));
    const segs = timed ? r.lines.map((l, i) => ({ text: l.text, start: Number(l.start), end: Number(l.end), kind: (i === 0 ? "hook" : i === r.lines.length - 1 ? "cta" : "body") as any })) : buildSegments(sc, data.duration);
    setData((x) => ({ ...x, topic: x.topic || title, script: sc, segments: segs, ...invalidateApproval(x) }));
    toast({ title: "ጽሑፉ ወጥቷል", description: "ስክሪፕቱና ንዑስ-ርዕሶቹ ተዘጋጅተዋል፤ አስተካክላቸው።" });
  });
  const autocut = () => run("autocut", async () => {
    const r = await postJSON<{ url: string; duration: number; before: number }>("/api/autocut", { audioUrl: data.audioUrl });
    setData((x) => ({ ...x, audioUrl: r.url, duration: r.duration, segments: x.script ? buildSegments(x.script, r.duration) : x.segments, ...invalidateApproval(x) }));
    toast({ title: "ጸጥታዎች ተቆርጠዋል", description: `${r.before.toFixed(1)} → ${r.duration.toFixed(1)} ሰከንድ` });
  });
  const uploadImageBg = (file: File) => run("img-upload", async () => { const r = await uploadFile(file); up({ bgUrl: r.url, kenBurns: true }); });
  const animateImage = () => run("clip", async () => {
    const r = await postJSON<{ url: string }>("/api/video-clip", { prompt: clipPrompt || `Gentle cinematic camera motion bringing this scene to life. Theme: ${data.script?.title || data.topic}`, imageUrl: data.bgUrl });
    up({ bgVideoUrl: r.url });
  });
  const textClip = () => run("clip", async () => {
    const r = await postJSON<{ url: string }>("/api/video-clip", { prompt: clipPrompt || `B-roll for a short video about ${data.script?.title || data.topic}, Ethiopian context` });
    up({ bgVideoUrl: r.url });
  });
  const genBroll = (source: "stock" | "ai" = "stock") => run("broll", async () => {
    const r = await postJSON<{ images: string[] }>("/api/broll", { segments: data.segments.map((g) => g.text), topic: data.script?.title || data.topic, source, queries: source === "stock" ? data.brollQueries : undefined });
    if (!r.images.some(Boolean)) throw new Error("ለዚህ ርዕስ ነጻ ምስል አልተገኘም — የራስህን ፎቶ ጫን ወይም «AI ምስል» ሞክር።");
    up({ broll: r.images });
  });
  const presenterStudio = () => run("pstudio", async () => {
    const r = await postJSON<{ url: string }>("/api/presenter-studio", { presenterUrl: data.presenterUrl, studio: data.studio });
    up({ bgUrl: r.url, presenterMode: "none", kenBurns: true });
  });
  // translate subtitles + hook + ticker headlines so the video can show two languages
  const translateAll = (_tl?: ProjectData["textLang"]) => run("translate", async () => {
    const d = data;
    const to = d.language === "en" ? "am" : "en";
    const heads = [d.script?.title || d.topic || "", ...(d.tickerItems || [])];
    const texts = [...d.segments.map((g) => g.text), d.script?.hook || "", ...heads];
    const r = await postJSON<{ texts: string[] }>("/api/translate", { texts, to });
    const n = d.segments.length;
    up({ i18n: { to, segments: r.texts.slice(0, n), hook: r.texts[n] || "", ticker: r.texts.slice(n + 1) } });
  });
  const uploadLogo = (file: File) => run("logo", async () => { const r = await uploadFile(file); up({ logoUrl: r.url }); });
  const uploadPresenterB = (file: File) => run("upload", async () => { const r = await uploadFile(file); up({ presenterBUrl: r.url }); });
  async function predictFor(d: ProjectData, sc: Script | null) {
    if (!sc) return;
    setPredicting(true);
    try {
      const hist = (metrics.data || []).map((m) => ({ title: m.title, views: m.views, retention: m.retention }));
      const pm = d.presenterMode || "auto";
      const p = await postJSON<Prediction>("/api/predict", { script: scriptText(sc), hook: sc.hook, seconds: Math.round(d.duration || d.seconds), studio: d.studio, trend: !!topics.find((t) => t.title === d.topic && t.trend), hasBroll: !!(d.broll || []).filter(Boolean).length, hasMusic: !!d.music && d.music.style !== "none", platform: d.schedule?.platform || "TikTok", platforms: platformsOf(d), realistic: pm === "real" || (pm === "auto" && d.studio !== "solo"), history: hist });
      setData((x) => ({ ...x, prediction: { ...p, at: new Date().toISOString() } }));
    } finally { setPredicting(false); }
  }
  const predict = () => run("predict", () => predictFor(data, s));
  const analyzeAudience = () => run("audience", async () => {
    const r = await postJSON<{ themes: string[]; topics: Topic[] }>("/api/audience", { comments: audienceText, brand: data.brand });
    setThemes(r.themes || []); setTopics(r.topics || []);
  });
  const draftReply = () => run("reply", async () => { setReplyOut(await postJSON("/api/reply", { comment, brand: data.brand, context: s?.title || data.topic })); });
  const makeThumbnail = () => run("thumb", async () => {
    let src = data.bgUrl;
    try { src = (await postJSON<{ url: string }>("/api/thumbnail-bg", { topic: s?.title || data.topic })).url; } catch {}
    const blob = await renderThumbnail(src, data.check?.thumbnailText || s?.title || data.topic, data.style.accent, data.style.font);
    const r = await fetch(`${API_BASE}/api/export?ext=png`, { method: "POST", body: blob });
    const j = await r.json(); up({ thumbUrl: `/api/media/${j.name}` });
  });
  const logMetric = () => run("metric", async () => {
    await api("POST", "/api/metrics", { projectId: pid, title: s?.title || data.topic, variant: metricForm.variant, platform, postedAt: data.schedule?.at || new Date().toISOString(), views: metricForm.views, retention: metricForm.retention, likes: metricForm.likes, shares: metricForm.shares, comments: metricForm.comments, features: featuresOf(metricForm.variant === "B" && data.variantB ? { ...data } : data, hook.score) });
    setMetricForm({ views: "", retention: "", likes: "", shares: "", comments: "", variant: metricForm.variant });
    queryClient.invalidateQueries({ queryKey: ["/api/metrics"] });
    toast({ title: "ውጤቱ ተመዝግቧል", description: "የግል ትንበያ ሞዴሉ ይህን ይማራል።" });
  });
  const sendReview = (approveIt: boolean) => run("review", async () => {
    const r = await api<any>("POST", `/api/projects/${pid}/review`, { by: me?.name || data.approval.by || "ገምጋሚ", comment: reviewComment || (approveIt ? "ጥሩ ነው" : "") });
    up({ review: { by: r.by || me?.name || "ገምጋሚ", comment: reviewComment, at: r.at } });
    setStatus(approveIt ? "review" : "changes"); setReviewComment("");
  });
  const tiktokUpload = () => run("tiktok", async () => {
    const meta = await ensureMeta();
    const r = await api<any>("POST", "/api/tiktok/upload", { video: downloadName, projectId: pid }, pubH());
    copy(`${meta.caption}\n\n${meta.hashtags.join(" ")}`); // TikTok's inbox upload cannot carry a caption: it is copied for pasting
    toast({ title: "ወደ TikTok Inbox ተልኳል", description: `መግለጫውና ታጎቹ ተቀድተዋል — በTikTok መተግበሪያህ ውስጥ ረቂቁን ከፍተህ ለጥፋቸው (publish_id: ${r.publishId})።` });
  });
  const avatarPicker = (key: "avatar" | "avatarB", a: Avatar) => (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <div className="text-sm font-medium">{key === "avatar" ? "አቫተር A" : "አቫተር B"}</div>
      {([["skin", "የቆዳ ቀለም", ["#c48a5f", "#8d5a3b", "#6e4429", "#4a2c1a"]], ["hair", "ፀጉር", ["#1b1410", "#3b2a1f", "#6b6b6b"]], ["shirt", "ልብስ", ["#1F5C4A", "#7a2f2a", "#1d3f72", "#E0B53A", "#f5f5f5"]]] as const).map(([k, l, cs]) => (
        <div key={k} className="flex flex-wrap items-center gap-2 text-xs"><span className="w-16 text-muted-foreground">{l}</span>
          {cs.map((c) => <button key={c} type="button" aria-label={c} onClick={() => up({ [key]: { ...a, [k]: c } } as any)} className={`h-6 w-6 rounded-full border-2 ${(a as any)[k] === c ? "border-foreground" : "border-border"}`} style={{ background: c }} data-testid={`button-${key}-${k}-${c.slice(1)}`} />)}
        </div>
      ))}
      <Select value={a.style} onValueChange={(v) => up({ [key]: { ...a, style: v } } as any)}>
        <SelectTrigger className="h-8" data-testid={`select-${key}-style`}><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="short">አጭር ፀጉር</SelectItem><SelectItem value="long">ረጅም ፀጉር</SelectItem><SelectItem value="wrap">ሻሽ (Head wrap)</SelectItem></SelectContent>
      </Select>
    </div>
  );

  const togglePlatform = (p: string) => {
    const cur = platformsOf(data);
    const next = cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p];
    up({ platforms: next.length ? ALL_PLATFORMS.filter((x) => next.includes(x)) : [p] });
  };
  // Caption + hashtags must always travel with the video. If the check step never ran (one-click videos, loaded projects)
  // or the script changed since, create them now (AI check, with a local fallback), so nothing is posted without a description.
  const ensureMeta = async (fresh = false): Promise<{ caption: string; hashtags: string[] }> => {
    if (!fresh && postMeta && postMeta.name === downloadName && postMeta.caption.trim()) return { caption: postMeta.caption, hashtags: postMeta.hashtags };
    const cur = data.check;
    const sc = data.script;
    const stale = !!sc && !!data.checkedText && data.checkedText !== scriptText(sc);
    if (cur?.caption?.trim() && !stale) return { caption: cur.caption, hashtags: cleanTags(cur.hashtags) };
    if (sc) {
      try {
        const text = scriptText(sc);
        const c = await postJSON<Check>("/api/check", { script: text, platform: data.schedule?.platform || "TikTok", platforms: platformsOf(data), language: data.language || "am" });
        c.hashtags = cleanTags(c.hashtags);
        if (c.caption?.trim()) { up({ check: c, checkedText: text }); return { caption: c.caption, hashtags: c.hashtags }; }
      } catch {}
    }
    const title = sc?.title || data.topic || "";
    const caption = [sc?.hook || title, sc?.cta].filter(Boolean).join("\n").trim() || title;
    const hashtags = cleanTags([catOf(data.category)?.label, "MizanMedia", "ኢትዮጵያ", ...String(data.topic || "").split(/\s+/).slice(0, 2)]).slice(0, 8);
    up({ check: { ...(cur || {}), caption, hashtags } as any });
    return { caption, hashtags };
  };
  /** Ask "Video is ready! Shall I take you to Post?" for any finished video. */
  /** publish header: a prank/music video carries the token issued for that exact file; a news render uses the page token */
  const pubH = (): Record<string, string> => (postMeta?.external && postMeta.name === downloadName ? (postMeta.cg ? { "x-compliance": postMeta.cg } : {}) : cgH());
  const offerPost = (m: PostMeta) => { setDownloadName(m.name); setDownload(`/api/download/${m.name}`); setPostMeta(m); setPostAsk(true); };
  const publishAll = () => run("publish", async () => {
    const targets = platformsOf(data);
    const meta = await ensureMeta();
    const r = await api<{ results: { platform: string; ok: boolean; mode: string; message: string; ref?: string }[] }>("POST", "/api/publish", { video: downloadName, platforms: targets, caption: meta.caption, title: (postMeta?.name === downloadName && postMeta.title) || s?.title || data.topic, hashtags: meta.hashtags, projectId: pid }, pubH());
    setPublishRes(r.results);
    const posted = { ...(data.posted || {}) };
    r.results.forEach((x) => { if (x.ok) posted[x.platform] = { at: new Date().toISOString(), ref: x.ref }; });
    up({ posted });
    if (r.results.some((x) => x.mode === "manual") || r.results.some((x) => x.platform === "TikTok")) copy(`${meta.caption}\n\n${meta.hashtags.join(" ")}`);
    const okN = r.results.filter((x) => x.ok).length;
    toast({ title: `${okN}/${targets.length} መድረኮች በAPI ተልከዋል`, description: okN < targets.length ? "ላልተገናኙት መድረኮች መግለጫው ተቀድቷል፤ \"ክፈት\" ብለህ በእጅ ጫን።" : "ሁሉም ተልከዋል።" });
  });
  const markManual = (p: string) => up({ posted: { ...(data.posted || {}), [p]: { at: new Date().toISOString(), manual: true } } });
  // "እውነተኛ AI ቪዲዮ": talking-head clips from the Hedra API (optional, paid by Hedra per second)
  const avStatus = useQuery<{ enabled: boolean; resolution: string }>({ queryKey: ["/api/avatar/status"], staleTime: 10 * 60 * 1000 });
  const [av, setAv] = useState<{ busy: boolean; p: number; err: string }>({ busy: false, p: 0, err: "" });
  const genAvatar = async () => {
    const d = data;
    if (!d.audioUrl) { toast({ title: "መጀመሪያ ድምፅ ፍጠር", description: "የAI ቪዲዮው ከንፈር ከድምፁ ጋር ይመሳሰላል፤ በደረጃ 3 ድምፅ ፍጠር ወይም ቅዳ።", variant: "destructive" }); return; }
    const panel = d.studio === "panel";
    const ks: ("A" | "B")[] = panel ? ["A", "B"] : ["A"];
    const img = (k: "A" | "B") => (k === "A" ? d.presenterUrl || presenterId(d.stockA) || DEFAULT_A : d.presenterBUrl || presenterId(d.stockB) || DEFAULT_B);
    const win = (k: "A" | "B") => (panel ? d.segments.filter((g) => (g.speaker || "A") === k).map((g) => [g.start, g.end]) : null);
    setAv({ busy: true, p: 0, err: "" });
    try {
      const started = await Promise.all(ks.map((k) => postJSON<{ job: string; status: string; url?: string }>("/api/avatar-video", { image: img(k), audioUrl: d.audioUrl, windows: win(k) })));
      const urls: Record<string, string> = {};
      for (;;) {
        const st = await Promise.all(started.map(async (j) => j.url ? { status: "done", progress: 1, url: j.url } : fetch(`${API_BASE}/api/avatar-video/${j.job}`, { headers: authHeaders() }).then((r) => r.json())));
        st.forEach((x: any, i) => { if (x.status === "error") throw new Error(x.error || x.message || "AI ቪዲዮው አልተሳካም"); if (x.url) urls[ks[i]] = x.url; });
        setAv((a) => ({ ...a, p: st.reduce((s0: number, x: any) => s0 + (Number(x.progress) || 0), 0) / st.length }));
        if (st.every((x: any) => x.status === "done")) break;
        await new Promise((r) => setTimeout(r, 6000));
      }
      setData((x) => (x.audioUrl === d.audioUrl ? { ...x, avatarVideos: { A: urls.A, B: urls.B, key: d.audioUrl } } : x));
      toast({ title: "AI ቪዲዮው ተዘጋጅቷል ✅", description: "አቅራቢዎቹ አሁን በድምፁ ይናገራሉ። ቅድመ-እይታውን አጫውት።" });
      setAv({ busy: false, p: 1, err: "" });
    } catch (e: any) { setAv({ busy: false, p: 0, err: String(e?.message || e) }); }
  };
  const avReady = !!data.avatarVideos && data.avatarVideos.key === data.audioUrl && !!data.audioUrl;
  const anchorPanel = (
    <div className="space-y-3 rounded-lg border border-border p-3" data-testid="panel-anchor-view">
      <div className="text-sm font-medium">አቅራቢዎቹ እንዴት ይታዩ?</div>
      <div className="grid gap-2 sm:grid-cols-3">
        {([["wave", "ፈጣን ቅድመ-እይታ", "Photo + Wave Mode"], ["scene", "በስቱዲዮ ውስጥ", "ከጠረጴዛ ጀርባ"], ["ai", "እውነተኛ AI ቪዲዮ", "Talking Avatar Mode"]] as [AnchorView, string, string][]).map(([v, t1, t2]) => (
          <button key={v} type="button" onClick={() => up({ anchorView: v })} className={`rounded-lg border px-3 py-2 text-left ${anchorViewOf(data) === v ? "border-primary bg-primary text-primary-foreground" : "border-border"}`} data-testid={`button-anchor-view-${v}`}>
            <div className="text-sm font-semibold">{t1}</div><div className="text-[11px] opacity-80">{t2}</div>
          </button>
        ))}
      </div>
      {anchorViewOf(data) === "ai" && (
        <div className="space-y-2 rounded-lg bg-secondary/50 p-3 text-sm" data-testid="panel-ai-avatar">
          <p>የመረጥካቸው አቅራቢዎች ፎቶ እና የአማርኛው ድምፅ ወደ <b>Hedra</b> ይላካሉ፤ ከንፈራቸው ከድምፁ ጋር የሚመሳሰል፣ ዓይናቸውን የሚያርገበግቡ እና ራሳቸውን የሚያንቀሳቅሱ እውነተኛ ቪዲዮ ይመለሳል።</p>
          {avStatus.data && !avStatus.data.enabled ? (
            <p className="text-xs text-amber-700">ይህ ሁነታ የHedra API ቁልፍ ይፈልጋል፤ በRailway → Variables ውስጥ <code>HEDRA_API_KEY</code> ጨምር። Hedra በቪዲዮ ሰከንድ ያስከፍላል (540p ≈ 2.5 ሳንቲም/ሰከንድ፤ የ45 ሰከንድ ውይይት ለሁለት አቅራቢዎች ≈ $2.25)። ቁልፍ እስኪጨመር ድረስ ፎቶዎቹ እንደ ፈጣን ቅድመ-እይታ ይታያሉ።</p>
          ) : (
            <p className="text-xs text-muted-foreground">ክፍያ፦ Hedra በቪዲዮ ሰከንድ ያስከፍላል (540p ≈ 2.5 ሳንቲም/ሰከንድ{data.studio === "panel" ? "፤ ለሁለቱም አቅራቢዎች ይሰራል" : ""})። ድምፁን ከቀየርክ ቪዲዮው እንደገና መሰራት አለበት።</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={genAvatar} disabled={av.busy || !data.audioUrl || avStatus.data?.enabled === false} data-testid="button-gen-avatar">
              {av.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} {avReady ? "እንደገና ፍጠር" : "AI ቪዲዮ ፍጠር"}
            </Button>
            {av.busy && <span className="text-xs text-muted-foreground font-num">እየተሰራ ነው… {Math.round(av.p * 100)}% (ጥቂት ደቂቃዎች ይወስዳል)</span>}
            {avReady && !av.busy && <span className="text-xs font-medium text-primary">✅ ዝግጁ — ቅድመ-እይታውን አጫውት</span>}
            {!data.audioUrl && <span className="text-xs text-muted-foreground">መጀመሪያ በደረጃ 3 ድምፅ ፍጠር</span>}
          </div>
          {av.err && <p className="text-xs text-red-600">{av.err}</p>}
        </div>
      )}
      <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
        <div><div className="text-sm">AI ዳራ ምስሎችን አሳይ / Show AI B-roll</div><div className="text-xs text-muted-foreground">ሲጠፋ ቪዲዮው በሚዛን ሚዲያ ስቱዲዮ እና በአቅራቢዎቹ ላይ ብቻ ያተኩራል</div></div>
        <Switch checked={!!data.showBroll} onCheckedChange={(v) => up({ showBroll: v })} data-testid="switch-show-broll" />
      </div>
    </div>
  );
  const presenterGallery = (key: "stockA" | "stockB", label: string) => {
    const cur = presenterId((data as any)[key]) || (key === "stockA" ? DEFAULT_A : DEFAULT_B);
    const g = PRESENTERS.find((p) => p.id === cur)?.gender || "f";
    return (
      <div className="space-y-2 rounded-lg border border-border p-3" data-testid={`gallery-${key}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-medium">{label}</div>
          <div className="flex rounded-md border border-border p-0.5 text-xs">
            {(["f", "m"] as const).map((x) => (
              <button key={x} type="button" onClick={() => pickAnchor(key, PRESENTERS.find((p) => p.gender === x)!.id)} className={`rounded px-2.5 py-1 ${g === x ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`} data-testid={`button-${key}-gender-${x}`}>{x === "f" ? "ሴት" : "ወንድ"}</button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {PRESENTERS.filter((p) => p.gender === g).map((p) => (
            <button key={p.id} type="button" onClick={() => pickAnchor(key, p.id)} className={`overflow-hidden rounded-lg border-2 ${cur === p.id ? "border-primary" : "border-transparent"}`} title={p.label} data-testid={`button-${key}-${p.id}`}>
              <img src={p.url} alt={p.name} className="aspect-square w-full object-cover" />
              <div className={`py-1 text-center text-xs font-semibold ${cur === p.id ? "bg-primary text-primary-foreground" : "bg-secondary"}`}>{p.name}</div>
            </button>
          ))}
        </div>
        <div className="text-xs text-muted-foreground"><b className="text-foreground">{PRESENTERS.find((p) => p.id === cur)?.name}</b> · {PRESENTERS.find((p) => p.id === cur)?.label}</div>
      </div>
    );
  };

  async function uploadPresenter(file: File) {
    await run("upload", async () => {
      const ext = (file.type.split("/")[1] || "png").replace("jpeg", "jpg");
      const r = await fetch(`${API_BASE}/api/export?ext=${ext}`, { method: "POST", body: file });
      const j = await r.json(); up({ presenterUrl: `/api/media/${j.name}` });
    });
  }

  // One-Click Video, zero-cost mode: ONE batched Gemini Flash text call (topic + script + check + B-roll words, cached),
  // free Edge neural voice, free stock B-roll and the built-in studio set. No Veo, no AI images, no Gemini TTS.
  async function runOneClick() {
    let d = data;
    const done: string[] = [];
    const mark = (x: string) => { done.push(x); setOneClick({ step: "", done: [...done] }); };
    try {
      setOneClick({ step: d.topic ? "ስክሪፕትና ፍተሻ በአንድ ጥያቄ እየተዘጋጁ ነው" : "ርዕስ፣ ስክሪፕትና ፍተሻ በአንድ ጥያቄ እየተዘጋጁ ነው", done });
      const template = library.find((t) => t.name === d.template)?.text || "";
      const pack = await postCached<{ topic: string; script: Script; check: Check | null; broll: string[] }>("/api/oneclick", {
        topic: d.topic, niche: d.niche, brand: d.brand, seconds: d.seconds, studio: d.studio, language: d.language || "am", template, category: d.category || "",
        source: d.newsSource || null, evidence: (d.evidence || []).map((e) => ({ desc: e.desc, note: e.note })), platforms: platformsOf(d), platform: d.schedule?.platform || "TikTok",
      }, { onWait: (sec) => setOneClick({ step: `የነጻው ኮታ ለአፍታ ሞልቷል — ${sec} ሰከንድ ጠብቄ በራሴ እሞክራለሁ…`, done }) });
      const topic = pack.topic || d.topic;
      const s = signScript(d, normalizeSpeakers(pack.script, d.studio));
      const check = pack.check ? { ...pack.check, hashtags: cleanTags(pack.check.hashtags || []) } : null;
      // never generate an AI backdrop here: use the TikTok Mizan studio set
      const bd = d.backdrop === "ai" && !d.bgUrl ? defaultBackdrop(d.studio) : d.backdrop;
      d = { ...d, topic, script: s, segments: buildSegments(s, 0), variantB: "", activeVariant: "A", check: check || d.check, checkedText: check ? scriptText(s) : d.checkedText, brollQueries: pack.broll, backdrop: bd, audioUrl: "", duration: 0, ownVoice: false, prediction: null };
      setData((x) => ({ ...x, ...d, ...invalidateApproval(x) })); setStatus("draft");
      mark(`ርዕስ፦ ${topic}`); mark("ስክሪፕትና ፍተሻ ተዘጋጅተዋል (1 የAI ጥያቄ ብቻ)");
      setOneClick({ step: "ነጻ የአማርኛ ድምጽ እና ነጻ የስቶክ ምስሎች እየተዘጋጁ ነው", done });
      const lines = [s.hook, ...s.body, s.cta];
      const [a, br] = await Promise.all([
        genVoice(d, s),
        pack.broll?.length ? postJSON<{ images: string[] }>("/api/stock-broll", { queries: pack.broll.slice(0, lines.length) }).catch(() => null) : Promise.resolve(null),
      ]);
      if (!a) throw new Error("tts");
      if (br?.images?.some(Boolean)) up({ broll: br.images });
      mark(`ድምጽ ተዘጋጅቷል${br?.images?.some(Boolean) ? "፤ ነጻ B-roll ምስሎች ተጨምረዋል" : ""}`);
      setOneClick({ step: "", done: [...done, "ዝግጁ ነው — ተመልከትና አጽድቅ"] });
      setStatus("review"); setStep(6);
    } catch (e: any) {
      if (e?.message && e.message !== "tts") toast({ title: e?.status === 429 ? "የነጻው ኮታ ሞልቷል" : "ስህተት ተከስቷል", description: String(e.message).slice(0, 220), variant: "destructive" });
      setOneClick((o) => (o ? { ...o, step: "" } : o));
    }
  }

  async function approve() {
    let by = data.approval.by;
    try { const r = await api<any>("POST", `/api/projects/${pid}/approve`, { by, note: data.approval.note }, cgH()); by = r.by || by; }
    catch (e: any) { toast({ title: "ማጽደቅ አልተቻለም", description: String(e.message || e), variant: "destructive" }); return; }
    up({ approval: { ...data.approval, by, approved: true, at: new Date().toISOString() } });
    setStatus("approved");
    toast({ title: "ቪዲዮው ጸድቋል", description: "አሁን ቪዲዮውን ማዘጋጀትና ማውረድ ትችላለህ።" });
  }
  /** server render: only a small JSON goes up (the voice is already on the server); Railway draws + encodes the video.
   *  Returns null when the project uses something only the phone can draw (own camera/photo presenter, cut-in clips,
   *  sponsor break, avatar videos) — then the phone export below is used. */
  async function serverExport(): Promise<{ name: string; download: string } | null> {
    const d = data, s0 = d.script;
    const sp = sponsorOf(d);
    if (!s0 || !d.segments.length || (d.clips || []).some((c) => c.url) || (sp && sp.midroll !== false) || d.presenterUrl || d.presenterBUrl || d.presenterVideoUrl
      || d.avatarVideos?.A || d.presenterMode === "avatar" || d.presenterMode === "wave" || d.presenterMode === "photo" || d.presenterMode === "real") return null;
    // Viral Director plan: the server draws its layers in the locked 9:16 studio; any other look stays on the phone export
    const vOn = !!(d.viral?.on && d.viral.beats?.length);
    if (vOn && !isLockedStudio(d)) return null;
    const bdId = d.backdrop ?? defaultBackdrop(d.studio);
    const seated = bdId === "mizan-live" && anchorViewOf(d) === "scene";
    const ov = overlayOf(d);
    const body = {
      segments: d.segments.map((g) => ({ text: g.text, start: g.start, end: g.end, speaker: g.speaker, kind: g.kind, ...(g.words ? { words: g.words.map(([a, b]) => [+a.toFixed(2), +b.toFixed(2)]) } : {}) })), duration: d.duration, audioUrl: d.audioUrl,
      headline: stripSource(s0.title || d.topic || ""), tag: "ዜና", live: "ቀጥታ ዘገባ", tickerLabel: d.tickerLabel || "ሰበር ዜና", ticker: ov.ticker ? (d.tickerItems || []).slice(0, 8).map(stripSource) : [], brand: "ሚዛን ሚዲያ", nameA: d.style.lowerName || "", roleA: d.style.lowerRole || "",
      backdrop: seated ? LIVE_STUDIO_URL : backdropUrl(d), seated: seated || d.presenterMode === "none",
      presenterA: presenterId(d.stockA) || DEFAULT_A, presenterB: presenterId(d.stockB) || DEFAULT_B, panel: d.studio === "panel",
      ...(() => { // pictures + their ምሳሌ label (evidence: the creator's choice, older uploads original; auto B-roll: illustration)
        const items = [...(d.evidence || []).map((e) => ({ url: e.url, ill: mediaLabelOf(e, "original") === "illustration" })), ...(d.showBroll !== false ? d.broll || [] : []).map((u) => ({ url: u, ill: true }))].filter((x) => !!x.url).slice(0, 12);
        return { pictures: items.map((x) => x.url), pictureLabels: items.map((x) => (x.ill ? "illustration" : "original")) };
      })(),
      bgVideoUrl: d.bgVideoUrl || "", accent: d.style?.accent, logo: ov.logo, smartCuts: d.smartCuts !== false, camera: d.camera !== false,
      music: d.music && d.music.style !== "none" ? { url: d.music.style === "custom" ? d.music.url : "", style: d.music.style, volume: d.music.volume ?? 0.3 } : null,
      bumpers: !(vOn && d.viral!.loop), // seamless loop: no intro/outro
      safeTop: safeTop(d), ...(vOn ? { viral: d.viral } : {}),
    };
    setRenderStage("ወደ ሰርቨሩ እየተላከ ነው (ትንሽ መረጃ ብቻ)…"); setRenderP(0.01);
    const r = await fetch(`${API_BASE}/api/render-server`, { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders(), ...cgH() }, body: JSON.stringify(body) });
    if (r.status === 403) throw new Error("በTikTok የሕግ ፍተሻ ታግዷል — በ«ማጽደቅ» ደረጃ 22ቱን ሕጎች አስፈትሽ።");
    const j0 = await r.json().catch(() => ({}));
    if (!r.ok || !j0.job) throw new Error(j0.message || `HTTP ${r.status}`);
    for (;;) {
      if (cancelRender.current) throw new Error("cancelled");
      await new Promise((ok) => setTimeout(ok, 1500));
      const st = await fetch(`${API_BASE}/api/render-server/${j0.job}`, { headers: authHeaders() }).then((x) => x.json()).catch(() => null);
      if (!st) continue;
      setRenderP(Math.max(0.01, (st.pct || 0) / 100)); if (st.stage) setRenderStage(st.stage);
      if (st.state === "error") throw new Error(st.error || "ሰርቨሩ ቪዲዮውን መሥራት አልቻለም");
      if (st.state === "done" && st.name) return { name: st.name, download: st.download };
    }
  }
  /** fast export: phone encodes the frames at full speed, the server adds sound + Mizan intro/outro by stream copy */
  async function fastExport(): Promise<{ name: string; download: string } | null> {
    if (!preview.current) return null;
    cancelRender.current = false;
    const fr = await preview.current.renderFast((p, st) => { setRenderP(p); if (st !== undefined) setRenderStage(st); }, () => cancelRender.current);
    if (!fr) return null;
    let musicUrl = fr.music?.url || "";
    if (fr.music?.wav) {
      setRenderStage("ሙዚቃው እየተላከ ነው…");
      const up = await fetch(`${API_BASE}/api/upload?ext=wav`, { method: "POST", headers: { "Content-Type": "audio/wav", ...authHeaders() }, body: fr.music.wav });
      if (up.ok) musicUrl = (await up.json()).url || "";
    }
    const loopEnd = !!(data.viral?.on && data.viral.beats?.length && data.viral.loop); // seamless loop: no intro/outro
    const q = new URLSearchParams({ bumpers: loopEnd ? "0" : "1", audio: fr.audioUrl, music: musicUrl, mgain: String(fr.music?.gain ?? 1),
      ...(fr.ad ? { adAt: String(fr.ad.at), adLen: String(fr.ad.len), ad: fr.ad.url || "" } : {}) });
    const j = await new Promise<any>((ok, fail) => {
      const x = new XMLHttpRequest(); x.open("POST", `${API_BASE}/api/export-fast?${q}`);
      x.setRequestHeader("Content-Type", "video/mp4");
      Object.entries({ ...authHeaders(), ...cgH() } as Record<string, string>).forEach(([k, v]) => v && x.setRequestHeader(k, v));
      x.upload.onprogress = (e) => { if (e.lengthComputable) { setRenderP(0.82 + 0.12 * (e.loaded / e.total)); setRenderStage(`ወደ ሰርቨር እየተላከ ነው ${Math.round((100 * e.loaded) / e.total)}%`); } };
      x.upload.onload = () => { setRenderP(0.95); setRenderStage("ሰርቨሩ ድምጹንና መግቢያ/መውጫውን እየጨመረ ነው…"); };
      x.onload = () => { let b: any = {}; try { b = JSON.parse(x.responseText); } catch { /* ignore */ }
        if (x.status === 403) fail(new Error("በTikTok የሕግ ፍተሻ ታግዷል — በ«ማጽደቅ» ደረጃ 22ቱን ሕጎች አስፈትሽ።")); else if (x.status >= 400) fail(new Error(b.message || `HTTP ${x.status}`)); else ok(b); };
      x.onerror = () => fail(new Error("መላክ አልተቻለም — ግንኙነቱን ይመልከቱ"));
      x.send(fr.video);
    });
    return j?.name ? j : null;
  }
  async function renderVideo() {
    if (!preview.current) return;
    setDownload(""); setRenderP(0); setRenderStage("");
    try {
      let j: any = null;
      cancelRender.current = false;
      // server first (Viral Director layers included, locked studio); on any error the phone's fast export takes over
      try { j = await serverExport(); }
      catch (e: any) {
        if (String(e?.message) === "cancelled") throw new Error("ተሰርዟል");
        if (/ታግዷል/.test(String(e?.message))) throw e;
        toast({ title: "የሰርቨሩ መንገድ አልተሳካም — በስልኩ እየተሠራ ነው", description: String(e?.message || e).slice(0, 140) });
      }
      if (!j) try { j = await fastExport(); }
      catch (e: any) {
        if (String(e?.message) === "cancelled") throw new Error("ተሰርዟል");
        if (/ታግዷል/.test(String(e?.message))) throw e;
        toast({ title: "ፈጣኑ መንገድ አልተሳካም — በቀጥታ እየተቀረጸ ነው", description: String(e?.message || e).slice(0, 140) });
      }
      if (!j) {
        // fallback: the old real-time recording (devices without a video encoder, or projects with cut-in clips)
        setRenderStage("ቪዲዮው በእውነተኛ ጊዜ እየተቀረጸ ነው — ገጹን አትዝጋ።");
        const { blob, ext } = await preview.current.record((p) => setRenderP(p));
        if (!blob || !blob.size) throw new Error("ቪዲዮው ባዶ ሆኖ ወጣ — እንደገና ሞክር (ገጹን ሳትቀይር ጠብቅ)።");
        const r = await fetch(`${API_BASE}/api/export?ext=${ext}&video=1&bumpers=1`, { method: "POST", headers: { "Content-Type": blob.type || "video/webm", ...authHeaders(), ...cgH() }, body: blob });
        if (r.status === 403) throw new Error("በTikTok የሕግ ፍተሻ ታግዷል — በ«ማጽደቅ» ደረጃ 22ቱን ሕጎች አስፈትሽ።");
        if (!r.ok) throw new Error(`ቪዲዮው አልተቀመጠም (${r.status})`);
        j = await r.json();
      }
      if (!j?.name) throw new Error("ቪዲዮው አልተቀመጠም");
      setRenderP(1); toast({ title: "ቪዲዮው ዝግጁ ነው ✅", description: "ከታች «አውርድ»ን ይጫኑ።" });
      setDownload(`${API_BASE}${j.download}`); setDownloadName(j.name); setStatus("exported");
      const meta = await ensureMeta(true); // this project's own caption, never a previous prank/music video's
      setPostMeta({ name: j.name, title: s?.title || data.topic || "", ...meta }); setPostAsk(true);
      api("POST", "/api/audit", { action: "video.export", projectId: pid, detail: `${j.name} variant ${data.activeVariant || "A"}`, by: data.approval.by }).catch(() => {});
    } catch (e: any) { toast({ title: "ቪዲዮ ማዘጋጀት አልተሳካም", description: String(e.message || e), variant: "destructive" }); }
    finally { setRenderP(null); setRenderStage(""); }
  }
  function copy(text: string) {
    const fallback = () => { const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); } catch {} ta.remove(); };
    (navigator.clipboard?.writeText(text) ?? Promise.reject()).catch(fallback);
    toast({ title: "ተቀድቷል" });
  }

  const s = data.script;
  const siteDraft = () => (s ? {
    title: (s.title || data.newsSource?.titleAm || data.newsSource?.title || data.topic || "").trim(),
    summary: (s.hook || "").trim(),
    body: siteParagraphs([s.hook, ...(s.body || [])]),
    category: siteCategory(data.category), lang: (data.language === "en" ? "en" : "am") as "en" | "am",
    source_name: data.newsSource?.source || "", source_url: (data.newsSource?.read?.sources?.find((x) => x.role === "primary" && x.url && !/news\.google\./.test(x.url))?.url) || data.newsSource?.link || "", origin: "am-studio",
  } : null);
  // a finished prank / lyrics video can be posted straight away (it has its own title, caption and AI label)
  const externalReady = !!postMeta?.external && postMeta.name === downloadName && !!downloadName;
  const hook = useMemo(() => scoreHook(s?.hook || "", data.seconds, data.segments.length > 0), [s?.hook, data.seconds, data.segments.length]);
  const checkStale = !!data.check && data.checkedText !== scriptText(s);
  const needsConsent = !!(data.presenterUrl || data.presenterBUrl || data.ownVoice);
  const consentOk = !!data.consentId && !!(consents.data || []).find((c) => c.id === data.consentId && !c.revoked_at);
  const platform = data.schedule?.platform || "TikTok";
  const curFeatures = featuresOf(data, hook.score);
  const pmodel = personalModel(metrics.data || [], curFeatures);
  const previewData = useMemo<ProjectData>(() => {
    if (data.activeVariant !== "B" || !data.variantB || !data.script) return data;
    if (staleHookB(data)) return data; // a B-hook left over from an earlier story is never shown over a new one
    const old = data.script.hook;
    return { ...data, script: { ...data.script, hook: data.variantB }, segments: data.segments.map((g) => (g.kind === "hook" && g.text === old ? { ...g, text: data.variantB! } : g)) };
  }, [data]);
  const cgPayload = useMemo<GatePayload | null>(() => (s ? {
    ref: String(pid || ""), lang: data.language === "en" ? "en" : "am", title: s.title || data.topic || "", hook: s.hook || "", script: scriptText(s),
    caption: data.check?.caption || "", hashtags: data.check?.hashtags || [], thumbnail_text: data.check?.thumbnailText || "", thumbnail_url: data.thumbUrl || "",
    source: data.newsSource ? { name: data.newsSource.source || "", url: data.newsSource.link || "", at: data.newsSource.at || "" } : null,
    sources: (data.newsSource?.read?.sources || []).filter((x: any) => x.url).map((x: any) => ({ name: x.name, url: x.url, at: "" })),
  } : null), [s, pid, data.language, data.topic, data.check?.caption, data.check?.hashtags, data.check?.thumbnailText, data.thumbUrl, data.newsSource]);
  /** rule 14 fix: the outlet's name at the start of the title and the caption (the hook already carries it from the writer) */
  const cgAutoFix = () => {
    if (!s) return;
    // no source on file yet: take it from the text, else ask once (the rule needs a real, named primary source)
    let src = (data.newsSource?.source || "").trim() || detectSource([longText, s.title, s.hook, ...s.body].join("\n"));
    if (!src) src = (window.prompt("የዜናው ዋና ምንጭ ማን ነው? (ለምሳሌ፦ ኢትዮጵያ ኢንሳይደር፣ ኢቢሲ፣ ሚዛን ኔትወርክ)") || "").trim();
    if (!src) return;
    const core = src.split(/\s+/)[0];
    const title = (s.title || "").includes(core) ? s.title : `${core}፦ ${s.title || data.topic || ""}`;
    const hook = (s.hook || "").includes(core) ? s.hook : `${src} እንደዘገበው፣ ${s.hook || ""}`;   // named in the first seconds too
    const cap = data.check?.caption || "";
    up({ script: { ...s, title, hook }, newsSource: data.newsSource?.source ? data.newsSource : { title: s.title, source: src, link: "", at: new Date().toISOString() },
      ...(data.check ? { check: { ...data.check, caption: cap.includes(core) ? cap : `${src} እንደዘገበው፦ ${cap}` } } : {}) } as any);
    toast({ title: `ምንጩ ገብቷል፦ ${src}`, description: "ርዕሱ፣ Hook እና መግለጫው ላይ ተጠቅሷል። Hook ስለተቀየረ «ድምፅ ፍጠር»ን እንደገና ይጫኑ፤ ከዚያ «እንደገና ፈትሽ»።" });
  };
  const gate = [
    { ok: !!s, t: "ስክሪፕት ተዘጋጅቷል" },
    { ok: !!data.audioUrl, t: "የአማርኛ ድምጽ ተፈጥሯል" },
    { ok: !!data.check && !checkStale, t: "የቅርብ ጊዜ የደህንነት ፍተሻ ተካሂዷል" },
    { ok: !!data.check && data.check.status !== "red", t: "ፍተሻው ቀይ (የተከለከለ) አይደለም" },
    { ok: data.approval.aiLabel, t: "AI ይዘት መሆኑን በመድረኩ ላይ ለማሳወቅ ተስማምቻለሁ (AIGC label)" },
    { ok: !!cgToken, t: "ሚዛን Heal Patrol (TikTok · YouTube · Facebook) አልፏል — ያለዚህ ማጽደቅ/Export/ማተም አይቻልም" },
    { ok: data.approval.by.trim().length > 1, t: "የአጽዳቂው ስም ገብቷል" },
    ...((data.duration || 0) >= 60 ? [{ ok: originalityOk(data).ok, t: `Heal Patrol — Originality Gate፦ ${originalityOk(data).ok ? "≥ 4 የተለያዩ ምስሎች፣ ጽሑፍ ብቻ የሆነ ገጽ የለም" : originalityOk(data).why}` }] : []),
    ...(needsConsent ? [{ ok: consentOk, t: "የፊት/ድምጽ ባለቤት ፈቃድ ተመዝግቧል" }] : []),
    ...(authStatus.data?.hasUsers ? [{ ok: !!me && (me.role === "approver" || me.role === "admin"), t: "እንደ አጽዳቂ ወይም አስተዳዳሪ ገብተሃል" }] : []),
  ];
  const canApprove = gate.every((g) => g.ok);

  // ---------- UI pieces
  const spinner = (k: string) => (busy === k ? <Loader2 className="h-4 w-4 animate-spin" /> : null);

  // TikTok Mizan: guardrail before script generation, and "make this news" from the radar
  const startScript = async () => {
    const g = await checkCategory(data.topic, data.category || "news");
    if (g && !g.match) { pendingGen.current = true; setGuard(g); window.scrollTo({ top: 0, behavior: "smooth" }); return; }
    setStep(2); genScript();
  };
  const proceedAfterGuard = (cat: string) => {
    if (!pendingGen.current) return;
    pendingGen.current = false; setStep(2); genScript({ ...data, category: cat });
  };
  const radarItems = (): RadarItem[] => (queryClient.getQueryData<any>(["/api/news-radar"])?.items || []);
  const makeFromRadar = (it: RadarItem, all: RadarItem[]) => {
    const topic = it.titleAm || it.title;
    const patch: Partial<ProjectData> = {
      topic, category: it.category, studio: data.studio === "solo" ? "news" : data.studio,
      newsSource: { title: it.title, titleAm: it.titleAm, summary: it.summary, link: it.link, source: it.source, at: it.at },
      tickerItems: all.filter((x) => x.id !== it.id && x.titleAm).slice(0, 5).map((x) => x.titleAm),
    };
    setCustomTopic(""); setGuard(null); up(patch); setStep(2); genScript({ ...data, ...patch }, topic);
  };
  // Ethiopia-only live newsroom → script (same flow as the radar)
  const AM2CAT: Record<string, string> = { economy: "economic", sports: "sport", tech: "tech", society: "social", culture: "social", security: "news", ministries: "political" };
  const makeFromAm = (it: AmStory, all: AmStory[]) => {
    const am = /[\u1200-\u137F]/.test(it.title);
    const cat = it.categories.map((c) => AM2CAT[c]).find(Boolean) || "news";
    const patch: Partial<ProjectData> = {
      topic: it.title, category: cat, studio: data.studio === "solo" ? "news" : data.studio,
      newsSource: { title: it.title, titleAm: am ? it.title : undefined, summary: it.summary, link: it.url, source: it.source, at: it.publishedAt, badge: it.badge, ingestedAt: it.ingestedAt, storyId: it.id, others: it.others },
      tickerItems: all.filter((x) => x.id !== it.id && /[\u1200-\u137F]/.test(x.title)).slice(0, 5).map((x) => x.title),
    };
    setCustomTopic(""); setGuard(null); up(patch); setStep(2); writeFromArticle({ ...data, ...patch });
  };
  /** "ጻፍ" from the live newsroom: the server reads the FULL article (+ corroborating reports) and the script follows its depth */
  const writeFromArticle = (d: ProjectData, pastedText = "") => {
    const ns = d.newsSource;
    if (!ns?.badge || (d.language && d.language !== "am")) return genScript(d);
    return run("script", async () => {
      const template = library.find((t) => t.name === d.template)?.text || "";
      let r: { script: Script; seconds: number; article: AmRead };
      try {
        r = await postJSON<{ script: Script; seconds: number; article: AmRead }>("/api/amharic/write", {
          story: { id: ns.storyId, url: ns.link, title: ns.title, source: ns.source, badge: ns.badge, summary: ns.summary, publishedAt: ns.at, others: ns.others || [] },
          studio: d.studio, brand: d.brand, template, pastedText,
        });
      } catch (e: any) {
        // the verification gate refused: not enough verified full text — nothing half-done is produced
        if (/በቂ የተረጋገጠ ምንጭ/.test(String(e?.message))) { toast({ title: "⛔ በቂ የተረጋገጠ ምንጭ አልተገኘም", description: "ሌላ ዜና ይምረጡ።", variant: "destructive" }); setStep(1); return undefined; }
        throw e;
      }
      const s = signScript(d, normalizeSpeakers(await polishAm(r.script, d), d.studio));
      const segs = buildSegments(s, 0);
      setData((x) => ({ ...x, seconds: r.seconds, newsSource: x.newsSource ? { ...x.newsSource, read: r.article } : x.newsSource, script: s, segments: segs, audioUrl: "", duration: 0, ownVoice: false, prediction: null, ...invalidateApproval(x) }));
      setStatus("draft");
      toast({ title: verifiedLine(r.article), description: `ስክሪፕቱ ${r.article.scriptWords} ቃላት (≈ ${Math.max(1, Math.round(r.seconds / 6) / 10)} ደቂቃ)` });
      return s;
    });
  };
  const guardTopic = async (topic: string) => { const g = await checkCategory(topic, data.category || "news"); setGuard(g && !g.match ? g : null); };

  const StepTopic = (
    <div className="space-y-5">
      <CategoryTabs data={data} up={up} guard={guard} setGuard={setGuard} onProceed={proceedAfterGuard} />
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <div className="space-y-1.5">
          <Label htmlFor="niche">የቻናልህ ዘርፍ</Label>
          <Input id="niche" placeholder="ለምሳሌ፦ ቴክኖሎጂ፣ ምግብ፣ ቢዝነስ፣ ትምህርት" value={data.niche} onChange={(e) => up({ niche: e.target.value })} data-testid="input-niche" />
        </div>
        <Button onClick={() => suggestTopics()} disabled={!!busy} data-testid="button-suggest-topics">
          {spinner("topics") || <Sparkles className="h-4 w-4" />} ርዕስ ጠቁመኝ
        </Button>
      </div>

      {topics.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {topics.map((t, i) => (
            <button key={i} type="button" onClick={() => { up({ topic: t.title, newsSource: null, studio: t.format === "news" ? "news" : data.studio }); guardTopic(t.title); }}
              className={`rounded-xl border p-4 text-left transition hover:border-primary ${data.topic === t.title ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border bg-card"}`}
              data-testid={`card-topic-${i}`}>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {t.trend ? <Badge variant="secondary" className="break-any">አዝማሚያ፦ {t.trend}</Badge> : <Badge variant="outline">ዘላቂ ሀሳብ</Badge>}
                <Badge variant="outline">{t.format === "news" ? "የዜና ስቱዲዮ" : "ሶሎ"}</Badge>
              </div>
              <div className="font-semibold leading-snug">{t.title}</div>
              <p className="mt-1 text-sm text-muted-foreground">{t.angle}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t.why}</p>
            </button>
          ))}
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="topic">ወይም የራስህን ርዕስ ጻፍ</Label>
        <div className="flex gap-2">
          <Input id="topic" placeholder="ለምሳሌ፦ የኢትዮጵያ ቡና ባህል" value={customTopic} onChange={(e) => setCustomTopic(e.target.value)} data-testid="input-custom-topic" />
          <Button variant="secondary" onClick={() => { if (!customTopic.trim()) return; up({ topic: customTopic.trim(), newsSource: null }); guardTopic(customTopic.trim()); }} data-testid="button-use-topic">ተጠቀም</Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label>የስቱዲዮ ዓይነት</Label>
          <Select value={data.studio} onValueChange={(v) => up({ studio: v as any })}>
            <SelectTrigger data-testid="select-studio"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="solo">ሶሎ ፈጣሪ (Solo Creator)</SelectItem>
              <SelectItem value="news">የዜና ስቱዲዮ (News Studio)</SelectItem>
              <SelectItem value="panel">የውይይት መድረክ (Panel/Debate)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>ርዝመት</Label>
          <Select value={String(data.seconds)} onValueChange={(v) => up({ seconds: Number(v) })}>
            <SelectTrigger data-testid="select-length"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="30">30 ሰከንድ</SelectItem>
              <SelectItem value="45">45 ሰከንድ</SelectItem>
              <SelectItem value="60">60 ሰከንድ</SelectItem>
              <SelectItem value="90">90 ሰከንድ (1.5 ደቂቃ)</SelectItem>
              <SelectItem value="120">120 ሰከንድ (2 ደቂቃ)</SelectItem>
              <SelectItem value="180">180 ሰከንድ (3 ደቂቃ)</SelectItem>
              <SelectItem value="240">240 ሰከንድ (4 ደቂቃ)</SelectItem>
              <SelectItem value="300">300 ሰከንድ (5 ደቂቃ)</SelectItem>
              <SelectItem value="360">360 ሰከንድ (6 ደቂቃ)</SelectItem>
              {![30, 45, 60, 90, 120, 180, 240, 300, 360].includes(data.seconds) && <SelectItem value={String(data.seconds)}>{data.seconds} ሰከንድ (ከጽሑፉ ጥልቀት)</SelectItem>}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>ቋንቋ</Label>
          <Select value={data.language || "am"} onValueChange={(v) => up({ language: v as any })}>
            <SelectTrigger data-testid="select-language"><SelectValue /></SelectTrigger>
            <SelectContent>{LANGUAGES.map((l) => <SelectItem key={l.id} value={l.id}>{l.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </div>

      {data.topic && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
          <div className="min-w-0"><div className="text-xs text-muted-foreground">የተመረጠ ርዕስ</div><div className="break-any font-semibold" data-testid="text-selected-topic">{data.topic}</div>{data.newsSource?.source && <a href={data.newsSource.link} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline" data-testid="link-news-source">ምንጭ፦ {data.newsSource.source}</a>}</div>
          <Button onClick={startScript} disabled={!!busy} data-testid="button-to-script">ስክሪፕት ፍጠር</Button>
        </div>
      )}

      <div className="rounded-xl border border-border bg-card p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold"><TrendingUp className="h-4 w-4 text-primary" /> በኢትዮጵያ አሁን የሚፈለጉ</div>
          <a href="https://trends.google.com/trending?geo=ET" target="_blank" rel="noopener noreferrer" className="text-xs text-primary underline-offset-2 hover:underline">ምንጭ፦ Google Trends</a>
        </div>
        {trends.isLoading ? <div className="text-sm text-muted-foreground">በመጫን ላይ...</div> :
          trends.data?.items?.length ? (
            <>
              <div className="flex flex-wrap gap-2">
                {trends.data.items.slice(0, 12).map((t: any, i: number) => (
                  <button key={i} type="button" onClick={() => setCustomTopic(t.title)} className="rounded-full border border-border px-3 py-1 text-sm hover:border-primary" data-testid={`chip-trend-${i}`}>
                    {t.title} <span className="text-xs text-muted-foreground font-num">{t.traffic}</span>
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-muted-foreground">የተሰበሰበበት፦ {new Date(trends.data.observed_at).toLocaleString()} · በየ15 ደቂቃው ይታደሳል</p>
            </>
          ) : <div className="text-sm text-muted-foreground">አዝማሚያዎችን ማግኘት አልተቻለም።</div>}
      </div>

      <AmNewsroomPanel onMake={makeFromAm} busy={!!busy} />

      <div className="rounded-xl border border-border bg-card p-4" data-testid="panel-inputs">
        <div className="mb-3 font-semibold">ሌሎች የመጀመሪያ መንገዶች</div>
        <Tabs defaultValue="text">
          <TabsList className="grid h-auto w-full grid-cols-2 gap-1 sm:grid-cols-4">
            <TabsTrigger value="text" data-testid="tab-input-text"><FileText className="mr-1 h-4 w-4" />ረጅም ጽሑፍ</TabsTrigger>
            <TabsTrigger value="media" data-testid="tab-input-media"><Video className="mr-1 h-4 w-4" />ድምጽ/ቪዲዮ</TabsTrigger>
            <TabsTrigger value="image" data-testid="tab-input-image"><ImageIcon className="mr-1 h-4 w-4" />ምስል</TabsTrigger>
            <TabsTrigger value="audience" data-testid="tab-input-audience"><MessageSquare className="mr-1 h-4 w-4" />ተከታዮች</TabsTrigger>
          </TabsList>
          <TabsContent value="text" className="space-y-2">
            <p className="text-sm text-muted-foreground">ጽሑፍ፣ ዜና ወይም ብሎግ ለጥፍ፤ AI ወደ አጭር የቪዲዮ ስክሪፕት ይቀይረዋል (Text-to-Video)።</p>
            <Textarea rows={5} placeholder="ረጅም ጽሑፍ እዚህ ለጥፍ..." value={longText} onChange={(e) => setLongText(e.target.value)} data-testid="input-long-text" />
            <label className="flex items-start gap-2 rounded-lg border border-border p-2 text-sm" data-testid="label-full-mode">
              <Switch checked={!!data.fullMode} onCheckedChange={(v) => up({ fullMode: v })} data-testid="switch-full-mode" />
              <span><b>ሙሉውን ጽሑፍ ሳይቆረጥ አንብብ (Full Mode)</b><br /><span className="text-xs text-muted-foreground">AI አያሳጥረውም — እያንዳንዱ ዓረፍተ ነገር ይነበባል፤ የቪዲዮው ርዝመት እንደ ጽሑፉ ይሆናል።</span></span>
            </label>
            <Button onClick={longTextToScript} disabled={!!busy || longText.trim().length < 20} data-testid="button-long-text">{spinner("longtext") || <Wand2 className="h-4 w-4" />} {data.fullMode ? "ሙሉውን ወደ ስክሪፕት አስገባ" : "ወደ ስክሪፕት ቀይር"}</Button>
          </TabsContent>
          <TabsContent value="media" className="space-y-2">
            <p className="text-sm text-muted-foreground">የራስህን ድምጽ ወይም ቪዲዮ ጫን። ድምጹ የቪዲዮው ድምጽ ይሆናል፤ ቪዲዮው ዳራ ይሆናል። ከዚያ AI ጽሑፉን አውጥቶ ንዑስ-ርዕስ ይሰራል (Video-to-Text)።</p>
            <div className="flex flex-wrap gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-secondary" data-testid="button-upload-media">
                {spinner("media-upload") || <Upload className="h-4 w-4" />} ድምጽ ወይም ቪዲዮ ጫን
                <input type="file" accept="audio/*,video/*" className="hidden" onChange={(e) => e.target.files?.[0] && uploadMedia(e.target.files[0])} />
              </label>
              <Button variant="secondary" onClick={transcribe} disabled={!!busy || !data.audioUrl || !data.ownVoice} data-testid="button-transcribe">{spinner("stt") || <FileText className="h-4 w-4" />} ጽሑፉን አውጣ</Button>
              <Button variant="secondary" onClick={autocut} disabled={!!busy || !data.ownVoice || !!data.bgVideoUrl} data-testid="button-autocut">{spinner("autocut") || <Scissors className="h-4 w-4" />} ጸጥታዎችን ቁረጥ</Button>
            </div>
            {uploaded && <p className="text-xs text-muted-foreground font-num">ተጭኗል፦ {uploaded.isVideo ? "ቪዲዮ" : "ድምጽ"} · {(Number(uploaded.duration) || 0).toFixed(1)} ሰከንድ</p>}
            {data.bgVideoUrl && data.ownVoice && <p className="text-xs text-muted-foreground">ማሳሰቢያ፦ ቪዲዮ ሲኖር ድምጽና ምስሉ እንዳይለያዩ ጸጥታ መቁረጥ የሚሰራው በድምጽ ፋይል ብቻ ነው።</p>}
          </TabsContent>
          <TabsContent value="image" className="space-y-2">
            <p className="text-sm text-muted-foreground">ፎቶ ጫን፤ እንቅስቃሴ ያለው ዳራ ይሆናል (Ken Burns)። ወይም AI ፎቶውን ወደ እውነተኛ ቪዲዮ ክሊፕ ይቀይረዋል (Image-to-Video)።</p>
            <div className="flex flex-wrap gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-secondary" data-testid="button-upload-image">
                {spinner("img-upload") || <Upload className="h-4 w-4" />} ፎቶ ጫን
                <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && uploadImageBg(e.target.files[0])} />
              </label>
              <Button variant="secondary" onClick={animateImage} disabled={!!busy || !data.bgUrl} data-testid="button-animate-image">{spinner("clip") || <Video className="h-4 w-4" />} ፎቶውን አንቀሳቅስ (AI)</Button>
            </div>
            {busy === "clip" && <p className="text-xs text-muted-foreground">AI ቪዲዮ ክሊፕ እየተፈጠረ ነው፤ 1–4 ደቂቃ ሊወስድ ይችላል...</p>}
          </TabsContent>
          <TabsContent value="audience" className="space-y-2">
            <p className="text-sm text-muted-foreground">የተከታዮችህን አስተያየቶች ለጥፍ፤ AI ምን እንደሚፈልጉ አጠቃሎ አዲስ ርዕሶች ይጠቁማል።</p>
            <Textarea rows={4} placeholder="አስተያየቶቹን እዚህ ለጥፍ..." value={audienceText} onChange={(e) => setAudienceText(e.target.value)} data-testid="input-audience" />
            <Button onClick={analyzeAudience} disabled={!!busy || audienceText.trim().length < 10} data-testid="button-audience">{spinner("audience") || <Sparkles className="h-4 w-4" />} አስተያየቶቹን ተንትን</Button>
            {themes.length > 0 && <div className="flex flex-wrap gap-1.5" data-testid="list-themes">{themes.map((t, i) => <Badge key={i} variant="secondary">{t}</Badge>)}</div>}
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );

  const StepScript = (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 text-sm text-muted-foreground">ርዕስ፦ <span className="break-any font-semibold text-foreground">{data.topic || "—"}</span></div>
        <Button variant={s ? "secondary" : "default"} onClick={() => writeFromArticle(data)} disabled={!!busy || !data.topic} data-testid="button-generate-script">
          {spinner("script") || <RefreshCw className="h-4 w-4" />} {s ? "እንደገና ጻፍ" : "ስክሪፕት ፍጠር"}
        </Button>
      </div>
      {busy === "script" && !s && <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground" data-testid="text-writing">{data.newsSource?.badge ? <><Loader2 className="h-4 w-4 animate-spin" /> ሙሉውን ጽሑፍ ከ{data.newsSource.source} እያነበብኩ ነው፤ ከዚያ ስክሪፕቱን እጽፋለሁ…</> : "AI ስክሪፕቱን በአማርኛ እየጻፈ ነው..."}</div>}
      {busy === "script" && s && data.newsSource?.badge && <div className="flex items-center gap-2 rounded-lg border border-dashed p-3 text-xs text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> ሙሉውን ጽሑፍ እንደገና እያነበብኩና እየጻፍኩ ነው…</div>}
      {data.newsSource?.read && <ArticleReadNote r={data.newsSource.read} seconds={data.seconds} />}
      {s && (
        <>
          <div className="space-y-1.5">
            <Label>ርዕስ (Title)</Label>
            <Input value={s.title} onChange={(e) => up({ script: { ...s, title: e.target.value } })} data-testid="input-script-title" />
            {data.fullMode && !!fullSugg?.titles.length && (
              <div className="flex flex-wrap gap-2 pt-1">
                {fullSugg.titles.map((t, i) => (
                  <button key={i} type="button" className={`rounded-lg border px-3 py-1.5 text-left text-sm hover:border-primary ${s.title === t ? "border-primary bg-primary/10" : "border-dashed border-border"}`} onClick={() => up({ script: { ...s, title: t }, topic: t })} data-testid={`button-full-title-${i}`}>
                    <Wand2 className="mr-1 inline h-3.5 w-3.5 text-primary" />{t}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label className="flex items-center gap-2">Hook <span className="text-xs font-normal text-muted-foreground">— የመጀመሪያዎቹ 3 ሰከንዶች</span></Label>
            <Textarea rows={2} value={s.hook} onChange={(e) => up({ script: { ...s, hook: e.target.value } })} data-testid="input-hook" />
            {data.fullMode && !!fullSugg?.hooks.length && (
              <div className="flex flex-wrap gap-2 pt-1">
                {fullSugg.hooks.map((h, i) => (
                  <button key={i} type="button" className={`rounded-lg border px-3 py-1.5 text-left text-sm hover:border-primary ${s.hook === h ? "border-primary bg-primary/10" : "border-dashed border-border"}`} onClick={() => { const ns = { ...s, hook: h }; up({ script: ns, segments: buildSegments(ns, 0), audioUrl: "", duration: 0 }); }} data-testid={`button-full-hook-${i}`}>
                    <Wand2 className="mr-1 inline h-3.5 w-3.5 text-primary" />{h}
                  </button>
                ))}
              </div>
            )}
            {!!s.altHooks?.length && (
              <div className="flex flex-wrap gap-2 pt-1">
                {s.altHooks.map((h, i) => (
                  <button key={i} type="button" className="rounded-lg border border-dashed border-border px-3 py-1.5 text-left text-sm hover:border-primary" onClick={() => up({ script: { ...s, hook: h, altHooks: s.altHooks!.map((x, j) => (j === i ? s.hook : x)) } })} data-testid={`button-alt-hook-${i}`}>
                    <Wand2 className="mr-1 inline h-3.5 w-3.5 text-primary" />{h}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>ዋና ክፍል (Body) — እያንዳንዱ መስመር አንድ ንዑስ-ርዕስ</Label>
            <Textarea rows={6} value={s.body.join("\n")} onChange={(e) => up({ script: { ...s, body: e.target.value.split("\n") } })} data-testid="input-body" />
          </div>
          <div className="space-y-1.5">
            <Label>የተግባር ጥሪ (CTA)</Label>
            <Input value={s.cta} onChange={(e) => up({ script: { ...s, cta: e.target.value, ctaCustom: true } })} data-testid="input-cta" />
          </div>
          {data.studio === "panel" && (
            <div className="space-y-2 rounded-xl border border-border bg-card p-4" data-testid="panel-speakers">
              <div className="font-semibold">ተናጋሪዎች (Panel)</div>
              {scriptParts(normalizeSpeakers(s, "panel")).map((p, i) => {
                const sp = normalizeSpeakers(s, "panel").speakers!;
                const idx = p.kind === "hook" ? 0 : p.kind === "cta" ? sp.length - 1 : 1 + s.body.indexOf(p.text);
                return (
                  <div key={i} className="flex items-center gap-2 text-sm">
                    <button type="button" onClick={() => { const n = [...sp]; n[idx] = n[idx] === "A" ? "B" : "A"; up({ script: { ...s, speakers: n } }); }} className={`h-8 w-8 shrink-0 rounded-full font-bold ${sp[idx] === "B" ? "bg-[#7a2f2a] text-white" : "bg-primary text-primary-foreground"}`} data-testid={`button-speaker-${i}`}>{sp[idx]}</button>
                    <span className="min-w-0 flex-1 break-any">{p.text}</span>
                  </div>
                );
              })}
              <p className="text-xs text-muted-foreground">ተናጋሪውን ለመቀየር A/B ን ጫን።</p>
            </div>
          )}
          <div className="grid gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>የPrompt ቤተ-መጻሕፍት</Label>
              <Select value={data.template || "none"} onValueChange={(v) => up({ template: v === "none" ? "" : v })}>
                <SelectTrigger data-testid="select-template"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="none">ምንም</SelectItem>{library.map((t) => <SelectItem key={t.name} value={t.name}>{t.name}</SelectItem>)}</SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">በብራንድ መገለጫ ውስጥ አብነቶችን ጨምር። “እንደገና ጻፍ” ሲጫን ይተገበራል።</p>
            </div>
            <div className="space-y-1.5">
              <Label>Variant B Hook (ለA/B ሙከራ)</Label>
              <Input placeholder="ሁለተኛ Hook" value={data.variantB || ""} onChange={(e) => up({ variantB: e.target.value })} data-testid="input-variant-b" />
              {!!s.altHooks?.length && !data.variantB && <button type="button" className="text-xs text-primary hover:underline" onClick={() => up({ variantB: s.altHooks![0] })} data-testid="button-use-alt-as-b">የመጀመሪያውን አማራጭ Hook ተጠቀም</button>}
            </div>
          </div>
          {!data.newsSource?.read?.verified && <HookScore hook={hook} />}
          <div className="flex flex-wrap justify-end gap-2">
            <PublishToSite make={siteDraft} />
            <Button variant="secondary" onClick={() => setData((d) => ({ ...d, segments: buildSegments(s, d.duration) }))} data-testid="button-sync-subs">ንዑስ-ርዕስ አዘምን</Button>
            <Button onClick={() => setStep(3)} data-testid="button-to-voice">ወደ ድምጽ</Button>
          </div>
        </>
      )}
    </div>
  );

  const edgeOn = (data.ttsEngine || "edge") === "edge";
  const StepVoice = (
    <div className="space-y-5">
      <div className="rounded-xl border border-border bg-card p-4 space-y-3">
        <div className="flex items-center gap-2 font-semibold"><Mic className="h-4 w-4 text-primary" /> የአማርኛ ድምጽ (TTS)</div>
        <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
          <div className="space-y-1.5">
            <Label>ድምጽ ምረጥ</Label>
            <Select value={edgeOn ? edgeVoiceId(data.voice) : data.voice} onValueChange={(v) => up({ voice: v })}>
              <SelectTrigger data-testid="select-voice"><SelectValue /></SelectTrigger>
              <SelectContent>{(edgeOn ? EDGE_VOICES : VOICES).map((v) => <SelectItem key={v.id} value={v.id}>{v.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {(!data.language || data.language === "am") && <Button variant="outline" onClick={() => polishNow()} disabled={!!busy || !s} data-testid="button-polish-amharic">{spinner("polish") || <Sparkles className="h-4 w-4" />} አማርኛውን አርም</Button>}
          <Button onClick={() => genVoice()} disabled={!!busy || !s} data-testid="button-generate-voice">{spinner("tts") || <Mic className="h-4 w-4" />} {data.studio === "panel" ? "የውይይት ድምጽ ፍጠር" : "ድምጽ ፍጠር"}</Button>
        </div>
        {data.studio === "panel" && (
          <div className="space-y-1.5">
            <Label>የተናጋሪ B ድምጽ</Label>
            <Select value={edgeOn ? edgeVoiceId(data.voiceB || "charon") : data.voiceB || "charon"} onValueChange={(v) => up({ voiceB: v })}>
              <SelectTrigger data-testid="select-voice-b"><SelectValue /></SelectTrigger>
              <SelectContent>{(edgeOn ? EDGE_VOICES : VOICES).map((v) => <SelectItem key={v.id} value={v.id}>{v.label}</SelectItem>)}</SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">እያንዳንዱ መስመር በራሱ ድምጽ ይፈጠርና ይቀጣጠላል፤ ስለዚህ ንዑስ-ርዕሶቹ በትክክል ይገጥማሉ።</p>
          </div>
        )}
        {data.ownVoice && <div className="rounded-lg bg-primary/5 p-2 text-xs text-primary">የራስህ ድምጽ እየተጠቀምክ ነው። “ድምጽ ፍጠር” ብትጫን በAI ድምጽ ይተካል።</div>}
        {busy === "tts" && <p className="text-sm text-muted-foreground">ድምጹ እየተፈጠረ ነው፤ እስከ 1 ደቂቃ ሊወስድ ይችላል...</p>}
        {data.audioUrl && (
          <div className="space-y-1">
            <audio controls src={media(data.audioUrl)} className="w-full" data-testid="audio-voice" />
            <p className="text-xs text-muted-foreground font-num">ርዝመት፦ {(Number(data.duration) || 0).toFixed(1)} ሰከንድ · ንዑስ-ርዕሶች በዚህ ርዝመት ተቀናብረዋል</p>
          </div>
        )}
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3" data-testid="row-tts-engine">
          <div>
            <div className="text-sm font-medium">{edgeOn ? "ነጻ ድምጽ — Microsoft Edge (Mekdes / Ameha)" : "Gemini TTS (Preview)"}</div>
            <div className="text-xs text-muted-foreground">{edgeOn ? "ምንም ክፍያ ወይም የኮታ ገደብ የለውም።" : "የGemini ኮታን ይጠቀማል፤ ኮታ ሲያልቅ በራሱ ወደ ነጻው ድምጽ ይመለሳል።"}</div>
          </div>
          <label className="flex items-center gap-2 text-xs">Gemini <Switch checked={!edgeOn} onCheckedChange={(v) => up({ ttsEngine: v ? "gemini" : "edge" })} data-testid="switch-tts-gemini" /></label>
        </div>
      </div>

      <VoiceRecorder script={s ? scriptText(s) : ""} busy={!!busy} onUse={applyOwnVoice} onAutocut={autocut} canAutocut={!!data.ownVoice && !!data.audioUrl && !data.bgVideoUrl && !data.presenterVideoUrl}>
        <CameraTeleprompter script={s ? scriptText(s) : ""} busy={!!busy} onUse={applyCameraTake} hasTake={!!data.presenterVideoUrl} onRemove={() => up({ presenterVideoUrl: undefined })} />
      </VoiceRecorder>

      <div className="rounded-xl border border-border bg-card p-4 space-y-3">
        <div className="flex items-center gap-2 font-semibold"><Film className="h-4 w-4 text-primary" /> ስቱዲዮና አቅራቢ</div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => genBg()} disabled={!!busy} data-testid="button-generate-bg">{spinner("image") || <Sparkles className="h-4 w-4" />} {data.bgUrl ? "አዲስ ዳራ" : "የስቱዲዮ ዳራ ፍጠር"}</Button>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-secondary" data-testid="button-upload-presenter">
            {spinner("upload") || <Upload className="h-4 w-4" />} የአቅራቢ ፎቶ ጫን
            <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && uploadPresenter(e.target.files[0])} />
          </label>
          {data.presenterUrl && <Button variant="ghost" onClick={() => up({ presenterUrl: "" })} data-testid="button-remove-presenter">ፎቶውን አስወግድ</Button>}
          {data.presenterUrl && <Button variant="secondary" onClick={presenterStudio} disabled={!!busy} data-testid="button-presenter-studio">{spinner("pstudio") || <Wand2 className="h-4 w-4" />} ፎቶውን ወደ ስቱዲዮ አስገባ</Button>}
          {data.studio === "panel" && (
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-secondary" data-testid="button-upload-presenter-b">
              <Upload className="h-4 w-4" /> የአቅራቢ B ፎቶ
              <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && uploadPresenterB(e.target.files[0])} />
            </label>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>አቅራቢው እንዴት ይታይ?</Label>
            <Select value={data.presenterMode || "auto"} onValueChange={(v) => up({ presenterMode: v as any })}>
              <SelectTrigger data-testid="select-presenter-mode"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">በራስ (ፎቶ ካለ ፎቶ)</SelectItem>
                <SelectItem value="real">እውነተኛ የሚመስል AI አቅራቢ (Photorealistic)</SelectItem>
                <SelectItem value="photo">ፎቶ</SelectItem>
                <SelectItem value="avatar">የካርቱን አቫተር</SelectItem>
                <SelectItem value="wave">የድምጽ ሞገድ ብቻ (ፊት የለም)</SelectItem>
                <SelectItem value="none">ምንም (ዳራው ብቻ)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {needsConsent && (
            <div className="space-y-1.5">
              <Label>የፊት/ድምጽ ባለቤት ፈቃድ</Label>
              <Select value={data.consentId ? String(data.consentId) : "none"} onValueChange={(v) => up({ consentId: v === "none" ? null : Number(v), ...invalidateApproval(data) })}>
                <SelectTrigger data-testid="select-consent"><SelectValue placeholder="ፈቃድ ምረጥ" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">ፈቃድ አልተመረጠም</SelectItem>
                  {(consents.data || []).filter((c) => !c.revoked_at).map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.person}</SelectItem>)}
                </SelectContent>
              </Select>
              <button type="button" className="text-xs text-primary hover:underline" onClick={() => { setToolsTab("consent"); setToolsOpen(true); }} data-testid="button-open-consent">አዲስ ፈቃድ መዝግብ</button>
            </div>
          )}
        </div>
        {(data.presenterMode === "real" || ((data.presenterMode || "auto") === "auto" && data.studio !== "solo")) && (
          <div className="space-y-2" data-testid="panel-real-presenters">
            {anchorPanel}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-medium">የሚዛን ሚዲያ አቅራቢዎች</div>
              {data.studio === "panel" && <Button size="sm" variant="secondary" onClick={() => setData((d) => { const a = d.stockB || DEFAULT_B, b = d.stockA || DEFAULT_A; const d1 = { ...d, stockA: a, stockB: b }; const d2 = { ...d1, ...lowerThirdFor(d1, "A", a) }; return { ...d2, ...lowerThirdFor(d2, "B", b) }; })} data-testid="button-swap-presenters"><RefreshCw className="h-4 w-4" /> A ↔ B ቀያይር</Button>}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {!data.presenterUrl ? presenterGallery("stockA", `አቅራቢ A · ${anchorName(data, "A")}`) : <div className="rounded-lg border border-border p-3 text-sm text-muted-foreground">አቅራቢ A፦ የጫንከው ፎቶ ጥቅም ላይ ነው</div>}
              {data.studio === "panel" && (!data.presenterBUrl ? presenterGallery("stockB", `አቅራቢ B · ${anchorName(data, "B")}`) : <div className="rounded-lg border border-border p-3 text-sm text-muted-foreground">አቅራቢ B፦ የጫንከው ፎቶ ጥቅም ላይ ነው</div>)}
            </div>
            <p className="text-xs text-muted-foreground">እነዚህ በAI የተፈጠሩ ሰዎች ናቸው (እውነተኛ ሰው አይደሉም)፤ ስለዚህ የፈቃድ መዝገብ አያስፈልጋቸውም። ከስቱዲዮው ጋር ተዋህደው ከጠረጴዛ ጀርባ ተቀምጠው ይታያሉ።</p>
          </div>
        )}
        <div className="space-y-2 rounded-lg border border-border p-3" data-testid="panel-backdrop">
          <SponsorPanel sp={data.sponsor} onChange={(sp) => { up({ sponsor: sp }); try { localStorage.setItem("sponsorDefault", JSON.stringify(sp)); } catch {} }} />
          <div className="space-y-1.5" data-testid="group-framing">
            <div className="text-sm font-medium">የስቱዲዮ እይታ (Studio Framing)</div>
            <div className="grid grid-cols-3 gap-2">
              {([["wide", "ሰፊ (Wide)"], ["medium", "መካከለኛ (Medium)"], ["close", "ቅርብ (Close-up)"]] as const).map(([id, l]) => (
                <button key={id} type="button" onClick={() => up({ style: { ...data.style, framing: id } })} className={`rounded-lg border px-2 py-2 text-xs ${(data.style.framing || "medium") === id ? "border-primary bg-primary text-primary-foreground" : "border-border"}`} data-testid={`button-framing-${id}`}>{l}</button>
              ))}
            </div>
            <div className="text-xs text-muted-foreground">ሰፊ፦ ሙሉው ስቱዲዮ (ምልክቱ፣ ጠረጴዛው፣ ካሜራዎቹ) ሳይቆረጥ ይታያል · ቅርብ፦ በአቅራቢው ላይ ያተኩራል</div>
          </div>
          <div className="text-sm font-medium">የስቱዲዮ ዳራ (Studio Backdrop)</div>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
            {BACKDROPS.map((b) => {
              const on = (data.backdrop ?? defaultBackdrop(data.studio)) === b.id;
              return (
                <button key={b.id} type="button" onClick={() => up({ backdrop: b.id, bgVideoUrl: "" })} className={`overflow-hidden rounded-lg border-2 ${on ? "border-primary" : "border-transparent"}`} title={b.label} data-testid={`button-backdrop-${b.id}`}>
                  <img src={b.thumb || b.url} alt={b.label} className="aspect-[9/16] w-full object-cover" />
                </button>
              );
            })}
            <button type="button" onClick={() => (data.bgUrl ? up({ backdrop: "ai", bgVideoUrl: "" }) : genBg())} className={`flex aspect-[9/16] flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed text-[10px] ${(data.backdrop ?? defaultBackdrop(data.studio)) === "ai" ? "border-primary" : "border-border"}`} data-testid="button-backdrop-ai">
              {data.bgUrl ? <img src={media(data.bgUrl)} alt="AI" className="h-full w-full object-cover" /> : <><Sparkles className="h-4 w-4" />ከርዕሱ ጋር (AI)</>}
            </button>
            <button type="button" onClick={() => up({ backdrop: "color", bgColor: data.bgColor || "#0f3d30", bgVideoUrl: "" })} className={`flex aspect-[9/16] items-center justify-center rounded-lg border-2 text-[10px] text-white ${(data.backdrop ?? defaultBackdrop(data.studio)) === "color" ? "border-primary" : "border-transparent"}`} style={{ background: `radial-gradient(circle at 50% 35%, ${data.bgColor || "#0f3d30"}cc, ${data.bgColor || "#0f3d30"} 60%, #000)` }} data-testid="button-backdrop-color">ቀለም ብቻ</button>
          </div>
          {data.bgVideoUrl && <div className="flex flex-wrap items-center gap-2 rounded-md bg-accent/60 p-2 text-xs text-accent-foreground">የቪዲዮ ዳራ (AI clip) ከስቱዲዮው ዳራ በላይ እየታየ ነው። <button type="button" className="font-semibold text-primary hover:underline" onClick={() => up({ bgVideoUrl: "" })} data-testid="button-clear-bgvideo">የቪዲዮ ዳራውን አስወግድ</button></div>}
          <div className="text-xs text-muted-foreground">{BACKDROPS.find((b) => b.id === (data.backdrop ?? defaultBackdrop(data.studio)))?.label || ((data.backdrop ?? defaultBackdrop(data.studio)) === "ai" ? "ከርዕሱ ጋር የሚስማማ በAI የተፈጠረ ስቱዲዮ" : (data.backdrop ?? defaultBackdrop(data.studio)) === "color" ? "ቀለም ብቻ (Gradient)" : "የራስ ዳራ")}</div>
          <div className="space-y-1.5 pt-1">
            <Label>የዳራ ቀለም {(data.backdrop ?? defaultBackdrop(data.studio)) === "color" ? "" : "(Tint)"}</Label>
            <div className="flex flex-wrap items-center gap-2">
              {BG_COLORS.map((c0) => <button key={c0} type="button" aria-label={c0} onClick={() => up({ bgColor: c0, bgTint: (data.backdrop ?? defaultBackdrop(data.studio)) === "color" ? data.bgTint : data.bgTint || 0.35 })} className={`h-7 w-7 rounded-full border-2 ${data.bgColor === c0 ? "border-foreground" : "border-border"}`} style={{ background: c0 }} data-testid={`button-bgcolor-${c0.slice(1)}`} />)}
              <input type="color" value={data.bgColor || "#0f3d30"} onChange={(e) => up({ bgColor: e.target.value, bgTint: data.bgTint || 0.35 })} className="h-7 w-9 cursor-pointer rounded border border-border bg-transparent" aria-label="ሌላ ቀለም" data-testid="input-bgcolor" />
              {!!data.bgTint && <Button size="sm" variant="ghost" onClick={() => up({ bgTint: 0 })} data-testid="button-clear-tint">የመጀመሪያው ቀለም</Button>}
            </div>
            {(data.backdrop ?? defaultBackdrop(data.studio)) !== "color" && (
              <div className="flex items-center gap-3"><span className="w-20 text-xs text-muted-foreground">የቀለም ጥንካሬ</span>
                <Slider value={[Math.round((data.bgTint || 0) * 100)]} min={0} max={80} step={5} onValueChange={(v) => up({ bgTint: v[0] / 100, bgColor: data.bgColor || "#0f3d30" })} className="flex-1" data-testid="slider-tint" />
                <span className="w-10 text-right text-xs font-num">{Math.round((data.bgTint || 0) * 100)}%</span></div>
            )}
          </div>
        </div>
        {(data.presenterMode === "real" || ((data.presenterMode || "auto") === "auto" && data.studio !== "solo")) && !data.presenterUrl && (
          <div className="space-y-3 rounded-lg border border-border p-3" data-testid="panel-studio-setup">
            <div className="text-sm font-medium">የስቱዲዮ ዝግጅት (ጠረጴዛ · መብራት · ካሜራ)</div>
            <div className="space-y-1.5">
              <div className="text-xs text-muted-foreground">ጠረጴዛ</div>
              <div className="flex flex-wrap gap-2">
                {DESKS.map((k) => <button key={k.id} type="button" onClick={() => up({ desk: k.id })} className={`rounded-full border px-3 py-1 text-xs ${deskOf(data) === k.id ? "border-primary bg-primary text-primary-foreground" : "border-border"}`} data-testid={`button-desk-${k.id}`}>{k.label}</button>)}
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="text-xs text-muted-foreground">የስቱዲዮ መብራት</div>
              <div className="flex flex-wrap gap-2">
                {Object.entries(LIGHTING).map(([id, L]) => <button key={id} type="button" onClick={() => up({ lighting: id })} className={`rounded-full border px-3 py-1 text-xs ${(data.lighting || "studio") === id ? "border-primary bg-primary text-primary-foreground" : "border-border"}`} data-testid={`button-light-${id}`}>{L.label}</button>)}
              </div>
            </div>
            <div className="flex items-center justify-between gap-3">
              <div><div className="text-sm">ባለብዙ ካሜራ (Wide / Close-up)</div><div className="text-xs text-muted-foreground">በእያንዳንዱ ዓረፍተ ነገር ካሜራው ይቀየራል</div></div>
              <Switch checked={data.camera !== false} onCheckedChange={(v) => up({ camera: v })} data-testid="switch-camera" />
            </div>
            <p className="text-xs text-muted-foreground">አቅራቢዎቹ ዳራቸው ተቆርጦ ከጠረጴዛው ጀርባ ይቀመጣሉ፤ ሲናገሩ ከንፈራቸው በድምጹ ይንቀሳቀሳል፣ ዓይናቸውን ያርገበግባሉ፣ ራሳቸውን ያንቀሳቅሳሉ፣ በእጅ ያብራራሉ፤ የሚያዳምጠው ራሱን ይነቀንቃል።</p>
          </div>
        )}
        {(data.presenterMode === "real" || ((data.presenterMode || "auto") === "auto" && data.studio !== "solo")) && !data.presenterUrl && (
          <EvidencePanel data={data} up={up} uploadFile={uploadFile} busy={!!busy} onRewrite={() => { setStep(2); genScript(); }} />
        )}
        <BroadcastPanel data={data} up={up} onLogo={uploadLogo} onTranslate={translateAll} translating={busy === "translate"} radarHeads={() => radarItems().filter((x) => x.titleAm).map((x) => x.titleAm)} />
        {data.presenterMode === "avatar" && (
          <div className="grid gap-3 sm:grid-cols-2">
            {avatarPicker("avatar", data.avatar || defaultAvatar)}
            {data.studio === "panel" && avatarPicker("avatarB", data.avatarB || defaultAvatarB)}
          </div>
        )}
        {busy === "image" && <p className="text-sm text-muted-foreground">ዳራው እየተሳለ ነው፤ እስከ 1 ደቂቃ ሊወስድ ይችላል...</p>}
        <div className="rounded-lg bg-accent/60 p-3 text-sm text-accent-foreground">
          <b>የግላዊነት ሁነታ፦</b> በዜና እና በውይይት ስቱዲዮ፣ ፎቶ ካልጫንክ እውነተኛ የሚመስሉ የAI አቅራቢዎች ይታያሉ። በብቸኛ ሁነታ ፊትህ ሳይታይ በድምጽ የሚንቀሳቀስ ሞገድ ይታያል። የካርቱን አቫተሩ አፉ በድምጹ ጥንካሬ ይንቀሳቀሳል፤ ብልጭ ይላል። እውነተኛ የከንፈር ማመሳሰል (Lip-Sync) ለማግኘት “እውነተኛ AI ቪዲዮ” ሁነታን ምረጥ (Hedra API ቁልፍ ያስፈልጋል)።
        </div>
      </div>
      <div className="flex justify-end"><Button onClick={() => setStep(4)} data-testid="button-to-edit">ወደ አርትዖት</Button></div>
    </div>
  );

  const total = Math.max(Number(data.duration) || 0, Number(data.segments.at(-1)?.end) || 0, 1);
  const StepEdit = (
    <div className="space-y-5">
      <ViralDirectorPanel host={{ viral: data.viral, segments: data.segments, duration: data.duration, audioUrl: data.audioUrl, title: data.script?.title || data.topic, scriptText: [data.script?.hook, ...(data.script?.body || [])].filter(Boolean).join(" "), lang: "am" }}
        onViral={(viral) => setData((x) => ({ ...x, viral }))} upload={(f) => uploadFile(f)} projects={projects as any} pid={pid} />
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="font-semibold">የጊዜ ሰሌዳ (Timeline)</div>
          <span className="text-xs text-muted-foreground font-num">{total.toFixed(1)} ሰ.</span>
        </div>
        <div className="space-y-1.5">
          <div className="flex h-9 overflow-hidden rounded-md border border-border" data-testid="timeline-subs">
            {data.segments.map((g, i) => (
              <div key={i} title={g.text} style={{ width: `${((g.end - g.start) / total) * 100}%` }}
                className={`flex items-center justify-center truncate border-r border-background px-1 text-[11px] font-medium ${g.kind === "hook" ? "bg-[#E0B53A] text-black" : g.kind === "cta" ? "bg-primary/70 text-white" : "bg-primary text-primary-foreground"}`}>
                {i + 1}
              </div>
            ))}
          </div>
          <div className="flex h-6 items-center rounded-md border border-border bg-secondary px-2 text-[11px] text-muted-foreground">{data.audioUrl ? "ድምጽ (Voice track)" : "ድምጽ የለም — በደረጃ 3 ፍጠር"}</div>
          {data.bgUrl && <div className="flex h-6 items-center rounded-md border border-border bg-secondary px-2 text-[11px] text-muted-foreground">ዳራ (Background){data.kenBurns !== false ? " · Ken Burns" : ""}</div>}
          {!!(data.broll || []).filter(Boolean).length && (
            <div className="flex h-10 overflow-hidden rounded-md border border-border" data-testid="timeline-broll">
              {data.segments.map((g, i) => (
                <div key={i} style={{ width: `${((g.end - g.start) / total) * 100}%` }} className="border-r border-background bg-secondary">
                  {data.broll?.[i] ? <img src={media(data.broll[i])} alt={`B-roll ${i + 1}`} crossOrigin="anonymous" className="h-full w-full object-cover" /> : null}
                </div>
              ))}
            </div>
          )}
          {data.bgVideoUrl && <div className="flex h-6 items-center rounded-md border border-border bg-primary/10 px-2 text-[11px] text-primary">ቪዲዮ ዳራ (Video track)</div>}
          {data.music && data.music.style !== "none" && <div className="flex h-6 items-center rounded-md border border-border bg-[#E0B53A]/20 px-2 text-[11px]">ሙዚቃ (Music) · {data.music.duck !== false ? "ድምጽ ሲኖር ይቀንሳል" : "ቋሚ"}</div>}
          {data.logoUrl && <div className="flex h-6 items-center rounded-md border border-border bg-secondary px-2 text-[11px] text-muted-foreground">ሎጎ (Overlay)</div>}
        </div>
      </div>

      <div className="space-y-4 rounded-xl border border-border bg-card p-4" data-testid="panel-media-tools">
        <div className="font-semibold">B-roll፣ ቪዲዮ፣ ሙዚቃና ዲዛይን</div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => genBroll("stock")} disabled={!!busy || !data.segments.length} data-testid="button-broll">{spinner("broll") || <ImageIcon className="h-4 w-4" />} ነጻ የስቶክ ምስሎች (B-roll)</Button>
          <Button variant="ghost" onClick={() => genBroll("ai")} disabled={!!busy || !data.segments.length} data-testid="button-broll-ai" title="የGemini ኮታ ይጠቀማል">AI ምስል (ኮታ ይጠቀማል)</Button>
          {!!data.broll?.length && <Button variant="ghost" onClick={() => up({ broll: [] })} data-testid="button-clear-broll">B-roll አስወግድ</Button>}
        </div>
        {busy === "broll" && <p className="text-xs text-muted-foreground">ምስሎቹ እየተሳሉ ነው፤ 1–2 ደቂቃ ሊወስድ ይችላል...</p>}
        <ClipsPanel data={data} up={up} />
        <div className="space-y-1.5">
          <Label>AI ቪዲዮ ክሊፕ (Text-to-Video)</Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input placeholder="ለምሳሌ፦ በአዲስ አበባ ጎዳና ላይ ጠዋት፣ ቡና ሲፈላ" value={clipPrompt} onChange={(e) => setClipPrompt(e.target.value)} data-testid="input-clip-prompt" />
            <Button variant="secondary" onClick={textClip} disabled={!!busy} data-testid="button-text-clip">{spinner("clip") || <Video className="h-4 w-4" />} ክሊፕ ፍጠር</Button>
            {data.bgVideoUrl && <Button variant="ghost" onClick={() => up({ bgVideoUrl: "" })} data-testid="button-remove-video">ቪዲዮውን አስወግድ</Button>}
          </div>
          {busy === "clip" && <p className="text-xs text-muted-foreground">8 ሰከንድ ክሊፕ እየተፈጠረ ነው፤ 1–4 ደቂቃ ሊወስድ ይችላል። ቪዲዮው ይደጋገማል።</p>}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label className="flex items-center gap-1"><Music className="h-4 w-4" /> የጀርባ ሙዚቃ</Label>
            <Select value={data.music?.style || "none"} onValueChange={(v) => up({ music: { volume: 0.3, duck: true, ...(data.music || {}), style: v as any } })}>
              <SelectTrigger data-testid="select-music"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="none">ሙዚቃ የለም</SelectItem><SelectItem value="calm">የተረጋጋ</SelectItem><SelectItem value="upbeat">ፈጣን</SelectItem><SelectItem value="news">የዜና ምት</SelectItem><SelectItem value="custom">የራስህ / AI ሙዚቃ</SelectItem></SelectContent>
            </Select>
          </div>
          {data.music?.style === "custom" && <MusicPanel data={data} up={up} />}
          <div className="space-y-2">
            <Label>የሙዚቃ መጠን፦ <span className="font-num">{Math.round((data.music?.volume ?? 0.3) * 100)}%</span></Label>
            <Slider min={0} max={1} step={0.05} value={[data.music?.volume ?? 0.3]} onValueChange={([v]) => up({ music: { style: "calm", duck: true, ...(data.music || {}), volume: v } })} data-testid="slider-music" />
          </div>
          <div className="flex items-center justify-between gap-2 self-end rounded-md border border-border px-3 py-2">
            <Label htmlFor="duck">ድምጽ ሲኖር ሙዚቃው ይቀንስ</Label>
            <Switch id="duck" checked={data.music?.duck !== false} onCheckedChange={(v) => up({ music: { style: "calm", volume: 0.3, ...(data.music || {}), duck: v } })} data-testid="switch-duck" />
          </div>
          <div className="space-y-1.5">
            <Label>የግዕዝ ፊደል</Label>
            <Select value={data.style.font || "Noto Sans Ethiopic"} onValueChange={(v) => up({ style: { ...data.style, font: v } })}>
              <SelectTrigger data-testid="select-font"><SelectValue /></SelectTrigger>
              <SelectContent>{FONTS.map((f) => <SelectItem key={f.id} value={f.id}><span style={{ fontFamily: f.id }}>{f.label}</span></SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>የጽሑፍ እንቅስቃሴ</Label>
            <Select value={data.style.textAnim || "none"} onValueChange={(v) => up({ style: { ...data.style, textAnim: v as any } })}>
              <SelectTrigger data-testid="select-text-anim"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="none">ቋሚ</SelectItem><SelectItem value="pop">ብቅ ማለት (Pop)</SelectItem><SelectItem value="karaoke">ቃል በቃል (Karaoke)</SelectItem></SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>ሽግግር (Transition)</Label>
            <Select value={data.style.transition || "fade"} onValueChange={(v) => up({ style: { ...data.style, transition: v as any } })}>
              <SelectTrigger data-testid="select-transition"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="fade">ቀስ ብሎ (Fade)</SelectItem><SelectItem value="slide">መንሸራተት (Slide)</SelectItem><SelectItem value="zoom">ማጉላት (Zoom)</SelectItem><SelectItem value="cut">ቀጥታ (Cut)</SelectItem></SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2">
            <Label htmlFor="kb">የዳራ እንቅስቃሴ (Ken Burns)</Label>
            <Switch id="kb" checked={data.kenBurns !== false} onCheckedChange={(v) => up({ kenBurns: v })} data-testid="switch-kenburns" />
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-secondary" data-testid="button-upload-logo">
              {spinner("logo") || <Upload className="h-4 w-4" />} ሎጎ/Watermark ጫን
              <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && uploadLogo(e.target.files[0])} />
            </label>
            {data.logoUrl && <Button variant="ghost" onClick={() => up({ logoUrl: "" })} data-testid="button-remove-logo">ሎጎውን አስወግድ</Button>}
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label>ንዑስ-ርዕሶች (Amharic Subtitles)</Label>
          {s && <Button size="sm" variant="secondary" onClick={() => setData((d) => ({ ...d, segments: buildSegments(s, d.duration) }))} data-testid="button-retime">ጊዜውን በራስ አስላ</Button>}
        </div>
        {data.segments.length === 0 && <p className="text-sm text-muted-foreground">ንዑስ-ርዕስ ለመፍጠር መጀመሪያ ስክሪፕት ጻፍ።</p>}
        {data.segments.map((g, i) => (
          <div key={i} className="grid gap-2 rounded-lg border border-border bg-card p-2 sm:grid-cols-[auto_1fr_auto]">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-secondary text-xs font-semibold font-num">{i + 1}</span>
            <Input value={g.text} onChange={(e) => setData((d) => ({ ...d, segments: d.segments.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) }))} data-testid={`input-sub-${i}`} />
            {mode === "pro" ? (
              <div className="flex items-center gap-1 text-xs">
                <Input type="number" step="0.1" className="h-8 w-20 font-num" value={g.start} onChange={(e) => setData((d) => ({ ...d, segments: d.segments.map((x, j) => (j === i ? { ...x, start: Number(e.target.value) } : x)) }))} data-testid={`input-sub-start-${i}`} />
                <span>–</span>
                <Input type="number" step="0.1" className="h-8 w-20 font-num" value={g.end} onChange={(e) => setData((d) => ({ ...d, segments: d.segments.map((x, j) => (j === i ? { ...x, end: Number(e.target.value) } : x)) }))} data-testid={`input-sub-end-${i}`} />
              </div>
            ) : <span className="self-center text-xs text-muted-foreground font-num">{(Number(g.start) || 0).toFixed(1)}–{(Number(g.end) || 0).toFixed(1)} ሰ.</span>}
          </div>
        ))}
      </div>

      <div className="grid gap-4 rounded-xl border border-border bg-card p-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label>የፊደል መጠን፦ <span className="font-num">{data.style.fontSize}</span></Label>
          <Slider min={30} max={64} step={2} value={[data.style.fontSize]} onValueChange={([v]) => up({ style: { ...data.style, fontSize: v } })} data-testid="slider-font" />
        </div>
        <div className="space-y-2">
          <Label>የንዑስ-ርዕስ ቦታ</Label>
          <Select value={data.style.position} onValueChange={(v) => up({ style: { ...data.style, position: v as any } })}>
            <SelectTrigger data-testid="select-sub-position"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="low">ታች</SelectItem><SelectItem value="mid">መሃል</SelectItem></SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>{data.studio === "panel" ? "የአቅራቢ A ስም" : "Lower-third ስም"}</Label>
          <Input placeholder="ለምሳሌ፦ ነጋሱ ሲሳይ" value={data.style.lowerName} onChange={(e) => up({ style: { ...data.style, lowerName: e.target.value } })} data-testid="input-lower-name" />
        </div>
        <div className="space-y-1.5">
          <Label>{data.studio === "panel" ? "የአቅራቢ A ማዕረግ" : "Lower-third ማዕረግ"}</Label>
          {data.studio === "panel"
            ? <Input placeholder="ለምሳሌ፦ የፖለቲካ ተንታኝ" value={data.style.titleA || ""} onChange={(e) => up({ style: { ...data.style, titleA: e.target.value } })} data-testid="input-title-a" />
            : <Input placeholder="ለምሳሌ፦ የቴክ ዘጋቢ" value={data.style.lowerRole} onChange={(e) => up({ style: { ...data.style, lowerRole: e.target.value } })} data-testid="input-lower-role" />}
        </div>
        {data.studio === "panel" && (
          <>
            <div className="space-y-1.5">
              <Label>የአቅራቢ B ስም</Label>
              <Input placeholder="ለምሳሌ፦ ሰላም አበበ" value={data.style.nameB ?? data.style.lowerRole ?? ""} onChange={(e) => up({ style: { ...data.style, nameB: e.target.value } })} data-testid="input-name-b" />
            </div>
            <div className="space-y-1.5">
              <Label>የአቅራቢ B ማዕረግ</Label>
              <Input placeholder="ለምሳሌ፦ የኢኮኖሚ ባለሙያ" value={data.style.titleB || ""} onChange={(e) => up({ style: { ...data.style, titleB: e.target.value } })} data-testid="input-title-b" />
            </div>
          </>
        )}
        {mode === "pro" && (
          <>
            <div className="space-y-2">
              <Label>የብራንድ ቀለም</Label>
              <div className="flex gap-2">
                {["#E0B53A", "#2FA37A", "#D9534F", "#4C8DF6", "#FFFFFF"].map((c) => (
                  <button key={c} type="button" aria-label={c} onClick={() => up({ style: { ...data.style, accent: c } })} className={`h-8 w-8 rounded-full border-2 ${data.style.accent === c ? "border-foreground" : "border-border"}`} style={{ background: c }} data-testid={`button-accent-${c.slice(1)}`} />
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 self-end">
              <Label htmlFor="hooktitle">Hook ርዕስ በስቱዲዮው ላይ (መጀመሪያ {data.style.hookSecs ?? 10} ሰከንድ)</Label>
              <Switch id="hooktitle" checked={data.style.showHookTitle} onCheckedChange={(v) => up({ style: { ...data.style, showHookTitle: v } })} data-testid="switch-hook-title" />
            </div>
            {data.style.showHookTitle && (
              <div className="flex items-center justify-between gap-2 self-end">
                <span className="text-sm">የHook ርዕስ ቆይታ</span>
                <div className="flex gap-1">
                  {[5, 10, 15].map((n) => (
                    <button key={n} type="button" onClick={() => up({ style: { ...data.style, hookSecs: n } })} className={`rounded-full border px-3 py-1 text-sm ${(data.style.hookSecs ?? 10) === n ? "border-primary bg-primary text-primary-foreground" : "border-border"}`} data-testid={`button-hooksecs-${n}`}>{n} ሰ.</button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
      <div className="flex justify-end"><Button onClick={() => setStep(5)} data-testid="button-to-check">ወደ ፍተሻ</Button></div>
    </div>
  );

  const c = data.check;
  const StepCheck = (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <p className="text-sm text-muted-foreground">ስክሪፕቱ ከ{platformsOf(data).join("፣ ")} የማህበረሰብ መመሪያዎችና ከኢትዮጵያ አውድ አንጻር ይፈተሻል።</p>
        </div>
        <Button onClick={() => runCheck()} disabled={!!busy || !s} data-testid="button-run-check">{spinner("check") || <ShieldCheck className="h-4 w-4" />} {c ? "እንደገና ፈትሽ" : "ፍተሻ ጀምር"}</Button>
      </div>
      <div className="space-y-1.5" data-testid="panel-platforms">
        <Label>የሚታተምባቸው መድረኮች (ብዙ መምረጥ ይቻላል)</Label>
        <div className="flex flex-wrap gap-2">
          {ALL_PLATFORMS.map((p) => {
            const on = platformsOf(data).includes(p);
            return (
              <button key={p} type="button" onClick={() => togglePlatform(p)} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm ${on ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:bg-secondary"}`} aria-pressed={on} data-testid={`toggle-platform-${p.split(" ")[0].toLowerCase()}`}>
                {on ? <CheckCircle2 className="h-4 w-4" /> : <Circle className="h-4 w-4" />}{p}
              </button>
            );
          })}
        </div>
      </div>
      {checkStale && <div className="flex items-center gap-2 rounded-lg border border-[#E0B53A] bg-accent p-3 text-sm text-accent-foreground"><AlertTriangle className="h-4 w-4" /> ስክሪፕቱ ከፍተሻው በኋላ ተቀይሯል — እንደገና ፈትሽ።</div>}
      {c && (
        <>
          <div className={`rounded-xl border p-4 ${c.status === "green" ? "border-primary bg-primary/5" : c.status === "yellow" ? "border-[#E0B53A] bg-accent" : "border-destructive bg-destructive/5"}`} data-testid="status-check">
            <div className="flex items-center gap-2 font-semibold">
              {c.status === "green" ? <CheckCircle2 className="h-5 w-5 text-primary" /> : c.status === "yellow" ? <AlertTriangle className="h-5 w-5 text-[#9a7414]" /> : <XCircle className="h-5 w-5 text-destructive" />}
              {c.status === "green" ? "አረንጓዴ — ለህትመት ዝግጁ" : c.status === "yellow" ? "ቢጫ — ገምጋሚ ይመልከተው" : "ቀይ — እንዳይታተም ተከልክሏል"}
            </div>
            <p className="mt-1 text-sm">{c.summary}</p>
          </div>
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {c.items?.map((it, i) => (
              <li key={i} className="flex gap-3 p-3 text-sm" data-testid={`row-check-${i}`}>
                {it.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#9a7414]" />}
                <div className="min-w-0"><div className="font-medium">{it.rule}</div><div className="text-muted-foreground">{it.note}</div></div>
              </li>
            ))}
          </ul>
          {!data.newsSource?.read?.verified && <HookScore hook={hook} />}
          <div className="space-y-3 rounded-xl border border-border bg-card p-4">
            <div className="font-semibold">የህትመት መረጃ (Metadata)</div>
            <div className="space-y-1.5"><Label>መግለጫ (Caption)</Label>
              <Textarea rows={3} value={c.caption} onChange={(e) => up({ check: { ...c, caption: e.target.value } })} data-testid="input-caption" /></div>
            <div className="space-y-1.5"><Label>ሃሽታጎች</Label>
              <div className="flex flex-wrap gap-1.5" data-testid="list-hashtags">
                {cleanTags(c.hashtags).map((h) => (
                  <span key={h} className="inline-flex max-w-full items-center gap-1 break-all rounded-full bg-secondary px-2.5 py-1 text-sm" data-testid={`chip-hashtag-${h.slice(1)}`}>
                    {h}
                    <button type="button" aria-label="አስወግድ" onClick={() => up({ check: { ...c, hashtags: cleanTags(c.hashtags).filter((x) => x !== h) } })} className="text-muted-foreground hover:text-foreground"><XCircle className="h-3.5 w-3.5" /></button>
                  </span>
                ))}
              </div>
              <Textarea rows={2} value={c.hashtags?.join(" ")} onChange={(e) => up({ check: { ...c, hashtags: e.target.value.split(/\s+/).filter(Boolean) } })} onBlur={() => up({ check: { ...c, hashtags: cleanTags(c.hashtags) } })} className="text-sm" data-testid="input-hashtags" />
              <p className="text-xs text-muted-foreground">በክፍተት ለይተህ ጻፍ፤ እያንዳንዱ ሃሽታግ ሙሉ ቃል ሆኖ ይቀመጣል።</p></div>
            <div className="space-y-1.5"><Label>የThumbnail ጽሑፍ</Label>
              <Input value={c.thumbnailText} onChange={(e) => up({ check: { ...c, thumbnailText: e.target.value } })} data-testid="input-thumb" /></div>
            {!!c.replies?.length && (
              <div className="space-y-1.5"><Label>ለኮሜንቶች የመልስ ረቂቆች</Label>
                {c.replies.map((r, i) => <div key={i} className="rounded-md bg-secondary px-3 py-2 text-sm">{r}</div>)}</div>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button variant="secondary" onClick={makeThumbnail} disabled={!!busy} data-testid="button-thumbnail">{spinner("thumb") || <ImageIcon className="h-4 w-4" />} Thumbnail ፍጠር</Button>
              {data.thumbUrl && <a href={`${API_BASE}/api/download/${data.thumbUrl.split("/").pop()}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-secondary" data-testid="link-thumbnail"><Download className="h-4 w-4" /> Thumbnail አውርድ</a>}
            </div>
            {data.thumbUrl && <img src={media(data.thumbUrl)} alt="Thumbnail" className="w-28 rounded-lg border border-border" data-testid="img-thumbnail" />}
          </div>
        </>
      )}

      <div className="space-y-3 rounded-xl border border-border bg-card p-4" data-testid="panel-predict">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold"><Gauge className="h-4 w-4 text-primary" /> የአፈጻጸም ትንበያ</div>
          <Button size="sm" onClick={predict} disabled={!!busy || predicting || !s} data-testid="button-predict">{predicting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gauge className="h-4 w-4" />} {data.prediction ? "እንደገና ተንብይ" : "ተንብይ"}</Button>
        </div>
        {predicting && <p className="text-sm text-muted-foreground" data-testid="text-predicting">ለ{platformsOf(data).length}ቱም መድረኮች ትንበያ እየተሰላ ነው...</p>}
        {!data.prediction && !predicting && <p className="text-sm text-muted-foreground">ፍተሻው ሲጠናቀቅ ትንበያው በራሱ ይታያል፤ ወይም “ተንብይ”ን ጫን።</p>}
        {data.prediction && (
          <>
            <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-3">
              <div className="rounded-lg bg-primary/10 p-2"><div className="text-xs text-muted-foreground">የሚጠበቅ እይታ (7 ቀን)</div><div className="text-xl font-bold font-num text-primary" data-testid="text-est-views">{Math.round(data.prediction.views || (data.prediction.platforms || []).reduce((a, b) => a + (b.views || 0), 0)).toLocaleString()}</div></div>
              <div className="rounded-lg bg-primary/10 p-2"><div className="text-xs text-muted-foreground">አጠቃላይ ውጤት</div><div className="text-xl font-bold font-num text-primary" data-testid="text-score">{Math.round(data.prediction.score)}/100</div></div>
            </div>
            {!!data.prediction.platforms?.length && (
              <div className="overflow-x-auto rounded-lg border border-border" data-testid="table-platform-predict">
                <table className="w-full text-sm">
                  <thead className="bg-secondary text-xs text-muted-foreground"><tr><th className="px-2 py-1.5 text-left">መድረክ</th><th className="px-2 py-1.5 text-right">እይታ</th><th className="px-2 py-1.5 text-right">ቆይታ</th><th className="px-2 py-1.5 text-right">ውጤት</th></tr></thead>
                  <tbody>
                    {data.prediction.platforms.map((pp) => (
                      <tr key={pp.platform} className="border-t border-border align-top" data-testid={`row-predict-${pp.platform.split(" ")[0].toLowerCase()}`}>
                        <td className="px-2 py-1.5"><div className="font-medium">{pp.platform}</div>{pp.note && <div className="text-xs text-muted-foreground">{pp.note}</div>}</td>
                        <td className="px-2 py-1.5 text-right font-num"><div className="font-semibold">{pp.views.toLocaleString()}</div>{!!pp.viewsHigh && <div className="text-[11px] text-muted-foreground">{(pp.viewsLow || 0).toLocaleString()}–{pp.viewsHigh.toLocaleString()}</div>}</td>
                        <td className="px-2 py-1.5 text-right font-num">{Math.round(pp.retention)}%</td>
                        <td className="px-2 py-1.5 text-right"><div className="font-num font-semibold">{Math.round(pp.score)}</div><div className="ml-auto mt-1 h-1.5 w-14 overflow-hidden rounded bg-secondary"><div className="h-full bg-primary" style={{ width: `${Math.min(100, pp.score)}%` }} /></div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-secondary p-2"><div className="text-xs text-muted-foreground">በ3 ሰከንድ የሚቆዩ</div><div className="text-lg font-bold font-num" data-testid="text-hook-hold">{Math.round(data.prediction.hookHold)}%</div></div>
              <div className="rounded-lg bg-secondary p-2"><div className="text-xs text-muted-foreground">አማካይ መቆያ</div><div className="text-lg font-bold font-num" data-testid="text-retention">{Math.round(data.prediction.retention)}%</div></div>
              <div className="rounded-lg bg-secondary p-2"><div className="text-xs text-muted-foreground">ተሳትፎ</div><div className="text-lg font-bold">{({ low: "ዝቅተኛ", medium: "መካከለኛ", high: "ከፍተኛ" } as any)[data.prediction.engagement] || data.prediction.engagement}</div></div>
            </div>
            <ul className="space-y-1 text-sm">{data.prediction.reasons?.map((r, i) => <li key={i} className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />{r}</li>)}</ul>
            {!!data.prediction.fixes?.length && <div className="space-y-1"><div className="text-sm font-medium">ማሻሻያዎች</div><ul className="space-y-1 text-sm">{data.prediction.fixes.map((r, i) => <li key={i} className="flex gap-2"><Wand2 className="mt-0.5 h-4 w-4 shrink-0 text-[#9a7414]" />{r}</li>)}</ul></div>}
            {!!data.prediction.altTitles?.length && <div className="flex flex-wrap gap-2">{data.prediction.altTitles.map((t, i) => <button key={i} type="button" onClick={() => s && up({ script: { ...s, title: t } })} className="rounded-lg border border-dashed border-border px-3 py-1 text-sm hover:border-primary" data-testid={`button-alt-title-${i}`}>{t}</button>)}</div>}
            {data.prediction.bestTime && <p className="text-sm">የተሻለ የመለጠፊያ ሰዓት፦ <b>{data.prediction.bestTime}</b></p>}
          </>
        )}
        <div className="rounded-lg bg-accent/50 p-2 text-xs text-accent-foreground">
          {pmodel.ready ? <>የግል ሞዴልህ (ከ<span className="font-num">{pmodel.n}</span> ቪዲዮዎች የተማረ) ለዚህ ቪዲዮ <b className="font-num">{pmodel.views.toLocaleString()}</b> ያህል እይታ ይጠብቃል።</> : <>ይህ የAI ግምት ነው። ከ5 የታተሙ ቪዲዮዎች ውጤት በኋላ ከራስህ ዳታ የሚማር የግል ሞዴል ይነቃል (<span className="font-num">{pmodel.n}</span>/5)።</>}
        </div>
      </div>

      <div className="space-y-2 rounded-xl border border-border bg-card p-4" data-testid="panel-reply">
        <div className="flex items-center gap-2 font-semibold"><MessageSquare className="h-4 w-4 text-primary" /> ለአስተያየት መልስ ረዳት</div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input placeholder="የመጣውን አስተያየት ለጥፍ" value={comment} onChange={(e) => setComment(e.target.value)} data-testid="input-comment" />
          <Button variant="secondary" onClick={draftReply} disabled={!!busy || comment.trim().length < 2} data-testid="button-reply">{spinner("reply") || <Wand2 className="h-4 w-4" />} መልስ አዘጋጅ</Button>
        </div>
        {replyOut && (
          <div className="space-y-1.5">
            {replyOut.flag && replyOut.flag !== "ok" && <Badge variant="destructive">{replyOut.flag === "hide" ? "መደበቅ ይመከራል" : "ሪፖርት ማድረግ ይመከራል"}</Badge>}
            {replyOut.replies?.map((r, i) => <button key={i} type="button" onClick={() => copy(r)} className="block w-full rounded-md bg-secondary px-3 py-2 text-left text-sm hover:bg-secondary/70" data-testid={`button-reply-${i}`}>{r}</button>)}
            <p className="text-xs text-muted-foreground">ለመቅዳት ጫን። መልሱን ራስህ ትለጥፋለህ።</p>
          </div>
        )}
      </div>
      <div className="flex justify-end"><Button onClick={() => setStep(6)} data-testid="button-to-approve">ወደ ማጽደቂያ</Button></div>
    </div>
  );

  const StepApprove = (
    <div className="space-y-5">
      <div className="space-y-2 rounded-xl border border-border bg-card p-4" data-testid="panel-review">
        <div className="flex items-center gap-2 font-semibold"><Users className="h-4 w-4 text-primary" /> የገምጋሚ አስተያየት</div>
        {data.review && <div className="rounded-md bg-secondary p-2 text-sm"><b>{data.review.by}</b>፦ {data.review.comment || "—"} <span className="text-xs text-muted-foreground">· {new Date(data.review.at).toLocaleString()}</span></div>}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input placeholder="አስተያየት (ለምሳሌ፦ Hookኡን አሳጥር)" value={reviewComment} onChange={(e) => setReviewComment(e.target.value)} data-testid="input-review-comment" />
          <Button variant="secondary" onClick={() => sendReview(true)} disabled={!!busy || !pid} data-testid="button-review-ok">ለማጽደቅ ላክ</Button>
          <Button variant="ghost" onClick={() => sendReview(false)} disabled={!!busy || !pid || !reviewComment.trim()} data-testid="button-review-changes">ማስተካከያ ጠይቅ</Button>
        </div>
        {me && <p className="text-xs text-muted-foreground">የገባኸው፦ {me.name} ({ROLES[me.role]})</p>}
      </div>

      <div className="rounded-xl border border-border bg-card p-4">
        <div className="mb-3 flex items-center gap-2 font-semibold"><Lock className="h-4 w-4 text-primary" /> የሰው ማጽደቂያ በር (Human Approval Gate)</div>
        <ul className="space-y-2">
          {gate.map((g, i) => (
            <li key={i} className="flex items-center gap-2 text-sm" data-testid={`gate-${i}`}>
              {g.ok ? <CheckCircle2 className="h-4 w-4 text-primary" /> : <Circle className="h-4 w-4 text-muted-foreground" />}
              <span className={g.ok ? "" : "text-muted-foreground"}>{g.t}</span>
            </li>
          ))}
        </ul>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="by">የአጽዳቂው ስም</Label>
            <Input id="by" value={data.approval.by} onChange={(e) => up({ approval: { ...data.approval, by: e.target.value } })} data-testid="input-approver" /></div>
          <div className="flex items-center justify-between gap-2 self-end rounded-md border border-border px-3 py-2">
            <Label htmlFor="ailabel">ስለጥፍ AI ይዘት መሆኑን አሳውቃለሁ (TikTok AIGC)</Label>
            <Switch id="ailabel" checked={data.approval.aiLabel} onCheckedChange={(v) => up({ approval: { ...data.approval, aiLabel: v } })} data-testid="switch-ai-label" />
          </div>
          <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="note">ማስታወሻ (አማራጭ)</Label>
            <Input id="note" value={data.approval.note} onChange={(e) => up({ approval: { ...data.approval, note: e.target.value } })} data-testid="input-approval-note" /></div>
        </div>
        <div className="mt-4"><ComplianceGate module="amharic_page" payload={cgPayload} onToken={setCgToken} aiLabeled={data.approval.aiLabel} onAiLabeled={(v) => up({ approval: { ...data.approval, aiLabel: v } })} autoFix={cgAutoFix} /></div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {data.approval.approved ? (
            <div className="flex items-center gap-2 text-sm font-semibold text-primary" data-testid="text-approved"><CheckCircle2 className="h-5 w-5" /> በ{data.approval.by} ጸድቋል · {new Date(data.approval.at).toLocaleString()}</div>
          ) : (
            <Button onClick={approve} disabled={!canApprove} data-testid="button-approve"><CheckCircle2 className="h-4 w-4" /> አጽድቅ</Button>
          )}
          {!canApprove && !data.approval.approved && <span className="text-xs text-muted-foreground">ሁሉም መስፈርቶች ሲሟሉ ይከፈታል።</span>}
        </div>
      </div>

      <div className={`rounded-xl border p-4 ${data.approval.approved || externalReady ? "border-border bg-card" : "border-dashed border-border opacity-60"}`}>
        <div className="mb-2 font-semibold">ማተም (Publish)</div>
        {externalReady && postMeta && (
          <div className="mb-3 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm" data-testid="panel-post-ready">
            <div className="font-semibold">{postMeta.title}</div>
            <div className="whitespace-pre-wrap text-xs text-muted-foreground">{postMeta.caption}</div>
            <div className="text-xs text-primary">{postMeta.hashtags.join(" ")}</div>
          </div>
        )}
        {!data.approval.approved && !externalReady ? <div className="space-y-2"><p className="text-sm text-muted-foreground">ከጸደቀ በኋላ ብቻ ይከፈታል።</p>{data.script && <AmProofBar data={data} exported={false} />}</div> : (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Button onClick={renderVideo} disabled={renderP !== null || !cgToken} title={cgToken ? "" : "TikTok የሕግ ፍተሻ አልፏል? — በላይ ያለውን ፍተሻ አስኪድ"} data-testid="button-render">{renderP !== null ? <Loader2 className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />} ቪዲዮውን አዘጋጅ</Button>
              {download && <a href={download} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground" data-testid="link-download"><Download className="h-4 w-4" /> ቪዲዮውን አውርድ</a>}
              {downloadName && <Button onClick={async () => { const pc = externalReady && postMeta ? postMeta : c; const sf = shareFile(downloadName); const r = await shareReadyFile(sf.file, downloadName, `${pc?.caption || ""}\n\n${(pc?.hashtags || []).join(" ")}`.trim(), sf.pending); toast({ title: r.ok ? "ማጋራት" : r.pending ? "ትንሽ ይጠብቁ…" : r.fallback ? "ቪዲዮው ወርዷል ✅" : "ማጋራት", description: r.message }); }} data-testid="button-share-video"><Send className="h-4 w-4" /> ወደ TikTok አጋራ</Button>}
              {(c || externalReady) && <Button variant="secondary" onClick={() => { const pc = (externalReady && postMeta ? postMeta : c)!; copy(`${pc.caption}\n\n${pc.hashtags.join(" ")}`); }} data-testid="button-copy-caption"><Copy className="h-4 w-4" /> መግለጫ ቅዳ</Button>}
              <a href="https://www.tiktok.com/upload" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-secondary" data-testid="link-tiktok"><ExternalLink className="h-4 w-4" /> TikTok ላይ ክፈት</a>
              {s && <PublishToSite make={siteDraft} />}
            </div>
            <AmProofBar data={data} exported={!!download} />
            {renderP !== null && <div className="space-y-1" data-testid="render-progress">
              <div className="flex items-center justify-between text-sm"><b>ቪዲዮው እየተዘጋጀ ነው… {Math.round(renderP * 100)}%</b>
                <button type="button" className="text-xs underline" onClick={() => { cancelRender.current = true; }} data-testid="button-render-cancel">ሰርዝ</button></div>
              <Progress value={renderP * 100} />
              <p className="text-xs text-muted-foreground">{renderStage || "ፍሬሞቹ በፍጥነት እየተሠሩ ነው (በእውነተኛ ጊዜ አይደለም)።"}</p></div>}
            <p className="text-xs text-muted-foreground">በቀጥታ ወደ TikTok መለጠፍ የTikTok Content Posting API ምዝገባና ኦዲት ይጠይቃል። እስከዚያው፦ አውርድ → TikTok ክፈት → ጫን → መግለጫውን ለጥፍ → የAI መለያውን አብራ።</p>
            <div className="space-y-2 rounded-lg border border-border p-3" data-testid="panel-multi-publish">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold">ወደ ሁሉም መድረኮች መላክ</div>
                <Button onClick={publishAll} disabled={!downloadName || !!busy} data-testid="button-publish-all">{spinner("publish") || <Send className="h-4 w-4" />} ወደ {platformsOf(data).length}ቱም መድረኮች ላክ</Button>
              </div>
              {!downloadName && <p className="text-xs text-muted-foreground">መጀመሪያ “ቪዲዮውን አዘጋጅ”ን ጫን።</p>}
              <ul className="divide-y divide-border">
                {platformsOf(data).map((p) => {
                  const st = (socialStatus.data as any)?.[p];
                  const res = publishRes?.find((x) => x.platform === p);
                  const done = data.posted?.[p];
                  return (
                    <li key={p} className="flex flex-wrap items-center gap-2 py-2 text-sm" data-testid={`row-publish-${p.split(" ")[0].toLowerCase()}`}>
                      <span className="min-w-28 font-medium">{p}</span>
                      <Badge variant={st?.connected ? "default" : "outline"}>{st?.connected ? "API ተገናኝቷል" : "በእጅ"}</Badge>
                      {done && <span className="inline-flex items-center gap-1 text-xs text-primary"><CheckCircle2 className="h-3.5 w-3.5" />{done.manual ? "በእጅ ተለጥፏል" : "ተልኳል"}</span>}
                      {res && !res.ok && res.mode === "error" && <span className="text-xs text-destructive">{res.message}</span>}
                      <span className="ml-auto flex gap-1.5">
                        <a href={UPLOAD_LINKS[p]} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs hover:bg-secondary" data-testid={`link-open-${p.split(" ")[0].toLowerCase()}`}><ExternalLink className="h-3.5 w-3.5" /> ክፈት</a>
                        {!done && <button type="button" onClick={() => markManual(p)} className="rounded-md border border-border px-2.5 py-1 text-xs hover:bg-secondary" data-testid={`button-mark-${p.split(" ")[0].toLowerCase()}`}>ለጥፌያለሁ</button>}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <p className="text-xs text-muted-foreground">API የተገናኙት መድረኮች በአንድ ጫና ይላካሉ፤ ያልተገናኙት መግለጫው ተቀድቶ “ክፈት” ብለህ ትጭናለህ። APIዎችን በ“የስቱዲዮ መሣሪያዎች → መድረኮች” ውስጥ አገናኝ።</p>
              <button type="button" className="text-xs text-primary hover:underline" onClick={() => { setToolsTab("social"); setToolsOpen(true); }} data-testid="button-setup-social">መድረኮችን አገናኝ</button>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
              <Button variant="secondary" disabled={!downloadName || !tiktokStatus.data?.connected || !!busy} onClick={tiktokUpload} data-testid="button-tiktok-upload">{spinner("tiktok") || <Send className="h-4 w-4" />} ወደ TikTok Inbox ላክ</Button>
              {!tiktokStatus.data?.connected && <button type="button" className="text-xs text-primary hover:underline" onClick={() => { setToolsTab("tiktok"); setToolsOpen(true); }} data-testid="button-setup-tiktok">TikTok API አገናኝ</button>}
              {platform !== "TikTok" && <a href={UPLOAD_LINKS[platform]} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-secondary" data-testid="link-platform"><ExternalLink className="h-4 w-4" /> {platform} ክፈት</a>}
            </div>
          </div>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-border bg-card p-4" data-testid="panel-schedule">
          <div className="flex items-center gap-2 font-semibold"><CalendarDays className="h-4 w-4 text-primary" /> መርሃ ግብርና A/B</div>
          <div className="space-y-1.5"><Label htmlFor="sched">የመለጠፊያ ቀንና ሰዓት</Label>
            <Input id="sched" type="datetime-local" value={data.schedule?.at || ""} onChange={(e) => up({ schedule: { platform, at: e.target.value } })} data-testid="input-schedule" /></div>
          <div className="space-y-1.5"><Label>የሚቀረጸው Variant</Label>
            <Select value={data.activeVariant || "A"} onValueChange={(v) => up({ activeVariant: v as any })}>
              <SelectTrigger data-testid="select-variant"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="A">A — ዋናው Hook</SelectItem><SelectItem value="B" disabled={!data.variantB}>B — {data.variantB ? data.variantB.slice(0, 40) : "በደረጃ 2 አስገባ"}</SelectItem></SelectContent>
            </Select></div>
          <Button variant="ghost" size="sm" onClick={() => { setToolsTab("calendar"); setToolsOpen(true); }} data-testid="button-open-calendar"><CalendarDays className="h-4 w-4" /> ቀን መቁጠሪያውን ክፈት</Button>
        </div>
        <div className="space-y-3 rounded-xl border border-border bg-card p-4" data-testid="panel-metrics">
          <div className="flex items-center gap-2 font-semibold"><BarChart3 className="h-4 w-4 text-primary" /> የህትመት ውጤት መዝግብ</div>
          <p className="text-xs text-muted-foreground">ከታተመ ከ48 ሰዓት በኋላ ቁጥሮቹን ከTikTok Analytics አስገባ፤ የግል ሞዴሉ ይማራል።</p>
          <div className="grid grid-cols-2 gap-2">
            {([["views", "እይታ"], ["retention", "አማካይ መቆያ %"], ["likes", "Likes"], ["shares", "Shares"], ["comments", "አስተያየቶች"]] as const).map(([k, l]) => (
              <div key={k} className="space-y-1"><Label className="text-xs">{l}</Label><Input type="number" inputMode="numeric" value={(metricForm as any)[k]} onChange={(e) => setMetricForm({ ...metricForm, [k]: e.target.value })} data-testid={`input-metric-${k}`} /></div>
            ))}
            <div className="space-y-1"><Label className="text-xs">Variant</Label>
              <Select value={metricForm.variant} onValueChange={(v) => setMetricForm({ ...metricForm, variant: v })}><SelectTrigger data-testid="select-metric-variant"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="A">A</SelectItem><SelectItem value="B">B</SelectItem></SelectContent></Select></div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={logMetric} disabled={!!busy || !metricForm.views} data-testid="button-log-metric">{spinner("metric")} መዝግብ</Button>
            <Button variant="ghost" onClick={() => { setToolsTab("analytics"); setToolsOpen(true); }} data-testid="button-open-analytics"><BarChart3 className="h-4 w-4" /> ትንታኔ</Button>
          </div>
        </div>
      </div>
    </div>
  );

  const views: Record<number, JSX.Element> = { 1: StepTopic, 2: StepScript, 3: StepVoice, 4: StepEdit, 5: StepCheck, 6: StepApprove };
  const stepDone = (id: number) => ({ 1: !!data.topic, 2: !!s, 3: !!data.audioUrl, 4: data.segments.length > 0 && !!data.audioUrl, 5: !!c && !checkStale, 6: data.approval.approved }[id]);

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3">
          <Logo />
          <div className="min-w-0 flex-1">
            <div className="truncate text-base font-bold leading-tight">አማርኛ AI ሚዲያ ስቱዲዮ</div>
            <div className="text-[11px] leading-tight text-muted-foreground" data-testid="text-platforms-header">ሁሉም መድረኮች (TikTok, YouTube, Instagram, Facebook)</div>
          </div>
          <div className="hidden items-center rounded-lg border border-border p-0.5 sm:flex" role="tablist">
            {(["guided", "pro"] as const).map((m) => (
              <button key={m} type="button" onClick={() => setMode(m)} className={`rounded-md px-3 py-1.5 text-sm font-medium ${mode === m ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`} data-testid={`button-mode-${m}`}>
                {m === "guided" ? "ቀላል ሁነታ" : "Pro ስቱዲዮ"}
              </button>
            ))}
          </div>
          <Button variant="ghost" size="icon" onClick={() => setToolsOpen(true)} aria-label="የስቱዲዮ መሳሪያዎች" data-testid="button-tools"><LayoutGrid className="h-5 w-5" /></Button>
          <Button variant="ghost" size="icon" onClick={() => setViralOpen(true)} aria-label="የእድገት መሳሪያዎች" data-testid="button-viral-kit"><Flame className="h-5 w-5" /></Button>
          <Button variant="ghost" size="icon" onClick={() => setPrankOpen(true)} aria-label="የፕራንክ ስቱዲዮ" data-testid="button-prank-studio"><Drama className="h-5 w-5" /></Button>
          <Button variant="ghost" size="icon" onClick={() => setMusicOpen(true)} aria-label="የሙዚቃ ማምረቻ" data-testid="button-music-studio"><Music className="h-5 w-5" /></Button>
          <Button variant="ghost" size="icon" onClick={() => setBrandOpen(true)} aria-label="የብራንድ መገለጫ" data-testid="button-brand"><UserCog className="h-5 w-5" /></Button>
          <Button variant="ghost" size="icon" onClick={() => setProjectsOpen(true)} aria-label="ፕሮጀክቶች" data-testid="button-projects"><FolderOpen className="h-5 w-5" /></Button>
        </div>
        <div className="mx-auto flex max-w-7xl items-center rounded-lg px-4 pb-2 sm:hidden">
          {(["guided", "pro"] as const).map((m) => (
            <button key={m} type="button" onClick={() => setMode(m)} className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium ${mode === m ? "bg-primary text-primary-foreground" : "border border-border text-muted-foreground"}`} data-testid={`button-mode-mobile-${m}`}>
              {m === "guided" ? "ቀላል ሁነታ" : "Pro ስቱዲዮ"}
            </button>
          ))}
        </div>
      </header>

      <main className="mx-auto grid max-w-7xl gap-6 px-4 py-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="min-w-0 space-y-5">
          {mode === "guided" && (
            <div className="rounded-2xl border border-primary/25 bg-primary/5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold">አንድ-ጠቅታ ቪዲዮ</div>
                  <p className="text-sm text-muted-foreground">ርዕስ፣ ስክሪፕት፣ ድምጽ፣ ዳራ፣ ንዑስ-ርዕስና ፍተሻ በአንድ ጊዜ ይዘጋጃሉ። ማጽደቁ ግን ያንተ ነው።</p>
                  <p className="text-xs text-primary" data-testid="text-free-mode">ነጻ ሁነታ፦ 1 የGemini Flash ጥያቄ ብቻ · ነጻ የEdge ድምጽ (መቅደስ/አምሃ) · ነጻ የስቶክ ምስሎች · Veo እና AI ምስል አይጠራም</p>
                </div>
                <Button onClick={runOneClick} disabled={!!busy} data-testid="button-one-click">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} ቪዲዮ አዘጋጅልኝ</Button>
              </div>
              {oneClick && (
                <ul className="mt-3 space-y-1 text-sm" data-testid="list-one-click">
                  {oneClick.done.map((d, i) => <li key={i} className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-primary" /><span className="break-any">{d}</span></li>)}
                  {oneClick.step && <li className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{oneClick.step}...</li>}
                </ul>
              )}
            </div>
          )}

          <nav className="grid grid-cols-3 gap-1.5 sm:grid-cols-6" aria-label="ደረጃዎች">
            {STEPS.map((st) => {
              const Icon = st.icon;
              const active = step === st.id;
              return (
                <button key={st.id} type="button" onClick={() => setStep(st.id)}
                  className={`flex min-w-0 items-center gap-1.5 rounded-lg border px-2 py-2 text-left text-xs font-medium sm:text-sm ${active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:border-primary/50"}`}
                  data-testid={`button-step-${st.id}`}>
                  {stepDone(st.id) && !active ? <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" /> : <Icon className="h-4 w-4 shrink-0" />}
                  <span className="truncate">{st.id}. {st.label}</span>
                </button>
              );
            })}
          </nav>

          <div>
            <div className="mb-4 flex items-center justify-between gap-2">
              <h1 className="text-lg font-bold">{STEPS[step - 1].id}. {STEPS[step - 1].label}</h1>
              <StatusBadge status={status} />
            </div>
            {views[step]}
          </div>
        </section>

        <aside className="lg:sticky lg:top-20 lg:self-start">
          <div className="rounded-2xl border border-border bg-card p-4">
            <div className="mb-3 flex items-center justify-between text-sm">
              <span className="font-semibold">ቅድመ-እይታ 9:16</span>
              <span className="text-xs text-muted-foreground">{data.studio === "news" ? "የዜና ስቱዲዮ" : data.studio === "panel" ? "የውይይት መድረክ" : "ሶሎ ፈጣሪ"}</span>
            </div>
            <Preview ref={preview} data={previewData} />
            {data.activeVariant === "B" && data.variantB && <p className="mt-2 text-center text-xs text-primary">Variant B እየታየ ነው</p>}
          </div>
        </aside>
      </main>

      <footer className="mx-auto max-w-7xl px-4 pb-8 pt-2 text-xs text-muted-foreground">
        የምዕራፍ 1–3 ገፅታዎች · AI፦ Gemini (ጽሑፍ፣ ድምጽ፣ ምስል) · ቪዲዮ፦ Veo · አዝማሚያ፦ Google Trends ኢትዮጵያ · ሁሉም ይዘት ከማተም በፊት በሰው ይጸድቃል
      </footer>

      <Sheet open={projectsOpen} onOpenChange={setProjectsOpen}>
        <SheetContent>
          <SheetHeader><SheetTitle>ፕሮጀክቶች</SheetTitle></SheetHeader>
          <Button className="mt-4 w-full" onClick={newProject} data-testid="button-new-project"><Plus className="h-4 w-4" /> አዲስ ቪዲዮ</Button>
          <ul className="mt-4 space-y-2">
            {projects.map((p) => (
              <li key={p.id} className={`flex items-center gap-2 rounded-lg border p-2 ${p.id === pid ? "border-primary" : "border-border"}`}>
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { openProject(p); setProjectsOpen(false); }} data-testid={`button-open-project-${p.id}`}>
                  <div className="truncate text-sm font-medium">{p.title}</div>
                  <StatusBadge status={p.status} />
                </button>
                <Button variant="ghost" size="icon" aria-label="ሰርዝ" onClick={() => deleteProject(p.id)} data-testid={`button-delete-project-${p.id}`}><Trash2 className="h-4 w-4" /></Button>
              </li>
            ))}
          </ul>
        </SheetContent>
      </Sheet>

      <ViralKit open={viralOpen} onOpenChange={setViralOpen} topic={data.script?.title || data.topic || ""} onCaption={(txt) => up({ check: { ...(data.check || {}), caption: [data.check?.caption, txt].filter(Boolean).join("\n\n"), hashtags: data.check?.hashtags || [] } as any })} />
      <ErrorBoundary label="Prank Studio" onReset={() => setPrankOpen(false)}>
      <PrankStudio open={prankOpen} onOpenChange={setPrankOpen} onExported={(r) => {
        setPrankOpen(false);
        offerPost({ name: r.name, title: (r.caption.split("\n")[0] || "ፕራንክ").slice(0, 90), caption: r.caption, hashtags: r.hashtags, external: true, cg: r.cg });
      }} />
      </ErrorBoundary>
      <MusicStudio open={musicOpen} onOpenChange={setMusicOpen} logoUrl={data.logoUrl} onVideo={(r) => {
        setMusicOpen(false);
        offerPost({ name: r.name, title: r.title, caption: r.caption, hashtags: r.hashtags, external: true, cg: r.cg });
      }} onUse={(t) => up({ music: { volume: data.music?.volume ?? 0.3, duck: data.music?.duck ?? true, style: "custom", url: t.url, name: t.title, lyrics: t.lyrics } })} />
      <Dialog open={postAsk} onOpenChange={setPostAsk}>
        <DialogContent className="max-h-[90vh] overflow-y-auto" data-testid="dialog-post-ask">
          <DialogHeader>
            <DialogTitle>ቪዲዮው ተዘጋጅቷል! ወደ Post ልምራህ?</DialogTitle>
            <DialogDescription>Video is ready! Shall I take you to Post?</DialogDescription>
          </DialogHeader>
          {postMeta && (
            <div className="space-y-3">
              <video src={media(`/api/download/${postMeta.name}`)} controls playsInline className="mx-auto max-h-64 rounded-lg bg-black" data-testid="video-post-preview" />
              <div className="rounded-lg border border-border p-3 text-sm">
                <div className="font-semibold" data-testid="text-post-title">{postMeta.title || "—"}</div>
                <div className="mt-1 whitespace-pre-wrap text-muted-foreground" data-testid="text-post-caption">{postMeta.caption}</div>
                <div className="mt-1 text-primary" data-testid="text-post-tags">{postMeta.hashtags.join(" ")}</div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(["TikTok", "YouTube Shorts", "Instagram Reels", "Facebook Reels"] as const).map((p) => (
                  <Button key={p} variant="secondary" onClick={async () => {
                    // YouTube shows a title field: put the title first; the others take caption + hashtags
                    const txt = `${p === "YouTube Shorts" && postMeta.title ? `${postMeta.title}\n\n` : ""}${postMeta.caption}\n\n${postMeta.hashtags.join(" ")}${p === "YouTube Shorts" ? " #Shorts" : ""}`.trim();
                    const sf = shareFile(postMeta.name);
                    const r = await shareReadyFile(sf.file, postMeta.name, txt, sf.pending);
                    if (r.ok || r.fallback || r.message) toast({ title: r.ok ? `${p} ምረጥ` : r.pending ? "ትንሽ ይጠብቁ…" : r.fallback ? "ቪዲዮው ወርዷል ✅" : "ማጋራት", description: r.ok ? `በማጋሪያው ዝርዝር ውስጥ ${p}ን ምረጥ፤ መግለጫው ተቀድቷል — ለጥፈው።` : r.message });
                    if (r.ok) markManual(p);
                  }} data-testid={`button-post-${p.split(" ")[0].toLowerCase()}`}><Send className="h-4 w-4" /> {p}</Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">እያንዳንዱ ቁልፍ ቪዲዮውን ከስልክህ የማጋሪያ ዝርዝር ጋር ይከፍታል፤ መግለጫውና ሃሽታጎቹ ይቀዳሉ። በAPI የተገናኙ መድረኮች ካሉ «ወደ Post ገጽ» ሄደህ «ወደ ሁሉም መድረኮች ላክ»ን ተጫን።</p>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setPostAsk(false)} data-testid="button-post-later">በኋላ</Button>
            <Button onClick={() => { setPostAsk(false); setStep(6); setTimeout(() => document.querySelector('[data-testid="panel-multi-publish"]')?.scrollIntoView({ behavior: "smooth" }), 300); }} data-testid="button-post-go">አዎ፣ ወደ Post ገጽ</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ToolsSheet open={toolsOpen} onOpenChange={setToolsOpen} tab={toolsTab} setTab={setToolsTab} me={me} setMe={setMe}
        onOpenProject={openProject} currentFeatures={curFeatures} />

      <Dialog open={brandOpen} onOpenChange={setBrandOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>የብራንድ ድምጽ መገለጫ</DialogTitle></DialogHeader>
          <div className="space-y-3">
            {([["name", "የቻናል/ብራንድ ስም", "ለምሳሌ፦ ነጋሱ ቴክ"], ["tone", "የአነጋገር ቃና", "ለምሳሌ፦ ተግባቢ፣ ቀልደኛ፣ መደበኛ"], ["audience", "ተመልካቾች", "ለምሳሌ፦ በዳያስፖራ ያሉ ወጣቶች"], ["banned", "የማይፈለጉ ቃላት", "በኮማ ለይ"]] as const).map(([k, l, ph]) => (
              <div key={k} className="space-y-1.5"><Label>{l}</Label>
                <Input placeholder={ph} value={(data.brand as any)[k]} onChange={(e) => up({ brand: { ...data.brand, [k]: e.target.value } })} data-testid={`input-brand-${k}`} /></div>
            ))}
            <div className="space-y-1.5"><Label>የራስህ ጽሑፍ ናሙናዎች (Brand voice)</Label>
              <Textarea rows={3} placeholder="ከዚህ በፊት የጻፍካቸውን 2–3 ልጥፎች ለጥፍ፤ AI አጻጻፍህን ይከተላል" value={data.brand.samples || ""} onChange={(e) => up({ brand: { ...data.brand, samples: e.target.value } })} data-testid="input-brand-samples" /></div>
            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="text-sm font-semibold">የPrompt ቤተ-መጻሕፍት</div>
              {library.map((t, i) => (
                <div key={i} className="flex items-start gap-2 rounded-md bg-secondary p-2 text-sm"><div className="min-w-0 flex-1"><div className="font-medium">{t.name}</div><div className="text-xs text-muted-foreground">{t.text}</div></div>
                  <Button size="icon" variant="ghost" aria-label="ሰርዝ" onClick={() => saveLibrary(library.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button></div>
              ))}
              <Input placeholder="የአብነት ስም (ለምሳሌ፦ የቴክ ዜና)" value={newTpl.name} onChange={(e) => setNewTpl({ ...newTpl, name: e.target.value })} data-testid="input-template-name" />
              <Textarea rows={2} placeholder="መመሪያ (ለምሳሌ፦ ሁልጊዜ በቁጥር ጀምር፣ 3 ጠቃሚ ምክሮች ስጥ)" value={newTpl.text} onChange={(e) => setNewTpl({ ...newTpl, text: e.target.value })} data-testid="input-template-text" />
              <Button size="sm" variant="secondary" disabled={!newTpl.name.trim() || !newTpl.text.trim()} onClick={() => { saveLibrary([...library.filter((t) => t.name !== newTpl.name.trim()), { name: newTpl.name.trim(), text: newTpl.text.trim() }]); setNewTpl({ name: "", text: "" }); }} data-testid="button-add-template"><Plus className="h-4 w-4" /> አብነት ጨምር</Button>
            </div>
            <p className="text-xs text-muted-foreground">ይህ መገለጫ በእያንዳንዱ ስክሪፕትና ርዕስ ጥቆማ ላይ ይተገበራል።</p>
          </div>
          <DialogFooter><Button onClick={() => setBrandOpen(false)} data-testid="button-save-brand">አስቀምጥ</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** sentences → clean website paragraphs of 3–4 sentences each (Amharic full stop ። — never "::") */
function siteParagraphs(lines: (string | undefined)[]) {
  const ss = lines.map((x) => String(x || "").replace(/\s*(::|፡፡)\s*/g, "። ").replace(/\s+([።፣])/g, "$1").trim()).filter(Boolean).map((x) => (/[።?!፧]$/.test(x) ? x : `${x}።`));
  const n = Math.max(1, Math.ceil(ss.length / 4)), base = Math.floor(ss.length / n), extra = ss.length % n, out: string[] = [];
  for (let p = 0, i = 0; p < n; p++) { const k = base + (p < extra ? 1 : 0); out.push(ss.slice(i, i + k).join(" ")); i += k; }
  return out.join("\n");
}
/** "✅ ከ3 ታማኝ ምንጮች የተረጋገጠ · 0 ስህተት" — the verification gate's result for a "ጻፍ" script */
function verifiedLine(r: AmRead) {
  const n = r.verified?.sources ?? r.sources.filter((x) => x.words >= 150).length;
  return `✅ ከ${n} ታማኝ ${n === 1 ? "ምንጭ" : "ምንጮች"} የተረጋገጠ · ${r.verified?.errors ?? 0} ስህተት`;
}
/** what "ጻፍ" verified: sources cross-checked, errors left (always 0), automatic fixes — shown above the script, never inside it */
function ArticleReadNote({ r, seconds }: { r: AmRead; seconds: number }) {
  const [open, setOpen] = useState(false);
  const min = Math.max(0.1, Math.round(seconds / 6) / 10);
  return (
    <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-3 text-xs" data-testid="panel-article-read">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium" data-testid="text-verified">{verifiedLine(r)} · {r.pulledWords} ቃላት ተነበዋል → ስክሪፕት {r.scriptWords} ቃላት (≈ {min} ደቂቃ){r.verified?.fixed ? ` · ${r.verified.fixed} ነገሮች በራስ-ሰር ታርመዋል` : ""}</span>
        <button type="button" className="text-primary hover:underline" onClick={() => setOpen(!open)} data-testid="button-article-read-details">{open ? "ደብቅ" : "ምንጮች"}</button>
      </div>
      {r.feedOnly && <div className="mt-1 text-muted-foreground" data-testid="text-feed-only">ሙሉ ጽሑፉ ስላልተከፈተ ስክሪፕቱ ከተረጋገጠው የቀጥታ የዜና ክፍል ርዕስና ማጠቃለያ ተጽፏል (አጭር ስክሪፕት፣ ምንጩ ተጠቅሷል)።</div>}
      {open && !!r.verified?.notes?.length && (
        <ul className="mt-2 space-y-0.5 text-[#9a7414]" data-testid="list-verified-notes">
          <li className="font-medium">ቀሪ ስህተቶች (በራስ-ሰር ያልታረሙ)፦</li>
          {r.verified.notes.map((n, i) => <li key={i}>• {n}</li>)}
        </ul>
      )}
      {open && (
        <ul className="mt-2 space-y-1">
          {r.sources.map((x, i) => <li key={i} className={x.words >= 60 ? "" : "text-muted-foreground"} data-testid={`read-source-${i}`}><b>{x.role === "primary" ? "ዋና" : "ተጨማሪ"}፦ {x.name}</b> {x.badge ? `(${x.badge})` : ""} — {x.words >= 60 ? `${x.words} ቃላት · ተጣርቷል` : r.feedOnly && x.role === "primary" ? "ርዕስና ማጠቃለያ (የተረጋገጠ የዜና ክፍል)" : "አልተነበበም (አልተጠቀምንበትም)"} <a href={x.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">↗</a></li>)}
        </ul>
      )}
    </div>
  );
}

function HookScore({ hook }: { hook: { score: number; reasons: { ok: boolean; text: string }[] } }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4" data-testid="panel-hook-score">
      <div className="flex items-center justify-between gap-2">
        <div className="font-semibold">የHook ጥንካሬ</div>
        <div className="text-xl font-bold text-primary font-num" data-testid="text-hook-score">{hook.score}/100</div>
      </div>
      <Progress value={hook.score} className="mt-2" />
      <ul className="mt-3 space-y-1 text-sm">
        {hook.reasons.map((r, i) => <li key={i} className="flex gap-2">{r.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#9a7414]" />}<span>{r.text}</span></li>)}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">ግምታዊ ውጤት ነው (በህጎች ላይ የተመሰረተ)። ትክክለኛው የትንበያ ሞዴል ከህትመት ዳታ ጋር በምዕራፍ 2 ይሰለጥናል።</p>
    </div>
  );
}
