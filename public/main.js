/* ==========================================================================
   On-Call Co-Pilot — Frontend Dashboard Logic (Plain ES Module)
   Branch: frontend.ui (Person A — zero build step, relative /api/* only)
   Team branches: frontend.ui (A) | backend.api (B) | voice-engine (C)
   ========================================================================== */

const STORAGE_KEY = "oncall_copilot_state_v1";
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
    service: "checkout-api",
    commit_sha: "a1b2c3d",
    error_message: "TypeError: Cannot read properties of null (reading 'discountPercent')",
    stack_trace: [
      "TypeError: Cannot read properties of null (reading 'discountPercent')",
      "    at applyCoupon (/var/task/src/payment.js:42:15)",
      "    at checkoutHandler (/var/task/src/routes/checkout.js:18:22)",
    ].join("\n"),
    preview: {
      incident_id: "inc_stub_payment_42",
      fingerprint: "checkout-api:src/payment.js:42:TypeError",
      occurrence_count: 1,
      is_duplicate: false,
      severity: "high",
      service: "checkout-api",
      file_path: "src/payment.js",
      line_number: 42,
      commit_sha: "a1b2c3d",
      root_cause:
        "applyCoupon() dereferences coupon.discountPercent when coupon is null or undefined.",
      spoken_alert:
        "Checkout payment crashed at payment.js line 42 due to null coupon. Ready to draft PR.",
      unified_diff: [
        "--- a/src/payment.js",
        "+++ b/src/payment.js",
        "@@ -39,5 +39,8 @@ export function applyCoupon(total, coupon) {",
        "+  if (!coupon || typeof coupon.discountPercent !== 'number') {",
        "+    return total;",
        "+  }",
        "   const discount = total * (coupon.discountPercent / 100);",
        "   return Math.max(0, total - discount);",
        " }",
      ].join("\n"),
      patched_content: [
        "export function applyCoupon(total, coupon) {",
        "  if (!coupon || typeof coupon.discountPercent !== 'number') {",
        "    return total;",
        "  }",
        "  const discount = total * (coupon.discountPercent / 100);",
        "  return Math.max(0, total - discount);",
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
    service: "orders-api",
    commit_sha: "d4e5f6a",
    error_message: "TypeError: Cannot read properties of undefined (reading 'email')",
    stack_trace: [
      "TypeError: Cannot read properties of undefined (reading 'email')",
      "    at createOrder (/var/task/src/orders.js:27:24)",
      "    at processTicksAndRejections (node:internal/process/task_queues:95:5)",
    ].join("\n"),
    preview: {
      incident_id: "inc_stub_orders_27",
      fingerprint: "orders-api:src/orders.js:27:TypeError",
      occurrence_count: 1,
      is_duplicate: false,
      severity: "high",
      service: "orders-api",
      file_path: "src/orders.js",
      line_number: 27,
      commit_sha: "d4e5f6a",
      root_cause:
        "createOrder() accesses user.email before awaiting getUser(), leaving user undefined.",
      spoken_alert:
        "Orders service crashed at orders.js line 27 from missing await. Ready to draft PR.",
      unified_diff: [
        "--- a/src/orders.js",
        "+++ b/src/orders.js",
        "@@ -24,5 +24,6 @@ export async function createOrder(userId, items) {",
        "-  const user = getUser(userId);",
        "+  const user = await getUser(userId);",
        "+  if (!user) throw new Error('User not found');",
        "   return { email: user.email, items };",
        " }",
      ].join("\n"),
      patched_content: [
        "export async function createOrder(userId, items) {",
        "  const user = await getUser(userId);",
        "  if (!user) throw new Error('User not found');",
        "  return { email: user.email, items };",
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
  languageHint: "en-IN",
  isArmed: false,
  isRecording: false,
  isBusy: false,
  lastSpokenText: "",
  seenIds: new Set(),
};

/* ---------- Cached DOM References ---------- */

const dom = {
  storagePill: document.getElementById("storage-pill"),
  statusPills: Array.from(document.querySelectorAll(".status-pill")),
  incidentCount: document.getElementById("incident-count"),
  incidentFeed: document.getElementById("incident-feed"),
  filterTabs: Array.from(document.querySelectorAll(".filter-tab")),
  btnRefresh: document.getElementById("btn-refresh"),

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
  detailPrLink: document.getElementById("detail-pr-link"),
  detailTeamPing: document.getElementById("detail-team-ping"),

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
  btnPtt: document.getElementById("btn-ptt"),
  pttTitle: document.getElementById("ptt-title"),
  pttTimer: document.getElementById("ptt-timer"),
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
  } else if (mode === "syncing") {
    dom.storagePill.textContent = "Syncing…";
  } else {
    dom.storagePill.textContent = `Store: ${mode}`;
    dom.storagePill.classList.add("is-live");
  }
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

  renderDiff(inc.unified_diff);
}

function renderAll() {
  renderIncidentFeed();
  renderActiveDetail();
}

/* ---------- Core UI Event Listeners (Filter & Copy) ---------- */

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
  renderAll();
  setPipelineStage("trace_received", "done");
}

initDashboard();
