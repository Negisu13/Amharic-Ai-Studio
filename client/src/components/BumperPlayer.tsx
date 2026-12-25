// Mizan Media intro + outro in the PREVIEW (the same 10-second brand clip the server joins to exported videos).
// Shown on top of the preview canvas: intro → news → outro. Recording/export is not affected.
import { useRef, useState } from "react";

const SRC = "./bumper/mizan-bumper-916.mp4";

export function useBumper() {
  const vid = useRef<HTMLVideoElement>(null);
  const done = useRef<((ok: boolean) => void) | null>(null);
  const [on, setOn] = useState(false);
  const finish = (ok: boolean) => { const d = done.current; done.current = null; setOn(false); try { vid.current?.pause(); } catch { /* ignore */ } d?.(ok); };
  /** plays the clip once; resolves true when it ended, false when cancelled or it could not play */
  const show = () => new Promise<boolean>((resolve) => {
    const v = vid.current; if (!v) return resolve(true);
    done.current = resolve; setOn(true);
    try { v.currentTime = 0; } catch { /* not loaded yet */ }
    v.play().catch(() => finish(true)); // autoplay refused → just continue with the news
  });
  const cancel = () => finish(false);
  const el = (
    <video ref={vid} src={SRC} playsInline preload="auto" onEnded={() => finish(true)}
      className={`absolute inset-0 z-10 h-full w-full bg-black object-cover ${on ? "" : "hidden"}`} data-testid="video-bumper" />
  );
  return { el, show, cancel, on };
}
