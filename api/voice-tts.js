/**
 * POST /api/voice-tts (Owned by Person C)
 *
 * Locked Request:  { text, language_code, voice_id }
 * Locked Response: { audio_base64, mime_type, provider_used }
 *
 * Calls live Gnani Timbre v3.0 (POST /api/v1/tts/inference) with safe
 * silent WAV fallback when GNANI_API_KEY is missing or upstream fails.
 */

import {
  GNANI_CONFIG,
  guardPostRequest,
  MAX_TTS_CHARS,
  readJsonBody,
  synthesizeWithGnaniTts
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

    const result = await synthesizeWithGnaniTts({
      text: cleanText.slice(0, MAX_TTS_CHARS),
      languageCode: language_code,
      voiceId: voice_id
    });

    return res.status(200).json(result);
  } catch (err) {
    const status = err.statusCode === 413 || /4 MB/.test(err.message || "") ? 413 : 400;
    return res.status(status).json({
      error: err.message || "Invalid TTS request."
    });
  }
}
