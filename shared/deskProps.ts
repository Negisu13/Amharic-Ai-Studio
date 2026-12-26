// Locked 9:16 studio: what sits on the desk in front of the seated anchor — her forearms and hands resting on a stack of
// printed news-script pages, and a thin desk microphone, all with soft shadows. Drawn in the 720×1280 layout units
// (desk front edge at deskY) by plain 2D-canvas calls, so the phone preview and the server export draw the same thing.

type Ctx = any;
export type DeskLook = { skin: string; sleeve: string; cuff: string };

const rr = (x: Ctx, a: number, b: number, w: number, h: number, r: number) => {
  x.beginPath(); x.moveTo(a + r, b); x.lineTo(a + w - r, b); x.quadraticCurveTo(a + w, b, a + w, b + r); x.lineTo(a + w, b + h - r);
  x.quadraticCurveTo(a + w, b + h, a + w - r, b + h); x.lineTo(a + r, b + h); x.quadraticCurveTo(a, b + h, a, b + h - r); x.lineTo(a, b + r); x.quadraticCurveTo(a, b, a + r, b); x.closePath();
};
const shade = (hex: string, k: number) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex); if (!m) return hex;
  const n = parseInt(m[1], 16), f = (c: number) => Math.max(0, Math.min(255, Math.round(k < 0 ? c * (1 + k) : c + (255 - c) * k)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
};

/** One forearm + hand resting on the pages. side −1 = her right (screen left), +1 = her left. `lift` 0..1 raises the
 *  hand a little (a gesture while she reads). */
function arm(x: Ctx, cx: number, deskY: number, side: number, lift: number, look: DeskLook) {
  const hx = cx + side * 52, hy = deskY - 9 - lift * 7;           // hand centre on the paper
  const ex = cx + side * 104, ey = deskY - 30;                     // elbow, tucked at her side
  x.save();
  // forearm (jacket sleeve) from the elbow to the wrist
  x.lineCap = "round"; x.strokeStyle = look.sleeve; x.lineWidth = 21;
  x.beginPath(); x.moveTo(ex, ey); x.quadraticCurveTo(cx + side * 84, deskY - 8, hx + side * 18, hy + 1); x.stroke();
  x.strokeStyle = "rgba(0,0,0,0.22)"; x.lineWidth = 3; x.beginPath(); x.moveTo(ex, ey + 11); x.quadraticCurveTo(cx + side * 84, deskY + 4, hx + side * 18, hy + 12); x.stroke();
  // white shirt cuff
  x.strokeStyle = look.cuff; x.lineWidth = 14; x.lineCap = "butt"; x.beginPath(); x.moveTo(hx + side * 21, hy + 1); x.lineTo(hx + side * 16, hy + 1.5); x.stroke();
  // hand: palm down, fingers towards the middle of the pages
  x.translate(hx, hy); x.rotate(side * (0.18 - lift * 0.12));
  const g = x.createLinearGradient(0, -10, 0, 10); g.addColorStop(0, shade(look.skin, 0.12)); g.addColorStop(1, shade(look.skin, -0.18));
  x.fillStyle = g; x.beginPath(); x.ellipse(0, 1, 16, 8.5, 0, 0, Math.PI * 2); x.fill();
  // fingers
  x.fillStyle = shade(look.skin, -0.04);
  for (let k = 0; k < 4; k++) { x.beginPath(); x.ellipse(-side * (12 + (k === 1 || k === 2 ? 2.5 : 0)), -4.5 + k * 3.3, 6, 2.1, 0, 0, Math.PI * 2); x.fill(); }
  x.strokeStyle = shade(look.skin, -0.3); x.lineWidth = 0.8;
  for (let k = 1; k < 4; k++) { x.beginPath(); x.moveTo(-side * 6, -4.5 + k * 3.3 - 1.6); x.lineTo(-side * 15, -4.5 + k * 3.3 - 1.6); x.stroke(); }
  x.restore();
}

export function drawDeskProps(x: Ctx, o: { cx: number; deskY: number; t: number; lift: number; look: DeskLook }) {
  const { cx, deskY, t, look } = o;
  const lift = Math.max(0, Math.min(1, o.lift));
  x.save();
  // soft shadow of the pages / arms on the tabletop
  const sh = x.createRadialGradient(cx, deskY - 4, 8, cx, deskY - 4, 120);
  sh.addColorStop(0, "rgba(0,0,0,0.38)"); sh.addColorStop(1, "rgba(0,0,0,0)");
  x.fillStyle = sh; x.beginPath(); x.ellipse(cx, deskY - 3, 120, 15, 0, 0, Math.PI * 2); x.fill();
  // printed script pages: a slightly fanned stack, in desk perspective (back edge narrower)
  const page = (dx: number, rot: number, tone: string) => {
    x.save(); x.translate(cx + dx, deskY - 11); x.rotate(rot);
    x.beginPath(); x.moveTo(-58, -10); x.lineTo(58, -10); x.lineTo(66, 10); x.lineTo(-66, 10); x.closePath();
    x.fillStyle = tone; x.fill(); x.strokeStyle = "rgba(0,0,0,0.12)"; x.lineWidth = 1; x.stroke();
    x.restore();
  };
  page(-6, -0.035, "#e9e6de"); page(4, 0.03, "#f1efe9");
  x.save(); x.translate(cx, deskY - 11);
  x.beginPath(); x.moveTo(-58, -10); x.lineTo(58, -10); x.lineTo(66, 10); x.lineTo(-66, 10); x.closePath();
  const pg = x.createLinearGradient(0, -10, 0, 10); pg.addColorStop(0, "#ffffff"); pg.addColorStop(1, "#ecebe6");
  x.fillStyle = pg; x.fill(); x.strokeStyle = "rgba(0,0,0,0.14)"; x.lineWidth = 1; x.stroke();
  // printed lines on the top page
  x.strokeStyle = "rgba(40,40,40,0.35)"; x.lineWidth = 1;
  for (let k = 0; k < 4; k++) { const y = -6 + k * 4.4, w = 50 + k * 2.4; x.beginPath(); x.moveTo(-w + 6, y); x.lineTo(w - 14 - (k % 2) * 16, y); x.stroke(); }
  x.restore();
  // forearms + hands on the pages (gentle, alternating gestures while she reads)
  const lA = lift * (0.6 + 0.4 * Math.sin(t * 2.1)), lB = lift * (0.6 + 0.4 * Math.sin(t * 2.1 + 2.4));
  arm(x, cx, deskY, -1, lA, look);
  arm(x, cx, deskY, 1, lB, look);
  // thin desk microphone (gooseneck) to her left, pointing at her
  const mx = cx + 118, my = deskY - 6;
  const ms = x.createRadialGradient(mx, my + 2, 2, mx, my + 2, 22); ms.addColorStop(0, "rgba(0,0,0,0.45)"); ms.addColorStop(1, "rgba(0,0,0,0)");
  x.fillStyle = ms; x.beginPath(); x.ellipse(mx, my + 2, 22, 5, 0, 0, Math.PI * 2); x.fill();
  x.fillStyle = "#1a1c22"; x.beginPath(); x.ellipse(mx, my, 14, 4.5, 0, 0, Math.PI * 2); x.fill();
  x.fillStyle = "#3a3d46"; rr(x, mx - 3, my - 8, 6, 8, 2); x.fill();
  x.strokeStyle = "#202228"; x.lineWidth = 3.2; x.lineCap = "round";
  x.beginPath(); x.moveTo(mx, my - 6); x.bezierCurveTo(mx + 4, my - 40, mx - 6, my - 64, mx - 26, my - 74); x.stroke();
  x.strokeStyle = "rgba(255,255,255,0.18)"; x.lineWidth = 1; x.beginPath(); x.moveTo(mx - 1, my - 8); x.bezierCurveTo(mx + 3, my - 40, mx - 7, my - 63, mx - 26, my - 73); x.stroke();
  x.save(); x.translate(mx - 30, my - 77); x.rotate(-0.45);
  x.fillStyle = "#15161a"; rr(x, -9, -4.5, 18, 9, 4.5); x.fill();
  x.fillStyle = "rgba(255,255,255,0.15)"; rr(x, -7, -3.5, 10, 3, 1.5); x.fill();
  x.restore();
  x.restore();
}

/** Skin / sleeve colours read from the presenter sprite itself (neck and jacket), so the arms match her. */
export function deskLookFrom(px: (x: number, y: number) => [number, number, number] | null, meta: { w: number; h: number; cx: number; neck: number }): DeskLook {
  const hex = (c: [number, number, number] | null, d: string) => (c ? `#${c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}` : d);
  const avg = (pts: [number, number][]) => {
    let r = 0, g = 0, b = 0, n = 0;
    for (const [x, y] of pts) { const c = px(Math.round(x), Math.round(y)); if (c) { r += c[0]; g += c[1]; b += c[2]; n++; } }
    return n ? ([r / n, g / n, b / n] as [number, number, number]) : null;
  };
  const skin = avg([[meta.cx, meta.neck - 20], [meta.cx - 8, meta.neck - 26], [meta.cx + 8, meta.neck - 26]]);
  const sleeve = avg([[meta.w * 0.1, meta.h * 0.86], [meta.w * 0.13, meta.h * 0.9], [meta.w * 0.88, meta.h * 0.86], [meta.w * 0.86, meta.h * 0.9]]);
  return { skin: hex(skin, "#8a5a3c"), sleeve: hex(sleeve, "#5a1e2a"), cuff: "#f2f0ea" };
}
