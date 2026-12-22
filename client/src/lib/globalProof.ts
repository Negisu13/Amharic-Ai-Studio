// Editorial Proof & Source Archive — built 100% in the browser (no server storage, no server memory).
// One document model → rich HTML (paste into Google Docs), plain text (fallback) and a real Word .docx
// (opens natively in Google Docs / Drive, Word and Android viewers).

export type ProofSource = { name: string; tier: string; title?: string; url: string; publishedAt?: string; ingestedAt?: string; excerpt?: string; excerptKind?: string };
export type PackProof = {
  storyId?: number; writtenAt?: string; status: "full-article" | "summary-only";
  primary: ProofSource; corroborating: ProofSource[]; verifiedBy?: number;
};
export type ProofInput = {
  headline: string; banner: string; anchor: string; voice: string; durationSec: number;
  script: string; postTemplate: string; exportedAt: Date; exported?: boolean; proof?: PackProof | null; brand: string;
};

const TIER: Record<string, string> = { official: "Official", wire: "Wire", major: "Major Media", leader: "Leader" };
export const tierLabel = (t?: string) => TIER[String(t || "").toLowerCase()] || (t ? t[0].toUpperCase() + t.slice(1) : "—");
export const statusLabel = (p?: PackProof | null) =>
  !p ? "Not linked to a newsroom source (custom topic / own script) — verify independently"
    : p.status === "full-article" ? "Full article verified" : "Summary-only source — verify details before publishing";

const pad = (n: number) => String(n).padStart(2, "0");
export function stamp(iso?: string | Date | null) {
  if (!iso) return "—";
  const d = iso instanceof Date ? iso : new Date(iso); if (isNaN(+d)) return "—";
  const off = -d.getTimezoneOffset(), sign = off >= 0 ? "+" : "-", oh = pad(Math.floor(Math.abs(off) / 60)), om = pad(Math.abs(off) % 60);
  let tz = ""; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { /* old browser */ }
  const local = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} (UTC${sign}${oh}:${om}${tz ? ` ${tz}` : ""})`;
  return `${local} · ${d.toISOString().slice(0, 19).replace("T", " ")} UTC`;
}
const dur = (s: number) => (s > 0 ? `${Math.floor(s / 60)}:${pad(Math.round(s % 60))} (${Math.round(s)} s)` : "—");
const slug = (t: string) => (t || "story").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").split("-").slice(0, 6).join("-") || "story";
export function proofFilename(inp: ProofInput) {
  const d = inp.exportedAt;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${slug(inp.headline || inp.banner)}_MizanMedia_Proof.docx`;
}

// ---------------------------------------------------------------- document model
type Run = { t: string; b?: boolean; i?: boolean; link?: string; color?: string };
type Block = { k: "title" | "h2" | "h3" | "p" | "li" | "hr"; runs: Run[] };
const TITLE = "MIZAN MEDIA GLOBAL — EDITORIAL PROOF & SOURCE ARCHIVE";
const isUrl = (v: string) => /^https?:\/\//.test(v || "");

function model(inp: ProofInput): Block[] {
  const p = inp.proof || null, out: Block[] = [];
  const P = (...runs: Run[]) => out.push({ k: "p", runs });
  const kv = (k: string, v: string) => P({ t: `${k}: `, b: true }, isUrl(v) ? { t: v, link: v } : { t: v || "—" });
  const note = (t: string) => P({ t, i: true, color: "555555" });
  const paras = (t: string) => { const xs = String(t || "").split(/\n{2,}|\n|\s•\s/).map((x) => x.trim()).filter(Boolean); if (!xs.length) note("(no text)"); xs.forEach((x) => P({ t: x })); };
  out.push({ k: "title", runs: [{ t: TITLE }] });
  note(`${inp.brand} · Fact-checking record and source lineage for one broadcast.`);
  out.push({ k: "h2", runs: [{ t: "1. Broadcast Metadata" }] });
  kv("Headline", inp.headline); kv("Breaking Banner", inp.banner); kv("Anchor", inp.anchor); kv("Voice", inp.voice);
  kv("Video Duration", dur(inp.durationSec)); kv(inp.exported === false ? "Saved At (before export)" : "Exported At", stamp(inp.exportedAt));
  kv("Grounding Status", statusLabel(p));
  if (p?.writtenAt) kv("Script Written At", stamp(p.writtenAt));
  if (p?.verifiedBy) kv("Independent Outlets", `Verified by ${p.verifiedBy} source${p.verifiedBy === 1 ? "" : "s"}`);
  if (p?.storyId) kv("Newsroom Story ID", String(p.storyId));
  out.push({ k: "h2", runs: [{ t: "2. Final Broadcast Script" }] });
  note("Word-for-word as voiced in the video."); paras(inp.script);
  out.push({ k: "h3", runs: [{ t: "Post Template" }] }); paras(inp.postTemplate || "—");
  out.push({ k: "h2", runs: [{ t: "3. Verified Sources & Lineage" }] });
  if (p) {
    out.push({ k: "h3", runs: [{ t: "Primary Source" }] });
    kv("Source", p.primary.name); kv("Tier", tierLabel(p.primary.tier)); if (p.primary.title) kv("Headline", p.primary.title);
    kv("Original Source URL", p.primary.url); kv("Published", stamp(p.primary.publishedAt)); kv("Ingested", stamp(p.primary.ingestedAt));
    if (p.corroborating.length) {
      out.push({ k: "h3", runs: [{ t: `Corroborating Sources (${p.corroborating.length})` }] });
      p.corroborating.forEach((c, n) => {
        out.push({ k: "li", runs: [{ t: `${n + 1}. ${c.name}`, b: true }, { t: ` — ${tierLabel(c.tier)}${c.title ? ` — ${c.title}` : ""}` }] });
        out.push({ k: "li", runs: [{ t: "URL: ", b: true }, { t: c.url, link: c.url }] });
        out.push({ k: "li", runs: [{ t: "Published: ", b: true }, { t: stamp(c.publishedAt) }] });
      });
    } else note("No other outlet had reported this story when the script was written.");
  } else note("This script was not written from a newsroom story (custom topic or own script), so there is no stored source lineage. Verify every fact independently before publishing.");
  out.push({ k: "h2", runs: [{ t: "4. Archived Source Text Snapshot" }] });
  if (p) {
    note("The exact text retrieved from the source(s) and given to the writer, preserved for future fact-checking or dispute resolution.");
    for (const s of [p.primary, ...p.corroborating]) { out.push({ k: "h3", runs: [{ t: `${s.name} — ${s.excerptKind || "text"}` }] }); paras(s.excerpt || ""); }
  } else note("No source text was used.");
  out.push({ k: "hr", runs: [] });
  note(`Generated by ${inp.brand} studio on ${stamp(inp.exportedAt)}. Source URLs point to the original publishers.`);
  return out;
}

// ---------------------------------------------------------------- renderers
const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function toHtml(blocks: Block[]) {
  const run = (r: Run) => { let s = esc(r.t); if (r.link) s = `<a href="${esc(r.link)}">${s}</a>`; if (r.b) s = `<b>${s}</b>`; if (r.i) s = `<i>${s}</i>`; if (r.color) s = `<span style="color:#${r.color}">${s}</span>`; return s; };
  const body = blocks.map((b) => {
    const inner = b.runs.map(run).join("");
    if (b.k === "title") return `<h1 style="font-size:20pt;color:#0B1F3A;margin:0 0 6px">${inner}</h1>`;
    if (b.k === "h2") return `<h2 style="font-size:14pt;color:#0B1F3A;border-bottom:2px solid #E0B53A;padding-bottom:3px;margin:22px 0 8px">${inner}</h2>`;
    if (b.k === "h3") return `<h3 style="font-size:12pt;color:#C8102E;margin:14px 0 6px">${inner}</h3>`;
    if (b.k === "li") return `<p style="margin:0 0 3px 18px">${inner}</p>`;
    if (b.k === "hr") return "<hr>";
    return `<p style="margin:0 0 6px">${inner}</p>`;
  }).join("\n");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(TITLE)}</title></head><body style="font-family:Arial,Helvetica,sans-serif;font-size:11pt;line-height:1.4;color:#111">${body}</body></html>`;
}
function toText(blocks: Block[]) {
  return blocks.map((b) => {
    const s = b.runs.map((r) => r.t).join("");
    if (b.k === "title") return `${s}\n${"=".repeat(s.length)}`;
    if (b.k === "h2") return `\n${s.toUpperCase()}`;
    if (b.k === "h3") return `\n${s}:`;
    if (b.k === "li") return `   ${s}`;
    if (b.k === "hr") return "\n----------------------------------------";
    return s;
  }).join("\n");
}

export function buildProof(inp: ProofInput): { html: string; text: string; docx: Blob } {
  const blocks = model(inp);
  return { html: toHtml(blocks), text: toText(blocks), docx: toDocx(blocks) };
}

// ---------------------------------------------------------------- .docx (WordprocessingML in a stored ZIP)
const xesc = (s: string) => String(s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function toDocx(blocks: Block[]): Blob {
  const links: string[] = [];
  const rPr = (r: Run, link = false) => {
    const p = [link ? '<w:rStyle w:val="Hyperlink"/>' : "", r.b ? "<w:b/>" : "", r.i ? "<w:i/>" : "", !link && r.color ? `<w:color w:val="${r.color}"/>` : ""].join("");
    return p ? `<w:rPr>${p}</w:rPr>` : "";
  };
  const wr = (r: Run) => {
    const t = `<w:r>${rPr(r, !!r.link)}<w:t xml:space="preserve">${xesc(r.t)}</w:t></w:r>`;
    if (!r.link) return t;
    links.push(r.link); return `<w:hyperlink r:id="rIdL${links.length}" w:history="1">${t}</w:hyperlink>`;
  };
  const STYLE: Record<string, string> = { title: "Title", h2: "Heading1", h3: "Heading2" };
  const body = blocks.map((b) => {
    if (b.k === "hr") return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr></w:pPr></w:p>';
    const pPr = STYLE[b.k] ? `<w:pPr><w:pStyle w:val="${STYLE[b.k]}"/></w:pPr>` : b.k === "li" ? '<w:pPr><w:spacing w:after="40"/><w:ind w:left="360"/></w:pPr>' : "";
    return `<w:p>${pPr}${b.runs.map(wr).join("")}</w:p>`;
  }).join("");
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">`
    + `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="100" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
    + `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="120"/></w:pPr><w:rPr><w:b/><w:color w:val="0B1F3A"/><w:sz w:val="36"/></w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="12" w:space="2" w:color="E0B53A"/></w:pBdr><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="0B1F3A"/><w:sz w:val="28"/></w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:color w:val="C8102E"/><w:sz w:val="24"/></w:rPr></w:style>`
    + `<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="1155CC"/><w:u w:val="single"/></w:rPr></w:style>`
    + `</w:styles>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${links.map((u, i) => `<Relationship Id="rIdL${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xesc(u)}" TargetMode="External"/>`).join("")}</Relationships>`;
  const files: [string, string][] = [
    ["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
    ["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`],
    ["docProps/core.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xesc(TITLE)}</dc:title><dc:creator>Mizan Media Global</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`],
    ["word/document.xml", doc],
    ["word/styles.xml", styles],
    ["word/_rels/document.xml.rels", rels],
  ];
  return new Blob([zipStore(files)], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}

// minimal ZIP writer (stored, no compression) — enough for a valid .docx
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export function zipStore(files: [string, string][]): Uint8Array {
  const enc = new TextEncoder(), parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  const d = new Date(), dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const [name, content] of files) {
    const nb = enc.encode(name), data = enc.encode(content), crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true); lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
    lh.setUint16(26, nb.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), nb, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
    ch.setUint16(28, nb.length, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), nb);
    offset += 30 + nb.length + data.length;
  }
  const cdSize = central.reduce((n, a) => n + a.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)], out = new Uint8Array(all.reduce((n, a) => n + a.length, 0));
  let p = 0; for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}

/** Copy rich HTML + plain text (Google Docs keeps headings, bold and links). Falls back to a selection copy, then plain text. */
export async function copyProof(html: string, text: string): Promise<boolean> {
  const body = html.replace(/^[\s\S]*<body[^>]*>/i, "").replace(/<\/body>[\s\S]*$/i, "");
  try {
    const CI = (window as any).ClipboardItem;
    if (CI && navigator.clipboard?.write) {
      await navigator.clipboard.write([new CI({ "text/html": new Blob([body], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]);
      return true;
    }
  } catch { /* try the next way */ }
  try {
    const div = document.createElement("div");
    div.contentEditable = "true"; div.innerHTML = body;
    Object.assign(div.style, { position: "fixed", left: "-99999px", top: "0", opacity: "0" });
    document.body.appendChild(div);
    const range = document.createRange(); range.selectNodeContents(div);
    const sel = window.getSelection(); sel?.removeAllRanges(); sel?.addRange(range);
    const ok = document.execCommand("copy"); sel?.removeAllRanges(); div.remove();
    if (ok) return true;
  } catch { /* plain text next */ }
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

/** Save the real .docx (opens natively in Google Docs after upload to Drive, in Word and on Android). */
export function downloadProof(docx: Blob, filename: string) {
  const url = URL.createObjectURL(docx);
  const a = document.createElement("a"); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
