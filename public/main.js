/* ==========================================================================
   On-Call Co-Pilot — Frontend Dashboard Logic (Plain ES Module)
   Branch: frontend.ui (Person A — zero build step, relative /api/* only)
   Team branches: frontend.ui (A) | backend.api (B) | voice-engine (C)
   ========================================================================== */

const STORAGE_KEY = "oncall_copilot_state_v1";
const POLL_INTERVAL_MS = 5000;
const API_TIMEOUT_MS = 18000;
const TTS_TIMEOUT_MS = 12000;
const MAX_RECORD_MS = 30000;
const MIN_RECORD_MS = 300;
const MAX_AUDIO_BASE64_BYTES = 4 * 1024 * 1024; // Stay safely under Vercel 4.5 MB limit
const DEFAULT_TTS_VOICE = "Shivani"; // Gnani Timbre v3.0 locked voice
const DEFAULT_KEYTERMS = [
  "PR",
  "pull request",
  "draft PR",
  "notify team",
  "payment.js",
  "orders.js",
  "applyCoupon",
  "createOrder",
  "Hinglish",
  "explain fix",
  "dismiss",
];
const PIPELINE_STAGES = [
  "trace_received",
  "analysing_commit",
  "listening",
  "drafting_pr",
  "speaking",
];

/**
 * Sample stack traces aligned with demo-shop-victim (src/payment.js:42 & src/orders.js:27).
 * Used both for quick-fill buttons and as local preview data when /api/incidents is offline.
 */
const SAMPLE_CRASHES = {
  payment: {
    service: "demo-shop-victim",
    commit_sha: "a1b2c3d",
    error_message: "Cannot read properties of null (reading 'trim')",
    stack_trace: [
      "TypeError: Cannot read properties of null (reading 'trim')",
      "    at applyCoupon (src/payment.js:42:22)",
      "    at handleCheckout (src/payment.js:78:25)",
      "    at processTicksAndRejections (node:internal/process/task_queues:95:5)",
    ].join("\n"),
    preview: {
      incident_id: "inc_stub_payment_42",
      fingerprint: "demo-shop-victim:src/payment.js:42:TypeError",
      occurrence_count: 1,
      is_duplicate: false,
      severity: "high",
      service: "demo-shop-victim",
      file_path: "src/payment.js",
      line_number: 42,
      commit_sha: "a1b2c3d",
      root_cause:
        "applyCoupon() calls coupon.trim().toUpperCase() without guarding against null or undefined when no promo code is provided.",
      spoken_alert:
        "Checkout crashed at payment.js line 42. Null coupon caused a 500 error. Ready to draft a PR.",
      unified_diff: [
        "--- a/src/payment.js",
        "+++ b/src/payment.js",
        "@@ -39,5 +39,8 @@ export function applyCoupon(total, coupon) {",
        "+  if (!coupon || typeof coupon !== 'string') {",
        "+    return total;",
        "+  }",
        "   const code = coupon.trim().toUpperCase();",
        "   return applyPromoCode(total, code);",
        " }",
      ].join("\n"),
      patched_content: [
        "export function applyCoupon(total, coupon) {",
        "  if (!coupon || typeof coupon !== 'string') {",
        "    return total;",
        "  }",
        "  const code = coupon.trim().toUpperCase();",
        "  return applyPromoCode(total, code);",
        "}",
        "",
      ].join("\n"),
      status: "open",
      pr_url: null,
      team_notified: false,
      notify_channel: null,
    },
  },
  orders: {
    service: "demo-shop-victim",
    commit_sha: "d4e5f6a",
    error_message: "Cannot read properties of undefined (reading 'toLowerCase')",
    stack_trace: [
      "TypeError: Cannot read properties of undefined (reading 'toLowerCase')",
      "    at sendOrderConfirmation (src/orders.js:27:31)",
      "    at getOrderReceipt (src/orders.js:54:18)",
      "    at processTicksAndRejections (node:internal/process/task_queues:95:5)",
    ].join("\n"),
    preview: {
      incident_id: "inc_stub_orders_27",
      fingerprint: "demo-shop-victim:src/orders.js:27:TypeError",
      occurrence_count: 1,
      is_duplicate: false,
      severity: "high",
      service: "demo-shop-victim",
      file_path: "src/orders.js",
      line_number: 27,
      commit_sha: "d4e5f6a",
      root_cause:
        "getUserById(userId) is async, but orders.js:27 omits await, leaving user.email undefined.",
      spoken_alert:
        "Order emails crashed at orders.js line 27. Missing await on getUserById left user.email undefined.",
      unified_diff: [
        "--- a/src/orders.js",
        "+++ b/src/orders.js",
        "@@ -24,5 +24,6 @@ export async function sendOrderConfirmation(userId) {",
        "-  const user = getUserById(userId);",
        "+  const user = await getUserById(userId);",
        "+  if (!user?.email) throw new Error('User email not found');",
        "   return user.email.toLowerCase();",
        " }",
      ].join("\n"),
      patched_content: [
        "export async function sendOrderConfirmation(userId) {",
        "  const user = await getUserById(userId);",
        "  if (!user?.email) throw new Error('User email not found');",
        "  return user.email.toLowerCase();",
        "}",
        "",
      ].join("\n"),
      status: "open",
      pr_url: null,
      team_notified: false,
      notify_channel: null,
    },
  },
};

/* ---------- Application State ---------- */

const state = {
  incidents: [],
  selectedId: null,
  filter: "all",
  storageMode: "syncing",
  apiAvailable: null,
  languageHint: "en-IN",
  useKeyterms: true,
  lastSttProvider: "",
  isArmed: false,
  isRecording: false,
  isBusy: false,
  lastSpokenText: "",
  lastSpokenLang: "en-IN",
  currentAudioUrl: null,
  audioCtx: null,
  mediaRecorder: null,
  mediaStream: null,
  recordChunks: [],
  recordStartedAt: 0,
  recordTimerId: null,
  recordMaxTimerId: null,
  activeMimeType: "audio/webm",
  spaceHeld: false,
  seenIds: new Set(),
  updatedIds: new Set(),
  lastSyncedAt: null,
  pollTimerId: null,
  syncClockTimerId: null,
  isPolling: false,
};

/* ---------- Cached DOM References ---------- */

const dom = {
  storagePill: document.getElementById("storage-pill"),
  statusPills: Array.from(document.querySelectorAll(".status-pill")),
  incidentCount: document.getElementById("incident-count"),
  incidentFeed: document.getElementById("incident-feed"),
  filterTabs: Array.from(document.querySelectorAll(".filter-tab")),
  btnRefresh: document.getElementById("btn-refresh"),
  pollIndicator: document.getElementById("poll-indicator"),
  lastSyncedText: document.getElementById("last-synced-text"),

  detailEmpty: document.getElementById("detail-empty"),
  detailContent: document.getElementById("detail-content"),
  detailSeverity: document.getElementById("detail-severity"),
  detailStatus: document.getElementById("detail-status"),
  detailOccurrences: document.getElementById("detail-occurrences"),
  detailDuplicate: document.getElementById("detail-duplicate"),
  detailLocation: document.getElementById("detail-location"),
  detailService: document.getElementById("detail-service"),
  detailCommit: document.getElementById("detail-commit"),
  detailId: document.getElementById("detail-id"),
  detailRootCause: document.getElementById("detail-root-cause"),
  diffFilename: document.getElementById("diff-filename"),
  diffViewer: document.getElementById("diff-viewer"),
  btnCopyDiff: document.getElementById("btn-copy-diff"),
  btnDraftPr: document.getElementById("btn-draft-pr"),
  btnNotifyOnly: document.getElementById("btn-notify-only"),
  detailPrLink: document.getElementById("detail-pr-link"),
  detailTeamPing: document.getElementById("detail-team-ping"),
  detailPrMeta: document.getElementById("detail-pr-meta"),
  detailBranchWrap: document.getElementById("detail-branch-wrap"),
  detailBranchName: document.getElementById("detail-branch-name"),
  detailChannelWrap: document.getElementById("detail-channel-wrap"),
  detailChannelName: document.getElementById("detail-channel-name"),
  detailAlertState: document.getElementById("detail-alert-state"),

  pasteForm: document.getElementById("paste-form"),
  inputService: document.getElementById("input-service"),
  inputCommit: document.getElementById("input-commit"),
  inputError: document.getElementById("input-error"),
  inputTrace: document.getElementById("input-trace"),
  btnSubmitTrace: document.getElementById("btn-submit-trace"),
  btnClearTrace: document.getElementById("btn-clear-trace"),
  btnSamplePayment: document.getElementById("btn-sample-payment"),
  btnSampleOrders: document.getElementById("btn-sample-orders"),

  btnArmMode: document.getElementById("btn-arm-mode"),
  armLabel: document.getElementById("arm-label"),
  voiceOrb: document.getElementById("voice-orb"),
  ttsProviderBadge: document.getElementById("tts-provider-badge"),
  briefingText: document.getElementById("briefing-text"),
  btnReplayAudio: document.getElementById("btn-replay-audio"),
  btnStopAudio: document.getElementById("btn-stop-audio"),
  ttsAudio: document.getElementById("tts-audio"),

  langButtons: Array.from(document.querySelectorAll(".lang-btn")),
  btnKeytermsToggle: document.getElementById("btn-keyterms-toggle"),
  btnPtt: document.getElementById("btn-ptt"),
  pttTitle: document.getElementById("ptt-title"),
  pttTimer: document.getElementById("ptt-timer"),
  sttProviderBadge: document.getElementById("stt-provider-badge"),
  intentBadge: document.getElementById("intent-badge"),
  transcriptText: document.getElementById("transcript-text"),

  chipDraftNotify: document.getElementById("chip-draft-notify"),
  chipExplain: document.getElementById("chip-explain"),
  chipDismiss: document.getElementById("chip-dismiss"),

  toastContainer: document.getElementById("toast-container"),
};

/* ---------- Utility & Normalization Helpers ---------- */

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function normalizeIncident(raw) {
  if (!raw || typeof raw !== "object") return null;
  const incident_id = String(raw.incident_id || "").trim();
  if (!incident_id) return null;

  return {
    incident_id,
    fingerprint: String(raw.fingerprint || incident_id),
    occurrence_count: Number.isFinite(Number(raw.occurrence_count))
      ? Math.max(1, Number(raw.occurrence_count))
      : 1,
    is_duplicate: Boolean(raw.is_duplicate),
    severity: String(raw.severity || "high").toLowerCase(),
    service: String(raw.service || "app-service"),
    file_path: String(raw.file_path || "unknown"),
    line_number: Number.isFinite(Number(raw.line_number))
      ? Math.max(1, Number(raw.line_number))
      : 1,
    commit_sha: String(raw.commit_sha || "HEAD"),
    root_cause: String(raw.root_cause || "No root cause analysis provided yet."),
    spoken_alert: String(
      raw.spoken_alert || `Crash detected in ${raw.file_path || "app"}.`
    ),
    unified_diff: String(raw.unified_diff || ""),
    patched_content: String(raw.patched_content || ""),
    status: String(raw.status || "open").toLowerCase(),
    pr_url: raw.pr_url ? String(raw.pr_url) : null,
    pr_number: raw.pr_number ?? null,
    branch_name: raw.branch_name ? String(raw.branch_name) : null,
    team_notified: Boolean(raw.team_notified),
    notify_channel: raw.notify_channel ? String(raw.notify_channel) : null,
  };
}

function getSelectedIncident() {
  return state.incidents.find((item) => item.incident_id === state.selectedId) || null;
}

function upsertIncidentLocal(incoming) {
  const normalized = normalizeIncident(incoming);
  if (!normalized) return null;

  const idx = state.incidents.findIndex(
    (item) => item.incident_id === normalized.incident_id
  );
  if (idx === -1) {
    state.incidents.unshift(normalized);
  } else {
    state.incidents[idx] = { ...state.incidents[idx], ...normalized };
  }
  saveStateToStorage();
  return normalized;
}

/* ---------- localStorage Mirror ---------- */

function saveStateToStorage() {
  try {
    const payload = {
      incidents: state.incidents,
      selectedId: state.selectedId,
      languageHint: state.languageHint,
      useKeyterms: state.useKeyterms,
      updatedAt: Date.now(),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode errors cleanly.
  }
}

function loadStateFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.incidents)) return false;

    state.incidents = parsed.incidents
      .map(normalizeIncident)
      .filter(Boolean);
    state.selectedId =
      typeof parsed.selectedId === "string" ? parsed.selectedId : null;
    if (parsed.languageHint === "hi-IN" || parsed.languageHint === "en-IN") {
      state.languageHint = parsed.languageHint;
    }
    if (typeof parsed.useKeyterms === "boolean") {
      state.useKeyterms = parsed.useKeyterms;
    }
    state.incidents.forEach((inc) => state.seenIds.add(inc.incident_id));
    return state.incidents.length > 0;
  } catch {
    return false;
  }
}

/* ---------- Pipeline Status Pills ---------- */

function setPipelineStage(activeStage, status = "active") {
  const activeIdx = PIPELINE_STAGES.indexOf(activeStage);

  for (const pill of dom.statusPills) {
    const stage = pill.dataset.stage;
    const idx = PIPELINE_STAGES.indexOf(stage);
    pill.classList.remove("is-active", "is-done", "is-error");

    if (!activeStage) continue;
    if (stage === activeStage) {
      if (status === "error") pill.classList.add("is-error");
      else if (status === "done") pill.classList.add("is-done");
      else pill.classList.add("is-active");
    } else if (activeIdx > -1 && idx < activeIdx) {
      pill.classList.add("is-done");
    }
  }
}

function setStorageBadge(mode) {
  state.storageMode = mode;
  dom.storagePill.classList.remove("is-live", "is-demo");

  if (mode === "demo-preview") {
    dom.storagePill.textContent = "Preview mode";
    dom.storagePill.classList.add("is-demo");
  } else if (mode === "local-cache") {
    dom.storagePill.textContent = "Cached locally";
    dom.storagePill.classList.add("is-demo");
  } else if (mode === "syncing") {
    dom.storagePill.textContent = "Syncing…";
  } else if (mode === "github-issues" || mode === "github") {
    dom.storagePill.textContent = "Store: GitHub Issues";
    dom.storagePill.classList.add("is-live");
  } else {
    dom.storagePill.textContent = `Store: ${mode}`;
    dom.storagePill.classList.add("is-live");
  }
}

function formatRelativeTime(timestamp) {
  if (!timestamp) return "Waiting…";
  const secs = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (secs < 5) return "Synced just now";
  if (secs < 60) return `Synced ${secs}s ago`;
  const mins = Math.floor(secs / 60);
  return `Synced ${mins}m ago`;
}

function updatePollIndicator(status = "live") {
  if (!dom.pollIndicator || !dom.lastSyncedText) return;
  dom.pollIndicator.classList.remove("is-live", "is-polling", "is-offline");
  dom.pollIndicator.classList.add(`is-${status}`);

  if (status === "polling") {
    dom.lastSyncedText.textContent = "Polling…";
  } else if (status === "offline") {
    dom.lastSyncedText.textContent = state.lastSyncedAt
      ? `Offline • ${formatRelativeTime(state.lastSyncedAt)}`
      : "Offline preview";
  } else {
    dom.lastSyncedText.textContent = formatRelativeTime(state.lastSyncedAt);
  }
}

function markCardUpdated(incidentId) {
  if (!incidentId) return;
  state.updatedIds.add(incidentId);
  window.setTimeout(() => {
    state.updatedIds.delete(incidentId);
  }, 1500);
}

/* ---------- Toast Alerts ---------- */

function showToast(message, variant = "info", durationMs = 4500) {
  if (!dom.toastContainer) return;

  const toast = document.createElement("div");
  toast.className = `toast toast-${variant}`;

  const text = document.createElement("span");
  text.textContent = message;

  const close = document.createElement("button");
  close.type = "button";
  close.className = "toast-close";
  close.setAttribute("aria-label", "Dismiss notification");
  close.textContent = "×";
  close.addEventListener("click", () => toast.remove());

  toast.append(text, close);
  dom.toastContainer.appendChild(toast);

  if (durationMs > 0) {
    window.setTimeout(() => {
      if (toast.isConnected) toast.remove();
    }, durationMs);
  }
}

function clearToasts() {
  if (dom.toastContainer) dom.toastContainer.innerHTML = "";
}

/* ---------- Unified Diff Renderer ---------- */

function renderDiff(diffText) {
  dom.diffViewer.innerHTML = "";
  const source = diffText && diffText.trim()
    ? diffText
    : "// No unified diff attached to this incident yet.";

  const fragment = document.createDocumentFragment();
  for (const line of source.split(/\r?\n/)) {
    const span = document.createElement("span");
    span.className = "diff-line";

    if (line.startsWith("+++") || line.startsWith("---")) {
      span.classList.add("is-meta");
    } else if (line.startsWith("@@")) {
      span.classList.add("is-hunk");
    } else if (line.startsWith("+")) {
      span.classList.add("is-add");
    } else if (line.startsWith("-")) {
      span.classList.add("is-del");
    } else {
      span.classList.add("is-ctx");
    }

    span.textContent = line || " ";
    fragment.appendChild(span);
  }

  dom.diffViewer.appendChild(fragment);
}

/* ---------- Incident Feed & Detail Rendering ---------- */

function getFilteredIncidents() {
  if (state.filter === "open") {
    return state.incidents.filter((inc) => inc.status === "open");
  }
  if (state.filter === "pr_drafted") {
    return state.incidents.filter((inc) => inc.status === "pr_drafted");
  }
  return state.incidents;
}

function renderIncidentFeed() {
  dom.incidentCount.textContent = String(state.incidents.length);
  const filtered = getFilteredIncidents();

  if (filtered.length === 0) {
    const filterLabel =
      state.filter === "all" ? "No incidents yet" : `No ${state.filter.replace("_", " ")} incidents`;
    dom.incidentFeed.innerHTML = `
      <div class="empty-state">
        <p class="empty-title">${escapeHtml(filterLabel)}</p>
        <p class="empty-copy">Paste a stack trace below or trigger a crash from <code>/demo-store/</code>.</p>
      </div>
    `;
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const inc of filtered) {
    const card = document.createElement("button");
    card.type = "button";
    card.setAttribute("role", "listitem");
    card.className = "incident-card";
    if (inc.incident_id === state.selectedId) card.classList.add("is-selected");
    if (state.updatedIds.has(inc.incident_id)) card.classList.add("is-updated");

    const sevClass = `badge-sev-${["critical", "high", "medium", "low"].includes(inc.severity) ? inc.severity : "high"}`;
    const statusClass = `badge-status-${["open", "pr_drafted", "notified", "dismissed"].includes(inc.status) ? inc.status : "open"}`;
    const statusLabel = inc.status.replaceAll("_", " ");

    card.innerHTML = `
      <div class="incident-card-top">
        <div class="incident-card-badges">
          <span class="badge ${sevClass}">${escapeHtml(inc.severity)}</span>
          <span class="badge badge-subtle">×${escapeHtml(inc.occurrence_count)}</span>
          ${inc.is_duplicate ? '<span class="badge badge-warn">dup</span>' : ""}
        </div>
        <span class="badge ${statusClass}">${escapeHtml(statusLabel)}</span>
      </div>
      <div class="incident-card-location">${escapeHtml(inc.file_path)}:${escapeHtml(inc.line_number)}</div>
      <p class="incident-card-cause">${escapeHtml(inc.root_cause)}</p>
      <div class="incident-card-footer">
        <span>${escapeHtml(inc.service)}</span>
        <span>${escapeHtml(inc.commit_sha.slice(0, 7))}</span>
      </div>
    `;

    card.addEventListener("click", () => {
      state.selectedId = inc.incident_id;
      saveStateToStorage();
      renderAll();
    });

    fragment.appendChild(card);
  }

  dom.incidentFeed.innerHTML = "";
  dom.incidentFeed.appendChild(fragment);
}

function renderActiveDetail() {
  const inc = getSelectedIncident();
  const hasIncident = Boolean(inc);

  dom.detailEmpty.hidden = hasIncident;
  dom.detailContent.hidden = !hasIncident;

  // Keep quick action chips disabled when no incident is selected.
  dom.chipDraftNotify.disabled = !hasIncident;
  dom.chipExplain.disabled = !hasIncident;
  dom.chipDismiss.disabled = !hasIncident;

  if (!inc) return;

  const sev = ["critical", "high", "medium", "low"].includes(inc.severity)
    ? inc.severity
    : "high";
  const statusKey = ["open", "pr_drafted", "notified", "dismissed"].includes(inc.status)
    ? inc.status
    : "open";

  dom.detailSeverity.className = `badge badge-sev-${sev}`;
  dom.detailSeverity.textContent = sev;

  dom.detailStatus.className = `badge badge-status-${statusKey}`;
  dom.detailStatus.textContent = statusKey.replaceAll("_", " ");

  dom.detailOccurrences.textContent = `×${inc.occurrence_count}`;
  dom.detailDuplicate.hidden = !inc.is_duplicate;

  dom.detailLocation.textContent = `${inc.file_path}:${inc.line_number}`;
  dom.detailService.textContent = inc.service;
  dom.detailCommit.textContent = inc.commit_sha;
  dom.detailId.textContent = inc.incident_id;
  dom.detailRootCause.textContent = inc.root_cause;
  dom.diffFilename.textContent = inc.file_path;

  const alreadyDrafted = inc.status === "pr_drafted";
  dom.btnDraftPr.disabled = alreadyDrafted || state.isBusy;
  dom.btnDraftPr.textContent = alreadyDrafted ? "PR Already Drafted" : "Draft PR & Notify";
  dom.btnNotifyOnly.disabled = state.isBusy;
  dom.chipDraftNotify.disabled = alreadyDrafted || state.isBusy;
  dom.chipDraftNotify.title = alreadyDrafted
    ? "A PR has already been drafted for this incident"
    : "Draft a reviewable PR and notify the team";
  dom.chipExplain.disabled = state.isBusy;
  dom.chipDismiss.disabled = state.isBusy || inc.status === "dismissed";

  if (inc.pr_url) {
    dom.detailPrLink.href = inc.pr_url;
    dom.detailPrLink.hidden = false;
    dom.detailPrLink.textContent = inc.pr_number ? `Open PR #${inc.pr_number} ↗` : "Open PR ↗";
  } else {
    dom.detailPrLink.hidden = true;
  }

  if (inc.team_notified) {
    const channel = inc.notify_channel ? ` via ${inc.notify_channel}` : "";
    dom.detailTeamPing.textContent = `Team notified${channel}`;
    dom.detailTeamPing.hidden = false;
  } else {
    dom.detailTeamPing.hidden = true;
  }

  const showMeta = Boolean(inc.branch_name || inc.notify_channel || inc.status === "pr_drafted" || inc.status === "notified");
  dom.detailPrMeta.hidden = !showMeta;
  if (showMeta) {
    dom.detailBranchWrap.hidden = !inc.branch_name;
    dom.detailBranchName.textContent = inc.branch_name || "—";

    dom.detailChannelWrap.hidden = !inc.notify_channel;
    dom.detailChannelName.textContent = inc.notify_channel || "—";

    dom.detailAlertState.hidden = false;
    if (inc.team_notified) {
      dom.detailAlertState.className = "badge badge-ping";
      dom.detailAlertState.textContent = "Alert delivered";
    } else {
      dom.detailAlertState.className = "badge badge-warn";
      dom.detailAlertState.textContent = "Webhook not configured";
    }
  }

  renderDiff(inc.unified_diff);
}

function renderAll() {
  renderIncidentFeed();
  renderActiveDetail();
}

/* ---------- Core API Client (relative /api/* only) ---------- */

async function fetchJson(url, options = {}, timeoutMs = API_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
    });

    const rawText = await response.text();
    let data = null;
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = null;
      }
    }

    if (!response.ok) {
      const serverMsg =
        data && typeof data.error === "string"
          ? data.error
          : `Request failed (${response.status})`;
      const err = new Error(serverMsg);
      err.status = response.status;
      err.payload = data;
      throw err;
    }

    if (!data || typeof data !== "object") {
      throw new Error("Server returned an unexpected non-JSON response.");
    }

    return data;
  } catch (err) {
    if (err.name === "AbortError") {
      const timeoutErr = new Error("Request timed out. Please retry.");
      timeoutErr.isTimeout = true;
      throw timeoutErr;
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

/* ---------- Audio Unlock, TTS Player & SpeechSynthesis Fallback ---------- */

function setSpeakingUi(isSpeaking, providerLabel = null) {
  dom.voiceOrb.classList.toggle("is-speaking", isSpeaking);
  dom.btnStopAudio.hidden = !isSpeaking;
  dom.btnReplayAudio.disabled = !state.lastSpokenText;

  if (providerLabel) {
    dom.ttsProviderBadge.textContent = providerLabel;
  }
  if (isSpeaking) {
    setPipelineStage("speaking", "active");
  }
}

function releaseCurrentAudioUrl() {
  if (state.currentAudioUrl) {
    URL.revokeObjectURL(state.currentAudioUrl);
    state.currentAudioUrl = null;
  }
}

function stopSpeaking() {
  try {
    dom.ttsAudio.pause();
    dom.ttsAudio.currentTime = 0;
  } catch {
    // Ignore pause errors when no source is loaded.
  }
  releaseCurrentAudioUrl();

  if ("speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore synthesis cancel errors.
    }
  }

  setSpeakingUi(false, "Stopped");
  setPipelineStage("speaking", "done");
}

function unlockBrowserAudio() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) {
      if (!state.audioCtx) state.audioCtx = new AudioContextClass();
      if (state.audioCtx.state === "suspended") {
        state.audioCtx.resume().catch(() => {});
      }
      // Play a near-silent 60ms tone so browsers mark audio unlocked for auto-alerts.
      const osc = state.audioCtx.createOscillator();
      const gain = state.audioCtx.createGain();
      gain.gain.value = 0.001;
      osc.connect(gain);
      gain.connect(state.audioCtx.destination);
      osc.frequency.value = 520;
      osc.start();
      osc.stop(state.audioCtx.currentTime + 0.06);
    }
  } catch {
    // Continue even if Web Audio API is unavailable.
  }

  // Also prime the <audio> element with a tiny silent WAV data URI.
  try {
    dom.ttsAudio.src =
      "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
    const playPromise = dom.ttsAudio.play();
    if (playPromise && typeof playPromise.then === "function") {
      playPromise.catch(() => {});
    }
  } catch {
    // Safe ignore.
  }
}

function toggleArmMode() {
  state.isArmed = !state.isArmed;
  dom.btnArmMode.classList.toggle("is-armed", state.isArmed);
  dom.btnArmMode.setAttribute("aria-pressed", String(state.isArmed));
  dom.armLabel.textContent = state.isArmed ? "On-Call Armed" : "Arm On-Call Mode";

  if (state.isArmed) {
    unlockBrowserAudio();
    const inc = getSelectedIncident();
    const msg = inc
      ? `On-call mode armed. Latest alert: ${inc.spoken_alert}`
      : "On-call mode armed. Listening for incoming crashes.";
    dom.briefingText.textContent = msg;
    showToast("On-Call Mode armed — audio autoplay unlocked.", "success", 3200);
    speakBriefing(msg, { languageCode: state.languageHint });
  } else {
    stopSpeaking();
    dom.ttsProviderBadge.textContent = "Disarmed";
    showToast("On-Call Mode disarmed.", "info", 2200);
  }
}

function base64ToBlob(base64, mimeType) {
  const cleaned = String(base64 || "").replace(/^data:[^;]+;base64,/, "").trim();
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || "audio/wav" });
}

function speakWithBrowserFallback(text, languageCode = "en-IN") {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) {
      setSpeakingUi(false, "Text only");
      setPipelineStage("speaking", "done");
      resolve(false);
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = languageCode === "hi-IN" ? "hi-IN" : "en-IN";
      utterance.rate = 1.03;

      utterance.onstart = () => setSpeakingUi(true, "Browser TTS");
      utterance.onend = () => {
        setSpeakingUi(false, "Browser TTS");
        setPipelineStage("speaking", "done");
        resolve(true);
      };
      utterance.onerror = () => {
        setSpeakingUi(false, "Text only");
        setPipelineStage("speaking", "done");
        resolve(false);
      };

      setSpeakingUi(true, "Browser TTS");
      window.speechSynthesis.speak(utterance);
    } catch {
      setSpeakingUi(false, "Text only");
      setPipelineStage("speaking", "done");
      resolve(false);
    }
  });
}

async function speakBriefing(text, { languageCode = state.languageHint } = {}) {
  const cleanText = String(text || "").trim();
  if (!cleanText) return false;

  stopSpeaking();
  state.lastSpokenText = cleanText;
  state.lastSpokenLang = languageCode;
  dom.briefingText.textContent = cleanText;
  dom.btnReplayAudio.disabled = false;
  setSpeakingUi(true, "Synthesizing…");

  try {
    const data = await fetchJson(
      "/api/voice-tts",
      {
        method: "POST",
        body: JSON.stringify({
          text: cleanText,
          language_code: languageCode,
          voice_id: DEFAULT_TTS_VOICE,
        }),
      },
      TTS_TIMEOUT_MS
    );

    if (!data.audio_base64) {
      throw new Error("TTS response missing audio_base64.");
    }

    const blob = base64ToBlob(data.audio_base64, data.mime_type || "audio/wav");
    releaseCurrentAudioUrl();
    state.currentAudioUrl = URL.createObjectURL(blob);
    dom.ttsAudio.src = state.currentAudioUrl;

    const provider = data.provider_used || "gnani-timbre";
    setSpeakingUi(true, provider);

    await new Promise((resolve, reject) => {
      dom.ttsAudio.onended = () => {
        releaseCurrentAudioUrl();
        setSpeakingUi(false, provider);
        setPipelineStage("speaking", "done");
        resolve();
      };
      dom.ttsAudio.onerror = () => {
        releaseCurrentAudioUrl();
        reject(new Error("Audio playback failed."));
      };
      const playPromise = dom.ttsAudio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(reject);
      }
    });

    return true;
  } catch (err) {
    // Graceful stage-proof fallback if /api/voice-tts is offline, slow, or blocked.
    if (err.name !== "NotAllowedError") {
      showToast("Voice API unavailable — using browser speech fallback.", "warn", 3200);
    } else {
      showToast("Autoplay blocked — click Arm On-Call Mode or Replay.", "warn", 4000);
    }
    return speakWithBrowserFallback(cleanText, languageCode);
  }
}

/* Auto-brief newly arriving crashes whenever On-Call Mode is armed. */
function onNewIncidentArrived(incident) {
  if (!incident) return;
  const alertText =
    incident.spoken_alert ||
    `Crash in ${incident.service} at ${incident.file_path} line ${incident.line_number}.`;
  state.lastSpokenText = alertText;
  state.lastSpokenLang = state.languageHint;
  dom.briefingText.textContent = alertText;
  dom.btnReplayAudio.disabled = false;

  if (state.isArmed) {
    speakBriefing(alertText, { languageCode: state.languageHint });
  }
}

/* ---------- Push-to-Talk Recorder & Voice Intent Chain ---------- */

function pickSupportedMimeType() {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || "";
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || "");
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error("Could not encode audio recording."));
    reader.readAsDataURL(blob);
  });
}

function updatePttUi(mode, labelText = null) {
  dom.btnPtt.classList.remove("is-recording", "is-processing");
  dom.btnPtt.setAttribute("aria-pressed", String(mode === "recording"));

  if (mode === "recording") {
    dom.btnPtt.classList.add("is-recording");
    dom.pttTitle.textContent = "Listening… Release to Send";
    dom.pttTimer.textContent = labelText || "Recording 0:00 / 0:30";
  } else if (mode === "processing") {
    dom.btnPtt.classList.add("is-processing");
    dom.pttTitle.textContent = "Processing Voice…";
    dom.pttTimer.textContent = labelText || "Transcribing & routing intent";
  } else {
    dom.pttTitle.textContent = "Hold to Talk";
    dom.pttTimer.textContent =
      labelText || "Ready • Try “Draft the PR” or “Haan PR draft kar do”";
  }
}

function formatSeconds(ms) {
  const secs = Math.max(0, Math.floor(ms / 1000));
  return `0:${String(secs).padStart(2, "0")}`;
}

function cleanupMicStream() {
  if (state.recordTimerId) {
    window.clearInterval(state.recordTimerId);
    state.recordTimerId = null;
  }
  if (state.recordMaxTimerId) {
    window.clearTimeout(state.recordMaxTimerId);
    state.recordMaxTimerId = null;
  }
  if (state.mediaStream) {
    state.mediaStream.getTracks().forEach((track) => track.stop());
    state.mediaStream = null;
  }
  state.mediaRecorder = null;
}

function setLanguageHint(lang) {
  state.languageHint = lang === "hi-IN" ? "hi-IN" : "en-IN";
  for (const btn of dom.langButtons) {
    const active = btn.dataset.lang === state.languageHint;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  }
  saveStateToStorage();
}

function setKeytermsEnabled(enabled) {
  state.useKeyterms = Boolean(enabled);
  if (dom.btnKeytermsToggle) {
    dom.btnKeytermsToggle.classList.toggle("is-on", state.useKeyterms);
    dom.btnKeytermsToggle.setAttribute("aria-pressed", String(state.useKeyterms));
    dom.btnKeytermsToggle.textContent = state.useKeyterms ? "Keyterms: ON" : "Keyterms: OFF";
  }
  saveStateToStorage();
}

function setSttProviderBadge(provider) {
  state.lastSttProvider = String(provider || "").trim();
  if (!dom.sttProviderBadge) return;
  if (!state.lastSttProvider) {
    dom.sttProviderBadge.hidden = true;
    return;
  }
  dom.sttProviderBadge.textContent = state.lastSttProvider;
  dom.sttProviderBadge.hidden = false;
}

function setIntentDisplay(transcript, actionLabel = "No command") {
  dom.transcriptText.textContent = transcript || "Your spoken command and routed action will appear here.";
  dom.intentBadge.textContent = actionLabel;
}

async function dismissSelectedIncident() {
  const inc = getSelectedIncident();
  if (!inc) return null;
  const updated = upsertIncidentLocal({ ...inc, status: "dismissed" });
  renderAll();
  showToast(`Dismissed ${inc.file_path}:${inc.line_number}.`, "info", 2800);
  return updated;
}

async function executeIntentAction(action, spokenReply, inc) {
  const safeReply = String(spokenReply || "").trim();

  if (action === "draft_pr") {
    const result = await draftPrForSelected({ action: "draft_pr", notifyTeam: false });
    if (result) {
      const msg = safeReply || `Drafted PR for ${result.file_path} line ${result.line_number}.`;
      await speakBriefing(msg, { languageCode: state.languageHint });
    }
    return;
  }

  if (action === "draft_pr_and_notify") {
    const result = await draftPrForSelected({ action: "draft_pr", notifyTeam: true });
    if (result) {
      const msg = safeReply || `PR drafted and team notified for ${result.file_path}.`;
      await speakBriefing(msg, { languageCode: state.languageHint });
    }
    return;
  }

  if (action === "notify_team") {
    const result = await draftPrForSelected({ action: "notify_only", notifyTeam: true });
    if (result) {
      const msg = safeReply || `Team alerted about ${result.file_path}.`;
      await speakBriefing(msg, { languageCode: state.languageHint });
    }
    return;
  }

  if (action === "read_diff") {
    const explain =
      safeReply ||
      (inc
        ? `${inc.root_cause} Recommended fix patches ${inc.file_path} line ${inc.line_number}.`
        : "No active incident is selected to explain.");
    await speakBriefing(explain, { languageCode: state.languageHint });
    return;
  }

  if (action === "dismiss") {
    await dismissSelectedIncident();
    const msg = safeReply || "Incident dismissed.";
    await speakBriefing(msg, { languageCode: state.languageHint });
    return;
  }

  // Fallback for "unknown" intent
  const retryMsg =
    safeReply || "Sorry, I did not catch that. Say Draft PR, Explain Fix, or Dismiss.";
  await speakBriefing(retryMsg, { languageCode: state.languageHint });
}

/**
 * Strict sequential voice pipeline:
 * POST /api/voice-stt -> POST /api/voice-intent -> (POST /api/draft-pr) -> POST /api/voice-tts
 */
async function processRecordedAudio(audioBlob, mimeType) {
  updatePttUi("processing", "Checking audio size…");
  setPipelineStage("listening", "active");

  try {
    const audioBase64 = await blobToBase64(audioBlob);
    if (audioBase64.length > MAX_AUDIO_BASE64_BYTES) {
      throw new Error("Recording exceeds 4 MB limit. Please record a shorter clip (3–15s).");
    }

    // Step 1: Speech-to-Text (Gnani Prisma v3.0)
    updatePttUi("processing", "1/3 Transcribing speech…");
    const stt = await fetchJson("/api/voice-stt", {
      method: "POST",
      body: JSON.stringify({
        audio_base64: audioBase64,
        mime_type: mimeType || "audio/webm",
        language_hint: state.languageHint,
        keyterms: state.useKeyterms ? DEFAULT_KEYTERMS : false,
      }),
    });

    if (stt.provider_used) {
      setSttProviderBadge(stt.provider_used);
    }

    const transcript = String(stt.transcript || "").trim();
    if (!transcript) {
      throw new Error("No speech detected. Hold the button and speak clearly.");
    }

    setIntentDisplay(transcript, stt.detected_language || state.languageHint);

    // Step 2: Intent Routing (Gnani Evon v3.5)
    updatePttUi("processing", "2/3 Routing intent…");
    const inc = getSelectedIncident();
    const intent = await fetchJson("/api/voice-intent", {
      method: "POST",
      body: JSON.stringify({
        transcript,
        incident_id: inc ? inc.incident_id : null,
        file_path: inc ? inc.file_path : null,
        root_cause: inc ? inc.root_cause : null,
        unified_diff: inc ? inc.unified_diff : null,
      }),
    });

    const action = String(intent.action || "unknown");
    const shownTranscript = String(intent.normalized_transcript || transcript);
    setIntentDisplay(shownTranscript, action.replaceAll("_", " "));
    setPipelineStage("listening", "done");

    // Step 3 & 4: Execute PR/notify/explain action + speak confirmation via Timbre v3.0
    updatePttUi("processing", "3/3 Executing action…");
    await executeIntentAction(action, intent.spoken_reply, inc);
  } catch (err) {
    setPipelineStage("listening", "error");
    showToast(`Voice command error: ${err.message}`, "error", 5500);
    dom.intentBadge.textContent = "Error";
  } finally {
    updatePttUi("idle");
  }
}

async function startRecording() {
  if (state.isRecording || state.isBusy) return;

  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
    showToast("Microphone unavailable here — use Quick Actions below.", "warn", 4500);
    return;
  }

  // Stop any playing TTS so the mic doesn't record our own speaker output.
  stopSpeaking();

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.mediaStream = stream;
    state.recordChunks = [];

    const preferredMime = pickSupportedMimeType();
    const recorder = preferredMime
      ? new MediaRecorder(stream, { mimeType: preferredMime })
      : new MediaRecorder(stream);

    state.activeMimeType = recorder.mimeType || preferredMime || "audio/webm";
    state.mediaRecorder = recorder;
    state.recordStartedAt = Date.now();
    state.isRecording = true;

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        state.recordChunks.push(event.data);
      }
    };

    recorder.onstop = () => {
      const durationMs = Date.now() - state.recordStartedAt;
      const mimeType = state.activeMimeType;
      const chunks = state.recordChunks.slice();
      state.isRecording = false;
      cleanupMicStream();

      if (durationMs < MIN_RECORD_MS || chunks.length === 0) {
        updatePttUi("idle", "Hold slightly longer while speaking.");
        showToast("Clip too short — hold button while speaking.", "warn", 2800);
        return;
      }

      const blob = new Blob(chunks, { type: mimeType });
      processRecordedAudio(blob, mimeType);
    };

    recorder.start();
    updatePttUi("recording", "Recording 0:00 / 0:30");
    setPipelineStage("listening", "active");

    state.recordTimerId = window.setInterval(() => {
      const elapsed = Date.now() - state.recordStartedAt;
      dom.pttTimer.textContent = `Recording ${formatSeconds(elapsed)} / 0:30`;
    }, 250);

    state.recordMaxTimerId = window.setTimeout(() => {
      if (state.isRecording) {
        showToast("Reached 30s limit — sending recording.", "info", 2400);
        stopRecording();
      }
    }, MAX_RECORD_MS);
  } catch (err) {
    cleanupMicStream();
    state.isRecording = false;
    updatePttUi("idle");

    if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
      showToast("Microphone permission denied — use Quick Actions below.", "error", 5000);
    } else if (err.name === "NotFoundError") {
      showToast("No microphone found — use Quick Actions below.", "warn", 4500);
    } else {
      showToast(`Mic error: ${err.message}`, "error", 4500);
    }
  }
}

function stopRecording() {
  if (!state.isRecording || !state.mediaRecorder) return;
  try {
    if (state.mediaRecorder.state !== "inactive") {
      state.mediaRecorder.stop();
    }
  } catch {
    state.isRecording = false;
    cleanupMicStream();
    updatePttUi("idle");
  }
}

function isTypingTarget(target) {
  if (!target) return false;
  const tag = (target.tagName || "").toUpperCase();
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    Boolean(target.isContentEditable)
  );
}

/* ---------- Stage-Proof Quick-Action Chips ---------- */

async function handleQuickChip(action) {
  const inc = getSelectedIncident();
  if (!inc) {
    showToast("Select or paste an incident first.", "warn");
    return;
  }
  if (state.isBusy || state.isRecording) return;

  const chipLabels = {
    draft_pr_and_notify: "Quick chip: Draft PR & Notify",
    read_diff: "Quick chip: Explain Fix",
    dismiss: "Quick chip: Dismiss",
  };

  setIntentDisplay(chipLabels[action] || action, action.replaceAll("_", " "));
  await executeIntentAction(action, "", inc);
}

function replayLastBriefing() {
  if (!state.lastSpokenText) {
    const inc = getSelectedIncident();
    if (inc) state.lastSpokenText = inc.spoken_alert;
  }
  if (!state.lastSpokenText) {
    showToast("No briefing available to replay yet.", "info", 2200);
    return;
  }
  speakBriefing(state.lastSpokenText, { languageCode: state.lastSpokenLang });
}

/* ---------- Live Polling (GET /api/incidents) ---------- */

async function pollIncidents({ manual = false } = {}) {
  if (state.isPolling) return;
  if (!manual && document.hidden) return;

  state.isPolling = true;
  if (manual) dom.btnRefresh.disabled = true;
  updatePollIndicator("polling");

  try {
    const data = await fetchJson("/api/incidents", { method: "GET" }, 10000);
    if (!Array.isArray(data.incidents)) {
      throw new Error("Malformed /api/incidents response.");
    }

    state.apiAvailable = true;
    state.lastSyncedAt = Date.now();
    setStorageBadge(data.storage_mode || "memory");

    let newestArrival = null;
    let bumpedDuplicate = null;
    for (const raw of data.incidents) {
      const normalized = normalizeIncident(raw);
      if (!normalized) continue;

      const existing = state.incidents.find(
        (item) => item.incident_id === normalized.incident_id
      );
      const isNew = !state.seenIds.has(normalized.incident_id);
      if (isNew) {
        state.seenIds.add(normalized.incident_id);
        markCardUpdated(normalized.incident_id);
        if (!newestArrival) newestArrival = normalized;
      } else if (existing && normalized.occurrence_count > existing.occurrence_count) {
        markCardUpdated(normalized.incident_id);
        bumpedDuplicate = normalized;
      } else if (existing && normalized.status !== existing.status) {
        markCardUpdated(normalized.incident_id);
      }
      upsertIncidentLocal(normalized);
    }

    if (!state.selectedId && state.incidents.length > 0) {
      state.selectedId = state.incidents[0].incident_id;
    }

    renderAll();
    updatePollIndicator("live");

    if (manual) {
      showToast(`Synced ${data.incidents.length} incident(s).`, "success", 2400);
    } else if (bumpedDuplicate) {
      showToast(
        `Crash repeated (×${bumpedDuplicate.occurrence_count}): ${bumpedDuplicate.file_path}:${bumpedDuplicate.line_number}`,
        "warn",
        3800
      );
    }

    if (newestArrival && state.incidents.length > 0) {
      setPipelineStage("trace_received", "done");
      onNewIncidentArrived(newestArrival);
    }
  } catch (err) {
    state.apiAvailable = false;
    setStorageBadge("demo-preview");
    updatePollIndicator("offline");
    if (manual) {
      showToast(
        `Backend unavailable (${err.message}). Showing cached preview.`,
        "warn",
        4000
      );
    }
  } finally {
    state.isPolling = false;
    if (manual) dom.btnRefresh.disabled = false;
  }
}

function startPolling() {
  if (state.pollTimerId) window.clearInterval(state.pollTimerId);
  state.pollTimerId = window.setInterval(() => {
    pollIncidents({ manual: false });
  }, POLL_INTERVAL_MS);

  if (state.syncClockTimerId) window.clearInterval(state.syncClockTimerId);
  state.syncClockTimerId = window.setInterval(() => {
    if (state.apiAvailable) updatePollIndicator("live");
  }, 10000);
}

/* ---------- Manual Crash Paste Box (POST /api/webhook-crash) ---------- */

function fillSampleCrash(key) {
  const sample = SAMPLE_CRASHES[key];
  if (!sample) return;
  dom.inputService.value = sample.service;
  dom.inputCommit.value = sample.commit_sha;
  dom.inputError.value = sample.error_message;
  dom.inputTrace.value = sample.stack_trace;
  showToast(`Loaded ${key === "payment" ? "payment.js:42" : "orders.js:27"} sample trace.`, "info", 2200);
}

async function handlePasteSubmit(event) {
  event.preventDefault();
  if (state.isBusy) return;

  const service = dom.inputService.value.trim() || "checkout-api";
  const commit_sha = dom.inputCommit.value.trim() || "a1b2c3d";
  const error_message = dom.inputError.value.trim();
  const stack_trace = dom.inputTrace.value.trim();

  if (!error_message && !stack_trace) {
    showToast("Paste a stack trace or enter an error message first.", "warn");
    dom.inputTrace.focus();
    return;
  }

  state.isBusy = true;
  dom.btnSubmitTrace.disabled = true;
  dom.btnSubmitTrace.textContent = "Analyzing…";
  setPipelineStage("trace_received", "active");

  const payload = {
    service,
    error_message: error_message || stack_trace.split(/\r?\n/)[0] || "Production crash",
    stack_trace,
    commit_sha,
    source: "dashboard_paste",
    timestamp: new Date().toISOString(),
  };

  try {
    setPipelineStage("analysing_commit", "active");
    const incident = await fetchJson("/api/webhook-crash", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    const saved = upsertIncidentLocal(incident);
    if (!saved) throw new Error("Incident response missing incident_id.");

    state.selectedId = saved.incident_id;
    state.seenIds.add(saved.incident_id);
    setStorageBadge(state.apiAvailable ? state.storageMode : "memory");
    setPipelineStage("analysing_commit", "done");
    renderAll();

    showToast(
      saved.is_duplicate
        ? `Duplicate crash logged (×${saved.occurrence_count}): ${saved.file_path}:${saved.line_number}`
        : `Triaged ${saved.file_path}:${saved.line_number}`,
      "success"
    );

    onNewIncidentArrived(saved);
  } catch (err) {
    setPipelineStage("analysing_commit", "error");
    showToast(`Could not analyze trace: ${err.message}`, "error", 5500);
  } finally {
    state.isBusy = false;
    dom.btnSubmitTrace.disabled = false;
    dom.btnSubmitTrace.textContent = "Analyze Stack Trace";
  }
}

/* ---------- Draft PR & Notify (POST /api/draft-pr) ---------- */

async function draftPrForSelected({ action = "draft_pr", notifyTeam = true } = {}) {
  const inc = getSelectedIncident();
  if (!inc) {
    showToast("Select an incident before drafting a PR.", "warn");
    return null;
  }

  if (action === "draft_pr" && inc.status === "pr_drafted" && inc.pr_url) {
    showToast("PR is already drafted for this incident.", "info", 3000);
    return inc;
  }

  if (state.isBusy) return null;
  state.isBusy = true;
  dom.btnDraftPr.disabled = true;
  dom.btnNotifyOnly.disabled = true;
  if (action === "notify_only") {
    dom.btnNotifyOnly.textContent = "Notifying…";
  } else {
    dom.btnDraftPr.textContent = "Drafting PR…";
  }
  setPipelineStage("drafting_pr", "active");

  try {
    const data = await fetchJson("/api/draft-pr", {
      method: "POST",
      body: JSON.stringify({
        incident_id: inc.incident_id,
        action,
        file_path: inc.file_path,
        patched_content: inc.patched_content,
        title: `fix(${inc.service}): guard ${inc.file_path}:${inc.line_number}`,
        root_cause: inc.root_cause,
        severity: inc.severity,
        unified_diff: inc.unified_diff,
        notify_team: Boolean(notifyTeam),
      }),
    });

    const updated = upsertIncidentLocal({
      ...inc,
      status: data.status || (action === "notify_only" ? "notified" : "pr_drafted"),
      pr_url: data.pr_url ?? inc.pr_url,
      pr_number: data.pr_number ?? inc.pr_number,
      branch_name: data.branch_name ?? inc.branch_name,
      team_notified: Boolean(data.team_notified),
      notify_channel: data.notify_channel || inc.notify_channel,
    });

    markCardUpdated(updated.incident_id);
    setPipelineStage("drafting_pr", "done");
    renderAll();

    if (action === "notify_only") {
      showToast(
        updated.team_notified
          ? `Team alerted${updated.notify_channel ? ` on ${updated.notify_channel}` : ""}.`
          : "No team webhook configured on the server yet.",
        updated.team_notified ? "success" : "warn"
      );
    } else {
      const prLabel = updated.pr_number ? `PR #${updated.pr_number}` : "Draft PR";
      const pingText = updated.team_notified
        ? ` and team notified${updated.notify_channel ? ` (${updated.notify_channel})` : ""}`
        : "";
      showToast(`${prLabel} ready${pingText}!`, "success");
    }

    return updated;
  } catch (err) {
    setPipelineStage("drafting_pr", "error");
    if (err.status === 503) {
      showToast(
        "GitHub is not configured on the server yet. Check Vercel environment settings.",
        "error",
        6500
      );
    } else if (err.status === 502) {
      showToast(`GitHub API error: ${err.message}`, "error", 6000);
    } else {
      showToast(`Draft PR failed: ${err.message}`, "error", 5500);
    }
    return null;
  } finally {
    state.isBusy = false;
    dom.btnNotifyOnly.textContent = "Notify Only";
    renderActiveDetail();
  }
}

/* ---------- Core UI Event Listeners (Filter, Paste, Draft PR, Copy) ---------- */

function bindCoreEvents() {
  for (const tab of dom.filterTabs) {
    tab.addEventListener("click", () => {
      state.filter = tab.dataset.filter || "all";
      for (const other of dom.filterTabs) {
        const active = other === tab;
        other.classList.toggle("is-active", active);
        other.setAttribute("aria-selected", String(active));
      }
      renderIncidentFeed();
    });
  }

  dom.btnRefresh.addEventListener("click", () => {
    pollIncidents({ manual: true });
  });

  dom.btnSamplePayment.addEventListener("click", () => fillSampleCrash("payment"));
  dom.btnSampleOrders.addEventListener("click", () => fillSampleCrash("orders"));

  dom.btnClearTrace.addEventListener("click", () => {
    dom.inputError.value = "";
    dom.inputTrace.value = "";
    dom.inputTrace.focus();
  });

  dom.pasteForm.addEventListener("submit", handlePasteSubmit);

  dom.btnDraftPr.addEventListener("click", () => {
    draftPrForSelected({ action: "draft_pr", notifyTeam: true });
  });

  dom.btnNotifyOnly.addEventListener("click", () => {
    draftPrForSelected({ action: "notify_only", notifyTeam: true });
  });

  dom.btnArmMode.addEventListener("click", toggleArmMode);

  dom.btnReplayAudio.addEventListener("click", replayLastBriefing);

  dom.btnStopAudio.addEventListener("click", stopSpeaking);

  dom.chipDraftNotify.addEventListener("click", () => handleQuickChip("draft_pr_and_notify"));
  dom.chipExplain.addEventListener("click", () => handleQuickChip("read_diff"));
  dom.chipDismiss.addEventListener("click", () => handleQuickChip("dismiss"));

  for (const btn of dom.langButtons) {
    btn.addEventListener("click", () => setLanguageHint(btn.dataset.lang));
  }

  dom.btnKeytermsToggle.addEventListener("click", () => {
    setKeytermsEnabled(!state.useKeyterms);
    showToast(
      state.useKeyterms
        ? "STT domain keyterms enabled for Prisma v3.0."
        : "STT domain keyterms disabled (testing raw accuracy).",
      "info",
      2400
    );
  });

  dom.btnPtt.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    startRecording();
  });
  dom.btnPtt.addEventListener("pointerup", stopRecording);
  dom.btnPtt.addEventListener("pointercancel", stopRecording);
  dom.btnPtt.addEventListener("pointerleave", () => {
    if (state.isRecording) stopRecording();
  });

  document.addEventListener("keydown", (event) => {
    if (event.code === "Escape") {
      clearToasts();
      if (state.isRecording) stopRecording();
      stopSpeaking();
      return;
    }

    if (isTypingTarget(event.target)) return;

    if (event.code === "Space" && !event.repeat) {
      event.preventDefault();
      state.spaceHeld = true;
      startRecording();
      return;
    }

    if ((event.key === "r" || event.key === "R") && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      replayLastBriefing();
    }
  });

  window.addEventListener("unhandledrejection", (event) => {
    const msg = event?.reason?.message || "Unexpected dashboard error.";
    showToast(`Recoverable error: ${msg}`, "error", 4500);
  });

  document.addEventListener("keyup", (event) => {
    if (event.code === "Space" && state.spaceHeld) {
      event.preventDefault();
      state.spaceHeld = false;
      stopRecording();
    }
  });

  dom.btnCopyDiff.addEventListener("click", async () => {
    const inc = getSelectedIncident();
    if (!inc || !inc.unified_diff) {
      showToast("No diff available to copy.", "warn");
      return;
    }
    try {
      await navigator.clipboard.writeText(inc.unified_diff);
      showToast("Unified diff copied to clipboard.", "success", 2500);
    } catch {
      showToast("Clipboard unavailable — select diff text manually.", "warn");
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      pollIncidents({ manual: false });
    }
  });
}

function initDashboard() {
  const restored = loadStateFromStorage();
  if (!restored) {
    // Seed one preview incident so the console renders immediately on first load.
    upsertIncidentLocal(SAMPLE_CRASHES.payment.preview);
    state.selectedId = SAMPLE_CRASHES.payment.preview.incident_id;
    state.seenIds.add(state.selectedId);
    setStorageBadge("demo-preview");
  } else if (!state.selectedId && state.incidents.length > 0) {
    state.selectedId = state.incidents[0].incident_id;
    setStorageBadge("local-cache");
  }

  bindCoreEvents();
  setLanguageHint(state.languageHint);
  setKeytermsEnabled(state.useKeyterms);
  renderAll();
  setPipelineStage("trace_received", "done");

  // Preload briefing copy from the active incident so Replay works right away.
  const initialIncident = getSelectedIncident();
  if (initialIncident) {
    state.lastSpokenText = initialIncident.spoken_alert;
    state.lastSpokenLang = state.languageHint;
    dom.briefingText.textContent = initialIncident.spoken_alert;
    dom.btnReplayAudio.disabled = false;
  }

  // Sync with backend immediately, then keep polling for live /demo-store/ crashes.
  pollIncidents({ manual: false });
  startPolling();
}

initDashboard();
