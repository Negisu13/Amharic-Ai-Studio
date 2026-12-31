// Direct Google Gemini API client (used when a Gemini key is configured).
// Works with either:
//  - a proxied credential: GEMINI_PROXY_URL_VAR / GEMINI_PROXY_TOKEN_VAR name the env vars
//    holding the proxy base URL and token (sent as x-api-key), or
//  - a plain key in GEMINI_API_KEY (sent as x-goog-api-key to Google directly).
const URL_VAR = process.env.GEMINI_PROXY_URL_VAR || "CUSTOM_CRED_GENERATIVELANGUAGE_GOOGLEAPIS_COM_URL";
const TOKEN_VAR = process.env.GEMINI_PROXY_TOKEN_VAR || "CUSTOM_CRED_GENERATIVELANGUAGE_GOOGLEAPIS_COM_PROXY_AUTH_KEY";

export function conn(): { base: string; headers: Record<string, string> } | null {
  const pBase = URL_VAR ? process.env[URL_VAR] : undefined;
  const pTok = TOKEN_VAR ? process.env[TOKEN_VAR] : undefined;
  if (pBase && pTok) return { base: pBase.replace(/\/$/, ""), headers: { "x-api-key": pTok } };
  if (process.env.GEMINI_API_KEY)
    return { base: "https://generativelanguage.googleapis.com", headers: { "x-goog-api-key": process.env.GEMINI_API_KEY } };
  return null;
}

export const geminiEnabled = () => conn() !== null;

const TEXT_MODEL = process.env.GEMINI_TEXT_MODEL || "gemini-3.5-flash-lite";
const TTS_MODEL = process.env.GEMINI_TTS_MODEL || "gemini-2.5-flash-preview-tts";
const IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-image";

/** The free-tier quota of a Gemini model ran out. The message is shown to the creator in Amharic. */
export class QuotaError extends Error {
  constructor(public model: string, public retryAfter: number, public raw: string) {
    super(/prepayment credits|prepaid/i.test(raw)
      ? `የGoogle Gemini ቅድመ-ክፍያ (prepaid) ክሬዲት አልቋል — ይህ API key ያለበት ፕሮጀክት የሚከፈልበት ደረጃ ላይ ነው። በAI Studio ክሬዲት መሙላት ወይም ያለ billing አዲስ ነጻ key መጠቀም ያስፈልጋል።`
      : /limit:\s*0\b/i.test(raw)
      ? `ይህ የGemini ፕሮጀክት ለ${model} ነጻ ኮታ የለውም (limit 0) — ምንም አልተከፈለም።`
      : /per ?day|PerDay|daily/i.test(raw)
      ? `የ${model} የቀኑ ነጻ ኮታ አልቋል — ከሌሊቱ 1:00 (አሪዞና ሰዓት) በኋላ ይታደሳል። ምንም አልተከፈለም።`
      : `የGemini ነጻ ኮታ ለጊዜው ሞልቷል (${model})። ከ${Math.max(1, Math.round(retryAfter / 60))} ደቂቃ ገደማ በኋላ እንደገና ሞክር — ምንም አልተከፈለም።`);
    // Google's own short reason (no secrets in it) so the creator can see which limit was hit
    const g = String(raw || "").replace(/\s+/g, " ").replace(/https?:\S+/g, "").trim().slice(0, 160);
    if (g) this.message += ` [Google: ${g}]`;
  }
}

/** Google's "high demand / overloaded" answer (503 UNAVAILABLE) is temporary: wait and try the same model again
 *  (same model, so the Amharic voice stays exactly the same). After 3 tries it is shown in Amharic. */
const BUSY = /high demand|overloaded|UNAVAILABLE|try again later/i;
async function generate(model: string, body: any, timeoutMs = 180000): Promise<any> {
  const waits = [3000, 8000, 15000];
  for (let i = 0; ; i++) {
    try { return await generateOnce(model, body, timeoutMs); }
    catch (e: any) {
      const busy = !(e instanceof QuotaError) && (e?.busy || BUSY.test(String(e?.message || "")));
      if (!busy) throw e;
      if (i >= waits.length) throw new Error(`Google Gemini (${model}) አሁን በጣም ተጨናንቋል — ከ2–3 ደቂቃ በኋላ እንደገና ይሞክሩ። ምንም አልጠፋም። [Google: ${String(e?.message || "").slice(0, 120)}]`);
      console.warn(`[gemini] ${model} busy (${e?.status || 503}), retry ${i + 1} in ${waits[i] / 1000}s`);
      await new Promise((r) => setTimeout(r, waits[i]));
    }
  }
}

async function generateOnce(model: string, body: any, timeoutMs = 180000): Promise<any> {
  const c = conn();
  if (!c) throw new Error("Gemini API key አልተዘጋጀም");
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(`${c.base}/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", ...c.headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = String(j?.error?.message || `Gemini HTTP ${r.status}`);
      if (r.status === 429 || /quota|RESOURCE_EXHAUSTED|rate limit/i.test(msg)) {
        const m = msg.match(/retry in ([\d.]+)s/i) || JSON.stringify(j).match(/"retryDelay"\s*:\s*"(\d+)s"/);
        throw new QuotaError(model, m ? Math.ceil(Number(m[1])) : 60, msg);
      }
      const err: any = new Error(msg); err.status = r.status; err.busy = r.status === 503 || BUSY.test(msg); throw err;
    }
    return j;
  } finally {
    clearTimeout(t);
  }
}

function parts(j: any): any[] {
  return j?.candidates?.[0]?.content?.parts || [];
}

// ---- free-tier friendly text calls: pacing, cache, and fallback to other Flash models when one model's quota is used up
const TEXT_FALLBACKS = Array.from(new Set([TEXT_MODEL, ...(process.env.GEMINI_TEXT_FALLBACKS || "gemini-3.1-flash-lite,gemini-3.6-flash,gemini-2.5-flash-lite,gemini-2.5-flash").split(",").map((x) => x.trim()).filter(Boolean)]));
const RPM = Math.max(1, Number(process.env.GEMINI_RPM) || 10);  // stay under the free tier's requests-per-minute
const calls: number[] = [];
async function pace() {
  for (;;) {
    const now = Date.now();
    while (calls.length && now - calls[0] > 60000) calls.shift();
    if (calls.length < RPM) { calls.push(now); return; }
    await new Promise((r) => setTimeout(r, 60000 - (now - calls[0]) + 50));
  }
}
const coolUntil = new Map<string, number>(); // model -> time its quota should be back
const coolWhy = new Map<string, QuotaError>(); // model -> the quota error that put it to rest
const textCache = new Map<string, { at: number; text: string }>();

export async function geminiText(system: string, prompt: string): Promise<string> {
  const key = `${system.length}:${system.slice(0, 200)}|${prompt}`;
  const hit = textCache.get(key);
  if (hit && Date.now() - hit.at < 6 * 60 * 60 * 1000) return hit.text;
  let lastQuota: QuotaError | null = null; const why: string[] = [];
  for (const model of TEXT_FALLBACKS) {
    if ((coolUntil.get(model) || 0) > Date.now()) { lastQuota = lastQuota || coolWhy.get(model) || null; why.push(`${model}: quota`); continue; }
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await pace();
        const j = await generate(model, {
          systemInstruction: system ? { parts: [{ text: system }] } : undefined,
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.8 },
        });
        const text = parts(j).map((p: any) => p.text || "").join("");
        textCache.set(key, { at: Date.now(), text });
        if (textCache.size > 300) textCache.delete(textCache.keys().next().value!);
        return text;
      } catch (e: any) {
        if (e instanceof QuotaError) {
          lastQuota = e;
          // a short wait (per-minute limit) is worth one retry; a long one (daily limit) -> next model
          if (attempt === 0 && e.retryAfter <= 20) { await new Promise((r) => setTimeout(r, e.retryAfter * 1000 + 300)); continue; }
          coolUntil.set(model, Date.now() + Math.min(e.retryAfter, 3600) * 1000); coolWhy.set(model, e); why.push(`${model}: quota`);
          break;
        }
        if (/not found|is not supported|404/i.test(String(e?.message))) { why.push(`${model}: not found`); break; } // unknown/retired model id -> try the next one
        throw e;
      }
    }
  }
  if (why.length) console.warn("[gemini] text failed:", why.join(" · "), lastQuota ? `| ${lastQuota.raw.slice(0, 200)}` : "");
  if (lastQuota) { const q = new QuotaError(lastQuota.model, lastQuota.retryAfter, lastQuota.raw); if (why.length > 1) q.message += ` (${why.join(" · ")})`; throw q; }
  throw lastQuota || new Error(`Gemini ምላሽ አልሰጠም (${why.join(" · ") || "no model"})`);
}

/** Strict JSON call (Heal Patrol): JSON mode, a large output budget, low temperature, no cache (a bad answer is never
 *  replayed), next Flash model on quota/timeout. Throws a SHORT technical reason ("429 quota …", "timeout", "cut off
 *  (MAX_TOKENS)", "blocked by Gemini safety", "JSON parse error") so the creator can see what happened. */
export async function geminiJSON(system: string, prompt: string, opts: { maxTokens?: number; timeoutMs?: number } = {}): Promise<any> {
  const why: string[] = []; let last = "no Gemini model available";
  for (const model of TEXT_FALLBACKS) {
    if ((coolUntil.get(model) || 0) > Date.now()) { last = `429 quota (${model} cooling down)`; why.push(last); continue; }
    try {
      await pace();
      const j = await generate(model, {
        systemInstruction: system ? { parts: [{ text: system }] } : undefined,
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: opts.maxTokens ?? 16384, responseMimeType: "application/json" },
        // a policy reviewer must be able to READ news about crime or conflict; only clearly harmful content is withheld
        safetySettings: ["HARM_CATEGORY_HARASSMENT", "HARM_CATEGORY_HATE_SPEECH", "HARM_CATEGORY_SEXUALLY_EXPLICIT", "HARM_CATEGORY_DANGEROUS_CONTENT"].map((category) => ({ category, threshold: "BLOCK_ONLY_HIGH" })),
      }, opts.timeoutMs ?? 90000);
      const cand = j?.candidates?.[0], finish = String(cand?.finishReason || ""), block = String(j?.promptFeedback?.blockReason || "");
      const text = parts(j).map((p: any) => p.text || "").join("").trim();
      if (!text) { last = block || finish === "SAFETY" ? `blocked by Gemini safety (${block || finish}, ${model})` : `empty answer (${finish || "no text"}, ${model})`; why.push(last); continue; }
      try { return JSON.parse(text); } catch { /* try the outer object */ }
      const a = text.indexOf("{"), b = text.lastIndexOf("}");
      if (a >= 0 && b > a) { try { return JSON.parse(text.slice(a, b + 1)); } catch { /* fall through */ } }
      last = finish === "MAX_TOKENS" ? `answer cut off (MAX_TOKENS, ${model})` : `JSON parse error (${model}, ${text.length} chars)`; why.push(last);
    } catch (e: any) {
      if (e instanceof QuotaError) { last = `429 quota (${model}, retry in ${e.retryAfter}s)`; if (e.retryAfter > 20) coolUntil.set(model, Date.now() + Math.min(e.retryAfter, 3600) * 1000); why.push(last); continue; }
      if (e?.name === "AbortError") { last = `timeout (${model})`; why.push(last); continue; }
      if (/not found|is not supported|404/i.test(String(e?.message))) { last = `model not found (${model})`; why.push(last); continue; }
      last = `${String(e?.message || e).slice(0, 100)} (${model})`; why.push(last);
    }
  }
  throw new Error(why.length ? why.join(" · ") : last);
}

function pcmToWav(pcm: Buffer, rate = 24000, channels = 1, bits = 16): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8);
  h.write("fmt ", 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE((rate * channels * bits) / 8, 28); h.writeUInt16LE((channels * bits) / 8, 32);
  h.writeUInt16LE(bits, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

/** How to read the text: the language follows the script it is written in (English videos were read as "Amharic"). */
function readAs(text: string) {
  const l = text.replace(/[\s\d!-\/:-@[-`{-~]/g, "");
  const eth = l.length ? (l.match(/[\u1200-\u139f\u2d80-\u2ddf\uab00-\uab2f]/g) || []).length / l.length : 1;
  return eth > 0.5 ? "clear, natural Amharic (am-ET)" : "clear, natural English (or the language the text is written in), with a neutral international accent";
}

export async function geminiTTS(text: string, voice: string): Promise<Buffer> {
  const voiceName = voice ? voice.charAt(0).toUpperCase() + voice.slice(1).toLowerCase() : "Kore";
  const j = await generate(TTS_MODEL, {
    contents: [{ role: "user", parts: [{ text: `Read aloud in ${readAs(text)}, warm and energetic social-media tone:\n${text}` }] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
    },
  }, 240000);
  const p = parts(j).find((x: any) => x.inlineData?.data);
  if (!p) throw new Error("Gemini TTS ድምጽ አልመለሰም");
  const mime: string = p.inlineData.mimeType || "";
  const raw = Buffer.from(p.inlineData.data, "base64");
  if (/wav|mpeg|mp3/.test(mime)) return raw;
  const rate = Number(mime.match(/rate=(\d+)/)?.[1] || 24000);
  return pcmToWav(raw, rate);
}

/** Image call that works on every Gemini image model: some models reject imageConfig.aspectRatio
 *  ("Aspect ratio is not enabled for this model"), so retry once without it and ask for the format in the prompt.
 *  The studio canvas crops with object-cover, so a non-9:16 result still fills the frame. */
async function imageCall(inParts: any[], aspectRatio: string): Promise<Buffer> {
  const body = (withRatio: boolean) => ({
    contents: [{ role: "user", parts: withRatio ? inParts : [...inParts, { text: `Compose the image as a vertical ${aspectRatio} portrait frame (tall, for phone video).` }] }],
    generationConfig: withRatio ? { responseModalities: ["IMAGE"], imageConfig: { aspectRatio } } : { responseModalities: ["TEXT", "IMAGE"] },
  });
  let j: any;
  try { j = await generate(IMAGE_MODEL, body(true), 240000); }
  catch (e: any) {
    if (!/aspect.?ratio|image.?config/i.test(String(e?.message || ""))) throw e;
    j = await generate(IMAGE_MODEL, body(false), 240000);
  }
  const p = parts(j).find((x: any) => x.inlineData?.data);
  if (!p) throw new Error("Gemini ምስል አልመለሰም");
  return Buffer.from(p.inlineData.data, "base64");
}

export async function geminiImage(prompt: string, aspectRatio = "9:16"): Promise<Buffer> {
  return imageCall([{ text: prompt }], aspectRatio);
}

// Model ids change often: use GEMINI_VIDEO_MODEL to pin one; otherwise try the known Gemini API Veo ids in order.
const VIDEO_MODELS = process.env.GEMINI_VIDEO_MODEL
  ? [process.env.GEMINI_VIDEO_MODEL]
  : ["veo-3.1-fast-generate-preview", "veo-3.1-generate-preview", "veo-3.1-fast-generate-001", "veo-3.0-fast-generate-001"];
const cap = (v: string) => (v ? v.charAt(0).toUpperCase() + v.slice(1).toLowerCase() : "Kore");

/** Two-speaker dialogue TTS. lines: [{speaker:"A"|"B", text}] ; voices: {A:"kore",B:"charon"} */
export async function geminiDialogue(lines: { speaker: string; text: string }[], voices: Record<string, string>): Promise<Buffer> {
  const script = lines.map((l) => `${l.speaker}: ${l.text}`).join("\n");
  const j = await generate(TTS_MODEL, {
    contents: [{ role: "user", parts: [{ text: `TTS the following conversation between A and B in ${readAs(script)}, natural and lively:\n${script}` }] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: {
        multiSpeakerVoiceConfig: {
          speakerVoiceConfigs: Object.entries(voices).map(([speaker, v]) => ({ speaker, voiceConfig: { prebuiltVoiceConfig: { voiceName: cap(v) } } })),
        },
      },
    },
  }, 300000);
  const p = parts(j).find((x: any) => x.inlineData?.data);
  if (!p) throw new Error("Gemini dialogue ድምጽ አልመለሰም");
  const raw = Buffer.from(p.inlineData.data, "base64");
  const mime: string = p.inlineData.mimeType || "";
  if (/wav|mpeg|mp3/.test(mime)) return raw;
  return pcmToWav(raw, Number(mime.match(/rate=(\d+)/)?.[1] || 24000));
}

/** Speech-to-text / media understanding with an inline audio or video file. */
export async function geminiTranscribe(data: Buffer, mime: string, prompt: string): Promise<string> {
  const j = await generate(TEXT_MODEL, {
    contents: [{ role: "user", parts: [{ inlineData: { mimeType: mime, data: data.toString("base64") } }, { text: prompt }] }],
    generationConfig: { temperature: 0.2 },
  }, 300000);
  return parts(j).map((p: any) => p.text || "").join("");
}

/** Image-to-image edit (e.g. place presenter in a studio). */
export async function geminiImageEdit(prompt: string, img: Buffer, mime: string, aspectRatio = "9:16"): Promise<Buffer> {
  return imageCall([{ inlineData: { mimeType: mime, data: img.toString("base64") } }, { text: prompt }], aspectRatio);
}

/** Veo text/image-to-video (long-running operation, polled). */
export async function geminiVideo(prompt: string, img?: { data: Buffer; mime: string }): Promise<Buffer> {
  const c = conn();
  if (!c) throw new Error("Gemini API key አልተዘጋጀም");
  const instance: any = { prompt };
  if (img) instance.image = { bytesBase64Encoded: img.data.toString("base64"), mimeType: img.mime };
  let op: any = {};
  let lastErr = "";
  for (const model of VIDEO_MODELS) {
    const r = await fetch(`${c.base}/v1beta/models/${model}:predictLongRunning`, {
      method: "POST", headers: { "content-type": "application/json", ...c.headers },
      body: JSON.stringify({ instances: [instance], parameters: { aspectRatio: "9:16" } }),
    });
    op = await r.json().catch(() => ({}));
    if (r.ok) { lastErr = ""; break; }
    lastErr = op?.error?.message || `Veo HTTP ${r.status}`;
    if (!/not found|not supported|no longer available/i.test(lastErr)) break; // real error (quota, key…): stop
  }
  if (lastErr) throw new Error(lastErr);
  const t0 = Date.now();
  while (!op.done) {
    if (Date.now() - t0 > 6 * 60 * 1000) throw new Error("Veo timeout");
    await new Promise((s) => setTimeout(s, 8000));
    const g = await fetch(`${c.base}/v1beta/${op.name}`, { headers: c.headers });
    op = await g.json();
  }
  if (op.error) throw new Error(op.error.message || "Veo error");
  const uri: string = op.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
  if (!uri) throw new Error("Veo ቪዲዮ አልመለሰም");
  const dl = uri.replace("https://generativelanguage.googleapis.com", c.base);
  const v = await fetch(dl, { headers: c.headers, redirect: "follow" });
  if (!v.ok) throw new Error(`Veo download HTTP ${v.status}`);
  return Buffer.from(await v.arrayBuffer());
}

/** Describe an image (evidence photo) with Gemini vision. */
export async function geminiVision(data: Buffer, mime: string, system: string, prompt: string): Promise<string> {
  const j = await generate(TEXT_MODEL, {
    systemInstruction: system ? { parts: [{ text: system }] } : undefined,
    contents: [{ role: "user", parts: [{ inlineData: { mimeType: mime, data: data.toString("base64") } }, { text: prompt }] }],
    generationConfig: { temperature: 0.2 },
  }, 120000);
  return parts(j).map((p: any) => p.text || "").join("");
}

export const NO_AI_MESSAGE =
  "AI አልተዘጋጀም — በ .env ፋይል ውስጥ GEMINI_API_KEY ያስገቡና ሰርቨሩን እንደገና ያስጀምሩ (ናሙና፦ .env.example)።";

/** Music with Lyria: "clip" model = 30 s, full model = complete song. Returns audio plus generated lyrics. */
export async function geminiMusic(prompt: string, full = false): Promise<{ audio: Buffer; mime: string; lyrics: string }> {
  const model = full ? (process.env.GEMINI_MUSIC_FULL_MODEL || "lyria-3.5") : (process.env.GEMINI_MUSIC_CLIP_MODEL || "lyria-3-clip-preview");
  const j = await generate(model, { contents: [{ role: "user", parts: [{ text: prompt }] }] }, 280000);
  const ps = parts(j);
  const a = ps.find((p: any) => p.inlineData?.data);
  if (!a) throw new Error("ሙዚቃ አልተፈጠረም — ሞዴሉ ድምጽ አልመለሰም");
  return { audio: Buffer.from(a.inlineData.data, "base64"), mime: a.inlineData.mimeType || "audio/mpeg", lyrics: ps.filter((p: any) => p.text).map((p: any) => p.text).join("\n").trim() };
}
