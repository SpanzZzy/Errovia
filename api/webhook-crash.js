import {
  parseJsonBody,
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

    const incident = upsertStubIncident(body);
    return res.status(200).json(incident);
  } catch (err) {
    const status = err.statusCode || 500;
    return res.status(status).json({ error: err.message || "Internal server error" });
  }
}
