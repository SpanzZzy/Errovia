/**
 * Shared Voice Engine Helpers (Person C)
 *
 * Uses ES Modules + Node 20+ built-in fetch/Buffer/FormData ONLY.
 * No external npm packages. Server-side secrets stay strictly in process.env.
 *
 * Sprint 2: Live Gnani Prisma v3.0 STT helper (FormData + Blob, keyterms ON/OFF,
 * transliterate output style, AbortController timeout).
 * Sprint 3 will wire live Timbre v3.0 TTS and Evon v3.5 Intent.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";

// Locked Gnani AI configuration (base URL + auth header + pinned v3 models)
export const GNANI_CONFIG = {
  baseUrl: "https://api.vachana.ai",
  authHeader: "X-API-Key-ID",
  sttPath: "/stt/v3",
  sttModel: "prisma-v3.0",
  sttOutputStyle: "transliterate",
  sttTimeoutMs: 12000,
  intentPath: "/v1/chat/completions",
  intentModel: "evon-v3.5",
  intentTimeoutMs: 10000,
  ttsPath: "/api/v1/tts/inference",
  ttsModel: "timbre-v3.0",
  ttsTimeoutMs: 12000,
  // Always use a timbre-v3.0 voice ID — never mix v2.5 voices with v3.0.
  defaultVoiceId: "Shivani"
};

export const MAX_KEYTERMS = 200;

const MIME_TO_EXT = {
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/m4a": "m4a",
  "audio/aac": "aac",
  "audio/wav": "wav",
  "audio/wave": "wav",
  "audio/x-wav": "wav",
  "audio/ogg": "ogg",
  "audio/flac": "flac",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3"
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
  "draft PR",
  "rollback",
  "hotfix",
  "commit",
  "diff",
  "unified diff",
  "stack trace",
  "webhook",
  "TypeError",
  "null",
  "Promise",
  "await",
  "notify team",
  "alert",
  "dismiss",
  "demo-shop-victim",
  "Errovia",
  "deploy",
  "500 error",
  "checkout"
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
 * Strips codec parameters (e.g. "audio/webm;codecs=opus" -> "audio/webm")
 * and returns a clean MIME type plus matching filename extension.
 */
export function normalizeAudioMime(rawMimeType = "audio/wav") {
  const cleanMime = String(rawMimeType || "audio/wav")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (!MIME_TO_EXT[cleanMime]) {
    const err = new Error(
      `Unsupported audio format (${cleanMime}). Please refresh the page — recording uses WAV now (supported: mp3, aac, ogg, m4a, flac, wav).`
    );
    err.status = 415;
    throw err;
  }
  return {
    mimeType: cleanMime,
    extension: MIME_TO_EXT[cleanMime]
  };
}

/**
 * Resolves STT keyterms cleanly so you can easily compare keyterms ON vs OFF:
 * - keyterms: false or []  -> [] (disabled)
 * - keyterms: ["a", "b"]   -> sanitized array (max 200)
 * - keyterms: "a, b"       -> split & sanitized array (max 200)
 * - keyterms: undefined    -> default list from public/demo-data/keyterms.json
 */
export async function resolveKeyterms(requestedKeyterms) {
  if (requestedKeyterms === false) return [];
  if (Array.isArray(requestedKeyterms)) {
    return requestedKeyterms
      .map((term) => String(term).trim())
      .filter(Boolean)
      .slice(0, MAX_KEYTERMS);
  }
  if (typeof requestedKeyterms === "string") {
    return requestedKeyterms
      .split(",")
      .map((term) => term.trim())
      .filter(Boolean)
      .slice(0, MAX_KEYTERMS);
  }
  const defaults = await loadDefaultKeyterms();
  return defaults.slice(0, MAX_KEYTERMS);
}

/**
 * Maps browser language hints to Gnani Prisma v3.0 language_code values.
 */
export function mapSttLanguageCode(languageHint = "indic-auto") {
  const raw = String(languageHint || "").trim();
  if (!raw || raw === "auto" || raw === "unknown") return "indic-auto";
  return raw;
}

/**
 * Calls live Gnani Prisma v3.0 REST STT (POST https://api.vachana.ai/stt/v3)
 * using Node 20+ built-in FormData + Blob + fetch.
 */
export async function transcribeWithGnaniStt({
  audioBuffer,
  mimeType = "audio/webm",
  languageHint = "indic-auto",
  keyterms = [],
  outputStyle = GNANI_CONFIG.sttOutputStyle,
  apiKey = process.env.GNANI_API_KEY
}) {
  if (!apiKey) {
    const err = new Error("Speech-to-text API key (GNANI_API_KEY) is not configured on this environment.");
    err.status = 503;
    throw err;
  }

  const { mimeType: cleanMime, extension } = normalizeAudioMime(mimeType);
  const languageCode = mapSttLanguageCode(languageHint);

  const buildSttFormData = () => {
    const form = new FormData();
    const audioBlob = new Blob([audioBuffer], { type: cleanMime });
    form.append("audio_file", audioBlob, `recording.${extension}`);
    // Always pin prisma-v3.0 explicitly (omitting falls back to prisma-v2.5).
    form.append("model", GNANI_CONFIG.sttModel);
    form.append("language_code", languageCode);
    form.append("output_style", outputStyle || GNANI_CONFIG.sttOutputStyle);

    if (Array.isArray(keyterms) && keyterms.length > 0) {
      form.append("keyterms", keyterms.slice(0, MAX_KEYTERMS).join(","));
    }
    return form;
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GNANI_CONFIG.sttTimeoutMs);

  try {
    let response = await fetch(`${GNANI_CONFIG.baseUrl}${GNANI_CONFIG.sttPath}`, {
      method: "POST",
      headers: {
        [GNANI_CONFIG.authHeader]: apiKey
      },
      body: buildSttFormData(),
      signal: controller.signal
    });

    // Gnani Free/PAYG tier limits to 1 req/sec & 1 active request; retry once after 1.1s on 429
    if (response.status === 429) {
      await response.body?.cancel?.();
      await new Promise((resolve) => setTimeout(resolve, 1100));
      response = await fetch(`${GNANI_CONFIG.baseUrl}${GNANI_CONFIG.sttPath}`, {
        method: "POST",
        headers: {
          [GNANI_CONFIG.authHeader]: apiKey
        },
        body: buildSttFormData(),
        signal: controller.signal
      });
    }

    const rawBody = await response.text();
    let data = {};
    try {
      data = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      data = { raw: rawBody };
    }

    if (!response.ok) {
      const errDetail =
        response.status === 429
          ? "Gnani STT rate limited (1 req/sec and 1 active request at a time on Free/PAYG tier). Please wait a moment and try again."
          : typeof data.error === "string"
            ? data.error
            : data.error?.message ||
              data.message ||
              data.detail ||
              (data.error ? JSON.stringify(data.error) : "") ||
              `Gnani STT failed with HTTP ${response.status}`;
      const err = new Error(errDetail);
      err.status = response.status === 403 ? 403 : response.status === 429 ? 429 : 502;
      err.upstreamStatus = response.status;
      err.upstreamBody = typeof data.raw === "string" ? data.raw.slice(0, 240) : data;
      throw err;
    }

    const transcript = String(
      data.transcript ?? data.text ?? data.output ?? data.data?.transcript ?? ""
    ).trim();

    const detectedLanguage = String(
      data.detected_language ?? data.language_code ?? data.language ?? languageCode
    ).trim();

    return {
      transcript,
      detected_language: detectedLanguage || languageCode,
      provider_used: "gnani-prisma-v3.0"
    };
  } catch (err) {
    if (err.name === "AbortError") {
      const timeoutErr = new Error(
        `Gnani STT timed out after ${GNANI_CONFIG.sttTimeoutMs / 1000}s.`
      );
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Calls live Gnani Evon v3.5 chat completions for intent routing
 * with reasoning_effort: "none" for low-latency deterministic JSON output.
 * Always falls back safely to classifyIntentFallback() on missing key,
 * timeout, 403/5xx, or invalid JSON.
 */
export async function classifyIntentWithGnaniEvon({
  transcript = "",
  incidentId = null,
  filePath = "the affected file",
  rootCause = "",
  unifiedDiff = "",
  apiKey = process.env.GNANI_API_KEY
}) {
  const normalized = normalizeTranscript(transcript);
  if (!normalized) {
    return classifyIntentFallback("", filePath);
  }
  if (!apiKey) {
    return classifyIntentFallback(normalized, filePath);
  }

  const systemPrompt = [
    "You are the intent router for Errovia, an on-call incident assistant.",
    "Return ONLY a single valid JSON object with keys: normalized_transcript, action, spoken_reply, confidence.",
    'Allowed action values: "draft_pr", "draft_pr_and_notify", "notify_team", "read_diff", "dismiss", "unknown".',
    "Handle English and Hinglish commands (e.g. 'Haan PR draft kar do aur team ko alert bhej do' -> 'draft_pr_and_notify', 'dismiss kar do' -> 'dismiss').",
    "Normalize homophones like 'VR' -> 'PR'.",
    "Keep spoken_reply concise (under 20 words, plain English)."
  ].join(" ");

  const userPayload = {
    transcript: normalized,
    incident_id: incidentId || null,
    file_path: filePath || "the affected file",
    root_cause: String(rootCause || "").slice(0, 300),
    has_diff: Boolean(String(unifiedDiff || "").trim())
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GNANI_CONFIG.intentTimeoutMs);

  try {
    const response = await fetch(`${GNANI_CONFIG.baseUrl}${GNANI_CONFIG.intentPath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [GNANI_CONFIG.authHeader]: apiKey
      },
      body: JSON.stringify({
        model: GNANI_CONFIG.intentModel,
        reasoning_effort: "none",
        temperature: 0,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: JSON.stringify(userPayload) }
        ]
      }),
      signal: controller.signal
    });

    if (!response.ok) {
      console.warn(`[voice-intent] Evon returned HTTP ${response.status}; using fallback.`);
      return classifyIntentFallback(normalized, filePath);
    }

    const data = await response.json();
    const content = String(data?.choices?.[0]?.message?.content || "").trim();
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return classifyIntentFallback(normalized, filePath);
    }

    const parsed = JSON.parse(jsonMatch[0]);
    const action = ALLOWED_INTENT_ACTIONS.has(parsed.action) ? parsed.action : null;
    if (!action) {
      return classifyIntentFallback(normalized, filePath);
    }

    const confidence = Number(parsed.confidence);
    return {
      normalized_transcript: normalizeTranscript(parsed.normalized_transcript || normalized),
      action,
      spoken_reply:
        String(parsed.spoken_reply || "").trim() ||
        classifyIntentFallback(normalized, filePath).spoken_reply,
      confidence: Number.isFinite(confidence)
        ? Math.max(0, Math.min(1, confidence))
        : 0.9
    };
  } catch (err) {
    console.warn(`[voice-intent] Evon failed (${err.message || err}); using fallback.`);
    return classifyIntentFallback(normalized, filePath);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Calls live Gnani Timbre v3.0 TTS (POST https://api.vachana.ai/api/v1/tts/inference).
 * Falls back cleanly to a tiny silent WAV stub if GNANI_API_KEY is missing or upstream fails.
 */
export async function synthesizeWithGnaniTts({
  text = "",
  languageCode = "en-IN",
  voiceId = GNANI_CONFIG.defaultVoiceId,
  apiKey = process.env.GNANI_API_KEY
}) {
  const clippedText = String(text || "").trim().slice(0, MAX_TTS_CHARS);
  if (!apiKey) {
    return {
      audio_base64: createSilentWavBase64(300, 8000),
      mime_type: "audio/wav",
      provider_used: "stub-no-key"
    };
  }

  const safeLanguage = String(languageCode || "en-IN").trim() || "en-IN";
  const safeVoice = String(voiceId || GNANI_CONFIG.defaultVoiceId).trim() || GNANI_CONFIG.defaultVoiceId;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GNANI_CONFIG.ttsTimeoutMs);

  try {
    const response = await fetch(`${GNANI_CONFIG.baseUrl}${GNANI_CONFIG.ttsPath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [GNANI_CONFIG.authHeader]: apiKey
      },
      body: JSON.stringify({
        text: clippedText,
        voice: safeVoice,
        model: GNANI_CONFIG.ttsModel,
        language: safeLanguage,
        audio_config: {
          sample_rate: 16000,
          container: "wav"
        }
      }),
      signal: controller.signal
    });

    if (!response.ok) {
      console.warn(`[voice-tts] Timbre returned HTTP ${response.status}; using silent stub.`);
      return {
        audio_base64: createSilentWavBase64(300, 8000),
        mime_type: "audio/wav",
        provider_used: "stub-fallback"
      };
    }

    const contentType = String(response.headers.get("content-type") || "").toLowerCase();
    if (contentType.startsWith("audio/") || contentType.includes("octet-stream")) {
      const arrayBuf = await response.arrayBuffer();
      const audioBase64 = Buffer.from(arrayBuf).toString("base64");
      if (!audioBase64) throw new Error("Empty binary audio from Timbre TTS.");
      return {
        audio_base64: audioBase64,
        mime_type: contentType.startsWith("audio/") ? contentType.split(";")[0].trim() : "audio/wav",
        provider_used: "gnani-timbre-v3.0"
      };
    }

    const data = await response.json();
    const audioBase64 = String(
      data.audio_base64 ?? data.audio ?? data.data?.audio_base64 ?? data.data?.audio ?? ""
    ).trim();
    if (!audioBase64) {
      throw new Error("No audio_base64 returned by Timbre TTS.");
    }
    const mimeType = String(
      data.mime_type ?? data.content_type ?? data.data?.mime_type ?? "audio/wav"
    )
      .split(";")[0]
      .trim();

    return {
      audio_base64: audioBase64,
      mime_type: mimeType || "audio/wav",
      provider_used: "gnani-timbre-v3.0"
    };
  } catch (err) {
    console.warn(`[voice-tts] Timbre failed (${err.message || err}); using silent stub.`);
    return {
      audio_base64: createSilentWavBase64(300, 8000),
      mime_type: "audio/wav",
      provider_used: "stub-fallback"
    };
  } finally {
    clearTimeout(timer);
  }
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
