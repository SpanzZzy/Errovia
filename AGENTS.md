# AGENTS.md — Errovia (On-Call Co-Pilot + Demo-Dull-Bot)

> **CRITICAL INSTRUCTION FOR ANTIGRAVITY:** Read this entire file before planning, writing, or modifying any code. Person C (`tpragati515-oss`, `voice-engine`) hit their Antigravity quota limit after Sprint 2, so the team is now operating as a **2-person split** (**Person A** and **Person B**) across two active branches (`frontend.ui` and `backend.api`). Strictly follow the **Updated 2-Person Ownership Rules**, **Technical Locks**, **Locked API Contracts**, and **Remaining Sprint Plan** below. Never commit or push directly to `main`.

## 1. Project Overview & Hackathon Context

* **Project Name:** **Errovia** (On-Call Co-Pilot + Demo-Dull-Bot Public Repo Reviewer)
* **Live App:** `https://errovia.vercel.app/`
* **Target Victim Repo (Separate):** `https://github.com/demo-dal-bot/demo-shop-victim`
  * Contains the standalone Hop-inspired **DropMart Demo Shop** (`shop/`, `vercel.json`, `shop/issues.html`), moved `demo-store/` & `demo-data/`, original bugs (`src/payment.js:42`, `src/orders.js:27`, tag `v1-broken-demo`), and **12 open GitHub Issues** (`#1`, `#2`, `#4`–`#13`).
  * **Do NOT run `git reset --hard v1-broken-demo`** without backing up or re-applying `shop/`, because `v1-broken-demo` predates DropMart!
* **Format:** 24-Hour B2B / Developer Tools Hackathon

### Core Flows (Already Live on `main` @ `254c9fd`)
1. **Incidents (On-Call Co-Pilot):** Webhook or manual stack-trace paste → backend triages `file:line`, groups duplicates in GitHub Issues, drafts a reviewable PR on `demo-shop-victim`, sends team alert (`TEAM_WEBHOOK_URL`), speaks concise summaries aloud (**Gnani Timbre v3.0**), transcribes voice (**Prisma v3.0** via 16 kHz PCM `audio/wav`), and classifies intent (**Evon v3.5**, `"reasoning_effort": "none"`).
2. **Repo Reviewer (Demo-Dull-Bot):** Unified tab inside **App** (`public/index.html`) → paste any public GitHub repo URL (or click right-side **Demo**), type or speak what to check (`wav-recorder.js` + hybrid browser SpeechRecognition), get **max 3 grouped issues** (read-only suggestions on external public repos; sequential 1-by-1 approved publishing on authorized repos), detect open PRs, review diffs, and owner-controlled **Approve & Merge / Request Changes / Reject**.
3. **Alerts & Sync PIN:** 1-click **Telegram** deep-link (`@erroviabot`, `t.me/erroviabot?start=<token>`) + **Discord webhook URL** (`api/alerts.js`), plus cookie-backed 6-char cross-device **Sync PIN** (`api/session.js`, no login wall).

## 2. Updated 2-Person File, Branch & Command Ownership

*(Person C completed Sprint 0–2 voice engine work on `voice-engine`; remaining duties are redistributed cleanly below.)*

| Role | Git Branch | GitHub | Exclusively Allowed Files | `npm install`? |
| --- | --- | --- | --- | --- |
| **Person A** (Frontend, UX, Docs, Victim Repo & Release Lead) | `frontend.ui` | `SpanzZzy` | `public/index.html`, `public/styles.css`, `public/main.js`, `public/review.js`, `public/review.html`, `public/wav-recorder.js`, `public/assets/`, `AGENTS.md`, `README.md` *(+ separate `demo-dal-bot/demo-shop-victim` repo & PR merges to `main`)* | **NEVER** |
| **Person B** (All Backend APIs, Voice Engine, Alerts, Persistence & Config) | `backend.api` | `shubh4253` | `api/webhook-crash.js`, `api/incidents.js`, `api/draft-pr.js`, `api/repo-analyze.js`, `api/repo-issues.js`, `api/repo-prs.js`, `api/alerts.js`, `api/session.js`, `api/voice-stt.js`, `api/voice-tts.js`, `api/voice-intent.js`, `api/_lib/triager.js`, `api/_lib/github.js`, `api/_lib/notify.js`, `api/_lib/repo-bot.js`, `api/_lib/voice.js`, `package.json`, `vercel.json`, `.gitignore`, `.env.example` | **ONLY Person B** |
| **Person C** *(Paused — quota limit)* | `voice-engine` *(frozen at `4585eac`)* | `tpragati515-oss` | *No active edits — handed off to Person A (docs/demo/release) and Person B (voice APIs)* | **NEVER** |

* **Branch Rule:** NEVER commit or push directly to `main`. Merge PRs → check Vercel Preview → Person A merges to `main` (**`backend.api`** before **`frontend.ui`** when both finish together).
* **Code Freeze:** Hour 21 (final 3 hours are critical fixes & pitch prep only).

## 3. Technical Locks & Gnani AI Gotchas

1. **ES Modules + Built-in `fetch` + Node `26.x`:** All files in `api/` use `import`/`export default` (`"type": "module"`) and built-in `fetch` (NO `require()`, NO WebSockets/LiveKit/Pipecat/Twilio). Keep `"engines": { "node": "26.x" }` in `package.json` for Vercel.
2. **Server-Side Keys Only:** Load `GNANI_API_KEY`, `GEMINI_API_KEY`, `GITHUB_TOKEN`, `TEAM_WEBHOOK_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` (`erroviabot`), and `TELEGRAM_CHAT_ID` strictly from `process.env`. Never expose secrets in `public/*` or API responses.
3. **Vercel 4.5 MB Limit:** Keep audio/file payloads safely under 4 MB and handle timeouts gracefully.
4. **Gnani AI Locks (Base URL `https://api.vachana.ai`, Header `X-API-Key-ID: <GNANI_API_KEY>`):**
   * **STT (`POST /stt/v3`):** Always send `model=prisma-v3.0`. Supported formats ONLY: **`mp3, aac, ogg, m4a, flac, wav`** — **`audio/webm` is rejected**! Browser records real **16 kHz mono 16-bit PCM `audio/wav`** via `public/wav-recorder.js` (also fixes Brave, which disables Google `SpeechRecognition`). Map `audio/mp4` → `m4a`. Never return a hardcoded fake transcript when `GNANI_API_KEY` is missing (return HTTP `503`). Default 26 keyterms are inlined in `api/_lib/voice.js`.
   * **Intent (`POST /v1/chat/completions`, model `evon-v3.5`):** Always pass `"reasoning_effort": "none"`. Normalize homophones (`PR`/`VR`, `pull request`, `fix`) and Hinglish commands. Keep deterministic regex fallback in `api/_lib/voice.js`.
   * **TTS (`POST /api/v1/tts/inference`, model `timbre-v3.0`):** Use ONLY a `timbre-v3.0` voice ID (e.g., `"Shivani"`). Keep input `<=250` chars; return base64 audio + exact `mime_type` (silent WAV fallback on missing key/upstream failure).
5. **Repo Separation:** Keep all demo-target assets strictly in `demo-dal-bot/demo-shop-victim`, NOT inside `Errovia/public/`.

## 4. Locked API Contracts

* **Voice (`api/voice-*.js` — now owned by Person B):**
  * `POST /api/voice-stt`: `{ audio_base64, mime_type, language_hint, keyterms }` → `{ transcript, detected_language, provider_used }`
  * `POST /api/voice-intent`: `{ transcript, incident_id, file_path, root_cause, unified_diff }` → `{ normalized_transcript, action, spoken_reply, confidence }` (`"draft_pr"` | `"draft_pr_and_notify"` | `"notify_team"` | `"read_diff"` | `"dismiss"` | `"unknown"`)
  * `POST /api/voice-tts`: `{ text, language_code, voice_id }` → `{ audio_base64, mime_type, provider_used }`
* **Platform (`api/*.js` — owned by Person B):**
  * `POST /api/webhook-crash`, `GET /api/incidents`, `POST /api/draft-pr`
  * `POST /api/repo-analyze`, `POST /api/repo-issues`, `GET`/`POST /api/repo-prs`
  * `GET`/`POST /api/alerts`, `GET`/`POST`/`DELETE /api/session`

## 5. Current Sprint Status & Remaining Plan

* **Sprint 0–2:** ✅ Done (repos, UI, GitHub Issues/PRs, Prisma v3.0 STT).
* **Sprint 3:** ✅ Done (PR #14 merged — `.env.example`, GitHub Issue alert metadata persistence, `test_telegram`, `429` retry, live voice smoke tests passed).
* **Sprint 4:** ✅ Done (PR #15 & PR #16 merged — optional Upstash/Vercel KV hook, numeric `403`/`429`, `12/12` live API guard matrix, updated `README.md`, `test_telegram` button, RMS quiet-clip check, mobile polish).
* **Sprint 5 (Active — Code Freeze):**
  * `demo-dal-bot/demo-shop-victim` verified clean for judging: **12 open issues** (`#1`, `#2`, `#4`–`#13`), **0 open PRs** (do **NOT** run `git reset --hard v1-broken-demo` without backing up `shop/`).
  * *Person B:* ✅ Complete (no further commits planned unless a critical bug hits).
  * *Person A:* Finalize 6-slide pitch deck outline, 90s demo video / rehearsals, Open Graph meta polish, and revoke/rotate the `demo-dal-bot` PAT after submission.
