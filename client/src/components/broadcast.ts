// Broadcast overlay for TikTok Mizan: brand logo (top-right), live clock + Ethiopian date,
// weather strip for major Ethiopian cities, and a red/yellow scrolling breaking-news ticker.
import { type ProjectData, bi, langShow, introOf, INTRO_DUR, realOther, hookSecsOf, isLockedStudio, stripSource } from "@/lib/studio";
import { channelsOf, channelItemWidth, drawChannelItem } from "@shared/tickerChannels";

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
  const am = [d.script?.title || d.topic || "", ...(d.tickerItems || [])].map((x) => stripSource(x));
  const en = d.i18n?.ticker || [];
  const tl = d.textLang || "main";
  return am.map((a, i) => {
    const o = realOther(d, a, en[i]);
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
/** Top margin that keeps badges and the logo below TikTok's top bar (Following / For You, search). */
export const safeTop = (d: { safeArea?: boolean }) => ((d.safeArea ?? true) ? 40 : 0);
export function stackGeom(d: ProjectData, ov: { ticker: boolean; weather: boolean }, W: number, H: number) {
  // locked 9:16 studio: a compact stack (smaller bars, smaller lift) so the whole graphics block stays in the lower
  // part of the frame and never pushes into the studio / the anchor
  const compact = isLockedStudio(d);
  const safe = d.safeArea ?? true, lift = safe ? (compact ? 150 : SAFE_LIFT) : 0, tickH = compact ? 58 : 84, tabH = compact ? 28 : 34, wh = compact ? 30 : 36;
  const bot = compact ? 24 : 34;
  const ty = H - bot - lift - tickH;
  const wy = ov.ticker ? ty - tabH - (wh + 2) : H - 52 - lift;
  const top = ov.weather ? wy : ov.ticker ? ty - tabH : H - bot - lift;
  return { lift, tickH, tabH, ty, wy, top, wh, compact, rightPad: safe ? 104 : 0 };
}
const ETH_C = /[\u1200-\u139f\u2d80-\u2ddf\uab00-\uab2f]/g;
const ethOf = (x: string) => { const l = x.replace(/[\s\d!-\/:-@[-`{-~\u1360-\u1368\u00ab\u00bb\u2013-\u201d\u2026]/g, ""); return l.length ? (l.match(ETH_C) || []).length / l.length : 0; };
/** Bold Amharic headlines for the crawl: the project's own extra headlines plus the hourly
 *  "የዓለምና የኢትዮጵያ ትኩስ ክስተቶች" feed. English lines, English sub-headlines in brackets and source tags are dropped. */
export function crawlHeads(d: ProjectData, live: string[] = []): string[] {
  const active = stripSource(d.script?.title || d.topic || "");
  const seen = new Set<string>([active]);
  const out: string[] = [];
  for (const raw of [...(d.tickerItems || []), ...live]) {
    const r0 = stripSource(String(raw || "")).replace(/\s+/g, " ").trim();
    // an English headline the creator picked stays as it is; Amharic ones lose English brackets / sub-headlines
    let h = ethOf(r0) < 0.6 ? r0 : r0.replace(/\s*[([][^)\]]*[A-Za-z][^)\]]*[)\]]\s*/g, " ")   // "(English …)" / "[BBC]"
      .replace(/\s+[-–—|]\s+[A-Za-z][^\u1200-\u139f]*$/, "")                        // " — English sub-headline"
      .replace(/\s+/g, " ").trim();
    if (!h || seen.has(h)) continue;
    seen.add(h); out.push(h);
    if (out.length >= 12) break;
  }
  return out;
}

/** Headline slides: one slide = 1 line (single language) or 2 lines (main + translation). */
export function tickerSlides(d: ProjectData): string[][] {
  const am = [d.script?.title || d.topic || "", ...(d.tickerItems || [])].map((x) => stripSource(x));
  const en = d.i18n?.ticker || [], tl = d.textLang || "main";
  const out: string[][] = [];
  am.forEach((a, i) => {
    const o = realOther(d, a, en[i]);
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

export function drawBroadcast(ctx: CanvasRenderingContext2D, o: { W: number; H: number; t: number; d: ProjectData; ov: Ov; logo: HTMLImageElement | null; weather: Weather | null; accent: string; FONT: string; avoidLeft?: number; liveHeads?: string[] }) {
  const { W, H, t, d, ov, logo, weather, accent, FONT } = o;
  ctx.save(); ctx.textBaseline = "middle"; ctx.textAlign = "left";
  // ---- brand logo, top-right (uploaded logo, or the TikTok Mizan wordmark)
  const st = safeTop(d);
  let logoBottom = 24 + st;
  if (ov.logo) {
    let sc = Math.max(0.3, Math.min(2.6, d.logoScale ?? 1.6));
    const xR = W - 24;
    // room left of the logo on the top row (NEWS / LIVE chips sit at the top-left)
    const room = o.avoidLeft ? xR - o.avoidLeft - 14 : Infinity;
    // natural (scale 1) width of the logo, to keep the chosen size whenever it fits
    let base = 150;
    if (logo && logo.width) base = Math.abs(logo.width / logo.height - 1) < 0.12 ? 104 : Math.min(150, (logo.width / logo.height) * 74);
    else {
      const parts = (ov.brandText || "Mizan Media").trim().split(/\s+/);
      ctx.font = `900 34px "Inter", ${FONT}`; const mw = ctx.measureText(parts[parts.length - 1].toUpperCase()).width;
      ctx.font = `700 15px "Inter", ${FONT}`; const tw = parts.length > 1 ? ctx.measureText(parts.slice(0, -1).join(" ").toUpperCase()).width : 0;
      base = Math.max(mw, tw) + 34;
    }
    let yT = 16 + st;
    if (base * sc > room) {
      if (room / base >= 0.75) sc = room / base; // shrink a little so it sits beside the chips
      else yT = 94 + st;                            // no room on the top row: keep the size, move below the chips
    }
    if (logo && logo.width) {
      const lw = Math.min(150 * sc, (logo.width / logo.height) * 74 * sc), lh = (logo.height / logo.width) * lw;
      ctx.globalAlpha = 0.97;
      if (/mizan-logo-master/.test((logo as any).src || "")) { // LOCKED master emblem: whole image, 1:1, never cropped or clipped
        const sz = 104 * sc;
        ctx.globalAlpha = 1; ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
        ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowBlur = 10; ctx.drawImage(logo, xR - sz, yT, sz, sz); ctx.restore(); logoBottom = yT + sz;
      } else if (Math.abs(logo.width / logo.height - 1) < 0.12) { // square emblem → round medallion (no black box)
        const sz = 104 * sc, cx = xR - sz / 2, cy = yT + sz / 2, cw = logo.width * 0.84, ch = logo.height * 0.84;
        ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, sz / 2, 0, Math.PI * 2); ctx.clip();
        ctx.drawImage(logo, (logo.width - cw) / 2, (logo.height - ch) / 2, cw, ch, cx - sz / 2, cy - sz / 2, sz, sz); ctx.restore();
        ctx.beginPath(); ctx.arc(cx, cy, sz / 2, 0, Math.PI * 2); ctx.strokeStyle = "#E0B53A"; ctx.lineWidth = 3; ctx.stroke(); logoBottom = yT + sz;
      } else { ctx.drawImage(logo, xR - lw, yT, lw, lh); logoBottom = yT + lh; }
      ctx.globalAlpha = 1;
    } else {
      const parts = (ov.brandText || "Mizan Media").trim().split(/\s+/);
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
    const wy = g.wy, wh = g.wh, right = W - rightPad, cs = g.compact ? 0.84 : 1;
    ctx.fillStyle = "rgba(6,10,22,0.86)"; ctx.fillRect(0, wy, W, wh);
    ctx.font = `700 ${Math.round(18 * cs)}px ${FONT}`;
    const lab = bi(d, "የአየር ሁኔታ", "Weather"); const lw = ctx.measureText(lab).width + 24;
    ctx.fillStyle = "#1b4f9c"; ctx.fillRect(0, wy, lw, wh); ctx.fillStyle = "#fff"; ctx.fillText(lab, 12, wy + wh / 2 + 1);
    const date = dateLabel(d); ctx.font = `600 ${Math.round(16 * cs)}px ${FONT}`; const dw = ctx.measureText(date).width + 22;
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
      let fs = Math.round(18 * cs); while (fs > 11 && !fits(txt, fs)) fs--;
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
    // while the opening BREAKING NEWS lower-third is up, the crawl is labelled "latest" so the tag is not shown twice
    const social = d.tickerMode === "social";
    const label = social ? bi(d, "ይከተሉን", "FOLLOW US") : t < hookSecsOf(d) && !d.tickerLabel ? bi(d, "ትኩስ ዜናዎች", "LATEST") : tickerLabelOf(d), tabY = ty - tabH;
    ctx.font = `800 ${g.compact ? 17 : 21}px ${FONT}`;
    const lw = Math.ceil(ctx.measureText(label).width) + (g.compact ? 44 : 56);
    ctx.fillStyle = "#c4161c"; ctx.fillRect(0, tabY, lw, tabH);
    ctx.beginPath(); ctx.moveTo(lw, tabY); ctx.lineTo(lw + 16, tabY); ctx.lineTo(lw, tabY + tabH); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.globalAlpha = 0.55 + 0.45 * Math.abs(Math.sin(t * 3)); ctx.beginPath(); ctx.arc(g.compact ? 16 : 20, tabY + tabH / 2, g.compact ? 5 : 6, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
    ctx.fillText(label, g.compact ? 28 : 36, tabY + tabH / 2 + 1);
    // clock chip in the label row
    if (ov.clock) {
      ctx.font = `800 ${g.compact ? 17 : 21}px "Inter", ${FONT}`; const tw = ctx.measureText("00:00").width;
      ctx.font = `600 12px ${FONT}`; const sw = ctx.measureText(clockSub(d)).width;
      const cw = tw + sw + 34, cx = right - cw;
      ctx.fillStyle = "#0b0d12"; ctx.fillRect(cx, tabY, cw, tabH);
      ctx.fillStyle = "#fff"; ctx.font = `800 ${g.compact ? 17 : 21}px "Inter", ${FONT}`; ctx.fillText(`${hh}${blink}${mi}`, cx + 12, tabY + tabH / 2 + 1);
      ctx.font = `600 12px ${FONT}`; ctx.fillStyle = "rgba(255,255,255,0.8)"; ctx.fillText(clockSub(d), cx + 22 + tw, tabY + tabH / 2 + 1);
    }
    // live headlines: one continuous right-to-left crawl of bold Amharic headlines for the whole video,
    // clipped before TikTok's right-side buttons
    // only the headlines the creator picked (no automatic feed) — or, in "our channels" mode, her channels with icons
    const heads = social ? [] : crawlHeads(d);
    const chans = social ? channelsOf(d.tickerChannels) : [];
    if (chans.length) {
      ctx.save();
      ctx.beginPath(); ctx.rect(10, ty, right - 10, tickH - 3); ctx.clip();
      const font = `800 ${g.compact ? 21 : 26}px ${FONT}`, ih = (tickH - 3) * 0.78;
      ctx.font = font; const sep = "   •   ", sepW = ctx.measureText(sep).width;
      const widths = chans.map((c) => channelItemWidth(ctx, c, ih, font)), loop = widths.reduce((a, b) => a + b + sepW, 0);
      const off = (t * 85) % loop, y = ty + (tickH - 3) / 2 + 1;
      let x = 22 - off;
      for (let rep = 0; x < right && rep < 40; rep++) {
        for (let k = 0; k < chans.length && x < right; k++) {
          if (x + widths[k] > 10) drawChannelItem(ctx, chans[k], x, y, ih, font, "#111");
          x += widths[k];
          if (x + sepW > 10) { ctx.font = font; ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.fillStyle = "#b3261e"; ctx.fillText(sep, x, y); }
          x += sepW;
        }
      }
      ctx.restore();
    } else if (heads.length) {
      ctx.save();
      ctx.beginPath(); ctx.rect(10, ty, right - 10, tickH - 3); ctx.clip();
      ctx.font = `800 ${g.compact ? 22 : 28}px ${FONT}`; ctx.fillStyle = "#111"; ctx.textBaseline = "middle";
      const sep = "   ◆   ", sepW = ctx.measureText(sep).width;
      const widths = heads.map((h) => ctx.measureText(h).width), loop = widths.reduce((a, b) => a + b + sepW, 0);
      const speed = 95, off = (t * speed) % loop;
      let x = 22 - off; const y = ty + (tickH - 3) / 2 + 1;
      // draw enough copies to cover the bar
      for (let rep = 0; x < right && rep < 40; rep++) {
        for (let k = 0; k < heads.length && x < right; k++) {
          if (x + widths[k] > 10) ctx.fillText(heads[k], x, y);
          x += widths[k];
          if (x + sepW > 10) { ctx.fillStyle = "#b3261e"; ctx.fillText(sep, x, y); ctx.fillStyle = "#111"; }
          x += sepW;
        }
      }
      ctx.restore();
    } else {
    // headlines: one at a time, shown in full (wrapped / shrunk to fit), crossfading
    const slides = tickerSlides(d);
    if (!slides.length) slides.push(["ሚዛን ሚዲያ"]);
    const per = 3.6, i = Math.floor(t / per) % slides.length, ph = t % per;
    const fin = Math.min(1, ph / 0.3), fout = Math.min(1, (per - ph) / 0.25), al = Math.min(fin, fout);
    const maxW = right - 24 - 14;
    const lines = slides[i];
    let items: { txt: string; fs: number }[] = [];
    if (lines.length > 1) {
      lines.slice(0, 2).forEach((l, k) => { const f = fitLine(ctx, l, maxW, g.compact ? (k === 0 ? [20, 18, 16] : [15, 14, 13]) : k === 0 ? [27, 24, 21, 18] : [21, 19, 17, 15], k === 0 ? 800 : 600, FONT); items.push({ txt: f.txt, fs: f.fs }); });
    } else {
      const f = fitWrap(ctx, lines[0], maxW, g.compact ? [22, 20, 18, 16] : [28, 25, 22, 19], g.compact ? 1 : 2, 800, FONT); items = f.lines.map((txt) => ({ txt, fs: f.fs }));
    }
    const gap = 4, total = items.reduce((n, it) => n + it.fs * 1.2, 0) + gap * (items.length - 1);
    let yy = ty + (tickH - 3 - total) / 2 + 2 + (1 - fin) * 10;
    ctx.save(); ctx.globalAlpha = al; ctx.fillStyle = "#111";
    items.forEach((it, k) => { ctx.font = `${lines.length > 1 && k === 1 ? 600 : 800} ${it.fs}px ${FONT}`; ctx.fillText(it.txt, 24, yy + it.fs * 0.6); yy += it.fs * 1.2 + gap; });
    ctx.restore();
    // progress dots for the headline carousel
    if (slides.length > 1) { for (let k = 0; k < slides.length && k < 8; k++) { ctx.fillStyle = k === i ? "#111" : "rgba(0,0,0,0.28)"; ctx.beginPath(); ctx.arc(right - 14 - (Math.min(slides.length, 8) - 1 - k) * 12, ty + tickH - 12, 3.5, 0, Math.PI * 2); ctx.fill(); } }
    }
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

/** Studio opening sting (INTRO_DUR seconds), like a network ident on CNN / BBC / Al Jazeera: the live studio stays
 *  visible the whole time; a glass band with the channel mark sweeps across mid-frame and folds away.
 *  Frame 0 is left clean, so the paused cover / exported thumbnail shows the real studio with its lower-third. */
export function drawIntro(ctx: CanvasRenderingContext2D, o: { W: number; H: number; t: number; d: ProjectData; logo: HTMLImageElement | null; accent: string; FONT: string }) {
  const { W, H, t, d, logo, accent, FONT } = o;
  const iv = introOf(d);
  if (!iv.on || t <= 0.04 || t >= INTRO_DUR) return;
  const open = easeOut((t - 0.04) / 0.35), close = easeIO((t - (INTRO_DUR - 0.45)) / 0.45);
  const bandH = 300 * open * (1 - close), cy = H * 0.36;
  if (bandH < 2) return;
  ctx.save();
  // glass band
  ctx.beginPath(); ctx.rect(0, cy - bandH / 2, W, bandH); ctx.clip();
  const g = ctx.createLinearGradient(0, cy - 150, 0, cy + 150); g.addColorStop(0, "rgba(4,14,24,0.88)"); g.addColorStop(0.5, "rgba(8,30,28,0.92)"); g.addColorStop(1, "rgba(4,14,24,0.88)");
  ctx.fillStyle = g; ctx.fillRect(0, cy - 150, W, 300);
  // brand rules top / bottom (cyan / magenta / accent)
  ["#25F4EE", "#FE2C55", accent].forEach((c, k) => {
    const p = easeOut((t - 0.12 - k * 0.08) / 0.5), bw = W * p;
    ctx.fillStyle = c; ctx.fillRect(k % 2 ? W - bw : 0, cy - 150 + k * 5, bw, 4); ctx.fillRect(k % 2 ? 0 : W - bw, cy + 146 - k * 5, bw, 4);
  });
  // channel mark
  const pop = 0.7 + 0.3 * easeBack((t - 0.2) / 0.55), al = clamp01((t - 0.2) / 0.3);
  ctx.save(); ctx.translate(W / 2, cy - 14); ctx.scale(pop, pop); ctx.globalAlpha = al; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  if (logo && logo.width) {
    const lh = 170, lw = Math.min(W - 120, (logo.width / logo.height) * lh), lh2 = (logo.height / logo.width) * lw;
    ctx.drawImage(logo, -lw / 2, -lh2 / 2, lw, lh2);
  } else {
    const parts = iv.text.trim().split(/\s+/), top = parts.length > 1 ? parts.slice(0, -1).join(" ") : "", main = parts[parts.length - 1].toUpperCase();
    ctx.shadowColor = accent; ctx.shadowBlur = 22;
    if (top) { ctx.fillStyle = "rgba(255,255,255,0.9)"; ctx.font = `800 34px "Inter", ${FONT}`; ctx.fillText(top.toUpperCase(), 0, -62); }
    let fs = 110; ctx.font = `900 ${fs}px "Inter", ${FONT}`;
    while (fs > 50 && ctx.measureText(main).width > W - 100) { fs -= 6; ctx.font = `900 ${fs}px "Inter", ${FONT}`; }
    ctx.fillStyle = "#ffffff"; ctx.fillText(main, 0, top ? 6 : 0);
  }
  ctx.restore();
  if (iv.sub) { ctx.globalAlpha = clamp01((t - 0.5) / 0.3); ctx.fillStyle = accent; ctx.font = `700 32px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(iv.sub, W / 2, cy + 104); ctx.globalAlpha = 1; }
  // light sweep
  const sw = (t - 0.6) / 0.8;
  if (sw > 0 && sw < 1) { const x = -200 + sw * (W + 400), gg = ctx.createLinearGradient(x - 90, 0, x + 90, 0); gg.addColorStop(0, "rgba(255,255,255,0)"); gg.addColorStop(0.5, "rgba(255,255,255,0.2)"); gg.addColorStop(1, "rgba(255,255,255,0)"); ctx.fillStyle = gg; ctx.fillRect(0, cy - 150, W, 300); }
  ctx.restore();
}
