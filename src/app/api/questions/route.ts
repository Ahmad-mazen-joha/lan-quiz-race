import { NextRequest, NextResponse } from "next/server";
import {
  db,
  getQuestionById,
  getQuestions,
  type CorrectOption,
  type QuestionRow,
} from "@/lib/db";
import { requireAdmin } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

const OPTIONS: CorrectOption[] = ["A", "B", "C", "D"];
const TEXT_FIELDS = [
  "prompt",
  "option_a",
  "option_b",
  "option_c",
] as const;

type TextField = (typeof TEXT_FIELDS)[number];

function isOption(value: unknown): value is CorrectOption {
  return typeof value === "string" && OPTIONS.includes(value as CorrectOption);
}

/** option_d is optional: null/empty means the question has only A, B, C. */
function parseOptionD(
  value: unknown,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "string") {
    return { ok: false, error: "option_d must be a string or null" };
  }
  const trimmed = value.trim();
  return { ok: true, value: trimmed ? trimmed : null };
}

function optionExists(option: CorrectOption, optionD: string | null): boolean {
  return option !== "D" || optionD !== null;
}

function parseTimeLimit(value: unknown): number | null {
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  const int = Math.round(num);
  if (int < 1 || int > 600) return null;
  return int;
}

export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;

  return NextResponse.json({ questions: getQuestions() });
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
  const data = (typeof body === "object" && body !== null ? body : {}) as Record<
    string,
    unknown
  >;

  for (const field of TEXT_FIELDS) {
    if (typeof data[field] !== "string" || !(data[field] as string).trim()) {
      return NextResponse.json(
        { error: `${field} is required and must be a non-empty string` },
        { status: 400 },
      );
    }
  }
  const correct =
    typeof data.correct_option === "string"
      ? (data.correct_option.toUpperCase() as CorrectOption)
      : ("" as CorrectOption);
  if (!isOption(correct)) {
    return NextResponse.json(
      { error: "correct_option must be one of A, B, C, D" },
      { status: 400 },
    );
  }
  const optionDResult = parseOptionD(data.option_d);
  if (!optionDResult.ok) {
    return NextResponse.json({ error: optionDResult.error }, { status: 400 });
  }
  const optionD = optionDResult.value;
  if (!optionExists(correct, optionD)) {
    return NextResponse.json(
      { error: "correct_option D requires a non-empty option_d" },
      { status: 400 },
    );
  }

  let timeLimit = 15;
  if (data.time_limit_sec !== undefined && data.time_limit_sec !== null) {
    const parsed = parseTimeLimit(data.time_limit_sec);
    if (parsed === null) {
      return NextResponse.json(
        { error: "time_limit_sec must be an integer between 1 and 600" },
        { status: 400 },
      );
    }
    timeLimit = parsed;
  }

  let orderIndex: number;
  if (data.order_index !== undefined && data.order_index !== null) {
    const parsed = Number(data.order_index);
    if (!Number.isInteger(parsed)) {
      return NextResponse.json(
        { error: "order_index must be an integer" },
        { status: 400 },
      );
    }
    orderIndex = parsed;
  } else {
    const maxRow = db
      .prepare("SELECT COALESCE(MAX(order_index), -1) AS max_order FROM questions")
      .get() as { max_order: number };
    orderIndex = maxRow.max_order + 1;
  }

  const info = db
    .prepare(
      `INSERT INTO questions
        (prompt, option_a, option_b, option_c, option_d, correct_option, time_limit_sec, order_index)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      (data.prompt as string).trim(),
      (data.option_a as string).trim(),
      (data.option_b as string).trim(),
      (data.option_c as string).trim(),
      optionD,
      correct,
      timeLimit,
      orderIndex,
    );

  return NextResponse.json({
    question: getQuestionById(Number(info.lastInsertRowid)),
  });
}

export async function PATCH(request: NextRequest) {
  const denied = await requireAdmin();
  if (denied) return denied;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const data = (typeof body === "object" && body !== null ? body : {}) as Record<
    string,
    unknown
  >;

  // Reorder modes:
  //   { order: [id1, id2, id3] }                  -> array order becomes order_index
  //   { questions: [{ id, order_index }, ...] }   -> explicit order_index per id
  const reorderList = Array.isArray(data.questions)
    ? (data.questions as Array<Record<string, unknown>>)
    : Array.isArray(data.order)
      ? (data.order as unknown[]).map((id, index) => ({
          id,
          order_index: index,
        }))
      : null;

  if (reorderList) {
    const updates: Array<{ id: number; order_index: number }> = [];
    for (const item of reorderList) {
      const id = Number(item?.id);
      const orderIndex = Number(item?.order_index);
      if (!Number.isInteger(id) || !Number.isInteger(orderIndex)) {
        return NextResponse.json(
          { error: "Each reorder item needs integer id and order_index" },
          { status: 400 },
        );
      }
      if (!getQuestionById(id)) {
        return NextResponse.json(
          { error: `Question ${id} not found` },
          { status: 404 },
        );
      }
      updates.push({ id, order_index: orderIndex });
    }
    const update = db.prepare(
      "UPDATE questions SET order_index = ? WHERE id = ?",
    );
    const reorder = db.transaction(
      (items: Array<{ id: number; order_index: number }>) => {
        for (const item of items) update.run(item.order_index, item.id);
      },
    );
    reorder(updates);
    return NextResponse.json({ questions: getQuestions() });
  }

  const id = Number(data.id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json(
      { error: "id is required and must be a positive integer" },
      { status: 400 },
    );
  }
  const existing = getQuestionById(id);
  if (!existing) {
    return NextResponse.json(
      { error: "Question not found" },
      { status: 404 },
    );
  }

  const updates: string[] = [];
  const values: Array<string | number | null> = [];

  for (const field of TEXT_FIELDS) {
    if (data[field] === undefined) continue;
    if (typeof data[field] !== "string" || !(data[field] as string).trim()) {
      return NextResponse.json(
        { error: `${field} must be a non-empty string` },
        { status: 400 },
      );
    }
    updates.push(`${field} = ?`);
    values.push((data[field] as string).trim());
  }

  let nextCorrect: CorrectOption = existing.correct_option;
  if (data.correct_option !== undefined) {
    const correct =
      typeof data.correct_option === "string"
        ? (data.correct_option.toUpperCase() as CorrectOption)
        : ("" as CorrectOption);
    if (!isOption(correct)) {
      return NextResponse.json(
        { error: "correct_option must be one of A, B, C, D" },
        { status: 400 },
      );
    }
    nextCorrect = correct;
    updates.push("correct_option = ?");
    values.push(correct);
  }

  let nextOptionD: string | null = existing.option_d ?? null;
  if (data.option_d !== undefined) {
    const optionDResult = parseOptionD(data.option_d);
    if (!optionDResult.ok) {
      return NextResponse.json({ error: optionDResult.error }, { status: 400 });
    }
    nextOptionD = optionDResult.value;
    updates.push("option_d = ?");
    values.push(nextOptionD);
  }

  if (!optionExists(nextCorrect, nextOptionD)) {
    return NextResponse.json(
      { error: "correct_option D requires a non-empty option_d" },
      { status: 400 },
    );
  }

  if (data.time_limit_sec !== undefined) {
    const parsed = parseTimeLimit(data.time_limit_sec);
    if (parsed === null) {
      return NextResponse.json(
        { error: "time_limit_sec must be an integer between 1 and 600" },
        { status: 400 },
      );
    }
    updates.push("time_limit_sec = ?");
    values.push(parsed);
  }

  if (data.order_index !== undefined) {
    const parsed = Number(data.order_index);
    if (!Number.isInteger(parsed)) {
      return NextResponse.json(
        { error: "order_index must be an integer" },
        { status: 400 },
      );
    }
    updates.push("order_index = ?");
    values.push(parsed);
  }

  if (updates.length === 0) {
    return NextResponse.json(
      { error: "No updatable fields were provided" },
      { status: 400 },
    );
  }

  values.push(id);
  db.prepare(`UPDATE questions SET ${updates.join(", ")} WHERE id = ?`).run(
    ...values,
  );

  const question = getQuestionById(id) as QuestionRow;
  return NextResponse.json({ question, questions: getQuestions() });
}

export async function DELETE(request: NextRequest) {
  const denied = await requireAdmin();
  if (denied) return denied;

  let idValue: unknown = request.nextUrl.searchParams.get("id");

  if (idValue === null) {
    try {
      const body = (await request.json()) as { id?: unknown };
      idValue = body?.id;
    } catch {
      idValue = null;
    }
  }

  const id = Number(idValue);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json(
      { error: "id is required and must be a positive integer" },
      { status: 400 },
    );
  }
  if (!getQuestionById(id)) {
    return NextResponse.json(
      { error: "Question not found" },
      { status: 404 },
    );
  }

  db.prepare("DELETE FROM questions WHERE id = ?").run(id);
  return NextResponse.json({ deleted: true, id, questions: getQuestions() });
}
