import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { db, getCurrentSession } from "@/lib/db";
import { ensureProgress } from "@/lib/progress";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const rawName =
    typeof body === "object" && body !== null
      ? (body as { name?: unknown }).name
      : undefined;
  const name = typeof rawName === "string" ? rawName.trim() : "";

  if (!name) {
    return NextResponse.json(
      { error: "Name is required and cannot be empty" },
      { status: 400 },
    );
  }
  if (name.length > 40) {
    return NextResponse.json(
      { error: "Name must be 40 characters or fewer" },
      { status: 400 },
    );
  }

  const session = getCurrentSession();
  const playerId = randomUUID();
  const now = Date.now();
  db.prepare(
    "INSERT INTO players (id, session_id, name, joined_at) VALUES (?, ?, ?, ?)",
  ).run(playerId, session.id, name, now);

  // Joining mid-race: start this player at the first question with a fresh
  // timer. Lobby players get their progress row when the host starts the race.
  if (session.status === "active") {
    ensureProgress(session.id, playerId, now);
  }

  return NextResponse.json({
    player_id: playerId,
    name,
    session_id: session.id,
  });
}
