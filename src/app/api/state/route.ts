import { NextRequest, NextResponse } from "next/server";
import {
  db,
  getCurrentSession,
  getQuestionAtOrder,
  toPublicQuestion,
} from "@/lib/db";
import { getJoinUrl } from "@/lib/network";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const session = getCurrentSession();
  const totalQuestions = (
    db.prepare("SELECT COUNT(*) AS count FROM questions").get() as {
      count: number;
    }
  ).count;
  const activeQuestion = getQuestionAtOrder(session.current_question_index);
  const joinedPlayers = (
    db
      .prepare("SELECT COUNT(*) AS count FROM players WHERE session_id = ?")
      .get(session.id) as { count: number }
  ).count;

  const payload: Record<string, unknown> = {
    session: {
      id: session.id,
      status: session.status,
      current_question_index: session.current_question_index,
      question_started_at: session.question_started_at,
    },
    server_now: Date.now(),
    total_questions: totalQuestions,
    active_question: activeQuestion ? toPublicQuestion(activeQuestion) : null,
    joined_players: joinedPlayers,
    join_url: getJoinUrl(3000),
  };

  const playerId = request.nextUrl.searchParams.get("player_id");
  if (playerId) {
    let answered = false;
    if (activeQuestion) {
      const row = db
        .prepare(
          "SELECT 1 AS found FROM answers WHERE session_id = ? AND player_id = ? AND question_id = ? LIMIT 1",
        )
        .get(session.id, playerId, activeQuestion.id) as
        | { found: number }
        | undefined;
      answered = Boolean(row);
    }
    payload.player_answered = answered;
  }

  return NextResponse.json(payload);
}
