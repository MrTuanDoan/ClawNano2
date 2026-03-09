# ClawNano2 — Request Interceptor & Replay

Chrome extension that captures, filters, and replays HTTP requests on any website.
Built for AI image generation workflows (martini.film, etc.) but works on any site.

## Features (Phase 1)

- 🎯 **Capture** — Intercept all `fetch()` and `XMLHttpRequest` calls on any page
- 🔍 **Filter** — Configurable rules to show only relevant requests (POST, JSON, skip analytics)
- ✏️ **Edit & Replay** — Modify captured request body/headers and resend from within the page (same auth/cookies)
- ⭐ **Star** — Mark important requests for quick access
- 📊 **Response viewer** — See full request + response details inline

## Install (Dev Mode)

```bash
# 1. Clone & build
git clone https://github.com/MrTuanDoan/ClawNano2.git
cd ClawNano2
npm install
npm run build

# 2. Load in Chrome
# → chrome://extensions → Enable Developer Mode → Load unpacked → select ClawNano2 folder
```

## Usage

1. Click extension icon → click **● REC** to start capturing
2. Use the target website normally (e.g., generate an image on martini.film)
3. See captured requests in the popup — matched requests highlighted
4. Click a request to expand details (headers, body, response)
5. Click **✏️ Edit & Replay** to modify and resend with different prompt/params

## Filter Rules

Default filters:
- ✅ POST requests only
- ✅ JSON content type
- ✅ Skip analytics/tracking URLs

Add custom rules in the **Filters** tab to target specific API endpoints.

## Tech Stack

- Chrome MV3 (Manifest V3)
- TypeScript + Vite
- Vanilla JS (no framework — fast & light)

## Roadmap

- **Phase 2**: Batch replay with CSV/JSON prompt lists
- **Phase 3**: Sidepanel UI, profile system, auto-refresh tokens

---
*Built by Tuan Doan — 2026*
