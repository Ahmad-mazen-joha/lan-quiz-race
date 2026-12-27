import "server-only";

import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export type CorrectOption = "A" | "B" | "C" | "D";
export type SessionStatus = "lobby" | "active" | "finished";

export interface QuestionRow {
  id: number;
  prompt: string;
  option_a: string;
  option_b: string;
  option_c: string;
  /** null when the question only has 3 answers (A, B, C). */
  option_d: string | null;
  correct_option: CorrectOption;
  time_limit_sec: number;
  order_index: number;
}

export interface SessionRow {
  id: number;
  status: SessionStatus;
  current_question_index: number;
  question_started_at: number | null;
  created_at: number;
}

export interface PlayerRow {
  id: string;
  session_id: number;
  name: string;
  joined_at: number;
}

export interface AnswerRow {
  id: number;
  session_id: number;
  player_id: string;
  question_id: number;
  selected_option: CorrectOption;
  is_correct: 0 | 1;
  response_time_ms: number;
  answered_at: number;
}

const SAMPLE_QUESTIONS: Array<
  Omit<QuestionRow, "id" | "order_index">
> = [
  {
    prompt: "What does LAN stand for?",
    option_a: "Local Area Network",
    option_b: "Long Access Node",
    option_c: "Linked Array Network",
    option_d: "Local Antenna Node",
    correct_option: "A",
    time_limit_sec: 15,
  },
  {
    prompt: "Which planet is known as the Red Planet?",
    option_a: "Venus",
    option_b: "Mars",
    option_c: "Jupiter",
    option_d: "Mercury",
    correct_option: "B",
    time_limit_sec: 15,
  },
  {
    prompt: "What is 7 x 8?",
    option_a: "48",
    option_b: "54",
    option_c: "56",
    option_d: "64",
    correct_option: "C",
    time_limit_sec: 15,
  },
];

/**
 * Older databases created before questions could have 3 answers used
 * `option_d TEXT NOT NULL`. Rebuild the table so option D can be NULL.
 */
function migrateQuestionsOptionD(db: Database.Database): void {
  const columns = db.prepare("PRAGMA table_info(questions)").all() as Array<{
    name: string;
    notnull: number;
  }>;
  const optionD = columns.find((column) => column.name === "option_d");
  if (!optionD || optionD.notnull === 0) return;

  db.pragma("foreign_keys = OFF");
  try {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE questions_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          prompt TEXT NOT NULL,
          option_a TEXT NOT NULL,
          option_b TEXT NOT NULL,
          option_c TEXT NOT NULL,
          option_d TEXT,
          correct_option TEXT NOT NULL CHECK (correct_option IN ('A', 'B', 'C', 'D')),
          time_limit_sec INTEGER NOT NULL DEFAULT 15,
          order_index INTEGER NOT NULL DEFAULT 0,
          CHECK (correct_option != 'D' OR (option_d IS NOT NULL AND trim(option_d) != ''))
        );
        INSERT INTO questions_new
          (id, prompt, option_a, option_b, option_c, option_d, correct_option, time_limit_sec, order_index)
        SELECT id, prompt, option_a, option_b, option_c, option_d, correct_option, time_limit_sec, order_index
        FROM questions;
        DROP TABLE questions;
        ALTER TABLE questions_new RENAME TO questions;
      `);
    })();
  } finally {
    db.pragma("foreign_keys = ON");
  }
}

function createDatabase(): Database.Database {
  const dataDir = path.join(process.cwd(), "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, "quiz.db");

  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("busy_timeout = 5000");
  db.pragma("foreign_keys = ON");

  db.exec(`
    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      prompt TEXT NOT NULL,
      option_a TEXT NOT NULL,
      option_b TEXT NOT NULL,
      option_c TEXT NOT NULL,
      option_d TEXT,
      correct_option TEXT NOT NULL CHECK (correct_option IN ('A', 'B', 'C', 'D')),
      time_limit_sec INTEGER NOT NULL DEFAULT 15,
      order_index INTEGER NOT NULL DEFAULT 0,
      CHECK (correct_option != 'D' OR (option_d IS NOT NULL AND trim(option_d) != ''))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      status TEXT NOT NULL DEFAULT 'lobby' CHECK (status IN ('lobby', 'active', 'finished')),
      current_question_index INTEGER NOT NULL DEFAULT 0,
      question_started_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS players (
      id TEXT PRIMARY KEY,
      session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      joined_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS answers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      selected_option TEXT NOT NULL CHECK (selected_option IN ('A', 'B', 'C', 'D')),
      is_correct INTEGER NOT NULL CHECK (is_correct IN (0, 1)),
      response_time_ms INTEGER NOT NULL,
      answered_at INTEGER NOT NULL,
      UNIQUE (session_id, player_id, question_id)
    );

    CREATE TABLE IF NOT EXISTS player_progress (
      player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
      session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      question_index INTEGER NOT NULL DEFAULT 0,
      question_started_at INTEGER NOT NULL,
      finished INTEGER NOT NULL DEFAULT 0 CHECK (finished IN (0, 1))
    );

    CREATE INDEX IF NOT EXISTS idx_players_session ON players(session_id);
    CREATE INDEX IF NOT EXISTS idx_answers_session ON answers(session_id);
    CREATE INDEX IF NOT EXISTS idx_player_progress_session ON player_progress(session_id);
  `);

  migrateQuestionsOptionD(db);

  // Seed sample questions only when the questions table is empty.
  const questionCount = (
    db.prepare("SELECT COUNT(*) AS count FROM questions").get() as {
      count: number;
    }
  ).count;
  if (questionCount === 0) {
    const insert = db.prepare(`
      INSERT INTO questions
        (prompt, option_a, option_b, option_c, option_d, correct_option, time_limit_sec, order_index)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const seedQuestions = db.transaction(() => {
      SAMPLE_QUESTIONS.forEach((q, index) => {
        insert.run(
          q.prompt,
          q.option_a,
          q.option_b,
          q.option_c,
          q.option_d,
          q.correct_option,
          q.time_limit_sec,
          index,
        );
      });
    });
    seedQuestions();
  }

  // Seed an initial lobby session only when the sessions table is empty.
  const sessionCount = (
    db.prepare("SELECT COUNT(*) AS count FROM sessions").get() as {
      count: number;
    }
  ).count;
  if (sessionCount === 0) {
    db.prepare(
      "INSERT INTO sessions (status, current_question_index, question_started_at, created_at) VALUES ('lobby', 0, NULL, ?)",
    ).run(Date.now());
  }

  return db;
}

// Reuse the connection across hot reloads in development to avoid opening
// multiple handles to the same SQLite file.
const globalForDb = globalThis as unknown as {
  __quizDb?: Database.Database;
};

export const db: Database.Database = globalForDb.__quizDb ?? createDatabase();

if (process.env.NODE_ENV !== "production") {
  globalForDb.__quizDb = db;
}

/** Latest session is the current one (reset creates a new lobby). */
export function getCurrentSession(): SessionRow {
  let session = db
    .prepare("SELECT * FROM sessions ORDER BY id DESC LIMIT 1")
    .get() as SessionRow | undefined;
  if (!session) {
    const info = db
      .prepare(
        "INSERT INTO sessions (status, current_question_index, question_started_at, created_at) VALUES ('lobby', 0, NULL, ?)",
      )
      .run(Date.now());
    session = db
      .prepare("SELECT * FROM sessions WHERE id = ?")
      .get(info.lastInsertRowid) as SessionRow;
  }
  return session;
}

export function getQuestions(): QuestionRow[] {
  return db
    .prepare("SELECT * FROM questions ORDER BY order_index ASC, id ASC")
    .all() as QuestionRow[];
}

export function getQuestionById(id: number): QuestionRow | undefined {
  return db.prepare("SELECT * FROM questions WHERE id = ?").get(id) as
    | QuestionRow
    | undefined;
}

export function getQuestionAtOrder(index: number): QuestionRow | undefined {
  return db
    .prepare(
      "SELECT * FROM questions ORDER BY order_index ASC, id ASC LIMIT 1 OFFSET ?",
    )
    .get(index) as QuestionRow | undefined;
}

export function toPublicQuestion(
  question: QuestionRow,
): Omit<QuestionRow, "correct_option"> {
  const { correct_option: _correctOption, ...publicQuestion } = question;
  void _correctOption;
  return publicQuestion;
}
