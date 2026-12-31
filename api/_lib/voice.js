/**
 * Shared Voice Engine Helpers (Person C)
 *
 * Uses ES Modules + Node 20+ built-in fetch/Buffer/FormData ONLY.
 * No external npm packages. Server-side secrets stay strictly in process.env.
 *
 * Sprint 1: Exports Gnani config locks, payload guards, keyterms loader,
 * silent WAV stub generator, and deterministic intent fallback.
 * Sprints 2–3 will wire live Prisma v3.0 STT, Timbre v3.0 TTS, and Evon v3.5 Intent.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";

// Locked Gnani AI configuration (base URL + auth header + pinned v3 models)
export const GNANI_CONFIG = {
  baseUrl: "https://api.vachana.ai",
  authHeader: "X-API-Key-ID",
  sttPath: "/stt/v3",
  sttModel: "prisma-v3.0",
  intentPath: "/v1/chat/completions",
  intentModel: "evon-v3.5",
  ttsPath: "/api/v1/tts/inference",
  ttsModel: "timbre-v3.0",
  // Always use a timbre-v3.0 voice ID — never mix v2.5 voices with v3.0.
  defaultVoiceId: "Shivani"
};

// Stay safely under Vercel Hobby's 4.5 MB request payload limit.
export const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
export const MAX_TTS_CHARS = 250;

export const ALLOWED_INTENT_ACTIONS = new Set([
  "draft_pr",
  "draft_pr_and_notify",
  "notify_team",
  "read_diff",
  "dismiss",
  "unknown"
]);

const DEFAULT_KEYTERMS = [
  "payment.js",
  "orders.js",
  "applyCoupon",
  "getUserById",
  "PR",
  "pull request",
  "rollback",
  "notify team",
  "dismiss"
];

let cachedKeyterms = null;

/**
 * Loads default STT keyterms from public/demo-data/keyterms.json (cached).
 */
export async function loadDefaultKeyterms() {
  if (cachedKeyterms) return cachedKeyterms;
  try {
    const filePath = path.join(process.cwd(), "public", "demo-data", "keyterms.json");
    const raw = await readFile(filePath, "utf-8");
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : parsed.keyterms;
    if (Array.isArray(list) && list.length > 0) {
      cachedKeyterms = list.filter((item) => typeof item === "string" && item.trim());
      return cachedKeyterms;
    }
  } catch {
    // Fall back safely if the JSON file isn't bundled in a local test.
  }
  return DEFAULT_KEYTERMS;
}

/**
 * Sets basic CORS headers and handles OPTIONS preflight requests.
 * Returns true if the request was already answered (preflight or wrong method).
 */
export function guardPostRequest(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return true;
  }

  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed. Use POST." });
    return true;
  }

  return false;
}

/**
 * Safely parses JSON request body whether Vercel pre-parsed it or not,
 * enforcing the 4 MB Vercel Hobby payload safety limit before parsing.
 */
export async function readJsonBody(req) {
  if (req.body && typeof req.body === "object") {
    const size = Buffer.byteLength(JSON.stringify(req.body), "utf8");
    if (size > MAX_AUDIO_BYTES) {
      const err = new Error("Request body exceeds the 4 MB Vercel limit.");
      err.statusCode = 413;
      throw err;
    }
    return req.body;
  }
  if (typeof req.body === "string") {
    if (Buffer.byteLength(req.body, "utf8") > MAX_AUDIO_BYTES) {
      const err = new Error("Request body exceeds the 4 MB Vercel limit.");
      err.statusCode = 413;
      throw err;
    }
    return req.body.trim() ? JSON.parse(req.body) : {};
  }

  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    totalBytes += buf.length;
    if (totalBytes > MAX_AUDIO_BYTES) {
      const err = new Error("Request body exceeds the 4 MB Vercel limit.");
      err.statusCode = 413;
      throw err;
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf-8").trim();
  return raw ? JSON.parse(raw) : {};
}

/**
 * Strips an optional data URI prefix (e.g. "data:audio/webm;base64,") and
 * checks that the decoded binary stays under MAX_AUDIO_BYTES (4 MB).
 */
export function decodeBase64Audio(audioBase64) {
  if (typeof audioBase64 !== "string" || !audioBase64.trim()) {
    throw new Error("audio_base64 is required.");
  }
  const cleaned = audioBase64.includes(",")
    ? audioBase64.split(",").pop().trim()
    : audioBase64.trim();

  const buffer = Buffer.from(cleaned, "base64");
  if (buffer.length === 0) {
    throw new Error("audio_base64 decoded to empty audio.");
  }
  if (buffer.length > MAX_AUDIO_BYTES) {
    const mb = (buffer.length / (1024 * 1024)).toFixed(2);
    throw new Error(`Audio clip is ${mb} MB, which exceeds the 4 MB Vercel limit.`);
  }
  return buffer;
}

/**
 * Normalizes common STT homophones ("VR" -> "PR") so intent routing is reliable.
 */
export function normalizeTranscript(rawTranscript = "") {
  return String(rawTranscript)
    .trim()
    .replace(/\b(vr|p\.r\.|pee\s*are)\b/gi, "PR")
    .replace(/\bpull\s+requests?\b/gi, "pull request")
    .replace(/\s+/g, " ");
}

/**
 * Deterministic keyword/regex intent classifier.
 * Used as a clean Sprint 1 stub AND as the Sprint 4 fallback when Evon v3.5
 * returns 403 SCOPE_NOT_ALLOWED, times out, or emits invalid JSON.
 */
export function classifyIntentFallback(rawTranscript = "", filePath = "the affected file") {
  const normalized = normalizeTranscript(rawTranscript);
  const text = normalized.toLowerCase();

  const wantsExplicitPr =
    /\b(pr|pull request|draft|patch|merge|banao)\b/.test(text);
  const wantsNotify =
    /\b(notify|alert|ping|slack|discord|team|bhej|bhejo|inform|message)\b/.test(text);
  const wantsDiff =
    /\b(diff|read|show|explain|describe|code|line|change|kya badla|samjhao|dikhao|padho)\b/.test(text);
  const wantsDismiss =
    /\b(dismiss|ignore|cancel|close|skip|rehne do|chhodo|band kar(?:o| do)?)\b/.test(text);
  const wantsGenericFix = /\bfix\b/.test(text) && !wantsDiff && !wantsDismiss;
  const wantsGenericDo = /\b(kar do|kardo)\b/.test(text);
  const wantsPr = wantsExplicitPr || wantsGenericFix || (wantsGenericDo && !wantsDismiss && !wantsDiff);

  // Check explicit dismiss before generic Hinglish action verbs ("kar do").
  if (wantsDismiss && !wantsExplicitPr && !wantsNotify) {
    return {
      normalized_transcript: normalized,
      action: "dismiss",
      spoken_reply: "Got it. Dismissing this incident from the active queue.",
      confidence: 0.9
    };
  }

  if (wantsPr && wantsNotify) {
    return {
      normalized_transcript: normalized,
      action: "draft_pr_and_notify",
      spoken_reply: `Opening a draft PR for ${filePath} and alerting the team now.`,
      confidence: 0.92
    };
  }

  if (wantsDiff && !wantsExplicitPr && !wantsNotify) {
    return {
      normalized_transcript: normalized,
      action: "read_diff",
      spoken_reply: `Reading the proposed unified diff for ${filePath}.`,
      confidence: 0.88
    };
  }

  if (wantsPr) {
    return {
      normalized_transcript: normalized,
      action: "draft_pr",
      spoken_reply: `Drafting a reviewable PR for ${filePath} now.`,
      confidence: 0.88
    };
  }

  if (wantsNotify) {
    return {
      normalized_transcript: normalized,
      action: "notify_team",
      spoken_reply: "Sending an incident alert to your team channel now.",
      confidence: 0.86
    };
  }

  return {
    normalized_transcript: normalized,
    action: "unknown",
    spoken_reply: "Sorry, I did not catch that. Say draft PR, notify team, read diff, or dismiss.",
    confidence: 0.35
  };
}

/**
 * Generates a tiny valid 0.3s silent WAV clip (base64) for Sprint 1 TTS stubbing
 * so the dashboard <audio> element can play cleanly without decoding errors.
 */
export function createSilentWavBase64(durationMs = 300, sampleRate = 8000) {
  const numSamples = Math.max(1, Math.floor((sampleRate * durationMs) / 1000));
  const numChannels = 1;
  const bitsPerSample = 16;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numSamples * blockAlign;

  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // Audio format: PCM
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  // Remaining bytes are already zeroed (silence).

  return buffer.toString("base64");
}
