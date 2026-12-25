import { Switch, Route, Router } from "wouter";
import { useHashLocation } from "wouter/use-hash-location";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import Home from "@/pages/Home";
import { lazy, Suspense, useState } from "react";
// English page lives in its own module and is only loaded when chosen (the Amharic page is unchanged)
const GlobalStudio = lazy(() => import("@/components/GlobalStudio"));
// Mizan Desk (editorial & verification) — its own module, loaded only when chosen
const MizanDesk = lazy(() => import("@/components/MizanDesk"));
// Mizan Heal Patrol: policy watcher + live gate dashboard
const HealPatrol = lazy(() => import("@/components/HealPatrol"));
// Mizan Network: verified stories from network.mmizanmedia.com — its own module, loaded only when chosen
const NetworkStories = lazy(() => import("@/components/NetworkStories"));
// Mizan Network studio: same structure as the Amharic page, its own projects
const NetworkStudio = lazy(() => import("@/components/NetworkStudio"));

/** "አማርኛ ገጽ | English Page | ሚዛን ዴስክ | Heal Patrol" switch above the separate pages. */
function PageSwitch() {
  const [page, setPage] = useState<"am" | "en" | "desk" | "heal" | "net">(() => { try { const v = localStorage.getItem("mizanPage"); return v === "en" || v === "desk" || v === "heal" || v === "net" ? v : "am"; } catch { return "am"; } });
  const [netStudio, setNetStudio] = useState(false);
  const pick = (v: "am" | "en" | "desk" | "heal" | "net") => { setPage(v); try { localStorage.setItem("mizanPage", v); } catch { /* ignore */ } window.scrollTo(0, 0); };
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
      {page === "am" ? <Home /> : page === "en" ? <Suspense fallback={<div className="p-8 text-center text-sm">Loading Mizan Media Global…</div>}><GlobalStudio /></Suspense>
        : page === "desk" ? <Suspense fallback={<div className="p-8 text-center text-sm">Loading ሚዛን ዴስክ…</div>}><MizanDesk /></Suspense>
        : page === "net" ? <Suspense fallback={<div className="p-8 text-center text-sm">Loading ሚዛን ኔትወርክ…</div>}>{netStudio ? <NetworkStudio onBack={() => setNetStudio(false)} /> : <NetworkStories onGo={(v) => { if (v === "net") { setNetStudio(true); window.scrollTo(0, 0); } else pick(v); }} />}</Suspense>
        : <Suspense fallback={<div className="p-8 text-center text-sm">Loading Heal Patrol…</div>}><HealPatrol /></Suspense>}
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
