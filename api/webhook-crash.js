import {
  fetchRecentCommitsForFile,
  fetchRepoFile,
  isGithubConfigured,
  isGithubPersistenceEnabled,
  listPersistedIncidents,
  upsertPersistedIncident,
} from "./_lib/github.js";
import {
  buildStubIncident,
  generateDiagnosis,
  listStubIncidents,
  parseJsonBody,
  parseStackTrace,
  setCorsAndHeaders,
  upsertStubIncident,
} from "./_lib/triager.js";

export default async function handler(req, res) {
  setCorsAndHeaders(res);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Use POST." });
  }

  try {
    const body = parseJsonBody(req);

    if (!body.stack_trace && !body.error_message) {
      return res.status(400).json({
        error: "Missing required field: stack_trace or error_message.",
      });
    }

    const service =
      typeof body.service === "string" && body.service.trim()
        ? body.service.trim()
        : "demo-shop-victim";
    const error_message =
      typeof body.error_message === "string" ? body.error_message : "";
    const stack_trace =
      typeof body.stack_trace === "string" ? body.stack_trace : "";

    const { file_path, line_number, fingerprint } = parseStackTrace(
      stack_trace,
      error_message,
      service
    );

    // 1. Check existing incidents FIRST to avoid redundant LLM calls on duplicates
    let existingList = null;
    if (isGithubPersistenceEnabled()) {
      try {
        existingList = await listPersistedIncidents();
      } catch {
        existingList = null;
      }
    }

    const memoryList = listStubIncidents();
    const matchInGithub = Array.isArray(existingList)
      ? existingList.find((inc) => inc.fingerprint === fingerprint)
      : null;
    const matchInMemory = memoryList.find((inc) => inc.fingerprint === fingerprint);

    if (matchInGithub) {
      try {
        const updated = await upsertPersistedIncident(matchInGithub);
        return res.status(200).json(updated);
      } catch {
        // Fall through to memory update if GitHub PATCH fails
      }
    }

    if (matchInMemory && (!isGithubPersistenceEnabled() || existingList === null)) {
      const updated = upsertStubIncident({
        ...body,
        service,
        error_message,
        stack_trace,
      });
      return res.status(200).json(updated);
    }

    // 2. New incident: fetch source + recent commit from victim repo, then diagnose
    let source_code = "";
    let recent_commit = null;
    if (isGithubConfigured() && file_path !== "unknown") {
      try {
        const [fileData, commitData] = await Promise.all([
          fetchRepoFile(file_path),
          fetchRecentCommitsForFile(file_path),
        ]);
        source_code = fileData?.content || "";
        recent_commit = commitData;
      } catch {
        // Continue with empty source_code if GitHub fetch fails
      }
    }

    const diagnosis = await generateDiagnosis({
      service,
      error_message,
      stack_trace,
      file_path,
      line_number,
      source_code,
      recent_commit,
    });

    const baseStub = buildStubIncident({
      service,
      error_message,
      stack_trace,
      commit_sha: body.commit_sha || recent_commit?.sha?.slice(0, 7) || "a1b2c3d",
    });

    const newIncident = {
      ...baseStub,
      severity: diagnosis.severity,
      root_cause: diagnosis.root_cause,
      spoken_alert: diagnosis.spoken_alert,
      unified_diff: diagnosis.unified_diff,
      patched_content: diagnosis.patched_content,
    };

    if (isGithubPersistenceEnabled()) {
      try {
        const persisted = await upsertPersistedIncident(newIncident);
        return res.status(200).json(persisted);
      } catch {
        // Fallback to memory
      }
    }

    const saved = upsertStubIncident({
      ...body,
      service,
      error_message,
      stack_trace,
    });
    return res.status(200).json({
      ...newIncident,
      incident_id: saved.incident_id,
      occurrence_count: saved.occurrence_count,
      is_duplicate: saved.is_duplicate,
      status: saved.status,
      pr_url: saved.pr_url,
    });
  } catch (err) {
    const status = err.statusCode || 500;
    return res.status(status).json({ error: err.message || "Internal server error" });
  }
}
