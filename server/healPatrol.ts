// Mizan Heal Patrol — 24-hour policy watcher and second-release diff engine.
// Every 24 hours it reads the official Community Guidelines pages of TikTok, YouTube and Facebook (Meta), stores a
// versioned snapshot in PostgreSQL (platform, release_label, effective_date, content_hash, fetched_at) whenever the
// text changed, and computes a clean diff (ADDED / REMOVED / CHANGED sections) against the previous version — old
// versions are never deleted. Each change gets a bilingual (Amharic + English) digest: what changed, which Mizan Media
// rules/templates are affected, and proposed delta rules. One click ("promote") puts those delta rules into the live
// gate (complianceGate.ts) next to the existing hard blocks, which always stay active.
import type { Express, Request, Response } from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { dbPool, setPromotedLoader, CORE_RULES, type PromotedRule, type Platform } from "./complianceGate";
import { requireRole } from "./features";

type LlmJSON = (sys: string, prompt: string) => Promise<any>;
export const SOURCES: { platform: Platform; url: string; label: string }[] = [
  { platform: "TikTok", url: "https://www.tiktok.com/community-guidelines/en", label: "Community Guidelines — overview" },
  { platform: "TikTok", url: "https://www.tiktok.com/community-guidelines/en/integrity-authenticity", label: "Integrity and Authenticity" },
  { platform: "YouTube", url: "https://www.youtube.com/howyoutubeworks/policies/community-guidelines/", label: "Community Guidelines" },
  { platform: "YouTube", url: "https://support.google.com/youtube/answer/14328491?hl=en", label: "Disclosing altered or synthetic content" },
  { platform: "Facebook", url: "https://transparency.meta.com/policies/community-standards/", label: "Community Standards" },
  { platform: "Facebook", url: "https://transparency.meta.com/policies/community-standards/misinformation/", label: "Misinformation" },
];
const EVERY = 24 * 3600_000;

type Section = { key: string; heading: string; text: string; hash: string };
type Snapshot = { id: number; platform: Platform; url: string; release_label: string; effective_date: string; content_hash: string; sections: Section[]; words: number; fetched_at: string };
type DiffItem = { type: "ADDED" | "REMOVED" | "CHANGED"; section: string; before?: string; after?: string; added?: string[]; removed?: string[] };
type Proposed = { platform: Platform; name: string; description: string; severity: "FAIL" | "WARN"; keywords: string[] };
type Digest = { summary_am: string; summary_en: string; changes: { type: string; section: string; what_am: string; what_en: string }[]; affected: { target: string; why_am: string; why_en: string }[]; proposed_rules: Proposed[]; by: "ai" | "code" };
type Change = { id: number; platform: Platform; url: string; from_id: number | null; to_id: number; diff: DiffItem[]; digest: Digest; status: "pending" | "promoted" | "dismissed"; created_at: string; promoted_at: string | null; promoted_by: string | null };
type Check = { platform: Platform; url: string; at: string; status: "baseline" | "unchanged" | "changed" | "error" | "thin"; error?: string; snapshot_id?: number; change_id?: number };
type Run = { id: number; trigger: string; started_at: string; finished_at: string | null; checks: Check[] };

// ---------------- page → sections ----------------
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", mdash: "—", ndash: "–", hellip: "…" };
const decode = (s: string) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => (e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e.toLowerCase()] ?? m));
const plain = (h: string) => decode(h.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|li|div|tr|h\d)>/gi, "\n").replace(/<[^>]+>/g, " ")).replace(/[ \t\r\f\v]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec";
const DATE = `((?:${MONTHS})\\.?\\s+\\d{1,2},?\\s+\\d{4}|\\d{1,2}\\s+(?:${MONTHS})\\.?\\s+\\d{4}|(?:${MONTHS})\\s+\\d{4}|\\d{4}-\\d{2}-\\d{2})`;

export function parsePage(html: string): { sections: Section[]; words: number; release_label: string; effective_date: string } {
  const body = html.replace(/<(script|style|noscript|svg|template|iframe|head)\b[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(nav|footer|header)\b[\s\S]*?<\/\1>/gi, " ");
  const parts = body.split(/<h([1-4])\b[^>]*>([\s\S]*?)<\/h\1>/i);
  // parts: [pre, level, heading, after, level, heading, after, ...]
  const sections: Section[] = []; const seen = new Map<string, number>();
  const push = (heading: string, html2: string) => {
    const text = plain(html2).slice(0, 6000); const h = plain(heading).replace(/\s+/g, " ").slice(0, 160);
    if (!h && text.split(/\s+/).length < 25) return;
    if (text.split(/\s+/).filter(Boolean).length < 8) return;
    const base = (h || "(intro)").toLowerCase(); const n = (seen.get(base) || 0) + 1; seen.set(base, n);
    sections.push({ key: n > 1 ? `${base}#${n}` : base, heading: h || "(intro)", text, hash: sha(text.replace(/\s+/g, " ")) });
  };
  push("", parts[0] || "");
  for (let i = 1; i + 2 < parts.length; i += 3) push(parts[i + 1] || "", parts[i + 2] || "");
  const all = sections.map((s) => `${s.heading}\n${s.text}`).join("\n");
  const rel = all.match(new RegExp(`\\b(?:released|published|last updated|updated)\\s*(?:on|:)?\\s*${DATE}`, "i"));
  const eff = all.match(new RegExp(`\\beffective\\s*(?:on|from|as of|date|:)?\\s*${DATE}`, "i"));
  return { sections: sections.slice(0, 400), words: all.split(/\s+/).filter(Boolean).length, release_label: rel ? `Released ${rel[1]}` : "", effective_date: eff ? eff[1] : "" };
}
const sentences = (t: string) => t.split(/(?<=[.!?።])\s+|\n+/).map((x) => x.trim()).filter((x) => x.split(/\s+/).length >= 4);
export function diffSections(a: Section[], b: Section[]): DiffItem[] {
  const A = new Map(a.map((s) => [s.key, s])), B = new Map(b.map((s) => [s.key, s]));
  const out: DiffItem[] = [];
  for (const s of b) if (!A.has(s.key)) out.push({ type: "ADDED", section: s.heading, after: s.text.slice(0, 1200) });
  for (const s of a) if (!B.has(s.key)) out.push({ type: "REMOVED", section: s.heading, before: s.text.slice(0, 1200) });
  for (const s of b) { const o = A.get(s.key); if (o && o.hash !== s.hash) {
    const os = new Set(sentences(o.text)), ns = new Set(sentences(s.text));
    const added = Array.from(ns).filter((x) => !os.has(x)).slice(0, 8), removed = Array.from(os).filter((x) => !ns.has(x)).slice(0, 8);
    if (added.length || removed.length) out.push({ type: "CHANGED", section: s.heading, added: added.map((x) => x.slice(0, 400)), removed: removed.map((x) => x.slice(0, 400)) });
  } }
  return out;
}

// ---------------- storage (PostgreSQL, memory fallback for local runs) ----------------
let ready: Promise<boolean> | null = null;
async function pg() {
  const p = await dbPool(); if (!p) return null;
  if (!ready) ready = p.query(`
    CREATE TABLE IF NOT EXISTS policy_snapshots (id BIGSERIAL PRIMARY KEY, platform TEXT NOT NULL, url TEXT NOT NULL, release_label TEXT NOT NULL DEFAULT '', effective_date TEXT NOT NULL DEFAULT '',
      content_hash TEXT NOT NULL, sections JSONB NOT NULL, words INT NOT NULL DEFAULT 0, fetched_at TIMESTAMPTZ NOT NULL DEFAULT now());
    CREATE INDEX IF NOT EXISTS policy_snapshots_url ON policy_snapshots(url, id DESC);
    CREATE TABLE IF NOT EXISTS policy_changes (id BIGSERIAL PRIMARY KEY, platform TEXT NOT NULL, url TEXT NOT NULL, from_id BIGINT, to_id BIGINT NOT NULL, diff JSONB NOT NULL, digest JSONB NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', created_at TIMESTAMPTZ NOT NULL DEFAULT now(), promoted_at TIMESTAMPTZ, promoted_by TEXT);
    CREATE TABLE IF NOT EXISTS policy_rules (id BIGSERIAL PRIMARY KEY, change_id BIGINT, platform TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL, severity TEXT NOT NULL,
      keywords JSONB NOT NULL DEFAULT '[]'::jsonb, active BOOLEAN NOT NULL DEFAULT true, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS policy_runs (id BIGSERIAL PRIMARY KEY, trigger TEXT NOT NULL, started_at TIMESTAMPTZ NOT NULL DEFAULT now(), finished_at TIMESTAMPTZ, checks JSONB NOT NULL DEFAULT '[]'::jsonb);
  `).then(() => true).catch((e) => { console.error("[heal] tables:", e?.message || e); ready = null; return false; });
  return (await ready) ? p : null;
}
const mem = { snaps: [] as Snapshot[], changes: [] as Change[], rules: [] as (PromotedRule & { change_id: number; active: boolean })[], runs: [] as Run[] };
const iso = (v: any) => (v ? new Date(v).toISOString() : null);

async function latestSnap(url: string): Promise<Snapshot | null> {
  const p = await pg();
  if (p) { const r = (await p.query("SELECT * FROM policy_snapshots WHERE url=$1 ORDER BY id DESC LIMIT 1", [url])).rows[0]; return r ? { ...r, id: Number(r.id), fetched_at: iso(r.fetched_at) } : null; }
  return [...mem.snaps].reverse().find((s) => s.url === url) || null;
}
async function addSnap(s: Omit<Snapshot, "id" | "fetched_at">): Promise<number> {
  const p = await pg();
  if (p) return Number((await p.query("INSERT INTO policy_snapshots(platform,url,release_label,effective_date,content_hash,sections,words) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
    [s.platform, s.url, s.release_label, s.effective_date, s.content_hash, JSON.stringify(s.sections), s.words])).rows[0].id);
  const id = mem.snaps.length + 1; mem.snaps.push({ ...s, id, fetched_at: new Date().toISOString() }); return id;
}
async function addChange(c: Omit<Change, "id" | "created_at" | "status" | "promoted_at" | "promoted_by">): Promise<number> {
  const p = await pg();
  if (p) return Number((await p.query("INSERT INTO policy_changes(platform,url,from_id,to_id,diff,digest) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [c.platform, c.url, c.from_id, c.to_id, JSON.stringify(c.diff), JSON.stringify(c.digest)])).rows[0].id);
  const id = mem.changes.length + 1; mem.changes.push({ ...c, id, status: "pending", created_at: new Date().toISOString(), promoted_at: null, promoted_by: null }); return id;
}
async function listChanges(limit = 30): Promise<Change[]> {
  const p = await pg();
  if (p) return (await p.query("SELECT * FROM policy_changes ORDER BY id DESC LIMIT $1", [limit])).rows.map((r: any) => ({ ...r, id: Number(r.id), from_id: r.from_id ? Number(r.from_id) : null, to_id: Number(r.to_id), created_at: iso(r.created_at), promoted_at: iso(r.promoted_at) }));
  return [...mem.changes].reverse().slice(0, limit);
}
async function getChange(id: number): Promise<Change | null> { return (await listChanges(500)).find((c) => c.id === id) || null; }
async function setChangeStatus(id: number, status: Change["status"], by: string | null) {
  const p = await pg();
  if (p) { await p.query("UPDATE policy_changes SET status=$2, promoted_at=CASE WHEN $2='promoted' THEN now() ELSE promoted_at END, promoted_by=$3 WHERE id=$1", [id, status, by]); return; }
  const c = mem.changes.find((x) => x.id === id); if (c) { c.status = status; c.promoted_by = by; if (status === "promoted") c.promoted_at = new Date().toISOString(); }
}
async function addRules(changeId: number, rules: Proposed[]) {
  const p = await pg();
  for (const r of rules) {
    if (p) await p.query("INSERT INTO policy_rules(change_id,platform,name,description,severity,keywords) VALUES ($1,$2,$3,$4,$5,$6)", [changeId, r.platform, r.name, r.description, r.severity, JSON.stringify(r.keywords)]);
    else mem.rules.push({ ...r, id: 0, change_id: changeId, active: true });
  }
  if (!p) mem.rules.forEach((r, i) => (r.id = 100 + i + 1));
}
/** active promoted rules for the live gate: id = 100 + row id */
export async function activeRules(): Promise<PromotedRule[]> {
  const p = await pg();
  const rows = p ? (await p.query("SELECT * FROM policy_rules WHERE active ORDER BY id")).rows.map((r: any) => ({ ...r, id: 100 + Number(r.id) })) : mem.rules.filter((r) => r.active);
  return rows.map((r: any) => ({ id: Number(r.id), platform: r.platform, name: String(r.name), description: String(r.description), severity: r.severity === "FAIL" ? "FAIL" : "WARN", keywords: Array.isArray(r.keywords) ? r.keywords.map(String) : [] }));
}
async function startRun(trigger: string): Promise<number> {
  const p = await pg();
  if (p) return Number((await p.query("INSERT INTO policy_runs(trigger) VALUES ($1) RETURNING id", [trigger])).rows[0].id);
  const id = mem.runs.length + 1; mem.runs.push({ id, trigger, started_at: new Date().toISOString(), finished_at: null, checks: [] }); return id;
}
async function endRun(id: number, checks: Check[]) {
  const p = await pg();
  if (p) { await p.query("UPDATE policy_runs SET finished_at=now(), checks=$2 WHERE id=$1", [id, JSON.stringify(checks)]); return; }
  const r = mem.runs.find((x) => x.id === id); if (r) { r.finished_at = new Date().toISOString(); r.checks = checks; }
}
async function lastRun(): Promise<Run | null> {
  const p = await pg();
  if (p) { const r = (await p.query("SELECT * FROM policy_runs WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1")).rows[0]; return r ? { ...r, id: Number(r.id), started_at: iso(r.started_at), finished_at: iso(r.finished_at) } : null; }
  return [...mem.runs].reverse().find((r) => r.finished_at) || null;
}

// ---------------- fetching ----------------
async function fetchPage(src: { platform: Platform; url: string }): Promise<string> {
  const fx = !process.env.RAILWAY_PROJECT_ID && !process.env.RAILWAY_ENVIRONMENT_NAME && process.env.HEAL_FIXTURE_DIR; // local tests only
  if (fx) { const f = path.join(fx, `${src.platform}-${sha(src.url).slice(0, 8)}.html`); if (!fs.existsSync(f)) throw new Error("HTTP 404 (fixture)"); return fs.readFileSync(f, "utf8"); }
  // some sites (Meta) answer 400/403 to unusual clients: try a normal browser request first, then a plain one
  const UAS = ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (compatible; MizanHealPatrol/1.0; +https://mmizanmedia.com)", "curl/8.5.0"];
  let last = "";
  for (const ua of UAS) {
    try {
      const r = await fetch(src.url, { redirect: "follow", signal: AbortSignal.timeout(30_000), headers: ua.startsWith("Mozilla/5.0 (Windows")
        ? { "User-Agent": ua, Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "Accept-Language": "en-US,en;q=0.9", "Sec-Fetch-Dest": "document", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Site": "none", "Upgrade-Insecure-Requests": "1" }
        : { "User-Agent": ua, Accept: "text/html" } });
      if (r.ok) return (await r.text()).slice(0, 4_000_000);
      last = `HTTP ${r.status}`;
    } catch (e: any) { last = String(e?.message || e); }
  }
  throw new Error(last || "fetch failed");
}

// ---------------- digest ----------------
let LLM: LlmJSON | null = null;
const TARGETS = ["Amharic Page news script template (title / hook / body / CTA / caption)", "English Page news pack (title / hook / caption / CTA)", "Mizan Desk verification hand-off", "Prank Studio videos", "Music / lyrics videos", "English Auto-Pilot website briefs"];
function codeDigest(platform: Platform, diff: DiffItem[]): Digest {
  const n = (t: string) => diff.filter((d) => d.type === t).length;
  const changed = diff.filter((d) => d.type !== "REMOVED").slice(0, 5);
  return {
    summary_am: `${platform}፦ ${n("ADDED")} አዲስ፣ ${n("CHANGED")} የተቀየሩ፣ ${n("REMOVED")} የተወገዱ ክፍሎች።`, summary_en: `${platform}: ${n("ADDED")} added, ${n("CHANGED")} changed, ${n("REMOVED")} removed sections.`,
    changes: diff.slice(0, 20).map((d) => ({ type: d.type, section: d.section, what_am: d.type === "ADDED" ? "አዲስ ክፍል ተጨምሯል" : d.type === "REMOVED" ? "ክፍሉ ተወግዷል" : "ጽሑፉ ተቀይሯል", what_en: d.type === "ADDED" ? "new section" : d.type === "REMOVED" ? "section removed" : "wording changed" })),
    affected: [], by: "code",
    proposed_rules: changed.map((d) => ({ platform, name: `${platform} update: ${d.section}`.slice(0, 120), description: (d.after || (d.added || []).join(" ")).slice(0, 600), severity: "WARN" as const, keywords: [] })),
  };
}
async function makeDigest(platform: Platform, url: string, diff: DiffItem[]): Promise<Digest> {
  const base = codeDigest(platform, diff);
  if (!LLM) return base;
  const rules = CORE_RULES.map(([id, n, , p]) => `${id}. [${p}] ${n}`).join("\n");
  const d = JSON.stringify(diff.slice(0, 25)).slice(0, 14000);
  const prompt = `The official ${platform} policy page ${url} changed. Diff of sections (ADDED / REMOVED / CHANGED with added and removed sentences):
${d}
Mizan Media's live compliance rules:
${rules}
Mizan Media templates/modules: ${TARGETS.join("; ")}.
Write a concise digest for the editor, in Amharic AND English:
- "summary_am" / "summary_en": 1–3 sentences — what changed.
- "changes": up to 8 items {"type":"ADDED|REMOVED|CHANGED","section":"...","what_am":"...","what_en":"..."} (ignore navigation / cosmetic edits).
- "affected": which Mizan rules (by number) or templates/modules are affected and why: [{"target":"Rule 14" or a template name,"why_am":"...","why_en":"..."}].
- "proposed_rules": NEW checks to add to the gate, only for real policy changes (none for cosmetic edits): [{"name":"short rule name","description":"what content must or must not do, testable on a script/caption","severity":"FAIL|WARN","keywords":["exact words that signal a violation, optional"]}]. FAIL only when the platform removes such content.
Return JSON only: {"summary_am":"","summary_en":"","changes":[],"affected":[],"proposed_rules":[]}`;
  try {
    const o = await LLM("You summarise platform policy changes for a newsroom's compliance desk. JSON only.", prompt);
    const str = (v: any, n: number) => String(v ?? "").slice(0, n);
    return {
      summary_am: str(o?.summary_am, 800) || base.summary_am, summary_en: str(o?.summary_en, 800) || base.summary_en, by: "ai",
      changes: (Array.isArray(o?.changes) ? o.changes : []).slice(0, 12).map((c: any) => ({ type: str(c?.type, 10), section: str(c?.section, 160), what_am: str(c?.what_am, 400), what_en: str(c?.what_en, 400) })),
      affected: (Array.isArray(o?.affected) ? o.affected : []).slice(0, 12).map((c: any) => ({ target: str(c?.target, 120), why_am: str(c?.why_am, 400), why_en: str(c?.why_en, 400) })),
      proposed_rules: (Array.isArray(o?.proposed_rules) ? o.proposed_rules : []).slice(0, 8).map((r: any) => ({ platform, name: str(r?.name, 120), description: str(r?.description, 600),
        severity: String(r?.severity).toUpperCase() === "FAIL" ? "FAIL" : "WARN", keywords: (Array.isArray(r?.keywords) ? r.keywords : []).map((k: any) => str(k, 40)).filter((k: string) => k.length >= 3).slice(0, 10) })).filter((r: Proposed) => r.name && r.description),
    };
  } catch { return base; }
}

// ---------------- the watcher ----------------
let running = false;
export async function runWatch(trigger: string): Promise<Check[]> {
  if (running) return [];
  running = true; const checks: Check[] = [];
  let runId = 0;
  try {
    runId = await startRun(trigger);
    for (const src of SOURCES) {
      const at = new Date().toISOString();
      try {
        const page = parsePage(await fetchPage(src));
        if (page.words < 150 || !page.sections.length) { checks.push({ platform: src.platform, url: src.url, at, status: "thin", error: `only ${page.words} words of readable text` }); continue; }
        const content_hash = sha(page.sections.map((s) => `${s.key}:${s.hash}`).join("|"));
        const prev = await latestSnap(src.url);
        if (prev && prev.content_hash === content_hash) { checks.push({ platform: src.platform, url: src.url, at, status: "unchanged", snapshot_id: prev.id }); continue; }
        const id = await addSnap({ platform: src.platform, url: src.url, release_label: page.release_label || `v-${content_hash.slice(0, 8)}`, effective_date: page.effective_date, content_hash, sections: page.sections, words: page.words });
        if (!prev) { checks.push({ platform: src.platform, url: src.url, at, status: "baseline", snapshot_id: id }); continue; }
        const diff = diffSections(prev.sections, page.sections);
        if (!diff.length) { checks.push({ platform: src.platform, url: src.url, at, status: "unchanged", snapshot_id: id }); continue; }
        const change_id = await addChange({ platform: src.platform, url: src.url, from_id: prev.id, to_id: id, diff, digest: await makeDigest(src.platform, src.url, diff) });
        checks.push({ platform: src.platform, url: src.url, at, status: "changed", snapshot_id: id, change_id });
      } catch (e: any) { checks.push({ platform: src.platform, url: src.url, at, status: "error", error: String(e?.message || e).slice(0, 200) }); }
    }
  } finally {
    try { if (runId) await endRun(runId, checks); } catch { /* db down */ }
    running = false;
  }
  return checks;
}

const who = (req: Request) => { const u = (req as any).user || null; return u?.name || null; };
export function registerHealPatrol(app: Express, deps: { llmJSON: LlmJSON }) {
  LLM = deps.llmJSON;
  setPromotedLoader(activeRules);
  // scheduler: every hour, run when the last finished run is 24 h old (first look 90 s after start) — restarts never skip or double a day
  // (a run where no page could be read is retried after an hour instead of a day)
  const tick = async () => { try {
    const l = await lastRun(); const age = l ? Date.now() - +new Date(l.finished_at || l.started_at) : Infinity;
    const failed = !!l && (l.checks || []).length > 0 && l.checks.every((c) => c.status === "error" || c.status === "thin");
    if (!l || age >= EVERY || (failed && age >= 3600_000)) await runWatch(!l ? "first-run" : failed && age < EVERY ? "retry-1h" : "schedule-24h");
  } catch (e: any) { console.error("[heal] watcher:", e?.message || e); } };
  if (process.env.HEAL_WATCH !== "off") { setTimeout(() => { void tick(); setInterval(tick, 3600_000).unref(); }, Number(process.env.HEAL_FIRST_DELAY_MS || 90_000)).unref(); }

  app.get("/api/heal/status", async (_req, res) => {
    try {
      const l = await lastRun();
      const platforms = await Promise.all(SOURCES.map(async (s) => {
        const snap = await latestSnap(s.url); const c = l?.checks?.find((x) => x.url === s.url);
        return { platform: s.platform, label: s.label, url: s.url, latest: snap ? { id: snap.id, release_label: snap.release_label, effective_date: snap.effective_date, content_hash: snap.content_hash, fetched_at: snap.fetched_at, sections: snap.sections.length, words: snap.words } : null, last_check: c || null };
      }));
      const p = await pg();
      const versions = p ? Number((await p.query("SELECT COUNT(*)::int n FROM policy_snapshots")).rows[0].n) : mem.snaps.length;
      res.json({ schedule: { every_hours: 24, running, last_run: l ? { at: l.finished_at, trigger: l.trigger } : null, next_run: l?.finished_at ? new Date(+new Date(l.finished_at) + ((l.checks || []).length && l.checks.every((c) => c.status === "error" || c.status === "thin") ? 3600_000 : EVERY)).toISOString() : null },
        platforms, versions, changes: await listChanges(30), promoted: await activeRules(), core_rules: CORE_RULES.length, storage: p ? "postgresql" : "memory" });
    } catch (e: any) { res.status(500).json({ message: String(e?.message || e) }); }
  });
  app.post("/api/heal/run", async (req: Request, res: Response) => {
    const u = requireRole(req, res, ["admin"]); if (u === false) return;
    if (running) return res.json({ ok: true, running: true });
    void runWatch("manual"); res.json({ ok: true, started: true });
  });
  app.post("/api/heal/changes/:id/promote", async (req: Request, res: Response) => {
    const u = requireRole(req, res, ["admin"]); if (u === false) return;
    const c = await getChange(Number(req.params.id));
    if (!c) return res.status(404).json({ message: "not found" });
    if (c.status === "promoted") return res.json({ ok: true, already: true });
    const pick: number[] | null = Array.isArray(req.body?.rules) ? req.body.rules.map(Number) : null;
    const rules = (c.digest.proposed_rules || []).filter((_, i) => !pick || pick.includes(i));
    await addRules(c.id, rules);
    await setChangeStatus(c.id, "promoted", (u && u.name) || who(req) || "owner");
    setPromotedLoader(activeRules); // reload now; the 22 TikTok + YouTube + Facebook hard blocks are untouched
    res.json({ ok: true, promoted: rules.length, live: (await activeRules()).length });
  });
  app.post("/api/heal/changes/:id/dismiss", async (req: Request, res: Response) => {
    const u = requireRole(req, res, ["admin"]); if (u === false) return;
    const c = await getChange(Number(req.params.id)); if (!c) return res.status(404).json({ message: "not found" });
    if (c.status === "pending") await setChangeStatus(c.id, "dismissed", (u && u.name) || "owner");
    res.json({ ok: true });
  });
}
