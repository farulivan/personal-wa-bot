<p align="center"><img src="docs/assets/logo.png" alt="personal-wa-bot" height="140"></p>

<h1 align="center">personal-wa-bot</h1>

<p align="center">
  The WhatsApp bot my family actually uses — and a backend built to stay up.
</p>

<p align="center">
  It tracks workouts, Quran reading, and prayer times, and delivers reminders on schedule —<br>
  TypeScript and PostgreSQL behind a hexagonal architecture, with a job scheduler that survives restarts.
</p>

<p align="center">
  <a href="#motivation">Why</a> ·
  <a href="#engineering-highlights">Highlights</a> ·
  <a href="#usage">Usage</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#command-reference">Commands</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#documentation">Docs</a> ·
  <a href="#contributing">Contributing</a>
</p>

<div align="center">
  
![GitHub Actions](https://img.shields.io/github/actions/workflow/status/farulivan/personal-wa-bot/ci.yml?style=flat-square)
![Tests](https://img.shields.io/badge/tests-656%20passing-brightgreen?style=flat-square)
![License](https://img.shields.io/github/license/farulivan/personal-wa-bot?style=flat-square)
![Node](https://img.shields.io/badge/node-24-brightgreen?style=flat-square)
![TypeScript](https://img.shields.io/badge/typescript-6.x-blue?style=flat-square)
  
</div>

---

## Motivation

I wanted to keep track of small daily things — workouts, Quran pages, prayer times — but nothing fit. Notes apps got messy fast: no structure, hard to look back on, easy to forget about. A dedicated tracking app meant another install, another login, and one more thing to remember to open and stay dependent on.

My family already lives in WhatsApp all day, so I put the tracker where we already are. No new app, no new habit, just a few `#` commands in a chat that's always open. That choice set the bar for everything else: it had to be reliable enough to trust with a reminder, and quiet enough to sit in a family group without being annoying.

---

## Engineering Highlights

The interesting part of this project isn't the WhatsApp commands — it's what holds them up.

- **Cut steady-state memory by more than 85%.** The bot drove a headless Chromium and
  idled at 0.75–0.85 GB around the clock. Swapping the transport for a plain WebSocket protocol client took it under 100 MB and removed the component behind both outages the project had had up to then. → [ADR 0005](docs/adr/0005-whatsapp-transport.md)
- **A job scheduler that survives restarts.** Reminders are claimed with a single
  `UPDATE … FOR UPDATE SKIP LOCKED` statement, so a restart never skips a due reminder and overlapping ticks never send one twice. → [`drizzleRemindRepository.ts`](src/modules/remind/infra/drizzleRemindRepository.ts)
- **Hexagonal architecture, applied the same way every time.** Each feature is the
  same shape — parser → service → presenter → repository — and the domain has no idea WhatsApp or PostgreSQL exist. → [`docs/architecture.md`](docs/architecture.md)
- **A repeated bug made uncompilable.** A user ID and a phone number are both strings,
  and mixing them up silently orphans every row a person owns. They're now distinct branded types the compiler refuses to interchange. → [`identity.ts`](src/shared/identity.ts)
- **Wired for real deployment.** Migrations run on boot, `SIGTERM` drains the schedulers
  and closes the pool, and `/ready` reports the state of the *WhatsApp socket* rather than merely that the process is alive — so an external monitor catches an outage in minutes instead of whenever someone notices. → [`index.ts`](src/index.ts)
- **656 tests, deterministic on purpose.** Time is injected as `now: () => Date`, so
  the streak math and timezone boundaries are tested against a frozen clock instead of `Date.now()` luck.
- **Errors are typed, not thrown.** A small `Result<T>` carries expected failures
  (bad input, broken rules) back to the caller; exceptions stay reserved for actual bugs. → [`Result<T>`](src/shared/result.ts)

Three of the problems I enjoyed solving:

<details>
<summary><strong>Surviving restarts without dropping reminders</strong></summary>

<br>

A polling scheduler has two ways to embarrass you: skip a reminder because the bot
restarted mid-tick, or fire the same one twice because two ticks overlapped.

I made claiming a single statement —
`UPDATE reminders SET sent_at = now WHERE id IN (SELECT id … FOR UPDATE SKIP LOCKED) RETURNING *`.
The row is marked sent in the very query that selects it, so a restart re-scans only
rows that are genuinely unsent, and two concurrent ticks can't grab the same row.

The catch is that I mark a reminder sent *before* WhatsApp confirms it went out. A
crash in that gap drops one reminder rather than risking a duplicate — at-most-once,
on purpose. For a family reminder bot that's the trade I want; the reasoning is in
[ADR 0001](docs/adr/0001-reminder-delivery-semantics.md).

</details>

<details>
<summary><strong>Why the hexagonal split earned its keep</strong></summary>

<br>

It's a solo project, so the layering had to pay for itself or I'd have dropped it.
Two places where it did:

Adding a feature is mostly mechanical. Every module is the same handful of files, so
building `#remind` was filling in a shape I already knew rather than designing from
scratch. The [architecture guide](docs/architecture.md) walks through adding one end
to end.

Business logic is tested without spinning up WhatsApp or PostgreSQL. Services depend
on repository *interfaces* and a `now()` function, so streak rules and timezone math
run as plain unit tests. The Drizzle and WhatsApp specifics live at the edges, wired
together in the [composition root](src/index.ts) — swapping the database would touch
that file and the `infra/` folders and nothing in the domain.

</details>

<details>
<summary><strong>Turning a mistake I kept making into a compile error</strong></summary>

<br>

WhatsApp identifies a person by one of two numbers — their phone number, or a **LID**,
which is unrelated to it. This bot keys every row on whichever one WhatsApp hands it,
and that turns out to be the LID.

Both are strings of digits. Nothing distinguishes them at a glance, so twice I wrote
code that derived a user ID from a phone number. Neither time did anything throw: the
bot simply started writing rows under a second identity for the same person, and the
allowlist stopped recognising anyone. The kind of bug you find days later by wondering
why the history looks empty.

I'd already written the warning in a comment. It didn't work, because the comment isn't
there at the moment you make the mistake. So the fix was to give the compiler the
distinction I couldn't reliably hold in my head — `WaUserId` and `PhoneNumber` as
branded types with no implicit conversion between them:

```typescript
declare const WA_USER_ID: unique symbol;
export type WaUserId = string & { readonly [WA_USER_ID]: true };
```

Passing a `PhoneNumber` where a `WaUserId` belongs is now a type error, and the only
way to get either is through a constructor named for what you meant. The lesson stopped
depending on me remembering it. Details in [Identity](#identity) and [ADR 0005](docs/adr/0005-whatsapp-transport.md).

</details>

<p align="center">
  <img src="docs/assets/demo.gif" alt="WhatsApp chat: showing this month's workout leaderboard" width="1080">
</p>

---

## Usage

### Workout Tracking — `#workout`

Log lift and cardio sessions with compact syntax, track streaks, and get daily group leaderboards.

```
#workout lift push up 20reps 4sets 10kg
#workout cardio run 30min 5km
#workout list
```

- Explicit modes: **lift** and **cardio**
- Configurable streak threshold (`MIN_WORKOUTS_FOR_STREAK`)
- Paginated history with mode badges (`[lift]`, `[cardio]`)
- Daily digest leaderboard in group chat
- Monthly recap: on day 1 of each month, sends the previous month's Workout and Quran leaderboards to every group in `DIGEST_GROUP_IDS`
- Undo last workout log within 5 minutes (`#workout undo`)
- Leaderboard preview on demand (`#workout leaderboard`)

### Quran Reading — `#quran`

Track daily pages, manage bookmarks, and get nightly group reminders.

```
#quran read 3
#quran mark 145
#quran list
```

- Auto-accumulate multiple logs per day
- Auto-advance bookmark after each read (skip with `--no-mark`)
- Khatam detection — resets bookmark when passing page 604
- Streak tracking and nightly reminder in group
- Undo today's read within 5 minutes (`#quran undo`)
- Leaderboard preview on demand (`#quran leaderboard`)

### Sholat Schedule — `#sholat`

Fetch daily prayer times with location-aware caching, and opt a chat in to prayer-time reminders.

```
#sholat --today
#sholat --today --location bandung
#sholat reminder on
```

- DB-cached schedules (fetched once per location per day)
- Self-healing location catalog refresh on stale data
- Opt-in reminders at each of the five fardhu times — `#sholat reminder on` / `off`
- Works in DMs for anyone allowed; in groups, only the configured main group can enable them
- Forgiving location input across 517 Indonesian regencies and cities: `kab. bogor`, `kab-bogor` and bare `bogor` all resolve, a partial name comes back with candidates, and a glued prefix like `kabbogor` gets a correction. → [ADR 0006](docs/adr/0006-location-resolution.md)

### Personal Reminders — `#remind`

Set reminders with natural date/time input, delivered back to the source chat.

```
#remind tomorrow 9am Review proposal
#remind 2026-03-10 10:30 Submit report
#remind list
```

- Flexible parsing: `today`, `tomorrow`, `YYYY-MM-DD` + `9am`, `HH:MM`, `14`
- Delivered to the same chat (group or direct) where it was created
- Safety limits: 200 char max text, 50 active reminders per user
- Undo last reminder within a short window (`#remind undo`)

---

## Tech Stack

| Layer | Technology |
|---|---|
| **Runtime** | Node.js 24 · TypeScript 6.x |
| **WhatsApp** | Baileys (`@whiskeysockets/baileys`) |
| **Database** | PostgreSQL · Drizzle ORM |
| **Testing** | Vitest |
| **Linting** | ESLint · Prettier |
| **Package Manager** | pnpm |

The bot originally ran on whatsapp-web.js, which drives a headless Chromium. It moved to Baileys in August 2026 — see [How this got here](#how-this-got-here).

---

## Identity

Worth knowing before you configure anything, because the intuitive assumption is wrong.

WhatsApp addresses people by one of two things depending on the chat: their **phone number**, or a **LID** — a long number with no relationship to their phone number. This bot keys every row on whichever form WhatsApp hands it, and for most chats now that is the LID.

So:

- `users.id` holds a WhatsApp user ID, usually a LID
- `ALLOWED_WA_IDS` holds the same form — **IDs, not phone numbers**
- `users.phone_number` is separate metadata and does *not* match `users.id`

Putting phone numbers in the allowlist locks everyone out, and deriving a user ID from a phone number orphans all existing history. Both fail silently, which is why `src/shared/identity.ts` makes `WaUserId` and `PhoneNumber` distinct types that the compiler refuses to interchange.

To find someone's ID: set `DEBUG=true`, have them send a message, and read the `sender` field from the `message received` log line.

---

## Quick Start

### Prerequisites

- **Node.js** 24
- **pnpm**
- **PostgreSQL** instance (local or remote)
- **Docker**, for the integration tests

### Install and run

```bash
# 1. Install dependencies
pnpm install

# 2. Configure environment
cp .env.example .env
# Edit .env — fill DATABASE_URL and ALLOWED_WA_IDS at minimum

# 3. Build and start
pnpm build
pnpm start
```

On first run, scan the QR code shown in terminal to authenticate your WhatsApp session.

That scan makes the bot a *linked device* on your WhatsApp account, the same as WhatsApp Web on a laptop. Two things follow from that:

- WhatsApp logs out every linked device if the phone you scanned with goes 14 days without WhatsApp being used on it. Open WhatsApp on that phone at least once a week.
- WhatsApp can also end the link on its own, with no warning. Point an uptime monitor at `/ready` so you hear about it.

What a logout looks like, and how to get back: [Troubleshooting](#troubleshooting).

### Docker

```bash
docker compose up --build
```

`docker-compose.yml` mounts `baileys_auth/` for session persistence and `data/` for local storage.

---

## Command Reference

### Workout

| Command | Description |
|---|---|
| `#workout lift push up 20reps 4sets 10kg` | Log a lift session (weight optional) |
| `#workout lift pull up 8rep 5set` | Log bodyweight lift |
| `#workout cardio run 30min 5km` | Log cardio (distance optional) |
| `#workout cardio brisk walk 1hour` | Log cardio with hour unit |
| `#workout list` | View paginated history |
| `#workout list 2` | View page 2 |
| `#workout undo` | Undo your most recent log (within 5 minutes) |
| `#workout leaderboard` | Show today's group leaderboard |
| `#workout help` | Show command help |

**Format rules:** Reps accept `rep`/`reps`, sets accept `set`/`sets`, weight uses `kg` only, duration uses `min`/`hour`, distance uses `km`.

### Quran

| Command | Description |
|---|---|
| `#quran read 3` | Log 3 pages read today |
| `#quran read 3 --no-mark` | Log without advancing bookmark |
| `#quran mark 145` | Set bookmark to page 145 |
| `#quran mark` | Check current bookmark |
| `#quran list` | View paginated reading history |
| `#quran undo` | Undo today's most recent read (within 5 minutes) |
| `#quran leaderboard` | Show today's group leaderboard |
| `#quran help` | Show command help |

### Sholat

| Command | Description |
|---|---|
| `#sholat` / `#sholat --today` | Today's schedule (default location) |
| `#sholat --today --location kab. bogor` | Full name, with the administrative prefix |
| `#sholat --today --location bandung` | Bare name — resolves to Kota Bandung, and offers the regency |
| `#sholat --today --location deli` | Partial name — resolves if only one place matches |
| `#sholat reminder on` | Turn on prayer-time reminders for this chat |
| `#sholat reminder off` | Turn them off |
| `#sholat reminder` | Show whether reminders are on for this chat |
| `#sholat help` | Show command help |

**Location rules:** `.`, `-`, `_` and spaces all separate the prefix, so `kab. bogor` and `kab-bogor` are the same. An exact name always wins over a longer one that contains it — `pidie` resolves to KAB. PIDIE, not KAB. PIDIE JAYA. A partial name that matches several places returns the list to choose from.

### Remind

| Command | Description |
|---|---|
| `#remind 2026-03-10 10:30 Review proposal` | Set reminder with specific date |
| `#remind today 9am Join standup` | Set reminder for today |
| `#remind tomorrow 8:15 Prepare update` | Set reminder for tomorrow |
| `#remind list` | View active reminders |
| `#remind undo` | Undo last reminder (within a short window) |
| `#remind help` | Show command help |

---

## Configuration

See [`.env.example`](.env.example) for the full template.

<details>
<summary><strong>Required variables</strong></summary>

| Variable | Default | Description |
|---|---|---|
| `DATABASE_URL` | — | PostgreSQL connection URL |
| `ALLOWED_WA_IDS` | `""` | Comma-separated WhatsApp user IDs allowed to run commands. **IDs, not phone numbers** — see [Identity](#identity) |
| `DIGEST_GROUP_IDS` | `""` | Comma-separated target groups for scheduled digests (disabled if empty); also the groups that can enable `#sholat` reminders. |
| `DEBUG` | `false` | Enable debug logs (`true`/`1`) |

</details>

<details>
<summary><strong>Scheduling</strong></summary>

| Variable | Default | Description |
|---|---|---|
| `USER_TIMEZONE_OFFSET_MINUTES` | `420` | UTC offset in minutes (UTC+7 = 420) |
| `DAILY_DIGEST_HOUR` | `8` | Workout digest hour (24h, user timezone) |
| `DAILY_DIGEST_MINUTE` | `0` | Workout digest minute |
| `QURAN_REMINDER_HOUR` | `22` | Quran reminder hour (24h, user timezone) |
| `QURAN_REMINDER_MINUTE` | `0` | Quran reminder minute |
| `MONTHLY_DIGEST_HOUR` | `8` | Monthly recap hour (day 1, 24h, user timezone) |
| `MONTHLY_DIGEST_MINUTE` | `0` | Monthly recap minute |
| `SCHEDULED_RESTART_ENABLED` | `true` | Nightly restart as a self-healing backstop |
| `SCHEDULED_RESTART_HOUR` | `3` | Restart hour (24h, user timezone) |
| `SCHEDULED_RESTART_MINUTE` | `0` | Restart minute |

</details>

<details>
<summary><strong>Feature behavior</strong></summary>

| Variable | Default | Description |
|---|---|---|
| `MIN_WORKOUTS_FOR_STREAK` | `3` | Workouts/day to count as a streak day |
| `WORKOUT_LIST_LIMIT` | `10` | Rows per page for `#workout list` |
| `QURAN_LIST_LIMIT` | `10` | Rows per page for `#quran list` |
| `REMIND_LIST_LIMIT` | `10` | Rows per page for `#remind list` |
| `QURAN_RAMADHAN_COUNT_ENABLED` | `false` | Show Ramadhan total in `#quran list` |
| `QURAN_RAMADHAN_START_DATE` | — | Ramadhan start (`YYYY-MM-DD`, inclusive) |
| `QURAN_RAMADHAN_END_DATE` | — | Ramadhan end (`YYYY-MM-DD`, inclusive) |
| `SHOLAT_DEFAULT_LOCATION` | `KAB. BOGOR` | Default prayer schedule location |
| `SHOLAT_TIMEZONE` | `Asia/Jakarta` | IANA timezone for sholat date calc |

</details>

<details>
<summary><strong>Deployment</strong></summary>

| Variable | Default | Description |
|---|---|---|
| `RAILWAY_VOLUME_MOUNT_PATH` | — | Parent directory for the WhatsApp session |
| `WA_AUTH_DIR` | `<volume>/baileys_auth` | Override the session directory outright |
| `WA_LOG_LEVEL` | `warn` | Log level for the WhatsApp transport itself |

</details>

<details>
<summary><strong>Timezone and date logic</strong></summary>

Timestamps are stored in UTC. User-local day boundaries are calculated using `USER_TIMEZONE_OFFSET_MINUTES`.

**Example:** With `USER_TIMEZONE_OFFSET_MINUTES=420` (UTC+7), a log at `2026-02-21T17:30:00Z` becomes local `2026-02-22 00:30` and belongs to **Feb 22**.

Scheduled jobs use the same offset, so digest/reminder timing is always consistent with user-local time. Reminder input (`#remind`) is interpreted in this timezone, then stored as UTC.

**Ramadhan counter:** When `QURAN_RAMADHAN_COUNT_ENABLED=true`, `#quran list` shows a Ramadhan total line. Date range is inclusive on both ends, using user-local day comparison.

</details>

---

## Project Structure

```
src/
├── index.ts              # Composition root — wires all dependencies
├── config/env.ts         # Centralized env parsing
├── app/                  # Application layer (router, handler, auth, scheduler)
├── adapters/whatsapp/    # WhatsApp adapter (ports, gateway, ID helpers)
├── modules/
│   ├── workouts/         # Workout tracking module
│   ├── quran/            # Quran reading module
│   ├── sholat/           # Prayer schedule module
│   ├── remind/           # Reminder module
│   └── users/            # User identity management
├── db/                   # Drizzle connection, migrations, schema aggregator
└── shared/               # Result type, identity types, and small pure helpers
```

Each module follows a consistent internal structure:

```
modules/<name>/
├── index.ts              # Registration factory (module's public API)
├── <name>Parser.ts       # Pure input parsing → Result<T>
├── <name>Service.ts      # Business logic (depends on repository interface)
├── <name>Controller.ts   # Thin handler: invocation → service → presenter
├── <name>Presenter.ts    # Pure string formatting
└── infra/
    ├── <name>Repository.ts         # Interface (contract)
    ├── drizzle<Name>Repository.ts  # Implementation (Drizzle queries)
    └── schema.ts                   # Table definition
```

See the [Architecture Guide](docs/architecture.md) for a full walkthrough of how the layers connect and how to add a new module.

---

## Development

```bash
pnpm dev              # TypeScript watch mode
pnpm build            # Compile + copy migrations
pnpm verify           # Type-check + lint (tsc --noEmit && eslint)
pnpm test             # Run unit tests
pnpm test:integration # Run repository tests against a throwaway Postgres 18 (needs Docker)
pnpm lint:fix         # Auto-fix lint issues
pnpm format           # Format with Prettier
```

---

## Internal Behavior

- **Group chats:** bot responds only when mentioned or message starts with `#`.
- **Auth:** only WhatsApp user IDs listed in `ALLOWED_WA_IDS` can execute commands.
- **Identity:** rows are keyed by the ID WhatsApp addresses a person with — a LID in most chats, not their phone number. See [Identity](#identity).
- **Remind scheduler:** runs independently after WA client is ready, polls every 30s.
- **Sholat reminders:** a 30s ticker reads the cached schedule (warming it on a miss, so a restart at any time of day recovers) and posts at each fardhu time to chats that opted in via `#sholat reminder on`. DMs are self-serve; in groups only those listed in `DIGEST_GROUP_IDS` may opt in.
- **Digest/Quran scheduler:** runs only when `DIGEST_GROUP_IDS` is configured.
- **Reconnects:** an ordinary disconnect is retried in-process on a bounded backoff. Only a logout, a restricted account, or a run of failures that exhausts the budget takes the process down for the platform to restart. Waiting for a QR scan is not a failure and spends none of that budget. While the socket is down both tickers stop, so a reminder is never claimed and dropped.
- **Client version:** every connect asks web.whatsapp.com which WhatsApp Web version it is serving and announces that one at login, because WhatsApp refuses versions it considers too old with a `405`. If the lookup fails or takes over five seconds, the bot uses the last version that worked, then the one built into Baileys. See [Troubleshooting](#troubleshooting).
- **Logout:** when WhatsApp ends the bot's link, the saved session is deleted and the process restarts at the QR screen. `/ready` answers `503` until someone scans the code. Digests and prayer reminders that fall in the gap are skipped; personal reminders wait and go out once the bot is back. See [Troubleshooting](#troubleshooting).
- **Nightly restart:** the coarse backstop for a socket wedged in a way the reconnect ladder cannot see. The bot exits cleanly at 03:00 (user timezone) and the platform brings it back. It is scheduled even when the client is stuck at the QR screen. The deploy config must relaunch on clean exits — `railway.json` uses `restartPolicyType: ALWAYS`, docker-compose uses `unless-stopped`.
- **Health endpoint:** the bot serves `GET /ready` on `PORT` — `200 READY` when the WhatsApp socket is open, `503 NOT_READY` otherwise. An external uptime monitor polls it every 5 minutes and emails on failure, so an outage surfaces in minutes rather than whenever someone notices. Monitor `/ready` specifically: any other path returns `200 OK` while the process is merely alive, which stays true when the socket is dead — the exact shape of the [2026-07-25 outage](docs/incidents/2026-07-25-whatsapp-logout-inject-crash.md).

---

## Security

Found a vulnerability? Please report it privately rather than in an issue. [SECURITY.md](SECURITY.md) explains how.

- Keep `.env` out of version control (already in `.gitignore`).
- Restrict access via `ALLOWED_WA_IDS` — no allowlist means no one can use the bot.
- Persist `baileys_auth/` and `data/` in production environments.
- Do not share terminal logs publicly (may contain operational details).

---

## Troubleshooting

<details>
<summary><strong>Bot does not respond</strong></summary>

- Check the sender's WhatsApp **ID** is in `ALLOWED_WA_IDS` — not their phone number, see [Identity](#identity)
- In groups, ensure message starts with `#` or bot is mentioned
- Set `DEBUG=true` and inspect logs
- If nobody gets a reply at all, check `GET /ready`. A `503` that does not clear usually means WhatsApp logged the bot out or is refusing its version. Both have an entry below

</details>

<details>
<summary><strong>WhatsApp logged the bot out</strong></summary>

The bot is a linked device on a WhatsApp account, the same as WhatsApp Web on a laptop, and WhatsApp can end that link. Expect it to happen sooner or later.

**How to tell**

- Nobody gets a reply, and `GET /ready` answers `503 NOT_READY`.
- The logs show `stream errored out` with code `401` and `device_removed`, then `cleared the wa session so the next boot can pair again`, then QR codes.
- That `cleared the wa session` line also says when the session was linked (`linkedAt`) and how many days ago (`sessionAgeDays`). Note both down before the logs expire. An age of almost exactly 14 days means WhatsApp has not been used on the phone since the scan.

**Why it happens**

- WhatsApp has not been used for 14 days on the phone that owns the bot's number. WhatsApp then [logs out every linked device](https://faq.whatsapp.com/378279804439436).
- WhatsApp ended the link itself. It gives no reason, and there is nothing to fix on this side.
- Someone removed the device under *Linked devices* on that phone, or the number was registered again on another phone.

**How to recover**

1. Open the deploy logs and find the newest QR code. A new one is printed every 20 to 60 seconds, each with a link that shows the same code as an image.
2. In WhatsApp on the phone that owns the bot's number, open *Linked devices*, tap *Link a device* and scan it.
3. Wait for `whatsapp socket open` in the logs. `/ready` goes back to `200`.

While it waits for a scan the bot stays up and keeps printing codes, logging `waiting for scan` between sets. `/ready` answers `503` the whole time.

**What is lost**

- Commands sent while the bot was logged out are not replayed. Ask people to send them again.
- Digests and prayer reminders that fell in the gap are skipped, not sent late.
- Personal reminders (`#remind`) wait, and go out as soon as the bot is back.

**How to make it rarer**

Open WhatsApp on that phone at least once a week. That rules out the 14-day logout. The other kind cannot be prevented, only noticed quickly, which is what a monitor on `/ready` is for.

The time this cost nineteen hours: [2026-10-03 postmortem](docs/incidents/2026-10-03-whatsapp-device-removed.md).

</details>

<details>
<summary><strong>WhatsApp refuses the bot's version (405)</strong></summary>

At login the bot tells WhatsApp which version of WhatsApp Web it is, and WhatsApp turns away versions it considers too old. The bot looks up the current version on web.whatsapp.com every time it connects, so this should be rare.

**How to tell**

- Nobody gets a reply, and `GET /ready` answers `503 NOT_READY`.
- The logs repeat `whatsapp socket closed, reconnecting` with `statusCode: 405`, and every few minutes `client disconnected — exiting for restart` with `budget exhausted (405)`.
- No QR code appears, and restarting or redeploying changes nothing.
- The close lines carry `waVersion`, the version WhatsApp refused.

**What to do**

1. Don't unlink the device. A 405 is about the bot's version, and the link is fine. Unlinking only adds a QR scan once the version problem is solved, and no QR code will appear until it is.
2. Search the logs for `could not look up the live wa web version`. If it is there, the lookup failed and the bot connected with an older version. The error on that line says why. Each connect tries the lookup again.
3. If the lookup worked and WhatsApp still refuses the version, the problem is upstream. Look for 405 reports in the [Baileys issues](https://github.com/WhiskeySockets/Baileys/issues), and update Baileys once a release fixes it.

The time this cost four hours: [2026-12-01 postmortem](docs/incidents/2026-12-01-whatsapp-version-refused.md).

</details>

<details>
<summary><strong>Scheduler not running</strong></summary>

- **Digest/Quran jobs:** verify `DIGEST_GROUP_IDS` is set and timezone/hour/minute values are correct
- **Reminders:** ensure WA client reached `ready` state; check DB for pending reminders (`sent_at IS NULL`, `scheduled_at <= now`)

</details>

<details>
<summary><strong>Authentication issues</strong></summary>

- Ensure auth path is writable (`baileys_auth/`, or `WA_AUTH_DIR` / `RAILWAY_VOLUME_MOUNT_PATH`)
- Delete auth folder and rescan QR if session is corrupted

</details>

---

## How this got here

The bot started on [whatsapp-web.js](https://github.com/pedroslopez/whatsapp-web.js), which automates the real WhatsApp Web client inside a headless Chromium. That works, and it was the fastest way to get something running. The cost only became clear later.

**The browser was most of the bill.** The bot idled at 0.75–0.85 GB of RAM, roughly three quarters of it Chromium. That was steady state, not a leak — memory returned to the same level within hours of every restart. Leaner launch flags and a nightly restart bought 15–25% and then stopped helping, because the footprint *was* the browser.

**The browser was also every outage up to then.** Both incidents before the migration trace to it:

- [July 8](docs/incidents/2026-07-08-chromium-launch-failure.md) — an image rebuild pulled a Chromium seven major versions past what puppeteer supported. A partial start then upgraded the browser profile stored on the persistent volume to a format the pinned build could no longer read, so pinning the version alone didn't fix it.
- [July 25](docs/incidents/2026-07-25-whatsapp-logout-inject-crash.md) — WhatsApp logged the device out, which is routine. whatsapp-web.js responded by re-running its page injection, which threw from an un-awaited handler. Node exited and nothing brought it back. Down most of a day.

In August 2026 the transport moved to [Baileys](https://github.com/WhiskeySockets/Baileys), which speaks the WhatsApp multi-device protocol over a plain WebSocket. Reasoning and trade-offs: [ADR 0005](docs/adr/0005-whatsapp-transport.md).

What changed:

| | Before | After |
|---|---|---|
| Memory (steady state) | 0.75–0.85 GB | under 100 MB |
| Image | ~1.2 GB | ~250 MB |
| Runtime deps | 5 (incl. puppeteer tree) | 5, no browser |
| Chromium version pinning | required | gone |
| Browser profile on the volume | required | gone |

Two things worth recording honestly. A long-running bug where the nightly Quran reminder silently stopped firing turned out not to be in the Quran module at all — it was the group-participant lookup underneath it, and it disappeared with the migration after three rounds of fixes aimed at the wrong layer. And the migration itself nearly shipped a silent data bug by assuming user IDs were phone numbers; checking the actual table before cutover is what caught it, which is why [Identity](#identity) now leads the docs.

Baileys is unofficial too, so the account-ban risk is unchanged. That was accepted rather than solved.

Nor did the migration stop WhatsApp from logging the bot out. On [October 3](docs/incidents/2026-10-03-whatsapp-device-removed.md) it removed the linked device again. The process handled it the way the July fixes meant it to: it dropped the dead session, restarted and printed a QR code, and the monitor had the outage within three minutes. The bot was still down for nineteen and a half hours, because the last step is a person scanning that code. Closing that gap is the open problem.

[December 1](docs/incidents/2026-12-01-whatsapp-version-refused.md) was a different kind of outage. WhatsApp stopped accepting the client version built into the Baileys release the bot runs, and refused every login for four hours. No restart could fix it, because every restart sent the same number. The bot now asks web.whatsapp.com for the current version each time it connects.

---

## Documentation

| Document | Description |
|---|---|
| [Context & Glossary](CONTEXT.md) | What the project is, the modules, and the domain words it uses |
| [Architecture Guide](docs/architecture.md) | How the codebase is structured, key patterns, and step-by-step guide for adding new features |
| [Architecture Decisions](docs/adr/) | The non-obvious calls — reminder delivery, the hexagonal split, the Baileys transport, location matching — and why |
| [Incident Postmortems](docs/incidents/) | What broke in production, why, and what changed as a result |

---

## Contributing

This is a personal project, but issues and pull requests are welcome — bug reports, small fixes, and ideas all help.

**Getting set up**

Follow [Quick Start](#quick-start) to run it locally. For the bigger picture, [CONTEXT.md](CONTEXT.md) explains the domain words and the [Architecture Guide](docs/architecture.md) shows how the modules fit together.

**Making a change**

- Branch off `main` and keep changes focused.
- Follow the existing module shape (parser → service → presenter → repository), and add tests where it makes sense.
- Open a pull request against `main` with a short note on what changed and why.

Before opening a PR, run the same checks CI does:

```bash
pnpm format:check   # formatting
pnpm verify         # type-check + lint
pnpm test           # unit tests
```

If you touched a repository or a migration, also run `pnpm test:integration`. CI doesn't run it yet, and it needs Docker.

Adding a new command? The [Architecture Guide](docs/architecture.md#adding-a-new-feature) has a step-by-step walkthrough and a checklist.

---

## License

MIT
