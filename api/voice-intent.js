/**
 * POST /api/voice-intent (Owned by Person C)
 *
 * Locked Request:  { transcript, incident_id, file_path, root_cause, unified_diff }
 * Locked Response: { normalized_transcript, action, spoken_reply, confidence }
 * Allowed actions: "draft_pr" | "draft_pr_and_notify" | "notify_team" | "read_diff" | "dismiss" | "unknown"
 *
 * Sprint 1: Stub using deterministic keyword/regex routing (exact locked JSON shape).
 * Sprint 3: Will call Gnani Evon v3.5 (reasoning_effort: "none") with this fallback.
 */

import {
  ALLOWED_INTENT_ACTIONS,
  classifyIntentFallback,
  guardPostRequest,
  readJsonBody
} from "./_lib/voice.js";

export default async function handler(req, res) {
  if (guardPostRequest(req, res)) return;

  try {
    const body = await readJsonBody(req);
    const {
      transcript = "",
      incident_id = null,
      file_path = "src/payment.js",
      root_cause = "",
      unified_diff = ""
    } = body;

    // Reserved for Sprint 3 Evon v3.5 prompt context.
    void incident_id;
    void root_cause;
    void unified_diff;

    const result = classifyIntentFallback(transcript, file_path || "the affected file");

    // Guarantee action is always inside the locked enum.
    const safeAction = ALLOWED_INTENT_ACTIONS.has(result.action)
      ? result.action
      : "unknown";

    return res.status(200).json({
      normalized_transcript: result.normalized_transcript,
      action: safeAction,
      spoken_reply: result.spoken_reply,
      confidence: result.confidence
    });
  } catch (err) {
    const status = err.statusCode === 413 || /4 MB/.test(err.message || "") ? 413 : 400;
    return res.status(status).json({
      error: err.message || "Invalid voice intent request."
    });
  }
}
