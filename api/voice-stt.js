/**
 * POST /api/voice-stt (Owned by Person C)
 *
 * Locked Request:  { audio_base64, mime_type, language_hint, keyterms }
 * Locked Response: { transcript, detected_language, provider_used }
 *
 * Sprint 2: Live Gnani Prisma v3.0 STT (POST https://api.vachana.ai/stt/v3)
 * with multipart FormData + Blob, chrome/safari MIME handling, 4 MB guard,
 * transliterate output style, and keyterms ON/OFF support.
 *
 * Tip: Send `keyterms: false` (or `[]`) to test accuracy with keyterms OFF,
 * or omit `keyterms` to load defaults from public/demo-data/keyterms.json.
 */

import {
  decodeBase64Audio,
  guardPostRequest,
  readJsonBody,
  resolveKeyterms,
  transcribeWithGnaniStt
} from "./_lib/voice.js";

export default async function handler(req, res) {
  if (guardPostRequest(req, res)) return;

  try {
    const body = await readJsonBody(req);
    const {
      audio_base64,
      mime_type = "audio/webm",
      language_hint = "indic-auto",
      keyterms,
      output_style
    } = body;

    // Require audio_base64 when calling live Gnani STT; still enforce 4 MB limit.
    if (!audio_base64) {
      if (!process.env.GNANI_API_KEY) {
        return res.status(200).json({
          transcript: "Yes, draft a PR and notify the team.",
          detected_language: language_hint || "en-IN",
          provider_used: "stub-no-key"
        });
      }
      return res.status(400).json({
        error: "audio_base64 is required for live speech-to-text."
      });
    }

    const audioBuffer = decodeBase64Audio(audio_base64);
    const activeKeyterms = await resolveKeyterms(keyterms);

    const result = await transcribeWithGnaniStt({
      audioBuffer,
      mimeType: mime_type,
      languageHint: language_hint,
      keyterms: activeKeyterms,
      outputStyle: output_style
    });

    // Return exact locked JSON response shape.
    return res.status(200).json({
      transcript: result.transcript,
      detected_language: result.detected_language,
      provider_used: result.provider_used
    });
  } catch (err) {
    const status = err.status || (/4 MB/.test(err.message) ? 413 : 400);
    return res.status(status).json({
      error: err.message || "STT request failed.",
      ...(err.upstreamStatus ? { upstream_status: err.upstreamStatus } : {})
    });
  }
}
