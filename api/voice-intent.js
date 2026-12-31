/**
 * POST /api/voice-intent (Owned by Person C)
 *
 * Locked Request:  { transcript, incident_id, file_path, root_cause, unified_diff }
 * Locked Response: { normalized_transcript, action, spoken_reply, confidence }
 * Allowed actions: "draft_pr" | "draft_pr_and_notify" | "notify_team" | "read_diff" | "dismiss" | "unknown"
 *
 * Calls live Gnani Evon v3.5 (reasoning_effort: "none") with deterministic
 * keyword/regex fallback inside api/_lib/voice.js.
 */

import {
  ALLOWED_INTENT_ACTIONS,
  classifyIntentWithGnaniEvon,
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

    const result = await classifyIntentWithGnaniEvon({
      transcript,
      incidentId: incident_id,
      filePath: file_path || "the affected file",
      rootCause: root_cause,
      unifiedDiff: unified_diff
    });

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
