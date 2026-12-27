import { NextResponse } from "next/server";
import { db, getCurrentSession } from "@/lib/db";
import { requireAdmin } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

interface PlayerRow {
  id: string;
  name: string;
}

interface AnswerRow {
  player_id: string;
  question_id: number;
  is_correct: 0 | 1;
  response_time_ms: number;
  order_index: number;
}

interface LeaderboardEntry {
  player_id: string;
  name: string;
  correct_count: number;
  answered_count: number;
  total_time_ms: number;
  per_question: Array<{
    question_id: number;
    order_index: number;
    is_correct: number;
    response_time_ms: number;
  }>;
}

export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;

  const session = getCurrentSession();

  const players = db
    .prepare("SELECT id, name FROM players WHERE session_id = ?")
    .all(session.id) as PlayerRow[];

  const answers = db
    .prepare(
      `SELECT a.player_id, a.question_id, a.is_correct, a.response_time_ms, q.order_index
       FROM answers a
       JOIN questions q ON q.id = a.question_id
       WHERE a.session_id = ?
       ORDER BY q.order_index ASC, q.id ASC`,
    )
    .all(session.id) as AnswerRow[];

  const byPlayer = new Map<string, AnswerRow[]>();
  for (const answer of answers) {
    const list = byPlayer.get(answer.player_id);
    if (list) list.push(answer);
    else byPlayer.set(answer.player_id, [answer]);
  }

  const leaderboard: LeaderboardEntry[] = players.map((player) => {
    const playerAnswers = byPlayer.get(player.id) ?? [];
    const correctCount = playerAnswers.reduce(
      (sum, a) => sum + (a.is_correct === 1 ? 1 : 0),
      0,
    );
    const totalTime = playerAnswers.reduce(
      (sum, a) => sum + a.response_time_ms,
      0,
    );
    return {
      player_id: player.id,
      name: player.name,
      correct_count: correctCount,
      answered_count: playerAnswers.length,
      total_time_ms: totalTime,
      per_question: playerAnswers.map((a) => ({
        question_id: a.question_id,
        order_index: a.order_index,
        is_correct: a.is_correct,
        response_time_ms: a.response_time_ms,
      })),
    };
  });

  leaderboard.sort(
    (a, b) =>
      b.correct_count - a.correct_count ||
      a.total_time_ms - b.total_time_ms ||
      a.name.localeCompare(b.name),
  );

  return NextResponse.json({
    session_id: session.id,
    status: session.status,
    leaderboard,
  });
}
