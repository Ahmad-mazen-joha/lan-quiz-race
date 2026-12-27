import "server-only";

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export const ADMIN_COOKIE_NAME = "admin_session";
export const ADMIN_SESSION_TTL_SECONDS = 60 * 60 * 12;

function getSigningKey(): string | null {
  const secret = process.env.ADMIN_SESSION_SECRET;
  const password = process.env.ADMIN_PASSWORD;
  if (!secret || !password) return null;
  // Binding the key to the password makes old cookies invalid after a
  // passcode change, even when the secret stays the same.
  return `${secret}:${password}`;
}

export function verifyAdminPassword(input: string): boolean {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) return false;
  const expectedHash = createHash("sha256").update(expected).digest();
  const inputHash = createHash("sha256").update(input).digest();
  return timingSafeEqual(expectedHash, inputHash);
}

export function createAdminToken(now: number = Date.now()): string | null {
  const key = getSigningKey();
  if (!key) return null;
  const expiresAt = Math.floor(now / 1000) + ADMIN_SESSION_TTL_SECONDS;
  const nonce = randomBytes(16).toString("base64url");
  const payload = `${expiresAt}.${nonce}`;
  const signature = createHmac("sha256", key)
    .update(payload)
    .digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyAdminToken(
  token: string | undefined,
  now: number = Date.now(),
): boolean {
  const key = getSigningKey();
  if (!token || !key) return false;

  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [expiresRaw, nonce, signature] = parts;
  const expiresAt = Number(expiresRaw);
  if (!Number.isInteger(expiresAt) || expiresAt * 1000 <= now) return false;

  const payload = `${expiresRaw}.${nonce}`;
  const expected = createHmac("sha256", key)
    .update(payload)
    .digest("base64url");
  const expectedBuf = Buffer.from(expected);
  const actualBuf = Buffer.from(signature);
  if (expectedBuf.length !== actualBuf.length) return false;
  return timingSafeEqual(expectedBuf, actualBuf);
}

export function adminCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: ADMIN_SESSION_TTL_SECONDS,
    // The LAN app runs on plain HTTP, so this must stay false unless the app
    // is put behind HTTPS and ADMIN_COOKIE_SECURE=1 is set.
    secure: process.env.ADMIN_COOKIE_SECURE === "1",
  };
}

export async function requireAdmin(): Promise<NextResponse | null> {
  const store = await cookies();
  const token = store.get(ADMIN_COOKIE_NAME)?.value;
  if (verifyAdminToken(token)) return null;
  return NextResponse.json(
    { error: "Admin authentication required" },
    { status: 401 },
  );
}
