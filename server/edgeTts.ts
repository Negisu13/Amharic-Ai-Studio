// Free neural voices from Microsoft Edge "Read aloud" (no API key, no quota billing).
// Amharic: am-ET-MekdesNeural (female) / am-ET-AmehaNeural (male). English text gets an English voice.
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";

const FEMALE_GEMINI = new Set(["kore", "aoede", "leda", "zephyr", "callirrhoe", "autonoe", "despina", "erinome", "laomedeia", "achernar", "gacrux", "pulcherrima", "sulafat", "vindemiatrix"]);

export const EDGE_VOICES = {
  am: { f: "am-ET-MekdesNeural", m: "am-ET-AmehaNeural" },
  en: { f: "en-US-AvaNeural", m: "en-US-AndrewNeural" },
};

const ETH = /[ሀ-᎟ⶀ-⷟꬀-꬯]/g;
function isAmharic(text: string) {
  const l = text.replace(/[\s\d!-/:-@[-`{-~]/g, "");
  return !l.length || (l.match(ETH) || []).length / l.length > 0.5;
}

/** Pick the Edge voice: an explicit Edge id ("am-ET-…Neural") wins; "mekdes"/"ameha"/Gemini names map by gender. */
export function edgeVoiceFor(voice: string, text: string): string {
  const v = String(voice || "").trim();
  if (/Neural$/i.test(v)) return v;
  const male = /ameha|male|^m$|andrew|guy/i.test(v) || (!!v && !FEMALE_GEMINI.has(v.toLowerCase()) && !/mekdes|female|^f$|ava|jenny/i.test(v));
  const lang = isAmharic(text) ? EDGE_VOICES.am : EDGE_VOICES.en;
  return male ? lang.m : lang.f;
}

/** Split long text at sentence ends so each request stays small (Edge drops very long inputs). */
function chunks(text: string, max = 1200): string[] {
  const parts = text.split(/(?<=[።!?፧.\n])\s+/);
  const out: string[] = []; let cur = "";
  for (const p of parts) {
    if ((cur + " " + p).length > max && cur) { out.push(cur); cur = p; } else cur = cur ? `${cur} ${p}` : p;
  }
  if (cur.trim()) out.push(cur);
  return out.flatMap((c) => (c.length <= max ? [c] : c.match(new RegExp(`.{1,${max}}(\\s|$)`, "g")) || [c]));
}

const xmlEscape = (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c]!));

/** Newsroom pacing: a real pause after every sentence (።?!) and a short breath at ፣ ፤ — not a rushed, run-on read. */
function withPauses(text: string): string {
  return xmlEscape(text)
    .replace(/([።?!፧])\s*/g, '$1<break time="420ms"/> ')
    .replace(/([፤;])\s*/g, '$1<break time="280ms"/> ')
    .replace(/([፣,])\s*/g, '$1<break time="170ms"/> ')
    .replace(/\n+/g, '<break time="420ms"/> ');
}

type Spoken = { audio: Buffer; words: string[] | null };
async function once(text: string, voice: string, timeoutMs = 45000, pauses = true, rate = "-6%"): Promise<Spoken> {
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3, { wordBoundaryEnabled: true });
    // calm, authoritative anchor delivery: a touch slower than default, steady pitch.
    // A closing pause after the last word stops the final syllables being clipped.
    const body = (pauses ? withPauses(text) : xmlEscape(text)) + '<break time="600ms"/>';
    const { audioStream, metadataStream } = tts.toStream(body, { rate, pitch: "-2Hz" });
    const words: string[] = [];
    metadataStream?.on("data", (b: Buffer) => {
      try {
        for (const m of JSON.parse(b.toString())?.Metadata || []) {
          const w = m?.Data?.text?.Text; if (m?.Type === "WordBoundary" && w) words.push(String(w));
        }
      } catch { /* ignore malformed metadata */ }
    });
    const audio = await new Promise<Buffer>((resolve, reject) => {
      const bufs: Buffer[] = [];
      const timer = setTimeout(() => reject(new Error("Edge TTS timeout")), timeoutMs);
      audioStream.on("data", (b: Buffer) => bufs.push(b));
      audioStream.on("end", () => { clearTimeout(timer); const all = Buffer.concat(bufs); all.length > 512 ? resolve(all) : reject(new Error("Edge TTS returned no audio")); });
      audioStream.on("error", (e: any) => { clearTimeout(timer); reject(e); });
    });
    return { audio, words: words.length ? words : null };
  } finally { try { tts.close(); } catch { /* ignore */ } }
}

const norm = (w: string) => w.replace(/[^A-Za-z0-9\u1200-\u135F\u1369-\u137C\u2D80-\u2DDF\uAB00-\uAB2F]/g, "").toLowerCase();
/** Words of `text` that the voice did NOT reach (null = everything was spoken, or no word metadata to judge by). */
export function missingTail(text: string, spoken: string[] | null): string | null {
  if (!spoken || !spoken.length) return null;
  const want = text.split(/\s+/).filter((w) => norm(w));
  const got = spoken.map(norm).filter(Boolean);
  // walk the script in order, matching the spoken words; whatever is left after the last match was skipped
  let j = 0, lastHit = -1;
  for (let i = 0; i < want.length && j < got.length; i++) {
    const w = norm(want[i]);
    const k = got.indexOf(w, j);
    if (k >= 0 && k - j < 6) { lastHit = i; j = k + 1; }
  }
  const rest = want.slice(lastHit + 1);
  // only trust it when the metadata clearly followed the script (most words matched, fewer words came back):
  // otherwise a different word-splitting would make us read the ending twice
  if (lastHit + 1 < want.length * 0.4 || got.length >= want.length) return null;
  return rest.length >= 2 ? rest.join(" ") : null; // one trailing word can be a metadata quirk
}

/** Free TTS -> MP3 buffer. Retries each chunk once, and re-reads any words the voice skipped at the end. */
/** `rate`: Edge speaking rate (default "-6%"; Full Mode asks for a calmer "-11%"). */
export async function edgeTTS(text: string, voice: string, rate = "-6%"): Promise<Buffer> {
  const v = edgeVoiceFor(voice, text);
  const out: Buffer[] = [];
  for (const c of chunks(String(text || "").trim())) {
    let r: Spoken;
    try { r = await once(c, v, 45000, true, rate); }
    catch { await new Promise((res) => setTimeout(res, 800)); r = await once(c, v, 45000, false, rate); } // retry without SSML pauses
    out.push(r.audio);
    // safety net: Edge sometimes stops before the last sentence (e.g. the sign-off) — read the missing words on their own
    const tail = missingTail(c, r.words);
    if (tail) {
      console.warn("edge tts: re-reading skipped tail:", tail.slice(0, 80));
      try { out.push((await once(tail, v, 45000, true, rate)).audio); } catch { try { out.push((await once(tail, v, 45000, false, rate)).audio); } catch { /* keep what we have */ } }
    }
  }
  if (!out.length) throw new Error("ድምጽ የሚነበብ ጽሑፍ የለም");
  return Buffer.concat(out); // MP3 frames concatenate cleanly
}
