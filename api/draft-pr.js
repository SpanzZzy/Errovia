import {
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
    const { incident_id, action = "draft_pr", notify_team = true } = body;

    if (!incident_id || typeof incident_id !== "string") {
      return res.status(400).json({ error: "Missing required field: incident_id." });
    }

    if (action === "notify_only") {
      return res.status(200).json({
        incident_id,
        status: "notified",
        pr_url: null,
        pr_number: null,
        branch_name: null,
        team_notified: true,
        notify_channel: "discord",
      });
    }

    const owner = process.env.DEMO_REPO_OWNER || "owner";
    const repo = process.env.DEMO_REPO_NAME || "demo-shop-victim";
    const prNumber = 14;
    const prUrl = `https://github.com/${owner}/${repo}/pull/${prNumber}`;
    const branchName = `fix/${incident_id}-payment-js`;

    markStubIncidentUpdated(incident_id, {
      status: "pr_drafted",
      pr_url: prUrl,
    });

    return res.status(200).json({
      incident_id,
      status: "pr_drafted",
      pr_url: prUrl,
      pr_number: prNumber,
      branch_name: branchName,
      team_notified: Boolean(notify_team),
      notify_channel: notify_team ? "discord" : null,
    });
  } catch (err) {
    const status = err.statusCode || 500;
    return res.status(status).json({ error: err.message || "Internal server error" });
  }
}
