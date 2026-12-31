import { useEffect, useMemo, useRef, useState } from "react";
import { drawFrame, END_LOGO, SAFE, type Media } from "@shared/ads/draw";
import { buildShots, ownSounds, shotAt, videoLength, type Plan } from "@shared/ads/timeline";
import { H, W } from "@shared/ads/types";
import { media } from "./api";

/** `sound` is the finished mix (voice, music, effects, full length); until it is ready the voice alone plays. */

const fmt = (s: number) => `0:${String(Math.floor(s)).padStart(2, "0")}`;
/** Live preview: the voice is the clock; the same drawing code as the export paints every frame. */
export default function Player({ project, sound }: { project: Plan; sound: string }) {
  const cv = useRef<HTMLCanvasElement>(null), audio = useRef<HTMLAudioElement>(null);
  const [play, setPlay] = useState(false), [safe, setSafe] = useState(false), [t, setT] = useState(0), [note, setNote] = useState("");
  const shots = useMemo(() => buildShots(project), [project]), total = videoLength(project);
  // with the seller's own scene voices only the finished mix is right
  const wait = !sound && ownSounds(project), src = sound || project.voice.audio, until = sound ? total : project.voice.total;
  const now = useRef({ project, shots, until, t: 0, play: false, wall: 0 }); now.current.project = project; now.current.shots = shots; now.current.until = until;

  useEffect(() => {
    // two video players take turns: one is on screen while the other waits at the start of the next shot
    const vids = [0, 1].map(() => { const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.preload = "auto"; return { v, shot: -1, key: "" }; });
    const photos = new Map<string, HTMLImageElement>(), small = Object.assign(document.createElement("canvas"), { width: 27, height: 48 });
    const logo = new Image(); logo.src = `/ads/${END_LOGO}`;
    const held = document.createElement("canvas"); let heldFor = "", raf = 0, tick = 0;
    const ready = (i: number, at: number) => {
      const s = now.current.shots[i]; if (!s || s.clip.kind !== "video") return null;
      const p = vids[i % 2], key = `${s.clip.id}@${s.offset.toFixed(2)}#${i}`;
      if (p.key !== key) { const src = media(s.clip.id); if (!p.v.src.endsWith(src)) p.v.src = src; p.v.pause(); p.v.currentTime = s.offset + Math.max(0, at - s.start); p.key = key; p.shot = i; }
      return p;
    };
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const n = now.current, c = cv.current, a = audio.current; if (!c || !a || !n.shots.length) return;
      if (n.play) {
        if (!a.ended && !a.paused && n.t < n.until - 0.05) n.t = a.currentTime;
        else if (a.ended || n.t >= n.until - 0.05) n.t += (performance.now() - n.wall) / 1000; // the short ending after the last word
        n.wall = performance.now();
        if (n.t >= videoLength(n.project)) { n.play = false; n.t = 0; a.currentTime = 0; setPlay(false); }
      }
      const s = shotAt(n.shots, n.t), i = n.shots.indexOf(s); let m: Media = null;
      if (s.clip.kind === "photo") {
        let im = photos.get(s.clip.id); if (!im) { im = new Image(); im.src = media(s.clip.id); photos.set(s.clip.id, im); }
        if (im.complete && im.naturalWidth) m = { el: im, w: im.naturalWidth, h: im.naturalHeight };
      } else {
        const p = ready(i, n.t)!, want = s.offset + (n.t - s.start);
        if (n.play) { if (p.v.paused) p.v.play().catch(() => {}); if (Math.abs(p.v.currentTime - want) > 0.3 && !p.v.seeking) p.v.currentTime = want; }
        else { p.v.pause(); if (Math.abs(p.v.currentTime - want) > 0.08 && !p.v.seeking) p.v.currentTime = want; }
        if (p.v.readyState >= 2 && !p.v.seeking) {
          const k = Math.min(1, 720 / p.v.videoWidth); held.width = Math.round(p.v.videoWidth * k); held.height = Math.round(p.v.videoHeight * k);
          held.getContext("2d")!.drawImage(p.v, 0, 0, held.width, held.height); heldFor = s.clip.id;
        }
        if (heldFor) m = { el: held, w: held.width, h: held.height }; // while a clip loads, the last picture stays
      }
      const other = ready(i + 1, now.current.shots[i + 1]?.start ?? 0); if (other && !other.v.paused) other.v.pause();
      const x = c.getContext("2d")!; x.setTransform(c.width / W, 0, 0, c.height / H, 0, 0); drawFrame(x, n.project, s, m, n.t, small, logo.naturalWidth ? { el: logo, w: logo.naturalWidth, h: logo.naturalHeight } : null);
      if (++tick % 6 === 0) setT(n.t);
    };
    Promise.all([document.fonts.load("40px GlovasLatin", "A"), document.fonts.load("40px GlovasEth", "ሀ")]).catch(() => {}).finally(() => { raf = requestAnimationFrame(loop); });
    return () => { cancelAnimationFrame(raf); vids.forEach((p) => { p.v.pause(); p.v.removeAttribute("src"); p.v.load(); }); };
  }, []);
  useEffect(() => { now.current.play = false; now.current.t = 0; setPlay(false); setT(0); }, [src]);

  const toggle = async () => {
    if (wait) return; const a = audio.current!, n = now.current; setNote("");
    if (n.play) { n.play = false; a.pause(); setPlay(false); return; }
    try { a.currentTime = Math.min(n.t, until - 0.05); if (n.t < until - 0.05) await a.play(); n.wall = performance.now(); n.play = true; setPlay(true); }
    catch { setNote("ድምፁን ማጫወት አልተቻለም። ገጹን አድስና ድምፁን እንደገና ፍጠር።"); }
  };
  const seek = (v: number) => { now.current.t = v; if (audio.current) audio.current.currentTime = Math.min(v, until - 0.05); setT(v); };
  const pc = (n: number, of: number) => `${(100 * n) / of}%`;
  return (
    <div className="player">
      <div className="screen">
        <canvas ref={cv} width={540} height={960} onClick={toggle} aria-label="የማስታወቂያው ቅድመ-እይታ" />
        {safe && <div className="safe" style={{ top: pc(SAFE.top, H), bottom: pc(SAFE.bottom, H), left: pc(SAFE.left, W), right: pc(SAFE.right, W) }}><span>Safe Zone</span></div>}
      </div>
      <audio ref={audio} src={media(src)} preload="auto" />
      <div className="transport">
        <button type="button" className="round" disabled={wait} onClick={toggle} aria-label={play ? "አቁም" : "አጫውት"}>{play ? <svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z" /></svg> : <svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z" /></svg>}</button>
        <input type="range" min={0} max={total} step={0.05} value={Math.min(t, total)} onChange={(e) => seek(+e.target.value)} aria-label="ጊዜ" />
        <span className="time">{fmt(t)} / {fmt(total)}</span>
      </div>
      <label className="check"><input type="checkbox" checked={safe} onChange={(e) => setSafe(e.target.checked)} /> የTikTok Safe Zone አሳይ</label>
      {wait && <p className="quiet" role="status">ድምፆቹ እየተቀናበሩ ነው…</p>}
      {note && <p className="err" role="alert">{note}</p>}
    </div>
  );
}
