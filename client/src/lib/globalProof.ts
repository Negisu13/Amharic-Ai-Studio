// Editorial Proof & Source Archive — built 100% in the browser (no server storage, no server memory).
// Produces: rich HTML (pastes into Google Docs with headings, bold labels and live links), a plain-text
// fallback, and a Google-Docs-compatible .doc (HTML-backed Word file) for upload to Google Drive.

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

const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const pad = (n: number) => String(n).padStart(2, "0");
export function stamp(iso?: string | Date | null) {
  if (!iso) return "—";
  const d = iso instanceof Date ? iso : new Date(iso); if (isNaN(+d)) return "—";
  const off = -d.getTimezoneOffset(), sign = off >= 0 ? "+" : "-", oh = pad(Math.floor(Math.abs(off) / 60)), om = pad(Math.abs(off) % 60);
  let tz = ""; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { /* old browser */ }
  const local = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} (UTC${sign}${oh}:${om}${tz ? ` ${tz}` : ""})`;
  const utc = `${d.toISOString().slice(0, 19).replace("T", " ")} UTC`;
  return `${local} · ${utc}`;
}
const dur = (s: number) => (s > 0 ? `${Math.floor(s / 60)}:${pad(Math.round(s % 60))} (${Math.round(s)} s)` : "—");
const slug = (t: string) => (t || "story").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").split("-").slice(0, 6).join("-") || "story";

export function proofFilename(inp: ProofInput) {
  const d = inp.exportedAt;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${slug(inp.headline || inp.banner)}_MizanMedia_Proof.doc`;
}

const TITLE = "MIZAN MEDIA GLOBAL — EDITORIAL PROOF & SOURCE ARCHIVE";

export function buildProof(inp: ProofInput): { html: string; text: string } {
  const p = inp.proof || null;
  const meta: [string, string][] = [
    ["Headline", inp.headline || "—"], ["Breaking Banner", inp.banner || "—"],
    ["Anchor", inp.anchor || "—"], ["Voice", inp.voice || "—"],
    ["Video Duration", dur(inp.durationSec)], [inp.exported === false ? "Saved At (before export)" : "Exported At", stamp(inp.exportedAt)],
    ["Grounding Status", statusLabel(p)],
    ...(p?.writtenAt ? [["Script Written At", stamp(p.writtenAt)] as [string, string]] : []),
    ...(p?.verifiedBy ? [["Independent Outlets", `Verified by ${p.verifiedBy} source${p.verifiedBy === 1 ? "" : "s"}`] as [string, string]] : []),
    ...(p?.storyId ? [["Newsroom Story ID", String(p.storyId)] as [string, string]] : []),
  ];
  const srcRows = (s: ProofSource, primary: boolean): [string, string, boolean?][] => [
    ["Source", s.name], ["Tier", tierLabel(s.tier)], ...(s.title ? [["Headline", s.title] as [string, string]] : []),
    ["Original Source URL", s.url, true], ["Published", stamp(s.publishedAt)], ...(primary ? [["Ingested", stamp(s.ingestedAt)] as [string, string]] : []),
  ];
  const paras = (t: string) => esc(t || "").split(/\n{2,}|(?<=[.!?])\s{2,}|\s•\s/).map((x) => x.trim()).filter(Boolean).map((x) => `<p style="margin:0 0 8px">${x.replace(/\n/g, "<br>")}</p>`).join("") || "<p><i>(no text)</i></p>";

  // ---------- rich HTML (Google Docs / Word)
  const h: string[] = [];
  const H1 = (t: string) => `<h1 style="font-size:20pt;color:#0B1F3A;margin:0 0 6px">${esc(t)}</h1>`;
  const H2 = (t: string) => `<h2 style="font-size:14pt;color:#0B1F3A;border-bottom:2px solid #E0B53A;padding-bottom:3px;margin:22px 0 8px">${esc(t)}</h2>`;
  const H3 = (t: string) => `<h3 style="font-size:12pt;color:#C8102E;margin:14px 0 6px">${esc(t)}</h3>`;
  const row = ([k, v, link]: [string, string, boolean?]) => `<p style="margin:0 0 4px"><b>${esc(k)}:</b> ${link && /^https?:\/\//.test(v) ? `<a href="${esc(v)}">${esc(v)}</a>` : esc(v)}</p>`;
  h.push(H1(TITLE), `<p style="color:#555;margin:0 0 4px">${esc(inp.brand)} · Fact-checking record and source lineage for one broadcast.</p>`);
  h.push(H2("1. Broadcast Metadata"), ...meta.map((m) => row(m)));
  h.push(H2("2. Final Broadcast Script"), `<p style="color:#555;margin:0 0 6px"><i>Word-for-word as voiced in the video.</i></p>`, paras(inp.script));
  h.push(H3("Post Template"), `<p style="margin:0">${esc(inp.postTemplate || "—").replace(/\n/g, "<br>")}</p>`);
  h.push(H2("3. Verified Sources & Lineage"));
  if (p) {
    h.push(H3("Primary Source"), ...srcRows(p.primary, true).map(row));
    if (p.corroborating.length) {
      h.push(H3(`Corroborating Sources (${p.corroborating.length})`), "<ol>");
      for (const c of p.corroborating) h.push(`<li style="margin:0 0 8px"><b>${esc(c.name)}</b> — ${esc(tierLabel(c.tier))}${c.title ? `<br>${esc(c.title)}` : ""}<br><a href="${esc(c.url)}">${esc(c.url)}</a><br>Published: ${esc(stamp(c.publishedAt))}</li>`);
      h.push("</ol>");
    } else h.push(`<p><i>No other outlet had reported this story when the script was written.</i></p>`);
  } else h.push(`<p><i>This script was not written from a newsroom story (custom topic or own script), so there is no stored source lineage. Verify every fact independently before publishing.</i></p>`);
  h.push(H2("4. Archived Source Text Snapshot"));
  if (p) {
    h.push(`<p style="color:#555;margin:0 0 6px"><i>The exact text retrieved from the source(s) and given to the writer, preserved for future fact-checking or dispute resolution.</i></p>`);
    h.push(H3(`${p.primary.name} — ${p.primary.excerptKind || "text"}`), paras(p.primary.excerpt || ""));
    for (const c of p.corroborating) h.push(H3(`${c.name} — ${c.excerptKind || "text"}`), paras(c.excerpt || ""));
  } else h.push(`<p><i>No source text was used.</i></p>`);
  h.push(`<hr><p style="color:#777;font-size:9pt">Generated by ${esc(inp.brand)} studio on ${esc(stamp(inp.exportedAt))}. Source URLs point to the original publishers.</p>`);
  const body = h.join("\n");
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(TITLE)}</title></head><body style="font-family:Arial,Helvetica,sans-serif;font-size:11pt;line-height:1.4;color:#111">${body}</body></html>`;

  // ---------- plain text fallback
  const t: string[] = [TITLE, "=".repeat(TITLE.length), "", "1. BROADCAST METADATA", ...meta.map(([k, v]) => `${k}: ${v}`), "",
    "2. FINAL BROADCAST SCRIPT", inp.script || "(no script)", "", "Post Template:", inp.postTemplate || "—", "", "3. VERIFIED SOURCES & LINEAGE"];
  if (p) {
    t.push("Primary Source:", ...srcRows(p.primary, true).map(([k, v]) => `  ${k}: ${v}`));
    if (p.corroborating.length) { t.push(`Corroborating Sources (${p.corroborating.length}):`); p.corroborating.forEach((c, i) => t.push(`  ${i + 1}. ${c.name} — ${tierLabel(c.tier)}`, ...(c.title ? [`     ${c.title}`] : []), `     ${c.url}`, `     Published: ${stamp(c.publishedAt)}`)); }
    else t.push("No other outlet had reported this story when the script was written.");
    t.push("", "4. ARCHIVED SOURCE TEXT SNAPSHOT", `--- ${p.primary.name} (${p.primary.excerptKind || "text"}) ---`, p.primary.excerpt || "(no text)");
    for (const c of p.corroborating) t.push("", `--- ${c.name} (${c.excerptKind || "text"}) ---`, c.excerpt || "(no text)");
  } else t.push("Not linked to a newsroom source — verify every fact independently.", "", "4. ARCHIVED SOURCE TEXT SNAPSHOT", "No source text was used.");
  return { html, text: t.join("\n") };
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

/** HTML-backed Word file: opens natively in Google Docs after upload to Drive (and in Word / LibreOffice). */
export function downloadProof(html: string, filename: string) {
  const doc = html.replace("<html>", `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">`);
  const blob = new Blob(["\ufeff", doc], { type: "application/msword" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
