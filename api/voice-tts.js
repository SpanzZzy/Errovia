/**
 * POST /api/voice-tts (Owned by Person C)
 *
 * Locked Request:  { text, language_code, voice_id }
 * Locked Response: { audio_base64, mime_type, provider_used }
 *
 * Sprint 1: Stub returning a tiny valid silent WAV (base64) with exact locked shape.
 * Sprint 3: Will swap stub for live Gnani Timbre v3.0 (POST /api/v1/tts/inference).
 */

import {
  createSilentWavBase64,
  GNANI_CONFIG,
  guardPostRequest,
  MAX_TTS_CHARS,
  readJsonBody
} from "./_lib/voice.js";

export default async function handler(req, res) {
  if (guardPostRequest(req, res)) return;

  try {
    const body = await readJsonBody(req);
    const {
      text = "",
      language_code = "en-IN",
      voice_id = GNANI_CONFIG.defaultVoiceId
    } = body;

    const cleanText = String(text).trim();
    if (!cleanText) {
      return res.status(400).json({ error: "text is required." });
    }

    // Keep TTS input concise for low-latency spoken incident summaries.
    const clippedText = cleanText.slice(0, MAX_TTS_CHARS);

    // Reserved for Sprint 3 Timbre v3.0 request.
    void clippedText;
    void language_code;
    void voice_id;

    return res.status(200).json({
      audio_base64: createSilentWavBase64(300, 8000),
      mime_type: "audio/wav",
      provider_used: "stub"
    });
  } catch (err) {
    const status = err.statusCode === 413 || /4 MB/.test(err.message || "") ? 413 : 400;
    return res.status(status).json({
      error: err.message || "Invalid TTS request."
    });
  }
}
