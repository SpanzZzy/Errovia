/**
 * POST /api/repo-analyze
 * Request:  { repo_url, prompt }
 * Response: { analysis_id, repo, files_scanned, total_findings, issues (max 3), mode }
 */

import {
  analyzePublicRepo,
  checkRateLimit,
  guardPostRequest,
  readJsonBody
} from "./_lib/repo-bot.js";

export default async function handler(req, res) {
  if (guardPostRequest(req, res)) return;

  const limit = checkRateLimit(req, "repo_analyze", 10, 60 * 60 * 1000);
  if (!limit.allowed) {
    return res.status(429).json({
      error: `Rate limit reached. Please retry in ${limit.retryAfterSec}s.`
    });
  }

  try {
    const body = await readJsonBody(req);
    const repoUrl = String(body.repo_url || "").trim();
    const prompt = String(body.prompt || "").trim().slice(0, 600);
    if (!repoUrl) {
      return res.status(400).json({ error: "Missing required field: repo_url." });
    }

    const result = await analyzePublicRepo(repoUrl, prompt);
    return res.status(200).json(result);
  } catch (err) {
    return res.status(err.status || 500).json({
      error: err.message || "Repository analysis failed."
    });
  }
}
