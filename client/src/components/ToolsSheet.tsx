import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import type { Project } from "@shared/schema";
import { api, setToken, ROLES, personalModel, FEATURE_LABELS, type Me, type Metric } from "@/lib/studio";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { CalendarDays, BarChart3, Users, ShieldCheck, History, Send, Trash2, LogOut, Share2 } from "lucide-react";

export type ToolsTab = "calendar" | "analytics" | "team" | "consent" | "audit" | "tiktok" | "social";

export function ToolsSheet({ open, onOpenChange, tab, setTab, me, setMe, onOpenProject, currentFeatures }: {
  open: boolean; onOpenChange: (v: boolean) => void; tab: ToolsTab; setTab: (t: ToolsTab) => void;
  me: Me; setMe: (m: Me) => void; onOpenProject: (p: Project) => void; currentFeatures: Record<string, number>;
}) {
  const { toast } = useToast();
  const err = (e: any) => toast({ title: "ስህተት", description: String(e?.message || e), variant: "destructive" });
  const { data: projects = [] } = useQuery<Project[]>({ queryKey: ["/api/projects"] });
  const metrics = useQuery<Metric[]>({ queryKey: ["/api/metrics"], enabled: open });
  const auth = useQuery<{ hasUsers: boolean }>({ queryKey: ["/api/auth/status"], enabled: open });
  const audit = useQuery<any[]>({ queryKey: ["/api/audit"], enabled: open && tab === "audit" });
  const consents = useQuery<any[]>({ queryKey: ["/api/consents"], enabled: open });
  const tiktok = useQuery<any>({ queryKey: ["/api/tiktok/status"], enabled: open && tab === "tiktok" });
  const social = useQuery<any>({ queryKey: ["/api/social/status"], enabled: open && tab === "social" });
  const [yt, setYt] = useState({ clientId: "", clientSecret: "", redirectUri: "", privacy: "private" });
  const [fbf, setFbf] = useState({ pageId: "", pageToken: "" });
  const [igf, setIgf] = useState({ igUserId: "", accessToken: "", publicBase: "" });
  useEffect(() => {
    const d = social.data; if (!d) return;
    setYt((y) => ({ ...y, redirectUri: y.redirectUri || d["YouTube Shorts"]?.redirectUri || `${window.location.origin}/api/youtube/callback`, privacy: d["YouTube Shorts"]?.privacy || y.privacy }));
    setFbf((f0) => ({ ...f0, pageId: f0.pageId || d["Facebook Reels"]?.pageId || "" }));
    setIgf((i) => ({ ...i, igUserId: i.igUserId || d["Instagram Reels"]?.igUserId || "", publicBase: i.publicBase || d["Instagram Reels"]?.publicBase || window.location.origin }));
  }, [social.data]);
  const saveSocial = async (p: string, body: any) => {
    try { await api("PUT", `/api/social/${p}/config`, body); social.refetch(); queryClient.invalidateQueries({ queryKey: ["/api/social/status"] }); toast({ title: "ተቀምጧል" }); } catch (e) { err(e); }
  };
  const stBadge = (k: string) => <Badge variant={social.data?.[k]?.connected ? "default" : "outline"}>{social.data?.[k]?.connected ? "ተገናኝቷል" : "አልተገናኘም"}</Badge>;
  const [users, setUsers] = useState<any[]>([]);

  const [f, setF] = useState({ name: "", pin: "", role: "creator" });
  const [cf, setCf] = useState({ person: "", kind: "voice_face", statement: "እኔ ከታች የተጠቀሰው ሰው፣ ፊቴና ድምጼ በዚህ ስቱዲዮ ውስጥ በAI ለተፈጠሩ ቪዲዮዎች እንዲውል ፈቅጃለሁ። ይህን ፈቃድ በማንኛውም ጊዜ ማንሳት እችላለሁ።" });
  const [tk, setTk] = useState({ clientKey: "", clientSecret: "", redirectUri: "" });

  useEffect(() => { if (open && tab === "team" && me?.role === "admin") api("GET", "/api/users").then(setUsers).catch(() => setUsers([])); }, [open, tab, me]);
  useEffect(() => { if (tiktok.data) setTk((t) => ({ ...t, redirectUri: t.redirectUri || tiktok.data.redirectUri || `${window.location.origin}/api/tiktok/callback` })); }, [tiktok.data]);

  const scheduled = useMemo(() => projects.map((p) => { let d: any = {}; try { d = JSON.parse(p.data); } catch {} return { p, s: d.schedule }; })
    .filter((x) => x.s?.at).sort((a, b) => a.s.at.localeCompare(b.s.at)), [projects]);
  const unscheduled = projects.filter((p) => !scheduled.find((x) => x.p.id === p.id));

  const ms = metrics.data || [];
  const model = personalModel(ms, currentFeatures);
  const ab = useMemo(() => {
    const by: Record<string, { title: string; A?: Metric; B?: Metric }> = {};
    ms.forEach((m) => { const k = String(m.project_id ?? m.title); by[k] = by[k] || { title: m.title }; (by[k] as any)[m.variant === "B" ? "B" : "A"] = m; });
    return Object.values(by).filter((x) => x.A && x.B);
  }, [ms]);

  async function signup() {
    try {
      const r = await api<any>("POST", "/api/users", f);
      if (r.token) { setToken(r.token); setMe(r.user); }
      toast({ title: r.token ? "አስተዳዳሪ ተፈጥሯል፤ ገብተሃል" : "ተጠቃሚ ታክሏል" });
      setF({ name: "", pin: "", role: "creator" });
      queryClient.invalidateQueries({ queryKey: ["/api/auth/status"] });
      if (me?.role === "admin") api("GET", "/api/users").then(setUsers);
    } catch (e) { err(e); }
  }
  async function login() {
    try { const r = await api<any>("POST", "/api/login", { name: f.name, pin: f.pin }); setToken(r.token); setMe(r.user); setF({ name: "", pin: "", role: "creator" }); toast({ title: `እንኳን ደህና መጣህ፣ ${r.user.name}` }); } catch (e) { err(e); }
  }
  async function logout() { try { await api("POST", "/api/logout", {}); } catch {} setToken(""); setMe(null); }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader><SheetTitle>የስቱዲዮ መሳሪያዎች</SheetTitle></SheetHeader>
        <Tabs value={tab} onValueChange={(v) => setTab(v as ToolsTab)} className="mt-4">
          <TabsList className="grid h-auto grid-cols-3 gap-1">
            <TabsTrigger value="calendar" data-testid="tab-calendar"><CalendarDays className="mr-1 h-4 w-4" />ቀን</TabsTrigger>
            <TabsTrigger value="analytics" data-testid="tab-analytics"><BarChart3 className="mr-1 h-4 w-4" />ትንታኔ</TabsTrigger>
            <TabsTrigger value="team" data-testid="tab-team"><Users className="mr-1 h-4 w-4" />ቡድን</TabsTrigger>
            <TabsTrigger value="consent" data-testid="tab-consent"><ShieldCheck className="mr-1 h-4 w-4" />ፈቃድ</TabsTrigger>
            <TabsTrigger value="audit" data-testid="tab-audit"><History className="mr-1 h-4 w-4" />ታሪክ</TabsTrigger>
            <TabsTrigger value="tiktok" data-testid="tab-tiktok"><Send className="mr-1 h-4 w-4" />TikTok</TabsTrigger>
            <TabsTrigger value="social" className="col-span-3" data-testid="tab-social"><Share2 className="mr-1 h-4 w-4" />መድረኮች (YouTube · Instagram · Facebook)</TabsTrigger>
          </TabsList>

          <TabsContent value="calendar" className="space-y-3">
            <p className="text-sm text-muted-foreground">የይዘት ቀን መቁጠሪያ። ቀኑን በ“ማጽደቅ” ደረጃ ውስጥ ታስቀምጣለህ።</p>
            {scheduled.length === 0 && <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">እስካሁን የታቀደ ቪዲዮ የለም።</div>}
            <ul className="space-y-2">
              {scheduled.map(({ p, s }) => (
                <li key={p.id}>
                  <button type="button" onClick={() => { onOpenProject(p); onOpenChange(false); }} className="flex w-full items-center gap-3 rounded-lg border border-border p-3 text-left hover:border-primary" data-testid={`row-schedule-${p.id}`}>
                    <div className="w-16 shrink-0 rounded-md bg-primary/10 p-1 text-center"><div className="text-xs text-muted-foreground">{new Date(s.at).toLocaleDateString(undefined, { month: "short" })}</div><div className="text-lg font-bold font-num">{new Date(s.at).getDate()}</div></div>
                    <div className="min-w-0 flex-1"><div className="truncate font-medium">{p.title}</div><div className="text-xs text-muted-foreground">{s.platform} · {new Date(s.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</div></div>
                    <Badge variant={p.status === "approved" || p.status === "exported" ? "default" : "outline"}>{p.status === "approved" || p.status === "exported" ? "ጸድቋል" : "አልጸደቀም"}</Badge>
                  </button>
                </li>
              ))}
            </ul>
            {unscheduled.length > 0 && <p className="text-xs text-muted-foreground">ያልታቀዱ፦ {unscheduled.map((p) => p.title).join("፣ ")}</p>}
            <p className="text-xs text-muted-foreground">ማሳሰቢያ፦ ስቱዲዮው በራሱ አያትምም። በቀኑ ገብተህ፣ አጽድቀህ፣ ትለጥፋለህ (ወይም በTikTok ትር በኩል ወደ Inbox ትልካለህ)።</p>
          </TabsContent>

          <TabsContent value="analytics" className="space-y-4">
            <div className="rounded-xl border border-border p-3">
              <div className="font-semibold">የግል የትንበያ ሞዴል</div>
              {!model.ready ? (
                <p className="mt-1 text-sm text-muted-foreground" data-testid="text-model-status">ሞዴሉ ለመሰልጠን ቢያንስ 5 የታተሙ ቪዲዮዎች ውጤት ያስፈልገዋል። አሁን ያለው፦ <span className="font-num">{model.n}</span>/5። ውጤቱን በ“ማጽደቅ” ደረጃ ውስጥ “የህትመት ውጤት መዝግብ” ላይ አስገባ።</p>
              ) : (
                <div className="mt-2 space-y-2 text-sm" data-testid="panel-model">
                  <div>ለአሁኑ ቪዲዮ የሚጠበቅ እይታ፦ <b className="font-num">{model.views.toLocaleString()}</b></div>
                  <div className="text-xs text-muted-foreground">Ridge regression በ<span className="font-num">{model.n}</span> ቪዲዮዎች ላይ · R² <span className="font-num">{model.r2.toFixed(2)}</span> (በስልጠና ዳታ ላይ፤ ዳታ ሲጨምር ይሻሻላል)</div>
                  <ul className="space-y-1">{model.effects.slice(0, 4).map((e) => <li key={e.k} className="flex justify-between"><span>{FEATURE_LABELS[e.k]}</span><span className={`font-num ${e.w >= 0 ? "text-primary" : "text-destructive"}`}>{e.w >= 0 ? "+" : ""}{e.w.toFixed(2)}</span></li>)}</ul>
                </div>
              )}
            </div>
            <div className="rounded-xl border border-border p-3">
              <div className="mb-2 font-semibold">A/B ሙከራዎች</div>
              {ab.length === 0 ? <p className="text-sm text-muted-foreground">አንድን ቪዲዮ በVariant A እና B አትመህ ውጤቶቹን ስትመዘግብ እዚህ ይነጻጸራሉ።</p> :
                ab.map((x, i) => {
                  const a = Number(x.A!.views) || 0, b = Number(x.B!.views) || 0;
                  return <div key={i} className="mb-2 rounded-md bg-secondary p-2 text-sm"><div className="font-medium">{x.title}</div><div className="font-num">A፦ {a.toLocaleString()} · B፦ {b.toLocaleString()} → አሸናፊ፦ <b>{a >= b ? "A" : "B"}</b></div></div>;
                })}
            </div>
            <div className="rounded-xl border border-border">
              <div className="border-b border-border p-3 font-semibold">የተመዘገቡ ውጤቶች</div>
              {ms.length === 0 ? <p className="p-3 text-sm text-muted-foreground">ገና ምንም አልተመዘገበም።</p> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-xs text-muted-foreground"><tr><th className="p-2 text-left">ቪዲዮ</th><th className="p-2">V</th><th className="p-2 text-right">እይታ</th><th className="p-2 text-right">መቆያ %</th><th className="p-2 text-right">Likes</th><th /></tr></thead>
                    <tbody>{ms.map((m) => (
                      <tr key={m.id} className="border-t border-border"><td className="max-w-[140px] truncate p-2">{m.title}</td><td className="p-2 text-center">{m.variant}</td><td className="p-2 text-right font-num">{m.views ?? "—"}</td><td className="p-2 text-right font-num">{m.retention ?? "—"}</td><td className="p-2 text-right font-num">{m.likes ?? "—"}</td>
                        <td className="p-1"><Button size="icon" variant="ghost" aria-label="ሰርዝ" onClick={async () => { await api("DELETE", `/api/metrics/${m.id}`); metrics.refetch(); }}><Trash2 className="h-4 w-4" /></Button></td></tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </div>
          </TabsContent>

          <TabsContent value="team" className="space-y-4">
            {me ? (
              <div className="flex items-center justify-between rounded-lg border border-primary/30 bg-primary/5 p-3">
                <div><div className="font-semibold" data-testid="text-me">{me.name}</div><div className="text-xs text-muted-foreground">{ROLES[me.role]}</div></div>
                <Button variant="secondary" size="sm" onClick={logout} data-testid="button-logout"><LogOut className="h-4 w-4" /> ውጣ</Button>
              </div>
            ) : auth.data?.hasUsers ? (
              <div className="space-y-2 rounded-xl border border-border p-3">
                <div className="font-semibold">ግባ (Login)</div>
                <Input placeholder="ስም" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="input-login-name" />
                <Input placeholder="PIN" type="password" inputMode="numeric" value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value })} data-testid="input-login-pin" />
                <Button className="w-full" onClick={login} data-testid="button-login">ግባ</Button>
              </div>
            ) : (
              <div className="space-y-2 rounded-xl border border-border p-3">
                <div className="font-semibold">ቡድን አዘጋጅ</div>
                <p className="text-sm text-muted-foreground">አሁን ስቱዲዮው በ“ባለቤት ሁነታ” ላይ ነው፤ ሁሉም ሰው ማጽደቅ ይችላል። የመጀመሪያው ተጠቃሚ አስተዳዳሪ (Admin) ይሆናል፤ ከዚያ በኋላ ማጽደቅ የሚችሉት አጽዳቂና አስተዳዳሪ ብቻ ናቸው።</p>
                <Input placeholder="ስምህ" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="input-admin-name" />
                <Input placeholder="PIN (ቢያንስ 4 አሃዝ)" type="password" inputMode="numeric" value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value })} data-testid="input-admin-pin" />
                <Button className="w-full" onClick={signup} data-testid="button-create-admin">አስተዳዳሪ ፍጠር</Button>
              </div>
            )}
            {me?.role === "admin" && (
              <div className="space-y-2 rounded-xl border border-border p-3">
                <div className="font-semibold">የቡድን አባላት</div>
                <ul className="space-y-1">{users.map((u) => (
                  <li key={u.id} className="flex items-center justify-between rounded-md bg-secondary px-3 py-1.5 text-sm"><span>{u.name} · <span className="text-muted-foreground">{ROLES[u.role]}</span></span>
                    {u.id !== me.id && <Button size="icon" variant="ghost" aria-label="ሰርዝ" onClick={async () => { try { await api("DELETE", `/api/users/${u.id}`); setUsers(await api("GET", "/api/users")); } catch (e) { err(e); } }}><Trash2 className="h-4 w-4" /></Button>}</li>
                ))}</ul>
                <div className="grid gap-2 sm:grid-cols-3">
                  <Input placeholder="ስም" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="input-user-name" />
                  <Input placeholder="PIN" type="password" value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value })} data-testid="input-user-pin" />
                  <Select value={f.role} onValueChange={(v) => setF({ ...f, role: v })}><SelectTrigger data-testid="select-user-role"><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(ROLES).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent></Select>
                </div>
                <Button onClick={signup} data-testid="button-add-user">አባል ጨምር</Button>
              </div>
            )}
            <div className="rounded-lg bg-secondary p-3 text-xs text-muted-foreground">ፈጣሪ፦ ይፈጥራል · ገምጋሚ፦ አስተያየት ይሰጣል · አጽዳቂ፦ ያጸድቃል፣ ያትማል · አስተዳዳሪ፦ ሁሉንም ያስተዳድራል።</div>
          </TabsContent>

          <TabsContent value="consent" className="space-y-3">
            <p className="text-sm text-muted-foreground">የሰው ፊት ወይም ድምጽ ከመጠቀምህ በፊት የባለቤቱን ፈቃድ እዚህ መዝግብ። የአቅራቢ ፎቶ ያለው ቪዲዮ ያለ ፈቃድ አይጸድቅም።</p>
            <div className="space-y-2 rounded-xl border border-border p-3">
              <Input placeholder="የሰውየው ሙሉ ስም" value={cf.person} onChange={(e) => setCf({ ...cf, person: e.target.value })} data-testid="input-consent-person" />
              <Select value={cf.kind} onValueChange={(v) => setCf({ ...cf, kind: v })}><SelectTrigger data-testid="select-consent-kind"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="voice_face">ፊትና ድምጽ</SelectItem><SelectItem value="face">ፊት ብቻ</SelectItem><SelectItem value="voice">ድምጽ ብቻ</SelectItem></SelectContent></Select>
              <Textarea rows={3} value={cf.statement} onChange={(e) => setCf({ ...cf, statement: e.target.value })} data-testid="input-consent-statement" />
              <Button onClick={async () => { try { await api("POST", "/api/consents", { ...cf, by: me?.name }); setCf({ ...cf, person: "" }); consents.refetch(); toast({ title: "ፈቃዱ ተመዝግቧል" }); } catch (e) { err(e); } }} data-testid="button-add-consent">ፈቃድ መዝግብ</Button>
            </div>
            <ul className="space-y-2">{(consents.data || []).map((c) => (
              <li key={c.id} className="flex items-start justify-between gap-2 rounded-lg border border-border p-3 text-sm">
                <div className="min-w-0"><div className="font-medium">{c.person} <Badge variant={c.revoked_at ? "destructive" : "secondary"}>{c.revoked_at ? "ተነስቷል" : "ንቁ"}</Badge></div><div className="text-xs text-muted-foreground">{c.kind} · {new Date(c.given_at).toLocaleDateString()}</div></div>
                {!c.revoked_at && <Button size="sm" variant="ghost" onClick={async () => { await api("POST", `/api/consents/${c.id}/revoke`, {}); consents.refetch(); }}>አንሳ</Button>}
              </li>
            ))}</ul>
          </TabsContent>

          <TabsContent value="audit" className="space-y-2">
            <p className="text-sm text-muted-foreground">ማን፣ መቼ፣ ምን እንዳደረገ (Audit log)።</p>
            <ul className="divide-y divide-border rounded-xl border border-border">
              {(audit.data || []).map((a) => (
                <li key={a.id} className="p-2 text-sm"><div className="flex justify-between gap-2"><span className="font-medium">{a.action}</span><span className="text-xs text-muted-foreground font-num">{new Date(a.at).toLocaleString()}</span></div>
                  <div className="text-xs text-muted-foreground">{a.user || "ባለቤት"}{a.project_id ? ` · ፕሮጀክት #${a.project_id}` : ""}{a.detail ? ` · ${a.detail}` : ""}</div></li>
              ))}
              {!audit.data?.length && <li className="p-3 text-sm text-muted-foreground">ገና ምንም የለም።</li>}
            </ul>
          </TabsContent>

          <TabsContent value="tiktok" className="space-y-3">
            <div className="rounded-xl border border-border p-3 text-sm">
              <div className="font-semibold">TikTok Content Posting API</div>
              <p className="mt-1 text-muted-foreground">ሲገናኝ፣ የጸደቀውን ቪዲዮ በቀጥታ ወደ TikTok መተግበሪያህ Inbox (ረቂቅ) ይልካል፤ ከዚያ በስልክህ መግለጫውን አስተካክለህ ትለጥፋለህ። ለዚህ በdevelopers.tiktok.com ላይ መተግበሪያ መመዝገብ፣ “Content Posting API” እና የ“video.upload” scope መጠየቅ ያስፈልጋል።</p>
              <div className="mt-2 flex flex-wrap gap-2"><Badge variant={tiktok.data?.configured ? "default" : "outline"}>{tiktok.data?.configured ? "ቁልፎች ገብተዋል" : "ቁልፎች የሉም"}</Badge><Badge variant={tiktok.data?.connected ? "default" : "outline"}>{tiktok.data?.connected ? "ተገናኝቷል" : "አልተገናኘም"}</Badge></div>
            </div>
            <div className="space-y-2 rounded-xl border border-border p-3">
              <Label>Client key</Label><Input value={tk.clientKey} onChange={(e) => setTk({ ...tk, clientKey: e.target.value })} data-testid="input-tiktok-key" />
              <Label>Client secret</Label><Input type="password" value={tk.clientSecret} onChange={(e) => setTk({ ...tk, clientSecret: e.target.value })} data-testid="input-tiktok-secret" />
              <Label>Redirect URI (በTikTok developer portal ውስጥ ተመሳሳይ መሆን አለበት)</Label><Input value={tk.redirectUri} onChange={(e) => setTk({ ...tk, redirectUri: e.target.value })} data-testid="input-tiktok-redirect" />
              <div className="flex flex-wrap gap-2">
                <Button onClick={async () => { try { await api("PUT", "/api/tiktok/config", tk); tiktok.refetch(); toast({ title: "ተቀምጧል" }); } catch (e) { err(e); } }} data-testid="button-save-tiktok">አስቀምጥ</Button>
                <Button variant="secondary" disabled={!tiktok.data?.configured} onClick={async () => { try { const r = await api<any>("GET", "/api/tiktok/auth-url"); window.open(r.url, "_blank", "noopener"); } catch (e) { err(e); } }} data-testid="button-connect-tiktok">TikTok አገናኝ</Button>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">ማሳሰቢያ፦ TikTok መተግበሪያውን እስኪያጸድቅ (audit) ድረስ በAPI የሚላኩ ቪዲዮዎች ለባለቤቱ ብቻ ይታያሉ። ይዘቱ ሁልጊዜ “በAI የተፈጠረ” ተብሎ መለየት አለበት።</p>
          </TabsContent>

          <TabsContent value="social" className="space-y-3">
            <div className="grid grid-cols-2 gap-2 text-sm">
              {["TikTok", "YouTube Shorts", "Instagram Reels", "Facebook Reels"].map((k) => <div key={k} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"><span className="font-medium">{k}</span>{stBadge(k)}</div>)}
            </div>
            <div className="space-y-2 rounded-xl border border-border p-3" data-testid="panel-youtube">
              <div className="flex items-center justify-between"><div className="font-semibold">YouTube Shorts (YouTube Data API)</div>{stBadge("YouTube Shorts")}</div>
              <p className="text-xs text-muted-foreground">console.cloud.google.com → APIs & Services → “YouTube Data API v3”ን አንቃ → Credentials → OAuth client ID (Web application) → Authorized redirect URI ላይ ከታች ያለውን አድራሻ ጨምር።</p>
              <Label>Client ID</Label><Input value={yt.clientId} onChange={(e) => setYt({ ...yt, clientId: e.target.value })} data-testid="input-yt-client" />
              <Label>Client secret</Label><Input type="password" value={yt.clientSecret} onChange={(e) => setYt({ ...yt, clientSecret: e.target.value })} data-testid="input-yt-secret" />
              <Label>Redirect URI</Label><Input value={yt.redirectUri} onChange={(e) => setYt({ ...yt, redirectUri: e.target.value })} data-testid="input-yt-redirect" />
              <Label>የመጀመሪያ ታይነት</Label>
              <Select value={yt.privacy} onValueChange={(v) => setYt({ ...yt, privacy: v })}>
                <SelectTrigger data-testid="select-yt-privacy"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="private">Private (እኔ ብቻ)</SelectItem><SelectItem value="unlisted">Unlisted</SelectItem><SelectItem value="public">Public</SelectItem></SelectContent>
              </Select>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => saveSocial("youtube", yt)} data-testid="button-save-yt">አስቀምጥ</Button>
                <Button variant="secondary" disabled={!social.data?.["YouTube Shorts"]?.configured} onClick={async () => { try { const r = await api<any>("GET", "/api/youtube/auth-url"); window.open(r.url, "_blank", "noopener"); } catch (e) { err(e); } }} data-testid="button-connect-yt">YouTube አገናኝ</Button>
              </div>
            </div>
            <div className="space-y-2 rounded-xl border border-border p-3" data-testid="panel-facebook">
              <div className="flex items-center justify-between"><div className="font-semibold">Facebook Page (Graph API)</div>{stBadge("Facebook Reels")}</div>
              <p className="text-xs text-muted-foreground">developers.facebook.com → My Apps → Graph API Explorer → የPage access token (pages_manage_posts, pages_read_engagement, publish_video) አውጣ → የPage ID እና tokenኑን እዚህ አስገባ።</p>
              <Label>Page ID</Label><Input value={fbf.pageId} onChange={(e) => setFbf({ ...fbf, pageId: e.target.value })} data-testid="input-fb-page" />
              <Label>Page access token</Label><Input type="password" value={fbf.pageToken} onChange={(e) => setFbf({ ...fbf, pageToken: e.target.value })} data-testid="input-fb-token" />
              <Button onClick={() => saveSocial("facebook", fbf)} data-testid="button-save-fb">አስቀምጥ</Button>
            </div>
            <div className="space-y-2 rounded-xl border border-border p-3" data-testid="panel-instagram">
              <div className="flex items-center justify-between"><div className="font-semibold">Instagram Reels (Graph API)</div>{stBadge("Instagram Reels")}</div>
              <p className="text-xs text-muted-foreground">Instagram Professional (Business/Creator) መለያ ከFacebook Page ጋር መገናኘት አለበት። instagram_content_publish ፈቃድ ያለው token እና የIG User ID ያስፈልጋል። Instagram ቪዲዮውን ከህዝብ URL ስለሚያወርድ የታተመው የአፕ አድራሻ ያስፈልጋል።</p>
              <Label>IG User ID</Label><Input value={igf.igUserId} onChange={(e) => setIgf({ ...igf, igUserId: e.target.value })} data-testid="input-ig-user" />
              <Label>Access token</Label><Input type="password" value={igf.accessToken} onChange={(e) => setIgf({ ...igf, accessToken: e.target.value })} data-testid="input-ig-token" />
              <Label>Public base URL (የታተመው የአፕ አድራሻ)</Label><Input value={igf.publicBase} onChange={(e) => setIgf({ ...igf, publicBase: e.target.value })} data-testid="input-ig-base" />
              <Button onClick={() => saveSocial("instagram", igf)} data-testid="button-save-ig">አስቀምጥ</Button>
            </div>
            <p className="text-xs text-muted-foreground">ማሳሰቢያ፦ Meta (Instagram/Facebook) እና Google (YouTube) መተግበሪያህን እስኪያጸድቁ ድረስ API ለራስህ መለያ ብቻ ይሰራል። ቁልፎቹ በserver ላይ ብቻ ይቀመጣሉ። ቡድን ካለ አስተዳዳሪ ብቻ ይቀይራቸዋል።</p>
          </TabsContent>
        </Tabs>
      </SheetContent>
    </Sheet>
  );
}
