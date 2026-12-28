import { Switch, Route, Router } from "wouter";
import { useHashLocation } from "wouter/use-hash-location";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import Home from "@/pages/Home";
import { lazy, Suspense, useState } from "react";
import { useExports, announcePage, type PageId } from "@/lib/exportStatus";
// English page lives in its own module and is only loaded when chosen (the Amharic page is unchanged)
const GlobalStudio = lazy(() => import("@/components/GlobalStudio"));
// Mizan Desk (editorial & verification) — its own module, loaded only when chosen
const MizanDesk = lazy(() => import("@/components/MizanDesk"));
// Mizan Heal Patrol: policy watcher + live gate dashboard
const HealPatrol = lazy(() => import("@/components/HealPatrol"));
// Mizan Network: verified stories from network.mmizanmedia.com — its own module, loaded only when chosen
const NetworkStories = lazy(() => import("@/components/NetworkStories"));

/** "አማርኛ ገጽ | English Page | ሚዛን ዴስክ | Heal Patrol" switch above the separate pages. */
function PageSwitch() {
  const [page, setPage] = useState<"am" | "en" | "desk" | "heal" | "net">(() => { try { const v = localStorage.getItem("mizanPage"); return v === "en" || v === "desk" || v === "heal" || v === "net" ? v : "am"; } catch { return "am"; } });
  // the Amharic and English pages stay mounted (hidden) once opened, so a running export is never cancelled by switching
  const [seen, setSeen] = useState<Set<string>>(() => new Set([page]));
  const pick = (v: "am" | "en" | "desk" | "heal" | "net") => { setPage(v); setSeen((s) => (s.has(v) ? s : new Set(s).add(v))); announcePage(v); try { localStorage.setItem("mizanPage", v); } catch { /* ignore */ } window.scrollTo(0, 0); };
  const away = useExports().filter((j) => j.page !== page);
  const PAGE_NAME: Record<PageId, string> = { am: "አማርኛ ገጽ", en: "English Page", desk: "ሚዛን ዴስክ", heal: "Heal Patrol", net: "ሚዛን ኔትወርክ" };
  return (
    <>
      <div className="relative z-40 flex justify-center border-b border-border bg-background/95 px-3 py-1.5 backdrop-blur" data-testid="bar-page-switch">
        <div className="inline-flex max-w-full overflow-x-auto whitespace-nowrap rounded-full border border-border text-[13px] sm:text-sm">
          <button type="button" onClick={() => pick("am")} className={`px-2.5 py-1 sm:px-4 ${page === "am" ? "bg-primary text-primary-foreground" : ""}`} data-testid="button-page-am">አማርኛ ገጽ</button>
          <button type="button" onClick={() => pick("en")} className={`px-2.5 py-1 sm:px-4 ${page === "en" ? "bg-primary text-primary-foreground" : ""}`} data-testid="button-page-en">English Page</button>
          <button type="button" onClick={() => pick("desk")} className={`px-2.5 py-1 sm:px-4 ${page === "desk" ? "bg-primary text-primary-foreground" : ""}`} data-testid="button-page-desk">ሚዛን ዴስክ</button>
          <button type="button" onClick={() => pick("heal")} className={`px-2.5 py-1 sm:px-4 ${page === "heal" ? "bg-primary text-primary-foreground" : ""}`} data-testid="button-page-heal">Heal Patrol</button>
          <button type="button" onClick={() => pick("net")} className={`px-2.5 py-1 sm:px-4 ${page === "net" ? "bg-primary text-primary-foreground" : ""}`} data-testid="button-page-net">ሚዛን ኔትወርክ</button>
        </div>
      </div>
      {seen.has("am") && <div className={page === "am" ? "" : "hidden"} data-testid="page-am"><Home /></div>}
      {seen.has("en") && <div className={page === "en" ? "" : "hidden"} data-testid="page-en"><Suspense fallback={<div className="p-8 text-center text-sm">Loading Mizan Media Global…</div>}><GlobalStudio /></Suspense></div>}
      {page === "am" || page === "en" ? null
        : page === "desk" ? <Suspense fallback={<div className="p-8 text-center text-sm">Loading ሚዛን ዴስክ…</div>}><MizanDesk /></Suspense>
        : page === "net" ? <Suspense fallback={<div className="p-8 text-center text-sm">Loading ሚዛን ኔትወርክ…</div>}><NetworkStories onGo={pick} /></Suspense>
        : <Suspense fallback={<div className="p-8 text-center text-sm">Loading Heal Patrol…</div>}><HealPatrol /></Suspense>}
      {/* exports still running on a page that is not on screen */}
      {away.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-50 space-y-1 p-2" style={{ paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))" }} data-testid="bar-background-exports">
          {away.map((j) => (
            <button key={j.page} type="button" onClick={() => pick(j.page)} className="block w-full rounded-xl border border-border bg-background/95 px-3 py-2 text-left shadow-lg backdrop-blur" data-testid={`button-background-export-${j.page}`}>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-medium">🎬 {PAGE_NAME[j.page]} · {j.label || "Export…"}</span>
                <span className="shrink-0 font-num text-muted-foreground">{j.pct !== null ? `${j.pct}%` : "…"}</span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                <div className={`h-full rounded-full bg-primary transition-all ${j.pct === null ? "w-1/3 animate-pulse" : ""}`} style={j.pct !== null ? { width: `${Math.max(2, Math.min(100, j.pct))}%` } : undefined} />
              </div>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function AppRouter() {
  return (
    <Switch>
      {/* Register a <Route path="..." component={...} /> for EVERY page linked in your sidebar/nav. Missing routes cause 404. */}
      <Route path="/" component={PageSwitch} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Router hook={useHashLocation}>
          <AppRouter />
        </Router>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
