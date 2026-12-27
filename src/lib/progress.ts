import "server-only";

import { db, getQuestionAtOrder } from "@/lib/db";

export interface PlayerProgressRow {
  player_id: string;
  session_id: number;
  question_index: number;
  question_started_at: number;
  finished: 0 | 1;
}

export function getProgress(
  sessionId: number,
  playerId: string,
): PlayerProgressRow | undefined {
  return db
    .prepare(
      "SELECT * FROM player_progress WHERE session_id = ? AND player_id = ?",
    )
    .get(sessionId, playerId) as PlayerProgressRow | undefined;
}

export function ensureProgress(
  sessionId: number,
  playerId: string,
  startedAt: number,
): PlayerProgressRow {
  db.prepare(
    `INSERT OR IGNORE INTO player_progress
      (player_id, session_id, question_index, question_started_at, finished)
     VALUES (?, ?, 0, ?, 0)`,
  ).run(playerId, sessionId, startedAt);
  return getProgress(sessionId, playerId) as PlayerProgressRow;
}

/**
 * Give every player in the session a fresh progress row at the first question.
 * Called when the host starts a race (or restarts one).
 */
export function resetProgressForSession(
  sessionId: number,
  startedAt: number,
): void {
  const players = db
    .prepare("SELECT id FROM players WHERE session_id = ?")
    .all(sessionId) as Array<{ id: string }>;
  const remove = db.prepare("DELETE FROM player_progress WHERE session_id = ?");
  const insert = db.prepare(
    `INSERT INTO player_progress
      (player_id, session_id, question_index, question_started_at, finished)
     VALUES (?, ?, 0, ?, 0)`,
  );
  const reset = db.transaction((rows: Array<{ id: string }>) => {
    remove.run(sessionId);
    for (const row of rows) insert.run(row.id, sessionId, startedAt);
  });
  reset(players);
}

function questionCount(): number {
  return (
    db.prepare("SELECT COUNT(*) AS count FROM questions").get() as {
      count: number;
    }
  ).count;
}

/**
 * Advance a player past any question whose time limit has already elapsed.
 * Returns the player's up-to-date progress row.
 */
export function advanceExpiredProgress(
  sessionId: number,
  playerId: string,
  now: number,
): PlayerProgressRow | undefined {
  let progress: PlayerProgressRow | undefined = getProgress(sessionId, playerId);
  if (!progress || progress.finished === 1) return progress;

  const total = questionCount();
  while (progress && progress.finished === 0) {
    const question = getQuestionAtOrder(progress.question_index);
    if (!question) {
      db.prepare("UPDATE player_progress SET finished = 1 WHERE player_id = ?").run(
        playerId,
      );
      break;
    }

    const limitMs = question.time_limit_sec * 1000;
    if (now < progress.question_started_at + limitMs) break;

    const nextIndex: number = progress.question_index + 1;
    const nextStartedAt: number = progress.question_started_at + limitMs;
    const finished: 0 | 1 = nextIndex >= total ? 1 : 0;
    db.prepare(
      `UPDATE player_progress
       SET question_index = ?, question_started_at = ?, finished = ?
       WHERE player_id = ?`,
    ).run(nextIndex, nextStartedAt, finished, playerId);

    if (finished === 1) break;
    progress = {
      ...progress,
      question_index: nextIndex,
      question_started_at: nextStartedAt,
      finished: 0,
    };
  }

  return getProgress(sessionId, playerId);
}

/** Move a player to their next question after an accepted answer. */
export function advanceAfterAnswer(
  sessionId: number,
  playerId: string,
  now: number,
): PlayerProgressRow | undefined {
  const progress = getProgress(sessionId, playerId);
  if (!progress) return undefined;

  const total = questionCount();
  const nextIndex = progress.question_index + 1;
  const finished = nextIndex >= total ? 1 : 0;
  db.prepare(
    `UPDATE player_progress
     SET question_index = ?, question_started_at = ?, finished = ?
     WHERE player_id = ?`,
  ).run(nextIndex, now, finished, playerId);

  return getProgress(sessionId, playerId);
}

/**
 * When every joined player has finished all questions, finish the session so
 * the admin dashboard and any remaining phone screens wrap up.
 */
export function finishSessionIfAllPlayersDone(sessionId: number): boolean {
  const totalPlayers = (
    db
      .prepare("SELECT COUNT(*) AS count FROM players WHERE session_id = ?")
      .get(sessionId) as { count: number }
  ).count;
  if (totalPlayers === 0) return false;

  const unfinished = (
    db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM players p
         WHERE p.session_id = ?
           AND NOT EXISTS (
             SELECT 1 FROM player_progress pp
             WHERE pp.player_id = p.id
               AND pp.session_id = p.session_id
               AND pp.finished = 1
           )`,
      )
      .get(sessionId) as { count: number }
  ).count;
  if (unfinished > 0) return false;

  const info = db
    .prepare(
      "UPDATE sessions SET status = 'finished', question_started_at = NULL WHERE id = ? AND status = 'active'",
    )
    .run(sessionId);
  return info.changes > 0;
}

export function markSessionProgressFinished(sessionId: number): void {
  db.prepare("UPDATE player_progress SET finished = 1 WHERE session_id = ?").run(
    sessionId,
  );
}
