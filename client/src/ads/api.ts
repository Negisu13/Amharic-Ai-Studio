import type { AdProject, Clip, Engine, PostKit, Product, Scene, ScriptPart, StoryStyle, Voice } from "@shared/ads/types";
import type { Hit } from "@shared/ads/policy";

const NET = "ከሰርቨሩ ጋር መገናኘት አልተቻለም። ኢንተርኔትህን አረጋግጠህ እንደገና ሞክር።";
const locked = () => window.dispatchEvent(new Event("glovas-locked"));
async function call<T>(url: string, body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(url, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); } catch { throw new Error(NET); }
  const j = await r.json().catch(() => null);
  if (r.status === 401 && j?.locked) locked();
  if (!r.ok || !j) throw Object.assign(new Error(j?.message || `ሰርቨሩ አልመለሰም (${r.status})። እንደገና ሞክር።`), { status: r.status });
  return j as T;
}
export const session = () => call<{ open: boolean; ready: boolean }>("/api/ads/session");
export const enter = (pin: string) => call<{ open: boolean }>("/api/ads/session", { pin });
export const media = (n: string) => `/api/ads/media/${n}`;
export const askScript = (product: Product, variant: number, style: StoryStyle) => call<{ parts: ScriptPart[]; kit: PostKit; hits: Hit[]; scenes: Scene[]; cast: string; name: string }>("/api/ads/script", { product, variant, style });
export const readShots = (shots: string[]) => call<Pick<Product, "name" | "price" | "oldPrice" | "discount" | "benefits" | "proof">>("/api/ads/read", { shots });
export const aiInfo = () => call<{ paidKey: boolean; daily: number; spent: number; stockVideo: boolean }>("/api/ads/ai");
export type SceneState = { job: string; done: boolean; items: { id: string; state: "wait" | "run" | "done" | "error"; clip: Clip | null; message: string; op: string }[] };
export const startScenes = (engine: Engine, cast: string, ref: string, scenes: Scene[], ops: Record<string, string> = {}) => call<SceneState>("/api/ads/scenes", { engine, cast, ref, scenes: scenes.map(({ id, prompt, search }) => ({ id, prompt, search, op: ops[id] })) });
export const sceneState = (job: string) => call<SceneState>(`/api/ads/scenes/${job}`);
export const askMix = (p: AdProject) => call<{ audio: string }>("/api/ads/mix", p);
export const askVoice = (product: Product, parts: ScriptPart[], voice: string, fast: boolean, take?: string) => call<{ voice: Voice; hits: Hit[] }>("/api/ads/voice", { product, parts, voice, fast, take });
export const startRender = (p: AdProject) => call<{ job: string }>("/api/ads/render", p);
export const renderState = (job: string) => call<{ state: "wait" | "run" | "done" | "error"; pct: number; file?: string; message?: string }>(`/api/ads/render/${job}`);

/** Upload with progress (fetch cannot report it). */
export function upload<T = Clip>(kind: "video" | "photo" | "audio" | "shot" | "own" | "mine", data: Blob, onPct: (n: number) => void): Promise<T> {
  return new Promise((ok, bad) => {
    const x = new XMLHttpRequest(); x.open("POST", `/api/ads/upload?kind=${kind}`); x.setRequestHeader("content-type", "application/octet-stream");
    x.upload.onprogress = (e) => e.lengthComputable && onPct(Math.round((100 * e.loaded) / e.total));
    x.onload = () => { let j: any = null; try { j = JSON.parse(x.responseText); } catch { /* not JSON */ } if (x.status === 401 && j?.locked) locked(); x.status < 300 && j ? ok(j) : bad(new Error(j?.message || `ፋይሉ አልተጫነም (${x.status})።`)); };
    x.onerror = () => bad(new Error(NET)); x.send(data);
  });
}
/** Photos are turned upright and made smaller on the phone (also opens formats only the phone can read). */
export async function shrinkPhoto(f: File): Promise<Blob> {
  try {
    const b = await createImageBitmap(f, { imageOrientation: "from-image" }), k = Math.min(1, 2000 / Math.max(b.width, b.height));
    const c = document.createElement("canvas"); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
    const x = c.getContext("2d")!; x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(b, 0, 0, c.width, c.height); b.close();
    return await new Promise((ok) => c.toBlob((o) => ok(o || f), "image/jpeg", 0.92));
  } catch { return f; }
}
