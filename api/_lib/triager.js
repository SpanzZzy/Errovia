const MAX_BODY_BYTES = 4 * 1024 * 1024; // 4 MB Vercel Hobby limit

/**
 * Normalize a raw file path from a stack frame:
 * - Convert Windows backslashes to forward slashes
 * - Strip everything before `src/` when `src/` is present
 * - Fallback to basename if no `src/` segment is found
 */
function normalizeFilePath(rawPath) {
  if (!rawPath || typeof rawPath !== "string") return "unknown";
  const posixPath = rawPath.trim().replace(/\\/g, "/");
  const srcIndex = posixPath.indexOf("src/");
  if (srcIndex !== -1) {
    return posixPath.slice(srcIndex);
  }
  const parts = posixPath.split("/").filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : "unknown";
}

/**
 * Extract error_type (e.g. TypeError, ReferenceError, SyntaxError, or Error)
 * from errorMessage or the first line of stackTrace.
 */
function extractErrorType(errorMessage, stackTrace) {
  const candidates = [errorMessage, typeof stackTrace === "string" ? stackTrace.split("\n")[0] : ""];
  for (const text of candidates) {
    if (typeof text !== "string" || !text.trim()) continue;
    const match = text.match(/\b([A-Z][A-Za-z0-9_]*Error)\b/);
    if (match) return match[1];
  }
  return "Error";
}

/**
 * Parse a JS/Node stack trace to locate the first application source frame,
 * skipping `node_modules/` and `node:internal/` frames.
 */
export function parseStackTrace(stackTrace, errorMessage = "", service = "app") {
  const safeService =
    typeof service === "string" && service.trim() ? service.trim() : "app";
  const error_type = extractErrorType(errorMessage, stackTrace);

  let file_path = "unknown";
  let line_number = 1;

  if (typeof stackTrace === "string" && stackTrace.trim()) {
    const lines = stackTrace.split(/\r?\n/);
    // Matches `at fn (path:line:col)` or `at path:line:col`
    const frameRegex = /^\s*at\s+(?:.*?\s+\()?(.+?):(\d+):(\d+)\)?\s*$/;

    for (const line of lines) {
      const match = line.match(frameRegex);
      if (!match) continue;

      const rawPath = match[1].replace(/\\/g, "/");
      if (rawPath.includes("node_modules/") || rawPath.includes("node:internal/")) {
        continue;
      }

      file_path = normalizeFilePath(rawPath);
      const parsedLine = Number.parseInt(match[2], 10);
      line_number = Number.isFinite(parsedLine) && parsedLine > 0 ? parsedLine : 1;
      break;
    }
  }

  const fingerprint = `${safeService}:${file_path}:${line_number}:${error_type}`;
  return { file_path, line_number, error_type, fingerprint };
}

/**
 * Build a realistic stub incident object with the exact 15 locked keys.
 */
export function buildStubIncident(payload = {}) {
  const service =
    typeof payload.service === "string" && payload.service.trim()
      ? payload.service.trim()
      : "demo-shop-victim";
  const errorMessage =
    typeof payload.error_message === "string" ? payload.error_message : "";
  const stackTrace =
    typeof payload.stack_trace === "string" ? payload.stack_trace : "";
  const commit_sha =
    typeof payload.commit_sha === "string" && payload.commit_sha.trim()
      ? payload.commit_sha.trim()
      : "a1b2c3d";

  const { file_path, line_number, error_type, fingerprint } = parseStackTrace(
    stackTrace,
    errorMessage,
    service
  );

  let root_cause = `Unhandled ${error_type} in ${file_path} at line ${line_number}.`;
  let spoken_alert = `${service} crashed at ${file_path} line ${line_number}. Ready to draft a fix PR.`;
  let unified_diff = `--- a/${file_path}\n+++ b/${file_path}\n@@ -${line_number},1 +${line_number},2 @@\n-// TODO: guard against invalid input\n+// Added defensive null check`;
  let patched_content = `// Patched ${file_path} around line ${line_number}\nexport function safeHandler(input) {\n  if (!input) return null;\n  return input;\n}\n`;

  if (file_path === "src/payment.js") {
    root_cause =
      "applyCoupon() calls coupon.trim().toUpperCase() without guarding against null or undefined when no promo code is provided.";
    spoken_alert =
      "Checkout crashed at payment.js line 42. Null coupon caused a 500 error. Ready to draft a PR.";
    unified_diff = [
      "--- a/src/payment.js",
      "+++ b/src/payment.js",
      "@@ -39,5 +39,8 @@ export function applyCoupon(total, coupon) {",
      "+  if (!coupon || typeof coupon !== 'string') {",
      "+    return total;",
      "+  }",
      "   const code = coupon.trim().toUpperCase();",
      "   return applyPromoCode(total, code);",
      " }",
    ].join("\n");
    patched_content = [
      "export function applyCoupon(total, coupon) {",
      "  if (!coupon || typeof coupon !== 'string') {",
      "    return total;",
      "  }",
      "  const code = coupon.trim().toUpperCase();",
      "  return applyPromoCode(total, code);",
      "}",
      "",
    ].join("\n");
  } else if (file_path === "src/orders.js") {
    root_cause =
      "getUserById(userId) is async, but orders.js:27 omits await, leaving user.email undefined.";
    spoken_alert =
      "Order emails crashed at orders.js line 27. Missing await on getUserById left user.email undefined.";
    unified_diff = [
      "--- a/src/orders.js",
      "+++ b/src/orders.js",
      "@@ -24,5 +24,6 @@ export async function sendOrderConfirmation(userId) {",
      "-  const user = getUserById(userId);",
      "+  const user = await getUserById(userId);",
      "+  if (!user?.email) throw new Error('User email not found');",
      "   return user.email.toLowerCase();",
      " }",
    ].join("\n");
    patched_content = [
      "export async function sendOrderConfirmation(userId) {",
      "  const user = await getUserById(userId);",
      "  if (!user?.email) throw new Error('User email not found');",
      "  return user.email.toLowerCase();",
      "}",
      "",
    ].join("\n");
  }

  let incident_id = `inc_stub_${file_path.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "")}_${line_number}`;
  if (file_path === "src/payment.js" && line_number === 42) {
    incident_id = "inc_stub_payment_42";
  } else if (file_path === "src/orders.js" && line_number === 27) {
    incident_id = "inc_stub_orders_27";
  }

  return {
    incident_id,
    fingerprint,
    occurrence_count: 1,
    is_duplicate: false,
    severity: "high",
    service,
    file_path,
    line_number,
    commit_sha,
    root_cause,
    spoken_alert,
    unified_diff,
    patched_content,
    status: "open",
    pr_url: null,
  };
}

// Seeded in-memory incident store aligned with demo-store/sample-crashes.json
const seededIncident = buildStubIncident({
  service: "demo-shop-victim",
  error_message: "Cannot read properties of null (reading 'trim')",
  stack_trace:
    "TypeError: Cannot read properties of null (reading 'trim')\n    at applyCoupon (src/payment.js:42:22)\n    at handleCheckout (src/payment.js:78:25)",
  commit_sha: "a1b2c3d",
});

const incidentStore = new Map([[seededIncident.fingerprint, seededIncident]]);

/**
 * Insert a new stub incident or increment occurrence_count if fingerprint already exists.
 */
export function upsertStubIncident(payload) {
  const candidate = buildStubIncident(payload);
  const existing = incidentStore.get(candidate.fingerprint);

  if (existing) {
    existing.occurrence_count += 1;
    existing.is_duplicate = true;
    return { ...existing };
  }

  incidentStore.set(candidate.fingerprint, candidate);
  return { ...candidate };
}

/**
 * Return all stub incidents currently in memory.
 */
export function listStubIncidents() {
  return Array.from(incidentStore.values()).map((inc) => ({ ...inc }));
}

/**
 * Update an existing stub incident's status or pr_url by incident_id.
 */
export function markStubIncidentUpdated(incidentId, updates = {}) {
  for (const incident of incidentStore.values()) {
    if (incident.incident_id === incidentId) {
      Object.assign(incident, updates);
      return { ...incident };
    }
  }
  return null;
}

/**
 * Set standard CORS and JSON headers on serverless responses.
 */
export function setCorsAndHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
}

/**
 * Safely parse JSON request bodies (handles pre-parsed objects, strings, or empty bodies)
 * and enforce the 4 MB Vercel Hobby payload limit.
 */
export function parseJsonBody(req) {
  const raw = req?.body;

  if (raw === undefined || raw === null || raw === "") {
    return {};
  }

  if (typeof raw === "string") {
    if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
      const err = new Error("Payload exceeds 4 MB limit");
      err.statusCode = 413;
      throw err;
    }
    try {
      return JSON.parse(raw);
    } catch {
      const err = new Error("Invalid JSON body");
      err.statusCode = 400;
      throw err;
    }
  }

  if (typeof raw === "object") {
    const serialized = JSON.stringify(raw);
    if (Buffer.byteLength(serialized, "utf8") > MAX_BODY_BYTES) {
      const err = new Error("Payload exceeds 4 MB limit");
      err.statusCode = 413;
      throw err;
    }
    return raw;
  }

  return {};
}

/**
 * Strip markdown fences and parse the outermost JSON object from LLM output.
 * Returns null if invalid (never throws).
 */
export function extractJsonObject(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) return null;

  let cleaned = rawText.trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }

  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return null;
  }

  try {
    const parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

/**
 * Return a line-numbered snippet (full file if <= 300 lines, else line_number +/- 25).
 */
export function buildLineNumberedSnippet(sourceCode, lineNumber = 1) {
  if (typeof sourceCode !== "string" || !sourceCode.trim()) return "";
  const lines = sourceCode.split(/\r?\n/);
  const start = lines.length <= 300 ? 0 : Math.max(0, lineNumber - 26);
  const end = lines.length <= 300 ? lines.length : Math.min(lines.length, lineNumber + 25);

  return lines
    .slice(start, end)
    .map((line, idx) => `${start + idx + 1}: ${line}`)
    .join("\n");
}

function buildDiagnosisPrompt({
  service,
  error_message,
  stack_trace,
  file_path,
  line_number,
  source_code,
  recent_commit,
}) {
  const snippet = buildLineNumberedSnippet(source_code, line_number);
  const commitSection = recent_commit
    ? `Latest commit: ${recent_commit.sha} (${recent_commit.message})\nPatch:\n${recent_commit.patch || "N/A"}`
    : "Latest commit: unavailable";

  return [
    `You are an expert on-call SRE. Diagnose this production crash and return ONLY valid JSON with these exact keys:`,
    `- "severity": "HIGH" | "MEDIUM" | "LOW"`,
    `- "root_cause": 1-2 crisp sentences explaining the bug.`,
    `- "spoken_alert": under 20 words, natural spoken English naming file/line, bug, and a yes/no question to draft PR.`,
    `- "unified_diff": valid unified diff for ${file_path}.`,
    `- "patched_content": the FULL working file with the minimal fix applied (no "// ... rest of file" placeholders).`,
    ``,
    `Service: ${service}`,
    `Location: ${file_path}:${line_number}`,
    `Error: ${error_message}`,
    `Stack trace:\n${stack_trace}`,
    commitSection,
    snippet ? `Source (${file_path}):\n${snippet}` : "Source: unavailable",
  ].join("\n");
}

function isValidDiagnosis(parsed) {
  return (
    parsed &&
    typeof parsed.root_cause === "string" &&
    parsed.root_cause.trim().length > 0 &&
    typeof parsed.patched_content === "string" &&
    parsed.patched_content.trim().length > 10
  );
}

async function callGnaniEvon(prompt) {
  const apiKey = process.env.GNANI_API_KEY;
  if (!apiKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch("https://api.vachana.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key-ID": apiKey,
      },
      body: JSON.stringify({
        model: "evon-v3.5",
        stream: false,
        response_format: { type: "json_object" },
        reasoning_effort: "none",
        max_tokens: 1800,
        messages: [{ role: "user", content: prompt }],
      }),
      signal: controller.signal,
    });

    if (!res.ok) return null;
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content || "";
    const parsed = extractJsonObject(content);
    return isValidDiagnosis(parsed) ? parsed : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function callGeminiFallback(prompt) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            maxOutputTokens: 2048,
          },
        }),
        signal: controller.signal,
      }
    );

    if (!res.ok) return null;
    const data = await res.json();
    const content = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    const parsed = extractJsonObject(content);
    return isValidDiagnosis(parsed) ? parsed : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Generate root-cause diagnosis and patched_content via Gnani Evon v3.5,
 * falling back to Gemini 3.5 Flash-Lite, then to deterministic heuristic stub.
 */
export async function generateDiagnosis(context) {
  const prompt = buildDiagnosisPrompt(context);

  let result = await callGnaniEvon(prompt);
  if (!result) {
    result = await callGeminiFallback(prompt);
  }

  if (result) {
    return {
      severity: ["HIGH", "MEDIUM", "LOW"].includes(String(result.severity).toUpperCase())
        ? String(result.severity).toUpperCase()
        : "HIGH",
      root_cause: result.root_cause.trim(),
      spoken_alert:
        typeof result.spoken_alert === "string" && result.spoken_alert.trim()
          ? result.spoken_alert.trim()
          : `${context.service} crashed at ${context.file_path} line ${context.line_number}. Draft a fix PR?`,
      unified_diff:
        typeof result.unified_diff === "string" ? result.unified_diff : "",
      patched_content: result.patched_content,
    };
  }

  // Deterministic heuristic fallback
  const stub = buildStubIncident({
    service: context.service,
    error_message: context.error_message,
    stack_trace: context.stack_trace,
  });
  return {
    severity: stub.severity.toUpperCase(),
    root_cause: stub.root_cause,
    spoken_alert: stub.spoken_alert,
    unified_diff: stub.unified_diff,
    patched_content: stub.patched_content,
  };
}

