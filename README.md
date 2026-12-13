# የአማርኛ AI ሚዲያ ስቱዲዮ (Phase 1 Prototype)

## የሚያስፈልጉ
- Node.js 20+ እና ffmpeg (ድምጽ/ቪዲዮ ለማገናኘትና MP4 ለመላክ)
- Google Gemini API ቁልፍ (ለሁሉም AI ባህሪያት፦ ስክሪፕት፣ ድምጽ፣ ምስል፣ STT፣ ቪዲዮ)

## መጫንና ማስኬድ
```bash
npm install
cp .env.example .env        # ከዚያ GEMINI_API_KEY ያስገቡ
npm run dev                 # http://localhost:5000
```
ቁልፍ ካልገባ አፕሊኬሽኑ ይከፈታል፤ ነገር ግን AI ባህሪያት «AI አልተዘጋጀም» የሚል ግልጽ መልዕክት ይሰጣሉ።

## Production
```bash
npm run build
npm start                   # ከproject folder ውስጥ ያስኪዱ (PORT በ .env)
```

## ማስታወሻ — Python bridge (አማራጭ፣ ቀሪ)
`ai/*.py` የግል (`pplx`) SDK ይጠቀማል፤ ይህ በአደባባይ አይጫንም። ለአሁኑ አያስፈልግም — ሁሉም ባህሪያት `server/gemini.ts` በኩል በ`GEMINI_API_KEY` ይሰራሉ።

## መዋቅር
- `client/` — React UI (ቀላል ሁነታ እና Pro ስቱዲዮ፣ 6 ደረጃዎች)
- `server/routes.ts` — API: trends, topics, script, tts, image, check, export (ffmpeg → H.264 MP4)
- `server/gemini.ts` — Gemini ደንበኛ (text, TTS, image, vision, STT, Veo)
- `ai/` — አማራጭ የድሮ Python bridge (ከላይ ማስታወሻ ይመልከቱ)
- `shared/schema.ts` — SQLite projects table

## የተጨመሩ ባህሪያት (Proposal ሙሉ)
- `server/features.ts` — auth/RBAC (admin, approver, reviewer, editor)፣ audit log፣ consent፣ metrics፣ prompt library
- Media: upload + STT (`/api/transcribe`)፣ auto-cut (ffmpeg silenceremove)፣ ረጅም ጽሑፍ → ስክሪፕት
- Panel studio: ሁለት ተናጋሪ dialogue TTS ከትክክለኛ timings ጋር
- B-roll ምስሎች፣ Veo video clip (`/api/video-clip`)፣ presenter studio (img2img)፣ thumbnail
- Preview: fonts፣ Ken Burns፣ transitions፣ cartoon avatar (amplitude mouth)፣ logo፣ karaoke text፣ procedural music + ducking
- AI prediction፣ audience insight፣ reply assistant፣ A/B variant፣ personal model (ridge, ≥5 metrics)
- TikTok Content Posting API (inbox upload፣ OAuth) — የመሣሪያዎች ገጽ (LayoutGrid ቁልፍ)
- ሁሉም መድረኮች፦ TikTok፣ YouTube Shorts (OAuth upload)፣ Instagram Reels (Graph API፣ public URL ይፈልጋል)፣ Facebook Reels — `POST /api/publish`
- እውነተኛ የሚመስሉ የኢትዮጵያ አቅራቢዎች (`client/public/presenters`፣ 3 ሴት + 3 ወንድ)፣ ሴት/ወንድ መቀያየር፣ A↔B swap
- 6 studio backdrops (`client/public/backdrops`)፣ AI backdrop፣ ቀለም ብቻ፣ የቀለም tint
- ርዝመት 30 ሰከንድ – 6 ደቂቃ (`/api/tts-long` chunked TTS)
- Prediction፦ የሚገመት እይታ፣ retention %፣ በየመድረኩ ውጤት
- Virtual studio (`client/src/components/studioScene.ts`)፦ ዳራቸው የተቆረጠ 10 አቅራቢዎች (`client/public/studio`) ከጠረጴዛ ጀርባ፣ በድምጽ የሚንቀሳቀስ ከንፈር፣ ብልጭታ፣ የጭንቅላት እንቅስቃሴ፣ የእጅ ምልክት፣ ማዳመጥ/መነቅነቅ፣ ባለብዙ ካሜራ፣ 4 ጠረጴዛዎች፣ 5 የመብራት ዓይነቶች፣ ባህላዊ እና የቢሮ ስቱዲዮ

## TikTok Mizan ማሻሻያ (6 ክፍሎች)
- የዘርፍ ታቦች፦ ዜና / ስፖርት / ኢኮኖሚ / ፖለቲካ / ቴክኖሎጂ / ማህበራዊ — `POST /api/category-check` (AI + keyword fallback) ርዕሱ ከዘርፉ ካልተጣጣመ «ወደ … ልቀይረው?» ይጠይቃል።
- የሰዓቱ ትኩስ ክስተቶች ራዳር — `GET /api/news-radar` (BBC Amharic, Google News Ethiopia/Tech/Sports/Business, BBC World, Al Jazeera RSS፤ በየ60 ደቂቃ)። መታ ሲደረግ «ይህንን ዜና ልስራው?» → ስክሪፕት ወዲያው ይዘጋጃል (ምንጩ ይጠቀሳል)።
- የማስረጃ ፎቶ — በስቱዲዮ ስክሪን ላይ (aspect-preserved)፣ `POST /api/evidence-describe` (AI vision) ይገልጸዋል፤ አቅራቢዎች ወደ ስክሪኑ ይጠቁማሉ (`*-point.webp` poses)፣ ካሜራ ወደ ማስረጃው ይቆርጣል።
- Broadcast overlay (`client/src/components/broadcast.ts`) — TikTok Mizan ሎጎ (ሊጫን ይችላል)፣ የአዲስ አበባ ሰዓት፣ የኢትዮጵያ ቀን፣ የአየር ሁኔታ (`GET /api/weather`፦ Open-Meteo፣ MET Norway fallback)፣ ቀይ/ቢጫ ሰበር ዜና marquee።
- "በAI የተፈጠረ" ጽሑፍ ከቪዲዮው ተነስቷል፤ ይፋ ማድረጊያው በመድረኩ (TikTok AIGC label) ይደረጋል።
- Lip-sync በድምጹ envelope (Web Audio analyser) ይነዳል፤ ብልጭታ፣ ራስና እጅ እንቅስቃሴ፣ የአድማጭ ራስ ነቀነቅ።

## ገደቦች
- እውነተኛ lip-sync/face replacement የንግድ API ይፈልጋል
- STT/Veo በproduction ትክክለኛ Gemini key ይፈልጋሉ፤ Veo ክፍያ አለው (1–4 ደቂቃ)
- TikTok app audit እስኪያልፍ SELF_ONLY ብቻ
- LightGBM ከ200–500 ቪዲዮ በኋላ
