import { Env } from "../types/env";

const ENCODER = new TextEncoder();

export async function verifySecretValue(
  provided: string | null | undefined,
  env: Env
): Promise<boolean> {
  const expected = env.TELEGRAM_WEBHOOK_SECRET?.trim();
  const candidate = provided?.trim();
  if (!candidate || !expected) return false;
  return timingSafeEqualStrings(candidate, expected);
}

export async function verifyWebhookSecret(request: Request, env: Env): Promise<boolean> {
  return verifySecretValue(request.headers.get("X-Telegram-Bot-Api-Secret-Token"), env);
}

export function isSameOriginRequest(request: Request): boolean {
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return false;
  }
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  try {
    return origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export async function timingSafeEqualStrings(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", ENCODER.encode(a)),
    crypto.subtle.digest("SHA-256", ENCODER.encode(b)),
  ]);
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (a: ArrayBufferView | ArrayBuffer, b: ArrayBufferView | ArrayBuffer) => boolean;
  };
  if (typeof subtle.timingSafeEqual === "function") {
    return subtle.timingSafeEqual(hashA, hashB);
  }
  const viewA = new Uint8Array(hashA);
  const viewB = new Uint8Array(hashB);
  if (viewA.length !== viewB.length) return false;
  let diff = 0;
  for (let i = 0; i < viewA.length; i++) {
    diff |= viewA[i] ^ viewB[i];
  }
  return diff === 0;
}

export function getOwnerId(env: Env): number | null {
  const id = Number.parseInt((env.OWNER_TELEGRAM_ID || "").trim(), 10);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function isOwner(env: Env, telegramId: number | undefined): boolean {
  const ownerId = getOwnerId(env);
  return ownerId !== null && telegramId === ownerId;
}
