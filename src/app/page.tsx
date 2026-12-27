"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";

/* -------------------------------------------------------------------------- */
/*  Types                                                                     */
/* -------------------------------------------------------------------------- */

type SessionStatus = "lobby" | "active" | "finished";
type Option = "A" | "B" | "C" | "D";
type Connection = "online" | "reconnecting";

interface PublicQuestion {
  id: number;
  prompt: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string | null;
  time_limit_sec: number;
  order_index: number;
}

interface StatePayload {
  session: {
    id: number;
    status: SessionStatus;
    current_question_index: number;
    question_started_at: number | null;
  };
  server_now: number;
  total_questions: number;
  active_question: PublicQuestion | null;
  joined_players: number;
  join_url?: string;
  player_answered?: boolean;
  player_question_index?: number | null;
  active_question_started_at?: number | null;
  player_finished?: boolean;
}

interface Player {
  id: string;
  name: string;
  /** Session the player_id belongs to; used to detect a host "reset". */
  sessionId: number | null;
}

interface JoinResponse {
  player_id: string;
  name: string;
  session_id: number;
}

/* -------------------------------------------------------------------------- */
/*  Constants                                                                 */
/* -------------------------------------------------------------------------- */

const STORAGE_KEYS = {
  id: "quizrace.player_id",
  name: "quizrace.player_name",
  session: "quizrace.session_id",
} as const;

const POLL_INTERVAL_MS = 1500;

const OPTION_STYLES: Record<
  Option,
  { idle: string; badge: string; selectedBadge: string; selected: string }
> = {
  A: {
    idle: "border-rose-400/25 bg-rose-500/10 text-rose-50 hover:border-rose-300/50 hover:bg-rose-500/20",
    badge: "bg-rose-500 text-white",
    selectedBadge: "bg-white text-rose-600",
    selected: "border-rose-300 bg-rose-500/30 text-white shadow-lg shadow-rose-500/20",
  },
  B: {
    idle: "border-sky-400/25 bg-sky-500/10 text-sky-50 hover:border-sky-300/50 hover:bg-sky-500/20",
    badge: "bg-sky-500 text-white",
    selectedBadge: "bg-white text-sky-600",
    selected: "border-sky-300 bg-sky-500/30 text-white shadow-lg shadow-sky-500/20",
  },
  C: {
    idle: "border-amber-400/25 bg-amber-500/10 text-amber-50 hover:border-amber-300/50 hover:bg-amber-500/20",
    badge: "bg-amber-500 text-slate-950",
    selectedBadge: "bg-white text-amber-600",
    selected: "border-amber-300 bg-amber-500/30 text-white shadow-lg shadow-amber-500/20",
  },
  D: {
    idle: "border-emerald-400/25 bg-emerald-500/10 text-emerald-50 hover:border-emerald-300/50 hover:bg-emerald-500/20",
    badge: "bg-emerald-500 text-white",
    selectedBadge: "bg-white text-emerald-600",
    selected: "border-emerald-300 bg-emerald-500/30 text-white shadow-lg shadow-emerald-500/20",
  },
};

const CONFETTI_COLORS = ["#fbbf24", "#f472b6", "#34d399", "#60a5fa", "#c084fc"];
const CONFETTI = Array.from({ length: 18 }, (_, i) => ({
  left: (i * 37 + 9) % 100,
  delay: ((i * 53) % 24) / 10,
  duration: 3.2 + ((i * 29) % 20) / 10,
  color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
  size: 6 + ((i * 7) % 6),
  drift: ((i * 23) % 60) - 30,
  round: i % 3 === 0,
}));

/* -------------------------------------------------------------------------- */
/*  Small helpers                                                             */
/* -------------------------------------------------------------------------- */

function getOptionText(question: PublicQuestion, option: Option): string {
  switch (option) {
    case "A":
      return question.option_a;
    case "B":
      return question.option_b;
    case "C":
      return question.option_c;
    case "D":
      return question.option_d ?? "";
  }
}

function getAvailableOptions(question: PublicQuestion): Option[] {
  return question.option_d && question.option_d.trim()
    ? ["A", "B", "C", "D"]
    : ["A", "B", "C"];
}

function readStoredPlayer(): Player | null {
  try {
    const id = window.localStorage.getItem(STORAGE_KEYS.id);
    const name = window.localStorage.getItem(STORAGE_KEYS.name);
    if (!id || !name) return null;
    const sessionId = Number(window.localStorage.getItem(STORAGE_KEYS.session));
    return {
      id,
      name,
      sessionId: Number.isInteger(sessionId) && sessionId > 0 ? sessionId : null,
    };
  } catch {
    return null;
  }
}

function storePlayer(player: Player | null): void {
  try {
    if (!player) {
      window.localStorage.removeItem(STORAGE_KEYS.id);
      window.localStorage.removeItem(STORAGE_KEYS.name);
      window.localStorage.removeItem(STORAGE_KEYS.session);
      return;
    }
    window.localStorage.setItem(STORAGE_KEYS.id, player.id);
    window.localStorage.setItem(STORAGE_KEYS.name, player.name);
    window.localStorage.setItem(
      STORAGE_KEYS.session,
      player.sessionId === null ? "" : String(player.sessionId),
    );
  } catch {
    // Storage can be unavailable (private mode / quota). The app still works
    // for this tab; the player just won't be restored after a refresh.
  }
}

/* -------------------------------------------------------------------------- */
/*  Icons (inline SVG, no external assets)                                    */
/* -------------------------------------------------------------------------- */

function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg
      className={`animate-spin ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeWidth="3"
        className="opacity-25"
      />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function TrophyIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M8 21h8" />
      <path d="M12 17v4" />
      <path d="M7 4h10v5a5 5 0 0 1-10 0V4Z" />
      <path d="M7 6H4v1a3 3 0 0 0 3 3" />
      <path d="M17 6h3v1a3 3 0 0 1-3 3" />
    </svg>
  );
}

function UsersIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function LockIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

function ClockIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function CheckIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="m5 12 5 5L20 7" />
    </svg>
  );
}

function ArrowRightIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  );
}

function BoltIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M13 2 4.5 13.5H11l-1 8.5 8.5-11.5H12l1-8.5Z" />
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/*  Screens                                                                   */
/* -------------------------------------------------------------------------- */

function ReconnectPill({ visible }: { visible: boolean }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-hidden={!visible}
      className={`pointer-events-none fixed left-1/2 top-[max(0.75rem,env(safe-area-inset-top))] z-50 -translate-x-1/2 transition-all duration-300 ease-out ${
        visible ? "translate-y-0 opacity-100" : "-translate-y-3 opacity-0"
      }`}
    >
      <div className="flex items-center gap-2 rounded-full border border-amber-300/30 bg-slate-900/90 px-3.5 py-1.5 text-xs font-semibold text-amber-200 shadow-lg shadow-black/40 backdrop-blur">
        <Spinner className="h-3.5 w-3.5" />
        Reconnecting...
      </div>
    </div>
  );
}

function BootScreen() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-linear-to-br from-amber-400 to-orange-500 shadow-lg shadow-orange-500/30">
        <TrophyIcon className="h-7 w-7 text-slate-950" />
      </div>
    </div>
  );
}

function ConnectingScreen() {
  return (
    <section className="animate-screen-enter flex flex-1 flex-col items-center justify-center gap-4 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.06] text-indigo-300 backdrop-blur">
        <Spinner className="h-7 w-7" />
      </div>
      <div>
        <p className="text-lg font-bold text-white">Getting you back in...</p>
        <p className="mt-1 text-sm text-slate-400">Syncing with the race room</p>
      </div>
    </section>
  );
}

function JoinScreen({
  initialName,
  onJoin,
  joining,
  error,
}: {
  initialName: string;
  onJoin: (name: string) => void;
  joining: boolean;
  error: string | null;
}) {
  const [name, setName] = useState(initialName);
  const trimmed = name.trim();
  const canSubmit = trimmed.length > 0 && !joining;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit) return;
    onJoin(trimmed);
  };

  return (
    <section className="animate-screen-enter flex flex-1 flex-col justify-center py-4">
      <div className="mb-7 text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-linear-to-br from-amber-400 to-orange-500 shadow-lg shadow-orange-500/30">
          <TrophyIcon className="h-8 w-8 text-slate-950" />
        </div>
        <p className="text-[11px] font-bold uppercase tracking-[0.32em] text-amber-300/90">
          LAN Party Edition
        </p>
        <h1 className="mt-1.5 text-4xl font-black tracking-tight text-white">
          Quiz Race
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          Fast fingers. Sharp mind. One winner.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="animate-rise rounded-3xl border border-white/10 bg-white/[0.06] p-5 shadow-2xl shadow-black/40 backdrop-blur-xl"
        style={{ animationDelay: "80ms" }}
      >
        <label
          htmlFor="player-name"
          className="mb-2 block text-sm font-semibold text-slate-200"
        >
          What should we call you?
        </label>
        <input
          id="player-name"
          name="name"
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Enter your name"
          maxLength={40}
          autoFocus
          autoComplete="off"
          autoCapitalize="words"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          disabled={joining}
          className="h-16 w-full rounded-2xl border-2 border-white/10 bg-slate-950/60 px-4 text-lg font-semibold text-white outline-none transition duration-200 placeholder:text-slate-500 focus:border-amber-400 focus:bg-slate-950 focus:ring-4 focus:ring-amber-400/20 disabled:opacity-60"
        />

        {error && (
          <p
            role="alert"
            className="animate-fade-in mt-3 rounded-xl border border-rose-400/20 bg-rose-500/10 px-3 py-2 text-sm font-medium text-rose-200"
          >
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          className="mt-5 flex h-16 w-full touch-manipulation select-none items-center justify-center gap-2 rounded-2xl bg-linear-to-r from-amber-400 to-orange-500 text-lg font-extrabold text-slate-950 shadow-lg shadow-orange-500/30 transition-all duration-150 hover:from-amber-300 hover:to-orange-400 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100"
        >
          {joining ? (
            <>
              <Spinner className="h-5 w-5" />
              Joining...
            </>
          ) : (
            <>
              Join Race
              <ArrowRightIcon className="h-5 w-5" />
            </>
          )}
        </button>

        <p className="mt-4 text-center text-xs text-slate-500">
          No app needed. Just keep this tab open during the race.
        </p>
      </form>
    </section>
  );
}

function LobbyScreen({
  playerName,
  playerCount,
  onSwitchName,
}: {
  playerName: string;
  playerCount: number;
  onSwitchName: () => void;
}) {
  const initial = playerName.trim().charAt(0).toUpperCase() || "?";
  const count = Math.max(1, playerCount);

  return (
    <section className="animate-screen-enter flex flex-1 flex-col justify-center">
      <div className="rounded-3xl border border-white/10 bg-white/[0.06] p-6 text-center shadow-2xl shadow-black/40 backdrop-blur-xl">
        <div className="relative mx-auto mb-6 flex h-24 w-24 items-center justify-center">
          <span className="animate-ring-ping absolute inset-0 rounded-full bg-emerald-400/40" />
          <span
            className="animate-ring-ping absolute inset-0 rounded-full bg-emerald-400/30"
            style={{ animationDelay: "1.2s" }}
          />
          <span className="animate-soft-pulse absolute inset-0 rounded-full bg-emerald-400/30" />
          <span className="relative flex h-20 w-20 items-center justify-center rounded-full border-2 border-emerald-300/60 bg-linear-to-br from-emerald-400 to-teal-600 text-3xl font-black text-white shadow-lg shadow-emerald-500/30">
            {initial}
          </span>
        </div>

        <p className="text-[11px] font-bold uppercase tracking-[0.3em] text-emerald-300">
          You&apos;re in
        </p>
        <h2 className="mt-1 break-words text-3xl font-black leading-tight text-white">
          {playerName}
        </h2>

        <div className="mt-6 flex justify-center">
          <div className="flex items-center gap-2.5 rounded-2xl border border-white/10 bg-slate-950/50 px-5 py-3">
            <UsersIcon className="h-5 w-5 text-indigo-300" />
            <span className="text-2xl font-black tabular-nums text-white">
              {count}
            </span>{" "}
            <span className="text-sm font-medium text-slate-400">
              {count === 1 ? "player in the room" : "players in the room"}
            </span>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-center gap-1 rounded-2xl border border-indigo-400/15 bg-indigo-500/10 px-4 py-3.5 text-sm font-semibold text-indigo-200">
          <span>Waiting for host to start</span>
          <span className="flex items-end gap-1" aria-hidden="true">
            {[0, 1, 2].map((dot) => (
              <span
                key={dot}
                className="animate-dot inline-block h-1.5 w-1.5 rounded-full bg-indigo-300"
                style={{ animationDelay: `${dot * 0.18}s` }}
              />
            ))}
          </span>
        </div>
      </div>

      <button
        type="button"
        onClick={onSwitchName}
        className="mx-auto mt-6 touch-manipulation rounded-full border border-white/10 px-4 py-2 text-xs font-semibold text-slate-400 transition duration-150 hover:border-white/25 hover:text-slate-200 active:scale-95"
      >
        Switch Name
      </button>
    </section>
  );
}

function QuestionScreen({
  question,
  questionNumber,
  totalQuestions,
  deadline,
  playerId,
  initialAnswered,
  onAnswered,
}: {
  question: PublicQuestion;
  questionNumber: number;
  totalQuestions: number;
  deadline: number;
  playerId: string;
  initialAnswered: boolean;
  onAnswered?: () => void;
}) {
  const [selected, setSelected] = useState<Option | null>(null);
  const [pendingOption, setPendingOption] = useState<Option | null>(null);
  const [acked, setAcked] = useState(initialAnswered);
  const [remainingMs, setRemainingMs] = useState(() =>
    Math.max(0, deadline - Date.now()),
  );
  const inFlightRef = useRef(false);
  const answeredRef = useRef(initialAnswered);

  useEffect(() => {
    if (initialAnswered) {
      answeredRef.current = true;
      setAcked(true);
    }
  }, [initialAnswered]);

  // Local countdown ticker. The server remains the source of truth: `deadline`
  // is recomputed from `server_now - question_started_at` on every poll.
  useEffect(() => {
    const tick = () => setRemainingMs(Math.max(0, deadline - Date.now()));
    tick();
    const interval = window.setInterval(tick, 100);
    return () => window.clearInterval(interval);
  }, [deadline]);

  const totalMs = Math.max(1, question.time_limit_sec * 1000);
  const timeUp = remainingMs <= 0;
  const locked = acked || pendingOption !== null || selected !== null || timeUp;

  const send = useCallback(
    async (option: Option) => {
      if (inFlightRef.current || answeredRef.current) {
        if (answeredRef.current) setPendingOption(null);
        return;
      }
      inFlightRef.current = true;
      try {
        const res = await fetch("/api/answer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({
            player_id: playerId,
            question_id: question.id,
            selected_option: option,
          }),
        });
        if (res.ok) {
          answeredRef.current = true;
          setAcked(true);
          setPendingOption(null);
          onAnswered?.();
        } else if (res.status >= 400 && res.status < 500) {
          // Question already moved on (409) or player was replaced (404).
          // Stop retrying; the next state poll resyncs the screen.
          setPendingOption(null);
        }
        // 5xx: keep pendingOption so the retry loop tries again.
      } catch {
        // Network drop: keep pendingOption; the retry loop resubmits when the
        // Wi-Fi comes back. The answer endpoint is idempotent.
      } finally {
        inFlightRef.current = false;
      }
    },
    [playerId, question.id, onAnswered],
  );

  // Retry a pending answer until the server acknowledges it or the question
  // changes (which unmounts this screen).
  useEffect(() => {
    if (!pendingOption) return;
    const interval = window.setInterval(() => {
      void send(pendingOption);
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [pendingOption, send]);

  const handleSelect = (option: Option) => {
    if (locked) return;
    setSelected(option);
    setPendingOption(option);
    void send(option);
  };

  const pct = Math.min(100, Math.max(0, (remainingMs / totalMs) * 100));
  const secondsLeft = Math.max(0, Math.ceil(remainingMs / 1000));
  const urgent = remainingMs > 0 && remainingMs <= 5000;

  const barColor =
    pct > 50
      ? "from-emerald-400 to-teal-400"
      : pct > 25
        ? "from-amber-300 to-orange-400"
        : "from-rose-500 to-red-500";

  const timerPill =
    timeUp || urgent
      ? "border-rose-400/40 bg-rose-500/15 text-rose-200"
      : "border-white/10 bg-white/[0.06] text-slate-100";

  const showTimeUp = timeUp && !selected && !acked;

  return (
    <section className="animate-screen-enter flex flex-1 flex-col">
      {/* Counter + timer */}
      <div className="flex items-center justify-between gap-3">
        <span className="rounded-full border border-white/10 bg-white/[0.06] px-4 py-2 text-sm font-bold tabular-nums text-white">
          Q{questionNumber}{" "}
          <span className="font-semibold text-slate-400">
            / {totalQuestions}
          </span>
        </span>
        <span
          className={`flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm font-bold tabular-nums transition-colors duration-300 ${timerPill}`}
        >
          <ClockIcon className="h-4 w-4" />
          {secondsLeft}s
        </span>
      </div>

      {/* Countdown bar */}
      <div
        className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-white/10"
        role="progressbar"
        aria-label="Time remaining"
        aria-valuemin={0}
        aria-valuemax={question.time_limit_sec}
        aria-valuenow={secondsLeft}
      >
        <div
          className={`relative h-full overflow-hidden rounded-full bg-linear-to-r transition-[width] duration-150 ease-linear ${barColor}`}
          style={{ width: `${pct}%` }}
        >
          {!timeUp && (
            <span className="animate-bar-shine absolute inset-y-0 left-0 w-1/3 rounded-full bg-white/30 blur-[2px]" />
          )}
        </div>
      </div>

      {/* Question */}
      <div className="mt-5 flex-1">
        <div className="animate-rise rounded-3xl border border-white/10 bg-white/[0.06] p-5 shadow-xl shadow-black/30 backdrop-blur-xl">
          <p className="text-[11px] font-bold uppercase tracking-[0.28em] text-indigo-300">
            Question {questionNumber}
          </p>
          <h2 className="mt-2 break-words text-2xl font-extrabold leading-snug tracking-tight text-white sm:text-[1.7rem]">
            {question.prompt}
          </h2>
        </div>

        {/* Options */}
        <div className="mt-4 grid gap-3">
          {getAvailableOptions(question).map((option, index) => {
            const isSelected = selected === option;
            const dimmed = locked && !isSelected;
            const styles = OPTION_STYLES[option];
            return (
              <button
                key={option}
                type="button"
                onClick={() => handleSelect(option)}
                disabled={locked}
                aria-pressed={isSelected}
                className={`animate-rise group flex min-h-[68px] w-full touch-manipulation select-none items-center gap-3.5 rounded-2xl border-2 px-4 py-3 text-left transition-all duration-150 ${
                  isSelected
                    ? `${styles.selected} scale-[1.01]`
                    : dimmed
                      ? "border-white/5 bg-white/[0.03] text-slate-500 opacity-50"
                      : `${styles.idle} active:scale-95`
                } disabled:cursor-default`}
                style={{ animationDelay: `${100 + index * 55}ms` }}
              >
                <span
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-lg font-black transition-colors duration-150 ${
                    isSelected
                      ? styles.selectedBadge
                      : dimmed
                        ? "bg-white/10 text-slate-500"
                        : styles.badge
                  }`}
                >
                  {option}
                </span>
                <span className="min-w-0 flex-1 break-words text-base font-semibold leading-snug">
                  {getOptionText(question, option)}
                </span>
                {isSelected && (
                  <CheckIcon className="animate-fade-in h-5 w-5 shrink-0 text-white" />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Locked / hint footer */}
      <div className="mt-4 min-h-[68px]">
        {locked ? (
          <div
            className="animate-rise flex items-center gap-3 rounded-2xl border border-emerald-400/25 bg-emerald-400/10 px-4 py-3.5"
            role="status"
            aria-live="polite"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-400/20 text-emerald-300">
              {showTimeUp ? (
                <ClockIcon className="h-5 w-5" />
              ) : (
                <LockIcon className="h-5 w-5" />
              )}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-bold leading-tight text-white">
                {showTimeUp ? "Time's Up!" : "Answer Locked In"}
              </p>
              <p className="mt-0.5 text-xs font-medium text-emerald-100/80">
                Waiting for next question...
              </p>
            </div>
            <Spinner className="ml-auto h-4 w-4 shrink-0 text-emerald-300" />
          </div>
        ) : (
          <p className="animate-fade-in pt-3 text-center text-xs font-medium text-slate-400">
            Tap an answer — you only get one shot.
          </p>
        )}
      </div>
    </section>
  );
}

function WaitingScreen() {
  return (
    <section className="animate-screen-enter flex flex-1 flex-col items-center justify-center gap-4 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.06] text-indigo-300 backdrop-blur">
        <Spinner className="h-7 w-7" />
      </div>
      <div>
        <p className="text-lg font-bold text-white">Waiting for the host...</p>
        <p className="mt-1 text-sm text-slate-400">
          The next question will appear here automatically.
        </p>
      </div>
    </section>
  );
}

function FinishedScreen({ playerName }: { playerName: string }) {
  return (
    <section className="animate-screen-enter relative flex flex-1 flex-col justify-center">
      {/* CSS-only confetti */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        {CONFETTI.map((piece, index) => (
          <span
            key={index}
            className="absolute top-0 block"
            style={
              {
                left: `${piece.left}%`,
                width: `${piece.size}px`,
                height: `${piece.round ? piece.size : piece.size * 1.8}px`,
                backgroundColor: piece.color,
                borderRadius: piece.round ? "9999px" : "2px",
                animation: `confetti-fall ${piece.duration}s linear ${piece.delay}s infinite`,
                "--drift": `${piece.drift}px`,
              } as CSSProperties
            }
          />
        ))}
      </div>

      <div className="animate-rise relative rounded-3xl border border-amber-300/20 bg-linear-to-b from-amber-400/15 to-white/[0.04] p-6 text-center shadow-2xl shadow-black/40 backdrop-blur-xl">
        <div className="relative mx-auto flex h-24 w-24 items-center justify-center">
          <span className="animate-soft-pulse absolute inset-0 rounded-full bg-amber-400/30" />
          <span className="relative flex h-20 w-20 items-center justify-center rounded-full bg-linear-to-br from-amber-300 to-orange-500 shadow-lg shadow-orange-500/40">
            <TrophyIcon className="h-10 w-10 text-slate-950" />
          </span>
        </div>

        <p className="mt-5 text-[11px] font-bold uppercase tracking-[0.32em] text-amber-300">
          Race Complete
        </p>
        <h2 className="mt-2 break-words text-3xl font-black leading-tight text-white">
          Thanks for playing,{" "}
          <span className="text-amber-300">{playerName}</span>!
        </h2>
        <p className="mt-3 text-[15px] leading-relaxed text-slate-300">
          The host has the final results on the main screen. Stick around — if
          the host starts a new race, you&apos;ll be reconnected automatically.
        </p>

        <div className="mt-6 flex items-center justify-center gap-2 rounded-2xl border border-white/10 bg-slate-950/40 px-4 py-3 text-sm font-semibold text-amber-200">
          <TrophyIcon className="h-4 w-4 shrink-0" />
          Final results on the host screen
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Page                                                                      */
/* -------------------------------------------------------------------------- */

export default function Home() {
  const [hydrated, setHydrated] = useState(false);
  const [player, setPlayer] = useState<Player | null>(null);
  const [state, setState] = useState<StatePayload | null>(null);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [connection, setConnection] = useState<Connection>("online");
  const [pollTick, setPollTick] = useState(0);

  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joinPrefill, setJoinPrefill] = useState("");

  const playerRef = useRef<Player | null>(null);
  const rejoiningRef = useRef(false);
  const bumpPoll = useCallback(() => setPollTick((tick) => tick + 1), []);

  useEffect(() => {
    playerRef.current = player;
  }, [player]);

  // 1. Restore the saved player identity on load (refresh / phone unlock).
  useEffect(() => {
    const stored = readStoredPlayer();
    if (stored) {
      playerRef.current = stored;
      setPlayer(stored);
    }
    setHydrated(true);
  }, []);

  // Re-poll immediately when the tab becomes visible again or the network
  // comes back, instead of waiting for the next scheduled tick.
  useEffect(() => {
    const bump = () => setPollTick((tick) => tick + 1);
    const onVisibility = () => {
      if (document.visibilityState === "visible") bump();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", bump);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", bump);
    };
  }, []);

  const handleJoin = useCallback(async (name: string) => {
    setJoining(true);
    setJoinError(null);
    try {
      const res = await fetch("/api/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ name }),
      });
      const body = (await res.json().catch(() => null)) as
        | (JoinResponse & { error?: string })
        | { error?: string }
        | null;

      if (!res.ok || !body || !("player_id" in body)) {
        setJoinError(
          (body && "error" in body && body.error) ||
            "Could not join the race. Please try again.",
        );
        return;
      }

      const next: Player = {
        id: body.player_id,
        name: body.name,
        sessionId: body.session_id,
      };
      storePlayer(next);
      playerRef.current = next;
      setJoinPrefill("");
      setState(null);
      setDeadline(null);
      setConnection("online");
      setPlayer(next);
    } catch {
      setJoinError("Can't reach the server. Check your Wi-Fi and try again.");
    } finally {
      setJoining(false);
    }
  }, []);

  const handleSwitchName = useCallback(() => {
    const previous = playerRef.current;
    playerRef.current = null;
    storePlayer(null);
    setPlayer(null);
    setState(null);
    setDeadline(null);
    setConnection("online");
    setJoinError(null);
    setJoinPrefill(previous?.name ?? "");
  }, []);

  // 2. Short polling every 1500ms with { cache: "no-store" }.
  useEffect(() => {
    if (!hydrated || !player) return;

    let cancelled = false;
    let timeoutId: number | undefined;

    const applyState = (data: StatePayload) => {
      setState(data);
      const question = data.active_question;
      const startedAt =
        data.active_question_started_at ?? data.session.question_started_at;
      if (data.session.status === "active" && question && startedAt !== null) {
        // Convert the server-clock deadline into a local-clock deadline.
        const remaining =
          startedAt + question.time_limit_sec * 1000 - data.server_now;
        setDeadline(Date.now() + Math.max(0, remaining));
      } else {
        setDeadline(null);
      }
    };

    const poll = async () => {
      const current = playerRef.current;
      if (!current) return;
      try {
        const res = await fetch(
          `/api/state?player_id=${encodeURIComponent(current.id)}`,
          { cache: "no-store" },
        );
        if (!res.ok) throw new Error(`State request failed (${res.status})`);
        const data = (await res.json()) as StatePayload;
        if (cancelled) return;
        setConnection("online");

        // The host started a new session (reset): silently rejoin it under the
        // same name so the player keeps their place without any action.
        if (
          current.sessionId !== null &&
          data.session.id !== current.sessionId &&
          !rejoiningRef.current
        ) {
          rejoiningRef.current = true;
          try {
            const joinRes = await fetch("/api/join", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              cache: "no-store",
              body: JSON.stringify({ name: current.name }),
            });
            if (joinRes.ok) {
              const joined = (await joinRes.json()) as JoinResponse;
              const next: Player = {
                id: joined.player_id,
                name: joined.name,
                sessionId: joined.session_id,
              };
              storePlayer(next);
              playerRef.current = next;
              if (!cancelled) {
                // Player id changes -> this effect restarts and fetches the
                // new session state immediately.
                setPlayer(next);
              }
              return;
            }
          } catch {
            // Network hiccup while rejoining; the next poll will retry.
          } finally {
            rejoiningRef.current = false;
          }
        }

        applyState(data);
      } catch {
        if (!cancelled) setConnection("reconnecting");
      } finally {
        if (!cancelled) {
          timeoutId = window.setTimeout(poll, POLL_INTERVAL_MS);
        }
      }
    };

    void poll();

    return () => {
      cancelled = true;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, [hydrated, player, pollTick]);

  /* ------------------------------ Rendering ------------------------------ */

  let screen:
    | "boot"
    | "join"
    | "connecting"
    | "lobby"
    | "question"
    | "waiting"
    | "finished";

  if (!hydrated) {
    screen = "boot";
  } else if (!player) {
    screen = "join";
  } else if (!state) {
    screen = "connecting";
  } else if (state.session.status === "lobby") {
    screen = "lobby";
  } else if (state.session.status === "finished") {
    screen = "finished";
  } else if (state.player_finished) {
    screen = "finished";
  } else if (state.active_question) {
    screen = "question";
  } else {
    screen = "waiting";
  }

  const activeQuestion = state?.active_question ?? null;

  return (
    <main className="relative flex min-h-[100dvh] w-full flex-col overflow-hidden bg-[#070b18] text-slate-100">
      {/* Ambient background glows */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="absolute -left-24 -top-32 h-80 w-80 rounded-full bg-indigo-600/30 blur-3xl" />
        <div className="absolute -right-24 top-1/3 h-80 w-80 rounded-full bg-fuchsia-600/20 blur-3xl" />
        <div className="absolute -bottom-32 left-1/4 h-80 w-80 rounded-full bg-cyan-500/15 blur-3xl" />
      </div>

      <ReconnectPill
        visible={hydrated && Boolean(player) && connection === "reconnecting"}
      />

      <div className="relative z-10 mx-auto flex w-full max-w-md flex-1 flex-col px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))]">
        {screen === "boot" && <BootScreen />}

        {screen === "join" && (
          <JoinScreen
            initialName={joinPrefill}
            onJoin={handleJoin}
            joining={joining}
            error={joinError}
          />
        )}

        {screen === "connecting" && <ConnectingScreen />}

        {screen === "lobby" && player && state && (
          <LobbyScreen
            playerName={player.name}
            playerCount={state.joined_players}
            onSwitchName={handleSwitchName}
          />
        )}

        {screen === "question" && player && state && activeQuestion && deadline !== null && (
          <QuestionScreen
            key={`${player.id}:${activeQuestion.id}:${
              state.active_question_started_at ??
              state.session.question_started_at ??
              0
            }`}
            question={activeQuestion}
            questionNumber={
              Math.min(
                (state.player_question_index ??
                  state.session.current_question_index) + 1,
                Math.max(1, state.total_questions),
              )
            }
            totalQuestions={Math.max(1, state.total_questions)}
            deadline={deadline}
            playerId={player.id}
            initialAnswered={Boolean(state.player_answered)}
            onAnswered={bumpPoll}
          />
        )}

        {screen === "waiting" && <WaitingScreen />}

        {screen === "finished" && player && (
          <FinishedScreen playerName={player.name} />
        )}
      </div>
    </main>
  );
}
