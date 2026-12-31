const THEME_KEY = "errovia_theme_v3";
const HISTORY_KEY = "demodullbot_history_v1";
const ALERTS_KEY = "demodullbot_alerts_v1";

const state = {
  currentRepoUrl: "https://github.com/demo-dal-bot/demo-shop-victim",
  analysis: null,
  publishedIds: new Set(),
  prs: [],
  canWrite: false,
  history: [],
  recorder: null,
  chunks: [],
  isRecording: false,
  alerts: {
    telegramToken: "",
    telegramChatId: "",
    telegramLabel: "",
    discordWebhook: "",
  },
};

const el = {
  themeToggle: document.getElementById("theme-toggle"),
  btnAlertsToggle: document.getElementById("btn-alerts-toggle"),
  btnAlertsClose: document.getElementById("btn-alerts-close"),
  alertsPanel: document.getElementById("alerts-panel"),
  btnRunDemo: document.getElementById("btn-run-demo"),
  btnHeroDemo: document.getElementById("btn-hero-demo"),
  btnTgLink: document.getElementById("btn-tg-link"),
  btnTgVerify: document.getElementById("btn-tg-verify"),
  tgStatus: document.getElementById("tg-status"),
  tgMsg: document.getElementById("tg-msg"),
  dcWebhook: document.getElementById("dc-webhook"),
  btnDcSave: document.getElementById("btn-dc-save"),
  dcStatus: document.getElementById("dc-status"),
  dcMsg: document.getElementById("dc-msg"),
  form: document.getElementById("analyze-form"),
  repoUrl: document.getElementById("repo-url"),
  repoPrompt: document.getElementById("repo-prompt"),
  btnAnalyze: document.getElementById("btn-analyze"),
  btnVoice: document.getElementById("btn-voice-prompt"),
  voiceLabel: document.getElementById("voice-label"),
  btnFillDemo: document.getElementById("btn-fill-demo"),
  statRepos: document.getElementById("stat-repos"),
  statIssues: document.getElementById("stat-issues"),
  statPrs: document.getElementById("stat-prs"),
  statMode: document.getElementById("stat-mode"),
  analysisMeta: document.getElementById("analysis-meta"),
  issuesList: document.getElementById("issues-list"),
  btnRefreshPrs: document.getElementById("btn-refresh-prs"),
  prsList: document.getElementById("prs-list"),
  prReviewBox: document.getElementById("pr-review-box"),
  historyList: document.getElementById("history-list"),
  btnClearHistory: document.getElementById("btn-clear-history"),
  toastWrap: document.getElementById("toast-wrap"),
};

function toast(msg, ms = 3200) {
  const node = document.createElement("div");
  node.className = "toast";
  node.textContent = msg;
  el.toastWrap.appendChild(node);
  setTimeout(() => node.remove(), ms);
}

function escapeHtml(str = "") {
  return String(str).replace(/[&<>"']/g, (ch) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
  ));
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  el.themeToggle.textContent = theme === "dark" ? "☀" : "☾";
  try { localStorage.setItem(THEME_KEY, theme); } catch {}
}

function saveAlerts() {
  try { localStorage.setItem(ALERTS_KEY, JSON.stringify(state.alerts)); } catch {}
}

function loadAlerts() {
  try {
    const raw = JSON.parse(localStorage.getItem(ALERTS_KEY) || "{}");
    if (raw && typeof raw === "object") {
      state.alerts = {
        telegramToken: String(raw.telegramToken || ""),
        telegramChatId: String(raw.telegramChatId || ""),
        telegramLabel: String(raw.telegramLabel || ""),
        discordWebhook: String(raw.discordWebhook || ""),
      };
    }
  } catch {}
}

function renderAlertsUi() {
  if (state.alerts.telegramChatId) {
    el.tgStatus.textContent = `Linked: ${state.alerts.telegramLabel || "Telegram"}`;
    el.btnTgVerify.hidden = true;
  } else if (state.alerts.telegramToken) {
    el.tgStatus.textContent = "Waiting for Start";
    el.btnTgVerify.hidden = false;
  } else {
    el.tgStatus.textContent = "Simplest · 1 click";
    el.btnTgVerify.hidden = true;
  }
  el.dcWebhook.value = state.alerts.discordWebhook || "";
  el.dcStatus.textContent = state.alerts.discordWebhook ? "Connected" : "Webhook URL";
  const count = (state.alerts.telegramChatId ? 1 : 0) + (state.alerts.discordWebhook ? 1 : 0);
  el.btnAlertsToggle.textContent = count > 0 ? `Alerts (${count})` : "Connect Alerts";
}

async function dispatchRepoAlert(title, body) {
  if (!state.alerts.discordWebhook && !state.alerts.telegramChatId && !state.alerts.telegramToken) return;
  try {
    await fetch("/api/alerts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "send",
        repo_url: state.currentRepoUrl,
        event_title: title,
        event_body: body,
        discord_webhook_url: state.alerts.discordWebhook,
        telegram_token: state.alerts.telegramToken,
        telegram_chat_id: state.alerts.telegramChatId,
      }),
    });
  } catch {}
}

async function startTelegramLink() {
  el.btnTgLink.disabled = true;
  el.tgMsg.textContent = "Preparing Telegram link…";
  try {
    const res = await fetch("/api/alerts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "telegram_init", repo_url: el.repoUrl.value.trim() }),
    });
    const data = await res.json();
    if (!data.configured) {
      el.tgMsg.textContent = data.error || "Telegram bot not configured yet.";
      return;
    }
    state.alerts.telegramToken = data.link_token;
    state.alerts.telegramChatId = "";
    saveAlerts();
    renderAlertsUi();
    window.open(data.deep_link, "_blank", "noopener,noreferrer");
    el.tgMsg.textContent = `Opened @${data.bot_username} — tap Start in Telegram, then click Verify Linked.`;
  } catch (err) {
    el.tgMsg.textContent = err.message || "Could not create Telegram link.";
  } finally {
    el.btnTgLink.disabled = false;
  }
}

async function verifyTelegramLink() {
  if (!state.alerts.telegramToken) return;
  el.btnTgVerify.disabled = true;
  el.tgMsg.textContent = "Checking Telegram…";
  try {
    const res = await fetch("/api/alerts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "telegram_verify",
        link_token: state.alerts.telegramToken,
        repo_url: el.repoUrl.value.trim(),
      }),
    });
    const data = await res.json();
    if (data.linked) {
      state.alerts.telegramChatId = data.chat_id;
      state.alerts.telegramLabel = data.chat_label || "Telegram chat";
      saveAlerts();
      renderAlertsUi();
      el.tgMsg.textContent = `Linked to ${state.alerts.telegramLabel}!`;
      toast("Telegram alerts linked!");
      pushHistory(`Linked Telegram alerts (${state.alerts.telegramLabel})`);
    } else {
      el.tgMsg.textContent = data.message || "Not linked yet — tap Start in Telegram first.";
    }
  } catch (err) {
    el.tgMsg.textContent = err.message || "Verification failed.";
  } finally {
    el.btnTgVerify.disabled = false;
  }
}

async function saveAndTestDiscord() {
  const url = el.dcWebhook.value.trim();
  if (!url) {
    state.alerts.discordWebhook = "";
    saveAlerts();
    renderAlertsUi();
    el.dcMsg.textContent = "Discord webhook cleared.";
    return;
  }
  el.btnDcSave.disabled = true;
  el.dcMsg.textContent = "Sending test message…";
  try {
    const res = await fetch("/api/alerts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "test_discord",
        webhook_url: url,
        repo_url: el.repoUrl.value.trim(),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Discord test failed.");
    state.alerts.discordWebhook = url;
    saveAlerts();
    renderAlertsUi();
    el.dcMsg.textContent = "Saved & test message sent!";
    toast("Discord alerts connected!");
    pushHistory("Linked Discord webhook alerts");
  } catch (err) {
    el.dcMsg.textContent = err.message || "Invalid Discord webhook.";
  } finally {
    el.btnDcSave.disabled = false;
  }
}

function runQuickDemo() {
  el.repoUrl.value = "https://github.com/demo-dal-bot/demo-shop-victim";
  el.repoPrompt.value = "Check checkout bugs, XSS issues, and validation gaps.";
  analyzeRepo({ preventDefault() {} });
}

function saveHistory() {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history.slice(0, 12))); } catch {}
}

function loadHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    if (Array.isArray(raw)) state.history = raw;
  } catch {}
}

function pushHistory(text) {
  state.history.unshift({ text, at: new Date().toLocaleTimeString() });
  saveHistory();
  renderHistory();
  renderStats();
}

function renderStats() {
  el.statRepos.textContent = String(state.history.length);
  el.statIssues.textContent = String(state.analysis?.issues?.length || 0);
  el.statPrs.textContent = String(state.prs.length);
  el.statMode.textContent = state.analysis
    ? (state.analysis.mode === "write_enabled" ? "Write Ready" : "Read-Only")
    : "Ready";
}

function renderHistory() {
  if (state.history.length === 0) {
    el.historyList.innerHTML = '<div class="empty">Your analyzed repositories and notifications will appear here.</div>';
    return;
  }
  el.historyList.innerHTML = state.history
    .map((h) => `<div class="item-card"><div class="item-head"><span>${escapeHtml(h.text)}</span><span class="muted small">${escapeHtml(h.at)}</span></div></div>`)
    .join("");
}

function renderIssues() {
  const issues = state.analysis?.issues || [];
  if (issues.length === 0) {
    el.issuesList.innerHTML = '<div class="empty">Run an analysis above to inspect a public repository and review grouped suggestions.</div>';
    return;
  }

  const canWrite = state.analysis.mode === "write_enabled";
  const nextIndex = issues.findIndex((i) => !state.publishedIds.has(i.id));

  el.issuesList.innerHTML = "";
  issues.forEach((issue, idx) => {
    const isDone = state.publishedIds.has(issue.id);
    const isUnlocked = idx === nextIndex;
    const card = document.createElement("div");
    card.className = "item-card";
    card.innerHTML = `
      <div class="item-head">
        <strong>${idx + 1}. ${escapeHtml(issue.title)}</strong>
        <span class="sev sev-${escapeHtml(issue.severity)}">${escapeHtml(issue.severity)}</span>
      </div>
      <p class="muted small">${escapeHtml(issue.summary)}</p>
      <p class="small"><strong>Suggested fix:</strong> ${escapeHtml(issue.suggested_fix)}</p>
      <div class="file-pills">
        ${(issue.files || []).map((f) => `<span class="file-pill">${escapeHtml(f)}</span>`).join("")}
      </div>
      <div class="item-actions"></div>
    `;

    const actions = card.querySelector(".item-actions");
    if (isDone) {
      actions.innerHTML = '<span class="sev sev-low">Published / Done</span>';
    } else if (canWrite) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn-primary sm";
      btn.disabled = !isUnlocked;
      btn.textContent = isUnlocked ? "Approve & Publish Issue" : "Publish previous issue first";
      btn.addEventListener("click", () => publishIssue(issue, btn));
      actions.appendChild(btn);
    } else {
      const link = document.createElement("a");
      link.href = issue.new_issue_url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.className = "btn-secondary sm";
      link.textContent = "Open Pre-filled Issue on GitHub ↗";
      actions.appendChild(link);

      const markBtn = document.createElement("button");
      markBtn.type = "button";
      markBtn.className = "chip";
      markBtn.textContent = "Mark Reviewed";
      markBtn.addEventListener("click", () => {
        state.publishedIds.add(issue.id);
        renderIssues();
      });
      actions.appendChild(markBtn);
    }

    el.issuesList.appendChild(card);
  });
}

async function publishIssue(issue, btn) {
  if (!confirm(`Publish this issue to ${state.currentRepoUrl}?\n\n${issue.title}`)) return;
  btn.disabled = true;
  btn.textContent = "Publishing…";
  try {
    const res = await fetch("/api/repo-issues", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repo_url: state.currentRepoUrl,
        title: issue.title,
        body: issue.body,
        labels: [issue.category, issue.severity],
        approved: true,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Publish failed.");
    state.publishedIds.add(issue.id);
    if (data.published) {
      pushHistory(`Published issue #${data.issue_number}: ${issue.title}`);
      dispatchRepoAlert(`Issue #${data.issue_number} Published`, `${issue.title}\n${data.issue_url || ""}`);
      toast(`Published issue #${data.issue_number}!`);
    } else {
      pushHistory(`Read-only suggestion generated for: ${issue.title}`);
      toast(data.message || "Opened read-only suggestion.");
    }
    renderIssues();
  } catch (err) {
    btn.disabled = false;
    btn.textContent = "Approve & Publish Issue";
    toast(err.message || "Could not publish issue.");
  }
}

function renderPrs() {
  if (state.prs.length === 0) {
    el.prsList.innerHTML = '<div class="empty">No open pull requests detected for this repository.</div>';
    return;
  }

  el.prsList.innerHTML = "";
  for (const pr of state.prs) {
    const card = document.createElement("div");
    card.className = "item-card";
    card.innerHTML = `
      <div class="item-head">
        <strong>#${pr.number} · ${escapeHtml(pr.title)}</strong>
        <a href="${escapeHtml(pr.html_url)}" target="_blank" rel="noopener noreferrer" class="chip">View on GitHub ↗</a>
      </div>
      <p class="muted small">by <strong>${escapeHtml(pr.author)}</strong> · ${escapeHtml(pr.head_ref)} → ${escapeHtml(pr.base_ref)}</p>
      <div class="item-actions">
        <button type="button" class="btn-secondary sm" data-review="${pr.number}">AI Review PR</button>
        <button type="button" class="btn-primary sm" data-act="merge" data-pr="${pr.number}">Approve &amp; Merge</button>
        <button type="button" class="btn-secondary sm" data-act="request_changes" data-pr="${pr.number}">Request Changes</button>
        <button type="button" class="btn-danger sm" data-act="reject" data-pr="${pr.number}">Reject</button>
      </div>
    `;

    card.querySelector("[data-review]").addEventListener("click", () => runPrReview(pr.number));
    card.querySelectorAll("[data-act]").forEach((btn) => {
      btn.addEventListener("click", () => runPrAction(btn.dataset.act, pr.number));
    });
    el.prsList.appendChild(card);
  }
}

async function fetchPrs() {
  const repoUrl = el.repoUrl.value.trim();
  if (!repoUrl) return;
  el.btnRefreshPrs.disabled = true;
  el.btnRefreshPrs.textContent = "Checking…";
  try {
    const res = await fetch(`/api/repo-prs?repo_url=${encodeURIComponent(repoUrl)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "PR check failed.");
    state.prs = Array.isArray(data.prs) ? data.prs : [];
    state.canWrite = Boolean(data.can_write);
    renderPrs();
    renderStats();
    if (state.prs.length > 0) {
      toast(`Detected ${state.prs.length} open PR(s) on ${data.repo}.`);
      dispatchRepoAlert(
        `${state.prs.length} Open PR(s) on ${data.repo}`,
        state.prs.slice(0, 3).map((p) => `#${p.number} ${p.title} (${p.html_url})`).join("\n")
      );
    }
  } catch (err) {
    toast(err.message || "Could not check PRs.");
  } finally {
    el.btnRefreshPrs.disabled = false;
    el.btnRefreshPrs.textContent = "Check PRs";
  }
}

async function runPrReview(prNumber) {
  el.prReviewBox.hidden = false;
  el.prReviewBox.innerHTML = `<p class="small">Analyzing PR #${prNumber}…</p>`;
  try {
    const res = await fetch("/api/repo-prs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "review", repo_url: el.repoUrl.value.trim(), pr_number: prNumber }),
    });
    const r = await res.json();
    if (!res.ok) throw new Error(r.error || "Review failed.");
    el.prReviewBox.innerHTML = `
      <div class="item-head">
        <strong>AI Review — PR #${r.pr_number}: ${escapeHtml(r.title)}</strong>
        <span class="sev ${r.recommendation === "approve_and_merge" ? "sev-low" : "sev-medium"}">${escapeHtml(r.recommendation.replace(/_/g, " "))}</span>
      </div>
      <p class="small">${escapeHtml(r.verdict)}</p>
      <p class="small"><strong>Merge conflicts:</strong> ${r.has_conflicts ? "Yes — resolve before merging" : "None detected"}</p>
      <div class="small"><strong>Checks:</strong><ul>${(r.resolves_issue || []).map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul></div>
      ${(r.potential_risks || []).length ? `<div class="small"><strong>Risks:</strong><ul>${r.potential_risks.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul></div>` : ""}
    `;
    pushHistory(`Reviewed PR #${r.pr_number} (${r.recommendation.replace(/_/g, " ")})`);
  } catch (err) {
    el.prReviewBox.innerHTML = `<p class="small">${escapeHtml(err.message || "Could not review PR.")}</p>`;
  }
}

async function runPrAction(action, prNumber) {
  const label = action.replace(/_/g, " ");
  if (!confirm(`Confirm "${label}" on PR #${prNumber}?`)) return;
  try {
    const res = await fetch("/api/repo-prs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        repo_url: el.repoUrl.value.trim(),
        pr_number: prNumber,
        approved: true,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Action failed.");
    toast(data.message || `PR #${prNumber} updated.`);
    pushHistory(`PR #${prNumber}: ${data.message || label}`);
    if (data.completed) fetchPrs();
  } catch (err) {
    toast(err.message || "PR action failed.");
  }
}

async function analyzeRepo(e) {
  e.preventDefault();
  const repoUrl = el.repoUrl.value.trim();
  const prompt = el.repoPrompt.value.trim();
  if (!repoUrl) return toast("Paste a public GitHub repo URL first.");

  el.btnAnalyze.disabled = true;
  el.btnAnalyze.textContent = "Scanning…";
  el.analysisMeta.textContent = "Analyzing…";
  try {
    const res = await fetch("/api/repo-analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repo_url: repoUrl, prompt }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Analysis failed.");

    state.currentRepoUrl = data.repo.htmlUrl;
    state.analysis = data;
    state.publishedIds = new Set();
    el.analysisMeta.textContent = `${data.repo.owner}/${data.repo.repo} · ${data.files_scanned.length} files · ${data.total_findings} signals → ${data.issues.length} issue(s)`;
    pushHistory(`Analyzed ${data.repo.owner}/${data.repo.repo} (${data.issues.length} grouped issue suggestions)`);
    renderIssues();
    renderStats();
    fetchPrs();
    toast(`Analysis complete — ${data.issues.length} issue suggestion(s) ready.`);
  } catch (err) {
    el.analysisMeta.textContent = "Analysis failed";
    toast(err.message || "Could not analyze repository.");
  } finally {
    el.btnAnalyze.disabled = false;
    el.btnAnalyze.textContent = "Analyze Repo";
  }
}

async function toggleVoicePrompt() {
  if (state.isRecording && state.recorder) {
    state.recorder.stop();
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.chunks = [];
    const mimeType = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "audio/mp4";
    const rec = new MediaRecorder(stream, { mimeType });
    state.recorder = rec;
    state.isRecording = true;
    el.btnVoice.classList.add("is-recording");
    el.voiceLabel.textContent = "Stop Recording";

    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) state.chunks.push(ev.data);
    };
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      state.isRecording = false;
      el.btnVoice.classList.remove("is-recording");
      el.voiceLabel.textContent = "Transcribing…";
      try {
        const blob = new Blob(state.chunks, { type: mimeType });
        const buf = await blob.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = "";
        bytes.forEach((b) => { bin += String.fromCharCode(b); });
        const res = await fetch("/api/voice-stt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ audio_base64: btoa(bin), mime_type: mimeType, language_hint: "en-IN" }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "STT failed.");
        if (data.transcript) {
          el.repoPrompt.value = el.repoPrompt.value
            ? `${el.repoPrompt.value} ${data.transcript}`
            : data.transcript;
          toast("Voice note transcribed!");
        }
      } catch (err) {
        toast(err.message || "Could not transcribe voice.");
      } finally {
        el.voiceLabel.textContent = "Hold / Click to Speak";
      }
    };
    rec.start();
  } catch {
    toast("Microphone permission denied.");
  }
}

function init() {
  let theme = "light";
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") theme = saved;
  } catch {}
  applyTheme(theme);
  loadHistory();
  loadAlerts();
  renderHistory();
  renderAlertsUi();
  renderStats();

  el.themeToggle.addEventListener("click", () => {
    applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  });
  el.btnAlertsToggle.addEventListener("click", () => {
    el.alertsPanel.hidden = !el.alertsPanel.hidden;
  });
  el.btnAlertsClose.addEventListener("click", () => {
    el.alertsPanel.hidden = true;
  });
  el.btnTgLink.addEventListener("click", startTelegramLink);
  el.btnTgVerify.addEventListener("click", verifyTelegramLink);
  el.btnDcSave.addEventListener("click", saveAndTestDiscord);
  el.btnRunDemo.addEventListener("click", runQuickDemo);
  el.btnHeroDemo.addEventListener("click", runQuickDemo);
  el.form.addEventListener("submit", analyzeRepo);
  el.btnVoice.addEventListener("click", toggleVoicePrompt);
  el.btnFillDemo.addEventListener("click", () => {
    el.repoUrl.value = "https://github.com/demo-dal-bot/demo-shop-victim";
  });
  el.btnRefreshPrs.addEventListener("click", fetchPrs);
  el.btnClearHistory.addEventListener("click", () => {
    state.history = [];
    saveHistory();
    renderHistory();
    renderStats();
  });

  if (new URLSearchParams(window.location.search).get("demo") === "1") {
    runQuickDemo();
  }
}

init();
