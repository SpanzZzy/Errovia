# Errovia

**On-Call Co-Pilot** — a lightweight production bug triager and hands-free incident assistant built for small engineering teams and solo founders.

- **Live App:** [errovia.vercel.app](https://errovia.vercel.app/)
- **Demo Storefront:** [errovia.vercel.app/demo-store/](https://errovia.vercel.app/demo-store/)
- **Target Victim Repo:** [demo-dal-bot/demo-shop-victim](https://github.com/demo-dal-bot/demo-shop-victim) (reset tag: `v1-broken-demo`)

## What It Does

1. **Detect:** Captures production crashes from the simulated storefront (`/demo-store/`), an external webhook (`POST /api/webhook-crash`), or manual stack-trace paste.
2. **Explain:** Locates `file:line`, pulls source context and commit diff from `demo-shop-victim`, groups duplicate crashes, and summarizes the root cause in plain English.
3. **Speak & Route:** Uses **Gnani AI** voice APIs to transcribe Push-to-Talk commands in English or Hinglish (**Prisma v3.0**), classify intent (**Evon v3.5** with `"reasoning_effort": "none"`), and speak concise summaries aloud (**Timbre v3.0**).
4. **Fix Safely:** Opens a real, reviewable GitHub PR on `demo-shop-victim` (never auto-merged) and optionally notifies the team channel.

## Architecture & API Contracts

Zero-build plain HTML/CSS/JS frontend (`public/`) backed by ES-module Vercel Serverless Functions (`api/`).

| Endpoint | Purpose | Request | Response (`200`) |
| --- | --- | --- | --- |
| `POST /api/webhook-crash` | Ingest & triage crash | `{ service, error_message, stack_trace, commit_sha, source, timestamp }` | Triaged incident object |
| `GET /api/incidents` | List incidents | — | `{ incidents: [...], storage_mode }` |
| `POST /api/draft-pr` | Draft PR &/or notify team | `{ incident_id, action, file_path, patched_content, title, root_cause, severity, unified_diff, notify_team }` | `{ incident_id, status, pr_url, pr_number, branch_name, team_notified, notify_channel }` |
| `POST /api/voice-stt` | Speech-to-text (Prisma v3.0) | `{ audio_base64, mime_type, language_hint, keyterms }` | `{ transcript, detected_language, provider_used }` |
| `POST /api/voice-intent` | Intent router (Evon v3.5 + fallback) | `{ transcript, incident_id, file_path, root_cause, unified_diff }` | `{ normalized_transcript, action, spoken_reply, confidence }` |
| `POST /api/voice-tts` | Text-to-speech (Timbre v3.0 + stub fallback) | `{ text, language_code, voice_id }` | `{ audio_base64, mime_type, provider_used }` |

## Environment Variables (Vercel)

Set these server-side only (never expose in `public/`):

- `GNANI_API_KEY` — Gnani AI (`api.vachana.ai`) API key for Prisma v3.0 STT, Evon v3.5 Intent, and Timbre v3.0 TTS
- `GITHUB_TOKEN` — Fine-grained PAT scoped only to `demo-shop-victim` (`Contents`, `Issues`, `Pull requests`: Read & write)
- `DEMO_REPO_OWNER` — e.g. `demo-dal-bot`
- `DEMO_REPO_NAME` — `demo-shop-victim`
- `DEMO_BASE_BRANCH` — `main`
- Optional notifications: `DISCORD_WEBHOOK_URL` / `SLACK_WEBHOOK_URL` / `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`

## Local Check

Requires Node 20+:

```bash
node --check api/voice-stt.js api/voice-intent.js api/voice-tts.js api/_lib/voice.js
```

## Team Ownership & Branches

- **Person A** (`frontend.ui`): `public/index.html`, `public/styles.css`, `public/main.js`, `public/assets/`
- **Person B** (`backend.api`): `api/webhook-crash.js`, `api/incidents.js`, `api/draft-pr.js`, `api/_lib/{triager,github,notify}.js`, config files
- **Person C** (`voice-engine`): `api/voice-{stt,tts,intent}.js`, `api/_lib/voice.js`, `public/demo-store/*`, `public/demo-data/*`, docs
