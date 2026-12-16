// Broadcast overlay for TikTok Mizan: brand logo (top-right), live clock + Ethiopian date,
// weather strip for major Ethiopian cities, and a red/yellow scrolling breaking-news ticker.
import { type ProjectData, bi, langShow, introOf, INTRO_DUR } from "@/lib/studio";

export type Weather = { cities: { name: string; temp: number; text: string }[]; observed_at: string };
type Ov = { logo: boolean; brandText: string; clock: boolean; weather: boolean; ticker: boolean };

const ET_MONTHS = ["መስከረም", "ጥቅምት", "ኅዳር", "ታኅሣሥ", "ጥር", "የካቲት", "መጋቢት", "ሚያዝያ", "ግንቦት", "ሰኔ", "ሐምሌ", "ነሐሴ", "ጳጉሜ"];
const ET_DAYS = ["እሑድ", "ሰኞ", "ማክሰኞ", "ረቡዕ", "ሐሙስ", "ዓርብ", "ቅዳሜ"];

/** Gregorian -> Ethiopian calendar (Amete Mihret) via Julian day number. */
export function toEthiopian(date: Date) {
  const y = date.getFullYear(), m = date.getMonth() + 1, d = date.getDate();
  const a = Math.floor((14 - m) / 12), yy = y + 4800 - a, mm = m + 12 * a - 3;
  const jdn = d + Math.floor((153 * mm + 2) / 5) + 365 * yy + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) - 32045;
  const r = (jdn - 1723856) % 1461, n = (r % 365) + 365 * Math.floor(r / 1460);
  const year = 4 * Math.floor((jdn - 1723856) / 1461) + Math.floor(r / 365) - Math.floor(r / 1460);
  return { year, month: Math.floor(n / 30) + 1, day: (n % 30) + 1 };
}
function addisNow() {
  // wall-clock in Addis Ababa (UTC+3, no DST)
  const n = new Date(); return new Date(n.getTime() + (n.getTimezoneOffset() + 180) * 60000);
}
export function etDateLabel() {
  const a = addisNow(), e = toEthiopian(a);
  return `${ET_DAYS[a.getDay()]} ${ET_MONTHS[e.month - 1]} ${e.day}, ${e.year} ዓ.ም.`;
}

/** Ticker headlines in the shown language(s). */
export function tickerHeads(d: ProjectData): string[] {
  const am = [d.script?.title || d.topic || "", ...(d.tickerItems || [])].map((x) => x.trim());
  const en = d.i18n?.ticker || [];
  const tl = d.textLang || "main";
  return am.map((a, i) => {
    const o = (en[i] || "").trim();
    if (tl === "main" || !o) return a;
    return tl === "other" ? o : a ? `${a}  |  ${o}` : o;
  }).filter(Boolean);
}
export const tickerLabelOf = (d: ProjectData) => bi(d, d.tickerLabel || "ሰበር ዜና", d.tickerLabelEn || "BREAKING NEWS");
const clockSub = (d: ProjectData) => { const s = langShow(d); return s.en && !s.am ? "Addis Ababa" : "አዲስ አበባ"; };
function dateLabel(d: ProjectData) {
  const s = langShow(d);
  if (s.am) return etDateLabel();
  return new Date().toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "Africa/Addis_Ababa" });
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}


/** Lift of the bottom stack so TikTok's caption / action buttons never cover it. */
export const SAFE_LIFT = 214;
export function stackGeom(d: ProjectData, ov: { ticker: boolean; weather: boolean }, W: number, H: number) {
  const safe = d.safeArea ?? true, lift = safe ? SAFE_LIFT : 0, tickH = 84, tabH = 34;
  const ty = H - 34 - lift - tickH;
  const wy = ov.ticker ? ty - tabH - 38 : H - 52 - lift;
  const top = ov.weather ? wy : ov.ticker ? ty - tabH : H - 34 - lift;
  return { lift, tickH, tabH, ty, wy, top, rightPad: safe ? 104 : 0 };
}
/** Headline slides: one slide = 1 line (single language) or 2 lines (main + translation). */
export function tickerSlides(d: ProjectData): string[][] {
  const am = [d.script?.title || d.topic || "", ...(d.tickerItems || [])].map((x) => x.trim());
  const en = d.i18n?.ticker || [], tl = d.textLang || "main";
  const out: string[][] = [];
  am.forEach((a, i) => {
    const o = (en[i] || "").trim();
    if (tl === "main" || !o) { if (a) out.push([a]); }
    else if (tl === "other") out.push([o]);
    else if (!a) out.push([o]);
    else if (a.length <= 32 && o.length <= 66) out.push([a, o]); // short enough to stack both languages
    else { out.push([a]); out.push([o]); }                        // long: show each language in full, one after the other
  });
  return out;
}
function wrapWords(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = []; let cur = "";
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const t = cur ? cur + " " + w : w;
    if (ctx.measureText(t).width <= maxW || !cur) cur = t; else { out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  return out;
}
function ellipsize(ctx: CanvasRenderingContext2D, text: string, maxW: number) {
  let t = text; while (t.length > 2 && ctx.measureText(t + "…").width > maxW) t = t.slice(0, -1);
  return t === text ? t : t + "…";
}
function fitLine(ctx: CanvasRenderingContext2D, text: string, maxW: number, sizes: number[], weight: number, FONT: string) {
  for (const fs of sizes) { ctx.font = `${weight} ${fs}px ${FONT}`; if (ctx.measureText(text).width <= maxW) return { txt: text, fs }; }
  const fs = sizes[sizes.length - 1]; ctx.font = `${weight} ${fs}px ${FONT}`; return { txt: ellipsize(ctx, text, maxW), fs };
}
function fitWrap(ctx: CanvasRenderingContext2D, text: string, maxW: number, sizes: number[], maxLines: number, weight: number, FONT: string) {
  for (const fs of sizes) { ctx.font = `${weight} ${fs}px ${FONT}`; const ls = wrapWords(ctx, text, maxW); if (ls.length <= maxLines && ls.every((l) => ctx.measureText(l).width <= maxW)) return { lines: ls, fs }; }
  const fs = sizes[sizes.length - 1]; ctx.font = `${weight} ${fs}px ${FONT}`;
  const ls = wrapWords(ctx, text, maxW).slice(0, maxLines);
  if (ls.length) ls[ls.length - 1] = ellipsize(ctx, ls[ls.length - 1] + (wrapWords(ctx, text, maxW).length > maxLines ? " …" : ""), maxW);
  return { lines: ls, fs };
}

export function drawBroadcast(ctx: CanvasRenderingContext2D, o: { W: number; H: number; t: number; d: ProjectData; ov: Ov; logo: HTMLImageElement | null; weather: Weather | null; accent: string; FONT: string }) {
  const { W, H, t, d, ov, logo, weather, accent, FONT } = o;
  ctx.save(); ctx.textBaseline = "middle"; ctx.textAlign = "left";
  // ---- brand logo, top-right (uploaded logo, or the TikTok Mizan wordmark)
  let logoBottom = 60;
  if (ov.logo) {
    const sc = Math.max(0.3, Math.min(2.6, d.logoScale ?? 1.6));
    const xR = W - 24, yT = 52;
    if (logo && logo.width) {
      const lw = Math.min(150 * sc, (logo.width / logo.height) * 74 * sc), lh = (logo.height / logo.width) * lw;
      ctx.globalAlpha = 0.97;
      if (Math.abs(logo.width / logo.height - 1) < 0.12) { // square emblem → round medallion (no black box)
        const sz = 104 * sc, cx = xR - sz / 2, cy = yT + sz / 2, cw = logo.width * 0.84, ch = logo.height * 0.84;
        ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, sz / 2, 0, Math.PI * 2); ctx.clip();
        ctx.drawImage(logo, (logo.width - cw) / 2, (logo.height - ch) / 2, cw, ch, cx - sz / 2, cy - sz / 2, sz, sz); ctx.restore();
        ctx.beginPath(); ctx.arc(cx, cy, sz / 2, 0, Math.PI * 2); ctx.strokeStyle = "#E0B53A"; ctx.lineWidth = 3; ctx.stroke(); logoBottom = yT + sz;
      } else { ctx.drawImage(logo, xR - lw, yT, lw, lh); logoBottom = yT + lh; }
      ctx.globalAlpha = 1;
    } else {
      const parts = (ov.brandText || "TikTok Mizan").trim().split(/\s+/);
      const top = parts.length > 1 ? parts.slice(0, -1).join(" ") : "";
      const main = parts[parts.length - 1].toUpperCase();
      ctx.save(); ctx.translate(xR, yT); ctx.scale(sc, sc);
      ctx.font = `900 34px "Inter", ${FONT}`; const mw = ctx.measureText(main).width;
      ctx.font = `700 15px "Inter", ${FONT}`; const tw = top ? ctx.measureText(top.toUpperCase()).width : 0;
      const bw = Math.max(mw, tw) + 34, bh = top ? 70 : 54, x = -bw;
      ctx.fillStyle = "rgba(6,8,14,0.78)"; rr(ctx, x, 0, bw, bh, 10); ctx.fill();
      ctx.strokeStyle = accent; ctx.lineWidth = 2.5; rr(ctx, x, 0, bw, bh, 10); ctx.stroke();
      // twin-tone accent stripes (cyan/magenta) on the left edge
      ctx.fillStyle = "#25F4EE"; ctx.fillRect(x + 8, 10, 4, bh - 20); ctx.fillStyle = "#FE2C55"; ctx.fillRect(x + 14, 10, 4, bh - 20);
      if (top) { ctx.fillStyle = "rgba(255,255,255,0.85)"; ctx.font = `700 15px "Inter", ${FONT}`; ctx.fillText(top.toUpperCase(), x + 26, 19); }
      ctx.fillStyle = "#fff"; ctx.font = `900 34px "Inter", ${FONT}`; ctx.fillText(main, x + 26, top ? 47 : bh / 2 + 1);
      ctx.restore();
      logoBottom = yT + bh * sc;
    }
  }
  // ---- live clock (Addis Ababa) under the logo when there is no ticker
  const a = addisNow();
  const hh = String(a.getHours()).padStart(2, "0"), mi = String(a.getMinutes()).padStart(2, "0");
  const blink = Math.floor(t * 2) % 2 === 0 ? ":" : " ";
  if (ov.clock && !ov.ticker) {
    ctx.font = `800 26px "Inter", ${FONT}`; const txt = `${hh}${blink}${mi}`;
    const sub = clockSub(d); ctx.font = `600 15px ${FONT}`; const sw = ctx.measureText(sub).width; ctx.font = `800 26px "Inter", ${FONT}`;
    const bw = Math.max(ctx.measureText("00:00").width, sw) + 28, x = W - 30 - bw, y = logoBottom + 10;
    ctx.fillStyle = "#b3261e"; rr(ctx, x, y, bw, 58, 8); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.fillText(txt, x + bw / 2, y + 22);
    ctx.font = `600 15px ${FONT}`; ctx.fillText(sub, x + bw / 2, y + 45); ctx.textAlign = "left";
  }
  // ---- bottom stack (weather strip, label tab, headline bar), lifted above TikTok's caption zone
  const g = stackGeom(d, ov, W, H);
  const { ty, tickH, tabH, lift: lf, rightPad } = g;
  if (ov.weather) {
    const wy = g.wy, wh = 36, right = W - rightPad;
    ctx.fillStyle = "rgba(6,10,22,0.86)"; ctx.fillRect(0, wy, W, wh);
    ctx.font = `700 18px ${FONT}`;
    const lab = bi(d, "የአየር ሁኔታ", "Weather"); const lw = ctx.measureText(lab).width + 24;
    ctx.fillStyle = "#1b4f9c"; ctx.fillRect(0, wy, lw, wh); ctx.fillStyle = "#fff"; ctx.fillText(lab, 12, wy + wh / 2 + 1);
    const date = dateLabel(d); ctx.font = `600 16px ${FONT}`; const dw = ctx.measureText(date).width + 22;
    ctx.fillStyle = "rgba(255,255,255,0.14)"; ctx.fillRect(right - dw, wy, dw, wh); ctx.fillStyle = "#fff"; ctx.fillText(date, right - dw + 11, wy + wh / 2 + 1);
    const cities = weather?.cities || [];
    if (cities.length) {
      // always show whole city lines: 2 cities per page if they fit, otherwise 1; font shrinks to fit
      const avail = right - dw - lw - 24;
      const line = (c: { name: string; temp: number; text: string }) => `${c.name} ${c.temp}°C ${c.text}`;
      const fits = (txt: string, fs: number) => { ctx.font = `600 ${fs}px ${FONT}`; return ctx.measureText(txt).width <= avail; };
      let per = 2;
      for (let i = 0; i < cities.length; i += 2) if (!fits(cities.slice(i, i + 2).map(line).join("   ·   "), 14)) { per = 1; break; }
      const pages = Math.ceil(cities.length / per), pg = Math.floor(t / 4) % pages, fade = Math.min(1, (t % 4) / 0.35);
      const txt = cities.slice(pg * per, pg * per + per).map(line).join("   ·   ");
      let fs = 18; while (fs > 12 && !fits(txt, fs)) fs--;
      ctx.save(); ctx.beginPath(); ctx.rect(lw + 6, wy, avail + 12, wh); ctx.clip();
      ctx.globalAlpha = fade; ctx.fillStyle = "#e8eefc"; ctx.font = `600 ${fs}px ${FONT}`; ctx.fillText(txt, lw + 16, wy + wh / 2 + 1); ctx.restore();
    }
  }
  if (ov.ticker) {
    const right = W - rightPad;
    // headline bar
    ctx.fillStyle = accent; ctx.fillRect(0, ty, W, tickH);
    ctx.fillStyle = "rgba(0,0,0,0.25)"; ctx.fillRect(0, ty + tickH - 3, W, 3);
    // red label tab with pulsing live dot, sitting on the bar
    const label = tickerLabelOf(d), tabY = ty - tabH;
    ctx.font = `800 21px ${FONT}`;
    const lw = Math.ceil(ctx.measureText(label).width) + 56;
    ctx.fillStyle = "#c4161c"; ctx.fillRect(0, tabY, lw, tabH);
    ctx.beginPath(); ctx.moveTo(lw, tabY); ctx.lineTo(lw + 16, tabY); ctx.lineTo(lw, tabY + tabH); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.globalAlpha = 0.55 + 0.45 * Math.abs(Math.sin(t * 3)); ctx.beginPath(); ctx.arc(20, tabY + tabH / 2, 6, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
    ctx.fillText(label, 36, tabY + tabH / 2 + 1);
    // clock chip in the label row
    if (ov.clock) {
      ctx.font = `800 21px "Inter", ${FONT}`; const tw = ctx.measureText("00:00").width;
      ctx.font = `600 12px ${FONT}`; const sw = ctx.measureText(clockSub(d)).width;
      const cw = tw + sw + 34, cx = right - cw;
      ctx.fillStyle = "#0b0d12"; ctx.fillRect(cx, tabY, cw, tabH);
      ctx.fillStyle = "#fff"; ctx.font = `800 21px "Inter", ${FONT}`; ctx.fillText(`${hh}${blink}${mi}`, cx + 12, tabY + tabH / 2 + 1);
      ctx.font = `600 12px ${FONT}`; ctx.fillStyle = "rgba(255,255,255,0.8)"; ctx.fillText(clockSub(d), cx + 22 + tw, tabY + tabH / 2 + 1);
    }
    // headlines: one at a time, shown in full (wrapped / shrunk to fit), crossfading
    const slides = tickerSlides(d);
    if (!slides.length) slides.push(["TikTok Mizan"]);
    const per = 3.6, i = Math.floor(t / per) % slides.length, ph = t % per;
    const fin = Math.min(1, ph / 0.3), fout = Math.min(1, (per - ph) / 0.25), al = Math.min(fin, fout);
    const maxW = right - 24 - 14;
    const lines = slides[i];
    let items: { txt: string; fs: number }[] = [];
    if (lines.length > 1) {
      lines.slice(0, 2).forEach((l, k) => { const f = fitLine(ctx, l, maxW, k === 0 ? [27, 24, 21, 18] : [21, 19, 17, 15], k === 0 ? 800 : 600, FONT); items.push({ txt: f.txt, fs: f.fs }); });
    } else {
      const f = fitWrap(ctx, lines[0], maxW, [28, 25, 22, 19], 2, 800, FONT); items = f.lines.map((txt) => ({ txt, fs: f.fs }));
    }
    const gap = 4, total = items.reduce((n, it) => n + it.fs * 1.2, 0) + gap * (items.length - 1);
    let yy = ty + (tickH - 3 - total) / 2 + 2 + (1 - fin) * 10;
    ctx.save(); ctx.globalAlpha = al; ctx.fillStyle = "#111";
    items.forEach((it, k) => { ctx.font = `${lines.length > 1 && k === 1 ? 600 : 800} ${it.fs}px ${FONT}`; ctx.fillText(it.txt, 24, yy + it.fs * 0.6); yy += it.fs * 1.2 + gap; });
    ctx.restore();
    // progress dots for the headline carousel
    if (slides.length > 1) { for (let k = 0; k < slides.length && k < 8; k++) { ctx.fillStyle = k === i ? "#111" : "rgba(0,0,0,0.28)"; ctx.beginPath(); ctx.arc(right - 14 - (Math.min(slides.length, 8) - 1 - k) * 12, ty + tickH - 12, 3.5, 0, Math.PI * 2); ctx.fill(); } }
  }
  ctx.restore();
}

/** TV-style name + title lower-third. side "left" anchors at x=pad, "right" mirrors from the right edge. */
export function drawNameBar(ctx: CanvasRenderingContext2D, o: { W: number; y: number; side: "left" | "right"; name: string; title?: string; accent: string; FONT: string; active?: boolean; maxW?: number }) {
  const { W, y, side, name, title, accent, FONT } = o, active = o.active !== false, maxW = o.maxW ?? 330, pad = 30;
  if (!name && !title) return;
  ctx.save(); ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.globalAlpha = active ? 1 : 0.62;
  const fit = (txt: string, weight: number, size: number, min: number) => {
    let fs = size; ctx.font = `${weight} ${fs}px ${FONT}`;
    while (fs > min && ctx.measureText(txt).width > maxW - 56) { fs -= 1; ctx.font = `${weight} ${fs}px ${FONT}`; }
    let t = txt; while (t.length > 3 && ctx.measureText(t).width > maxW - 56) t = t.slice(0, -2) + "…";
    return { t, fs, w: ctx.measureText(t).width };
  };
  const n = name ? fit(name, 800, 32, 20) : null;
  const tt = title ? fit(title, 600, 23, 16) : null;
  const nw = n ? n.w + 50 : 0, tw = tt ? tt.w + 36 : 0;
  const x = side === "left" ? pad : W - pad - Math.max(nw, tw);
  let yy = y;
  if (n) {
    ctx.fillStyle = "#ffffff"; rr(ctx, x, yy, nw, 54, 6); ctx.fill();
    ctx.fillStyle = active ? accent : "#9aa5a0"; ctx.fillRect(x, yy, 9, 54);
    ctx.fillStyle = "#0f3d30"; ctx.font = `800 ${n.fs}px ${FONT}`; ctx.fillText(n.t, x + 24, yy + 28); yy += 58;
  }
  if (tt) {
    ctx.fillStyle = "#0f3d30"; rr(ctx, x, yy, tw, 40, 6); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = `600 ${tt.fs}px ${FONT}`; ctx.fillText(tt.t, x + 18, yy + 21);
  }
  ctx.restore();
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const easeOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
const easeIO = (x: number) => { x = clamp01(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const easeBack = (x: number) => { x = clamp01(x); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };

/** Studio opening animation (INTRO_DUR seconds): brand reveal on dark curtains that part to uncover the studio. */
export function drawIntro(ctx: CanvasRenderingContext2D, o: { W: number; H: number; t: number; d: ProjectData; logo: HTMLImageElement | null; accent: string; FONT: string }) {
  const { W, H, t, d, logo, accent, FONT } = o;
  const iv = introOf(d);
  if (!iv.on || t < 0 || t >= INTRO_DUR) return;
  const wipeStart = 1.45, wp = easeIO((t - wipeStart) / (INTRO_DUR - wipeStart)), half = H / 2;
  const curtain = () => {
    const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, "#05121b"); g.addColorStop(1, "#0b2c23");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // slowly turning light rays
    ctx.save(); ctx.translate(W / 2, H / 2); ctx.rotate(t * 0.35); ctx.globalAlpha = 0.07; ctx.fillStyle = "#ffffff";
    for (let i = 0; i < 6; i++) { ctx.rotate(Math.PI / 3); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-90, -H); ctx.lineTo(90, -H); ctx.closePath(); ctx.fill(); }
    ctx.restore();
    // brand bars sliding in (cyan / magenta / accent)
    const bars = ["#25F4EE", "#FE2C55", accent];
    bars.forEach((c, k) => { const p = easeOut((t - 0.05 - k * 0.09) / 0.55), bw = W * 0.62 * p; ctx.fillStyle = c; ctx.fillRect(W / 2 - bw / 2, H / 2 + 118 + k * 14, bw, 8); });
    // wordmark / uploaded logo pops in
    const pop = 0.55 + 0.45 * easeBack((t - 0.1) / 0.6), al = clamp01((t - 0.1) / 0.3);
    ctx.save(); ctx.translate(W / 2, H / 2 - 20); ctx.scale(pop, pop); ctx.globalAlpha = al; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    if (logo && logo.width) {
      const lw = Math.min(460, (logo.width / logo.height) * 220), lh = (logo.height / logo.width) * lw;
      ctx.drawImage(logo, -lw / 2, -lh / 2, lw, lh);
    } else {
      const parts = iv.text.trim().split(/\s+/), top = parts.length > 1 ? parts.slice(0, -1).join(" ") : "", main = parts[parts.length - 1].toUpperCase();
      ctx.shadowColor = accent; ctx.shadowBlur = 28;
      if (top) { ctx.fillStyle = "rgba(255,255,255,0.88)"; ctx.font = `800 40px "Inter", ${FONT}`; ctx.fillText(top.toUpperCase(), 0, -78); }
      let fs = 132; ctx.font = `900 ${fs}px "Inter", ${FONT}`;
      while (fs > 56 && ctx.measureText(main).width > W - 90) { fs -= 6; ctx.font = `900 ${fs}px "Inter", ${FONT}`; }
      ctx.fillStyle = "#ffffff"; ctx.fillText(main, 0, top ? 8 : 0);
    }
    ctx.restore();
    // subtitle line
    if (iv.sub) { ctx.save(); ctx.globalAlpha = clamp01((t - 0.55) / 0.35); ctx.fillStyle = accent; ctx.font = `700 38px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(iv.sub, W / 2, H / 2 + 80); ctx.restore(); }
    // light sweep across the title
    const sw = (t - 0.7) / 0.7;
    if (sw > 0 && sw < 1) { const x = -200 + sw * (W + 400), gg = ctx.createLinearGradient(x - 80, 0, x + 80, 0); gg.addColorStop(0, "rgba(255,255,255,0)"); gg.addColorStop(0.5, "rgba(255,255,255,0.22)"); gg.addColorStop(1, "rgba(255,255,255,0)"); ctx.fillStyle = gg; ctx.fillRect(0, H / 2 - 150, W, 300); }
  };
  ctx.save(); ctx.translate(0, -wp * half); ctx.beginPath(); ctx.rect(0, 0, W, half); ctx.clip(); curtain(); ctx.restore();
  ctx.save(); ctx.translate(0, wp * half); ctx.beginPath(); ctx.rect(0, half, W, half); ctx.clip(); curtain(); ctx.restore();
}

/** Break up a headline into at most `n` lines that fit `maxW` (canvas font must be set by the caller). */
function fitLines(ctx: CanvasRenderingContext2D, text: string, maxW: number, n: number): string[] {
  const words = text.split(/\s+/).filter(Boolean), out: string[] = []; let cur = "";
  for (const w of words) {
    const tryLine = cur ? cur + " " + w : w;
    if (ctx.measureText(tryLine).width > maxW && cur) { out.push(cur); cur = w; } else cur = tryLine;
  }
  if (cur) out.push(cur);
  if (out.length > n) { const keep = out.slice(0, n); keep[n - 1] = keep[n - 1].replace(/\s*\S*$/, "") + "…"; return keep; }
  return out;
}

/**
 * Multi-story bulletin graphics, TV-newsroom style:
 *  - a full-screen branded wipe ("NEXT STORY 2/4" + headline) when a new story starts (hides the camera / photo switch),
 *  - a headline strip (chyron) with the story number that slides in under the wipe and stays a few seconds.
 * `tt` = seconds since the story's first line started.
 */
export function drawStoryChrome(ctx: CanvasRenderingContext2D, o: { W: number; H: number; tt: number; n: number; total: number; title: string; logo: HTMLImageElement | null; accent: string; FONT: string; d: ProjectData; stripY: number }) {
  const { W, H, tt, n, total, title, logo, accent, FONT, d, stripY } = o;
  if (tt < 0 || !title) return;
  const WIPE = 1.15;
  const am = langShow(d).am || !langShow(d).en;
  // ---- full-screen wipe: sweeps in (0..0.3), holds with the headline (0.3..0.72), sweeps out (0.72..1.15)
  if (tt < WIPE) {
    const inP = easeOut(tt / 0.3), outP = easeIO((tt - 0.72) / (WIPE - 0.72));
    const x0 = tt < 0.72 ? 0 : W * outP, x1 = tt < 0.3 ? W * inP : W;
    if (x1 > x0) {
      ctx.save(); ctx.beginPath(); ctx.rect(x0, 0, x1 - x0, H); ctx.clip();
      const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, "#05121b"); g.addColorStop(1, "#0b2c23");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      // diagonal light bands
      ctx.globalAlpha = 0.08; ctx.fillStyle = "#fff";
      for (let i = -2; i < 6; i++) { ctx.beginPath(); ctx.moveTo(i * 200 + tt * 160, 0); ctx.lineTo(i * 200 + 90 + tt * 160, 0); ctx.lineTo(i * 200 - 260 + tt * 160, H); ctx.lineTo(i * 200 - 350 + tt * 160, H); ctx.closePath(); ctx.fill(); }
      ctx.globalAlpha = 1;
      // leading edge bars (cyan / magenta / accent)
      if (tt < 0.72) [["#25F4EE", 0], ["#FE2C55", 14], [accent, 28]].forEach(([c, off]) => { ctx.fillStyle = c as string; ctx.fillRect(x1 - 10 - (off as number), 0, 10, H); });
      else [["#25F4EE", 0], ["#FE2C55", 14], [accent, 28]].forEach(([c, off]) => { ctx.fillStyle = c as string; ctx.fillRect(x0 + (off as number), 0, 10, H); });
      // content (fades in as the wipe closes)
      const a = clamp01((tt - 0.18) / 0.15) * (1 - clamp01((tt - 0.62) / 0.1));
      ctx.globalAlpha = a; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      const cy = H * 0.4;
      if (logo && logo.width) { const r = 62; ctx.save(); ctx.beginPath(); ctx.arc(W / 2, cy - 250, r, 0, Math.PI * 2); ctx.clip(); const s = Math.max((2 * r) / logo.width, (2 * r) / logo.height); ctx.drawImage(logo, W / 2 - (logo.width * s) / 2, cy - 250 - (logo.height * s) / 2, logo.width * s, logo.height * s); ctx.restore(); ctx.strokeStyle = accent; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(W / 2, cy - 250, r + 3, 0, Math.PI * 2); ctx.stroke(); }
      ctx.fillStyle = accent; ctx.font = `800 34px "Inter", ${FONT}`;
      const lab = (am ? "ቀጣይ ዜና" : "NEXT STORY") + `  ${n}/${total}`; const lw = ctx.measureText(lab).width + 56;
      roundRectPath(ctx, W / 2 - lw / 2, cy - 150, lw, 58, 29); ctx.fill();
      ctx.fillStyle = "#111"; ctx.fillText(lab, W / 2, cy - 120);
      ctx.fillStyle = "#fff"; ctx.font = `800 58px ${FONT}`;
      const ls = fitLines(ctx, title, W - 120, 4);
      ls.forEach((l, i) => ctx.fillText(l, W / 2, cy - 20 + i * 76));
      ctx.fillStyle = accent; ctx.fillRect(W / 2 - 70, cy - 20 + ls.length * 76 + 8, 140, 6);
      ctx.restore();
    }
  }
  // ---- headline strip (chyron): number tab + headline, slides in after the wipe, leaves after ~5 s
  const t0 = 0.85, t1 = 5.6;
  if (tt >= t0 && tt < t1) {
    const inP = easeOut((tt - t0) / 0.4), outP = clamp01((tt - (t1 - 0.4)) / 0.4);
    const x = -W * (1 - inP) - W * outP, h = 64, tabW = 78, left = 36;
    ctx.save(); ctx.textBaseline = "middle"; ctx.textAlign = "left";
    ctx.font = `800 31px ${FONT}`;
    const ls = fitLines(ctx, title, W - 72 - tabW - 36, 1), txt = ls[0] || title;
    const tw = Math.min(W - 72 - tabW, ctx.measureText(txt).width + 44);
    ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowBlur = 14;
    ctx.fillStyle = accent; ctx.fillRect(left + x, stripY, tabW, h);
    ctx.fillStyle = "rgba(8,16,26,0.92)"; ctx.fillRect(left + x + tabW, stripY, tw, h);
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#111"; ctx.font = `900 34px "Inter", ${FONT}`; ctx.textAlign = "center"; ctx.fillText(`${n}/${total}`, left + x + tabW / 2, stripY + h / 2 + 1);
    ctx.fillStyle = "#fff"; ctx.font = `800 31px ${FONT}`; ctx.textAlign = "left"; ctx.fillText(txt, left + x + tabW + 22, stripY + h / 2 + 1);
    ctx.fillStyle = "#FE2C55"; ctx.fillRect(left + x + tabW, stripY + h - 4, tw, 4);
    ctx.restore();
  }
}
function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
