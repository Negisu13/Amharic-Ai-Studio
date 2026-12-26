// Locked 9:16 studio: what sits on the desk in front of the seated anchor — a stack of printed news-script pages and a
// thin desk microphone, with soft shadows (no drawn hands: the presenter photos carry their own arms and hands). Drawn in the 720×1280 layout units
// (desk front edge at deskY) by plain 2D-canvas calls, so the phone preview and the server export draw the same thing.

type Ctx = any;

const rr = (x: Ctx, a: number, b: number, w: number, h: number, r: number) => {
  x.beginPath(); x.moveTo(a + r, b); x.lineTo(a + w - r, b); x.quadraticCurveTo(a + w, b, a + w, b + r); x.lineTo(a + w, b + h - r);
  x.quadraticCurveTo(a + w, b + h, a + w - r, b + h); x.lineTo(a + r, b + h); x.quadraticCurveTo(a, b + h, a, b + h - r); x.lineTo(a, b + r); x.quadraticCurveTo(a, b, a + r, b); x.closePath();
};

export function drawDeskProps(x: Ctx, o: { cx: number; deskY: number; part?: "papers" | "mic" | "all" }) {
  const { cx, deskY } = o, part = o.part || "all";
  x.save();
  if (part !== "mic") {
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
  }
  if (part !== "papers") {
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
  }
  x.restore();
}
