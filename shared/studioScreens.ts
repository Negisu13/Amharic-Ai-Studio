// Mizan Media 3D studio (backdrops/mizan-3d.jpg, 1920×1080): the two side video walls play 7 branded designs in a
// 45-second seamless loop. The walls in the photo were cleaned to plain dark blue; the cameras standing in front of
// them are drawn again on top (mizan-3d-cams.png), and every line of text sits in the upper band of the wall, above
// the camera heads. Plain 2D-canvas code: the phone preview (browser canvas) and the server export
// (@napi-rs/canvas) draw exactly the same picture.

export const STUDIO3D = {
  id: "mizan-3d",
  file: "mizan-3d.jpg",
  cams: "mizan-3d-cams.png",
  w: 1920, h: 1080,
  camsAt: [482, 555] as [number, number],
  /** wall corners in photo pixels: top-left, top-right, bottom-right, bottom-left */
  walls: [
    [[111.8, 404.7], [690.9, 455.4], [747.6, 669.3], [192.3, 717.0]],
    [[1232.0, 455.4], [1809.7, 398.8], [1730.7, 717.0], [1173.1, 669.3]],
  ] as [number, number][][],
  /** where the anchor sits: the desk's front edge (photo px) and the photo/canvas scale that keeps her the usual size */
  desk: { x: 960, y: 738, k: 0.576 },
  LOOP: 45,
};

type Ctx = any;
type Img = any;
export type ScreenEnv = { make: (w: number, h: number) => any; font: string; latin: string; logo?: Img | null; cams?: Img | null;
  /** server canvas: turn a canvas that changes every frame into a still image before drawing it (avoids native memory growth) */
  /** server canvas: draw the designs straight onto the frame (strip by strip) instead of through an offscreen wall picture */
  direct?: boolean };

const FW = 900, FH = 420;              // flat wall picture
const BAND = { x: 36, y: 24, w: 828, h: 150 }; // text/graphics live here: the top ~44 % of the wall, above the cameras
const N_DESIGNS = 7, SLOT = STUDIO3D.LOOP / N_DESIGNS;

let flat: any = null;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const ease = (x: number) => { const k = clamp(x); return k * k * (3 - 2 * k); };
const rnd = (i: number) => { const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

function fitFont(x: Ctx, text: string, family: string, weight: number, maxW: number, maxH: number) {
  let size = maxH;
  x.font = `${weight} ${size}px ${family}`;
  const w = x.measureText(text).width;
  if (w > maxW) size = Math.floor(size * (maxW / w));
  x.font = `${weight} ${size}px ${family}`;
  return size;
}
function goldGrad(x: Ctx, y0: number, y1: number) {
  const g = x.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, "#fff6c9"); g.addColorStop(0.35, "#f3cf63"); g.addColorStop(0.62, "#c8962c"); g.addColorStop(1, "#7a5614");
  return g;
}

/** Gold text with a light band sweeping across it: a second pass of the same text filled with a moving highlight
 *  gradient (no offscreen layer, so it costs the same on the phone and on the server). */
function shimmerText(x: Ctx, env: ScreenEnv, text: string, family: string, weight: number, cx: number, cy: number, maxW: number, maxH: number, sweep: number, fill?: string) {
  const size = fitFont(x, text, family, weight, maxW, maxH);
  x.textAlign = "center"; x.textBaseline = "middle";
  x.save(); x.shadowColor = "rgba(255,200,80,0.55)"; x.shadowBlur = 20;
  x.fillStyle = fill || goldGrad(x, cy - size * 0.55, cy + size * 0.55); x.fillText(text, cx, cy); x.restore();
  const w = x.measureText(text).width, sx = cx - w / 2 - 160 + (w + 320) * sweep;
  const g = x.createLinearGradient(sx - 90, 0, sx + 90, 0);
  g.addColorStop(0, "rgba(255,255,240,0)"); g.addColorStop(0.5, "rgba(255,255,240,0.85)"); g.addColorStop(1, "rgba(255,255,240,0)");
  x.fillStyle = g; x.fillText(text, cx, cy);
  return size;
}

// ---------- the 7 designs (u = 0..1 through the design's own 6.4 s) ----------
function d1(x: Ctx, u: number, env: ScreenEnv) { // ሚዛን ሚዲያ — golden metallic shimmer sweep
  shimmerText(x, env, "ሚዛን ሚዲያ", env.font, 800, FW / 2, BAND.y + BAND.h * 0.52, BAND.w * 0.9, BAND.h * 0.86, (u * 1.6) % 1);
}
function d2(x: Ctx, u: number, t: number) { // rotating wireframe globe, radar lines, live pulses
  const cx = FW / 2, cy = BAND.y + BAND.h / 2, R = BAND.h * 0.46;
  x.save();
  // radar scan lines across the wall
  x.strokeStyle = "rgba(90,200,255,0.18)"; x.lineWidth = 1.5;
  for (let k = 0; k < 6; k++) { const y = BAND.y + 8 + ((k / 6 + u * 0.5) % 1) * (BAND.h - 16); x.beginPath(); x.moveTo(BAND.x, y); x.lineTo(cx - R - 14, y); x.moveTo(cx + R + 14, y); x.lineTo(BAND.x + BAND.w, y); x.stroke(); }
  const gl = x.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.25);
  gl.addColorStop(0, "rgba(60,170,255,0.35)"); gl.addColorStop(1, "rgba(60,170,255,0)");
  x.fillStyle = gl; x.beginPath(); x.arc(cx, cy, R * 1.25, 0, Math.PI * 2); x.fill();
  x.strokeStyle = "rgba(150,225,255,0.9)"; x.lineWidth = 2; x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.stroke();
  x.lineWidth = 1.2; x.strokeStyle = "rgba(120,210,255,0.6)";
  for (let k = 1; k < 6; k++) { const lat = -Math.PI / 2 + (k * Math.PI) / 6, ry = R * Math.sin(lat), rx = R * Math.cos(lat); x.beginPath(); x.ellipse(cx, cy + ry, rx, rx * 0.18, 0, 0, Math.PI * 2); x.stroke(); }
  const rot = t * 0.55;
  for (let k = 0; k < 8; k++) { const a = ((k / 8) * Math.PI + rot) % Math.PI, rx = Math.abs(R * Math.cos(a)); x.beginPath(); x.ellipse(cx, cy, rx, R, 0, 0, Math.PI * 2); x.stroke(); }
  // radar sweep
  const sw = (t * 1.2) % (Math.PI * 2);
  x.beginPath(); x.moveTo(cx, cy); x.arc(cx, cy, R, sw - 0.6, sw); x.closePath();
  const sg = x.createLinearGradient(cx, cy, cx + Math.cos(sw) * R, cy + Math.sin(sw) * R);
  sg.addColorStop(0, "rgba(255,215,90,0.0)"); sg.addColorStop(1, "rgba(255,215,90,0.45)"); x.fillStyle = sg; x.fill();
  // live news points
  for (let k = 0; k < 7; k++) {
    const lon = rnd(k) * Math.PI * 2 + rot, lat = (rnd(k + 9) - 0.5) * 2.2;
    const z = Math.cos(lon) * Math.cos(lat); if (z < 0.05) continue;
    const px = cx + R * Math.sin(lon) * Math.cos(lat), py = cy - R * Math.sin(lat) * 0.95;
    const ph = (t * 1.3 + rnd(k + 4)) % 1;
    x.fillStyle = "#ffd75a"; x.beginPath(); x.arc(px, py, 3.2, 0, Math.PI * 2); x.fill();
    x.strokeStyle = `rgba(255,215,90,${(1 - ph) * 0.9})`; x.lineWidth = 2; x.beginPath(); x.arc(px, py, 3 + ph * 14, 0, Math.PI * 2); x.stroke();
  }
  x.restore();
}
function d3(x: Ctx, u: number, t: number, env: ScreenEnv) { // MIZAN MEDIA GLOBAL over flowing data grid waves
  x.save();
  for (let k = 0; k < 9; k++) {
    x.strokeStyle = `rgba(80,180,255,${0.10 + 0.05 * (k % 3)})`; x.lineWidth = 1.4; x.beginPath();
    for (let px = BAND.x; px <= BAND.x + BAND.w; px += 12) { const y = BAND.y + 14 + k * (BAND.h - 28) / 8 + Math.sin(px * 0.012 + t * 1.4 + k * 0.7) * 7; px === BAND.x ? x.moveTo(px, y) : x.lineTo(px, y); }
    x.stroke();
  }
  for (let k = 0; k < 14; k++) { const px = BAND.x + ((k / 14 + t * 0.03) % 1) * BAND.w; x.strokeStyle = "rgba(80,180,255,0.08)"; x.beginPath(); x.moveTo(px, BAND.y); x.lineTo(px, BAND.y + BAND.h); x.stroke(); }
  x.restore();
  const a = ease(u / 0.18);
  x.save(); x.globalAlpha = a;
  shimmerText(x, env, "MIZAN MEDIA GLOBAL", env.latin, 800, FW / 2, BAND.y + BAND.h * 0.52, BAND.w * 0.94, BAND.h * 0.5, (u * 1.2) % 1);
  x.restore();
}
function d4(x: Ctx, u: number, env: ScreenEnv) { // እውነት • ፍትህ • ሚዛናዊ መረጃ — staggered soft glow
  const parts = ["እውነት", "•", "ፍትህ", "•", "ሚዛናዊ መረጃ"];
  const full = parts.join(" ");
  const size = fitFont(x, full, env.font, 800, BAND.w * 0.94, BAND.h * 0.5);
  x.textBaseline = "middle"; x.textAlign = "left";
  const sp = x.measureText(" ").width, total = x.measureText(full).width;
  let px = FW / 2 - total / 2; const cy = BAND.y + BAND.h * 0.52;
  parts.forEach((p, i) => {
    const w = x.measureText(p).width, st = 0.06 + i * 0.09, a = ease((u - st) / 0.14), glow = Math.max(0, 1 - Math.abs(u - st - 0.12) / 0.12);
    x.save(); x.globalAlpha = a; x.shadowColor = "rgba(255,210,100,0.9)"; x.shadowBlur = 8 + glow * 26;
    x.fillStyle = p === "•" ? "#7fd0ff" : goldGrad(x, cy - size / 2, cy + size / 2); x.fillText(p, px, cy + (1 - a) * 10); x.restore();
    px += w + sp;
  });
}
function d5(x: Ctx, u: number, t: number, env: ScreenEnv) { // the gold emblem with floating gold particles
  const cx = FW / 2, cy = BAND.y + BAND.h / 2, R = BAND.h * 0.47;
  x.save();
  const gl = x.createRadialGradient(cx, cy, R * 0.4, cx, cy, R * 1.5);
  gl.addColorStop(0, "rgba(255,200,80,0.35)"); gl.addColorStop(1, "rgba(255,200,80,0)"); x.fillStyle = gl; x.fillRect(cx - R * 1.6, cy - R * 1.6, R * 3.2, R * 3.2);
  for (let k = 0; k < 34; k++) {
    const ph = (rnd(k) + t * (0.05 + rnd(k + 3) * 0.06)) % 1, ang = rnd(k + 7) * Math.PI * 2 + t * 0.2;
    const rad = R * (1.05 + rnd(k + 11) * 2.4), px = cx + Math.cos(ang) * rad, py = cy + Math.sin(ang) * rad * 0.42 - ph * 30;
    if (px < BAND.x || px > BAND.x + BAND.w) continue;
    x.globalAlpha = Math.sin(ph * Math.PI) * 0.9; x.fillStyle = "#ffd977"; x.beginPath(); x.arc(px, py, 1.4 + rnd(k + 5) * 2.2, 0, Math.PI * 2); x.fill();
  }
  x.globalAlpha = 1;
  const s = 1 + Math.sin(t * 0.9) * 0.025;
  if (env.logo) { x.shadowColor = "rgba(255,210,100,0.7)"; x.shadowBlur = 24; x.drawImage(env.logo, cx - R * s, cy - R * s, R * 2 * s, R * 2 * s); x.shadowBlur = 0; }
  else { x.strokeStyle = "#e0b53a"; x.lineWidth = 5; x.beginPath(); x.arc(cx, cy, R * s, 0, Math.PI * 2); x.stroke(); }
  // a slow glint across the emblem
  const gx = cx - R + ((u * 1.3) % 1) * R * 2;
  x.beginPath(); x.arc(cx, cy, R * s, 0, Math.PI * 2); x.clip();
  const gg = x.createLinearGradient(gx - 30, 0, gx + 30, 0); gg.addColorStop(0, "rgba(255,255,255,0)"); gg.addColorStop(0.5, "rgba(255,255,230,0.45)"); gg.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = gg; x.fillRect(cx - R, cy - R, R * 2, R * 2);
  x.restore();
}
function d6(x: Ctx, u: number, env: ScreenEnv) { // TRUTH • JUSTICE • BALANCED NEWS — cinematic gold underline reveal
  const cy = BAND.y + BAND.h * 0.44;
  x.save(); x.globalAlpha = ease(u / 0.16);
  const size = fitFont(x, "TRUTH • JUSTICE • BALANCED NEWS", env.latin, 800, BAND.w * 0.94, BAND.h * 0.36);
  x.textAlign = "center"; x.textBaseline = "middle"; x.shadowColor = "rgba(255,255,255,0.35)"; x.shadowBlur = 10; x.fillStyle = "#f4f6fb";
  x.fillText("TRUTH • JUSTICE • BALANCED NEWS", FW / 2, cy);
  x.restore();
  const half = (x.measureText("TRUTH • JUSTICE • BALANCED NEWS").width / 2) * ease((u - 0.12) / 0.3);
  const ly = cy + size * 0.72;
  x.save(); x.shadowColor = "rgba(255,200,80,0.9)"; x.shadowBlur = 16;
  const g = x.createLinearGradient(FW / 2 - half, 0, FW / 2 + half, 0); g.addColorStop(0, "rgba(224,181,58,0)"); g.addColorStop(0.15, "#f3cf63"); g.addColorStop(0.85, "#f3cf63"); g.addColorStop(1, "rgba(224,181,58,0)");
  x.fillStyle = g; x.fillRect(FW / 2 - half, ly, half * 2, 4); x.restore();
}
function d7(x: Ctx, u: number, env: ScreenEnv) { // ሚዛን ሚዲያ • MIZAN MEDIA with a studio light beam sweep
  const text = "ሚዛን ሚዲያ • MIZAN MEDIA";
  const cy = BAND.y + BAND.h * 0.52;
  x.save(); x.globalAlpha = ease(u / 0.15);
  const fam = `${env.font}`;
  const size = fitFont(x, text, fam, 800, BAND.w * 0.94, BAND.h * 0.42);
  x.textAlign = "center"; x.textBaseline = "middle"; x.shadowColor = "rgba(255,200,80,0.5)"; x.shadowBlur = 14;
  x.fillStyle = goldGrad(x, cy - size / 2, cy + size / 2); x.fillText(text, FW / 2, cy);
  x.restore();
  // diagonal soft beam
  const bx = -200 + ((u * 1.1) % 1) * (FW + 400);
  x.save(); x.globalCompositeOperation = "lighter";
  const g = x.createLinearGradient(bx - 120, 0, bx + 120, 0); g.addColorStop(0, "rgba(255,240,200,0)"); g.addColorStop(0.5, "rgba(255,240,200,0.22)"); g.addColorStop(1, "rgba(255,240,200,0)");
  x.fillStyle = g; x.beginPath(); x.moveTo(bx - 60, BAND.y - 10); x.lineTo(bx + 120, BAND.y - 10); x.lineTo(bx + 30, BAND.y + BAND.h + 10); x.lineTo(bx - 150, BAND.y + BAND.h + 10); x.closePath(); x.fill();
  x.restore();
}

/** The wall picture at time t, drawn into x in flat wall units (FW × FH). Both walls show the same design. */
function drawDesign(x: Ctx, t: number, env: ScreenEnv) {
  const lt = ((t % STUDIO3D.LOOP) + STUDIO3D.LOOP) % STUDIO3D.LOOP, i = Math.floor(lt / SLOT) % N_DESIGNS, u = (lt - i * SLOT) / SLOT;
  // soft dip between designs (0.45 s out / in)
  const fade = Math.min(ease((lt - i * SLOT) / 0.45), ease(((i + 1) * SLOT - lt) / 0.45));
  // faint wall glow behind the band
  const bg = x.createLinearGradient(0, 0, 0, FH * 0.55); bg.addColorStop(0, "rgba(40,90,170,0.22)"); bg.addColorStop(1, "rgba(40,90,170,0)");
  x.fillStyle = bg; x.fillRect(0, 0, FW, FH * 0.55);
  x.save(); x.globalAlpha = fade;
  [d1, (c: Ctx, uu: number) => d2(c, uu, t), (c: Ctx, uu: number) => d3(c, uu, t, env), d4, (c: Ctx, uu: number) => d5(c, uu, t, env), d6, d7][i](x, u, env);
  x.restore();
}
function paintFlat(env: ScreenEnv, t: number) {
  if (!flat) flat = env.make(FW, FH);
  const x = flat.getContext("2d"); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, FW, FH);
  drawDesign(x, t, env);
  return flat;
}

/** Draw both walls (and the cameras in front of them) over the photo already drawn at (map.x, map.y) scale map.k. */
export function drawStudioScreens(ctx: Ctx, t: number, map: { x: number; y: number; k: number }, env: ScreenEnv) {
  const src = env.direct ? null : paintFlat(env, t);
  const P = (p: [number, number]) => [map.x + p[0] * map.k, map.y + p[1] * map.k];
  const N = env.direct ? 14 : 30;
  for (const q of STUDIO3D.walls) {
    const [a, b, c, d] = q.map(P);
    for (let i = 0; i < N; i++) {
      const u0 = i / N, u1 = (i + 1) / N;
      const T0 = [a[0] + (b[0] - a[0]) * u0, a[1] + (b[1] - a[1]) * u0], T1 = [a[0] + (b[0] - a[0]) * u1, a[1] + (b[1] - a[1]) * u1];
      const B0 = [d[0] + (c[0] - d[0]) * u0, d[1] + (c[1] - d[1]) * u0], B1 = [d[0] + (c[0] - d[0]) * u1, d[1] + (c[1] - d[1]) * u1];
      const sx0 = u0 * FW, sw = FW / N;
      ctx.save();
      ctx.beginPath(); ctx.moveTo(T0[0] - 0.4, T0[1]); ctx.lineTo(T1[0] + 0.4, T1[1]); ctx.lineTo(B1[0] + 0.4, B1[1]); ctx.lineTo(B0[0] - 0.4, B0[1]); ctx.closePath(); ctx.clip();
      const A = (T1[0] - T0[0]) / sw, Bv = (T1[1] - T0[1]) / sw, C = (B0[0] - T0[0]) / FH, D = (B0[1] - T0[1]) / FH;
      ctx.transform(A, Bv, C, D, T0[0] - A * sx0, T0[1] - Bv * sx0);
      if (src) ctx.drawImage(src, sx0, 0, sw + 1, FH, sx0, 0, sw + 1, FH);
      else drawDesign(ctx, t, env); // clipped to this strip
      ctx.restore();
    }
  }
  if (env.cams) ctx.drawImage(env.cams, map.x + STUDIO3D.camsAt[0] * map.k, map.y + STUDIO3D.camsAt[1] * map.k, env.cams.width * map.k, env.cams.height * map.k);
}

/** Canvas transform that puts a presenter drawn in the usual 720-wide scene space (desk front at frontY) at the photo's
 *  desk, inside a view where the photo is drawn at (map.x, map.y) scale map.k. */
export function deskTransform(map: { x: number; y: number; k: number }, W: number, frontY: number, scale = 0.62): [number, number, number, number, number, number] {
  const g = STUDIO3D.desk.k * map.k * scale; // wide shot: real-life size against the desk
  return [g, 0, 0, g, map.x + map.k * STUDIO3D.desk.x - g * (W / 2), map.y + map.k * STUDIO3D.desk.y - g * frontY];
}
