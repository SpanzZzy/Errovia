# AGENTS.md — Errovia (On-Call Co-Pilot)

> **CRITICAL INSTRUCTION FOR ANTIGRAVITY:** Read this entire file before planning, writing, or modifying any code. All three teammates (**Person A**, **Person B**, and **Person C**) are beginners working across three separate laptops on three separate Git branches (`frontend.ui`, `backend.api`, `voice-engine`). Strictly follow the **Technical Locks**, **3-Person File Ownership Rules**, **Locked JSON API Contracts**, and **24-Hour Sprint Plan** below. Never edit files owned by another teammate without explicit user confirmation.

## 1. Project Overview & Hackathon Context

* **Project Name:** **Errovia** (On-Call Co-Pilot — 1-Click Production Bug Triager & Hands-Free Incident Assistant)
* **Format:** 24-Hour B2B / Developer Tools Hackathon
* **Team:** 3-person beginner team (**Person A**, **Person B**, **Person C**)
* **Problem & Persona:** Early-stage startup engineers and solo founders (2–5 person teams with no dedicated DevOps/SRE) lose time jumping between noisy logs, stack traces, commits, and source files—especially when production breaks away from their laptop.

### Core User Flow
1. A production crash hits via the simulated checkout storefront (`public/demo-store/`), an external webhook, or manual stack-trace paste.
2. Backend locates `file:line`, pulls source code + commit diff from the separate **`demo-shop-victim`** repo, explains the root cause, and creates a unified diff + patched file.
3. Gnani AI voice endpoints speak a ~15–20 word summary aloud (**Timbre v3.0**), transcribe Push-to-Talk commands in English or Hinglish (**Prisma v3.0**), and classify intent (**Evon v3.5**) into deterministic actions (`draft_pr_and_notify`, `draft_pr`, `notify_team`, `read_diff`, `dismiss`, `unknown`).
4. `POST /api/draft-pr` opens a real reviewable PR on `demo-shop-victim` (never auto-merged) and fires a team notification.

## 2. Strict 3-Person File, Branch & Command Ownership

| Role | Git Branch | GitHub | Exclusively Allowed Files | `npm install`? |
| --- | --- | --- | --- | --- |
| **Person A** (Frontend & Audio UX) | `frontend.ui` | `SpanzZzy` | `public/index.html`, `public/styles.css`, `public/main.js`, `public/assets/` | **NEVER** |
| **Person B** (Triager Backend, GitHub & Config) | `backend.api` | `shubh4253` | `api/webhook-crash.js`, `api/incidents.js`, `api/draft-pr.js`, `api/_lib/triager.js`, `api/_lib/github.js`, `api/_lib/notify.js`, `package.json`, `vercel.json`, `.gitignore`, `.env.example` | **ONLY Person B** |
| **Person C** (Gnani Voice Engine, Demo Data & Release Lead) | `voice-engine` | `tpragati515-oss` | `api/voice-stt.js`, `api/voice-tts.js`, `api/voice-intent.js`, `api/_lib/voice.js`, `public/demo-store/*`, `public/demo-data/*`, `AGENTS.md`, `README.md` *(+ separate `demo-shop-victim` repo)* | **NEVER** |

* **Branch Rule:** NEVER commit or push directly to `main`. Every sprint ends with PRs → Vercel Preview check → Person C merges to `main` (merging **`backend.api`** before **`frontend.ui`** when both finish together).
* **Code Freeze:** Hour 21 (final 3 hours are critical fixes & pitch prep only).

## 3. Technical Locks & Gnani AI Gotchas

1. **ES Modules + Built-in `fetch` Only:** All files in `api/` use `import`/`export default` (`"type": "module"`) and Node 20+ built-in `fetch` (NO `require()`, NO WebSockets/LiveKit/Pipecat/Twilio).
2. **Server-Side Keys Only:** Load `GNANI_API_KEY` (and optional backups) strictly from `process.env`. Never expose keys in `public/*`, `public/demo-store/*`, or API responses.
3. **Vercel 4.5 MB Limit:** Keep audio/file payloads safely under 4 MB and handle timeouts gracefully.
4. **Gnani AI Locks (Base URL `https://api.vachana.ai`, Header `X-API-Key-ID: <GNANI_API_KEY>`):**
   * **STT (`POST /stt/v3`):** Always send `model=prisma-v3.0` (omitting it falls back to `prisma-v2.5`). Send `FormData` + `Blob` supporting `audio/webm` (Chrome), `audio/mp4` (Safari/iOS), and `audio/wav`. Load default `keyterms` from `public/demo-data/keyterms.json` (compare ON vs OFF). Use `format=transliterate` when Hinglish Latin-script helps routing.
   * **Intent (`POST /v1/chat/completions`, model `evon-v3.5`):** Always pass `"reasoning_effort": "none"`. Normalize homophones (`PR`/`VR`, `pull request`, `fix`) and Hinglish commands (*"Haan draft kar do"*, *"team ko alert bhej do"*). Keep deterministic keyword/regex fallback in `api/_lib/voice.js`.
   * **TTS (`POST /api/v1/tts/inference`, model `timbre-v3.0`):** Use ONLY a `timbre-v3.0` voice ID (e.g., `"Shivani"`—never mix v2.5 voices). Keep input concise (`<=250` chars); return base64 audio + exact `mime_type`.
5. **Planted Demo Bugs (`demo-shop-victim`, reset tag `v1-broken-demo`):**
   * Hero bug: `src/payment.js:42` (`applyCoupon()` crashes on `coupon: null` → `500 TypeError`).
   * Backup bug: `src/orders.js:27` (missing `await` on `getUserById(userId)` → reads `user.email` on Promise).

## 4. Locked Voice API Contracts (Owned by Person C)

### `POST /api/voice-stt`
* Request: `{ audio_base64, mime_type, language_hint, keyterms }`
* Response `200`: `{ transcript, detected_language, provider_used }`

### `POST /api/voice-intent`
* Request: `{ transcript, incident_id, file_path, root_cause, unified_diff }`
* Response `200`: `{ normalized_transcript, action, spoken_reply, confidence }`
* Allowed `action` enum: `"draft_pr"` | `"draft_pr_and_notify"` | `"notify_team"` | `"read_diff"` | `"dismiss"` | `"unknown"`

### `POST /api/voice-tts`
* Request: `{ text, language_code, voice_id }`
* Response `200`: `{ audio_base64, mime_type, provider_used }`

## 5. 24-Hour Sprint Plan

* **Sprint 0 (Hr 0–1):** Repos (`Errovia` + `demo-shop-victim` tagged `v1-broken-demo`), Vercel + env vars, Gnani `curl` smoke tests (`200 OK`), branches `frontend.ui`, `backend.api`, `voice-engine`.
* **Sprint 1 (Hr 1–4):** Stubs returning exact locked JSON shapes + `public/demo-store/*` + `public/demo-data/*`.
* **Sprint 2 (Hr 4–9):** Live **Gnani Prisma v3.0 STT** (`api/_lib/voice.js` + `api/voice-stt.js`) + verify victim repo lines match `sample-crashes.json`.
* **Sprint 3 (Hr 9–14):** Live **Gnani Timbre v3.0 TTS** (`api/voice-tts.js`) + **Gnani Evon v3.5 Intent Router** (`api/voice-intent.js`, `"reasoning_effort": "none"`).
* **Sprint 4 (Hr 14–19):** Deterministic fallback hardening + noisy-room/mobile hotspot testing + finalize `README.md`.
* **Sprint 5 (Hr 19–24):** Code Freeze at Hr 21, reset `demo-shop-victim` to `v1-broken-demo`, 6-slide Pitch Deck, 2 timed rehearsals.
