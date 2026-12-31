/**
 * POST /api/voice-stt (Owned by Person C)
 *
 * Locked Request:  { audio_base64, mime_type, language_hint, keyterms }
 * Locked Response: { transcript, detected_language, provider_used }
 *
 * Sprint 1: Stub returning the exact locked JSON shape with 4 MB guard.
 * Sprint 2: Will swap stub for live Gnani Prisma v3.0 (POST /stt/v3).
 */

import {
  decodeBase64Audio,
  guardPostRequest,
  loadDefaultKeyterms,
  readJsonBody
} from "./_lib/voice.js";

export default async function handler(req, res) {
  if (guardPostRequest(req, res)) return;

  try {
    const body = await readJsonBody(req);
    const {
      audio_base64,
      mime_type = "audio/webm",
      language_hint = "en-IN",
      keyterms
    } = body;

    // Validate base64 audio and enforce the 4 MB Vercel safety cap.
    if (audio_base64) {
      decodeBase64Audio(audio_base64);
    }

    // Load default keyterms now so Sprint 2 can pass them straight to Prisma v3.0.
    const activeKeyterms =
      Array.isArray(keyterms) && keyterms.length > 0
        ? keyterms
        : await loadDefaultKeyterms();

    // Validate MIME compatibility note for Chrome (webm), Safari/iOS (mp4), and WAV.
    void mime_type;
    void activeKeyterms;

    return res.status(200).json({
      transcript: "Yes, draft a PR and notify the team.",
      detected_language: language_hint || "en-IN",
      provider_used: "stub"
    });
  } catch (err) {
    const status = /4 MB/.test(err.message) ? 413 : 400;
    return res.status(status).json({
      error: err.message || "Invalid STT request."
    });
  }
}
