# Kotzebue Track Finder: project notes

Notes for whoever (or whichever Claude chat) works on this app next. No secrets are stored here.

## What it is
A phone web app (installable to the home screen, works offline) for identifying animal and bird tracks on trails around Kotzebue, Alaska. Personal use by Savio Dias.

- Live app: https://kotzebue-track-finder-5frq.onrender.com
- Photo server: https://kotzebue-track-finder-api-bm27.onrender.com (`/health` shows status)
- Code: this repository (GitHub `sdias876/kotzebue-track-finder`), branch `main`

## Where things run
| Part | Where | Notes |
|---|---|---|
| App (`index.html`, `sw.js`, icons, manifest) | Render static site `kotzebue-track-finder` in the savio.a.dias@gmail.com Render workspace | Auto-deploys on push to `main` |
| Photo server (`api/server.js`, no dependencies, Node 18+) | Render web service `kotzebue-track-finder-api`, same workspace, free plan | Start command `node api/server.js`. Free plan sleeps after ~15 min idle; the app pings `/health` to keep it awake while open |
| Photo identification | OpenRouter free models (`OPENROUTER_API_KEY`, no card, 50 requests a day) | Tries `google/gemma-4-31b-it:free`, `nvidia/nemotron-3.5-super-vl:free`, `google/gemma-4-26b-a4b-it:free` in order. Free models rotate; update `OPENROUTER_MODELS` if one disappears. History: Gemini was used first, but Google suspended Gemini on the savio.a.dias@gmail.com account in Dec 2026; GitHub Models was retired by GitHub in July 2026 |

Old copies of both services also exist in a separate savio.dias@live.com Render account. They are outdated and can be deleted.

## Photo server environment variables (set in Render, never in code)
- `OPENROUTER_API_KEY`: OpenRouter key (used first if set)
- `OPENROUTER_MODELS`: optional comma-separated list of free models to try
- `GEMINI_API_KEY`: Google Gemini key (used if no GitHub token)
- `ANTHROPIC_API_KEY`: optional, paid alternative if no Gemini key
- `APP_CODE`: access code the app asks for once per phone
- `ALLOWED_ORIGIN`: the app's address (CORS), currently https://kotzebue-track-finder-5frq.onrender.com
- `GEMINI_MODEL`, `GEMINI_BACKUP_MODEL`, `MODEL`: optional model overrides

Server protections: access code check, 30 photo checks per hour per connection, 4 MB request limit, 25 s Gemini time limit with automatic backup model.

## App features (all in `index.html`)
- Identify from photo (needs signal) with details: what gives it away, about, what it was doing, track age, around Kotzebue, safety, fun fact
- Tap questions (offline): kind, toes or foot shape, size by hand comparison, trail pattern, habitat, plus month
- Save photo and identify later from the log
- Field guide: 30 local species with front/hind track drawings (SVG drawn in code), Iñupiaq names (to be checked locally), your own saved photos per species
- Trail patterns guide and how to measure; 10-question track quiz
- On-screen ruler calibrated with a bank card (3.37 in)
- Track age helper (track look, last snowfall, wind, temperature)
- Log stored on the phone: localStorage (`ktf-log`) plus photos in IndexedDB (`ktf` / `photos`); GPS saved with each find; map of finds via Leaflet 1.9.4 + OpenStreetMap (needs signal)
- Backup and export: CSV spreadsheet, full JSON backup with photos, restore
- Offline photo hints: CLIP (`Xenova/clip-vit-base-patch32`, q8, ~150 MB) via Transformers.js 3.0.2 from jsdelivr, downloaded once from the Offline AI screen, stored in the browser's `transformers-cache`; hints add a small bonus to tap-question scores
- Voice: Web Speech API turns spoken descriptions into answers (`parseSpeech`); read-aloud with speechSynthesis (auto read is a setting)
- Weather: Open-Meteo (free, no key) for last snowfall, wind and temperature at the GPS spot or Kotzebue; fills the track age helper and is sent with photo checks; cached in `ktf-wx`
- Photo server estimates print size from a glove, hand, card or coin in the photo (`size` field)
- Offline: `sw.js` caches the app; bump the `CACHE` version in `sw.js` when changing files so phones pick up updates

## Design
Snow white, deep spruce `#1d4a3e`, blaze orange `#e2561d`; Barlow Condensed headings, Inter text; light and dark themes. Phone-first, actions docked at the bottom.

## Ideas not done yet
- Shared map of everyone's finds
- Separate access codes per person; daily usage counts
- Check Iñupiaq names with a local elder or district language staff
- Measure real-world accuracy with known tracks and tune the Gemini prompt for common mix-ups (red vs arctic fox, wolf vs dog, ptarmigan species)
