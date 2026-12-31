/**
 * Optional zero-dependency Upstash Redis REST helper.
 * Supports both:
 *   - UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
 *   - KV_REST_API_URL + KV_REST_API_TOKEN (Vercel Marketplace integration)
 *
 * Gracefully returns null / false when unconfigured or on any error so callers
 * can fall back silently to in-memory / cookie storage.
 */

const KV_TIMEOUT_MS = 2500;

function getKvConfig() {
  const url = String(
    process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || ""
  )
    .trim()
    .replace(/\/+$/, "");
  const token = String(
    process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || ""
  ).trim();
  return url && token ? { url, token } : null;
}

export function isKvConfigured() {
  return Boolean(getKvConfig());
}

async function kvCommand(args) {
  const cfg = getKvConfig();
  if (!cfg) return null;

  try {
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(KV_TIMEOUT_MS),
    });

    if (!res.ok) return null;
    const data = await res.json();
    return data?.result ?? null;
  } catch {
    return null;
  }
}

export async function kvGet(key) {
  return kvCommand(["GET", String(key)]);
}

export async function kvSet(key, value, ttlSeconds = 86400) {
  const serialized = typeof value === "string" ? value : JSON.stringify(value);
  const res = await kvCommand(["SET", String(key), serialized, "EX", String(ttlSeconds)]);
  return res === "OK";
}

export async function kvDel(key) {
  const res = await kvCommand(["DEL", String(key)]);
  return typeof res === "number" ? res > 0 : false;
}
