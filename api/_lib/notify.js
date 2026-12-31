/**
 * Send a formatted team alert to Discord, Slack, or a generic webhook URL.
 * Never throws or fails the PR response if TEAM_WEBHOOK_URL is unset or unreachable.
 */
export async function sendTeamAlert({
  incident_id,
  severity = "HIGH",
  service = "app",
  file_path = "unknown",
  line_number = 1,
  root_cause = "",
  pr_url = null,
  action = "draft_pr",
}) {
  const webhookUrl = (process.env.TEAM_WEBHOOK_URL || "").trim();
  if (!webhookUrl) {
    return {
      team_notified: false,
      notify_channel: null,
      reason: "TEAM_WEBHOOK_URL not configured",
    };
  }

  const isDiscord =
    webhookUrl.includes("discord.com/api/webhooks") ||
    webhookUrl.includes("discordapp.com/api/webhooks");
  const isSlack = webhookUrl.includes("hooks.slack.com/services");

  const notify_channel = isDiscord ? "discord" : isSlack ? "slack" : "webhook";

  const summaryLines = [
    `🚨 **[${String(severity).toUpperCase()}] ${service}** crashed at \`${file_path}:${line_number}\` (\`${incident_id}\`)`,
    root_cause ? `**Root Cause:** ${root_cause}` : null,
    pr_url ? `**Draft PR:** ${pr_url}` : `**Action:** ${action}`,
  ]
    .filter(Boolean)
    .join("\n");

  let payload;
  if (isDiscord) {
    payload = { content: summaryLines.slice(0, 1950) };
  } else if (isSlack) {
    payload = { text: summaryLines.replace(/\*\*/g, "*") };
  } else {
    payload = {
      incident_id,
      severity,
      service,
      file_path,
      line_number,
      root_cause,
      pr_url,
      action,
      message: summaryLines,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);

  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    return {
      team_notified: res.ok,
      notify_channel: res.ok ? notify_channel : null,
    };
  } catch {
    return {
      team_notified: false,
      notify_channel: null,
    };
  } finally {
    clearTimeout(timer);
  }
}
