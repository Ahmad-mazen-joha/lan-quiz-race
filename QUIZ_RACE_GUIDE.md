# LAN Quiz Race — Full Project Guide

> An offline / LAN-first multiplayer quiz race. One host runs the dashboard on a laptop, players join from their phones over the same Wi-Fi by scanning a QR code, everyone races to answer the same questions as fast as possible, and the host sees a live leaderboard.

---

## 1. The User Experience (End-to-End)

### 1.1 Host opens the dashboard

1. The host starts the app on a laptop: `npm run dev` (or `npm run build && npm start`). It listens on `0.0.0.0:3000`, so the whole LAN can reach it.
2. The host opens **`http://localhost:3000/admin`**.
3. The dashboard shows:
   - **Status badge**: `Lobby` → `Active - Q 1/3` → `Finished`.
   - **Joined player count** and a **Live / Reconnecting** indicator.
   - **Join panel** (right sidebar): a QR code and a LAN URL such as `http://192.168.1.25:3000`, plus a **Copy URL** button.
   - **Leaderboard tab** (default) and **Questions tab** (question manager).

### 1.2 Players join the lobby

1. A player scans the QR code or types the LAN URL from their phone and opens **`http://192.168.1.25:3000`**.
2. The player sees the **Join screen**: "Quiz Race — Fast fingers. Sharp mind. One winner." with a name input (`max 40 chars`).
3. The player taps **Join Race**.
   - The app calls `POST /api/join` with `{ name }`.
   - The server creates a player row in the **latest session** and returns a `player_id`.
   - The phone saves `player_id`, `name`, and `session_id` in `localStorage` so a refresh or phone unlock keeps the player in the race.
4. The player enters the **Lobby screen**:
   - Avatar with the player's initial, "You're in", player name, and live count of players in the room.
   - "Waiting for host to start" with animated dots.
   - A **Switch Name** button clears identity and returns to the Join screen (pre-filling the old name).
5. On the host dashboard, the joined count increases automatically (1.5s polling).

### 1.3 Host prepares and starts the race

1. On the **Questions tab**, the host can:
   - **Add** a question: prompt, options A–D, correct option, time limit (1–600s). New questions append to the end of the race order.
   - **Edit** any existing question inline.
   - **Reorder** with **↑ Up / ↓ Down** (race order = `order_index`).
   - **Delete** a question (with an inline Confirm / Cancel confirmation that auto-disarms after 5s).
2. Back on the **Leaderboard tab**, the host clicks **Start Race**.
   - `POST /api/admin/control` with `{ action: "start" }`.
   - The session switches to `status = "active"`, starts at the current/first question, and sets `question_started_at = Date.now()`.
3. All players' phones detect the change on their next 1.5s poll and immediately switch from Lobby to the **Question screen**.

### 1.4 Players answer

1. The Question screen shows:
   - Question counter (`Q1 / 3`) and a countdown timer pill.
   - A shrinking countdown bar (green → amber → red) with a shine animation.
   - The question card and four color-coded option buttons (A rose, B sky, C amber, D emerald).
   - "Tap an answer — you only get one shot."
2. The player taps an option:
   - The selection is locked locally right away (UI feedback).
   - The phone sends `POST /api/answer` with `{ player_id, question_id, selected_option }`.
   - The server validates the player/session/question, computes **response time server-side**, clamps it to the time limit, marks correctness, and stores the answer.
   - `INSERT OR IGNORE` + a `UNIQUE(session_id, player_id, question_id)` constraint makes retries and double-taps idempotent.
   - If the network hiccups or returns 5xx, the phone keeps retrying every 1.5s until the server acknowledges; 4xx responses (e.g., question moved on) stop retrying and resync on the next poll.
3. After the answer is accepted, the footer shows **"Answer Locked In — Waiting for next question..."** and all option buttons are disabled/dimmed.
4. If the timer reaches 0 before the player answers, the footer shows **"Time's Up!"** and the question is locked.
5. If the player refreshes mid-question, `GET /api/state?player_id=...` returns `player_answered: true`, so the Question screen re-mounts already locked.

### 1.5 Host advances through the race

- **Next Question** (`{ action: "next" }`):
  - From the lobby, starts the current question; while active, moves to `current_question_index + 1` and restarts the timer.
  - When there are no more questions, the session becomes `finished` and `question_started_at` is cleared.
- **End Race** (`{ action: "end" }`) finishes early.
- Players see a brief **WaitingScreen** ("Waiting for the host...") only if the session is active but there is no active question; otherwise they move to the next Question screen or the Finished screen.
- The leaderboard updates live on the host dashboard: ranked by **correct answers desc**, then **total response time asc**, then **name**.
  - Top 3 rows get gold/silver/bronze highlights and rank badges.
  - Each row shows per-question correct/incorrect chips with response time.

### 1.6 Race finishes

- Players see the **Finished screen**: confetti (CSS-only), "Race Complete", "Thanks for playing, {name}!", and a note that final results are on the host screen. Keeping the tab open means they'll be auto-rejoined if the host resets and starts a new race.
- The host sees the final **Leaderboard** and can **Download CSV** (BOM-prefixed, includes rank, name, correct/answered counts, total time, and per-question correct/time columns).

### 1.7 Host resets for a new round

- **Reset Session** is a two-step confirmation ("Reset session? Players and answers will be wiped." → **Yes, reset**; auto-disarms after 6s).
- Reset creates a **brand-new session** in `lobby` status instead of deleting the old one; the app always treats the **highest session id** as current.
- Existing player tabs detect that the current session id differs from the one saved with their player id, and **silently rejoin** the new session under the same name via `POST /api/join`, then update their stored `player_id` and `session_id`. No player action required.

### 1.8 Resilience behaviors

- **Short polling** every 1.5s on both player (`/api/state`) and admin (`/api/state` + `/api/admin/leaderboard`) with `cache: "no-store"`; immediate re-poll when the tab becomes visible or the browser fires `online`.
- **Reconnect pill** ("Reconnecting...") on the player phone when state requests fail; it disappears on the next successful poll.
- **Connection-lost banner** on the admin dashboard when polling fails.
- **Server-clock countdown**: the server sends `server_now` and `question_started_at`; the phone converts the remaining time into a local `deadline` (`Date.now() + remaining`), so client clock skew doesn't matter. The server remains the source of truth for acceptance and response time.

---

## 2. Project File Tree (What Every File Does)

```text
lan-quiz-race/
├── AGENTS.md                              # Next.js agent guidance injected by the Next CLI
├── QUIZ_RACE_GUIDE.md                     # This guide
├── package.json                           # App metadata, scripts (dev/build/start/lint), dependencies
├── package-lock.json                      # Locked dependency versions (npm)
├── next.config.ts                         # Next config: keep better-sqlite3 as external server package
├── postcss.config.mjs                     # PostCSS config wiring Tailwind v4
├── tsconfig.json                          # TypeScript config, `@/*` -> `src/*` path alias, strict mode
├── next-env.d.ts                          # Generated Next.js TypeScript references
├── tsconfig.tsbuildinfo                   # Incremental TypeScript build cache (generated)
├── app-screenshot.png / shot.png / test.png # Screenshots used during development (not used at runtime)
├── data/
│   ├── quiz.db                            # SQLite database (generated at runtime, gitignored)
│   ├── quiz.db-wal                        # SQLite write-ahead log (generated)
│   └── quiz.db-shm                        # SQLite shared-memory index (generated)
├── .next/                                 # Next.js build/dev cache (generated, gitignored)
├── node_modules/                          # Installed dependencies (gitignored)
└── src/
    ├── lib/
    │   ├── db.ts                          # SQLite connection, schema, seeding, typed query helpers
    │   └── network.ts                     # Detects the host's LAN IPv4 address and builds the join URL
    └── app/
        ├── layout.tsx                     # Root HTML layout, metadata, mobile viewport settings
        ├── globals.css                    # Tailwind import, dark theme base, all CSS animations
        ├── page.tsx                       # Player app (client component): join, lobby, question, finished
        ├── admin/
        │   └── page.tsx                   # Host dashboard (client component): controls, leaderboard, questions, QR
        └── api/
            ├── state/route.ts             # GET current session state (+ per-player answered flag)
            ├── join/route.ts              # POST join a player to the current session
            ├── answer/route.ts            # POST submit an answer (idempotent, server-computed timing)
            ├── questions/route.ts         # GET/POST/PATCH/DELETE question bank (add, edit, reorder, delete)
            └── admin/
                ├── control/route.ts       # POST start / next / end / reset race session
                └── leaderboard/route.ts   # GET ranked leaderboard with per-question breakdown
```

### 2.1 Root / configuration files

| File | What it does | Why it exists |
| --- | --- | --- |
| `package.json` | Defines scripts: `dev` (`next dev -H 0.0.0.0 -p 3000`), `build`, `start` (same host/port), `lint` (`tsc --noEmit`). Dependencies: Next 16, React 19, `better-sqlite3`, `qrcode.react`, `lucide-react`, `server-only`, Tailwind v4. | Binding to `0.0.0.0` is essential for LAN access: phones must reach the laptop's Wi-Fi IP, not just localhost. `lint` is a typecheck. |
| `next.config.ts` | Sets `serverExternalPackages: ["better-sqlite3"]`. | `better-sqlite3` is a native addon; it must not be bundled by the server compiler. |
| `tsconfig.json` | Strict TypeScript, bundler module resolution, JSX `react-jsx`, and the `@/*` → `./src/*` alias used by API imports like `@/lib/db`. | Shared import style and type safety across all files. |
| `postcss.config.mjs` | Registers `@tailwindcss/postcss`. | Enables Tailwind CSS v4 directives in `globals.css`. |
| `layout.tsx` | Wraps every route with `<html lang="en"><body>`, sets title/description metadata, `themeColor: #070b18`, responsive `viewport` with `viewportFit: "cover"` for notched phones. | Consistent page shell and mobile-safe layout. |
| `globals.css` | `@import "tailwindcss"`, dark color scheme, body background/font, `overscroll-behavior-y: none`, and all keyframes/utility classes (`animate-screen-enter`, `animate-rise`, `animate-fade-in`, `animate-soft-pulse`, `animate-ring-ping`, `animate-dot`, `animate-bar-shine`, confetti `confetti-fall`) plus a `prefers-reduced-motion` override. | Every animation is CSS-only (no external assets/libraries) and respects reduced motion. |
| `AGENTS.md` | Notes injected by Next.js CLI about this Next version and upgrade reminders. | Tooling guidance, not runtime code. |
| `data/` | Runtime SQLite database directory created by `db.ts`; gitignored. | Persists questions, sessions, players, answers across restarts. |

### 2.2 `src/lib/db.ts` — database layer

**Role:** Single source of truth for persistence.

- **`createDatabase()`**:
  - Creates `data/` if missing, opens `data/quiz.db` with `better-sqlite3`.
  - Sets pragmas: `journal_mode = WAL`, `synchronous = NORMAL`, `busy_timeout = 5000`, `foreign_keys = ON` (concurrent LAN polling + safety).
  - Creates four tables with `CREATE TABLE IF NOT EXISTS`:
    - `questions`: prompt, four options, `correct_option` constrained to A–D, `time_limit_sec` (default 15), `order_index`.
    - `sessions`: `status` in `lobby | active | finished`, `current_question_index`, nullable `question_started_at`, `created_at`.
    - `players`: UUID text id, `session_id` FK (cascade delete), name, `joined_at`.
    - `answers`: session/player/question FKs, `selected_option`, `is_correct` 0/1, `response_time_ms`, `answered_at`, and `UNIQUE(session_id, player_id, question_id)` — the key to idempotent answers.
  - Creates indexes on `players(session_id)` and `answers(session_id)`.
  - Seeds three sample questions (LAN, Mars, 7×8) only when `questions` is empty.
  - Seeds an initial `lobby` session only when `sessions` is empty.
- **Connection reuse**: stored on `globalThis.__quizDb` in non-production so Next dev hot reloads don't open multiple handles.
- **Helpers**:
  - `getCurrentSession()`: latest session by id (`ORDER BY id DESC LIMIT 1`); creates a lobby session if none exists. Reset creates a new row, so "latest = current".
  - `getQuestions()`: ordered by `order_index ASC, id ASC` — the race order.
  - `getQuestionById(id)` / `getQuestionAtOrder(index)`: single-question lookup by id / positional lookup for the active question.
  - `toPublicQuestion()`: strips `correct_option` before a question is sent to players/admin state. Correct answers never leave the server through public endpoints.
- **Types**: `CorrectOption`, `SessionStatus`, `QuestionRow`, `SessionRow`, `PlayerRow`, `AnswerRow`.

### 2.3 `src/lib/network.ts` — LAN address detection

- `getLanIp()`: inspects `os.networkInterfaces()`, collects non-internal IPv4 addresses (handling both string `"IPv4"` and numeric `4` family), skips `169.254.x.x` link-local addresses, and prefers `192.168.*`, then `10.*`, then `172.16–31.*`, else first candidate, else `"localhost"`.
- `getJoinUrl(port = 3000)`: returns `http://<lan-ip>:3000`.
- **Used by** `/api/state` to include `join_url`; the admin dashboard turns that into the QR code and copyable URL. Players can therefore join without knowing the host's IP.

### 2.4 `src/app/page.tsx` — Player experience (client)

Single client component (`"use client"`) that renders the player app as a state machine.

**Data & identity**
- Types `PublicQuestion`, `StatePayload`, `Player`, `JoinResponse`.
- `localStorage` keys: `quizrace.player_id`, `quizrace.player_name`, `quizrace.session_id` (`readStoredPlayer`/`storePlayer`, wrapped in try/catch so private mode still works for the tab).
- On mount, restores identity and marks `hydrated` (prevents SSR hydration mismatch → shows `BootScreen` until then).

**Screens (all defined in this file)**
- `BootScreen` — splash logo while hydration/localStorage restore runs.
- `JoinScreen` — name form (max 40, trimmed, disabled while joining), error alert, "Join Race" button. Calls `handleJoin`.
- `ConnectingScreen` — "Getting you back in..." while waiting for the first state after joining/restoring.
- `LobbyScreen` — pulsing avatar initial, name, "N players in the room", waiting dots, **Switch Name**.
- `QuestionScreen` — the core gameplay component:
  - Props: public question, number/total, server-derived `deadline`, `playerId`, `initialAnswered`.
  - Countdown: 100ms local interval computes `remainingMs`; bar percentage and color thresholds (green >50%, amber >25%, red otherwise); urgent styling in last 5s; `Time's Up!` at 0.
  - Options `OPTION_ORDER = A,B,C,D` with `OPTION_STYLES` (idle/selected/badge colors); `getOptionText` maps option letter to text.
  - Locking: `locked = acked || pendingOption !== null || selected !== null || timeUp`. One selection per question.
  - Submission: `send(option)` POSTs to `/api/answer` with `{ player_id, question_id, selected_option }`; guards with `inFlightRef`/`answeredRef`; 2xx → mark acked; 4xx → stop retrying; 5xx/network error → keep `pendingOption` and retry every 1.5s via effect.
  - Reset on new question: parent gives it a `key` of `${player.id}:${questionId}:${question_started_at}`, forcing a clean remount.
- `WaitingScreen` — spinner shown when session is active but no active question.
- `FinishedScreen` — animated trophy, CSS confetti pieces generated deterministically (`CONFETTI` array of 18 spans), thanks message, "Final results on the host screen".
- `ReconnectPill` — fixed top pill shown while `connection === "reconnecting"`.
- Inline SVG icons (`Spinner`, `TrophyIcon`, `UsersIcon`, `LockIcon`, `ClockIcon`, `CheckIcon`, `ArrowRightIcon`, `BoltIcon`) — no icon assets required.

**State machine (`Home` render logic)**
`boot` (not hydrated) → `join` (no player) → `connecting` (no state yet) → `lobby` (status lobby) → `finished` (status finished) → `question` (active + active_question + deadline) → `waiting` (active, no question).

**Networking**
- Join: `handleJoin` POSTs `/api/join`, stores returned player, resets state/deadline, sets `player` (which starts polling).
- Poll loop: effect on `[hydrated, player, pollTick]`; recursively schedules `setTimeout(poll, 1500)` with `cancelled` cleanup; `cache: "no-store"`.
  - `applyState`: stores state and converts server deadline: `remaining = question_started_at + time_limit_sec*1000 - server_now`; local `deadline = Date.now() + max(0, remaining)`.
  - **Silent rejoin**: if polled `session.id` differs from the player's stored `sessionId` (host reset), POST `/api/join` with the same name, persist the new player id/session, update `player`, and restart polling (deduped by `rejoiningRef`).
  - Failed polls set `connection = "reconnecting"`; next success sets `online`.
- `pollTick` increments on `visibilitychange` (visible) and window `online` events to poll immediately.
- `handleSwitchName` clears stored identity and pre-fills the old name.

**Layout** — full-height dark `#070b18` main with three blurred ambient color blobs, centered max-width mobile column with safe-area padding, `min-h-[100dvh]`.

### 2.5 `src/app/admin/page.tsx` — Host dashboard (client)

Single client component providing race control, live leaderboard, question management, and join QR.

**Polling**
- `refreshAll()` fetches `/api/state` and `/api/admin/leaderboard` in parallel (`cache: "no-store"`), updates `state`, `leaderboard`, `connected`, `lastUpdated`.
- Effect polls every 1.5s and also on tab visible / `online`. Failure sets `connected = false` (shows Reconnecting banner + red indicator).

**Race control**
- `handleAction(action)` POSTs `/api/admin/control` with `{ action }`, shows per-button pending labels, displays server errors, then calls `refreshAll()`.
- `handleControlClick` intercepts `reset` to arm an inline confirmation; `confirmReset` fires the reset. Reset auto-disarms after 6s.
- Button enable/disable rules:
  - **Start Race**: disabled with no state, no questions, or already active.
  - **Next Question**: disabled with no state, no questions, or finished.
  - **End Race**: enabled only while active.
  - **Reset Session**: enabled unless an action is pending.
- `statusBadge` memo produces label/colors: Connecting, `Active - Q x/y` (pulsing dot), Finished, Lobby.

**Leaderboard tab**
- Columns: Rank (gold/silver/bronze badge + row tint for top 3), Player Name, `correct / total` + answered count, total time (`formatSeconds`), per-question chips (✓/✗ + seconds, tooltip with details; sorted by order_index then question_id).
- Empty state message prompts sharing the QR/URL.
- **Download CSV**: `buildLeaderboardCsv` builds union of question columns across all players, escapes cells with `csvEscape`, returns CRLF rows; `handleDownloadCsv` prepends a UTF-8 BOM (Excel-friendly), creates a Blob URL, clicks a temporary `<a download="leaderboard-session-<id>.csv">`, and revokes the URL.

**Questions tab**
- Loads `/api/questions` on mount (`loadQuestions`).
- **Add form**: `QuestionFields` (shared prompt/options/correct/time fields), validated client-side by `validateQuestionForm` (required prompt & options, A–D correct, integer time 1–600). On submit, POST `/api/questions`, reset form, show success, reload list.
- **Existing list**: each question shows order number, time limit, prompt, four options with correct highlighted, and actions Edit / ↑ Up / ↓ Down / Delete.
  - **Edit**: `startEdit` fills `editForm`; save validates and PATCHes `/api/questions` with the full fields; server returns updated `questions` list which replaces state.
  - **Reorder**: `moveQuestion` optimistically swaps in local state, then PATCHes `/api/questions` with `{ order: [ids...] }`; on failure reverts and shows an error.
  - **Delete**: inline Confirm/Cancel that auto-disarms after 5s; DELETE `/api/questions?id=...`; server returns the new list.
- `questionBusy` serializes mutations; errors shown in dismissible alert.

**Join panel (right sidebar)**
- Collapsible card with QR (`QRCodeSVG` from `qrcode.react`, size 232, level M, dark-on-white) encoding `state.join_url`, the readable join URL (`select-all`), and **Copy URL** using `copyTextToClipboard` (async Clipboard API when secure context, fallback hidden textarea + `execCommand("copy")`). "Copied!" label resets after 1.8s.
- Placeholder spinner until the server reports the LAN address.

**Header** — logo/title, status badge, joined count, connection indicator with last-updated time, "Open player view ↗" link to `/`, action buttons, control error banner.

### 2.6 API routes

All API routes are `export const dynamic = "force-dynamic"` (never cached) and use `NextResponse.json`.

#### `GET /api/state` — `src/app/api/state/route.ts`

- Returns current session (`getCurrentSession`), `server_now`, `total_questions`, `active_question` (public, no correct option), `joined_players` for this session, `join_url` (LAN URL).
- Optional `?player_id=`: adds `player_answered` boolean by checking whether that player has an answer for the active question in the current session.
- **Used by**: player polling (with `player_id`) and admin polling (without).

#### `POST /api/join` — `src/app/api/join/route.ts`

- Body `{ name }`. Validates JSON, non-empty trimmed name, ≤ 40 chars (400 errors otherwise).
- Creates a `randomUUID()` player in the current session and returns `{ player_id, name, session_id }`.
- **Used by**: Join screen, and automatic silent rejoin after host reset.

#### `POST /api/answer` — `src/app/api/answer/route.ts`

- Body `{ player_id, question_id, selected_option }`; validates types, positive integer question id, option A–D.
- Checks the player exists **and** belongs to the current session (404 otherwise).
- Requires session `active` with a non-null `question_started_at`, and the question id must be the currently active question at `current_question_index` (409 otherwise).
- Computes `response_time_ms = clamp(Date.now() - question_started_at, 0, time_limit_sec * 1000)` on the server, and `is_correct` by comparing with `correct_option`.
- `INSERT OR IGNORE` relies on the unique constraint; returns `{ accepted: true, already_answered: changes === 0 }`. Idempotent and safe for retries/double-taps.
- **Used by**: Question screen submission + retry loop.

#### `GET / POST / PATCH / DELETE /api/questions` — `src/app/api/questions/route.ts`

- `GET`: returns `{ questions }` ordered by race order (includes correct answers — admin-only view).
- `POST`: validates required non-empty strings for prompt + four options, correct option A–D, optional `time_limit_sec` integer 1–600 (rounded), optional `order_index` integer, otherwise appends at `MAX(order_index) + 1`. Returns `{ question }`.
- `PATCH` supports two modes:
  1. **Reorder**: body includes `order` (array of ids) or `questions` (array of `{id, order_index}`). Validates every id exists and indexes are integers, then updates all in a single transaction and returns the reordered `{ questions }`.
  2. **Edit**: requires positive integer `id`; updates only provided fields with the same validation rules (non-empty strings, correct option, time 1–600, integer order_index). Returns `{ question, questions }`.
- `DELETE`: id from `?id=` or JSON body; validates existence; deletes (answers cascade via FK) and returns `{ deleted: true, id, questions }`.
- **Used by**: admin Questions tab.

#### `POST /api/admin/control` — `src/app/api/admin/control/route.ts`

- Body `{ action }` where action ∈ `start | next | end | reset` (400 otherwise).
- `reset`: inserts a **new** session `(lobby, index 0, started_at NULL)` and returns it. Old players/answers remain tied to the old session for archival, while the app now points at the new one.
- Requires at least one question for `start`/`next`/`end` (400 "Cannot start or advance without questions").
- `start`: index = `0` if session finished or index past end, else current index; sets `status='active'`, `question_started_at = now` (restarts timer).
- `next`: from lobby keeps current (clamped) index; otherwise index + 1; if index ≥ total → `status='finished'`, `question_started_at = NULL`; else sets new index and restarts timer.
- `end`: sets `finished` and clears `question_started_at`.
- Returns `{ ok, session, server_now, total_questions, active_question }`.
- **Used by**: admin action buttons.

#### `GET /api/admin/leaderboard` — `src/app/api/admin/leaderboard/route.ts`

- Loads current session, all its players, and all its answers joined with question `order_index`.
- Groups answers by player, computes `correct_count`, `answered_count`, `total_time_ms`, and `per_question` entries.
- Sorts by `correct_count DESC`, then `total_time_ms ASC`, then `name` (localeCompare).
- Returns `{ session_id, status, leaderboard }`.
- **Used by**: admin polling (Leaderboard tab, live ranks, CSV export).

---

## 3. Data Model & Storage

```sql
questions  (id, prompt, option_a..d, correct_option CHECK A-D, time_limit_sec, order_index)
sessions   (id, status CHECK lobby|active|finished, current_question_index, question_started_at, created_at)
players    (id UUID PK, session_id FK->sessions CASCADE, name, joined_at)
answers    (id PK, session_id FK, player_id FK, question_id FK, selected_option, is_correct 0|1,
            response_time_ms, answered_at, UNIQUE(session_id, player_id, question_id))
```

- SQLite file: `data/quiz.db` in WAL mode (with `-wal`/`-shm` sidecar files).
- "Current session" = highest `sessions.id`. Reset never deletes history; it inserts a new session and players auto-rejoin it.
- Foreign keys are enabled (`PRAGMA foreign_keys = ON`), so deleting a question removes related answers; cascade behavior also cleans up players/answers if a session is ever deleted manually.
- Questions are seeded on first run only when empty; initial lobby session likewise.

---

## 4. How the Pieces Work Together

```text
                         ┌──────────────────────────────┐
                         │  Host laptop (0.0.0.0:3000)  │
                         │                              │
  /admin  ───────────▶   │  admin/page.tsx              │
                         │    polls /api/state          │
                         │    polls /api/admin/leaderboard
                         │    POST /api/admin/control   │
                         │    CRUD /api/questions       │
                         │    QR from state.join_url    │
                         │            │                 │
                         │            ▼                 │
                         │   API routes (src/app/api)   │
                         │            │                 │
                         │            ▼                 │
                         │  src/lib/db.ts ──▶ data/quiz.db (SQLite)
                         │  src/lib/network.ts (LAN IP) │
                         └────────────┬─────────────────┘
                                      │ Wi-Fi LAN
                   ┌──────────────────┼──────────────────┐
                   ▼                  ▼                  ▼
            phone 1: page.tsx   phone 2: page.tsx   phone 3: page.tsx
            POST /api/join      poll /api/state     POST /api/answer
            poll /api/state     (1.5s)              retry until acked
```

**Request lifecycle for one question**

1. Host clicks **Next Question** → `POST /api/admin/control {action:"next"}` → session `active`, `current_question_index` updated, `question_started_at = now`.
2. Each phone's next `GET /api/state?player_id=...` returns the session, active public question, `server_now`, and `player_answered:false`.
3. Phone computes local deadline, mounts `QuestionScreen` (keyed by player+question+started_at), starts 100ms countdown.
4. Player taps option → `POST /api/answer` → server validates and stores answer + server-measured time.
5. Phone locks UI; host's next poll of `/api/admin/leaderboard` reflects the answer and updates ranking.
6. Host advances/ends; phones poll and transition to next question / waiting / finished.

---

## 5. Running the Project

```bash
cd lan-quiz-race
npm install
npm run dev        # http://localhost:3000 (player) and /admin (host), LAN-accessible on 0.0.0.0:3000
# production:
npm run build
npm start
npm run lint       # tsc --noEmit typecheck
```

- Host machine and players must be on the same network; phones open `http://<host-LAN-IP>:3000` (shown in the admin QR panel).
- Data is stored locally in `data/quiz.db`; delete that file (and `-wal`/`-shm`) to fully reset the question bank and sessions.

---

## 6. Design Decisions Worth Knowing

- **Server-authoritative timing and scoring**: answer correctness and response time are computed on the server from `question_started_at`; the client countdown is only visual. This prevents client clock tampering/skew from affecting results.
- **Short polling instead of WebSockets**: simple and reliable on flaky LANs; 1.5s latency is acceptable for a quiz. Immediate polls on visibility/online improve responsiveness after phone unlock/Wi-Fi reconnect.
- **Idempotent submissions**: unique constraint + `INSERT OR IGNORE` lets the client retry blindly after network errors.
- **No correct answers in public state**: `toPublicQuestion` strips `correct_option` from `/api/state` and control responses.
- **New-session reset**: preserves historical records while giving a clean slate, and auto-rejoin keeps players in flow without re-typing names.
- **Zero external runtime assets**: fonts are system fonts, icons are inline SVG, animations are CSS keyframes, confetti is CSS — everything works offline on a LAN.
