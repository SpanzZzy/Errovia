import { listStubIncidents, setCorsAndHeaders } from "./_lib/triager.js";

export default async function handler(req, res) {
  setCorsAndHeaders(res);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed. Use GET." });
  }

  return res.status(200).json({
    incidents: listStubIncidents(),
    storage_mode: "memory",
  });
}
