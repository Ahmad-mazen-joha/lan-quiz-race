import { NextRequest, NextResponse } from "next/server";
import {
  db,
  getCurrentSession,
  getQuestionAtOrder,
  toPublicQuestion,
  type SessionRow,
} from "@/lib/db";
import {
  markSessionProgressFinished,
  resetProgressForSession,
} from "@/lib/progress";
import { requireAdmin } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

type Action = "start" | "next" | "end" | "reset";
const ACTIONS: Action[] = ["start", "next", "end", "reset"];

function questionCount(): number {
  return (
    db.prepare("SELECT COUNT(*) AS count FROM questions").get() as {
      count: number;
    }
  ).count;
}

function sessionResponse(session: SessionRow, status = 200) {
  const total = questionCount();
  const activeQuestion = getQuestionAtOrder(session.current_question_index);
  return NextResponse.json(
    {
      ok: true,
      session,
      server_now: Date.now(),
      total_questions: total,
      active_question: activeQuestion ? toPublicQuestion(activeQuestion) : null,
    },
    { status },
  );
}

export async function POST(request: NextRequest) {
  const denied = await requireAdmin();
  if (denied) return denied;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const action = (body as { action?: unknown } | null)?.action;
  if (typeof action !== "string" || !ACTIONS.includes(action as Action)) {
    return NextResponse.json(
      { error: "action must be one of start, next, end, reset" },
      { status: 400 },
    );
  }

  const now = Date.now();
  const total = questionCount();
  let session = getCurrentSession();

  if (action === "reset") {
    const info = db
      .prepare(
        "INSERT INTO sessions (status, current_question_index, question_started_at, created_at) VALUES ('lobby', 0, NULL, ?)",
      )
      .run(now);
    session = db
      .prepare("SELECT * FROM sessions WHERE id = ?")
      .get(info.lastInsertRowid) as SessionRow;
    return sessionResponse(session);
  }

  if (total === 0) {
    return NextResponse.json(
      { error: "Cannot start or advance without questions" },
      { status: 400 },
    );
  }

  if (action === "start") {
    // Self-paced race: every player starts at question 1 with their own timer,
    // then advances automatically after answering (or timing out).
    db.prepare(
      "UPDATE sessions SET status = 'active', current_question_index = 0, question_started_at = ? WHERE id = ?",
    ).run(now, session.id);
    resetProgressForSession(session.id, now);
  } else if (action === "next") {
    const nextIndex =
      session.status === "lobby"
        ? Math.min(Math.max(0, session.current_question_index), total - 1)
        : session.current_question_index + 1;

    if (nextIndex >= total) {
      db.prepare(
        "UPDATE sessions SET status = 'finished', question_started_at = NULL WHERE id = ?",
      ).run(session.id);
    } else {
      db.prepare(
        "UPDATE sessions SET status = 'active', current_question_index = ?, question_started_at = ? WHERE id = ?",
      ).run(nextIndex, now, session.id);
    }
  } else if (action === "end") {
    db.prepare(
      "UPDATE sessions SET status = 'finished', question_started_at = NULL WHERE id = ?",
    ).run(session.id);
    markSessionProgressFinished(session.id);
  }

  session = db
    .prepare("SELECT * FROM sessions WHERE id = ?")
    .get(session.id) as SessionRow;
  return sessionResponse(session);
}
