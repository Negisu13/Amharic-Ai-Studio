// "Our channels" ticker: Mizan Media's own addresses with a small drawn icon each.
// The same drawing runs in the phone preview / phone export (browser canvas) and in the server export (@napi-rs/canvas),
// so both look the same. Icons are plain shapes (no emoji / icon font needed).
type Ctx = any; // CanvasRenderingContext2D (browser) or SKRSContext2D (server)

export type TickerChannel = { id: string; name: string; text: string; color: string };
export const TICKER_CHANNELS: TickerChannel[] = [
  { id: "web", name: "Website", text: "mmizanmedia.com", color: "#0f766e" },
  { id: "tiktok", name: "TikTok", text: "@.mizanmedia", color: "#000000" },
  { id: "youtube", name: "YouTube", text: "@MMizanMediaTV", color: "#ff0000" },
  { id: "facebook", name: "Facebook", text: "ሚዛን ሚዲያ · Mizan Media", color: "#1877f2" },
  { id: "x", name: "X (Twitter)", text: "@MizanMediaGlbl", color: "#000000" },
  { id: "telegram", name: "Telegram", text: "@mmizanmediatv", color: "#229ed9" },
];
/** Shown when the creator has not picked yet: the five she named first. */
export const DEFAULT_TICKER_CHANNELS = ["web", "tiktok", "youtube", "facebook", "x"];
export const channelsOf = (ids?: string[]) => {
  const pick = ids && ids.length ? ids : DEFAULT_TICKER_CHANNELS;
  return TICKER_CHANNELS.filter((c) => pick.includes(c.id));
};

/** Icon in a circle of radius r centred at (cx, cy). */
export function drawChannelIcon(ctx: Ctx, id: string, cx: number, cy: number, r: number) {
  const ch = TICKER_CHANNELS.find((c) => c.id === id); if (!ch) return;
  ctx.save();
  ctx.fillStyle = ch.color; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#fff"; ctx.fillStyle = "#fff"; ctx.lineWidth = Math.max(1.5, r * 0.13); ctx.lineCap = "round"; ctx.lineJoin = "round";
  const s = r * 0.55;
  if (id === "web") { // globe
    ctx.beginPath(); ctx.arc(cx, cy, s, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(cx, cy, s * 0.45, s, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - s, cy); ctx.lineTo(cx + s, cy); ctx.stroke();
  } else if (id === "youtube") { // play button
    ctx.beginPath(); ctx.moveTo(cx - s * 0.45, cy - s * 0.6); ctx.lineTo(cx + s * 0.7, cy); ctx.lineTo(cx - s * 0.45, cy + s * 0.6); ctx.closePath(); ctx.fill();
  } else if (id === "tiktok") { // music note with the two-colour edge
    const note = (dx: number, col: string) => {
      ctx.strokeStyle = col; ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(cx - s * 0.3 + dx, cy + s * 0.45, s * 0.32, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.moveTo(cx + s * 0.02 + dx, cy + s * 0.45); ctx.lineTo(cx + s * 0.02 + dx, cy - s * 0.8); ctx.quadraticCurveTo(cx + s * 0.25 + dx, cy - s * 0.3, cx + s * 0.62 + dx, cy - s * 0.35); ctx.stroke();
    };
    note(-r * 0.06, "#25f4ee"); note(r * 0.06, "#fe2c55"); note(0, "#fff");
  } else if (id === "facebook") { // "f"
    ctx.font = `800 ${Math.round(r * 1.35)}px Arial, "MizanLatin", sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("f", cx + r * 0.06, cy + r * 0.1);
  } else if (id === "x") { // X
    ctx.beginPath(); ctx.moveTo(cx - s * 0.65, cy - s * 0.7); ctx.lineTo(cx + s * 0.65, cy + s * 0.7); ctx.moveTo(cx + s * 0.65, cy - s * 0.7); ctx.lineTo(cx - s * 0.65, cy + s * 0.7); ctx.stroke();
  } else if (id === "telegram") { // paper plane
    ctx.beginPath(); ctx.moveTo(cx - s * 0.85, cy - s * 0.05); ctx.lineTo(cx + s * 0.75, cy - s * 0.65); ctx.lineTo(cx + s * 0.4, cy + s * 0.7); ctx.lineTo(cx - s * 0.05, cy + s * 0.25); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

/** Width of one "icon + address" item at this font. */
export function channelItemWidth(ctx: Ctx, ch: TickerChannel, h: number, font: string) {
  ctx.font = font; return h * 0.8 + 12 + ctx.measureText(ch.text).width;
}
/** Draw "icon + address" with its left edge at x, centred on y; returns the width used. */
export function drawChannelItem(ctx: Ctx, ch: TickerChannel, x: number, y: number, h: number, font: string, color = "#111") {
  const r = h * 0.4;
  drawChannelIcon(ctx, ch.id, x + r, y, r);
  ctx.save(); ctx.font = font; ctx.fillStyle = color; ctx.textAlign = "left"; ctx.textBaseline = "middle";
  ctx.fillText(ch.text, x + r * 2 + 12, y + 1); ctx.restore();
  return channelItemWidth(ctx, ch, h, font);
}
