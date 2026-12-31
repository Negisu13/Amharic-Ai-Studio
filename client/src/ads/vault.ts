// The phone keeps its own copy of the ad's files (clips, generated scenes, voice, finished MP4). The server's folder is
// emptied whenever the app is redeployed; the missing files are then sent back quietly instead of being made or paid for again.
import { media } from "./api";

const open = () => new Promise<IDBDatabase>((ok, bad) => { const r = indexedDB.open("glovas-files", 1); r.onupgradeneeded = () => r.result.createObjectStore("f"); r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); });
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try { return await new Promise<T>((ok, bad) => { const t = db.transaction("f", mode), r = fn(t.objectStore("f")); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => bad(t.error); }); } finally { db.close(); }
}
const busy = new Set<string>();
/** Copy files the phone does not have yet (best effort: a full phone only loses the safety copy). */
export async function keep(names: string[]) {
  for (const n of names) {
    if (busy.has(n)) continue; busy.add(n);
    try { if (await tx("readonly", (s) => s.getKey(n))) continue; const r = await fetch(media(n)); if (r.ok) { const b = await r.blob(); await tx("readwrite", (s) => s.put(b, n)); } } catch { /* no room or private mode */ } finally { busy.delete(n); }
  }
}
export async function prune(names: string[]) { try { for (const k of await tx("readonly", (s) => s.getAllKeys())) if (!names.includes(String(k))) await tx("readwrite", (s) => s.delete(k)); } catch { /* nothing stored */ } }

/** Checks the files on the server, sends back the missing ones, and returns those that are gone for good. */
export async function restore(names: string[]): Promise<string[]> {
  const lost = await Promise.all(names.map(async (n) => {
    try {
      if ((await fetch(media(n), { method: "HEAD", cache: "no-store" })).status !== 410) return "";
      const b = await tx("readonly", (s) => s.get(n)) as Blob | undefined; if (!b) return n;
      const r = await fetch(`/api/ads/restore/${n}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: b });
      return r.ok ? "" : r.status === 415 ? n : "";
    } catch { return ""; } // offline: not lost, just not reachable
  }));
  return lost.filter(Boolean);
}
