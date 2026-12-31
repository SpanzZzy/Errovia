/**
 * Repo Reviewer (Demo-Dull-Bot) & Alerts Module
 * Mounted cleanly inside #ws-pane-reviewer in public/index.html.
 */

import { bytesToBase64, startWavRecorder } from "./wav-recorder.js";

const HISTORY_KEY = "demodullbot_history_v1";
const ALERTS_KEY = "demodullbot_alerts_v1";

export function initReviewer({ notify, onStateChange }) {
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
    btnAlertsToggle: document.getElementById("btn-alerts-toggle"),
    btnAlertsClose: document.getElementById("btn-alerts-close"),
    alertsPanel: document.getElementById("alerts-panel"),
    btnTgLink: document.getElementById("btn-tg-link"),
    btnTgVerify: document.getElementById("btn-tg-verify"),
    btnTgTest: document.getElementById("btn-tg-test"),
    tgStatus: document.getElementById("tg-status"),
    tgMsg: document.getElementById("tg-msg"),
    dcWebhook: document.getElementById("dc-webhook"),
    btnDcSave: document.getElementById("btn-dc-save"),
    dcStatus: document.getElementById("dc-status"),
    dcMsg: document.getElementById("dc-msg"),

    form: document.getElementById("rv-analyze-form"),
    repoUrl: document.getElementById("rv-repo-url"),
    repoPrompt: document.getElementById("rv-repo-prompt"),
    btnAnalyze: document.getElementById("btn-rv-analyze"),
    btnDemo: document.getElementById("btn-rv-demo"),
    btnVoice: document.getElementById("btn-rv-voice"),
    voiceLabel: document.getElementById("rv-voice-label"),

    statRepos: document.getElementById("rv-stat-repos"),
    statIssues: document.getElementById("rv-stat-issues"),
    statPrs: document.getElementById("rv-stat-prs"),
    statMode: document.getElementById("rv-stat-mode"),
    analysisMeta: document.getElementById("rv-analysis-meta"),
    issuesList: document.getElementById("rv-issues-list"),
    btnRefreshPrs: document.getElementById("btn-rv-refresh-prs"),
    prsList: document.getElementById("rv-prs-list"),
    reviewBox: document.getElementById("rv-review-box"),
    historyList: document.getElementById("rv-history-list"),
    btnClearHistory: document.getElementById("btn-rv-clear-history"),
  };

  if (!el.form) return { runDemo: () => {} };

  const toast = (msg, variant = "info") => notify?.(msg, variant, 3200);
  const escapeHtml = (str = "") =>
    String(str).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

  const saveHistory = () => {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history.slice(0, 12))); } catch {}
    onStateChange?.();
  };
  const saveReviewerState = () => {
    onStateChange?.();
  };
  const loadHistory = () => {
    try {
      const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
      if (Array.isArray(raw)) state.history = raw;
    } catch {}
  };
  const saveAlerts = () => {
    try { localStorage.setItem(ALERTS_KEY, JSON.stringify(state.alerts)); } catch {}
    onStateChange?.();
  };
  const loadAlerts = () => {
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
  };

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
      ? (state.analysis.mode === "write_enabled" ? "Write" : "Read-Only")
      : "Ready";
  }

  function renderHistory() {
    if (state.history.length === 0) {
      el.historyList.innerHTML = '<p class="rv-sub">Your submitted repos, alerts, and review events appear here.</p>';
      return;
    }
    el.historyList.innerHTML = "";
    state.history.forEach((h, idx) => {
      const row = document.createElement("div");
      row.className = "rv-item";
      row.innerHTML = `<div class="rv-item-head"><span class="rv-sub" style="color:var(--ink)">${escapeHtml(h.text)}</span><div style="display:inline-flex;gap:8px;align-items:center"><span class="rv-sub">${escapeHtml(h.at)}</span><button type="button" class="text-btn text-danger" data-del-h="${idx}">Delete</button></div></div>`;
      row.querySelector("[data-del-h]").addEventListener("click", () => {
        state.history.splice(idx, 1);
        saveHistory();
        renderHistory();
        renderStats();
      });
      el.historyList.appendChild(row);
    });
  }

  function renderAlertsUi() {
    if (state.alerts.telegramChatId) {
      el.tgStatus.textContent = `Linked: ${state.alerts.telegramLabel || "Telegram"}`;
      el.btnTgVerify.hidden = true;
      if (el.btnTgTest) el.btnTgTest.hidden = false;
    } else if (state.alerts.telegramToken) {
      el.tgStatus.textContent = "Tap Start in Telegram";
      el.btnTgVerify.hidden = false;
      if (el.btnTgTest) el.btnTgTest.hidden = true;
    } else {
      el.tgStatus.textContent = "Simplest · 1 click";
      el.btnTgVerify.hidden = true;
      if (el.btnTgTest) el.btnTgTest.hidden = true;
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
      el.tgMsg.textContent = `Opened @${data.bot_username} — tap Start, then click Verify Linked.`;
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
        state.alerts.telegramLabel = data.chat_label || "Telegram";
        saveAlerts();
        renderAlertsUi();
        el.tgMsg.textContent = `Linked to ${state.alerts.telegramLabel}!`;
        toast("Telegram alerts linked!", "success");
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

  async function sendTestTelegramAlert() {
    if (!el.btnTgTest) return;
    el.btnTgTest.disabled = true;
    el.tgMsg.textContent = "Sending test ping to Telegram…";
    try {
      const res = await fetch("/api/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "test_telegram",
          telegram_token: state.alerts.telegramToken,
          telegram_chat_id: state.alerts.telegramChatId,
          repo_url: el.repoUrl.value.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Telegram test alert failed.");
      el.tgMsg.textContent = "Test alert sent to Telegram!";
      toast("Telegram test alert sent!", "success");
    } catch (err) {
      el.tgMsg.textContent = err.message || "Could not send Telegram test alert.";
    } finally {
      el.btnTgTest.disabled = false;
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
        body: JSON.stringify({ action: "test_discord", webhook_url: url, repo_url: el.repoUrl.value.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Discord test failed.");
      state.alerts.discordWebhook = url;
      saveAlerts();
      renderAlertsUi();
      el.dcMsg.textContent = "Saved & test message sent!";
      toast("Discord alerts connected!", "success");
      pushHistory("Linked Discord webhook alerts");
    } catch (err) {
      el.dcMsg.textContent = err.message || "Invalid Discord webhook.";
    } finally {
      el.btnDcSave.disabled = false;
    }
  }

  function renderIssues() {
    const issues = state.analysis?.issues || [];
    if (issues.length === 0) {
      el.issuesList.innerHTML = '<p class="rv-sub">Click <strong>Run Demo</strong> or analyze a public repo URL above to get grouped suggestions.</p>';
      return;
    }
    const canWrite = state.analysis.mode === "write_enabled";
    const nextIndex = issues.findIndex((i) => !state.publishedIds.has(i.id));
    el.issuesList.innerHTML = "";

    issues.forEach((issue, idx) => {
      const isDone = state.publishedIds.has(issue.id);
      const isUnlocked = idx === nextIndex;
      const card = document.createElement("div");
      card.className = "rv-item panel-reveal";
      card.innerHTML = `
        <div class="rv-item-head">
          <strong>${idx + 1}. ${escapeHtml(issue.title)}</strong>
          <span class="rv-sev rv-sev-${escapeHtml(issue.severity)}">${escapeHtml(issue.severity)}</span>
        </div>
        <p class="rv-sub">${escapeHtml(issue.summary)}</p>
        <p class="rv-sub"><strong>Suggested fix:</strong> ${escapeHtml(issue.suggested_fix)}</p>
        <div class="rv-file-pills">${(issue.files || []).map((f) => `<span class="rv-file-pill">${escapeHtml(f)}</span>`).join("")}</div>
        <div class="row-actions"></div>
      `;
      const actions = card.querySelector(".row-actions");
      if (isDone) {
        actions.innerHTML = '<span class="rv-sev rv-sev-low">Published / Reviewed</span>';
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
        link.textContent = "Open Pre-filled Issue ↗";
        actions.appendChild(link);

        const markBtn = document.createElement("button");
        markBtn.type = "button";
        markBtn.className = "chip-btn";
        markBtn.textContent = "Mark Reviewed";
        markBtn.addEventListener("click", () => {
          state.publishedIds.add(issue.id);
          renderIssues();
        });
        actions.appendChild(markBtn);
      }

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "text-btn text-danger";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", () => {
        state.analysis.issues = state.analysis.issues.filter((item) => item.id !== issue.id);
        state.publishedIds.delete(issue.id);
        renderIssues();
        renderStats();
        saveReviewerState();
        toast("Issue removed.", "info");
      });
      actions.appendChild(delBtn);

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
        toast(`Published issue #${data.issue_number}!`, "success");
      } else {
        pushHistory(`Read-only suggestion generated: ${issue.title}`);
        toast(data.message || "Opened read-only suggestion.");
      }
      renderIssues();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = "Approve & Publish Issue";
      toast(err.message || "Could not publish issue.", "error");
    }
  }

  function renderPrs() {
    if (state.prs.length === 0) {
      el.prsList.innerHTML = '<p class="rv-sub">No open pull requests detected for this repository.</p>';
      return;
    }
    el.prsList.innerHTML = "";
    for (const pr of state.prs) {
      const card = document.createElement("div");
      card.className = "rv-item panel-reveal";
      card.innerHTML = `
        <div class="rv-item-head">
          <strong>#${pr.number} · ${escapeHtml(pr.title)}</strong>
          <a href="${escapeHtml(pr.html_url)}" target="_blank" rel="noopener noreferrer" class="chip-btn">GitHub ↗</a>
        </div>
        <p class="rv-sub">by <strong>${escapeHtml(pr.author)}</strong> · ${escapeHtml(pr.head_ref)} → ${escapeHtml(pr.base_ref)}</p>
        <div class="row-actions">
          <button type="button" class="btn-secondary sm" data-review="${pr.number}">AI Review</button>
          <button type="button" class="btn-primary sm" data-act="merge">Approve &amp; Merge</button>
          <button type="button" class="btn-secondary sm" data-act="request_changes">Request Changes</button>
          <button type="button" class="chip-btn" data-act="reject">Reject</button>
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
        toast(`Detected ${state.prs.length} open PR(s) on ${data.repo}.`, "info");
        dispatchRepoAlert(
          `${state.prs.length} Open PR(s) on ${data.repo}`,
          state.prs.slice(0, 3).map((p) => `#${p.number} ${p.title} (${p.html_url})`).join("\n")
        );
      }
    } catch (err) {
      toast(err.message || "Could not check PRs.", "error");
    } finally {
      el.btnRefreshPrs.disabled = false;
      el.btnRefreshPrs.textContent = "Check PRs";
    }
  }

  async function runPrReview(prNumber) {
    el.reviewBox.hidden = false;
    el.reviewBox.innerHTML = `<p class="rv-sub">Analyzing PR #${prNumber}…</p>`;
    try {
      const res = await fetch("/api/repo-prs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "review", repo_url: el.repoUrl.value.trim(), pr_number: prNumber }),
      });
      const r = await res.json();
      if (!res.ok) throw new Error(r.error || "Review failed.");
      el.reviewBox.innerHTML = `
        <div class="rv-item-head">
          <strong>AI Review — PR #${r.pr_number}: ${escapeHtml(r.title)}</strong>
          <span class="rv-sev ${r.recommendation === "approve_and_merge" ? "rv-sev-low" : "rv-sev-medium"}">${escapeHtml(r.recommendation.replace(/_/g, " "))}</span>
        </div>
        <p>${escapeHtml(r.verdict)}</p>
        <p><strong>Merge conflicts:</strong> ${r.has_conflicts ? "Yes — resolve before merging" : "None detected"}</p>
        <div><strong>Checks:</strong><ul>${(r.resolves_issue || []).map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul></div>
        ${(r.potential_risks || []).length ? `<div><strong>Risks:</strong><ul>${r.potential_risks.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul></div>` : ""}
      `;
      pushHistory(`Reviewed PR #${r.pr_number} (${r.recommendation.replace(/_/g, " ")})`);
    } catch (err) {
      el.reviewBox.innerHTML = `<p class="rv-sub">${escapeHtml(err.message || "Could not review PR.")}</p>`;
    }
  }

  async function runPrAction(action, prNumber) {
    if (!confirm(`Confirm "${action.replace(/_/g, " ")}" on PR #${prNumber}?`)) return;
    try {
      const res = await fetch("/api/repo-prs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, repo_url: el.repoUrl.value.trim(), pr_number: prNumber, approved: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Action failed.");
      toast(data.message || `PR #${prNumber} updated.`, "success");
      pushHistory(`PR #${prNumber}: ${data.message || action}`);
      if (data.completed) fetchPrs();
    } catch (err) {
      toast(err.message || "PR action failed.", "error");
    }
  }

  async function analyzeRepo(e) {
    e?.preventDefault?.();
    const repoUrl = el.repoUrl.value.trim();
    const prompt = el.repoPrompt.value.trim();
    if (!repoUrl) return toast("Paste a public GitHub repo URL first.", "error");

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
      el.analysisMeta.textContent = `${data.repo.owner}/${data.repo.repo} · ${data.files_scanned.length} files · ${data.issues.length} issue(s)`;
      pushHistory(`Analyzed ${data.repo.owner}/${data.repo.repo} (${data.issues.length} suggestions)`);
      renderIssues();
      renderStats();
      saveReviewerState();
      fetchPrs();
      toast(`Analysis complete — ${data.issues.length} suggestion(s) ready!`, "success");
    } catch (err) {
      el.analysisMeta.textContent = "Analysis failed";
      toast(err.message || "Could not analyze repository.", "error");
    } finally {
      el.btnAnalyze.disabled = false;
      el.btnAnalyze.textContent = "Analyze Repo";
    }
  }

  let liveSpeechRec = null;
  let activeWavRec = null;
  let activeSpeechCleanup = null;

  async function toggleVoicePrompt() {
    if (state.isRecording) {
      state.isRecording = false;
      try { liveSpeechRec?.stop(); } catch {}
      const captured = activeWavRec?.stop();
      activeWavRec = null;
      const finish = activeSpeechCleanup;
      activeSpeechCleanup = null;
      if (finish) await finish(captured);
      return;
    }

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    const basePrompt = el.repoPrompt.value.trim();
    let liveTranscript = "";

    // 1. Start live browser SpeechRecognition when available (Brave disables Google's cloud endpoint, so Gnani WAV handles Brave natively)
    if (SpeechRec) {
      try {
        liveSpeechRec = new SpeechRec();
        liveSpeechRec.continuous = true;
        liveSpeechRec.interimResults = true;
        liveSpeechRec.lang = "en-IN";
        liveSpeechRec.onresult = (event) => {
          let combined = "";
          for (let i = 0; i < event.results.length; i += 1) {
            combined += event.results[i][0].transcript;
          }
          liveTranscript = combined.trim();
          if (liveTranscript) {
            el.repoPrompt.value = basePrompt ? `${basePrompt} ${liveTranscript}` : liveTranscript;
          }
        };
        liveSpeechRec.onerror = () => {};
        liveSpeechRec.start();
      } catch {
        liveSpeechRec = null;
      }
    }

    // 2. Record clean 16 kHz mono PCM WAV — natively supported by Gnani Prisma v3.0 across all browsers
    try {
      activeWavRec = await startWavRecorder();
      state.isRecording = true;
      el.btnVoice.classList.add("is-recording");
      el.voiceLabel.textContent = "Listening… Tap to Stop";

      activeSpeechCleanup = async (captured) => {
        el.btnVoice.classList.remove("is-recording");
        el.voiceLabel.textContent = "Transcribing…";
        try {
          const blob = captured?.blob;
          if (!blob || blob.size < 800 || (captured?.durationMs || 0) < 250) {
            if (liveTranscript) {
              toast("Transcribed via browser speech!", "success");
            } else {
              toast("No speech detected — tap Speak Prompt and talk a bit longer.", "info");
            }
            return;
          }
          const b64 = bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
          const res = await fetch("/api/voice-stt", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              audio_base64: b64,
              mime_type: "audio/wav",
              language_hint: "indic-auto",
              keyterms: false,
            }),
          });
          const data = await res.json().catch(() => ({}));
          const gnaniText =
            res.ok && data.provider_used === "gnani-prisma-v3.0"
              ? String(data.transcript || "").trim()
              : "";

          if (gnaniText) {
            el.repoPrompt.value = basePrompt ? `${basePrompt} ${gnaniText}` : gnaniText;
            toast("Transcribed with Gnani Prisma v3.0!", "success");
          } else if (liveTranscript) {
            el.repoPrompt.value = basePrompt ? `${basePrompt} ${liveTranscript}` : liveTranscript;
            toast("Transcribed via browser speech!", "success");
          } else {
            const friendly =
              res.status === 429
                ? "Voice service is busy (1 req/sec). Wait a second and try again."
                : res.status === 415
                  ? "Audio format error — please hard refresh the page."
                  : res.status === 503
                    ? "Voice server key is not configured on this environment."
                    : data.error || "Could not hear clear speech. Move closer to your mic or try typing.";
            toast(friendly, "error");
          }
        } catch (err) {
          if (liveTranscript) {
            el.repoPrompt.value = basePrompt ? `${basePrompt} ${liveTranscript}` : liveTranscript;
            toast("Transcribed via browser speech!", "success");
          } else {
            toast(err.message || "Could not transcribe voice.", "error");
          }
        } finally {
          el.voiceLabel.textContent = "Speak Prompt";
        }
      };
    } catch {
      try { liveSpeechRec?.stop(); } catch {}
      state.isRecording = false;
      activeWavRec = null;
      activeSpeechCleanup = null;
      el.btnVoice.classList.remove("is-recording");
      el.voiceLabel.textContent = "Speak Prompt";
      toast("Microphone permission denied.", "error");
    }
  }

  function runDemo() {
    el.repoUrl.value = "https://github.com/demo-dal-bot/demo-shop-victim";
    el.repoPrompt.value = "Check checkout bugs, XSS issues, and validation gaps.";
    analyzeRepo();
  }

  loadHistory();
  loadAlerts();
  renderHistory();
  renderAlertsUi();
  renderStats();

  el.btnAlertsToggle?.addEventListener("click", () => {
    const open = el.alertsPanel.hidden;
    el.alertsPanel.hidden = !open;
    el.btnAlertsToggle.setAttribute("aria-expanded", String(open));
  });
  el.btnAlertsClose?.addEventListener("click", () => {
    el.alertsPanel.hidden = true;
    el.btnAlertsToggle?.setAttribute("aria-expanded", "false");
  });
  el.btnTgLink?.addEventListener("click", startTelegramLink);
  el.btnTgVerify?.addEventListener("click", verifyTelegramLink);
  el.btnTgTest?.addEventListener("click", sendTestTelegramAlert);
  el.btnDcSave?.addEventListener("click", saveAndTestDiscord);
  el.form.addEventListener("submit", analyzeRepo);
  el.btnDemo?.addEventListener("click", runDemo);
  el.btnVoice?.addEventListener("click", toggleVoicePrompt);
  el.btnRefreshPrs?.addEventListener("click", fetchPrs);
  el.btnClearHistory?.addEventListener("click", () => {
    state.history = [];
    saveHistory();
    renderHistory();
    renderStats();
  });

  return {
    runDemo,
    exportState: () => ({
      currentRepoUrl: state.currentRepoUrl,
      analysis: state.analysis,
      publishedIds: Array.from(state.publishedIds),
      history: state.history,
      alerts: {
        telegramChatId: state.alerts.telegramChatId,
        telegramLabel: state.alerts.telegramLabel,
        discordWebhook: state.alerts.discordWebhook,
      },
    }),
    importState: (incoming) => {
      if (!incoming || typeof incoming !== "object") return;
      if (incoming.currentRepoUrl) {
        state.currentRepoUrl = String(incoming.currentRepoUrl);
        el.repoUrl.value = state.currentRepoUrl;
      }
      if (incoming.analysis) state.analysis = incoming.analysis;
      if (Array.isArray(incoming.publishedIds)) state.publishedIds = new Set(incoming.publishedIds);
      if (Array.isArray(incoming.history)) {
        state.history = incoming.history;
        saveHistory();
      }
      if (incoming.alerts && typeof incoming.alerts === "object") {
        state.alerts = { ...state.alerts, ...incoming.alerts };
        try { localStorage.setItem(ALERTS_KEY, JSON.stringify(state.alerts)); } catch {}
      }
      renderIssues();
      renderHistory();
      renderAlertsUi();
      renderStats();
    },
  };
}
