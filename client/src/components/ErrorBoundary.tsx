import { Component, type ReactNode } from "react";

/** Keeps a crash inside one feature (e.g. Prank Studio) from blanking the whole app. */
export class ErrorBoundary extends Component<{ children: ReactNode; label?: string; onReset?: () => void }, { err: string | null }> {
  state = { err: null as string | null };
  static getDerivedStateFromError(e: any) { return { err: String(e?.message || e) }; }
  componentDidCatch(e: any) { console.error("[ErrorBoundary]", this.props.label, e); }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="fixed inset-x-3 bottom-3 z-[200] rounded-lg border border-destructive bg-background p-3 text-sm shadow-lg" role="alert">
        <div className="font-semibold text-destructive">{this.props.label || "ክፍሉ"} ስህተት አጋጥሞታል</div>
        <p className="mt-1 break-words text-xs text-muted-foreground">{this.state.err}</p>
        <button className="mt-2 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground" onClick={() => { this.setState({ err: null }); this.props.onReset?.(); }}>ዝጋና እንደገና ሞክር</button>
      </div>
    );
  }
}
