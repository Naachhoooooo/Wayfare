import { describe, expect, it } from "vitest";
import { getOwnerId, isOwner, verifyWebhookSecret } from "../src/services/security";
import { Env } from "../src/types/env";

const mockEnv = {
  OWNER_TELEGRAM_ID: "123456789",
  TELEGRAM_WEBHOOK_SECRET: "super-secret-token",
  TELEGRAM_BOT_TOKEN: "000:test",
} as unknown as Env;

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
});
