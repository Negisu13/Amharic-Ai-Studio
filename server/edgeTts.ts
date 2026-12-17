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

async function once(text: string, voice: string, timeoutMs = 45000, pauses = true): Promise<Buffer> {
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
    // calm, authoritative anchor delivery: a touch slower than default, steady pitch
    const { audioStream } = tts.toStream(pauses ? withPauses(text) : xmlEscape(text), { rate: "-6%", pitch: "-2Hz" });
    return await new Promise<Buffer>((resolve, reject) => {
      const bufs: Buffer[] = [];
      const timer = setTimeout(() => reject(new Error("Edge TTS timeout")), timeoutMs);
      audioStream.on("data", (b: Buffer) => bufs.push(b));
      audioStream.on("end", () => { clearTimeout(timer); const all = Buffer.concat(bufs); all.length > 512 ? resolve(all) : reject(new Error("Edge TTS returned no audio")); });
      audioStream.on("error", (e: any) => { clearTimeout(timer); reject(e); });
    });
  } finally { try { tts.close(); } catch { /* ignore */ } }
}

/** Free TTS -> MP3 buffer. Retries each chunk once. */
export async function edgeTTS(text: string, voice: string): Promise<Buffer> {
  const v = edgeVoiceFor(voice, text);
  const out: Buffer[] = [];
  for (const c of chunks(String(text || "").trim())) {
    try { out.push(await once(c, v)); }
    catch { await new Promise((r) => setTimeout(r, 800)); out.push(await once(c, v, 45000, false)); } // retry without SSML pauses
  }
  if (!out.length) throw new Error("ድምጽ የሚነበብ ጽሑፍ የለም");
  return Buffer.concat(out); // MP3 frames concatenate cleanly
}
