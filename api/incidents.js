import {
  isGithubPersistenceEnabled,
  listPersistedIncidents,
} from "./_lib/github.js";
import { listStubIncidents, setCorsAndHeaders } from "./_lib/triager.js";

export default async function handler(req, res) {
  setCorsAndHeaders(res);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed. Use GET." });
  }

  if (isGithubPersistenceEnabled()) {
    try {
      const incidents = await listPersistedIncidents();
      if (Array.isArray(incidents)) {
        return res.status(200).json({
          incidents,
          storage_mode: "github_issues",
        });
      }
    } catch {
      // Fallback to in-memory store on GitHub API failure
    }
  }

  return res.status(200).json({
    incidents: listStubIncidents(),
    storage_mode: "memory",
  });
}
