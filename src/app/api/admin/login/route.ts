import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_COOKIE_NAME,
  adminCookieOptions,
  createAdminToken,
  verifyAdminPassword,
} from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

const MAX_ATTEMPTS = 5;
const LOCK_MS = 30_000;
const RESET_MS = 10 * 60_000;

const attempts = new Map<
  string,
  { count: number; lockedUntil: number; lastAttempt: number }
>();

function clientKey(request: NextRequest): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "local"
  );
}

export async function POST(request: NextRequest) {
  if (!process.env.ADMIN_PASSWORD || !process.env.ADMIN_SESSION_SECRET) {
    return NextResponse.json(
      { error: "Admin passcode is not configured on the server" },
      { status: 503 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const rawPassword =
    typeof body === "object" && body !== null
      ? (body as { password?: unknown }).password
      : undefined;
  const password = typeof rawPassword === "string" ? rawPassword.trim() : "";
  if (!password) {
    return NextResponse.json(
      { error: "Admin passcode is required" },
      { status: 400 },
    );
  }

  const now = Date.now();
  const key = clientKey(request);
  const entry = attempts.get(key);
  if (entry) {
    if (entry.lockedUntil > now) {
      const retryAfter = Math.ceil((entry.lockedUntil - now) / 1000);
      return NextResponse.json(
        {
          error: `Too many attempts. Try again in ${retryAfter} seconds.`,
        },
        { status: 429, headers: { "Retry-After": String(retryAfter) } },
      );
    }
    if (now - entry.lastAttempt > RESET_MS) attempts.delete(key);
  }

  if (!verifyAdminPassword(password)) {
    const current = attempts.get(key) ?? {
      count: 0,
      lockedUntil: 0,
      lastAttempt: now,
    };
    current.count += 1;
    current.lastAttempt = now;
    if (current.count >= MAX_ATTEMPTS) {
      current.count = 0;
      current.lockedUntil = now + LOCK_MS;
    }
    attempts.set(key, current);
    return NextResponse.json({ error: "Wrong admin passcode" }, { status: 401 });
  }

  attempts.delete(key);
  const token = createAdminToken(now);
  if (!token) {
    return NextResponse.json(
      { error: "Admin passcode is not configured on the server" },
      { status: 503 },
    );
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(ADMIN_COOKIE_NAME, token, adminCookieOptions());
  return response;
}
