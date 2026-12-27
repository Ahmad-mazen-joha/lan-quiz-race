"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { QRCodeSVG } from "qrcode.react";

/* -------------------------------------------------------------------------- */
/*  Types                                                                     */
/* -------------------------------------------------------------------------- */

type Option = "A" | "B" | "C" | "D";
type SessionStatus = "lobby" | "active" | "finished";
type AdminTab = "leaderboard" | "questions";
type ControlAction = "start" | "next" | "end" | "reset";

interface AdminState {
  session: {
    id: number;
    status: SessionStatus;
    current_question_index: number;
    question_started_at: number | null;
  };
  server_now: number;
  total_questions: number;
  joined_players: number;
  join_url?: string;
}

interface LeaderboardQuestion {
  question_id: number;
  order_index: number;
  is_correct: number;
  response_time_ms: number;
}

interface LeaderboardEntry {
  player_id: string;
  name: string;
  correct_count: number;
  answered_count: number;
  total_time_ms: number;
  per_question: LeaderboardQuestion[];
}

interface LeaderboardResponse {
  session_id: number;
  status: SessionStatus;
  leaderboard: LeaderboardEntry[];
}

interface Question {
  id: number;
  prompt: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string | null;
  correct_option: Option;
  time_limit_sec: number;
  order_index: number;
}

interface QuestionFormState {
  prompt: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  optionCount: 3 | 4;
  correct_option: Option;
  time_limit_sec: string;
}

/* -------------------------------------------------------------------------- */
/*  Constants & helpers                                                       */
/* -------------------------------------------------------------------------- */

const POLL_INTERVAL_MS = 1500;
const OPTIONS: Option[] = ["A", "B", "C", "D"];

const OPTION_FIELDS: Record<
  Option,
  "option_a" | "option_b" | "option_c" | "option_d"
> = {
  A: "option_a",
  B: "option_b",
  C: "option_c",
  D: "option_d",
};

const EMPTY_QUESTION_FORM: QuestionFormState = {
  prompt: "",
  option_a: "",
  option_b: "",
  option_c: "",
  option_d: "",
  optionCount: 4,
  correct_option: "A",
  time_limit_sec: "15",
};

const QUESTIONS_STORAGE_KEY = "quizrace.questions.v1";

function readStoredQuestions(): Question[] | null {
  try {
    const raw = window.localStorage.getItem(QUESTIONS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as Question[]) : null;
  } catch {
    return null;
  }
}

function writeStoredQuestions(questions: Question[]): void {
  try {
    window.localStorage.setItem(QUESTIONS_STORAGE_KEY, JSON.stringify(questions));
  } catch {
    // Storage may be unavailable (private mode / quota); the server DB still
    // holds the real copy.
  }
}

const INPUT_CLASS =
  "w-full rounded-xl border border-white/10 bg-slate-950/60 px-3 py-2 text-sm text-white outline-none transition placeholder:text-slate-500 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-400/20 disabled:cursor-not-allowed disabled:opacity-50";

const SMALL_BUTTON_CLASS =
  "inline-flex items-center justify-center rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition duration-150 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100";

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`;
}

function validateQuestionForm(form: QuestionFormState): string | null {
  if (!form.prompt.trim()) return "Question prompt is required.";
  const allowedOptions = OPTIONS.slice(0, form.optionCount);
  for (const option of allowedOptions) {
    if (!form[OPTION_FIELDS[option]].trim()) {
      return `Option ${option} is required.`;
    }
  }
  if (!allowedOptions.includes(form.correct_option)) {
    return `Correct option must be one of ${allowedOptions.join(", ")}.`;
  }
  const timeLimit = Number(form.time_limit_sec);
  if (
    !Number.isFinite(timeLimit) ||
    !Number.isInteger(timeLimit) ||
    timeLimit < 1 ||
    timeLimit > 600
  ) {
    return "Time limit must be a whole number between 1 and 600 seconds.";
  }
  return null;
}

function csvEscape(value: string | number): string {
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildLeaderboardCsv(
  leaderboard: LeaderboardEntry[],
  totalQuestions: number,
): string {
  // Build a consistent set of per-question columns across every player.
  const orderByQuestionId = new Map<number, number>();
  for (const entry of leaderboard) {
    for (const item of entry.per_question) {
      orderByQuestionId.set(item.question_id, item.order_index);
    }
  }
  const questionIds = [...orderByQuestionId.keys()].sort(
    (a, b) =>
      (orderByQuestionId.get(a) ?? 0) - (orderByQuestionId.get(b) ?? 0) ||
      a - b,
  );

  const header = [
    "Rank",
    "Player Name",
    "Correct",
    "Answered",
    "Total Time (s)",
    ...questionIds.flatMap((id) => {
      const label = `Q${(orderByQuestionId.get(id) ?? 0) + 1}`;
      return [`${label} Correct`, `${label} Time (s)`];
    }),
  ];

  const rows = leaderboard.map((entry, index) => {
    const byQuestion = new Map(
      entry.per_question.map((item) => [item.question_id, item]),
    );
    const perQuestionCells = questionIds.flatMap((id) => {
      const item = byQuestion.get(id);
      if (!item) return ["", ""];
      return [
        item.is_correct === 1 ? "Correct" : "Incorrect",
        (item.response_time_ms / 1000).toFixed(2),
      ];
    });
    return [
      index + 1,
      entry.name,
      `${entry.correct_count} / ${totalQuestions}`,
      entry.answered_count,
      (entry.total_time_ms / 1000).toFixed(2),
      ...perQuestionCells,
    ];
  });

  return [header, ...rows]
    .map((row) => row.map((cell) => csvEscape(cell)).join(","))
    .join("\r\n");
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy copy path.
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "0";
    textarea.style.left = "0";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand("copy");
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/*  Small presentational pieces                                               */
/* -------------------------------------------------------------------------- */

function QuestionFields({
  value,
  onChange,
  idPrefix,
  disabled = false,
}: {
  value: QuestionFormState;
  onChange: (next: QuestionFormState) => void;
  idPrefix: string;
  disabled?: boolean;
}) {
  const setField = <K extends keyof QuestionFormState>(
    key: K,
    nextValue: QuestionFormState[K],
  ) => {
    onChange({ ...value, [key]: nextValue });
  };

  return (
    <div className="grid gap-3">
      <div>
        <label
          htmlFor={`${idPrefix}-prompt`}
          className="mb-1.5 block text-xs font-semibold text-slate-300"
        >
          Question prompt
        </label>
        <textarea
          id={`${idPrefix}-prompt`}
          value={value.prompt}
          onChange={(event) => setField("prompt", event.target.value)}
          rows={2}
          disabled={disabled}
          placeholder="Type the question players will see..."
          className={`${INPUT_CLASS} resize-y`}
        />
      </div>

      <div>
        <span className="mb-1.5 block text-xs font-semibold text-slate-300">
          Number of answers
        </span>
        <div className="inline-flex rounded-xl border border-white/10 bg-slate-950/60 p-1">
          {([3, 4] as const).map((count) => (
            <button
              key={count}
              type="button"
              onClick={() =>
                onChange({
                  ...value,
                  optionCount: count,
                  ...(count === 3
                    ? { option_d: "", correct_option: value.correct_option === "D" ? "A" : value.correct_option }
                    : {}),
                })
              }
              disabled={disabled}
              className={`touch-manipulation rounded-lg px-3.5 py-1.5 text-xs font-bold transition disabled:opacity-50 ${
                value.optionCount === count
                  ? "bg-white/15 text-white"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {count} answers
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {OPTIONS.slice(0, value.optionCount).map((option) => {
          const field = OPTION_FIELDS[option];
          return (
            <div key={option}>
              <label
                htmlFor={`${idPrefix}-${field}`}
                className="mb-1.5 block text-xs font-semibold text-slate-300"
              >
                Option {option}
              </label>
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 text-xs font-black text-slate-200">
                  {option}
                </span>
                <input
                  id={`${idPrefix}-${field}`}
                  type="text"
                  value={value[field]}
                  onChange={(event) => setField(field, event.target.value)}
                  disabled={disabled}
                  placeholder={`Answer choice ${option}`}
                  className={INPUT_CLASS}
                />
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label
            htmlFor={`${idPrefix}-correct`}
            className="mb-1.5 block text-xs font-semibold text-slate-300"
          >
            Correct option
          </label>
          <select
            id={`${idPrefix}-correct`}
            value={value.correct_option}
            onChange={(event) =>
              setField("correct_option", event.target.value as Option)
            }
            disabled={disabled}
            className={INPUT_CLASS}
          >
            {OPTIONS.slice(0, value.optionCount).map((option) => (
              <option key={option} value={option}>
                Option {option}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label
            htmlFor={`${idPrefix}-time`}
            className="mb-1.5 block text-xs font-semibold text-slate-300"
          >
            Time limit (seconds)
          </label>
          <input
            id={`${idPrefix}-time`}
            type="number"
            min={1}
            max={600}
            step={1}
            inputMode="numeric"
            value={value.time_limit_sec}
            onChange={(event) =>
              setField("time_limit_sec", event.target.value)
            }
            disabled={disabled}
            className={INPUT_CLASS}
          />
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Page                                                                      */
/* -------------------------------------------------------------------------- */

export default function AdminPage() {
  /* ------------------------------ Polled data ----------------------------- */
  const [state, setState] = useState<AdminState | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [connected, setConnected] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);

  /* ------------------------------ Race control ----------------------------- */
  const [actionPending, setActionPending] = useState<ControlAction | null>(
    null,
  );
  const [controlError, setControlError] = useState<string | null>(null);
  const [resetArmed, setResetArmed] = useState(false);

  /* ------------------------------ Layout state ----------------------------- */
  const [tab, setTab] = useState<AdminTab>("leaderboard");
  const [qrOpen, setQrOpen] = useState(true);
  const [copied, setCopied] = useState(false);

  /* ------------------------------ Question data ---------------------------- */
  const [questions, setQuestions] = useState<Question[]>([]);
  const [questionsLoaded, setQuestionsLoaded] = useState(false);
  const [questionError, setQuestionError] = useState<string | null>(null);
  const [questionBusy, setQuestionBusy] = useState(false);

  /* ------------------------------ Add form --------------------------------- */
  const [form, setForm] = useState<QuestionFormState>(EMPTY_QUESTION_FORM);
  const [formSaving, setFormSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  /* ------------------------------ Edit state ------------------------------- */
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editForm, setEditForm] = useState<QuestionFormState>(
    EMPTY_QUESTION_FORM,
  );
  const [editError, setEditError] = useState<string | null>(null);

  /* ------------------------------ Delete state ----------------------------- */
  const [deleteArmedId, setDeleteArmedId] = useState<number | null>(null);

  /* ---------------------------------------------------------------------- */
  /*  Data fetching                                                         */
  /* ---------------------------------------------------------------------- */

  const refreshAll = useCallback(async () => {
    try {
      const [stateRes, leaderboardRes] = await Promise.all([
        fetch("/api/state", { cache: "no-store" }),
        fetch("/api/admin/leaderboard", { cache: "no-store" }),
      ]);
      if (!stateRes.ok || !leaderboardRes.ok) {
        throw new Error("Failed to fetch admin data");
      }
      const [stateData, leaderboardData] = (await Promise.all([
        stateRes.json(),
        leaderboardRes.json(),
      ])) as [AdminState, LeaderboardResponse];
      setState(stateData);
      setLeaderboard(leaderboardData.leaderboard ?? []);
      setConnected(true);
      setLastUpdated(Date.now());
    } catch {
      setConnected(false);
    }
  }, []);

  // Short polling every 1500ms with no-store on both endpoints.
  useEffect(() => {
    void refreshAll();
    const interval = window.setInterval(() => {
      void refreshAll();
    }, POLL_INTERVAL_MS);

    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void refreshAll();
    };
    document.addEventListener("visibilitychange", refreshWhenVisible);
    window.addEventListener("online", refreshWhenVisible);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.removeEventListener("online", refreshWhenVisible);
    };
  }, [refreshAll]);

  const applyQuestions = useCallback((list: Question[]) => {
    setQuestions(list);
    writeStoredQuestions(list);
  }, []);

  const loadQuestions = useCallback(async () => {
    try {
      const res = await fetch("/api/questions", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to load questions");
      const data = (await res.json()) as { questions: Question[] };
      applyQuestions(data.questions ?? []);
      setQuestionsLoaded(true);
      setQuestionError(null);
    } catch {
      const stored = readStoredQuestions();
      setQuestionsLoaded(true);
      if (stored) {
        setQuestions(stored);
        setQuestionError(
          "Server unreachable — showing the questions saved in this browser. Changes need the server.",
        );
      } else {
        setQuestionError("Could not load questions from the server.");
      }
    }
  }, [applyQuestions]);

  useEffect(() => {
    void loadQuestions();
  }, [loadQuestions]);

  // Auto-disarm the inline reset confirmation after a few seconds.
  useEffect(() => {
    if (!resetArmed) return;
    const timeout = window.setTimeout(() => setResetArmed(false), 6000);
    return () => window.clearTimeout(timeout);
  }, [resetArmed]);

  // Auto-disarm an inline delete confirmation.
  useEffect(() => {
    if (deleteArmedId === null) return;
    const timeout = window.setTimeout(() => setDeleteArmedId(null), 5000);
    return () => window.clearTimeout(timeout);
  }, [deleteArmedId]);

  // Reset the "Copied" label back to "Copy".
  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  /* ---------------------------------------------------------------------- */
  /*  Race control                                                          */
  /* ---------------------------------------------------------------------- */

  const handleAction = useCallback(
    async (action: ControlAction) => {
      setActionPending(action);
      setControlError(null);
      try {
        const res = await fetch("/api/admin/control", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ action }),
        });
        const data = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        if (!res.ok) {
          setControlError(data?.error ?? `Action failed (${res.status}).`);
          return;
        }
        await refreshAll();
      } catch {
        setControlError(
          "Could not reach the server. Check the connection and try again.",
        );
      } finally {
        setActionPending(null);
      }
    },
    [refreshAll],
  );

  const handleControlClick = (action: ControlAction) => {
    if (action === "reset") {
      setResetArmed(true);
      return;
    }
    void handleAction(action);
  };

  const confirmReset = () => {
    setResetArmed(false);
    void handleAction("reset");
  };

  /* ---------------------------------------------------------------------- */
  /*  Leaderboard export                                                    */
  /* ---------------------------------------------------------------------- */

  const totalQuestions = state?.total_questions ?? 0;

  const handleDownloadCsv = () => {
    const csv = buildLeaderboardCsv(leaderboard, totalQuestions);
    const blob = new Blob(["\uFEFF", csv], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `leaderboard-session-${state?.session.id ?? "current"}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  /* ---------------------------------------------------------------------- */
  /*  Question manager actions                                              */
  /* ---------------------------------------------------------------------- */

  const handleAddQuestion = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const validationError = validateQuestionForm(form);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setFormSaving(true);
    try {
      const res = await fetch("/api/questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          prompt: form.prompt.trim(),
          option_a: form.option_a.trim(),
          option_b: form.option_b.trim(),
          option_c: form.option_c.trim(),
          option_d:
            form.optionCount === 4 && form.option_d.trim()
              ? form.option_d.trim()
              : null,
          correct_option: form.correct_option,
          time_limit_sec: Number(form.time_limit_sec),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        setFormError(data?.error ?? `Could not add question (${res.status}).`);
        return;
      }
      setForm({ ...EMPTY_QUESTION_FORM });
      setFormSuccess("Question added successfully.");
      await loadQuestions();
      void refreshAll();
    } catch {
      setFormError("Could not reach the server to add the question.");
    } finally {
      setFormSaving(false);
    }
  };

  const startEdit = (question: Question) => {
    setEditingId(question.id);
    setEditError(null);
    setEditForm({
      prompt: question.prompt,
      option_a: question.option_a,
      option_b: question.option_b,
      option_c: question.option_c,
      option_d: question.option_d ?? "",
      optionCount: question.option_d && question.option_d.trim() ? 4 : 3,
      correct_option: question.correct_option,
      time_limit_sec: String(question.time_limit_sec),
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditError(null);
  };

  const handleSaveEdit = async (id: number) => {
    setEditError(null);
    const validationError = validateQuestionForm(editForm);
    if (validationError) {
      setEditError(validationError);
      return;
    }

    setQuestionBusy(true);
    try {
      const res = await fetch("/api/questions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          id,
          prompt: editForm.prompt.trim(),
          option_a: editForm.option_a.trim(),
          option_b: editForm.option_b.trim(),
          option_c: editForm.option_c.trim(),
          option_d:
            editForm.optionCount === 4 && editForm.option_d.trim()
              ? editForm.option_d.trim()
              : null,
          correct_option: editForm.correct_option,
          time_limit_sec: Number(editForm.time_limit_sec),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        questions?: Question[];
        error?: string;
      } | null;
      if (!res.ok) {
        setEditError(data?.error ?? `Could not save question (${res.status}).`);
        return;
      }
      if (data?.questions) {
        applyQuestions(data.questions);
      } else {
        await loadQuestions();
      }
      setEditingId(null);
      void refreshAll();
    } catch {
      setEditError("Could not reach the server to save the question.");
    } finally {
      setQuestionBusy(false);
    }
  };

  const moveQuestion = async (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= questions.length || questionBusy) return;

    const previous = questions;
    const reordered = [...questions];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);
    setQuestions(reordered);
    setQuestionBusy(true);
    setQuestionError(null);

    try {
      const res = await fetch("/api/questions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ order: reordered.map((q) => q.id) }),
      });
      const data = (await res.json().catch(() => null)) as {
        questions?: Question[];
        error?: string;
      } | null;
      if (!res.ok) {
        setQuestions(previous);
        setQuestionError(
          data?.error ?? `Could not reorder questions (${res.status}).`,
        );
        return;
      }
      if (data?.questions) applyQuestions(data.questions);
    } catch {
      setQuestions(previous);
      setQuestionError("Could not reach the server to reorder questions.");
    } finally {
      setQuestionBusy(false);
    }
  };

  const handleDeleteQuestion = async (id: number) => {
    if (questionBusy) return;
    setDeleteArmedId(null);
    setQuestionBusy(true);
    setQuestionError(null);
    try {
      const res = await fetch(
        `/api/questions?id=${encodeURIComponent(String(id))}`,
        { method: "DELETE", cache: "no-store" },
      );
      const data = (await res.json().catch(() => null)) as {
        questions?: Question[];
        error?: string;
      } | null;
      if (!res.ok) {
        setQuestionError(
          data?.error ?? `Could not delete question (${res.status}).`,
        );
        return;
      }
      if (data?.questions) {
        applyQuestions(data.questions);
      } else {
        await loadQuestions();
      }
      if (editingId === id) setEditingId(null);
      void refreshAll();
    } catch {
      setQuestionError("Could not reach the server to delete the question.");
    } finally {
      setQuestionBusy(false);
    }
  };

  /* ---------------------------------------------------------------------- */
  /*  Derived values                                                        */
  /* ---------------------------------------------------------------------- */

  const status = state?.session.status ?? null;
  const noQuestions = totalQuestions === 0;
  const joinUrl = state?.join_url ?? "";

  const statusBadge = useMemo(() => {
    if (!state) {
      return {
        label: "Connecting...",
        className:
          "border-slate-500/30 bg-slate-500/10 text-slate-300",
        pulse: false,
      };
    }
    if (state.session.status === "active") {
      return {
        label: "Active — self-paced",
        className:
          "border-emerald-400/40 bg-emerald-500/15 text-emerald-200",
        pulse: true,
      };
    }
    if (state.session.status === "finished") {
      return {
        label: "Finished",
        className: "border-amber-400/40 bg-amber-500/15 text-amber-200",
        pulse: false,
      };
    }
    return {
      label: "Lobby",
      className: "border-indigo-400/40 bg-indigo-500/15 text-indigo-200",
      pulse: false,
    };
  }, [state]);

  const handleCopyUrl = async () => {
    if (!joinUrl) return;
    const ok = await copyTextToClipboard(joinUrl);
    if (ok) setCopied(true);
  };

  const handleLogout = async () => {
    try {
      await fetch("/api/admin/logout", { method: "POST", cache: "no-store" });
    } finally {
      window.location.href = "/admin/login";
    }
  };

  /* ---------------------------------------------------------------------- */
  /*  Render                                                                */
  /* ---------------------------------------------------------------------- */

  return (
    <main className="relative min-h-[100dvh] w-full overflow-x-hidden bg-[#070b18] text-slate-100">
      {/* Ambient background glows */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="absolute -left-24 -top-32 h-80 w-80 rounded-full bg-indigo-600/25 blur-3xl" />
        <div className="absolute -right-24 top-1/3 h-80 w-80 rounded-full bg-fuchsia-600/15 blur-3xl" />
        <div className="absolute -bottom-32 left-1/4 h-80 w-80 rounded-full bg-cyan-500/10 blur-3xl" />
      </div>

      {/* ------------------------------- Top bar ------------------------------ */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#070b18]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3 lg:px-8">
          <div className="flex flex-wrap items-center gap-3">
            <div className="mr-auto flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-linear-to-br from-amber-400 to-orange-500 text-lg font-black text-slate-950 shadow-lg shadow-orange-500/30">
                Q
              </div>
              <div>
                <h1 className="text-lg font-black leading-tight tracking-tight text-white sm:text-xl">
                  Quiz Race Admin
                </h1>
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-400">
                  Host Dashboard
                </p>
              </div>
            </div>

            {/* Status badge */}
            <div
              className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-bold transition-colors duration-300 ${statusBadge.className}`}
              role="status"
              aria-live="polite"
            >
              {statusBadge.pulse && (
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                </span>
              )}
              {statusBadge.label}
            </div>

            {/* Joined player count */}
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-3.5 py-1.5 text-sm font-semibold text-slate-200">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-4 w-4 text-indigo-300"
                aria-hidden="true"
              >
                <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
                <path d="M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
              <span className="tabular-nums text-white">
                {state?.joined_players ?? 0}
              </span>
              <span className="text-slate-400">joined</span>
            </div>

            {/* Connection indicator */}
            <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
              <span
                className={`h-2 w-2 rounded-full ${
                  connected ? "bg-emerald-400" : "animate-pulse bg-rose-400"
                }`}
                aria-hidden="true"
              />
              <span className={connected ? "text-slate-400" : "text-rose-300"}>
                {connected ? "Live" : "Reconnecting..."}
              </span>
              {lastUpdated && connected && (
                <span className="hidden text-slate-500 sm:inline">
                  ·{" "}
                  {new Date(lastUpdated).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  })}
                </span>
              )}
            </div>

            <a
              href="/"
              target="_blank"
              rel="noreferrer"
              className="rounded-lg border border-white/10 px-2.5 py-1.5 text-xs font-semibold text-slate-300 transition hover:border-white/25 hover:text-white"
            >
              Open player view ↗
            </a>

            <button
              type="button"
              onClick={() => void handleLogout()}
              className="touch-manipulation rounded-lg border border-white/10 px-2.5 py-1.5 text-xs font-semibold text-slate-300 transition hover:border-rose-400/40 hover:text-rose-200 active:scale-95"
            >
              Lock Admin
            </button>
          </div>

          {/* Action buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {resetArmed ? (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-400/40 bg-rose-500/10 px-3 py-1.5">
                <span className="text-sm font-semibold text-rose-100">
                  Reset session? Players and answers will be wiped.
                </span>
                <button
                  type="button"
                  onClick={confirmReset}
                  disabled={actionPending !== null}
                  className="touch-manipulation rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-rose-400 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Yes, reset
                </button>
                <button
                  type="button"
                  onClick={() => setResetArmed(false)}
                  className="touch-manipulation rounded-lg border border-white/15 px-3 py-1.5 text-xs font-bold text-slate-200 transition hover:border-white/30 active:scale-95"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => handleControlClick("start")}
                  disabled={
                    actionPending !== null ||
                    !state ||
                    noQuestions ||
                    status === "active"
                  }
                  title={
                    status === "active"
                      ? "Race is already active"
                      : "Start the race — players answer all questions at their own pace"
                  }
                  className="touch-manipulation inline-flex items-center justify-center gap-2 rounded-xl bg-linear-to-r from-emerald-400 to-teal-500 px-4 py-2.5 text-sm font-extrabold text-slate-950 shadow-lg shadow-emerald-500/20 transition-all duration-150 hover:from-emerald-300 hover:to-teal-400 active:scale-95 disabled:cursor-not-allowed disabled:from-slate-600 disabled:to-slate-700 disabled:text-slate-400 disabled:shadow-none disabled:active:scale-100"
                >
                  {actionPending === "start" ? "Starting..." : "Start Race"}
                </button>

                <button
                  type="button"
                  onClick={() => handleControlClick("end")}
                  disabled={
                    actionPending !== null || !state || status !== "active"
                  }
                  title="End the race and show final results"
                  className="touch-manipulation inline-flex items-center justify-center gap-2 rounded-xl border border-rose-400/40 bg-rose-500/15 px-4 py-2.5 text-sm font-extrabold text-rose-200 transition-all duration-150 hover:bg-rose-500/25 active:scale-95 disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/5 disabled:text-slate-500 disabled:active:scale-100"
                >
                  {actionPending === "end" ? "Ending..." : "End Race"}
                </button>

                <button
                  type="button"
                  onClick={() => handleControlClick("reset")}
                  disabled={actionPending !== null}
                  title="Wipe the current race and start a fresh lobby"
                  className="touch-manipulation inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] px-4 py-2.5 text-sm font-bold text-slate-300 transition-all duration-150 hover:border-rose-400/40 hover:text-rose-200 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100"
                >
                  Reset Session
                </button>
              </>
            )}

            {!state && (
              <span className="text-xs font-medium text-slate-400">
                Loading race state...
              </span>
            )}
          </div>

          {controlError && (
            <div
              role="alert"
              className="animate-fade-in flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm font-medium text-rose-200"
            >
              <span>{controlError}</span>
              <button
                type="button"
                onClick={() => setControlError(null)}
                className="text-xs font-bold text-rose-300 hover:text-white"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>
      </header>

      {!connected && (
        <div
          role="alert"
          className="mx-auto mt-3 max-w-7xl px-4 lg:px-8"
        >
          <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-2.5 text-sm font-semibold text-amber-200">
            Connection lost — retrying every 1.5 seconds. Race state will
            refresh automatically when the server is back.
          </div>
        </div>
      )}

      {/* ------------------------------- Content ------------------------------ */}
      <div className="relative z-10 mx-auto grid w-full max-w-7xl gap-5 px-4 py-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:px-8 lg:py-6">
        {/* Main panel */}
        <section className="min-w-0">
          {/* Tabs */}
          <div className="mb-4 inline-flex rounded-2xl border border-white/10 bg-white/[0.04] p-1.5">
            <button
              type="button"
              onClick={() => setTab("leaderboard")}
              className={`touch-manipulation rounded-xl px-4 py-2 text-sm font-bold transition-all duration-200 ${
                tab === "leaderboard"
                  ? "bg-white/10 text-white shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Leaderboard
              <span className="ml-2 rounded-full bg-white/10 px-2 py-0.5 text-xs tabular-nums text-slate-300">
                {leaderboard.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setTab("questions")}
              className={`touch-manipulation rounded-xl px-4 py-2 text-sm font-bold transition-all duration-200 ${
                tab === "questions"
                  ? "bg-white/10 text-white shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Questions
              <span className="ml-2 rounded-full bg-white/10 px-2 py-0.5 text-xs tabular-nums text-slate-300">
                {questions.length}
              </span>
            </button>
          </div>

          {/* --------------------------- Leaderboard tab -------------------------- */}
          {tab === "leaderboard" && (
            <div className="animate-fade-in overflow-hidden rounded-3xl border border-white/10 bg-white/[0.04] shadow-2xl shadow-black/30 backdrop-blur-xl">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-4 sm:px-5">
                <div>
                  <h2 className="text-base font-extrabold text-white sm:text-lg">
                    Live Leaderboard
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Ranked by correct answers, then total response time.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadCsv}
                  disabled={leaderboard.length === 0}
                  className="touch-manipulation inline-flex items-center gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3.5 py-2 text-sm font-bold text-emerald-200 transition-all duration-150 hover:bg-emerald-500/20 active:scale-95 disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/5 disabled:text-slate-500 disabled:active:scale-100"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-4 w-4"
                    aria-hidden="true"
                  >
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <path d="m7 10 5 5 5-5" />
                    <path d="M12 15V3" />
                  </svg>
                  Download CSV
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="text-[11px] uppercase tracking-[0.14em] text-slate-400">
                      <th className="w-16 px-4 py-3 font-bold sm:px-5">
                        Rank
                      </th>
                      <th className="px-3 py-3 font-bold">Player Name</th>
                      <th className="w-28 px-3 py-3 font-bold">Correct</th>
                      <th className="w-32 px-3 py-3 font-bold">Total Time</th>
                      <th className="px-3 py-3 pr-5 font-bold">
                        Per-Question Time
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaderboard.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="px-5 py-12 text-center text-sm text-slate-400"
                        >
                          {state
                            ? "No players have joined yet. Share the QR code or URL so players can join the lobby."
                            : "Loading leaderboard..."}
                        </td>
                      </tr>
                    ) : (
                      leaderboard.map((entry, index) => {
                        const rank = index + 1;
                        const rowHighlight =
                          rank === 1
                            ? "border-l-amber-300/80 bg-amber-400/[0.09] hover:bg-amber-400/[0.13]"
                            : rank === 2
                              ? "border-l-slate-300/70 bg-slate-300/[0.07] hover:bg-slate-300/[0.11]"
                              : rank === 3
                                ? "border-l-orange-400/70 bg-orange-400/[0.07] hover:bg-orange-400/[0.11]"
                                : "border-l-transparent hover:bg-white/[0.03]";
                        const rankBadge =
                          rank === 1
                            ? "bg-linear-to-br from-amber-300 to-amber-500 text-slate-950 shadow-md shadow-amber-500/30"
                            : rank === 2
                              ? "bg-linear-to-br from-slate-200 to-slate-400 text-slate-900 shadow-md shadow-slate-400/20"
                              : rank === 3
                                ? "bg-linear-to-br from-orange-300 to-orange-500 text-slate-950 shadow-md shadow-orange-500/20"
                                : "bg-white/10 text-slate-300";

                        return (
                          <tr
                            key={entry.player_id}
                            className={`border-t border-l-4 border-white/5 transition-colors duration-500 ease-out ${rowHighlight}`}
                          >
                            <td className="px-4 py-3 sm:px-5">
                              <span
                                className={`inline-flex h-8 w-8 items-center justify-center rounded-full text-xs font-black tabular-nums transition-all duration-500 ${rankBadge}`}
                              >
                                {rank}
                              </span>
                            </td>
                            <td className="max-w-[220px] px-3 py-3">
                              <span className="block truncate font-bold text-white">
                                {entry.name}
                              </span>
                            </td>
                            <td className="px-3 py-3">
                              <span className="font-bold tabular-nums text-white">
                                {entry.correct_count} / {totalQuestions}
                              </span>
                              <span className="block text-[11px] font-medium text-slate-400">
                                {entry.answered_count} answered
                              </span>
                            </td>
                            <td className="px-3 py-3">
                              <span
                                className={`font-bold tabular-nums ${
                                  rank <= 3 ? "text-amber-100" : "text-slate-200"
                                }`}
                              >
                                {formatSeconds(entry.total_time_ms)}
                              </span>
                            </td>
                            <td className="px-3 py-3 pr-5">
                              {entry.per_question.length === 0 ? (
                                <span className="text-xs text-slate-500">
                                  No answers yet
                                </span>
                              ) : (
                                <div className="flex flex-wrap gap-1.5">
                                  {[...entry.per_question]
                                    .sort(
                                      (a, b) =>
                                        a.order_index - b.order_index ||
                                        a.question_id - b.question_id,
                                    )
                                    .map((item) => {
                                      const correct = item.is_correct === 1;
                                      return (
                                        <span
                                          key={item.question_id}
                                          title={`Question ${
                                            item.order_index + 1
                                          } · ${
                                            correct ? "Correct" : "Incorrect"
                                          } · ${formatSeconds(
                                            item.response_time_ms,
                                          )}`}
                                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                                            correct
                                              ? "border-emerald-400/30 bg-emerald-500/15 text-emerald-200"
                                              : "border-rose-400/25 bg-rose-500/10 text-rose-200/80"
                                          }`}
                                        >
                                          <span aria-hidden="true">
                                            {correct ? "✓" : "✗"}
                                          </span>
                                          <span className="sr-only">
                                            {correct ? "Correct" : "Incorrect"}
                                            , Question {item.order_index + 1}:
                                          </span>
                                          {(item.response_time_ms / 1000).toFixed(
                                            1,
                                          )}
                                          s
                                        </span>
                                      );
                                    })}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ---------------------------- Questions tab -------------------------- */}
          {tab === "questions" && (
            <div className="animate-fade-in grid gap-5">
              {/* Add new question */}
              <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-4 shadow-2xl shadow-black/30 backdrop-blur-xl sm:p-5">
                <div className="mb-4">
                  <h2 className="text-base font-extrabold text-white sm:text-lg">
                    Add New Question
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    New questions are appended to the end of the race order.
                  </p>
                </div>

                <form onSubmit={handleAddQuestion} className="grid gap-4">
                  <QuestionFields
                    value={form}
                    onChange={setForm}
                    idPrefix="add-question"
                    disabled={formSaving}
                  />

                  {formError && (
                    <p
                      role="alert"
                      className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm font-medium text-rose-200"
                    >
                      {formError}
                    </p>
                  )}
                  {formSuccess && (
                    <p
                      role="status"
                      className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-sm font-medium text-emerald-200"
                    >
                      {formSuccess}
                    </p>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={formSaving}
                      className="touch-manipulation inline-flex items-center justify-center gap-2 rounded-xl bg-linear-to-r from-amber-400 to-orange-500 px-5 py-2.5 text-sm font-extrabold text-slate-950 shadow-lg shadow-orange-500/20 transition-all duration-150 hover:from-amber-300 hover:to-orange-400 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100"
                    >
                      {formSaving ? "Adding..." : "Add Question"}
                    </button>
                  </div>
                </form>
              </div>

              {/* Existing questions */}
              <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-4 shadow-2xl shadow-black/30 backdrop-blur-xl sm:p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-extrabold text-white sm:text-lg">
                      Existing Questions
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-400">
                      Edit prompts, answers, or time limits. Order is the race
                      order.
                    </p>
                  </div>
                  <span className="rounded-full border border-white/10 bg-white/[0.06] px-3 py-1 text-xs font-bold tabular-nums text-slate-300">
                    {questions.length}{" "}
                    {questions.length === 1 ? "question" : "questions"}
                  </span>
                </div>

                {questionError && (
                  <div
                    role="alert"
                    className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm font-medium text-rose-200"
                  >
                    <span>{questionError}</span>
                    <button
                      type="button"
                      onClick={() => setQuestionError(null)}
                      className="text-xs font-bold text-rose-300 hover:text-white"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                {!questionsLoaded ? (
                  <p className="py-8 text-center text-sm text-slate-400">
                    Loading questions...
                  </p>
                ) : questions.length === 0 ? (
                  <p className="rounded-2xl border border-dashed border-white/15 px-4 py-8 text-center text-sm text-slate-400">
                    No questions yet. Add your first question above to get the
                    race started.
                  </p>
                ) : (
                  <ol className="grid gap-3">
                    {questions.map((question, index) => {
                      const isEditing = editingId === question.id;
                      return (
                        <li
                          key={question.id}
                          className="rounded-2xl border border-white/10 bg-slate-950/40 p-4 transition-colors duration-300"
                        >
                          {isEditing ? (
                            <div className="grid gap-3">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold uppercase tracking-[0.16em] text-indigo-300">
                                  Editing Question #{index + 1}
                                </span>
                                <button
                                  type="button"
                                  onClick={cancelEdit}
                                  disabled={questionBusy}
                                  className={`${SMALL_BUTTON_CLASS} border-white/15 text-slate-300 hover:border-white/30 disabled:opacity-40`}
                                >
                                  Close
                                </button>
                              </div>

                              <QuestionFields
                                value={editForm}
                                onChange={setEditForm}
                                idPrefix={`edit-question-${question.id}`}
                                disabled={questionBusy}
                              />

                              {editError && (
                                <p
                                  role="alert"
                                  className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm font-medium text-rose-200"
                                >
                                  {editError}
                                </p>
                              )}

                              <div className="flex flex-wrap justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={cancelEdit}
                                  disabled={questionBusy}
                                  className={`${SMALL_BUTTON_CLASS} border-white/15 px-3.5 py-2 text-slate-300 hover:border-white/30`}
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleSaveEdit(question.id)
                                  }
                                  disabled={questionBusy}
                                  className="touch-manipulation inline-flex items-center justify-center rounded-lg bg-linear-to-r from-emerald-400 to-teal-500 px-4 py-2 text-xs font-extrabold text-slate-950 transition hover:from-emerald-300 hover:to-teal-400 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100"
                                >
                                  {questionBusy
                                    ? "Saving..."
                                    : "Save Changes"}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="rounded-lg bg-indigo-500/20 px-2 py-0.5 text-xs font-black tabular-nums text-indigo-200">
                                    #{index + 1}
                                  </span>
                                  <span className="rounded-lg border border-white/10 bg-white/[0.06] px-2 py-0.5 text-xs font-bold tabular-nums text-slate-300">
                                    ⏱ {question.time_limit_sec}s
                                  </span>
                                </div>

                                <p className="mt-2 break-words text-sm font-bold leading-snug text-white sm:text-base">
                                  {question.prompt}
                                </p>

                                <div className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
                                  {OPTIONS.slice(
                                    0,
                                    question.option_d && question.option_d.trim()
                                      ? 4
                                      : 3,
                                  ).map((option) => {
                                    const isCorrect =
                                      question.correct_option === option;
                                    return (
                                      <div
                                        key={option}
                                        className={`flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                                          isCorrect
                                            ? "border-emerald-400/35 bg-emerald-500/10 text-emerald-100"
                                            : "border-white/5 bg-white/[0.03] text-slate-300"
                                        }`}
                                      >
                                        <span
                                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded text-[10px] font-black ${
                                            isCorrect
                                              ? "bg-emerald-400 text-slate-950"
                                              : "bg-white/10 text-slate-300"
                                          }`}
                                        >
                                          {option}
                                        </span>
                                        <span className="min-w-0 flex-1 break-words">
                                          {question[OPTION_FIELDS[option]]}
                                        </span>
                                        {isCorrect && (
                                          <span className="shrink-0 text-[10px] font-black uppercase tracking-wider text-emerald-300">
                                            ✓
                                          </span>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>

                              <div className="flex shrink-0 flex-wrap items-center gap-1.5 lg:max-w-[190px] lg:justify-end">
                                <button
                                  type="button"
                                  onClick={() => startEdit(question)}
                                  disabled={questionBusy}
                                  className={`${SMALL_BUTTON_CLASS} border-indigo-400/30 bg-indigo-500/10 text-indigo-200 hover:bg-indigo-500/20`}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void moveQuestion(index, -1)}
                                  disabled={questionBusy || index === 0}
                                  aria-label={`Move question ${index + 1} up`}
                                  className={`${SMALL_BUTTON_CLASS} border-white/10 bg-white/[0.04] text-slate-300 hover:border-white/25 hover:text-white`}
                                >
                                  ↑ Up
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void moveQuestion(index, 1)}
                                  disabled={
                                    questionBusy ||
                                    index === questions.length - 1
                                  }
                                  aria-label={`Move question ${index + 1} down`}
                                  className={`${SMALL_BUTTON_CLASS} border-white/10 bg-white/[0.04] text-slate-300 hover:border-white/25 hover:text-white`}
                                >
                                  ↓ Down
                                </button>

                                {deleteArmedId === question.id ? (
                                  <span className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleDeleteQuestion(question.id)
                                      }
                                      disabled={questionBusy}
                                      className="touch-manipulation rounded-lg bg-rose-500 px-2.5 py-1.5 text-xs font-bold text-white transition hover:bg-rose-400 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                      Confirm
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setDeleteArmedId(null)}
                                      className={`${SMALL_BUTTON_CLASS} border-white/15 text-slate-300 hover:border-white/30`}
                                    >
                                      Cancel
                                    </button>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDeleteArmedId(question.id)
                                    }
                                    disabled={questionBusy}
                                    className={`${SMALL_BUTTON_CLASS} border-rose-400/25 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20`}
                                  >
                                    Delete
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Sidebar: QR join panel */}
        <aside className="min-w-0 lg:sticky lg:top-[8.75rem] lg:self-start">
          <div className="overflow-hidden rounded-3xl border border-white/10 bg-white/[0.04] shadow-2xl shadow-black/30 backdrop-blur-xl">
            <button
              type="button"
              onClick={() => setQrOpen((open) => !open)}
              aria-expanded={qrOpen}
              aria-controls="qr-join-panel"
              className="flex w-full touch-manipulation items-center justify-between gap-3 px-4 py-4 text-left transition hover:bg-white/[0.03] sm:px-5"
            >
              <div>
                <h2 className="text-base font-extrabold text-white sm:text-lg">
                  Join the Race
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Scan the QR code or type the URL.
                </p>
              </div>
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.06] text-slate-300 transition-transform duration-300 ${
                  qrOpen ? "rotate-180" : ""
                }`}
                aria-hidden="true"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-4 w-4"
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </span>
            </button>

            {qrOpen && (
              <div
                id="qr-join-panel"
                className="animate-fade-in border-t border-white/10 px-4 pb-5 pt-4 sm:px-5"
              >
                {joinUrl ? (
                  <>
                    <div className="mx-auto w-fit rounded-2xl bg-white p-3 shadow-lg shadow-black/30 ring-4 ring-white/10">
                      <QRCodeSVG
                        value={joinUrl}
                        size={232}
                        level="M"
                        marginSize={2}
                        bgColor="#ffffff"
                        fgColor="#0b1220"
                        title={`QR code to join at ${joinUrl}`}
                        className="block h-auto w-full max-w-[232px]"
                      />
                    </div>

                    <div className="mt-4 rounded-2xl border border-white/10 bg-slate-950/60 px-3 py-3 text-center">
                      <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-slate-400">
                        Join URL
                      </p>
                      <p className="mt-1 select-all break-all text-lg font-black leading-snug tracking-tight text-white sm:text-xl">
                        {joinUrl}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleCopyUrl()}
                      className="mt-3 flex w-full touch-manipulation items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-sm font-bold text-slate-200 transition hover:border-white/25 hover:bg-white/[0.08] active:scale-95"
                    >
                      {copied ? "✓ Copied!" : "Copy URL"}
                    </button>
                  </>
                ) : (
                  <div className="flex flex-col items-center gap-3 py-8 text-center">
                    <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-indigo-400" />
                    <p className="text-sm font-medium text-slate-400">
                      Waiting for server to report the LAN address...
                    </p>
                  </div>
                )}

                <p className="mt-3 text-center text-xs leading-relaxed text-slate-500">
                  Players on the same Wi-Fi can scan this with their phone
                  camera or open the URL in any browser.
                </p>
              </div>
            )}
          </div>
        </aside>
      </div>
    </main>
  );
}
