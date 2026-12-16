// Public legal pages (required by TikTok for Developers app review). Plain server-rendered HTML, no login.
import type { Express } from "express";

const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · TikTok Mizan</title>
<style>body{font-family:system-ui,"Noto Sans Ethiopic",sans-serif;max-width:760px;margin:0 auto;padding:24px;line-height:1.6;color:#1b1b1b}h1{font-size:26px}h2{font-size:18px;margin-top:28px}small{color:#666}</style></head><body>${body}</body></html>`;

const updated = "December 15, 2026";
const contact = () => process.env.CONTACT_EMAIL ? `<a href="mailto:${process.env.CONTACT_EMAIL}">${process.env.CONTACT_EMAIL}</a>` : `our TikTok channel <b>TikTok Mizan (የቲክቶክ ሚዛን)</b>`;

export function registerLegal(app: Express) {
  app.get("/privacy", (_req, res) => res.type("html").send(page("Privacy Policy", `
<h1>Privacy Policy</h1><small>Last updated: ${updated}</small>
<p>"TikTok Mizan Studio" (the "App") is a content-production tool operated by the TikTok Mizan (የቲክቶክ ሚዛን) channel. It helps its owner write scripts, generate media with AI and prepare short videos.</p>
<h2>What we collect</h2>
<ul><li><b>TikTok account connection:</b> if you choose to connect TikTok, we receive an access token and your TikTok Open ID through TikTok Login Kit (scopes: <code>user.info.basic</code>, <code>video.upload</code>).</li>
<li><b>Content you create:</b> text, images, audio and videos you create or upload in the App.</li>
<li><b>Account data of App users:</b> a display name and a hashed PIN for signing in to the App.</li></ul>
<h2>How we use it</h2>
<p>The TikTok access token is used only to send a video that you have prepared and approved to your own TikTok inbox as a draft, so that you can review and publish it in the TikTok app. We do not read your TikTok messages, followers or private content, and we do not post on your behalf without your action.</p>
<h2>Sharing and sale</h2>
<p>We do not sell personal data. Text prompts and media may be sent to Google's Gemini API to generate content that you request. TikTok receives the videos you choose to upload.</p>
<h2>Storage and retention</h2>
<p>Data is stored on the App's server. Generated media files are deleted automatically after a limited period. You can disconnect TikTok at any time and revoke the App in TikTok (Settings and privacy → Security &amp; permissions → Apps and services), after which the stored token becomes invalid.</p>
<h2>Your choices</h2>
<p>To access or delete your data, contact us via ${contact()}.</p>
<h2>Children</h2><p>The App is not directed to children under 13.</p>
<h2>Contact</h2><p>${contact()}</p>
<hr><h2>ግላዊነት (በአጭሩ)</h2>
<p>መተግበሪያው የTikTok መለያህን የሚጠቀመው አንተ ያዘጋጀኸውን ቪዲዮ ወደ TikTok ረቂቅ (Inbox) ለመላክ ብቻ ነው። ዳታህን አንሸጥም። በማንኛውም ጊዜ ግንኙነቱን ማቋረጥ ትችላለህ።</p>`)));

  app.get("/terms", (_req, res) => res.type("html").send(page("Terms of Service", `
<h1>Terms of Service</h1><small>Last updated: ${updated}</small>
<p>By using "TikTok Mizan Studio" (the "App") you agree to these terms.</p>
<h2>Use of the App</h2>
<p>The App is provided to create and prepare video content. You are responsible for the content you create and publish, and for having the rights to any media you upload. You must follow TikTok's Terms of Service and Community Guidelines when publishing.</p>
<h2>AI-generated content</h2>
<p>Content created with AI must be labelled as AI-generated when published on TikTok and other platforms. Do not use the App to create misleading, harmful or unlawful content, or to impersonate real people without their consent.</p>
<h2>TikTok connection</h2>
<p>Connecting TikTok is optional. The App only uploads videos that you prepare and approve to your TikTok inbox as drafts. You can disconnect at any time.</p>
<h2>No warranty</h2>
<p>The App is provided "as is" without warranties. We are not liable for any loss arising from its use, including generated content errors or third-party service outages.</p>
<h2>Changes and contact</h2>
<p>We may update these terms. Contact: ${contact()}.</p>
<hr><h2>የአገልግሎት ውል (በአጭሩ)</h2>
<p>ያዘጋጀኸው ይዘት ኃላፊነት የአንተ ነው። በ AI የተሰራ ይዘት "በ AI የተሰራ" ተብሎ መመልከት አለበት። የTikTok ህጎችን ማክበር አለብህ።</p>`)));
}

// TikTok URL-prefix verification: GET /tiktok<code>.txt -> "tiktok-developers-site-verification=<code>".
// Only codes listed in TIKTOK_VERIFY_CODES (comma-separated) are answered. Look-alike characters (0/O, l/I/1) are tolerated
// so a mis-read code still resolves, and the code from the requested URL is echoed back exactly.
const confusable = (s: string) => s.replace(/[O0]/g, "0").replace(/[lI1]/g, "1");
const verifyCodes = () => (process.env.TIKTOK_VERIFY_CODES || "m1vKgQhnT2L2ib6L05kkOnlisMvkftNx").split(",").map((x) => x.trim()).filter(Boolean);
export function registerTikTokVerify(app: Express) {
  app.get(/^\/tiktok([A-Za-z0-9]{16,64})\.txt$/, (req, res) => {
    const code = String((req.params as any)[0] || "");
    if (!verifyCodes().some((c) => confusable(c) === confusable(code))) return res.status(404).send("Not found");
    res.type("text/plain").send(`tiktok-developers-site-verification=${code}`);
  });
}
