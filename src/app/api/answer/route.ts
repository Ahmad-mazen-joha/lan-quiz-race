import { NextRequest, NextResponse } from "next/server";
import {
  db,
  getCurrentSession,
  getQuestionAtOrder,
  type CorrectOption,
} from "@/lib/db";
import {
  advanceAfterAnswer,
  advanceExpiredProgress,
  ensureProgress,
  finishSessionIfAllPlayersDone,
} from "@/lib/progress";

export const dynamic = "force-dynamic";

const OPTIONS: CorrectOption[] = ["A", "B", "C", "D"];

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const data = (typeof body === "object" && body !== null ? body : {}) as {
    player_id?: unknown;
    question_id?: unknown;
    selected_option?: unknown;
  };

  const playerId = typeof data.player_id === "string" ? data.player_id : "";
  const questionId = Number(data.question_id);
  const selectedOption =
    typeof data.selected_option === "string"
      ? (data.selected_option.toUpperCase() as CorrectOption)
      : ("" as CorrectOption);

  if (!playerId) {
    return NextResponse.json(
      { error: "player_id is required" },
      { status: 400 },
    );
  }
  if (!Number.isInteger(questionId) || questionId <= 0) {
    return NextResponse.json(
      { error: "question_id must be a positive integer" },
      { status: 400 },
    );
  }
  if (!OPTIONS.includes(selectedOption)) {
    return NextResponse.json(
      { error: "selected_option must be one of A, B, C, D" },
      { status: 400 },
    );
  }

  const session = getCurrentSession();
  const now = Date.now();

  const player = db
    .prepare("SELECT id, session_id FROM players WHERE id = ?")
    .get(playerId) as { id: string; session_id: number } | undefined;
  if (!player || player.session_id !== session.id) {
    return NextResponse.json(
      { error: "Player not found in the current session" },
      { status: 404 },
    );
  }

  // Idempotent retry: the answer was already stored (possibly for a question
  // the player has since moved past) — acknowledge it without re-scoring.
  const existing = db
    .prepare(
      "SELECT id FROM answers WHERE session_id = ? AND player_id = ? AND question_id = ?",
    )
    .get(session.id, playerId, questionId) as { id: number } | undefined;
  if (existing) {
    return NextResponse.json({ accepted: true, already_answered: true });
  }

  if (session.status !== "active" || session.question_started_at === null) {
    return NextResponse.json(
      { error: "No active question right now", accepted: false },
      { status: 409 },
    );
  }

  let progress = ensureProgress(
    session.id,
    playerId,
    session.question_started_at,
  );
  progress = advanceExpiredProgress(session.id, playerId, now) ?? progress;

  if (progress.finished === 1) {
    return NextResponse.json(
      { error: "You have already finished all questions", accepted: false },
      { status: 409 },
    );
  }

  const activeQuestion = getQuestionAtOrder(progress.question_index);
  if (!activeQuestion || activeQuestion.id !== questionId) {
    return NextResponse.json(
      { error: "question_id is not your active question", accepted: false },
      { status: 409 },
    );
  }
  if (selectedOption === "D" && !activeQuestion.option_d) {
    return NextResponse.json(
      { error: "Option D is not available for this question", accepted: false },
      { status: 400 },
    );
  }

  // Response time is always computed on the server and clamped to the limit.
  const elapsed = now - progress.question_started_at;
  const responseTimeMs = Math.min(
    Math.max(0, elapsed),
    activeQuestion.time_limit_sec * 1000,
  );
  const isCorrect = selectedOption === activeQuestion.correct_option ? 1 : 0;

  // INSERT OR IGNORE + UNIQUE(session_id, player_id, question_id) makes
  // double-taps and retries idempotent.
  const info = db
    .prepare(
      `INSERT OR IGNORE INTO answers
        (session_id, player_id, question_id, selected_option, is_correct, response_time_ms, answered_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      session.id,
      playerId,
      activeQuestion.id,
      selectedOption,
      isCorrect,
      responseTimeMs,
      now,
    );

  if (info.changes > 0) {
    advanceAfterAnswer(session.id, playerId, now);
    finishSessionIfAllPlayersDone(session.id);
  }

  return NextResponse.json({
    accepted: true,
    already_answered: info.changes === 0,
  });
}
