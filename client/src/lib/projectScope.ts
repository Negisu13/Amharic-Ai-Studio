import type { Project } from "@shared/schema";
// Mizan Network videos live in the same project store but are marked scope:"network",
// so the Amharic page and the Mizan Network studio each see only their own projects.
export function isNetworkProject(p: Project): boolean {
  try { return JSON.parse(p.data || "{}")?.scope === "network"; } catch { return false; }
}
