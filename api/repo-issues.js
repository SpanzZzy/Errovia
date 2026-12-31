/**
 * POST /api/repo-issues
 * Publishes ONE approved suggested issue at a time (sequentially).
 *
 * Security & Read-Only Guarantee:
 * - Rejects unless approved === true.
 * - Checks write permission on the repo via GitHub API.
 * - For public repos where Demo-Dull-Bot does NOT have write access,
 *   returns a read-only suggestion + pre-filled GitHub issue URL instead of writing.
 */

import {
  checkRateLimit,
  fetchGitHubJson,
  getRepoAccess,
  guardPostRequest,
  parseGitHubRepoUrl,
  readJsonBody
} from "./_lib/repo-bot.js";

export default async function handler(req, res) {
  if (guardPostRequest(req, res)) return;

  const limit = checkRateLimit(req, "repo_issues", 12, 60 * 60 * 1000);
  if (!limit.allowed) {
    return res.status(429).json({
      error: `Issue publish rate limit reached. Retry in ${limit.retryAfterSec}s.`
    });
  }

  try {
    const body = await readJsonBody(req);
    const {
      repo_url = "",
      title = "",
      body: issueBody = "",
      labels = [],
      approved = false
    } = body;

    if (approved !== true) {
      return res.status(403).json({
        error: "Explicit user approval (approved: true) is required before publishing an issue."
      });
    }

    const parsed = parseGitHubRepoUrl(repo_url);
    if (!parsed) {
      return res.status(400).json({ error: "Invalid GitHub repository URL." });
    }
    const cleanTitle = String(title || "").trim().slice(0, 140);
    if (!cleanTitle) {
      return res.status(400).json({ error: "Missing required field: title." });
    }

    const repoMeta = await getRepoAccess(parsed.owner, parsed.repo);
    const cleanBody = String(issueBody || "").trim().slice(0, 8000);

    // Public repos without bot write access stay strictly read-only.
    if (!repoMeta.canWrite || !process.env.GITHUB_TOKEN) {
      const params = new URLSearchParams({ title: cleanTitle, body: cleanBody });
      return res.status(200).json({
        published: false,
        mode: "read_only_suggestion",
        message:
          "Read-only mode: this public repo is not authorized for direct bot writes. Open the pre-filled link to publish it yourself.",
        new_issue_url: `${repoMeta.htmlUrl}/issues/new?${params.toString()}`
      });
    }

    const createRes = await fetchGitHubJson(
      `/repos/${encodeURIComponent(repoMeta.owner)}/${encodeURIComponent(repoMeta.repo)}/issues`,
      {
        method: "POST",
        body: {
          title: cleanTitle,
          body: cleanBody,
          labels: Array.isArray(labels) ? labels.slice(0, 3) : []
        }
      }
    );

    if (!createRes.ok) {
      return res.status(createRes.status === 403 ? 403 : 502).json({
        error: createRes.data?.message || `GitHub issue creation failed (HTTP ${createRes.status}).`
      });
    }

    return res.status(200).json({
      published: true,
      mode: "published",
      issue_number: createRes.data.number,
      issue_url: createRes.data.html_url,
      title: createRes.data.title
    });
  } catch (err) {
    return res.status(err.status || 500).json({
      error: err.message || "Could not publish issue."
    });
  }
}
