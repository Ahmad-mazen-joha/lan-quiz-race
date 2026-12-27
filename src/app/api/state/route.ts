import { NextRequest, NextResponse } from "next/server";
import {
  db,
  getCurrentSession,
  getQuestionAtOrder,
  toPublicQuestion,
  type QuestionRow,
} from "@/lib/db";
import { getJoinUrl } from "@/lib/network";
import {
  advanceExpiredProgress,
  ensureProgress,
  finishSessionIfAllPlayersDone,
} from "@/lib/progress";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  let session = getCurrentSession();
  const now = Date.now();
  const totalQuestions = (
    db.prepare("SELECT COUNT(*) AS count FROM questions").get() as {
      count: number;
    }
  ).count;
  const joinedPlayers = (
    db
      .prepare("SELECT COUNT(*) AS count FROM players WHERE session_id = ?")
      .get(session.id) as { count: number }
  ).count;

  const playerId = request.nextUrl.searchParams.get("player_id");
  let activeQuestion: QuestionRow | undefined;
  let playerAnswered = false;
  let playerQuestionIndex: number | null = null;
  let activeQuestionStartedAt: number | null = null;
  let playerFinished = false;

  if (playerId) {
    const player = db
      .prepare("SELECT id, session_id FROM players WHERE id = ?")
      .get(playerId) as { id: string; session_id: number } | undefined;

    if (player && player.session_id === session.id) {
      if (session.status === "active") {
        const ensured = ensureProgress(session.id, playerId, now);
        const progress =
          advanceExpiredProgress(session.id, playerId, now) ?? ensured;
        playerFinished = progress?.finished === 1;
        playerQuestionIndex = progress?.question_index ?? 0;
        activeQuestionStartedAt = progress?.question_started_at ?? null;

        if (playerFinished) {
          if (finishSessionIfAllPlayersDone(session.id)) {
            session = getCurrentSession();
          }
        } else {
          activeQuestion = getQuestionAtOrder(playerQuestionIndex);
          if (activeQuestion) {
            const row = db
              .prepare(
                "SELECT 1 AS found FROM answers WHERE session_id = ? AND player_id = ? AND question_id = ? LIMIT 1",
              )
              .get(session.id, playerId, activeQuestion.id) as
              | { found: number }
              | undefined;
            playerAnswered = Boolean(row);
          }
        }
      } else if (session.status === "finished") {
        playerFinished = true;
      }
    }
  }

  const payload: Record<string, unknown> = {
    session: {
      id: session.id,
      status: session.status,
      current_question_index: session.current_question_index,
      question_started_at: session.question_started_at,
    },
    server_now: now,
    total_questions: totalQuestions,
    active_question: activeQuestion ? toPublicQuestion(activeQuestion) : null,
    joined_players: joinedPlayers,
    join_url: getJoinUrl(3000),
  };

  if (playerId) {
    payload.player_answered = playerAnswered;
    payload.player_question_index = playerQuestionIndex;
    payload.active_question_started_at = activeQuestionStartedAt;
    payload.player_finished = playerFinished;
  }

  return NextResponse.json(payload);
}
