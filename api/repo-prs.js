/**
 * GET /api/repo-prs?repo_url=...
 * Lists open pull requests for a public repository.
 *
 * POST /api/repo-prs
 * Actions:
 * - { action: "review", repo_url, pr_number } -> detailed review & recommendation
 * - { action: "merge" | "request_changes" | "reject", repo_url, pr_number, approved: true, note }
 *   Strictly gated by approved: true AND write access on the repository.
 */

import {
  checkRateLimit,
  fetchGitHubJson,
  getRepoAccess,
  parseGitHubRepoUrl,
  readJsonBody,
  reviewPullRequest,
  setCorsHeaders
} from "./_lib/repo-bot.js";

export default async function handler(req, res) {
  setCorsHeaders(res, "GET, POST, OPTIONS");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method === "GET") {
    try {
      const repoUrl = String(req.query?.repo_url || "").trim();
      const parsed = parseGitHubRepoUrl(repoUrl);
      if (!parsed) {
        return res.status(400).json({ error: "Query parameter repo_url is required." });
      }
      const repoMeta = await getRepoAccess(parsed.owner, parsed.repo);
      const pullsRes = await fetchGitHubJson(
        `/repos/${encodeURIComponent(repoMeta.owner)}/${encodeURIComponent(repoMeta.repo)}/pulls?state=open&per_page=10`
      );
      if (!pullsRes.ok) {
        return res.status(502).json({ error: `Could not list PRs (HTTP ${pullsRes.status}).` });
      }
      const prs = (Array.isArray(pullsRes.data) ? pullsRes.data : []).map((pr) => ({
        number: pr.number,
        title: pr.title,
        author: pr.user?.login || "contributor",
        html_url: pr.html_url,
        created_at: pr.created_at,
        head_ref: pr.head?.ref || "",
        base_ref: pr.base?.ref || "",
        draft: Boolean(pr.draft)
      }));
      return res.status(200).json({
        repo: `${repoMeta.owner}/${repoMeta.repo}`,
        can_write: repoMeta.canWrite,
        prs
      });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || "Failed to fetch PRs." });
    }
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Use GET or POST." });
  }

  const limit = checkRateLimit(req, "repo_prs", 20, 60 * 60 * 1000);
  if (!limit.allowed) {
    return res.status(429).json({ error: `Rate limit reached. Retry in ${limit.retryAfterSec}s.` });
  }

  try {
    const body = await readJsonBody(req);
    const { action = "review", repo_url = "", pr_number, approved = false, note = "" } = body;
    const parsed = parseGitHubRepoUrl(repo_url);
    const prNum = Number(pr_number);
    if (!parsed || !Number.isInteger(prNum) || prNum <= 0) {
      return res.status(400).json({ error: "Valid repo_url and pr_number are required." });
    }

    if (action === "review") {
      const review = await reviewPullRequest(parsed.owner, parsed.repo, prNum);
      return res.status(200).json(review);
    }

    if (!["merge", "request_changes", "reject"].includes(action)) {
      return res.status(400).json({ error: "Unsupported PR action." });
    }

    if (approved !== true) {
      return res.status(403).json({
        error: "Explicit owner approval (approved: true) is required before acting on a PR."
      });
    }

    const repoMeta = await getRepoAccess(parsed.owner, parsed.repo);
    if (!repoMeta.canWrite || !process.env.GITHUB_TOKEN) {
      return res.status(200).json({
        completed: false,
        mode: "read_only_suggestion",
        message: "Read-only mode: this public repo is not authorized for bot writes. Open the PR on GitHub to perform this action directly.",
        pr_url: `${repoMeta.htmlUrl}/pull/${prNum}`
      });
    }

    if (action === "merge") {
      const mergeRes = await fetchGitHubJson(
        `/repos/${encodeURIComponent(repoMeta.owner)}/${encodeURIComponent(repoMeta.repo)}/pulls/${prNum}/merge`,
        {
          method: "PUT",
          body: { merge_method: "squash", commit_title: `Merge PR #${prNum} (approved via Demo-Dull-Bot)` }
        }
      );
      if (!mergeRes.ok) {
        return res.status(mergeRes.status === 405 ? 409 : 502).json({
          error: mergeRes.data?.message || `Merge failed (HTTP ${mergeRes.status}).`
        });
      }
      return res.status(200).json({
        completed: true,
        action: "merge",
        merged: Boolean(mergeRes.data.merged),
        sha: mergeRes.data.sha || null,
        message: mergeRes.data.message || "Pull request merged successfully."
      });
    }

    if (action === "request_changes") {
      const comment = String(note || "").trim() || "Thanks for the PR! Please address the review findings above before merging.";
      const reviewRes = await fetchGitHubJson(
        `/repos/${encodeURIComponent(repoMeta.owner)}/${encodeURIComponent(repoMeta.repo)}/issues/${prNum}/comments`,
        { method: "POST", body: { body: `**Demo-Dull-Bot Review — Changes Requested**\n\n${comment}` } }
      );
      if (!reviewRes.ok) {
        return res.status(502).json({ error: reviewRes.data?.message || "Could not post review comment." });
      }
      return res.status(200).json({
        completed: true,
        action: "request_changes",
        comment_url: reviewRes.data.html_url || null,
        message: "Requested changes posted on the pull request."
      });
    }

    // reject -> close PR cleanly
    const closeRes = await fetchGitHubJson(
      `/repos/${encodeURIComponent(repoMeta.owner)}/${encodeURIComponent(repoMeta.repo)}/pulls/${prNum}`,
      { method: "PATCH", body: { state: "closed" } }
    );
    if (!closeRes.ok) {
      return res.status(502).json({ error: closeRes.data?.message || "Could not close pull request." });
    }
    return res.status(200).json({
      completed: true,
      action: "reject",
      message: `Pull request #${prNum} closed.`
    });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || "PR action failed." });
  }
}
