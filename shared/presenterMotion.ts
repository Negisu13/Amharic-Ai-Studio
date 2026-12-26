// How a seated presenter moves: lips from the voice loudness, blinks, breathing and small head motion. Pure numbers
// (no canvas), so the phone preview and the server export animate her exactly the same way.

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const rnd = (i: number) => { const s = Math.sin(i * 91.17 + 17.3) * 43758.5453; return s - Math.floor(s); };

/** 0..1 mouth opening wanted for a voice loudness (0..1, normalised to its recent peak); quiet = closed. */
export const mouthTarget = (voice: number) => (voice <= 0 ? 0 : clamp((voice - 0.08) / 0.42));

/** Damped follow (per frame at `fps`): opens quickly, closes a little slower — no jitter, closes cleanly in pauses. */
export function mouthStep(prev: number, target: number, fps: number) {
  const k = target > prev ? 1 - Math.pow(1 - 0.55, 30 / fps) : 1 - Math.pow(1 - 0.35, 30 / fps);
  const v = prev + (target - prev) * k;
  return v < 0.03 && target === 0 ? 0 : v;
}

/** Blinks at irregular 3–5 s intervals, each ~0.14 s (deterministic per presenter phase). */
export function blinkAt(t: number, phase = 0) {
  let at = 1.2 + rnd(phase * 7 + 1) * 1.5, i = 0;
  while (at < t - 0.2 && i < 2000) { at += 3 + 2 * rnd(i + phase * 13); i++; }
  return t >= at && t < at + 0.14;
}

/** Head angle (degrees), head offset (sprite px, + = down) and a breathing scale for the upper body. */
export function headPose(t: number, voice: number, phase: number, speaking: boolean, sway = 1) {
  const vv = Math.max(0, voice);
  const ang = sway * (speaking ? Math.sin(t * 1.9 + phase) * 1.2 + Math.sin(t * 0.7 + phase * 2) * 0.6 + Math.sin(t * 5.1) * vv * 1.8 : Math.sin(t * 0.9 + phase) * 0.6);
  const nod = speaking ? Math.sin(t * 3.3 + phase) * vv * 6 + Math.max(0, Math.sin(t * 0.55 + phase)) * 2 : 0;   // small nods on stressed syllables
  const breathe = Math.sin(t * 1.35 + phase) * 0.0045;                                                         // ~ one breath every 4.6 s
  return { ang, nod, breathe };
}
