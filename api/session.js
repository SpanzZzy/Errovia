/**
 * GET /api/session?pin=XXXXXX
 * POST /api/session  { pin, state }
 * DELETE /api/session?pin=XXXXXX
 *
 * Cross-device Sync PIN session store (no account/login required).
 * - Validates PIN format strictly (6 alphanumeric chars, uppercase).
 * - Stores sanitized session data (Repo Reviewer analysis, publishedIds,
 *   deletedIncidentIds, history, non-secret alert display metadata).
 * - Uses in-memory globalThis map (zero DB required for hackathon MVP).
 *   For permanent multi-region persistence across cold starts, plug in Upstash KV / Redis.
 */

import crypto from "node:crypto";
import { kvDel, kvGet, kvSet } from "./_lib/kv.js";
import { readJsonBody, setCorsHeaders } from "./_lib/repo-bot.js";

const PIN_RE = /^[A-Z0-9]{6}$/;
const MAX_STATE_BYTES = 128 * 1024;
const MAX_SESSIONS = 200;

function getStore() {
  if (!globalThis.__erroviaSessions) {
    globalThis.__erroviaSessions = new Map();
  }
  return globalThis.__erroviaSessions;
}

function normalizePin(raw = "") {
  return String(raw || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function generatePin() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // avoids 0/O/1/I confusion
  const bytes = crypto.randomBytes(6);
  let pin = "";
  for (let i = 0; i < 6; i += 1) {
    pin += alphabet[bytes[i] % alphabet.length];
  }
  return pin;
}

function pruneOldSessions(store) {
  if (store.size <= MAX_SESSIONS) return;
  const oldestKey = store.keys().next().value;
  if (oldestKey) store.delete(oldestKey);
}

export default async function handler(req, res) {
  setCorsHeaders(res, "GET, POST, DELETE, OPTIONS");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  const store = getStore();

  if (req.method === "GET") {
    const pin = normalizePin(req.query?.pin || "");
    if (!PIN_RE.test(pin)) {
      return res.status(400).json({ error: "Enter a valid 6-character Sync PIN." });
    }
    let entry = store.get(pin);
    if (!entry) {
      const raw = await kvGet(`session:${pin}`);
      if (raw) {
        try {
          entry = JSON.parse(raw);
          store.set(pin, entry);
        } catch {
          entry = null;
        }
      }
    }
    if (!entry) {
      return res.status(404).json({ error: "No saved session found for this PIN yet.", found: false });
    }
    return res.status(200).json({
      found: true,
      pin,
      updated_at: entry.updated_at,
      state: entry.state
    });
  }

  if (req.method === "DELETE") {
    const pin = normalizePin(req.query?.pin || "");
    if (PIN_RE.test(pin)) {
      store.delete(pin);
      await kvDel(`session:${pin}`);
    }
    return res.status(200).json({ deleted: true, pin });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Use GET, POST, or DELETE." });
  }

  try {
    const body = await readJsonBody(req);
    if (body.action === "new_pin") {
      let pin = generatePin();
      while (store.has(pin)) pin = generatePin();
      return res.status(200).json({ pin });
    }

    const pin = normalizePin(body.pin || "");
    if (!PIN_RE.test(pin)) {
      return res.status(400).json({ error: "Invalid Sync PIN (expected 6 letters/numbers)." });
    }

    const state = body.state && typeof body.state === "object" ? body.state : {};
    const serialized = JSON.stringify(state);
    if (Buffer.byteLength(serialized, "utf8") > MAX_STATE_BYTES) {
      return res.status(413).json({ error: "Session payload too large." });
    }

    const record = {
      pin,
      state,
      updated_at: new Date().toISOString()
    };
    store.set(pin, record);
    pruneOldSessions(store);
    await kvSet(`session:${pin}`, record, 86400);

    return res.status(200).json({
      saved: true,
      pin,
      updated_at: record.updated_at
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Could not save session." });
  }
}
