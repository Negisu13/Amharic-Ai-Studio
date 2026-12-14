// Broadcast overlay for TikTok Mizan: brand logo (top-right), live clock + Ethiopian/Gregorian date,
// weather strip for major Ethiopian cities, and a bilingual red/yellow scrolling breaking-news ticker.
import type { ProjectData } from "@/lib/studio";


export type Weather = { cities: { name: string; temp: number; text: string }[]; observed_at: string };
export type DisplayLang = "am" | "en" | "both";
type Ov = { logo: boolean; brandText: string; clock: boolean; weather: boolean; ticker: boolean };


const ET_MONTHS = ["መስከረም", "ጥቅምት", "ኅዳር", "ታኅሣሥ", "ጥር", "የካቲት", "መጋቢት", "ሚያዝያ", "ግንቦት", "ሰኔ", "ሐምሌ", "ነሐሴ", "ጳጉሜ"];
const ET_DAYS = ["እሑድ", "ሰኞ", "ማክሰኞ", "ረቡዕ", "ሐሙስ", "ዓርብ", "ቅዳሜ"];
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const EN_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];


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
  const n = new Date();
  return new Date(n.getTime() + (n.getTimezoneOffset() + 180) * 60000);
}


export function etDateLabel() {
  const a = addisNow(), e = toEthiopian(a);
  return `${ET_DAYS[a.getDay()]} ${ET_MONTHS[e.month - 1]} ${e.day}, ${e.year} ዓ.ም.`;
}


export function enDateLabel() {
  const a = addisNow();
  return `${EN_DAYS[a.getDay()]}, ${EN_MONTHS[a.getMonth()]} ${a.getDate()}, ${a.getFullYear()}`;
}


function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}


export function drawBroadcast(
  ctx: CanvasRenderingContext2D,
  o: { W: number; H: number; t: number; d: ProjectData; ov: Ov; logo: HTMLImageElement | null; weather: Weather | null; accent: string; FONT: string }
) {
  const { W, H, t, d, ov, logo, weather, accent, FONT } = o;
  // የቋንቋ አማራጭ: "am" (አማርኛ), "en" (እንግሊዝኛ), ወይም "both" (ሁለቱም)
  const lang: DisplayLang = (d as any).displayLang || "both";
  const showAm = lang === "am" || lang === "both";
  const showEn = lang === "en" || lang === "both";


  ctx.save();
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";


  // ---- 1. የጣቢያው ሎጎ (ተለቅ ተደርጎ የተስተካከለ)
  let logoBottom = 60;
  if (ov.logo) {
    const xR = W - 26, yT = 48;
    if (logo && logo.width) {
      // ከቀድሞው 74px ወደ 125px ተለቅ ተደርጓል
      const lw = Math.min(230, (logo.width / logo.height) * 125);
      const lh = (logo.height / logo.width) * lw;
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.45)";
      ctx.shadowBlur = 12;
      ctx.globalAlpha = 0.98;
      ctx.drawImage(logo, xR - lw, yT, lw, lh);
      ctx.restore();
      logoBottom = yT + lh;
    } else {
      const parts = (ov.brandText || "TikTok Mizan").trim().split(/\s+/);
      const top = parts.length > 1 ? parts.slice(0, -1).join(" ") : "";
      const main = parts[parts.length - 1].toUpperCase();
      ctx.font = `900 40px "Inter", ${FONT}`; const mw = ctx.measureText(main).width;
      ctx.font = `700 18px "Inter", ${FONT}`; const tw = top ? ctx.measureText(top.toUpperCase()).width : 0;
      const bw = Math.max(mw, tw) + 42, bh = top ? 82 : 64, x = xR - bw;
      ctx.fillStyle = "rgba(6,8,14,0.78)"; rr(ctx, x, yT, bw, bh, 12); ctx.fill();
      ctx.strokeStyle = accent; ctx.lineWidth = 3; rr(ctx, x, yT, bw, bh, 12); ctx.stroke();
      ctx.fillStyle = "#25F4EE"; ctx.fillRect(x + 10, yT + 12, 5, bh - 24);
      ctx.fillStyle = "#FE2C55"; ctx.fillRect(x + 17, yT + 12, 5, bh - 24);
      if (top) {
        ctx.fillStyle = "rgba(255,255,255,0.88)"; ctx.font = `700 18px "Inter", ${FONT}`;
        ctx.fillText(top.toUpperCase(), x + 30, yT + 22);
      }
      ctx.fillStyle = "#fff"; ctx.font = `900 40px "Inter", ${FONT}`;
      ctx.fillText(main, x + 30, yT + (top ? 55 : bh / 2 + 1));
      logoBottom = yT + bh;
    }
  }


  // ---- 2. የቀጥታ ሰዓት (Addis Ababa)
  const a = addisNow();
  const hh = String(a.getHours()).padStart(2, "0"), mi = String(a.getMinutes()).padStart(2, "0");
  const blink = Math.floor(t * 2) % 2 === 0 ? ":" : " ";
  const cityLabel = lang === "en" ? "ADDIS ABABA" : lang === "am" ? "አዲስ አበባ" : "አዲስ / ADDIS";


  if (ov.clock && !ov.ticker) {
    ctx.font = `800 26px "Inter", ${FONT}`; const txt = `${hh}${blink}${mi}`;
    ctx.font = `600 14px ${FONT}`; const sw = ctx.measureText(cityLabel).width;
    ctx.font = `800 26px "Inter", ${FONT}`;
    const bw = Math.max(ctx.measureText("00:00").width, sw) + 28, x = W - 26 - bw, y = logoBottom + 10;
    ctx.fillStyle = "#b3261e"; rr(ctx, x, y, bw, 58, 8); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.fillText(txt, x + bw / 2, y + 22);
    ctx.font = `600 14px ${FONT}`; ctx.fillText(cityLabel, x + bw / 2, y + 45); ctx.textAlign = "left";
  }


  // ---- 3. የአየር ሁኔታ እና ቀን ማሳያ (በአማርኛ / በእንግሊዝኛ / በሁለቱም)
  const tickH = 62, ty = H - 96;
  if (ov.weather) {
    const wy = ov.ticker ? ty - 38 : H - 52, wh = 36;
    ctx.fillStyle = "rgba(6,10,22,0.85)"; ctx.fillRect(0, wy, W, wh);
    ctx.font = `700 16px ${FONT}`;
    const lab = lang === "en" ? "WEATHER" : lang === "am" ? "የአየር ሁኔታ" : (Math.floor(t / 5) % 2 === 0 ? "የአየር ሁኔታ" : "WEATHER");
    const lw = ctx.measureText(lab).width + 22;
    ctx.fillStyle = "#1b4f9c"; ctx.fillRect(0, wy, lw, wh);
    ctx.fillStyle = "#fff"; ctx.fillText(lab, 11, wy + wh / 2 + 1);


    const date = lang === "en" ? enDateLabel() : lang === "am" ? etDateLabel() : (Math.floor(t / 5) % 2 === 0 ? etDateLabel() : enDateLabel());
    ctx.font = `600 16px ${FONT}`; const dw = ctx.measureText(date).width + 22;
    ctx.fillStyle = "rgba(255,255,255,0.12)"; ctx.fillRect(W - dw, wy, dw, wh);
    ctx.fillStyle = "#fff"; ctx.fillText(date, W - dw + 11, wy + wh / 2 + 1);


    const cities = weather?.cities || [];
    if (cities.length) {
      const per = 2, pages = Math.ceil(cities.length / per), pg = Math.floor(t / 4) % pages, fade = Math.min(1, (t % 4) / 0.35);
      const txt = cities.slice(pg * per, pg * per + per).map((c) => `${c.name} ${c.temp}°C ${c.text}`).join("   ·   ");
      ctx.save(); ctx.beginPath(); ctx.rect(lw + 6, wy, W - lw - dw - 12, wh); ctx.clip();
      ctx.globalAlpha = fade; ctx.fillStyle = "#e8eefc"; ctx.font = `600 17px ${FONT}`;
      ctx.fillText(txt, lw + 14, wy + wh / 2 + 1); ctx.restore();
    }
  }


  // ---- 4. ሰበር ዜና (Breaking News Ticker — ባለሁለት ቋንቋ)
  if (ov.ticker) {
    const amLabel = d.tickerLabel || "ሰበር ዜና";
    const enLabel = (d as any).tickerLabelEn || "BREAKING";
    const label = lang === "en" ? enLabel : lang === "am" ? amLabel : (Math.floor(t / 4) % 2 === 0 ? amLabel : enLabel);


    ctx.font = `800 24px ${FONT}`;
    const lw = Math.ceil(ctx.measureText(label).width) + 58;
    ctx.fillStyle = accent; ctx.fillRect(0, ty, W, tickH);
    ctx.fillStyle = "#c4161c"; ctx.fillRect(0, ty, lw, tickH);
    ctx.beginPath(); ctx.moveTo(lw, ty); ctx.lineTo(lw + 18, ty); ctx.lineTo(lw, ty + tickH); ctx.closePath(); ctx.fill();


    ctx.fillStyle = "#fff"; ctx.globalAlpha = 0.55 + 0.45 * Math.abs(Math.sin(t * 3));
    ctx.beginPath(); ctx.arc(22, ty + tickH / 2, 7, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
    ctx.fillText(label, 38, ty + tickH / 2 + 1);


    let cw = 0;
    if (ov.clock) {
      ctx.font = `800 25px "Inter", ${FONT}`;
      cw = Math.max(ctx.measureText("00:00").width, 84) + 26;
      ctx.fillStyle = "#0b0d12"; ctx.fillRect(W - cw, ty, cw, tickH);
      ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.fillText(`${hh}${blink}${mi}`, W - cw / 2, ty + 23);
      ctx.font = `600 12px ${FONT}`; ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.fillText(cityLabel, W - cw / 2, ty + 47); ctx.textAlign = "left";
    }


    const amHeads = [d.script?.title || d.topic || "", ...(d.tickerItems || [])].map((x) => x.trim()).filter(Boolean);
    const enHeads = [((d as any).topicEn || ""), ...((d as any).tickerItemsEn || [])].map((x: string) => x.trim()).filter(Boolean);


    const heads: string[] = [];
    if (showAm) heads.push(...amHeads);
    if (showEn) heads.push(...(enHeads.length ? enHeads : (showAm ? [] : amHeads)));
    if (!heads.length) heads.push("TikTok Mizan");


    const tick = heads.join("   ◆   ") + "   ◆   ";
    ctx.save(); ctx.beginPath(); ctx.rect(lw + 22, ty, W - lw - 22 - cw, tickH); ctx.clip();
    ctx.fillStyle = "#111"; ctx.font = `700 26px ${FONT}`;
    const tw = Math.max(1, ctx.measureText(tick).width);
    const off = (t * 95) % tw;
    for (let k = 0; k < 3; k++) ctx.fillText(tick, lw + 30 - off + k * tw, ty + tickH / 2 + 1);
    ctx.restore();
    ctx.fillStyle = "rgba(0,0,0,0.25)"; ctx.fillRect(0, ty + tickH - 3, W, 3);
  }
  ctx.restore();
}