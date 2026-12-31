import {
  createFixPullRequest,
  isGithubConfigured,
  isGithubPersistenceEnabled,
  listPersistedIncidents,
  updatePersistedIncident,
} from "./_lib/github.js";
import { sendTeamAlert } from "./_lib/notify.js";
import {
  listStubIncidents,
  markStubIncidentUpdated,
  parseJsonBody,
  setCorsAndHeaders,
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
    const {
      incident_id,
      action = "draft_pr",
      notify_team = true,
      title,
      unified_diff,
    } = body;

    if (!incident_id || typeof incident_id !== "string") {
      return res.status(400).json({ error: "Missing required field: incident_id." });
    }

    // Look up stored incident (GitHub Issues or memory)
    let storedIncident = null;
    if (isGithubPersistenceEnabled()) {
      try {
        const list = await listPersistedIncidents();
        storedIncident = list?.find((inc) => inc.incident_id === incident_id) || null;
      } catch {
        storedIncident = null;
      }
    }
    if (!storedIncident) {
      storedIncident =
        listStubIncidents().find((inc) => inc.incident_id === incident_id) || null;
    }

    const file_path = body.file_path || storedIncident?.file_path;
    const patched_content = body.patched_content || storedIncident?.patched_content;
    const root_cause = body.root_cause || storedIncident?.root_cause || "";
    const severity = body.severity || storedIncident?.severity || "HIGH";
    const service = storedIncident?.service || "app";
    const line_number = storedIncident?.line_number || 1;

    if (action === "notify_only") {
      const alertResult = await sendTeamAlert({
        incident_id,
        severity,
        service,
        file_path: file_path || "unknown",
        line_number,
        root_cause,
        pr_url: storedIncident?.pr_url || null,
        action: "notify_only",
      });

      if (isGithubPersistenceEnabled()) {
        await updatePersistedIncident(incident_id, {
          status: "notified",
          team_notified: alertResult.team_notified,
          notify_channel: alertResult.notify_channel,
        }).catch(() => null);
      }
      markStubIncidentUpdated(incident_id, {
        status: "notified",
        team_notified: alertResult.team_notified,
        notify_channel: alertResult.notify_channel,
      });

      return res.status(200).json({
        incident_id,
        status: "notified",
        pr_url: null,
        pr_number: null,
        branch_name: null,
        team_notified: alertResult.team_notified,
        notify_channel: alertResult.notify_channel,
      });
    }

    // Guard against duplicate PR creation
    if (storedIncident?.status === "pr_drafted" && storedIncident?.pr_url) {
      let alertResult = { team_notified: false, notify_channel: null };
      if (notify_team) {
        alertResult = await sendTeamAlert({
          incident_id,
          severity,
          service,
          file_path: file_path || "unknown",
          line_number,
          root_cause,
          pr_url: storedIncident.pr_url,
          action: "draft_pr",
        });

        if (isGithubPersistenceEnabled()) {
          await updatePersistedIncident(incident_id, {
            team_notified: alertResult.team_notified,
            notify_channel: alertResult.notify_channel,
          }).catch(() => null);
        }
        markStubIncidentUpdated(incident_id, {
          team_notified: alertResult.team_notified,
          notify_channel: alertResult.notify_channel,
        });
      }

      const prNumberMatch = storedIncident.pr_url.match(/\/pull\/(\d+)/);
      return res.status(200).json({
        incident_id,
        status: "pr_drafted",
        pr_url: storedIncident.pr_url,
        pr_number: prNumberMatch ? Number(prNumberMatch[1]) : null,
        branch_name: storedIncident.branch_name || null,
        team_notified: alertResult.team_notified,
        notify_channel: alertResult.notify_channel,
      });
    }

    if (!file_path || !patched_content) {
      return res.status(400).json({
        error: "Missing required fields: file_path and patched_content.",
      });
    }

    if (!isGithubConfigured()) {
      return res.status(503).json({
        error:
          "GitHub is not configured. Set GITHUB_TOKEN, DEMO_REPO_OWNER, and DEMO_REPO_NAME.",
      });
    }

    let prResult;
    try {
      prResult = await createFixPullRequest({
        incident_id,
        file_path,
        patched_content,
        title,
        root_cause,
        severity,
        unified_diff: unified_diff || storedIncident?.unified_diff || "",
      });
    } catch (err) {
      return res.status(502).json({
        error: `Failed to draft GitHub PR: ${err.message || "GitHub API error"}`,
      });
    }

    if (isGithubPersistenceEnabled()) {
      await updatePersistedIncident(incident_id, {
        status: "pr_drafted",
        pr_url: prResult.pr_url,
        branch_name: prResult.branch_name,
      }).catch(() => null);
    }
    markStubIncidentUpdated(incident_id, {
      status: "pr_drafted",
      pr_url: prResult.pr_url,
      branch_name: prResult.branch_name,
    });

    let alertResult = { team_notified: false, notify_channel: null };
    if (notify_team) {
      alertResult = await sendTeamAlert({
        incident_id,
        severity,
        service,
        file_path,
        line_number,
        root_cause,
        pr_url: prResult.pr_url,
        action: "draft_pr",
      });

      if (isGithubPersistenceEnabled()) {
        await updatePersistedIncident(incident_id, {
          team_notified: alertResult.team_notified,
          notify_channel: alertResult.notify_channel,
        }).catch(() => null);
      }
      markStubIncidentUpdated(incident_id, {
        team_notified: alertResult.team_notified,
        notify_channel: alertResult.notify_channel,
      });
    }

    return res.status(200).json({
      incident_id,
      status: "pr_drafted",
      pr_url: prResult.pr_url,
      pr_number: prResult.pr_number,
      branch_name: prResult.branch_name,
      team_notified: alertResult.team_notified,
      notify_channel: alertResult.notify_channel,
    });
  } catch (err) {
    const status = err.statusCode || 500;
    return res.status(status).json({ error: err.message || "Internal server error" });
  }
}
