# Errovia

**On-Call Co-Pilot + Demo-Dull-Bot Public Repo Reviewer** — a zero-build production bug triager, hands-free voice incident assistant, and public repository reviewer built for small engineering teams and solo founders.

- **Live App:** [errovia.vercel.app](https://errovia.vercel.app/)
- **Target Victim Repo (Separate):** [demo-dal-bot/demo-shop-victim](https://github.com/demo-dal-bot/demo-shop-victim) (hosts the standalone Hop-inspired **DropMart Demo Shop** under `shop/`, `vercel.json`, `shop/issues.html`, `demo-store/`, `demo-data/`, planted bugs `src/payment.js:42` & `src/orders.js:27`, and **12 open GitHub Issues** `#1`, `#2`, `#4`–`#13`).

## What It Does

1. **Incidents (On-Call Co-Pilot):** Captures production crashes via webhook (`POST /api/webhook-crash`) or manual stack-trace paste, groups duplicates in GitHub Issues, drafts reviewable PRs on `demo-shop-victim`, and notifies your team (`TEAM_WEBHOOK_URL`).
2. **Repo Reviewer (Demo-Dull-Bot):** Unified tab inside **App** (`public/index.html`) — paste any public GitHub repo URL (or tap the right-side **Demo** button), type or speak what to check, get **max 3 grouped issues** (read-only suggestions on external public repos; sequential 1-by-1 approved publishing on authorized repos), detect open PRs, review diffs, and owner-controlled **Approve & Merge / Request Changes / Reject**.
3. **Hands-Free Voice (Gnani AI):**
   - **STT (`POST /api/voice-stt`):** Live **Prisma v3.0** using zero-dependency **16 kHz mono 16-bit PCM `audio/wav`** recording (`public/wav-recorder.js`), which fixes Brave/Chrome `audio/webm` incompatibility (supported formats: `mp3, aac, ogg, m4a, flac, wav`; `audio/webm` returns `415`). Hybrid browser `SpeechRecognition` streams live captions when available.
   - **Intent (`POST /api/voice-intent`):** Live **Evon v3.5** (`"reasoning_effort": "none"`) with English + Hinglish normalization and deterministic fallback.
   - **TTS (`POST /api/voice-tts`):** Live **Timbre v3.0** (voice `"Shivani"`, `<=250` chars, silent WAV fallback).
4. **Alerts & Sync PIN:**
   - **Connect Alerts (`api/alerts.js`):** 1-click **Telegram** deep-link (`@erroviabot`, `t.me/erroviabot?start=<token>` + webhook/`getUpdates` verify + `test_telegram`) and SSRF-guarded **Discord webhook URL** alerts.
   - **Sync PIN (`api/session.js`):** Cookie-backed 6-character cross-device session PIN (no login wall), with optional Upstash Redis / Vercel KV persistence (`api/_lib/kv.js`).

## Architecture & API Contracts

Zero-build plain HTML/CSS/JS SPA (`public/`) backed by ES-module Vercel Serverless Functions (`api/`, Node **`26.x`**).

| Endpoint | Purpose |
| --- | --- |
| `POST /api/webhook-crash` | Ingest, dedupe, and triage crash stack trace |
| `GET /api/incidents` | List incidents (`github_issues` store or stub fallback) |
| `POST /api/draft-pr` | Draft reviewable GitHub PR and/or notify team (`TEAM_WEBHOOK_URL`) |
| `POST /api/repo-analyze` | Scan public repo and return max 3 grouped issues |
| `POST /api/repo-issues` | Sequential approval-gated issue publish (`approved: true`) or pre-filled read-only URL |
| `GET` / `POST /api/repo-prs` | List open PRs, run diff review, owner-approved `merge` / `request_changes` / `reject` |
| `GET` / `POST /api/alerts` | Telegram `@erroviabot` deep-link, verify, `test_telegram`, Discord webhook test & dispatch |
| `GET` / `POST` / `DELETE /api/session` | Cookie-backed 6-char Sync PIN CRUD (optional Upstash/Vercel KV) |
| `POST /api/voice-stt` | Speech-to-text (Gnani Prisma v3.0, `audio/wav`, `503` if key missing) |
| `POST /api/voice-intent` | Intent router (Gnani Evon v3.5 + EN/Hinglish fallback) |
| `POST /api/voice-tts` | Text-to-speech (Gnani Timbre v3.0, silent WAV fallback) |

## Environment Variables (Vercel)

Copy `.env.example` — keep all secrets server-side only (never in `public/*`):

- **Voice:** `GNANI_API_KEY`
- **Triage (optional):** `GEMINI_API_KEY`
- **GitHub:** `GITHUB_TOKEN`, `DEMO_REPO_OWNER`, `DEMO_REPO_NAME` (`demo-shop-victim`), `DEMO_BASE_BRANCH` (`main`), `PERSIST_INCIDENTS_IN_GITHUB` (`true`)
- **Team & Telegram Alerts:** `TEAM_WEBHOOK_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` (`erroviabot`), `TELEGRAM_CHAT_ID`
- **Optional KV (Sync PIN durability):** `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` (or `KV_REST_API_URL` + `KV_REST_API_TOKEN`)

## Team Ownership (2-Person Split)

- **Person A (`frontend.ui` / `SpanzZzy`):** `public/*`, `AGENTS.md`, `README.md`, `demo-dal-bot/demo-shop-victim`, PR merges & release prep.
- **Person B (`backend.api` / `shubh4253`):** All `api/*.js`, `api/_lib/*.js`, `package.json`, `vercel.json`, `.gitignore`, `.env.example`.
- **Person C (`voice-engine` / `tpragati515-oss`):** Completed Sprint 0–2 voice engine foundation (paused after quota limit).

> **Note:** Do **not** run `git reset --hard v1-broken-demo` on `demo-shop-victim` without backing up `shop/`, as `v1-broken-demo` predates DropMart.

## Local Syntax Check

Requires Node 20+ (Vercel pinned to `26.x`):

```bash
node --check public/main.js public/review.js public/wav-recorder.js
```

## Sprint 4 QA Checklist

- [x] `README.md` aligned with `TEAM_WEBHOOK_URL`, Node `26.x`, 16 kHz PCM `audio/wav`, `@erroviabot`, Sync PIN, and 2-person split
- [x] Telegram **Send Test Alert** (`test_telegram`) button & `aria-live` feedback wired in `Connect Alerts`
- [x] Quiet-mic RMS detection in `public/wav-recorder.js` + friendly `429` / `415` / `503` / timeout messages
- [x] Narrow-phone (`360–440px`) tap targets (`>=40px`), toast safe-area insets, and dark-mode Reviewer contrast
- [x] Live read-only / guard backend matrix (`12/12` passed on `https://errovia.vercel.app`)
- [x] Target victim repo (`demo-dal-bot/demo-shop-victim`) verified clean for judging (**12 open issues**, **0 open PRs**)

## 90-Second Live Demo Flow

1. **0:00–0:15 — Problem & Landing:** Open [errovia.vercel.app](https://errovia.vercel.app/), toggle Light/Dark mode, click **Get Started** to show the calm workspace.
2. **0:15–0:40 — Incidents (Voice):** Select the checkout crash (`src/payment.js:42`), tap **Explain simply** (**Gnani Timbre v3.0** speaks), then hold **Hold to Talk** (16 kHz WAV → **Prisma v3.0** → **Evon v3.5**) and say *"Draft the PR and notify the team"*.
3. **0:40–1:10 — Repo Reviewer (Demo-Dull-Bot):** Switch to **Repo Reviewer**, tap the right-side **Demo** button → scans `demo-shop-victim` and returns **max 3 grouped issues**. Show sequential 1-by-1 approval + PR review controls.
4. **1:10–1:30 — Alerts & Sync PIN:** Open **Connect Alerts** (**`@erroviabot`** 1-click Telegram + Discord webhook) and **PIN** panel (cross-device continuity with zero login wall).

## 6-Slide Pitch Deck Outline

1. **Title & Hook:** *Errovia* — fix production crashes and review public repos hands-free in English or Hinglish.
2. **The Problem:** Small teams (2–5 devs) waste critical minutes bouncing between noisy logs, commits, and PRs — especially away from their laptop.
3. **The Solution:** One zero-build console combining **On-Call Co-Pilot** (crash → root cause → reviewable draft PR) and **Demo-Dull-Bot** (public repo → max 3 grouped issues → PR review).
4. **Live Voice Stack (Gnani AI):** **Prisma v3.0** STT (16 kHz PCM WAV, Brave-safe), **Evon v3.5** intent (`reasoning_effort: "none"`), **Timbre v3.0** TTS (`"Shivani"`).
5. **Safety & UX:** Never auto-merges; explicit approval gates (`403`), SSRF guards (`400`), `@erroviabot` 1-click Telegram + Discord webhooks, and cookie-backed **Sync PIN** (no login wall).
6. **Live Demo & Impact:** [errovia.vercel.app](https://errovia.vercel.app/) + separate victim repo [demo-shop-victim](https://github.com/demo-dal-bot/demo-shop-victim) (12 open issues, DropMart storefront).

## Post-Hackathon Security Checklist

- [ ] Revoke/rotate the fine-grained `demo-dal-bot` PAT (`GITHUB_TOKEN`) after judging.
- [ ] Double-check backup demo video & screenshots contain no API keys, bot tokens, or webhook URLs.
- [ ] Keep `demo-shop-victim` reset tag `v1-broken-demo` intact (do **not** hard-reset over `shop/`).

## Built By

- **Spandan Kothalkar (`@SpanzZzy`)** — Frontend, UX, Repo Reviewer UI, Victim Repo & Release Lead
- **Shubham Ingole (`@shubh4253`)** — Backend APIs, GitHub Automation, Alerts, Sync PIN & Voice Hardening
- **Pragati (`@tpragati515-oss`)** — Sprint 0–2 Gnani AI Voice Engine Foundation & Demo Assets
