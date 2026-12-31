const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_API_VERSION = "2026-03-10";
const INCIDENT_LABEL = "on-call-incident";
const MARKER_START = "<!-- ON_CALL_INCIDENT_JSON\n";
const MARKER_END = "\n-->";

function getRepoConfig() {
  const token = (process.env.GITHUB_TOKEN || "").trim();
  const owner = (process.env.DEMO_REPO_OWNER || "").trim();
  const repo = (process.env.DEMO_REPO_NAME || "demo-shop-victim").trim();
  const baseBranch = (process.env.DEMO_BASE_BRANCH || "main").trim();
  return { token, owner, repo, baseBranch };
}

function repoPath() {
  const { owner, repo } = getRepoConfig();
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

export function isGithubConfigured() {
  const { token, owner, repo } = getRepoConfig();
  return Boolean(token && owner && repo);
}

export function isGithubPersistenceEnabled() {
  return process.env.PERSIST_INCIDENTS_IN_GITHUB === "true" && isGithubConfigured();
}

async function githubRequest(path, options = {}) {
  const { token } = getRepoConfig();
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": GITHUB_API_VERSION,
    "User-Agent": "on-call-copilot",
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(options.headers || {}),
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 10000);

  try {
    const res = await fetch(`${GITHUB_API_BASE}${path}`, {
      method: options.method || "GET",
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text };
      }
    }

    if (!res.ok) {
      const err = new Error(
        `GitHub API ${res.status}: ${data?.message || res.statusText}`
      );
      err.status = res.status;
      err.data = data;
      throw err;
    }

    return data;
  } finally {
    clearTimeout(timer);
  }
}

function encodePathSegments(filePath) {
  return filePath
    .split("/")
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

/**
 * Fetch a file from the victim repo. Returns null on 404.
 */
export async function fetchRepoFile(filePath, ref) {
  if (!isGithubConfigured() || !filePath || filePath === "unknown") return null;
  const { owner, repo, baseBranch } = getRepoConfig();
  const targetRef = ref || baseBranch;
  const encodedPath = encodePathSegments(filePath);

  try {
    const data = await githubRequest(
      `${repoPath()}/contents/${encodedPath}?ref=${encodeURIComponent(targetRef)}`
    );
    if (!data || Array.isArray(data) || !data.content) return null;
    const content = Buffer.from(data.content, "base64").toString("utf8");
    return { content, sha: data.sha, path: data.path };
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}

/**
 * Fetch recent commits for a file and a truncated patch snippet (~1,500 chars).
 */
export async function fetchRecentCommitsForFile(filePath, limit = 3) {
  if (!isGithubConfigured() || !filePath || filePath === "unknown") return null;
  const { owner, repo } = getRepoConfig();

  try {
    const commits = await githubRequest(
      `${repoPath()}/commits?path=${encodeURIComponent(filePath)}&per_page=${limit}`
    );
    if (!Array.isArray(commits) || commits.length === 0) return null;

    const latest = commits[0];
    const detail = await githubRequest(
      `${repoPath()}/commits/${latest.sha}`
    );

    const fileEntry = Array.isArray(detail?.files)
      ? detail.files.find((f) => f.filename === filePath) || detail.files[0]
      : null;

    const rawPatch = fileEntry?.patch || "";
    const patch =
      rawPatch.length > 1500
        ? `${rawPatch.slice(0, 1500)}\n... (truncated)`
        : rawPatch;

    return {
      sha: latest.sha,
      message: latest.commit?.message?.split("\n")[0] || "",
      patch,
    };
  } catch {
    return null;
  }
}

function parseIncidentFromIssueBody(body) {
  if (typeof body !== "string") return null;
  const startIdx = body.indexOf(MARKER_START);
  if (startIdx === -1) return null;
  const jsonStart = startIdx + MARKER_START.length;
  const endIdx = body.indexOf(MARKER_END, jsonStart);
  if (endIdx === -1) return null;

  try {
    return JSON.parse(body.slice(jsonStart, endIdx));
  } catch {
    return null;
  }
}

function formatIncidentIssueBody(incident) {
  const jsonBlock = JSON.stringify(incident, null, 2);
  return [
    `### On-Call Co-Pilot Incident`,
    `- **Incident ID:** \`${incident.incident_id}\``,
    `- **Service:** \`${incident.service}\``,
    `- **Location:** \`${incident.file_path}:${incident.line_number}\``,
    `- **Severity:** \`${incident.severity}\``,
    `- **Occurrences:** ${incident.occurrence_count}`,
    `- **Status:** \`${incident.status}\``,
    incident.pr_url ? `- **PR:** ${incident.pr_url}` : null,
    ``,
    `**Root Cause:** ${incident.root_cause}`,
    ``,
    `${MARKER_START}${jsonBlock}${MARKER_END}`,
  ]
    .filter((line) => line !== null)
    .join("\n");
}

/**
 * List persisted incidents from GitHub Issues (filtering out PRs).
 */
export async function listPersistedIncidents() {
  if (!isGithubPersistenceEnabled()) return null;
  const { owner, repo } = getRepoConfig();

  const items = await githubRequest(
    `${repoPath()}/issues?labels=${encodeURIComponent(INCIDENT_LABEL)}&state=all&per_page=50`
  );

  if (!Array.isArray(items)) return [];

  const incidents = [];
  for (const item of items) {
    if (item.pull_request) continue; // GitHub Issues API includes PRs
    const parsed = parseIncidentFromIssueBody(item.body);
    if (parsed) {
      incidents.push({
        branch_name: null,
        team_notified: false,
        notify_channel: null,
        ...parsed,
        _issue_number: item.number,
        _updated_at: item.updated_at || "",
      });
    }
  }

  incidents.sort((a, b) => (b._updated_at > a._updated_at ? 1 : -1));
  return incidents.map(({ _issue_number, _updated_at, ...clean }) => clean);
}

/**
 * Upsert an incident in GitHub Issues by fingerprint.
 */
export async function upsertPersistedIncident(incident) {
  if (!isGithubPersistenceEnabled()) return null;
  const { owner, repo } = getRepoConfig();

  const items = await githubRequest(
    `${repoPath()}/issues?labels=${encodeURIComponent(INCIDENT_LABEL)}&state=all&per_page=50`
  );

  let matchedIssue = null;
  let existingIncident = null;

  if (Array.isArray(items)) {
    for (const item of items) {
      if (item.pull_request) continue;
      const parsed = parseIncidentFromIssueBody(item.body);
      if (parsed && parsed.fingerprint === incident.fingerprint) {
        matchedIssue = item;
        existingIncident = parsed;
        break;
      }
    }
  }

  if (matchedIssue && existingIncident) {
    const updated = {
      ...existingIncident,
      occurrence_count: (existingIncident.occurrence_count || 1) + 1,
      is_duplicate: true,
    };
    await githubRequest(`${repoPath()}/issues/${matchedIssue.number}`, {
      method: "PATCH",
      body: { body: formatIncidentIssueBody(updated) },
    });
    return updated;
  }

  const title = `[${incident.severity}] ${incident.service}: ${incident.file_path}:${incident.line_number}`;
  await githubRequest(`${repoPath()}/issues`, {
    method: "POST",
    body: {
      title,
      labels: [INCIDENT_LABEL],
      body: formatIncidentIssueBody(incident),
    },
  });

  return { ...incident };
}

/**
 * Update an existing persisted incident by incident_id.
 */
export async function updatePersistedIncident(incidentId, patchFields = {}) {
  if (!isGithubPersistenceEnabled()) return null;
  const { owner, repo } = getRepoConfig();

  const items = await githubRequest(
    `${repoPath()}/issues?labels=${encodeURIComponent(INCIDENT_LABEL)}&state=all&per_page=50`
  );

  if (!Array.isArray(items)) return null;

  for (const item of items) {
    if (item.pull_request) continue;
    const parsed = parseIncidentFromIssueBody(item.body);
    if (parsed && parsed.incident_id === incidentId) {
      const updated = { ...parsed, ...patchFields };
      await githubRequest(`${repoPath()}/issues/${item.number}`, {
        method: "PATCH",
        body: { body: formatIncidentIssueBody(updated) },
      });
      return updated;
    }
  }

  return null;
}

/**
 * Create a fix branch, commit patched_content, and open a reviewable PR (never auto-merged).
 */
export async function createFixPullRequest({
  incident_id,
  file_path,
  patched_content,
  title,
  root_cause,
  severity,
  unified_diff,
}) {
  const { baseBranch } = getRepoConfig();
  if (!file_path || !patched_content) {
    throw new Error("Missing file_path or patched_content for PR creation.");
  }

  // 1. Get base branch head SHA
  const baseRef = await githubRequest(
    `${repoPath()}/git/ref/heads/${encodeURIComponent(baseBranch)}`
  );
  const baseSha = baseRef?.object?.sha;
  if (!baseSha) {
    throw new Error(`Could not resolve base branch '${baseBranch}' SHA`);
  }

  // 2. Build safe branch name and create branch
  const safeFileName = (file_path || "fix")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const safeIncidentId = (incident_id || "inc")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-");
  let branchName = `fix/${safeIncidentId}-${safeFileName}`;

  try {
    await githubRequest(`${repoPath()}/git/refs`, {
      method: "POST",
      body: {
        ref: `refs/heads/${branchName}`,
        sha: baseSha,
      },
    });
  } catch (err) {
    if (err.status === 422) {
      // Branch already exists; append short timestamp suffix
      branchName = `${branchName}-${Date.now().toString(36)}`;
      await githubRequest(`${repoPath()}/git/refs`, {
        method: "POST",
        body: {
          ref: `refs/heads/${branchName}`,
          sha: baseSha,
        },
      });
    } else {
      throw err;
    }
  }

  // 3. Fetch target file's current SHA on the new branch
  const encodedPath = encodePathSegments(file_path);
  const existingFile = await fetchRepoFile(file_path, branchName);

  // 4. Commit updated file
  await githubRequest(`${repoPath()}/contents/${encodedPath}`, {
    method: "PUT",
    body: {
      message: title || `fix(${file_path}): resolve ${incident_id}`,
      content: Buffer.from(patched_content, "utf8").toString("base64"),
      branch: branchName,
      ...(existingFile?.sha ? { sha: existingFile.sha } : {}),
    },
  });

  // 5. Open human-reviewed Pull Request (NEVER auto-merge)
  const prBody = [
    `## On-Call Co-Pilot Fix Draft`,
    `- **Incident ID:** \`${incident_id}\``,
    `- **Severity:** \`${severity || "HIGH"}\``,
    `- **Target File:** \`${file_path}\``,
    ``,
    `### Root Cause`,
    `${root_cause || "Automated fix drafted from production stack trace."}`,
    ``,
    unified_diff
      ? `### Proposed Diff\n\`\`\`diff\n${unified_diff}\n\`\`\``
      : null,
    ``,
    `> *Drafted by On-Call Co-Pilot — review CI/tests before merging.*`,
  ]
    .filter((line) => line !== null)
    .join("\n");

  const pr = await githubRequest(`${repoPath()}/pulls`, {
    method: "POST",
    body: {
      title: title || `fix: ${file_path} (${incident_id})`,
      head: branchName,
      base: baseBranch,
      body: prBody,
    },
  });

  return {
    pr_url: pr.html_url,
    pr_number: pr.number,
    branch_name: branchName,
  };
}
