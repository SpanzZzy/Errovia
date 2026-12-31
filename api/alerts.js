/**
 * GET/POST /api/alerts — Repo Alert Linking & Dispatch (Telegram + Discord)
 *
 * Telegram (Simpler 1-click flow):
 *   1. UI calls POST { action: "telegram_init", repo_url } -> gets https://t.me/<bot>?start=<token>
 *   2. User clicks button -> opens Telegram -> taps "Start"
 *   3. Either Telegram webhook POSTs { message: { text: "/start <token>", chat } } directly to /api/alerts,
 *      OR UI calls POST { action: "telegram_verify", link_token, repo_url } (checks webhook cache + getUpdates).
 *
 * Discord (Webhook URL flow):
 *   - User pastes https://discord.com/api/webhooks/...
 *   - Server strictly validates Discord webhook origin (SSRF protection) and sends alerts.
 *
 * Security: TELEGRAM_BOT_TOKEN and TELEGRAM_BOT_USERNAME stay strictly in process.env.
 */

import crypto from "node:crypto";
import { readJsonBody, setCorsHeaders } from "./_lib/repo-bot.js";

const DISCORD_WEBHOOK_RE = /^https:\/\/(ptb\.|canary\.)?discord(app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9._-]+$/;

// Best-effort in-memory store across warm serverless requests
function getLinkStore() {
  if (!globalThis.__erroviaAlertLinks) {
    globalThis.__erroviaAlertLinks = new Map();
  }
  return globalThis.__erroviaAlertLinks;
}

function getBotToken() {
  return String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
}

function getBotUsername() {
  return String(process.env.TELEGRAM_BOT_USERNAME || "")
    .trim()
    .replace(/^@/, "");
}

function getTelegramChatLabel(chat = {}) {
  return chat.title || chat.username || [chat.first_name, chat.last_name].filter(Boolean).join(" ") || "Telegram chat";
}

function isValidDiscordWebhook(url = "") {
  return DISCORD_WEBHOOK_RE.test(String(url || "").trim());
}

async function sendTelegramMessage(chatId, text) {
  const token = getBotToken();
  if (!token || !chatId) return { ok: false, error: "Telegram bot token or chat_id missing." };
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: String(text || "").slice(0, 3500),
      disable_web_page_preview: false
    })
  });
  const data = await res.json().catch(() => ({}));
  return { ok: Boolean(res.ok && data.ok), error: data.description || (res.ok ? null : `HTTP ${res.status}`) };
}

async function sendDiscordWebhook(webhookUrl, title, description) {
  if (!isValidDiscordWebhook(webhookUrl)) {
    return { ok: false, error: "Invalid Discord webhook URL. Must start with https://discord.com/api/webhooks/..." };
  }
  const res = await fetch(String(webhookUrl).trim(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: "Errovia Alerts",
      embeds: [
        {
          title: String(title || "Errovia Alert").slice(0, 200),
          description: String(description || "").slice(0, 2000),
          color: 0x4f7cac
        }
      ]
    })
  });
  return { ok: res.ok, error: res.ok ? null : `Discord returned HTTP ${res.status}` };
}

async function resolveBotUsername() {
  const configured = getBotUsername();
  if (configured) return configured;
  const token = getBotToken();
  if (!token) return "";
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getMe`);
    const data = await res.json().catch(() => ({}));
    return data?.result?.username ? String(data.result.username) : "";
  } catch {
    return "";
  }
}

export default async function handler(req, res) {
  setCorsHeaders(res, "GET, POST, OPTIONS");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method === "GET") {
    const botUsername = await resolveBotUsername();
    const token = String(req.query?.link_token || "").trim();
    const stored = token ? getLinkStore().get(token) : null;
    return res.status(200).json({
      telegram_configured: Boolean(getBotToken() && botUsername),
      discord_configured: Boolean(String(process.env.TEAM_WEBHOOK_URL || "").trim()),
      bot_username: botUsername || null,
      linked: Boolean(stored?.chat_id),
      chat_id: stored?.chat_id || null,
      chat_label: stored?.chat_label || null
    });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Use GET or POST." });
  }

  try {
    const body = await readJsonBody(req);
    const store = getLinkStore();

    // 1. Incoming Telegram Bot API webhook update (user tapped "Start" in Telegram)
    if (body?.message?.chat?.id && typeof body.message?.text === "string") {
      const text = body.message.text.trim();
      const match = text.match(/^\/start\s+([A-Za-z0-9_-]{4,64})/);
      if (match) {
        const linkToken = match[1];
        const chatId = String(body.message.chat.id);
        const chatLabel = getTelegramChatLabel(body.message.chat);
        const prev = store.get(linkToken) || {};
        store.set(linkToken, {
          ...prev,
          token: linkToken,
          chat_id: chatId,
          chat_label: chatLabel,
          linked_at: new Date().toISOString()
        });
        await sendTelegramMessage(
          chatId,
          `✅ Linked to Errovia / Demo-Dull-Bot${prev.repo_url ? ` for ${prev.repo_url}` : ""}.\nYou'll get notified here when issues or pull requests arrive.`
        );
      }
      return res.status(200).json({ ok: true });
    }

    const action = String(body.action || "").trim();
    const repoUrl = String(body.repo_url || "").trim();

    // 2. Generate a 1-click Telegram deep link (https://t.me/<bot>?start=<token>)
    if (action === "telegram_init") {
      const botUsername = await resolveBotUsername();
      if (!botUsername || !getBotToken()) {
        return res.status(200).json({
          configured: false,
          bot_username: botUsername || null,
          error: "Telegram bot is not configured on the server yet. Add TELEGRAM_BOT_TOKEN (and optional TELEGRAM_BOT_USERNAME) in Vercel env vars."
        });
      }
      const linkToken = `ev_${crypto.randomBytes(6).toString("hex")}`;
      store.set(linkToken, { token: linkToken, repo_url: repoUrl, chat_id: null, chat_label: null });
      return res.status(200).json({
        configured: true,
        bot_username: botUsername,
        link_token: linkToken,
        deep_link: `https://t.me/${botUsername}?start=${linkToken}`
      });
    }

    // 3. Verify Telegram link (checks webhook cache + falls back to getUpdates)
    if (action === "telegram_verify") {
      const linkToken = String(body.link_token || "").trim();
      if (!linkToken) return res.status(400).json({ error: "link_token is required." });

      let entry = store.get(linkToken);
      if (entry?.chat_id) {
        return res.status(200).json({
          linked: true,
          chat_id: entry.chat_id,
          chat_label: entry.chat_label
        });
      }

      const token = getBotToken();
      if (token) {
        const upRes = await fetch(`https://api.telegram.org/bot${token}/getUpdates?limit=50`);
        const upData = await upRes.json().catch(() => ({}));
        const results = Array.isArray(upData?.result) ? upData.result : [];
        for (const update of results.reverse()) {
          const msg = update?.message || update?.channel_post;
          const txt = String(msg?.text || "").trim();
          if (txt === `/start ${linkToken}` && msg?.chat?.id) {
            const chatId = String(msg.chat.id);
            const chatLabel = getTelegramChatLabel(msg.chat);
            entry = { token: linkToken, repo_url: repoUrl, chat_id: chatId, chat_label: chatLabel, linked_at: new Date().toISOString() };
            store.set(linkToken, entry);
            await sendTelegramMessage(
              chatId,
              `✅ Linked to Errovia / Demo-Dull-Bot${repoUrl ? ` for ${repoUrl}` : ""}. You'll receive repo alerts here!`
            );
            return res.status(200).json({ linked: true, chat_id: chatId, chat_label: chatLabel });
          }
        }
      }

      return res.status(200).json({
        linked: false,
        message: "Not linked yet. Open the Telegram bot, tap Start, then click Verify again."
      });
    }

    // 4. Test & validate Discord webhook URL
    if (action === "test_discord") {
      const webhookUrl = String(body.webhook_url || "").trim();
      if (!isValidDiscordWebhook(webhookUrl)) {
        return res.status(400).json({
          error: "Invalid Discord webhook URL. Expected https://discord.com/api/webhooks/..."
        });
      }
      const sent = await sendDiscordWebhook(
        webhookUrl,
        "Errovia Alerts Connected",
        repoUrl
          ? `This channel will now receive alerts for **${repoUrl}**.`
          : "This Discord channel is now linked to Errovia / Demo-Dull-Bot."
      );
      if (!sent.ok) {
        return res.status(502).json({ error: sent.error || "Could not send Discord test alert." });
      }
      return res.status(200).json({ ok: true, message: "Test alert sent to Discord!" });
    }

    // 4b. Test & validate linked Telegram chat
    if (action === "test_telegram") {
      if (!getBotToken()) {
        return res.status(503).json({ error: "TELEGRAM_BOT_TOKEN is not configured." });
      }
      const linkToken = String(body.telegram_token || "").trim();
      const explicitChatId = String(body.telegram_chat_id || "").trim();
      const storedChatId = linkToken ? store.get(linkToken)?.chat_id : null;
      const chatId = explicitChatId || storedChatId || String(process.env.TELEGRAM_CHAT_ID || "").trim();

      if (!chatId) {
        return res.status(400).json({
          error: "No linked Telegram chat found. Link @erroviabot first or provide telegram_chat_id."
        });
      }

      const sent = await sendTelegramMessage(
        chatId,
        repoUrl
          ? `Errovia Alerts Connected\n\nThis chat will now receive alerts for ${repoUrl}.`
          : "Errovia Alerts Connected\n\nThis Telegram chat is now linked to Errovia."
      );
      if (!sent.ok) {
        return res.status(502).json({ error: sent.error || "Could not send Telegram test alert." });
      }
      return res.status(200).json({ ok: true, message: "Test alert sent to Telegram!" });
    }

    // 5. Dispatch alert to linked Telegram and/or Discord
    if (action === "send") {
      const eventTitle = String(body.event_title || "Errovia Event").trim();
      const eventBody = String(body.event_body || "").trim();
      const discordUrl = String(body.discord_webhook_url || "").trim();
      const linkToken = String(body.telegram_token || "").trim();
      const explicitChatId = String(body.telegram_chat_id || "").trim();
      const storedChatId = linkToken ? store.get(linkToken)?.chat_id : null;
      const chatId = explicitChatId || storedChatId || String(process.env.TELEGRAM_CHAT_ID || "").trim();

      const results = {};
      if (discordUrl) {
        results.discord = await sendDiscordWebhook(discordUrl, eventTitle, eventBody);
      }
      if (chatId && getBotToken()) {
        results.telegram = await sendTelegramMessage(chatId, `${eventTitle}\n\n${eventBody}`);
      }
      return res.status(200).json({ ok: true, results });
    }

    return res.status(400).json({ error: "Unsupported alert action." });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Alert handler failed." });
  }
}
