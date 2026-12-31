/**
 * Demo-Dull-Bot Shared Backend Helpers
 *
 * Public-repo-first, read-only by default:
 * - Anyone can paste a public GitHub repo URL to get up to 3 grouped issue suggestions.
 * - Publishing issues or merging/reviewing PRs ONLY happens when:
 *   1. The user explicitly approves the action (approved: true).
 *   2. The server's GITHUB_TOKEN actually has write/push access to that repo.
 * - Uses ES Modules + Node 20+ built-in fetch ONLY (zero npm dependencies).
 */

import { GNANI_CONFIG, guardPostRequest, readJsonBody } from "./voice.js";

const GITHUB_API = "https://api.github.com";
const MAX_ISSUES_PER_ANALYSIS = 3;
const MAX_FILES_TO_SCAN = 10;
const MAX_FILE_BYTES = 32000;

// Best-effort in-memory rate limits (per serverless instance)
const rateBuckets = new Map();

export function checkRateLimit(req, bucketName, maxRequests = 12, windowMs = 60 * 60 * 1000) {
  const ip =
    String(req.headers["x-forwarded-for"] || req.headers["x-real-ip"] || "local")
      .split(",")[0]
      .trim() || "local";
  const key = `${bucketName}:${ip}`;
  const now = Date.now();
  const entry = rateBuckets.get(key) || { count: 0, resetAt: now + windowMs };
  if (now > entry.resetAt) {
    entry.count = 0;
    entry.resetAt = now + windowMs;
  }
  entry.count += 1;
  rateBuckets.set(key, entry);
  if (entry.count > maxRequests) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000))
    };
  }
  return { allowed: true, remaining: Math.max(0, maxRequests - entry.count) };
}

export function setCorsHeaders(res, methods = "GET, POST, OPTIONS") {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", methods);
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

export { guardPostRequest, readJsonBody };

export function parseGitHubRepoUrl(rawUrl = "") {
  const input = String(rawUrl || "").trim();
  if (!input) return null;

  // Allow shorthand "owner/repo" or full https://github.com/owner/repo URL
  const shorthand = input.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/);
  if (shorthand) {
    return {
      owner: shorthand[1],
      repo: shorthand[2],
      url: `https://github.com/${shorthand[1]}/${shorthand[2]}`
    };
  }

  try {
    const parsed = new URL(input);
    if (!/^(www\.)?github\.com$/i.test(parsed.hostname)) return null;
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return null;
    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/i, "");
    if (!owner || !repo) return null;
    return { owner, repo, url: `https://github.com/${owner}/${repo}` };
  } catch {
    return null;
  }
}

export function githubHeaders(includeToken = true) {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "Demo-Dull-Bot/1.0",
    "X-GitHub-Api-Version": "2022-11-28"
  };
  const token = String(process.env.GITHUB_TOKEN || "").trim();
  if (includeToken && token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function fetchGitHubJson(path, { method = "GET", body = null, useToken = true } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`${GITHUB_API}${path}`, {
      method,
      headers: {
        ...githubHeaders(useToken),
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text.slice(0, 200) };
    }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export async function getRepoAccess(owner, repo) {
  // Always check repo metadata; reject private repos.
  const metaRes = await fetchGitHubJson(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, {
    useToken: Boolean(process.env.GITHUB_TOKEN)
  });
  if (!metaRes.ok) {
    const err = new Error(
      metaRes.status === 404
        ? "Public repository not found (only public GitHub repos are supported)."
        : metaRes.status === 429 || metaRes.status === 403
          ? `GitHub API rate limit or access denied (HTTP ${metaRes.status}). Please retry shortly.`
          : `GitHub API error (HTTP ${metaRes.status}).`
    );
    err.status =
      metaRes.status === 404
        ? 404
        : metaRes.status === 429
          ? 429
          : metaRes.status === 403
            ? 403
            : 502;
    throw err;
  }
  const repoMeta = metaRes.data;
  if (repoMeta.private) {
    const err = new Error("Only public GitHub repositories are supported.");
    err.status = 403;
    throw err;
  }
  const canWrite = Boolean(repoMeta.permissions?.push || repoMeta.permissions?.admin);
  return {
    owner: repoMeta.owner?.login || owner,
    repo: repoMeta.name || repo,
    defaultBranch: repoMeta.default_branch || "main",
    description: repoMeta.description || "",
    stars: repoMeta.stargazers_count || 0,
    language: repoMeta.language || "Mixed",
    htmlUrl: repoMeta.html_url || `https://github.com/${owner}/${repo}`,
    canWrite
  };
}

function isScannableFile(filePath) {
  if (!filePath || /(^|\/)(node_modules|dist|build|\.git|coverage)\//.test(filePath)) return false;
  return /\.(js|mjs|cjs|ts|tsx|jsx|html|css|py)$/i.test(filePath);
}

export async function fetchSampleSourceFiles(owner, repo, defaultBranch) {
  const treeRes = await fetchGitHubJson(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(defaultBranch)}?recursive=1`
  );
  if (!treeRes.ok || !Array.isArray(treeRes.data?.tree)) {
    return [];
  }

  const candidates = treeRes.data.tree
    .filter((entry) => entry.type === "blob" && isScannableFile(entry.path))
    .slice(0, MAX_FILES_TO_SCAN);

  const files = [];
  for (const item of candidates) {
    const contentRes = await fetchGitHubJson(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${item.path
        .split("/")
        .map(encodeURIComponent)
        .join("/")}?ref=${encodeURIComponent(defaultBranch)}`
    );
    if (!contentRes.ok || !contentRes.data?.content) continue;
    try {
      const decoded = Buffer.from(contentRes.data.content, "base64")
        .toString("utf-8")
        .slice(0, MAX_FILE_BYTES);
      files.push({ path: item.path, content: decoded });
    } catch {
      // Skip unreadable files
    }
  }
  return files;
}

function runStaticChecks(files) {
  const findings = [];

  for (const file of files) {
    const lines = file.content.split(/\r?\n/);

    lines.forEach((line, idx) => {
      const lineNo = idx + 1;

      if (/\.innerHTML\s*=/.test(line) && /\+|`|\$\{/.test(line)) {
        findings.push({
          category: "security",
          severity: "high",
          file: file.path,
          line: lineNo,
          signal: "Dynamic HTML assigned to innerHTML (potential XSS)",
          fix: "Use textContent or safely escape untrusted values before rendering."
        });
      }

      if (/JSON\.parse\s*\(\s*localStorage\.getItem/.test(line)) {
        findings.push({
          category: "reliability",
          severity: "high",
          file: file.path,
          line: lineNo,
          signal: "Unguarded JSON.parse(localStorage.getItem(...)) can throw on corrupted/blocked storage",
          fix: "Wrap localStorage access and JSON.parse in try/catch with a safe fallback array/object."
        });
      }

      if (/\.trim\(\)\s*\.toUpperCase\(\)/.test(line) && !/if\s*\(/.test(line)) {
        findings.push({
          category: "reliability",
          severity: "high",
          file: file.path,
          line: lineNo,
          signal: "Unchecked .trim().toUpperCase() crashes when input is null or undefined",
          fix: "Guard against null/non-string values before calling string methods."
        });
      }

      if (/getUserById\s*\([^)]*\)/.test(line) && !/await\s+getUserById/.test(line) && !/async\s+function\s+getUserById/.test(line)) {
        findings.push({
          category: "reliability",
          severity: "high",
          file: file.path,
          line: lineNo,
          signal: "Possible missing await on async call getUserById()",
          fix: "Add await before getUserById() and handle missing user records."
        });
      }

      if (/email\.length\s*<\s*\d+/.test(line)) {
        findings.push({
          category: "validation",
          severity: "medium",
          file: file.path,
          line: lineNo,
          signal: "Weak email validation (checks length instead of format)",
          fix: "Use type=\"email\" plus a basic regex or standard email format check."
        });
      }

      if (/==\s*["'][A-Z0-9_-]+["']/.test(line)) {
        findings.push({
          category: "quality",
          severity: "low",
          file: file.path,
          line: lineNo,
          signal: "Loose equality (==) used instead of strict equality (===)",
          fix: "Replace == with === to avoid type-coercion bugs."
        });
      }

      if (/onclick=/.test(line) && /\.html$|\.js$/.test(file.path)) {
        findings.push({
          category: "quality",
          severity: "medium",
          file: file.path,
          line: lineNo,
          signal: "Inline onclick handler mixes markup with behavior",
          fix: "Attach click listeners using addEventListener and event delegation."
        });
      }

      if (/^\s*var\s+[A-Za-z_$]/.test(line)) {
        findings.push({
          category: "quality",
          severity: "low",
          file: file.path,
          line: lineNo,
          signal: "Legacy var declaration found (function-scoped leakage risk)",
          fix: "Replace var with const or let for predictable block scoping."
        });
      }

      if (/<button[^>]*>×<\/button>/.test(line) && !/aria-label=/.test(line)) {
        findings.push({
          category: "accessibility",
          severity: "low",
          file: file.path,
          line: lineNo,
          signal: "Icon-only close button missing aria-label",
          fix: "Add aria-label=\"Close\" for screen-reader users."
        });
      }
    });
  }

  return findings;
}

function groupFindingsIntoIssues(findings, files, userPrompt = "") {
  const security = findings.filter((f) => f.category === "security");
  const reliability = findings.filter((f) => f.category === "reliability");
  const qualityAndOther = findings.filter((f) =>
    ["validation", "quality", "accessibility"].includes(f.category)
  );

  const issues = [];
  const promptNote = userPrompt ? `\n\n**User focus:** ${userPrompt}` : "";

  if (reliability.length > 0) {
    const locations = reliability.slice(0, 6).map((f) => `- \`${f.file}:${f.line}\` — ${f.signal}`).join("\n");
    issues.push({
      id: "issue_1_reliability",
      title: "Fix runtime crash risks & unguarded state/input handling",
      severity: "high",
      category: "reliability",
      summary: `Found ${reliability.length} reliability risk(s) across input parsing, async calls, or storage reads that can crash the app at runtime.`,
      body: `### Summary\nAutomated scan detected runtime safety issues that can crash core flows under empty, null, or corrupted inputs.${promptNote}\n\n### Findings\n${locations}\n\n### Suggested Fixes\n- Guard nullable inputs (e.g. \`coupon\`) before calling \`.trim()\` / \`.toUpperCase()\`.\n- Wrap \`localStorage\` and \`JSON.parse\` calls in \`try/catch\` with safe defaults.\n- Ensure async helpers are properly \`await\`ed.`,
      suggested_fix: "Add null/type guards, wrap JSON.parse/localStorage in try/catch, and verify async calls use await.",
      files: [...new Set(reliability.map((f) => f.file))].slice(0, 5)
    });
  }

  if (security.length > 0) {
    const locations = security.slice(0, 6).map((f) => `- \`${f.file}:${f.line}\` — ${f.signal}`).join("\n");
    issues.push({
      id: "issue_2_security",
      title: "Sanitize dynamic HTML rendering to prevent XSS issues",
      severity: "high",
      category: "security",
      summary: `Found ${security.length} place(s) assigning dynamic strings directly to innerHTML, which exposes the UI to script injection.`,
      body: `### Summary\nDynamic values are interpolated directly into \`innerHTML\` templates.${promptNote}\n\n### Findings\n${locations}\n\n### Suggested Fixes\n- Replace \`innerHTML\` with \`textContent\` for plain text messages.\n- Build DOM nodes safely or escape untrusted user input before inserting HTML.`,
      suggested_fix: "Switch dynamic innerHTML echoes to textContent or properly escaped DOM nodes.",
      files: [...new Set(security.map((f) => f.file))].slice(0, 5)
    });
  }

  if (qualityAndOther.length > 0) {
    const locations = qualityAndOther.slice(0, 6).map((f) => `- \`${f.file}:${f.line}\` — ${f.signal}`).join("\n");
    issues.push({
      id: "issue_3_quality",
      title: "Improve validation, accessibility, and JS code consistency",
      severity: "medium",
      category: "quality",
      summary: `Grouped ${qualityAndOther.length} validation, accessibility, and maintainability improvements (equality checks, var usage, inline handlers, aria labels).`,
      body: `### Summary\nSeveral code quality, form validation, and accessibility inconsistencies were detected across the scanned files.${promptNote}\n\n### Findings\n${locations}\n\n### Suggested Fixes\n- Use strict equality (\`===\`) and modern \`const\`/\`let\` declarations.\n- Validate email format properly and guard empty form/checkout submissions.\n- Add \`aria-label\` attributes to icon buttons and replace inline \`onclick\` with \`addEventListener\`.`,
      suggested_fix: "Modernize var→const/let, use ===, strengthen email validation, and add missing aria-labels.",
      files: [...new Set(qualityAndOther.map((f) => f.file))].slice(0, 5)
    });
  }

  // If the repo is clean, still return up to 1 helpful improvement suggestion
  if (issues.length === 0 && files.length > 0) {
    issues.push({
      id: "issue_1_docs_tests",
      title: "Add automated tests and explicit error-boundary documentation",
      severity: "low",
      category: "quality",
      summary: `Scanned ${files.length} files with no obvious critical static bugs. Consider adding unit tests around your core flows.`,
      body: `### Summary\nNo high-severity static patterns were triggered across ${files.length} scanned files.${promptNote}\n\n### Suggested Improvements\n- Add smoke tests for critical user flows.\n- Document setup steps, environment variables, and edge-case handling in \`README.md\`.`,
      suggested_fix: "Add automated smoke tests and clear edge-case handling notes.",
      files: files.slice(0, 3).map((f) => f.path)
    });
  }

  // Strict requirement: maximum 3 issues per repository analysis
  return issues.slice(0, MAX_ISSUES_PER_ANALYSIS);
}

async function refineWithEvon(issues, repoMeta, userPrompt) {
  const apiKey = String(process.env.GNANI_API_KEY || "").trim();
  if (!apiKey || issues.length === 0) return issues;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(`${GNANI_CONFIG.baseUrl}${GNANI_CONFIG.intentPath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [GNANI_CONFIG.authHeader]: apiKey
      },
      body: JSON.stringify({
        model: GNANI_CONFIG.intentModel,
        reasoning_effort: "none",
        temperature: 0.1,
        messages: [
          {
            role: "system",
            content:
              "You polish GitHub issue suggestions for Demo-Dull-Bot. Return ONLY a JSON array of at most 3 objects with keys: id, title, summary. Keep them concise, actionable, and preserve existing ids."
          },
          {
            role: "user",
            content: JSON.stringify({
              repo: `${repoMeta.owner}/${repoMeta.repo}`,
              user_focus: userPrompt || "",
              issues: issues.map((i) => ({ id: i.id, title: i.title, summary: i.summary, files: i.files }))
            })
          }
        ]
      }),
      signal: controller.signal
    });
    if (!res.ok) return issues;
    const data = await res.json();
    const content = String(data?.choices?.[0]?.message?.content || "").trim();
    const match = content.match(/\[[\s\S]*\]/);
    if (!match) return issues;
    const polished = JSON.parse(match[0]);
    if (!Array.isArray(polished)) return issues;
    return issues.map((issue) => {
      const hit = polished.find((p) => p && p.id === issue.id);
      if (!hit) return issue;
      return {
        ...issue,
        title: String(hit.title || issue.title).trim().slice(0, 120),
        summary: String(hit.summary || issue.summary).trim().slice(0, 320)
      };
    });
  } catch {
    return issues;
  } finally {
    clearTimeout(timer);
  }
}

export async function analyzePublicRepo(repoUrl, userPrompt = "") {
  const parsed = parseGitHubRepoUrl(repoUrl);
  if (!parsed) {
    const err = new Error("Please enter a valid public GitHub repository URL (e.g. https://github.com/owner/repo).");
    err.status = 400;
    throw err;
  }

  const repoMeta = await getRepoAccess(parsed.owner, parsed.repo);
  const files = await fetchSampleSourceFiles(repoMeta.owner, repoMeta.repo, repoMeta.defaultBranch);
  const findings = runStaticChecks(files);
  const grouped = groupFindingsIntoIssues(findings, files, String(userPrompt || "").trim());
  const issues = await refineWithEvon(grouped, repoMeta, String(userPrompt || "").trim());

  // Add pre-filled manual GitHub issue URLs so read-only public repos never need write tokens
  const enrichedIssues = issues.slice(0, MAX_ISSUES_PER_ANALYSIS).map((issue) => {
    const params = new URLSearchParams({ title: issue.title, body: issue.body });
    return {
      ...issue,
      new_issue_url: `${repoMeta.htmlUrl}/issues/new?${params.toString()}`
    };
  });

  return {
    analysis_id: `an_${Date.now()}`,
    repo: repoMeta,
    files_scanned: files.map((f) => f.path),
    total_findings: findings.length,
    issues: enrichedIssues,
    mode: repoMeta.canWrite ? "write_enabled" : "read_only_suggestions"
  };
}

export async function reviewPullRequest(owner, repo, prNumber) {
  const repoMeta = await getRepoAccess(owner, repo);
  const [prRes, filesRes] = await Promise.all([
    fetchGitHubJson(`/repos/${encodeURIComponent(repoMeta.owner)}/${encodeURIComponent(repoMeta.repo)}/pulls/${prNumber}`),
    fetchGitHubJson(`/repos/${encodeURIComponent(repoMeta.owner)}/${encodeURIComponent(repoMeta.repo)}/pulls/${prNumber}/files`)
  ]);
  if (!prRes.ok) {
    const err = new Error(`Could not load PR #${prNumber} (HTTP ${prRes.status}).`);
    err.status = prRes.status === 404 ? 404 : 502;
    throw err;
  }

  const pr = prRes.data;
  const changedFiles = Array.isArray(filesRes.data) ? filesRes.data : [];
  const hasConflict = pr.mergeable === false || pr.mergeable_state === "dirty";

  const warnings = [];
  let touchesNullGuard = false;
  let touchesXss = false;
  let touchesValidation = false;

  for (const f of changedFiles) {
    const patch = String(f.patch || "");
    if (/\+\s*if\s*\(!.*\|\|/.test(patch) || /typeof\s+coupon/.test(patch)) touchesNullGuard = true;
    if (/-\s*.*innerHTML/.test(patch) && /\+\s*.*textContent/.test(patch)) touchesXss = true;
    if (/try\s*\{/.test(patch) || /===/.test(patch) || /aria-label/.test(patch)) touchesValidation = true;
    if (/\+\s*.*innerHTML\s*=/.test(patch)) warnings.push(`\`${f.filename}\`: introduces or modifies an \`innerHTML\` assignment.`);
    if (/\+\s*.*console\.log\(/.test(patch)) warnings.push(`\`${f.filename}\`: leaves a debug \`console.log()\` call.`);
    if (/\+\s*.*TODO|FIXME/.test(patch)) warnings.push(`\`${f.filename}\`: contains a TODO/FIXME comment.`);
  }

  const resolvesChecks = [];
  if (touchesNullGuard) resolvesChecks.push("Adds defensive null/type guards matching the crash fix.");
  if (touchesXss) resolvesChecks.push("Replaces innerHTML usage with safer textContent.");
  if (touchesValidation) resolvesChecks.push("Improves error handling, strict equality, or accessibility.");
  if (changedFiles.length === 0) resolvesChecks.push("No changed files detected in diff.");

  let recommendation = "approve_and_merge";
  let verdictText = "Changes look small, focused, and safe to merge after owner review.";
  if (hasConflict) {
    recommendation = "request_changes";
    verdictText = "Merge conflicts detected — ask the contributor to rebase/resolve before merging.";
  } else if (warnings.some((w) => w.includes("innerHTML"))) {
    recommendation = "request_changes";
    verdictText = "Potential XSS regression detected in added innerHTML assignment.";
  } else if (changedFiles.length > 15) {
    recommendation = "request_changes";
    verdictText = "Large diff across many files — consider splitting or reviewing extra carefully.";
  }

  return {
    repo: `${repoMeta.owner}/${repoMeta.repo}`,
    can_write: repoMeta.canWrite,
    pr_number: pr.number,
    title: pr.title,
    author: pr.user?.login || "contributor",
    html_url: pr.html_url,
    state: pr.state,
    mergeable_state: pr.mergeable_state || "unknown",
    has_conflicts: hasConflict,
    changed_files: changedFiles.map((f) => ({
      filename: f.filename,
      additions: f.additions,
      deletions: f.deletions,
      status: f.status
    })),
    resolves_issue: resolvesChecks.length > 0 ? resolvesChecks : ["Changes should be verified manually against the linked issue."],
    potential_risks: warnings,
    recommendation,
    verdict: verdictText
  };
}
