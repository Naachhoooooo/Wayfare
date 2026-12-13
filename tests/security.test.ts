import { afterEach, describe, expect, it, vi } from "vitest";
import { handleSetupRequest } from "../src/handlers/setup";
import { getOwnerId, isOwner, isSameOriginRequest, verifyWebhookSecret } from "../src/services/security";
import { Env } from "../src/types/env";

const mockEnv = {
  OWNER_TELEGRAM_ID: "123456789",
  TELEGRAM_WEBHOOK_SECRET: "super-secret-token",
  TELEGRAM_BOT_TOKEN: "000:test-bot-token",
  DB: {} as D1Database,
} as unknown as Env;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Single-Owner Security Guards", () => {
  it("parses OWNER_TELEGRAM_ID strictly", () => {
    expect(getOwnerId(mockEnv)).toBe(123456789);
    expect(isOwner(mockEnv, 123456789)).toBe(true);
    expect(isOwner(mockEnv, 999999999)).toBe(false);
    expect(isOwner(mockEnv, undefined)).toBe(false);
  });

  it("rejects empty or invalid OWNER_TELEGRAM_ID safely", () => {
    const bad = { ...mockEnv, OWNER_TELEGRAM_ID: "" } as unknown as Env;
    expect(getOwnerId(bad)).toBeNull();
    expect(isOwner(bad, 123456789)).toBe(false);
  });

  it("validates webhook secret header in constant time and fails closed", async () => {
    const okReq = new Request("https://example.com/", {
      method: "POST",
      headers: { "X-Telegram-Bot-Api-Secret-Token": "super-secret-token" },
    });
    const badReq = new Request("https://example.com/", {
      method: "POST",
      headers: { "X-Telegram-Bot-Api-Secret-Token": "wrong-secret" },
    });
    const missingReq = new Request("https://example.com/", { method: "POST" });

    expect(await verifyWebhookSecret(okReq, mockEnv)).toBe(true);
    expect(await verifyWebhookSecret(badReq, mockEnv)).toBe(false);
    expect(await verifyWebhookSecret(missingReq, mockEnv)).toBe(false);
    expect(await verifyWebhookSecret(okReq, { ...mockEnv, TELEGRAM_WEBHOOK_SECRET: "" })).toBe(false);
  });

  it("enforces same-origin validation for browser setup requests", () => {
    expect(
      isSameOriginRequest(
        new Request("https://wayfare.example.workers.dev/setup", {
          method: "POST",
          headers: { Origin: "https://wayfare.example.workers.dev", "Sec-Fetch-Site": "same-origin" },
        })
      )
    ).toBe(true);

    expect(
      isSameOriginRequest(
        new Request("https://wayfare.example.workers.dev/setup", {
          method: "POST",
          headers: { Origin: "https://evil.example.com", "Sec-Fetch-Site": "cross-site" },
        })
      )
    ).toBe(false);
  });
});

describe("Built-In /setup Webhook Registration Console", () => {
  it("renders GET /setup with strict nonce CSP, no-store headers, and zero secret exposure", async () => {
    const res = await handleSetupRequest(
      new Request("https://wayfare.example.workers.dev/setup", { method: "GET" }),
      mockEnv
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(res.headers.get("Content-Security-Policy")).toMatch(/script-src 'nonce-[a-f0-9]+'/);
    expect(res.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");

    const html = await res.text();
    expect(html).toContain("Connect Telegram Webhook");
    expect(html).toContain("https://wayfare.example.workers.dev/");
    expect(html).not.toContain("super-secret-token");
    expect(html).not.toContain("000:test-bot-token");
    expect(html).not.toContain("123456789");
  });

  it("rejects unauthorized, cross-origin, and non-HTTPS POST /setup calls", async () => {
    const crossOrigin = await handleSetupRequest(
      new Request("https://wayfare.example.workers.dev/setup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://attacker.example",
          "Sec-Fetch-Site": "cross-site",
        },
        body: JSON.stringify({ action: "register", secret: "super-secret-token" }),
      }),
      mockEnv
    );
    expect(crossOrigin.status).toBe(403);

    const wrongSecret = await handleSetupRequest(
      new Request("https://wayfare.example.workers.dev/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://wayfare.example.workers.dev" },
        body: JSON.stringify({ action: "register", secret: "wrong" }),
      }),
      mockEnv
    );
    expect(wrongSecret.status).toBe(401);

    const httpOnly = await handleSetupRequest(
      new Request("http://localhost:3000/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
        body: JSON.stringify({ action: "register", secret: "super-secret-token" }),
      }),
      mockEnv
    );
    expect(httpOnly.status).toBe(400);
  });

  it("registers Telegram webhook and syncs commands on authenticated POST /setup", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ url, body });

      if (url.endsWith("/setWebhook")) {
        return new Response(JSON.stringify({ ok: true, result: true }));
      }
      if (url.endsWith("/getMe")) {
        return new Response(JSON.stringify({ ok: true, result: { id: 1, is_bot: true, first_name: "Wayfare", username: "wayfare_test_bot" } }));
      }
      if (url.endsWith("/getWebhookInfo")) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              url: "https://wayfare.example.workers.dev/",
              has_custom_certificate: false,
              pending_update_count: 0,
            },
          })
        );
      }
      if (url.endsWith("/setMyCommands")) {
        return new Response(JSON.stringify({ ok: true, result: true }));
      }
      return new Response(JSON.stringify({ ok: false, description: "unexpected" }), { status: 404 });
    });

    const res = await handleSetupRequest(
      new Request("https://wayfare.example.workers.dev/setup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://wayfare.example.workers.dev",
          "Sec-Fetch-Site": "same-origin",
        },
        body: JSON.stringify({ action: "register", secret: "super-secret-token" }),
      }),
      mockEnv
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      ok: true,
      action: "register",
      botUsername: "wayfare_test_bot",
      webhookUrl: "https://wayfare.example.workers.dev/",
      expectedUrl: "https://wayfare.example.workers.dev/",
      matchesOrigin: true,
      pendingUpdates: 0,
      commandsSynced: true,
      lastErrorMessage: null,
    });

    const webhookCall = calls.find((c) => c.url.endsWith("/setWebhook"));
    expect(webhookCall?.body).toEqual({
      url: "https://wayfare.example.workers.dev/",
      secret_token: "super-secret-token",
      allowed_updates: ["message", "callback_query", "my_chat_member"],
      drop_pending_updates: false,
    });
  });
});
