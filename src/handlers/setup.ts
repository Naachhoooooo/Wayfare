// Wayfare v3.6 — Built-In Swiss Minimalist Webhook Setup Console (/setup)
// Zero external dependencies, strict CSP with per-request nonce, constant-time secret verification,
// and safe textContent-only browser updates.

import { syncTelegramCommandMenu } from "../config/commands";
import { getOwnerId, isSameOriginRequest, verifySecretValue } from "../services/security";
import { TelegramClient } from "../services/telegram";
import { Env } from "../types/env";
import { escapeHTML } from "../ui/html";

const ALLOWED_UPDATES = ["message", "callback_query", "my_chat_member"];

interface SetupPayload {
  action?: unknown;
  secret?: unknown;
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function buildExpectedWebhookUrl(requestUrl: string): string {
  const url = new URL(requestUrl);
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url.toString();
}

export async function handleSetupRequest(request: Request, env: Env): Promise<Response> {
  if (request.method === "GET") {
    return renderSetupPageResponse(request, env);
  }

  if (request.method !== "POST") {
    return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  }

  if (!isSameOriginRequest(request)) {
    return jsonResponse({ ok: false, error: "Cross-origin requests are not permitted." }, 403);
  }

  let payload: SetupPayload;
  try {
    payload = (await request.json()) as SetupPayload;
  } catch {
    return jsonResponse({ ok: false, error: "Invalid JSON request body." }, 400);
  }

  const action = payload.action === "status" ? "status" : payload.action === "register" ? "register" : null;
  const secret = typeof payload.secret === "string" ? payload.secret : "";
  if (!action) {
    return jsonResponse({ ok: false, error: "Unsupported action." }, 400);
  }

  if (!env.TELEGRAM_WEBHOOK_SECRET?.trim()) {
    return jsonResponse(
      { ok: false, error: "TELEGRAM_WEBHOOK_SECRET is not configured in Worker secrets yet." },
      500
    );
  }

  if (!(await verifySecretValue(secret, env))) {
    return jsonResponse({ ok: false, error: "Invalid TELEGRAM_WEBHOOK_SECRET." }, 401);
  }

  const botToken = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) {
    return jsonResponse(
      { ok: false, error: "TELEGRAM_BOT_TOKEN is not configured in Worker secrets yet." },
      500
    );
  }

  const tg = new TelegramClient(botToken);
  const expectedUrl = buildExpectedWebhookUrl(request.url);

  if (action === "status") {
    const [meRes, infoRes] = await Promise.all([tg.getMe(), tg.getWebhookInfo()]);
    if (!meRes.ok || !infoRes.ok) {
      return jsonResponse(
        {
          ok: false,
          error:
            meRes.description ||
            infoRes.description ||
            "Telegram API rejected the request. Check TELEGRAM_BOT_TOKEN.",
        },
        502
      );
    }

    const currentUrl = infoRes.result?.url || "";
    return jsonResponse({
      ok: true,
      action: "status",
      botUsername: meRes.result?.username || null,
      webhookUrl: currentUrl,
      expectedUrl,
      matchesOrigin: currentUrl === expectedUrl,
      pendingUpdates: infoRes.result?.pending_update_count ?? 0,
      lastErrorMessage: infoRes.result?.last_error_message || null,
    });
  }

  // Register webhook + sync native Telegram slash-command menus
  if (!expectedUrl.startsWith("https://")) {
    return jsonResponse(
      {
        ok: false,
        error: "Telegram requires an HTTPS webhook URL. Open /setup on your deployed *.workers.dev URL.",
      },
      400
    );
  }

  const setRes = await tg.setWebhook({
    url: expectedUrl,
    secret_token: env.TELEGRAM_WEBHOOK_SECRET.trim(),
    allowed_updates: ALLOWED_UPDATES,
  });

  if (!setRes.ok) {
    return jsonResponse(
      {
        ok: false,
        error: setRes.description || "Telegram setWebhook failed. Verify TELEGRAM_BOT_TOKEN.",
      },
      502
    );
  }

  const [meRes, infoRes, commandsSynced] = await Promise.all([
    tg.getMe(),
    tg.getWebhookInfo(),
    syncTelegramCommandMenu(tg).catch(() => false),
  ]);

  const currentUrl = infoRes.result?.url || expectedUrl;
  return jsonResponse({
    ok: true,
    action: "register",
    botUsername: meRes.result?.username || null,
    webhookUrl: currentUrl,
    expectedUrl,
    matchesOrigin: currentUrl === expectedUrl,
    pendingUpdates: infoRes.result?.pending_update_count ?? 0,
    commandsSynced,
    lastErrorMessage: infoRes.result?.last_error_message || null,
  });
}

function renderSetupPageResponse(request: Request, env: Env): Response {
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const expectedUrl = buildExpectedWebhookUrl(request.url);

  const checks = [
    { label: "Bot Token", ok: Boolean(env.TELEGRAM_BOT_TOKEN?.trim()) },
    { label: "Webhook Secret", ok: Boolean(env.TELEGRAM_WEBHOOK_SECRET?.trim()) },
    { label: "Event Manager ID", ok: getOwnerId(env) !== null },
    { label: "D1 Database", ok: Boolean(env.DB) },
  ];
  const allReady = checks.every((c) => c.ok);

  const rowsHtml = checks
    .map(
      (c) => `<tr>
        <td>${escapeHTML(c.label)}</td>
        <td class="num ${c.ok ? "ok" : "warn"}">${c.ok ? "Configured" : "Missing"}</td>
      </tr>`
    )
    .join("");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Wayfare — Webhook Setup</title>
  <style nonce="${nonce}">
    :root {
      --bg: #ffffff;
      --surface: #f8fafc;
      --ink: #0f172a;
      --muted: #475569;
      --line: #e2e8f0;
      --ok: #16a34a;
      --warn: #d97706;
      --err: #dc2626;
      --btn-bg: #0f172a;
      --btn-hover: #1e293b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
      font-size: 15px;
      line-height: 1.55;
      -webkit-font-smoothing: antialiased;
    }
    .topbar {
      border-bottom: 1px solid var(--line);
      padding: 16px 24px;
    }
    .topbar-inner {
      max-width: 720px;
      margin: 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
    }
    .brand {
      font-size: 16px;
      font-weight: 700;
      letter-spacing: -0.02em;
      white-space: nowrap;
    }
    .meta {
      font-size: 13px;
      color: var(--muted);
      white-space: nowrap;
    }
    main {
      max-width: 720px;
      margin: 0 auto;
      padding: 40px 24px 64px;
    }
    h1 {
      margin: 0 0 8px;
      font-size: 26px;
      font-weight: 600;
      letter-spacing: -0.025em;
      text-wrap: balance;
    }
    .lead {
      margin: 0 0 32px;
      color: var(--muted);
    }
    section {
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 20px 24px;
      background: var(--bg);
      margin-bottom: 24px;
    }
    .section-title {
      margin: 0 0 14px;
      font-size: 14px;
      font-weight: 600;
      color: var(--ink);
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 14px;
    }
    tr + tr td {
      border-top: 1px solid var(--line);
    }
    td {
      padding: 10px 0;
    }
    .num {
      text-align: right;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-variant-numeric: tabular-nums;
      font-size: 13px;
    }
    .ok { color: var(--ok); font-weight: 600; }
    .warn { color: var(--warn); font-weight: 600; }
    .err { color: var(--err); font-weight: 600; }
    .endpoint {
      word-break: break-all;
      color: var(--ink);
    }
    label {
      display: block;
      font-size: 13px;
      font-weight: 600;
      margin-bottom: 6px;
    }
    input[type="password"] {
      width: 100%;
      padding: 11px 12px;
      border: 1px solid var(--line);
      border-radius: 6px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 14px;
      color: var(--ink);
      background: var(--surface);
      margin-bottom: 14px;
    }
    input[type="password"]:focus {
      outline: 2px solid var(--ink);
      outline-offset: 1px;
      background: var(--bg);
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }
    button {
      appearance: none;
      border: 1px solid var(--btn-bg);
      border-radius: 6px;
      padding: 10px 18px;
      font-size: 14px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 140ms ease, opacity 140ms ease;
    }
    button.primary {
      background: var(--btn-bg);
      color: #ffffff;
    }
    button.primary:hover:not(:disabled) {
      background: var(--btn-hover);
    }
    button.secondary {
      background: var(--bg);
      color: var(--ink);
      border-color: var(--line);
    }
    button.secondary:hover:not(:disabled) {
      background: var(--surface);
    }
    button:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }
    .result {
      margin-top: 18px;
      padding-top: 16px;
      border-top: 1px solid var(--line);
      display: none;
    }
    .result.visible { display: block; }
    .result-head {
      font-size: 14px;
      font-weight: 600;
      margin-bottom: 10px;
    }
    ol {
      margin: 0;
      padding-left: 20px;
      color: var(--muted);
      font-size: 14px;
    }
    ol li + li {
      margin-top: 6px;
    }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 13px;
      color: var(--ink);
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <span class="brand">Wayfare</span>
      <span class="meta">Webhook Setup · v3.6</span>
    </div>
  </header>

  <main>
    <h1>Connect Telegram Webhook</h1>
    <p class="lead">Verify your Worker configuration and register your Telegram bot webhook with one click — no terminal or curl required.</p>

    <section>
      <h2 class="section-title">Environment Readiness</h2>
      <table>
        <tbody>
          ${rowsHtml}
          <tr>
            <td>Webhook Endpoint</td>
            <td class="num endpoint">${escapeHTML(expectedUrl)}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section>
      <h2 class="section-title">Register Webhook</h2>
      <form id="setup-form">
        <label for="secret">Webhook Secret (<code>TELEGRAM_WEBHOOK_SECRET</code>)</label>
        <input id="secret" name="secret" type="password" autocomplete="off" spellcheck="false" placeholder="Enter the secret configured in Cloudflare Worker Settings" required />
        <div class="actions">
          <button type="submit" id="btn-register" class="primary"${allReady ? "" : " disabled"}>Register Webhook &amp; Sync Menu</button>
          <button type="button" id="btn-status" class="secondary">Check Status</button>
        </div>
      </form>
      <div id="result" class="result" role="status" aria-live="polite">
        <div id="result-head" class="result-head"></div>
        <table id="result-table">
          <tbody id="result-body"></tbody>
        </table>
      </div>
    </section>

    <section>
      <h2 class="section-title">Next Steps in Telegram</h2>
      <ol>
        <li>Create a private Telegram Supergroup (just you and your bot) and enable <strong>Topics</strong>.</li>
        <li>Promote your bot to Admin with <strong>Manage Topics</strong>, <strong>Delete Messages</strong>, and <strong>Pin Messages</strong>.</li>
        <li>Send <code>/config</code> inside that Supergroup to provision all 5 workspace topics and pin your live dashboard.</li>
      </ol>
    </section>
  </main>

  <script nonce="${nonce}">
    (function () {
      var form = document.getElementById("setup-form");
      var secretInput = document.getElementById("secret");
      var btnRegister = document.getElementById("btn-register");
      var btnStatus = document.getElementById("btn-status");
      var resultBox = document.getElementById("result");
      var resultHead = document.getElementById("result-head");
      var resultBody = document.getElementById("result-body");

      function setBusy(busy) {
        btnRegister.disabled = busy;
        btnStatus.disabled = busy;
      }

      function renderRows(rows) {
        while (resultBody.firstChild) resultBody.removeChild(resultBody.firstChild);
        rows.forEach(function (item) {
          var tr = document.createElement("tr");
          var tdLabel = document.createElement("td");
          tdLabel.textContent = item.label;
          var tdVal = document.createElement("td");
          tdVal.className = "num " + (item.cls || "");
          tdVal.textContent = item.value;
          tr.appendChild(tdLabel);
          tr.appendChild(tdVal);
          resultBody.appendChild(tr);
        });
      }

      async function runAction(action) {
        var secret = secretInput.value.trim();
        if (!secret) {
          secretInput.focus();
          return;
        }
        setBusy(true);
        resultBox.classList.add("visible");
        resultHead.className = "result-head";
        resultHead.textContent = action === "register" ? "Registering webhook and syncing commands..." : "Checking Telegram webhook status...";
        renderRows([]);

        try {
          var res = await fetch("/setup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: action, secret: secret })
          });
          var data = await res.json();
          if (!res.ok || !data.ok) {
            resultHead.className = "result-head err";
            resultHead.textContent = data.error || "Request failed.";
            return;
          }

          resultHead.className = "result-head " + (data.matchesOrigin ? "ok" : "warn");
          resultHead.textContent = action === "register"
            ? "Webhook registered and active."
            : (data.matchesOrigin ? "Webhook is active and matches this Worker." : "Webhook is not pointing to this Worker yet.");

          var rows = [
            { label: "Bot Handle", value: data.botUsername ? "@" + data.botUsername : "Connected" },
            { label: "Active Webhook", value: data.webhookUrl || "Not set", cls: data.matchesOrigin ? "ok endpoint" : "warn endpoint" },
            { label: "Pending Updates", value: String(data.pendingUpdates ?? 0) }
          ];
          if (action === "register") {
            rows.push({
              label: "Command Menu",
              value: data.commandsSynced ? "Synced" : "Pending",
              cls: data.commandsSynced ? "ok" : "warn"
            });
          }
          if (data.lastErrorMessage) {
            rows.push({ label: "Last Delivery Error", value: data.lastErrorMessage, cls: "err endpoint" });
          }
          renderRows(rows);
        } catch (err) {
          resultHead.className = "result-head err";
          resultHead.textContent = "Network error while contacting Worker.";
        } finally {
          setBusy(false);
        }
      }

      form.addEventListener("submit", function (e) {
        e.preventDefault();
        runAction("register");
      });
      btnStatus.addEventListener("click", function () {
        runAction("status");
      });
    })();
  </script>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
    },
  });
}
