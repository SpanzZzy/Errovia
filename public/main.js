/* ==========================================================================
   Errovia — White Default + Dark Theme + 4-Color ASCII Backdrop + Guide
   Plain ES module, zero build step, relative /api/* routes only.
   ========================================================================== */

import { initReviewer } from "./review.js";
import { startWavRecorder } from "./wav-recorder.js";

const STORAGE_KEY = "oncall_copilot_state_v1";
const THEME_KEY = "errovia_theme_v3";
const TIP_KEY = "errovia_hide_tip_v1";
const TOUR_KEY = "errovia_tour_done_v1";
const POLL_INTERVAL_MS = 15000;
const API_TIMEOUT_MS = 18000;
const TTS_TIMEOUT_MS = 12000;
const MAX_RECORD_MS = 30000;
const MIN_RECORD_MS = 300;
const MAX_AUDIO_BASE64_BYTES = 4 * 1024 * 1024;
const DEFAULT_TTS_VOICE = "Shivani";
// Soft muted 4-hue whisper for subtle ASCII shading
const ACCENT_COLORS_LIGHT = ["#4F7CAC", "#D46A5E", "#C99A49", "#4E8E6E"];
const ACCENT_COLORS_DARK = ["#6BA3D6", "#E87A6D", "#E4B65E", "#5FB88A"];

const DEFAULT_KEYTERMS = [
  "PR",
  "pull request",
  "draft PR",
  "notify team",
  "payment.js",
  "orders.js",
  "applyCoupon",
  "getUserById",
  "Hinglish",
  "explain fix",
  "dismiss",
];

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
        "A customer checked out without a promo code, and the app tried to read an empty coupon. Adding a quick empty-check prevents the crash.",
      spoken_alert:
        "Checkout crashed because a coupon was empty. I can prepare a safe fix now.",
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
        "The order email tried to read the customer's address before it finished loading. Waiting for it fixes the crash.",
      spoken_alert:
        "Order emails crashed because the customer email had not finished loading yet.",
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

/* ---------- State ---------- */

const state = {
  page: "home",
  theme: "light",
  incidents: [],
  selectedId: null,
  storageMode: "syncing",
  apiAvailable: null,
  languageHint: "en-IN",
  useKeyterms: true,
  isArmed: false,
  isRecording: false,
  isBusy: false,
  lastSpokenText: "",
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
  serverIds: new Set(),
  deletedIds: new Set(),
  syncPin: "",
  lastSyncedAt: null,
  pollTimerId: null,
  syncClockTimerId: null,
  isPolling: false,
};

/* ---------- DOM Cache ---------- */

const dom = {
  pages: {
    home: document.getElementById("page-home"),
    workspace: document.getElementById("page-workspace"),
    guide: document.getElementById("page-guide"),
  },
  pageTargets: Array.from(document.querySelectorAll("[data-page-target]")),
  navItems: Array.from(document.querySelectorAll(".nav-item[data-page-target]")),
  navOpenCount: document.getElementById("nav-open-count"),
  btnThemeToggle: document.getElementById("btn-theme-toggle"),
  themeIcon: document.getElementById("theme-icon"),
  asciiCanvas: document.getElementById("ascii-canvas"),

  onboardingTip: document.getElementById("onboarding-tip"),
  btnHideTip: document.getElementById("btn-hide-tip"),
  incidentFeed: document.getElementById("incident-feed"),
  btnArmMode: document.getElementById("btn-arm-mode"),
  armLabel: document.getElementById("arm-label"),
  btnTogglePaste: document.getElementById("btn-toggle-paste"),
  pasteDrawer: document.getElementById("paste-drawer"),
  btnClosePaste: document.getElementById("btn-close-paste"),
  btnRefresh: document.getElementById("btn-refresh"),
  lastSyncedText: document.getElementById("last-synced-text"),

  pasteForm: document.getElementById("paste-form"),
  inputTrace: document.getElementById("input-trace"),
  inputError: document.getElementById("input-error"),
  inputService: document.getElementById("input-service"),
  inputCommit: document.getElementById("input-commit"),
  btnSamplePayment: document.getElementById("btn-sample-payment"),
  btnSampleOrders: document.getElementById("btn-sample-orders"),
  btnSubmitTrace: document.getElementById("btn-submit-trace"),
  btnClearTrace: document.getElementById("btn-clear-trace"),

  detailEmpty: document.getElementById("detail-empty"),
  detailContent: document.getElementById("detail-content"),
  detailNumber: document.getElementById("detail-number"),
  detailStatus: document.getElementById("detail-status"),
  detailOccurrences: document.getElementById("detail-occurrences"),
  storagePill: document.getElementById("storage-pill"),
  detailFriendlyTitle: document.getElementById("detail-friendly-title"),
  detailLocation: document.getElementById("detail-location"),
  detailService: document.getElementById("detail-service"),
  detailRootCause: document.getElementById("detail-root-cause"),

  btnDraftPr: document.getElementById("btn-draft-pr"),
  detailPrLink: document.getElementById("detail-pr-link"),
  btnPtt: document.getElementById("btn-ptt"),
  pttTitle: document.getElementById("ptt-title"),
  pttTimer: document.getElementById("ptt-timer"),
  langButtons: Array.from(document.querySelectorAll(".lang-btn")),

  voiceFeedback: document.getElementById("voice-feedback"),
  intentBadge: document.getElementById("intent-badge"),
  sttProviderBadge: document.getElementById("stt-provider-badge"),
  btnCopyTranscript: document.getElementById("btn-copy-transcript"),
  transcriptText: document.getElementById("transcript-text"),

  detailPrMeta: document.getElementById("detail-pr-meta"),
  detailTeamPing: document.getElementById("detail-team-ping"),
  detailBranchWrap: document.getElementById("detail-branch-wrap"),
  detailBranchName: document.getElementById("detail-branch-name"),
  detailChannelWrap: document.getElementById("detail-channel-wrap"),
  detailChannelName: document.getElementById("detail-channel-name"),
  detailAlertState: document.getElementById("detail-alert-state"),

  btnReplayAudio: document.getElementById("btn-replay-audio"),
  btnStopAudio: document.getElementById("btn-stop-audio"),
  chipExplain: document.getElementById("chip-explain"),
  btnNotifyOnly: document.getElementById("btn-notify-only"),
  chipDismiss: document.getElementById("chip-dismiss"),
  chipDelete: document.getElementById("chip-delete"),

  btnPinToggle: document.getElementById("btn-pin-toggle"),
  btnPinClose: document.getElementById("btn-pin-close"),
  pinPanel: document.getElementById("pin-panel"),
  pinBadge: document.getElementById("pin-badge"),
  pinDisplay: document.getElementById("pin-display"),
  pinSyncStatus: document.getElementById("pin-sync-status"),
  btnPinCopy: document.getElementById("btn-pin-copy"),
  btnPinSave: document.getElementById("btn-pin-save"),
  btnPinRegen: document.getElementById("btn-pin-regen"),
  pinInput: document.getElementById("pin-input"),
  btnPinLoad: document.getElementById("btn-pin-load"),
  pinMsg: document.getElementById("pin-msg"),

  diffFilename: document.getElementById("diff-filename"),
  diffViewer: document.getElementById("diff-viewer"),
  btnCopyDiff: document.getElementById("btn-copy-diff"),
  detailCommit: document.getElementById("detail-commit"),
  detailId: document.getElementById("detail-id"),

  connBadge: document.getElementById("conn-badge"),
  btnTryCheckout: document.getElementById("btn-try-checkout"),
  btnKeytermsToggle: document.getElementById("btn-keyterms-toggle"),

  btnHeroOpen: document.getElementById("btn-hero-open"),
  btnNavDemo: document.getElementById("btn-nav-demo"),
  btnGuideReviewer: document.getElementById("btn-guide-reviewer"),
  wsTabIncidents: document.getElementById("ws-tab-incidents"),
  wsTabReviewer: document.getElementById("ws-tab-reviewer"),
  wsPaneIncidents: document.getElementById("ws-pane-incidents"),
  wsPaneReviewer: document.getElementById("ws-pane-reviewer"),
  btnStartTour: document.getElementById("btn-start-tour"),
  btnGuideTour: document.getElementById("btn-guide-tour"),
  tourOverlay: document.getElementById("tour-overlay"),
  tourSpotlight: document.getElementById("tour-spotlight"),
  tourCard: document.getElementById("tour-card"),
  tourStepLabel: document.getElementById("tour-step-label"),
  tourTitle: document.getElementById("tour-title"),
  tourBody: document.getElementById("tour-body"),
  tourDots: document.getElementById("tour-dots"),
  btnTourSkip: document.getElementById("btn-tour-skip"),
  btnTourBack: document.getElementById("btn-tour-back"),
  btnTourNext: document.getElementById("btn-tour-next"),

  ttsAudio: document.getElementById("tts-audio"),
  toastContainer: document.getElementById("toast-container"),
};

/* ---------- Theme (White Default + Rich Dark Toggle) ---------- */

function applyTheme(theme) {
  state.theme = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = state.theme;
  dom.themeIcon.textContent = state.theme === "light" ? "☾" : "☀";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", state.theme === "light" ? "#FCFCFD" : "#0D1016");
  try {
    localStorage.setItem(THEME_KEY, state.theme);
  } catch {}
}

/* ---------- Lightweight Interactive ASCII Backdrop (Image-Effect Style) ---------- */

function startAsciiBackdrop() {
  const canvas = dom.asciiCanvas;
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const GLYPHS = " .:-=+*#%@";
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const pointer = { x: -999, y: -999 };
  let w = 0;
  let h = 0;
  let step = 16;
  let lastDraw = 0;
  let rafId = null;

  function resize() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    w = Math.max(1, Math.floor(rect.width));
    h = Math.max(1, Math.floor(rect.height));
    step = w < 640 ? 18 : 16;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = `600 ${step - 2}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
  }

  function drawFrame(t) {
    ctx.clearRect(0, 0, w, h);
    const cols = Math.ceil(w / step);
    const rows = Math.ceil(h / step);
    const cx = w * 0.5;
    const cy = h * 0.46;
    const maxR = Math.min(w, h) * 0.56;

    for (let r = 0; r < rows; r += 1) {
      const y = r * step + step * 0.5;
      for (let c = 0; c < cols; c += 1) {
        const x = c * step + step * 0.5;
        const dx = x - cx;
        const dy = y - cy;
        const dist = Math.hypot(dx, dy);
        const norm = dist / (maxR || 1);

        // Soft undulating orbital ring + center field
        const wave =
          Math.sin(norm * 6.4 - t * 1.4) * 0.36 +
          Math.cos((x / w) * 5.2 + t * 0.8) * 0.18 +
          Math.max(0, 1 - norm * 0.92) * 0.55;

        // Subtle interactive cursor ripple
        const pDist = Math.hypot(x - pointer.x, y - pointer.y);
        const ripple = pDist < 120 ? (1 - pDist / 120) * 0.48 : 0;

        const val = Math.max(0, Math.min(1, wave + ripple));
        const idx = Math.floor(val * (GLYPHS.length - 1));
        if (idx <= 1) continue;

        // Subtle monochrome base with a gentle whisper of muted color on highlights
        const isDark = state.theme === "dark";
        const palette = isDark ? ACCENT_COLORS_DARK : ACCENT_COLORS_LIGHT;
        if (idx >= 5 && ripple > 0.08) {
          const angle = (Math.atan2(dy, dx) + Math.PI) / (Math.PI * 2);
          ctx.fillStyle = palette[Math.floor((angle * 4 + t * 0.06) % 4)];
        } else if (idx >= 6) {
          const angle = (Math.atan2(dy, dx) + Math.PI) / (Math.PI * 2);
          ctx.fillStyle = palette[Math.floor((angle * 4 + t * 0.05) % 4)];
        } else {
          ctx.fillStyle = isDark ? "#8A97AB" : "#5B6472";
        }
        ctx.fillText(GLYPHS[idx], x, y);
      }
    }
  }

  function loop(now) {
    rafId = window.requestAnimationFrame(loop);
    if (document.hidden || state.page !== "home") return;
    // Cap at ~22 fps so low-end laptops & phones stay cool and fast.
    if (now - lastDraw < 45) return;
    lastDraw = now;
    drawFrame(now * 0.001);
  }

  resize();
  drawFrame(0);

  if (!reduced) {
    window.addEventListener("mousemove", (e) => {
      if (state.page !== "home") return;
      const rect = canvas.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
    }, { passive: true });
    rafId = window.requestAnimationFrame(loop);
  }

  window.addEventListener("resize", () => {
    resize();
    drawFrame(performance.now() * 0.001);
  }, { passive: true });

  window.addEventListener("beforeunload", () => {
    if (rafId) window.cancelAnimationFrame(rafId);
  });
}

/* ---------- Plain-English Helpers ---------- */

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function getFriendlyTitle(inc, short = false) {
  const fp = String(inc?.file_path || "").toLowerCase();
  if (fp.includes("payment")) return short ? "Checkout" : "Checkout coupon crashed";
  if (fp.includes("orders")) return short ? "Orders" : "Order email crashed";
  if (fp && fp !== "unknown") {
    const base = inc.file_path.split("/").pop();
    return short ? base : `Problem in ${base}`;
  }
  return short ? "Issue" : "App problem found";
}

function getStatusInfo(status) {
  if (status === "pr_drafted") return { label: "Fix ready", cls: "is-ready", dot: "is-fixed" };
  if (status === "notified") return { label: "Team told", cls: "is-ready", dot: "is-fixed" };
  if (status === "dismissed") return { label: "Ignored", cls: "is-done", dot: "is-done" };
  return { label: "Needs fix", cls: "is-open", dot: "" };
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
    service: String(raw.service || "demo-shop-victim"),
    file_path: String(raw.file_path || "unknown"),
    line_number: Number.isFinite(Number(raw.line_number))
      ? Math.max(1, Number(raw.line_number))
      : 1,
    commit_sha: String(raw.commit_sha || "HEAD"),
    root_cause: String(raw.root_cause || "Something went wrong in this file."),
    spoken_alert: String(raw.spoken_alert || `Problem found in ${raw.file_path || "your app"}.`),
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

function upsertIncidentLocal(incoming, { fromServer = false } = {}) {
  const inc = normalizeIncident(incoming);
  if (!inc) return null;
  if (fromServer) state.serverIds.add(inc.incident_id);
  const idx = state.incidents.findIndex((i) => i.incident_id === inc.incident_id);
  if (idx === -1) {
    state.incidents.unshift(inc);
  } else {
    const prev = state.incidents[idx];
    state.incidents[idx] = {
      ...prev,
      ...inc,
      // Preserve draft/notification metadata if a subsequent poll omits it.
      pr_url: inc.pr_url || prev.pr_url,
      pr_number: inc.pr_number ?? prev.pr_number,
      branch_name: inc.branch_name || prev.branch_name,
      team_notified: Boolean(inc.team_notified || prev.team_notified),
      notify_channel: inc.notify_channel || prev.notify_channel,
    };
  }
  saveState();
  return state.incidents[idx === -1 ? 0 : idx];
}

/* ---------- Navigation ---------- */

let workspaceMode = "incidents";
let reviewerController = null;

function setWorkspaceMode(mode) {
  const safe = mode === "reviewer" ? "reviewer" : "incidents";
  workspaceMode = safe;
  const isRev = safe === "reviewer";
  if (dom.wsTabIncidents && dom.wsTabReviewer) {
    dom.wsTabIncidents.classList.toggle("is-active", !isRev);
    dom.wsTabIncidents.setAttribute("aria-selected", String(!isRev));
    dom.wsTabReviewer.classList.toggle("is-active", isRev);
    dom.wsTabReviewer.setAttribute("aria-selected", String(isRev));
  }
  if (dom.wsPaneIncidents && dom.wsPaneReviewer) {
    dom.wsPaneIncidents.hidden = isRev;
    dom.wsPaneReviewer.hidden = !isRev;
    const activePane = isRev ? dom.wsPaneReviewer : dom.wsPaneIncidents;
    // Re-trigger smooth CSS fadeSlide transition on every tab switch.
    activePane.style.animation = "none";
    void activePane.offsetWidth;
    activePane.style.animation = "";
  }
  if (state.page === "workspace") {
    const hash = isRev ? "#reviewer" : "#workspace";
    if (window.location.hash !== hash) window.history.replaceState(null, "", hash);
  }
}

function setPage(page) {
  const safe = dom.pages[page] ? page : "home";
  state.page = safe;
  document.body.dataset.page = safe;
  for (const [key, el] of Object.entries(dom.pages)) {
    el.hidden = key !== safe;
  }
  for (const btn of dom.navItems) {
    btn.classList.toggle("is-active", btn.dataset.pageTarget === safe);
  }
  if (window.location.hash !== `#${safe}`) {
    window.history.replaceState(null, "", `#${safe}`);
  }
  window.scrollTo({ top: 0, behavior: "instant" });
}

function setPasteOpen(open) {
  dom.pasteDrawer.hidden = !open;
  dom.btnTogglePaste.setAttribute("aria-expanded", String(open));
  dom.btnTogglePaste.textContent = open ? "Hide" : "+ Add Error";
  if (open) window.setTimeout(() => dom.inputTrace.focus(), 20);
}

/* ---------- localStorage ---------- */

function saveState() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        incidents: state.incidents,
        selectedId: state.selectedId,
        deletedIds: Array.from(state.deletedIds),
        languageHint: state.languageHint,
        useKeyterms: state.useKeyterms,
      })
    );
  } catch {}
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.incidents)) return false;
    state.incidents = parsed.incidents.map(normalizeIncident).filter(Boolean);
    state.selectedId = typeof parsed.selectedId === "string" ? parsed.selectedId : null;
    if (Array.isArray(parsed.deletedIds)) {
      state.deletedIds = new Set(parsed.deletedIds.map(String));
    }
    if (parsed.languageHint === "hi-IN" || parsed.languageHint === "en-IN") state.languageHint = parsed.languageHint;
    if (typeof parsed.useKeyterms === "boolean") state.useKeyterms = parsed.useKeyterms;
    state.incidents.forEach((inc) => state.seenIds.add(inc.incident_id));
    return state.incidents.length > 0;
  } catch {
    return false;
  }
}

/* ---------- Toasts ---------- */

function showToast(message, variant = "info", durationMs = 3600) {
  const toast = document.createElement("div");
  toast.className = `toast toast-${variant}`;
  const text = document.createElement("span");
  text.textContent = message;
  const close = document.createElement("button");
  close.type = "button";
  close.className = "toast-close";
  close.setAttribute("aria-label", "Close");
  close.textContent = "×";
  close.addEventListener("click", () => toast.remove());
  toast.append(text, close);
  dom.toastContainer.appendChild(toast);
  if (durationMs > 0) window.setTimeout(() => toast.remove(), durationMs);
}

/* ---------- Badges & Rendering ---------- */

function setStorageBadge(mode) {
  state.storageMode = mode;
  const isLive = mode === "github_issues" || mode === "github-issues" || mode === "github";
  const selected = getSelectedIncident();
  const showingLocalStub = Boolean(selected && !state.serverIds.has(selected.incident_id));
  dom.storagePill.textContent = showingLocalStub
    ? "Local preview"
    : isLive
      ? "GitHub live"
      : mode === "memory"
        ? "Practice mode"
        : "Demo";
  dom.connBadge.className = isLive ? "status-pill is-ready" : "status-pill is-done";
  dom.connBadge.textContent = isLive ? "Live GitHub" : mode === "memory" ? "Practice mode" : "Ready";
}

function updateSyncText() {
  if (!state.apiAvailable) {
    dom.lastSyncedText.textContent = "Demo preview";
    return;
  }
  if (!state.lastSyncedAt) {
    dom.lastSyncedText.textContent = "Syncing…";
    return;
  }
  const s = Math.max(0, Math.floor((Date.now() - state.lastSyncedAt) / 1000));
  dom.lastSyncedText.textContent = s < 5 ? "Synced now" : s < 60 ? `Synced ${s}s ago` : `Synced ${Math.floor(s / 60)}m ago`;
}

function renderDiff(diffText) {
  dom.diffViewer.innerHTML = "";
  const source = diffText && diffText.trim() ? diffText : "// No code changes yet.";
  const frag = document.createDocumentFragment();
  for (const line of source.split(/\r?\n/)) {
    const span = document.createElement("span");
    span.className = "diff-line";
    if (line.startsWith("+++") || line.startsWith("---")) span.classList.add("is-meta");
    else if (line.startsWith("@@")) span.classList.add("is-hunk");
    else if (line.startsWith("+")) span.classList.add("is-add");
    else if (line.startsWith("-")) span.classList.add("is-del");
    span.textContent = line || " ";
    frag.appendChild(span);
  }
  dom.diffViewer.appendChild(frag);
}

function renderFeed() {
  const openCount = state.incidents.filter((i) => i.status === "open").length;
  dom.navOpenCount.textContent = String(openCount);
  dom.navOpenCount.hidden = openCount === 0;

  dom.incidentFeed.innerHTML = "";
  const frag = document.createDocumentFragment();
  for (const inc of state.incidents) {
    const st = getStatusInfo(inc.status);
    const pill = document.createElement("button");
    pill.type = "button";
    pill.setAttribute("role", "listitem");
    pill.className = "problem-pill";
    if (inc.incident_id === state.selectedId) pill.classList.add("is-selected");
    pill.innerHTML = `
      <span class="pill-dot ${st.dot}" aria-hidden="true"></span>
      <span>${escapeHtml(getFriendlyTitle(inc, true))}</span>
      ${inc.occurrence_count > 1 ? `<span>×${escapeHtml(inc.occurrence_count)}</span>` : ""}
    `;
    pill.addEventListener("click", () => {
      state.selectedId = inc.incident_id;
      saveState();
      renderAll();
    });
    frag.appendChild(pill);
  }
  dom.incidentFeed.appendChild(frag);
}

function renderDetail() {
  const inc = getSelectedIncident();
  const has = Boolean(inc);
  dom.detailEmpty.hidden = has;
  dom.detailContent.hidden = !has;
  if (!inc) return;

  const idx = state.incidents.findIndex((i) => i.incident_id === inc.incident_id);
  dom.detailNumber.textContent = String(Math.max(1, idx + 1)).padStart(2, "0");

  const st = getStatusInfo(inc.status);
  dom.detailStatus.className = `status-pill ${st.cls}`;
  dom.detailStatus.textContent = st.label;
  dom.detailOccurrences.textContent = `×${inc.occurrence_count}`;
  dom.detailFriendlyTitle.textContent = getFriendlyTitle(inc);
  dom.detailLocation.textContent = `${inc.file_path}:${inc.line_number}`;
  dom.detailService.textContent = inc.service;
  dom.detailRootCause.textContent = inc.root_cause;
  dom.diffFilename.textContent = inc.file_path;
  dom.detailCommit.textContent = inc.commit_sha;
  dom.detailId.textContent = inc.incident_id;

  const drafted = inc.status === "pr_drafted";
  dom.btnDraftPr.hidden = drafted && Boolean(inc.pr_url);
  dom.btnDraftPr.disabled = drafted || state.isBusy;
  dom.btnDraftPr.textContent = drafted ? "Fix Drafted" : "Create Fix & Notify";

  if (inc.pr_url) {
    dom.detailPrLink.href = inc.pr_url;
    dom.detailPrLink.hidden = false;
    dom.detailPrLink.textContent = inc.pr_number ? `View Fix #${inc.pr_number} ↗` : "View Fix on GitHub ↗";
  } else {
    dom.detailPrLink.hidden = true;
  }

  dom.chipDismiss.disabled = state.isBusy || inc.status === "dismissed";
  if (dom.chipDelete) dom.chipDelete.disabled = state.isBusy;

  const showMeta = Boolean(inc.team_notified || inc.branch_name || drafted || inc.status === "notified");
  dom.detailPrMeta.hidden = !showMeta;
  if (showMeta) {
    dom.detailTeamPing.hidden = !inc.team_notified;
    dom.detailBranchWrap.hidden = !inc.branch_name;
    dom.detailBranchName.textContent = inc.branch_name || "—";
    dom.detailChannelWrap.hidden = !inc.notify_channel;
    dom.detailChannelName.textContent = inc.notify_channel || "—";
    dom.detailAlertState.hidden = inc.team_notified;
    dom.detailAlertState.textContent = "No team webhook yet";
  }

  renderDiff(inc.unified_diff);
}

function renderAll() {
  renderFeed();
  renderDetail();
}

/* ---------- API Helper (relative /api/* only) ---------- */

async function fetchJson(url, options = {}, timeoutMs = API_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    });
    const raw = await res.text();
    let data = null;
    if (raw) {
      try { data = JSON.parse(raw); } catch { data = null; }
    }
    if (!res.ok) {
      const err = new Error(data?.error || `Request failed (${res.status}).`);
      err.status = res.status;
      throw err;
    }
    if (!data || typeof data !== "object") throw new Error("Unexpected response.");
    return data;
  } catch (err) {
    if (err.name === "AbortError") throw new Error("Timed out — try again.");
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

/* ---------- Polling ---------- */

async function pollIncidents({ manual = false } = {}) {
  if (state.isPolling || (!manual && document.hidden)) return;
  state.isPolling = true;
  if (manual) dom.btnRefresh.disabled = true;

  try {
    const data = await fetchJson("/api/incidents", { method: "GET" }, 10000);
    if (!Array.isArray(data.incidents)) throw new Error("Invalid data.");
    state.apiAvailable = true;
    state.lastSyncedAt = Date.now();
    const mode = data.storage_mode || "memory";
    setStorageBadge(mode);

    let newest = null;
    const serverIds = new Set();
    for (const raw of data.incidents) {
      const inc = normalizeIncident(raw);
      if (!inc || state.deletedIds.has(inc.incident_id)) continue;
      serverIds.add(inc.incident_id);
      if (!state.seenIds.has(inc.incident_id)) {
        state.seenIds.add(inc.incident_id);
        if (!newest) newest = inc;
      }
      upsertIncidentLocal(inc, { fromServer: true });
    }

    // Drop the initial local preview stub once real server incidents exist.
    const stubId = SAMPLE_CRASHES.payment.preview.incident_id;
    if (serverIds.size > 0 && !serverIds.has(stubId)) {
      const prevLen = state.incidents.length;
      state.incidents = state.incidents.filter((i) => i.incident_id !== stubId);
      if (state.selectedId === stubId && state.incidents.length < prevLen) {
        state.selectedId = state.incidents[0]?.incident_id || null;
      }
    }

    if (!state.selectedId && state.incidents.length > 0) state.selectedId = state.incidents[0].incident_id;
    setStorageBadge(mode);
    renderAll();
    updateSyncText();

    if (manual) showToast("Synced!", "success", 2000);
    if (newest && state.isArmed && state.page === "workspace") speakText(newest.spoken_alert);
  } catch {
    state.apiAvailable = false;
    setStorageBadge("demo-preview");
    updateSyncText();
    if (manual) showToast("Demo preview mode.", "error", 2800);
  } finally {
    state.isPolling = false;
    if (manual) dom.btnRefresh.disabled = false;
  }
}

/* ---------- Add Error ---------- */

function loadSample(key) {
  const sample = SAMPLE_CRASHES[key];
  if (!sample) return;
  dom.inputService.value = sample.service;
  dom.inputCommit.value = sample.commit_sha;
  dom.inputError.value = sample.error_message;
  dom.inputTrace.value = sample.stack_trace;
  showToast(`Loaded ${key === "payment" ? "checkout" : "orders"} bug.`, "info", 2000);
}

async function handlePasteSubmit(e) {
  e.preventDefault();
  if (state.isBusy) return;
  const stack_trace = dom.inputTrace.value.trim();
  const error_message = dom.inputError.value.trim();
  if (!stack_trace && !error_message) {
    showToast("Paste an error or pick a sample bug first.", "error");
    return dom.inputTrace.focus();
  }

  state.isBusy = true;
  dom.btnSubmitTrace.disabled = true;
  dom.btnSubmitTrace.textContent = "Analyzing…";
  try {
    const incident = await fetchJson("/api/webhook-crash", {
      method: "POST",
      body: JSON.stringify({
        service: dom.inputService.value.trim() || "demo-shop-victim",
        commit_sha: dom.inputCommit.value.trim() || "a1b2c3d",
        error_message: error_message || stack_trace.split(/\r?\n/)[0] || "App error",
        stack_trace,
        source: "dashboard_paste",
        timestamp: new Date().toISOString(),
      }),
    });
    const saved = upsertIncidentLocal(incident);
    if (!saved) throw new Error("Missing details.");
    state.selectedId = saved.incident_id;
    state.seenIds.add(saved.incident_id);
    state.lastSpokenText = saved.spoken_alert;
    setPasteOpen(false);
    renderAll();
    showToast(`Found: ${getFriendlyTitle(saved)}`, "success");
    if (state.isArmed) speakText(saved.spoken_alert);
  } catch (err) {
    showToast(err.message || "Could not analyze error.", "error", 4500);
  } finally {
    state.isBusy = false;
    dom.btnSubmitTrace.disabled = false;
    dom.btnSubmitTrace.textContent = "Find Problem";
  }
}

/* ---------- Draft PR ---------- */

async function draftPr({ action = "draft_pr", notifyTeam = true } = {}) {
  const inc = getSelectedIncident();
  if (!inc) return showToast("Pick a problem first.", "error");
  if (action === "draft_pr" && inc.status === "pr_drafted" && inc.pr_url) return inc;
  if (state.isBusy) return null;

  state.isBusy = true;
  dom.btnDraftPr.disabled = true;
  dom.btnDraftPr.textContent = action === "notify_only" ? "Sending…" : "Drafting…";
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
    }, { fromServer: true });
    setStorageBadge(state.storageMode);
    renderAll();
    showToast(
      action === "notify_only"
        ? (updated.team_notified ? "Team notified!" : "No team webhook configured yet.")
        : "Fix draft ready!",
      action === "notify_only" && !updated.team_notified ? "info" : "success"
    );
    return updated;
  } catch (err) {
    showToast(err.message || "Draft PR failed.", "error", 4500);
    return null;
  } finally {
    state.isBusy = false;
    renderDetail();
  }
}

/* ---------- Audio / TTS ---------- */

function stopAudio() {
  try { dom.ttsAudio.pause(); dom.ttsAudio.currentTime = 0; } catch {}
  if (state.currentAudioUrl) {
    URL.revokeObjectURL(state.currentAudioUrl);
    state.currentAudioUrl = null;
  }
  if ("speechSynthesis" in window) {
    try { window.speechSynthesis.cancel(); } catch {}
  }
  dom.btnStopAudio.hidden = true;
}

function toggleSound() {
  state.isArmed = !state.isArmed;
  dom.btnArmMode.classList.toggle("is-armed", state.isArmed);
  dom.btnArmMode.setAttribute("aria-pressed", String(state.isArmed));
  dom.armLabel.textContent = state.isArmed ? "Sound On" : "Sound Off";
  if (state.isArmed) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        if (!state.audioCtx) state.audioCtx = new AC();
        if (state.audioCtx.state === "suspended") state.audioCtx.resume().catch(() => {});
      }
    } catch {}
    const inc = getSelectedIncident();
    showToast("Sound alerts on.", "success", 2000);
    if (inc) speakText(inc.spoken_alert);
  } else {
    stopAudio();
    showToast("Sound alerts off.", "info", 1800);
  }
}

function b64ToBlob(b64, mimeType) {
  const clean = String(b64 || "").replace(/^data:[^;]+;base64,/, "").trim();
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType || "audio/wav" });
}

function fallbackSpeak(text) {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) return resolve(false);
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = state.languageHint === "hi-IN" ? "hi-IN" : "en-IN";
      u.onend = () => { dom.btnStopAudio.hidden = true; resolve(true); };
      u.onerror = () => { dom.btnStopAudio.hidden = true; resolve(false); };
      dom.btnStopAudio.hidden = false;
      window.speechSynthesis.speak(u);
    } catch { resolve(false); }
  });
}

async function speakText(text) {
  const clean = String(text || "").trim();
  if (!clean) return false;
  stopAudio();
  state.lastSpokenText = clean;
  dom.btnStopAudio.hidden = false;
  try {
    const data = await fetchJson(
      "/api/voice-tts",
      {
        method: "POST",
        body: JSON.stringify({ text: clean, language_code: state.languageHint, voice_id: DEFAULT_TTS_VOICE }),
      },
      TTS_TIMEOUT_MS
    );
    if (!data.audio_base64) throw new Error("No audio.");
    state.currentAudioUrl = URL.createObjectURL(b64ToBlob(data.audio_base64, data.mime_type));
    dom.ttsAudio.src = state.currentAudioUrl;
    await new Promise((resolve, reject) => {
      dom.ttsAudio.onended = () => { dom.btnStopAudio.hidden = true; resolve(); };
      dom.ttsAudio.onerror = () => reject(new Error("Audio error."));
      const p = dom.ttsAudio.play();
      if (p?.catch) p.catch(reject);
    });
    return true;
  } catch {
    return fallbackSpeak(clean);
  }
}

/* ---------- Voice Loop ---------- */

function showVoiceFeedback(tag, text, provider = "") {
  dom.voiceFeedback.hidden = false;
  dom.intentBadge.textContent = tag;
  dom.transcriptText.textContent = text;
  if (dom.btnCopyTranscript) {
    dom.btnCopyTranscript.hidden = !String(text || "").trim();
  }
  if (provider) {
    dom.sttProviderBadge.textContent = provider;
    dom.sttProviderBadge.hidden = false;
  } else {
    dom.sttProviderBadge.hidden = true;
  }
}

function setPttState(mode, hint) {
  dom.btnPtt.classList.remove("is-recording", "is-processing");
  dom.btnPtt.setAttribute("aria-pressed", String(mode === "recording"));
  if (mode === "recording") {
    dom.btnPtt.classList.add("is-recording");
    dom.pttTitle.textContent = "Listening…";
    dom.pttTimer.textContent = hint || "Recording 0:00 / 0:30";
  } else if (mode === "processing") {
    dom.btnPtt.classList.add("is-processing");
    dom.pttTitle.textContent = "Working…";
    dom.pttTimer.textContent = hint || "Understanding…";
  } else {
    dom.pttTitle.textContent = "Hold to Talk";
    dom.pttTimer.innerHTML = hint || "Hold button or <kbd>Space</kbd> — say “Create the fix”";
  }
}

function pickMime() {
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return "";
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((m) =>
    MediaRecorder.isTypeSupported(m)
  ) || "";
}

function blobToB64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onloadend = () => {
      const s = String(r.result || "");
      resolve(s.includes(",") ? s.split(",").pop() : s);
    };
    r.onerror = () => reject(new Error("Could not read recording."));
    r.readAsDataURL(blob);
  });
}

function cleanupMic() {
  if (state.recordTimerId) { window.clearInterval(state.recordTimerId); state.recordTimerId = null; }
  if (state.recordMaxTimerId) { window.clearTimeout(state.recordMaxTimerId); state.recordMaxTimerId = null; }
  if (state.mediaStream) { state.mediaStream.getTracks().forEach((t) => t.stop()); state.mediaStream = null; }
  state.mediaRecorder = null;
}

async function processAudio(blob, mimeType) {
  setPttState("processing", "Transcribing…");
  try {
    const audio_base64 = await blobToB64(blob);
    if (audio_base64.length > MAX_AUDIO_BASE64_BYTES) throw new Error("Clip too long (max 4 MB).");
    const stt = await fetchJson("/api/voice-stt", {
      method: "POST",
      body: JSON.stringify({
        audio_base64,
        mime_type: mimeType || "audio/webm",
        language_hint: state.languageHint,
        keyterms: state.useKeyterms ? DEFAULT_KEYTERMS : false,
      }),
    });
    const transcript = String(stt.transcript || "").trim();
    if (!transcript) throw new Error("No speech heard — try again.");
    showVoiceFeedback("Thinking…", transcript, stt.provider_used || "");

    const inc = getSelectedIncident();
    const intent = await fetchJson("/api/voice-intent", {
      method: "POST",
      body: JSON.stringify({
        transcript,
        incident_id: inc?.incident_id || null,
        file_path: inc?.file_path || null,
        root_cause: inc?.root_cause || null,
        unified_diff: inc?.unified_diff || null,
      }),
    });
    const action = String(intent.action || "unknown");
    const reply = String(intent.spoken_reply || "");
    showVoiceFeedback(action.replaceAll("_", " "), intent.normalized_transcript || transcript, stt.provider_used || "");

    if (action === "draft_pr") {
      const res = await draftPr({ action: "draft_pr", notifyTeam: false });
      if (res) await speakText(reply || "Fix draft ready.");
    } else if (action === "draft_pr_and_notify") {
      const res = await draftPr({ action: "draft_pr", notifyTeam: true });
      if (res) await speakText(reply || "Fix created and team notified.");
    } else if (action === "notify_team") {
      const res = await draftPr({ action: "notify_only", notifyTeam: true });
      if (res) await speakText(reply || "Team notified.");
    } else if (action === "read_diff") {
      await speakText(reply || inc?.root_cause || "No problem selected.");
    } else if (action === "dismiss") {
      if (inc) { upsertIncidentLocal({ ...inc, status: "dismissed" }); renderAll(); }
      await speakText(reply || "Ignored.");
    } else {
      await speakText(reply || "Say create fix, explain it, or ignore it.");
    }
  } catch (err) {
    const friendly =
      err.name === "AbortError"
        ? "Network timed out — check your connection and try again."
        : err.status === 429
          ? "Voice service is busy (1 req/sec). Wait a second and try again."
          : err.status === 415
            ? "Audio format error — hard refresh the page to use WAV."
            : err.status === 503
              ? "Voice key is not configured on this environment."
              : err.message || "Try again.";
    showVoiceFeedback("Error", friendly);
    showToast(friendly, "error", 4200);
  } finally {
    setPttState("idle");
  }
}

async function startMic() {
  if (state.isRecording || state.isBusy) return;
  if (!navigator.mediaDevices?.getUserMedia) return showToast("Mic unavailable — use the buttons.", "error", 3800);
  stopAudio();
  try {
    state.mediaRecorder = await startWavRecorder();
    state.activeMimeType = "audio/wav";
    state.recordStartedAt = Date.now();
    state.isRecording = true;

    setPttState("recording", "Recording 0:00 / 0:30");
    state.recordTimerId = window.setInterval(() => {
      const s = Math.floor((Date.now() - state.recordStartedAt) / 1000);
      dom.pttTimer.textContent = `Recording 0:${String(s).padStart(2, "0")} / 0:30`;
    }, 250);
    state.recordMaxTimerId = window.setTimeout(() => { if (state.isRecording) stopMic(); }, MAX_RECORD_MS);
  } catch (err) {
    cleanupMic();
    state.isRecording = false;
    setPttState("idle");
    showToast(err.name === "NotAllowedError" ? "Mic blocked — tap Create Fix instead." : err.message, "error", 4000);
  }
}

function stopMic() {
  if (!state.isRecording || !state.mediaRecorder) return;
  const wavRec = state.mediaRecorder;
  state.isRecording = false;
  cleanupMic();
  try {
    const { blob, mimeType, durationMs, isQuiet } = wavRec.stop();
    if (durationMs < MIN_RECORD_MS || !blob || blob.size < 800) {
      return setPttState("idle", "Hold longer while speaking.");
    }
    if (isQuiet) {
      showToast("Mic sounded very quiet — move closer or check mute.", "info", 3200);
      return setPttState("idle", "Mic too quiet — try speaking closer.");
    }
    processAudio(blob, mimeType);
  } catch {
    setPttState("idle");
  }
}

function setLanguage(lang) {
  state.languageHint = lang === "hi-IN" ? "hi-IN" : "en-IN";
  for (const btn of dom.langButtons) {
    const active = btn.dataset.lang === state.languageHint;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  }
  saveState();
}

function setKeyterms(enabled) {
  state.useKeyterms = Boolean(enabled);
  dom.btnKeytermsToggle.textContent = state.useKeyterms ? "Word Boost: ON" : "Word Boost: OFF";
  dom.btnKeytermsToggle.setAttribute("aria-pressed", String(state.useKeyterms));
  dom.btnKeytermsToggle.className = state.useKeyterms ? "chip-btn is-on" : "chip-btn";
  saveState();
}

function isTyping(el) {
  const tag = (el?.tagName || "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(el?.isContentEditable);
}

/* ---------- Interactive Step-by-Step Spotlight Tour ---------- */

const TOUR_STEPS = [
  {
    page: "home",
    selector: ".hero-center",
    title: "Welcome to Errovia",
    body: "When an app crashes, Errovia catches the error, explains what went wrong simply, and prepares a safe fix you control.",
  },
  {
    page: "workspace",
    selector: "#incident-feed",
    title: "1. Pick a problem",
    body: "Each pill here is a crash. Repeats are grouped together with a count (like ×2) so your screen stays calm.",
  },
  {
    page: "workspace",
    selector: ".summary-box",
    title: "2. Read what happened",
    body: "Errovia translates the crash into plain English here — no need to dig through messy logs or raw stack traces.",
  },
  {
    page: "workspace",
    selector: "#btn-draft-pr",
    title: "3. Draft a safe fix (1 click)",
    body: "Click here to create a reviewable fix on GitHub and notify your team. Nothing goes live until a human approves it.",
  },
  {
    page: "workspace",
    selector: "#btn-ptt",
    title: "4. Or just speak",
    body: "Hold this button (or press Space) and say “Create the fix” or “Haan PR draft kar do” in English or Hinglish.",
  },
  {
    page: "workspace",
    selector: "#ws-tab-reviewer",
    title: "5. Review any public repo",
    body: "Switch right here to Repo Reviewer (Demo-Dull-Bot) to scan any public GitHub repo, get up to 3 grouped issues, review incoming PRs, and approve or reject merges.",
  },
  {
    page: "workspace",
    selector: "#btn-nav-demo",
    title: "6. Fast Demo & Alerts",
    body: "Tap Demo for an instant 1-click test without pasting links. Use Connect Alerts right beside the tabs to link Telegram (@erroviabot) or Discord webhooks.",
  },
  {
    page: "workspace",
    selector: "#btn-toggle-paste",
    title: "7. Test any error anytime",
    body: "Click + Add Error to paste any crash message or load a sample bug. You can replay this tour anytime with ? Tour!",
  },
];

let tourIndex = -1;

function positionTourSpotlight() {
  if (tourIndex < 0 || tourIndex >= TOUR_STEPS.length) return;
  const step = TOUR_STEPS[tourIndex];
  const target = document.querySelector(step.selector);
  const pad = 8;

  if (!target || target.offsetParent === null) {
    dom.tourSpotlight.style.width = "0px";
    dom.tourSpotlight.style.height = "0px";
    dom.tourCard.style.transform = `translate(${Math.max(12, (window.innerWidth - dom.tourCard.offsetWidth) / 2)}px, ${Math.max(24, window.innerHeight * 0.28)}px)`;
    return;
  }

  const viewW = window.visualViewport?.width || window.innerWidth;
  const viewH = window.visualViewport?.height || window.innerHeight;
  const rect = target.getBoundingClientRect();
  const x = Math.max(6, rect.left - pad);
  const y = Math.max(6, rect.top - pad);
  const w = Math.min(viewW - 12, rect.width + pad * 2);
  const h = Math.min(viewH - 12, rect.height + pad * 2);

  dom.tourSpotlight.style.transform = `translate(${x}px, ${y}px)`;
  dom.tourSpotlight.style.width = `${w}px`;
  dom.tourSpotlight.style.height = `${h}px`;

  const cardW = Math.min(350, viewW - 24);
  const cardH = dom.tourCard.offsetHeight || 190;
  let cx = x;
  if (cx + cardW > viewW - 12) cx = viewW - cardW - 12;
  cx = Math.max(12, cx);

  let cy = y + h + 14;
  if (cy + cardH > viewH - 12) {
    cy = y - cardH - 14;
  }
  if (cy < 12) {
    cy = Math.max(12, viewH - cardH - 16);
  }
  dom.tourCard.style.transform = `translate(${cx}px, ${cy}px)`;
}

function renderTourStep() {
  const step = TOUR_STEPS[tourIndex];
  if (!step) return closeTour(true);

  if (state.page !== step.page) {
    setPage(step.page);
  }
  if (step.page === "workspace") {
    dom.onboardingTip.hidden = true;
    setWorkspaceMode("incidents");
    if (!dom.pasteDrawer.hidden) setPasteOpen(false);
  }

  dom.tourStepLabel.textContent = `Step ${tourIndex + 1} of ${TOUR_STEPS.length}`;
  dom.tourTitle.textContent = step.title;
  dom.tourBody.textContent = step.body;
  dom.btnTourBack.disabled = tourIndex === 0;
  dom.btnTourNext.textContent = tourIndex === TOUR_STEPS.length - 1 ? "Finish ✓" : "Next →";

  dom.tourDots.innerHTML = "";
  TOUR_STEPS.forEach((_, i) => {
    const dot = document.createElement("span");
    dot.className = "tour-dot";
    if (i === tourIndex) dot.classList.add("is-active");
    else if (i < tourIndex) dot.classList.add("is-done");
    dom.tourDots.appendChild(dot);
  });

  // Wait one frame for page switch layout before gliding spotlight.
  window.requestAnimationFrame(() => {
    const target = document.querySelector(step.selector);
    if (target) target.scrollIntoView({ block: "center", behavior: "instant" });
    window.requestAnimationFrame(positionTourSpotlight);
  });
}

function startTour(index = 0) {
  tourIndex = Math.max(0, Math.min(index, TOUR_STEPS.length - 1));
  dom.tourOverlay.hidden = false;
  renderTourStep();
}

function closeTour(markDone = true) {
  tourIndex = -1;
  dom.tourOverlay.hidden = true;
  if (markDone) {
    try { localStorage.setItem(TOUR_KEY, "1"); } catch {}
    showToast("You're ready — try clicking any problem!", "success", 2600);
  }
}

/* ---------- Wire Events ---------- */

function bindEvents() {
  for (const el of dom.pageTargets) {
    el.addEventListener("click", () => setPage(el.dataset.pageTarget));
  }

  dom.wsTabIncidents?.addEventListener("click", () => setWorkspaceMode("incidents"));
  dom.wsTabReviewer?.addEventListener("click", () => setWorkspaceMode("reviewer"));
  dom.btnGuideReviewer?.addEventListener("click", () => {
    setPage("workspace");
    setWorkspaceMode("reviewer");
  });
  const openFastDemo = () => {
    setPage("workspace");
    setWorkspaceMode("reviewer");
    reviewerController?.runDemo();
  };
  dom.btnNavDemo?.addEventListener("click", openFastDemo);
  document.querySelectorAll("[data-open-demo]").forEach((btn) => {
    btn.addEventListener("click", openFastDemo);
  });

  dom.btnHeroOpen.addEventListener("click", () => {
    let seenTour = false;
    try { seenTour = localStorage.getItem(TOUR_KEY) === "1"; } catch {}
    if (!seenTour) {
      // Strictly one-time trigger: mark seen immediately so future clicks open the app directly.
      try { localStorage.setItem(TOUR_KEY, "1"); } catch {}
      startTour(0);
    } else {
      setPage("workspace");
    }
  });
  dom.btnStartTour.addEventListener("click", () => startTour(0));
  dom.btnGuideTour.addEventListener("click", () => startTour(0));
  dom.btnTourSkip.addEventListener("click", () => closeTour(true));
  dom.btnTourBack.addEventListener("click", () => {
    if (tourIndex > 0) { tourIndex -= 1; renderTourStep(); }
  });
  dom.btnTourNext.addEventListener("click", () => {
    if (tourIndex >= TOUR_STEPS.length - 1) closeTour(true);
    else { tourIndex += 1; renderTourStep(); }
  });
  window.addEventListener("resize", () => {
    if (tourIndex >= 0) positionTourSpotlight();
  }, { passive: true });

  dom.btnThemeToggle.addEventListener("click", () => {
    applyTheme(state.theme === "light" ? "dark" : "light");
  });

  dom.btnHideTip.addEventListener("click", () => {
    dom.onboardingTip.hidden = true;
    try { localStorage.setItem(TIP_KEY, "1"); } catch {}
  });

  dom.btnTryCheckout.addEventListener("click", () => {
    setPage("workspace");
    setPasteOpen(true);
    loadSample("payment");
  });

  dom.btnArmMode.addEventListener("click", toggleSound);
  dom.btnRefresh.addEventListener("click", () => pollIncidents({ manual: true }));
  dom.btnTogglePaste.addEventListener("click", () => setPasteOpen(dom.pasteDrawer.hidden));
  dom.btnClosePaste.addEventListener("click", () => setPasteOpen(false));
  dom.btnSamplePayment.addEventListener("click", () => loadSample("payment"));
  dom.btnSampleOrders.addEventListener("click", () => loadSample("orders"));
  dom.btnClearTrace.addEventListener("click", () => {
    dom.inputTrace.value = "";
    dom.inputError.value = "";
    dom.inputTrace.focus();
  });
  dom.pasteForm.addEventListener("submit", handlePasteSubmit);

  dom.btnDraftPr.addEventListener("click", () => draftPr({ action: "draft_pr", notifyTeam: true }));
  dom.btnNotifyOnly.addEventListener("click", () => draftPr({ action: "notify_only", notifyTeam: true }));
  dom.btnReplayAudio.addEventListener("click", () => {
    const t = state.lastSpokenText || getSelectedIncident()?.spoken_alert || "";
    if (t) speakText(t);
  });
  dom.btnStopAudio.addEventListener("click", stopAudio);
  dom.chipExplain.addEventListener("click", () => {
    const inc = getSelectedIncident();
    if (!inc) return;
    showVoiceFeedback("Explain simply", inc.root_cause);
    speakText(inc.root_cause);
  });
  dom.chipDismiss.addEventListener("click", () => {
    const inc = getSelectedIncident();
    if (!inc || state.isBusy) return;
    upsertIncidentLocal({ ...inc, status: "dismissed" });
    renderAll();
    showToast("Ignored.", "info", 2000);
  });
  dom.chipDelete?.addEventListener("click", () => {
    const inc = getSelectedIncident();
    if (!inc || state.isBusy) return;
    if (!confirm(`Delete "${getFriendlyTitle(inc)}" from your view?`)) return;
    state.deletedIds.add(inc.incident_id);
    state.incidents = state.incidents.filter((i) => i.incident_id !== inc.incident_id);
    state.selectedId = state.incidents[0]?.incident_id || null;
    saveState();
    setStorageBadge(state.storageMode);
    renderAll();
    showToast("Incident deleted.", "info", 2200);
    pushSyncSession(true);
  });
  dom.btnCopyDiff.addEventListener("click", async () => {
    const inc = getSelectedIncident();
    if (!inc?.unified_diff) return;
    try { await navigator.clipboard.writeText(inc.unified_diff); showToast("Copied!", "success", 1800); }
    catch { showToast("Copy manually.", "error"); }
  });
  if (dom.btnCopyTranscript) {
    dom.btnCopyTranscript.addEventListener("click", async () => {
      const text = (dom.transcriptText.textContent || "").trim();
      if (!text) return;
      try { await navigator.clipboard.writeText(text); showToast("Transcript copied!", "success", 1800); }
      catch { showToast("Copy manually.", "error"); }
    });
  }

  for (const btn of dom.langButtons) {
    btn.addEventListener("click", () => setLanguage(btn.dataset.lang));
  }
  dom.btnPtt.addEventListener("pointerdown", (e) => { e.preventDefault(); startMic(); });
  dom.btnPtt.addEventListener("pointerup", stopMic);
  dom.btnPtt.addEventListener("pointercancel", stopMic);
  dom.btnPtt.addEventListener("pointerleave", () => { if (state.isRecording) stopMic(); });
  dom.btnKeytermsToggle.addEventListener("click", () => setKeyterms(!state.useKeyterms));

  document.addEventListener("keydown", (e) => {
    if (tourIndex >= 0) {
      if (e.code === "Escape") { closeTour(true); return; }
      if (e.code === "ArrowRight" || e.code === "Enter") {
        e.preventDefault();
        if (tourIndex >= TOUR_STEPS.length - 1) closeTour(true);
        else { tourIndex += 1; renderTourStep(); }
        return;
      }
      if (e.code === "ArrowLeft" && tourIndex > 0) {
        e.preventDefault();
        tourIndex -= 1;
        renderTourStep();
        return;
      }
      return;
    }
    if (e.code === "Escape") {
      if (state.isRecording) stopMic();
      stopAudio();
      if (!dom.pasteDrawer.hidden) setPasteOpen(false);
      return;
    }
    if (state.page === "workspace" && workspaceMode === "incidents" && e.code === "Space" && !e.repeat && !isTyping(e.target)) {
      e.preventDefault();
      state.spaceHeld = true;
      startMic();
    }
  });
  document.addEventListener("keyup", (e) => {
    if (e.code === "Space" && state.spaceHeld) {
      e.preventDefault();
      state.spaceHeld = false;
      stopMic();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) pollIncidents({ manual: false });
  });
  window.addEventListener("unhandledrejection", (e) => {
    showToast(e?.reason?.message || "Something went wrong.", "error", 3600);
  });
}

/* ---------- Cross-Device Sync PIN (Cookie-Backed, No Login) ---------- */

const PIN_COOKIE = "errovia_pin";
let syncTimerId = null;

function readPinCookie() {
  const match = document.cookie.match(/(?:^|;\s*)errovia_pin=([A-Z0-9]{6})/i);
  return match ? match[1].toUpperCase() : "";
}

function writePinCookie(pin) {
  document.cookie = `${PIN_COOKIE}=${pin}; Path=/; Max-Age=2592000; SameSite=Lax`;
}

function makeClientPin() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const arr = new Uint8Array(6);
  if (window.crypto?.getRandomValues) window.crypto.getRandomValues(arr);
  else for (let i = 0; i < 6; i += 1) arr[i] = Math.floor(Math.random() * 256);
  return Array.from(arr, (b) => chars[b % chars.length]).join("");
}

function setActivePin(pin) {
  state.syncPin = pin;
  writePinCookie(pin);
  if (dom.pinBadge) dom.pinBadge.textContent = pin;
  if (dom.pinDisplay) dom.pinDisplay.textContent = pin;
}

async function pushSyncSession(quiet = false) {
  if (!state.syncPin) return;
  try {
    const payload = {
      deletedIncidentIds: Array.from(state.deletedIds),
      reviewer: reviewerController?.exportState?.() || null,
    };
    const res = await fetch("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: state.syncPin, state: payload }),
    });
    if (!res.ok) throw new Error("Sync failed.");
    if (dom.pinSyncStatus) dom.pinSyncStatus.textContent = "Synced ✓";
    if (!quiet) showToast(`Synced under PIN ${state.syncPin}`, "success", 2200);
  } catch {
    if (dom.pinSyncStatus) dom.pinSyncStatus.textContent = "Saved locally";
  }
}

function scheduleSyncSession() {
  if (syncTimerId) window.clearTimeout(syncTimerId);
  syncTimerId = window.setTimeout(() => pushSyncSession(true), 800);
}

async function loadSyncPin(rawPin) {
  const pin = String(rawPin || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!/^[A-Z0-9]{6}$/.test(pin)) {
    if (dom.pinMsg) dom.pinMsg.textContent = "Enter a valid 6-character PIN.";
    return;
  }
  if (dom.pinMsg) dom.pinMsg.textContent = "Loading session…";
  try {
    const res = await fetch(`/api/session?pin=${encodeURIComponent(pin)}`);
    const data = await res.json();
    if (!res.ok || !data.found) {
      if (dom.pinMsg) dom.pinMsg.textContent = data.error || "No session found for this PIN.";
      return;
    }
    setActivePin(pin);
    if (Array.isArray(data.state?.deletedIncidentIds)) {
      state.deletedIds = new Set(data.state.deletedIncidentIds.map(String));
      state.incidents = state.incidents.filter((i) => !state.deletedIds.has(i.incident_id));
      state.selectedId = state.incidents[0]?.incident_id || null;
      saveState();
      renderAll();
    }
    if (data.state?.reviewer) {
      reviewerController?.importState?.(data.state.reviewer);
    }
    if (dom.pinSyncStatus) dom.pinSyncStatus.textContent = "Loaded ✓";
    if (dom.pinMsg) dom.pinMsg.textContent = `Loaded session from PIN ${pin}!`;
    showToast(`Session restored (${pin})`, "success", 2400);
  } catch {
    if (dom.pinMsg) dom.pinMsg.textContent = "Could not reach sync server.";
  }
}

function bindPinEvents() {
  dom.btnPinToggle?.addEventListener("click", () => {
    const open = dom.pinPanel.hidden;
    dom.pinPanel.hidden = !open;
    dom.btnPinToggle.setAttribute("aria-expanded", String(open));
  });
  dom.btnPinClose?.addEventListener("click", () => {
    dom.pinPanel.hidden = true;
    dom.btnPinToggle?.setAttribute("aria-expanded", "false");
  });
  dom.btnPinCopy?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(state.syncPin);
      showToast(`PIN ${state.syncPin} copied!`, "success", 1800);
    } catch {
      showToast(`Your PIN: ${state.syncPin}`, "info", 2400);
    }
  });
  dom.btnPinSave?.addEventListener("click", () => pushSyncSession(false));
  dom.btnPinRegen?.addEventListener("click", async () => {
    const oldPin = state.syncPin;
    let nextPin = makeClientPin();
    try {
      const r = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "new_pin" }),
      });
      const d = await r.json();
      if (d?.pin) nextPin = d.pin;
    } catch {}
    setActivePin(nextPin);
    if (oldPin) fetch(`/api/session?pin=${encodeURIComponent(oldPin)}`, { method: "DELETE" }).catch(() => {});
    await pushSyncSession(true);
    if (dom.pinMsg) dom.pinMsg.textContent = `New PIN created: ${nextPin}`;
    showToast(`New PIN: ${nextPin}`, "success", 2600);
  });
  dom.btnPinLoad?.addEventListener("click", () => loadSyncPin(dom.pinInput?.value || ""));
}

/* ---------- Init ---------- */

function init() {
  // Crisp White default unless the user explicitly toggled dark before.
  let savedTheme = "light";
  try {
    const t = localStorage.getItem(THEME_KEY);
    if (t === "dark" || t === "light") savedTheme = t;
    if (localStorage.getItem(TIP_KEY) === "1") dom.onboardingTip.hidden = true;
  } catch {}
  applyTheme(savedTheme);

  const initialPin = readPinCookie() || makeClientPin();
  setActivePin(initialPin);

  const restored = loadState();
  if (!restored) {
    upsertIncidentLocal(SAMPLE_CRASHES.payment.preview);
    state.selectedId = SAMPLE_CRASHES.payment.preview.incident_id;
    state.seenIds.add(state.selectedId);
    setStorageBadge("demo-preview");
  } else if (!state.selectedId && state.incidents.length > 0) {
    state.selectedId = state.incidents[0].incident_id;
    setStorageBadge("demo-preview");
  }

  setLanguage(state.languageHint);
  setKeyterms(state.useKeyterms);
  bindEvents();
  bindPinEvents();
  renderAll();
  startAsciiBackdrop();

  const inc = getSelectedIncident();
  if (inc) state.lastSpokenText = inc.spoken_alert;

  const hash = window.location.hash.replace(/^#/, "");
  const params = new URLSearchParams(window.location.search);
  reviewerController = initReviewer({ notify: showToast, onStateChange: scheduleSyncSession });
  if (hash === "reviewer" || params.get("demo") === "1") {
    setPage("workspace");
    setWorkspaceMode("reviewer");
    if (params.get("demo") === "1") reviewerController?.runDemo();
  } else {
    setPage(dom.pages[hash] ? hash : "home");
    setWorkspaceMode("incidents");
  }

  pollIncidents({ manual: false });
  state.pollTimerId = window.setInterval(() => pollIncidents({ manual: false }), POLL_INTERVAL_MS);
  state.syncClockTimerId = window.setInterval(updateSyncText, 10000);
}

init();
