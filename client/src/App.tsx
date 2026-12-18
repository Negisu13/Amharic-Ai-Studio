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

/** "አማርኛ ገጽ | English Page" switch above the two separate studios. */
function PageSwitch() {
  const [page, setPage] = useState<"am" | "en">(() => { try { return localStorage.getItem("mizanPage") === "en" ? "en" : "am"; } catch { return "am"; } });
  const pick = (v: "am" | "en") => { setPage(v); try { localStorage.setItem("mizanPage", v); } catch { /* ignore */ } window.scrollTo(0, 0); };
  return (
    <>
      <div className="relative z-40 flex justify-center border-b border-border bg-background/95 px-3 py-1.5 backdrop-blur" data-testid="bar-page-switch">
        <div className="inline-flex overflow-hidden rounded-full border border-border text-sm">
          <button type="button" onClick={() => pick("am")} className={`px-4 py-1 ${page === "am" ? "bg-primary text-primary-foreground" : ""}`} data-testid="button-page-am">አማርኛ ገጽ</button>
          <button type="button" onClick={() => pick("en")} className={`px-4 py-1 ${page === "en" ? "bg-primary text-primary-foreground" : ""}`} data-testid="button-page-en">English Page</button>
        </div>
      </div>
      {page === "am" ? <Home /> : <Suspense fallback={<div className="p-8 text-center text-sm">Loading Mizan Media Global…</div>}><GlobalStudio /></Suspense>}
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
