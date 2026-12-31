// Google calls used only by Glovas Studio. Text and screenshot reading use the studio's normal (free) key.
// Generated video and pictures have no free tier: they use ADS_GEMINI_API_KEY (a key with billing) when it is set,
// so the news studios can stay on their free key.
import { conn, geminiEnabled } from "../gemini";
import { UserError } from "./util";

export const VIDEO_MODEL = process.env.ADS_VIDEO_MODEL || "gemini-omni-1.2-flash"; // Google closed Veo on the Gemini API in October 2026
const IMAGE_MODEL = process.env.ADS_IMAGE_MODEL || "gemini-3.1-flash-image";
const READ_MODELS = Array.from(new Set([process.env.GEMINI_TEXT_MODEL || "gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.1-flash-lite", "gemini-2.5-flash"]));
const REV = { "api-revision": "2026-05-20" };

export const paidKeySet = () => !!process.env.ADS_GEMINI_API_KEY;
function paid() {
  if (process.env.ADS_GEMINI_API_KEY) return { base: process.env.ADS_GEMINI_BASE || "https://generativelanguage.googleapis.com", headers: { "x-goog-api-key": process.env.ADS_GEMINI_API_KEY } as Record<string, string> };
  const c = conn(); if (!c) throw new UserError("የGemini key አልተዘጋጀም።", 503); return c;
}
/** A refusal that cost nothing, said plainly. */
export class NoBilling extends UserError {}
function explain(status: number, msg: string): Error {
  if (status === 429 || status === 402 || /quota|billing|prepa|free.?tier|credit|FAILED_PRECONDITION|RESOURCE_EXHAUSTED/i.test(msg))
    return new NoBilling("Google AI ትዕይንት አልሠራም፦ ይህ key የሚከፈልበት (billing) ደረጃ ላይ አይደለም ወይም ኮታው አልቋል። ምንም አልተከፈለም። በRailway ላይ ADS_GEMINI_API_KEY አስገባ፤ ወይም «ነጻ ስቶክ» ምረጥ።", 402);
  if (status === 401 || status === 403) return new NoBilling("Google keyውን አልተቀበለውም። በRailway ላይ ያለውን ADS_GEMINI_API_KEY አረጋግጥ።", 402);
  if (/safety|policy|blocked|prohibited/i.test(msg)) return new UserError("Google ይህን ትዕይንት በደህንነት ሕጉ ምክንያት አልሠራውም። የትዕይንቱን መግለጫ ቀይረህ ሞክር።", 422);
  return new UserError(`Google ትዕይንቱን አልሠራም (${status})። ${msg.slice(0, 120)}`, 502);
}
async function api(c: { base: string; headers: Record<string, string> }, path: string, body?: unknown, ms = 60_000): Promise<any> {
  const r = await fetch(`${c.base}/v1beta/${path}`, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", ...c.headers, ...REV }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(ms) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw explain(r.status, String(j?.error?.message || ""));
  return j;
}

export type Ref = { data: string; mime: string };
/** Starts one clip as a Google background job and returns its id at once: no request stays open while the video is made. */
export async function startVideo(prompt: string, seconds: number, ref: Ref | null): Promise<string> {
  const input = [...(ref ? [{ type: "image", data: ref.data, mime_type: ref.mime }] : []), { type: "text", text: prompt }];
  const j = await api(paid(), "interactions", { model: VIDEO_MODEL, input, background: true, store: true, response_format: { type: "video", duration: `${seconds}s`, aspect_ratio: "9:16", resolution: "720p" } });
  if (!j?.id) throw new UserError("Google የቪዲዮ ሥራውን አልጀመረም። እንደገና ሞክር።", 502);
  return String(j.id);
}
const find = (x: any): any => { // the finished video item, wherever this API revision puts it
  if (!x || typeof x !== "object") return null;
  if ((x.type === "video" || /^video\//.test(x.mime_type || "")) && (x.data || x.uri)) return x;
  for (const v of Object.values(x)) { const r = find(v); if (r) return r; }
  return null;
};
export async function pollVideo(id: string): Promise<{ state: "run" } | { state: "done"; data: Buffer } | { state: "error"; error: Error }> {
  if (!/^[\w./-]{4,300}$/.test(id) || id.includes("..")) return { state: "error", error: new UserError("የቪዲዮ ሥራው አልተገኘም።") };
  const c = paid(), j = await api(c, `interactions/${id}`, undefined, 120_000), st = String(j.status || "");
  if (/in_progress|queued|pending|running/i.test(st)) return { state: "run" };
  const v = find(j.steps ?? j.outputs ?? j);
  if (!v) return { state: "error", error: explain(st === "completed" ? 422 : 500, String(j?.error?.message || (st === "completed" ? "blocked by safety" : st))) };
  if (v.data) return { state: "done", data: Buffer.from(v.data, "base64") };
  const f = /files\/([\w-]+)/.exec(String(v.uri)); if (!f) return { state: "error", error: new UserError("የተሠራውን ቪዲዮ ማውረድ አልተቻለም።") };
  const r = await fetch(`${c.base}/v1beta/files/${f[1]}:download?alt=media`, { headers: c.headers, signal: AbortSignal.timeout(120_000) });
  if (!r.ok) throw new Error(`download ${r.status}`);
  return { state: "done", data: Buffer.from(await r.arrayBuffer()) };
}
export async function makeImage(prompt: string, ref: Ref | null): Promise<Buffer> {
  const j = await api(paid(), `models/${IMAGE_MODEL}:generateContent`, { contents: [{ role: "user", parts: [...(ref ? [{ inlineData: { mimeType: ref.mime, data: ref.data } }] : []), { text: prompt }] }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "9:16" } } }, 150_000);
  const d = (j?.candidates?.[0]?.content?.parts || []).find((x: any) => x.inlineData?.data)?.inlineData?.data;
  if (!d) throw explain(422, "blocked by safety");
  return Buffer.from(d, "base64");
}

/** Reads product facts from page or review screenshots (free text models, next model when one is out of quota). */
export async function readShots(images: Ref[], system: string): Promise<any> {
  const c = conn(); if (!c || !geminiEnabled()) throw new UserError("የGemini key አልተዘጋጀም።", 503);
  let last: any;
  for (const m of READ_MODELS) try {
    const j = await api(c, `models/${m}:generateContent`, { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [...images.map((i) => ({ inlineData: { mimeType: i.mime, data: i.data } })), { text: "Read these screenshots and return the JSON." }] }], generationConfig: { temperature: 0, responseMimeType: "application/json" } }, 60_000);
    const t = (j?.candidates?.[0]?.content?.parts || []).map((x: any) => x.text || "").join("");
    return JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
  } catch (e) { last = e; }
  console.warn("[ads] read:", last?.message || last);
  throw last instanceof NoBilling ? new UserError("የGemini ነጻ ኮታ ለጊዜው አልቋል። ትንሽ ቆይተህ ሞክር፤ ወይም መረጃውን ራስህ ሙላ።", 429) : new UserError("ስክሪንሾቱን ማንበብ አልተቻለም። ግልጽ በሆነ ምስል ሞክር።", 502);
}
