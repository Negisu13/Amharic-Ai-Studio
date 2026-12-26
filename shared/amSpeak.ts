// Full Mode ONLY: the text sent to the voice engine (never the on-screen text). Expands date abbreviations and maps the
// archaic homophone letters (ሞክሼ ፊደላት) to the ones the Edge voices (Mekdes / Ameha) pronounce cleanly.
const shift = (from: number, to: number, n = 7): [string, string][] => Array.from({ length: n }, (_, i) => [String.fromCharCode(from + i), String.fromCharCode(to + i)]);
const MAP = new Map<string, string>([
  ...shift(0x1210, 0x1200), // ሐ ሑ ሒ ሓ ሔ ሕ ሖ → ሀ ሁ ሂ ሃ ሄ ህ ሆ
  ...shift(0x1280, 0x1200), // ኀ ኁ ኂ ኃ ኄ ኅ ኆ → ሀ ሁ ሂ ሃ ሄ ህ ሆ
  ...shift(0x1220, 0x1230, 8), // ሠ ሡ ሢ ሣ ሤ ሥ ሦ ሧ → ሰ ሱ ሲ ሳ ሴ ስ ሶ ሷ
  ...shift(0x12D0, 0x12A0), // ዐ ዑ ዒ ዓ ዔ ዕ ዖ → አ ኡ ኢ ኣ ኤ እ ኦ
  ...shift(0x1340, 0x1338), // ፀ ፁ ፂ ፃ ፄ ፅ ፆ → ጸ ጹ ጺ ጻ ጼ ጽ ጾ
]);
export function speakAm(text: string): string {
  let t = String(text || "")
    .replace(/እ\s*\.\s*ኤ\s*\.\s*አ\s*\.?/g, "እንደ አውሮፓውያን አቆጣጠር")
    .replace(/ዓ\s*\.\s*ም\s*\.?/g, "ዓመተ ምህረት")
    .replace(/ዓ\s*\.\s*ዓ\s*\.?/g, "ዓመተ ዓለም");
  t = t.replace(/[\u1210-\u1216\u1280-\u1286\u1220-\u1227\u12D0-\u12D6\u1340-\u1346]/g, (c) => MAP.get(c) || c);
  return t;
}
