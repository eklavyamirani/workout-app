# Workout Tracker

## Overview
```
This application is a workout tracker that I want to use to track my workouts. My goal for this app is to require minimal interactions to plan and track my workouts, and get insights (progressions, rest times, plateaus, deload time, etc).
```

## Features
- Multiple program types: weightlifting (with a GZCLP template), ballet, skill practice, cardio, custom
- Programs with several workouts that take turns, on set days or whenever you train
- Track weights, sets, reps, durations, and ballet routines
- Rolling calendar with upcoming sessions
- A page per exercise: every workout's sets and notes, top weight over time; rename and merge duplicates
- Research notes in Markdown, with search and dated reflections
- Cross-device sync with user accounts (optional)
- Anonymous mode — works fully offline with localStorage, just like a static site
- Import/export programs as JSON

## Architecture

The app is a local-first React SPA. Data lives in localStorage and syncs to a backend when signed in.

```
Browser (React + Vite)
  ├── adapter.ts    — storage API (get/set/delete/list)
  ├── local.ts      — localStorage read/write
  ├── sync.ts       — dirty tracking, debounced push/pull
  ├── remote.ts     — API client (Bearer JWT)
  └── oidc.ts       — OIDC authorization code flow (PKCE)
                │
                │ Authorization: Bearer <JWT>
                ▼
Traefik (reverse proxy, routes /api/* and /application/*)
                │
    ┌───────────┴───────────┐
    ▼                       ▼
ASP.NET Core API        Authentik (OIDC IdP)
    │
    ▼
PostgreSQL (user_data + RLS)
```

### Auth modes

| Mode | Sync | Storage | How to enter |
|------|------|---------|--------------|
| **Anonymous** | Off | localStorage only | Click "Try without an account" |
| **Authenticated** | On | localStorage + server | Sign in via Authentik OIDC |

Anonymous users can sign in later — their local data is migrated to the server automatically.

## Preview
Below is a preview of the application:

![Workout Tracker Preview](./public/screenshot.jpeg)

## Installation (Dev)
0. Use the devcontainer (or use the compose to attach to the app container)
1. Navigate to the project directory:
   ```bash
   cd workout-app
   ```
2. Install dependencies:
   ```bash
   npm install
   ```

## Usage (Dev)
1. Start the development server:
   ```bash
   npm run dev
   ```
2. Open the application in your browser at the URL provided by the development server.

### With full stack (sync + auth)

To develop with the backend, Authentik, and sync enabled:

```bash
# Start the full stack (Traefik, Authentik, API, PostgreSQL)
cd deploy
docker compose up -d

# Set up Authentik OIDC provider (first time only)
bash ../scripts/setup-authentik.sh

# Start the frontend dev server (proxies /api and /application to localhost:80)
cd ..
npm run dev
```

The Vite dev server proxies `/api`, `/application`, and `/.well-known` to `http://localhost` (Traefik on port 80).

### Demo kit (fixture data, no sign-in)

`demo/` starts the whole app (Postgres, API and front end) with the preview fixture, already signed in as
a fixture user through a stand-in identity provider, and records Product Scout demo videos against it.
It needs Docker (`colima start` on macOS). Details: [demo/README.md](demo/README.md).

```bash
npm --prefix demo ci
npm --prefix demo run serve     # prints a URL; Ctrl+C stops it
npm --prefix demo run stop      # stops every demo stack, leaves nothing running
node demo/runner/demo.mjs demo/proposals/adhoc-workout-check.json   # 60-second demo video
```

### Product Scout

`scout/` holds the Product Scout kit: a Claude session researches what lifters and dancers struggle with and
proposes up to five changes per run; the owner approves, rejects or parks each one. Start with
[scout/README.md](scout/README.md) and [scout/run.md](scout/run.md). Proposals are issues labelled `proposal`.

## Testing

### Unit Tests (Vitest)

```bash
npm run test:unit
```

### E2E Tests (Playwright)
End-to-end tests are written using Playwright and validate all major user flows.

```bash
# Run all tests
npm run test:e2e

# Run tests in UI mode (interactive)
npm run test:e2e:ui

# Run specific test file
npx playwright test e2e/program.spec.ts

# Run tests matching a pattern
npx playwright test --grep "ballet"
```

### Backend Integration Tests
The API's xUnit tests use Testcontainers with real PostgreSQL 18 and PgBouncer (transaction
mode, as on the app platform), so they need a Docker daemon (on macOS: `colima start`). The
.NET SDK is pinned in `mise.toml`:

```bash
mise install
dotnet test server/server.Tests
```

### Platform Contract Smoke Test
Runs the API image the way the app platform will (migrate job as the owner, API as the
runtime role behind PgBouncer, read-only root filesystem, non-root):

```bash
bash scripts/test-platform-contract.sh
```

To run the API outside containers, apply the schema first with
`dotnet run --project server -- --migrate`; the API never migrates on startup.

### Docker-compose Health Checks
Verifies all services start and respond correctly:

```bash
bash scripts/test-docker-compose.sh
```

### Test Artifacts

Two directories are generated during test runs (both are ignored in git):

**`playwright-report/`** - Interactive HTML Dashboard
- Single comprehensive report with all test results
- Includes screenshots, videos, and test timings
- Access via: `npm run test:e2e:report`

**`test-results/`** - Raw Per-Test Artifacts
- One directory per test with screenshots, videos, and traces
- Best for: investigating specific test failures

### Test Coverage
The E2E test suite covers:
- **Auth Gate** (6 tests) — Anonymous mode entry, data persistence, no API calls
- **Ballet** (43 tests) — Setup wizard, routine builder, sessions
- **Program Setup** (4 tests) — Exercise selection, custom exercises, weight entry
- **GZCLP** (3 tests) — Weightlifting program setup and progression
- **Sessions** (3 tests) — Duration-based, skip, weightlifting sets
- **Calendar** (3 tests) — Rolling calendar, scheduling
- **Import/Export** (6 tests) — Program export, import, validation
- **Multi-Program** (2 tests) — Managing multiple program types together
- **OIDC** (6 tests) — Sign-in discovery endpoints, RP-initiated sign-out, session clearing

## Claude (MCP)

The API serves an MCP server at `https://workout.app.ekkylab.uk/api/mcp` (record 0027). Tools:
`list_programs`, `get_recent_workouts`, `get_exercise_history`, `plan_workout` (adds a one-off
workout to the calendar for you to start), `create_program` (a recurring program of workouts that
take turns; record 0033), `update_program` (changes one in place: name, targets, notes, swap, add or
remove exercises; record 0037), `merge_exercises` (joins two names of one exercise; no undo; record 0034),
`update_planned_workout` / `delete_planned_workout`
(a planned workout not started yet; record 0028), `end_workout` (ends a workout left in progress,
or corrects the start/end time of one closed late). Weights are in lbs.

Add it in Claude: Settings → Connectors → Add custom connector, URL
`https://workout.app.ekkylab.uk/api/mcp`, no client id or secret. Claude Code:

```bash
claude mcp add --transport http workout https://workout.app.ekkylab.uk/api/mcp
```

Sign-in goes through the platform's Pocket ID (passkey, then consent). Claude identifies itself with
its Client ID Metadata Document (app-platform record 0193). The server accepts only tokens whose
audience is the `/api/mcp` URL, from members of `MCP_ALLOWED_GROUPS` (`platform-admins`), checked via
Pocket ID userinfo. Configuration: `APP_URL` (public URL) and `MCP_ALLOWED_GROUPS`; without both the
endpoint is off. `MCP_EXTRA_AUDIENCES` accepts more audiences (normally empty).

## Deployment
Deployed environments run on the app platform (`eklavyamirani/app-platform`) from
`platform.toml`: static SPA served by the platform edge, `api` service on `/api/*`, Postgres
with a separate runtime role, and sign-in through the platform's Pocket ID. Decisions are in
`docs/decisions/`, with open follow-ups listed in `docs/decisions/README.md`.

`deploy/README.md` describes the local full-stack environment (Traefik, Authentik, Postgres).

**PostgREST preview.** A PR the owner approves with `scripts/preview azure workout <pr> --variant
postgrest` (in the platform repo) gets a preview where the platform's PostgREST replaces the .NET
API on the same tables (decisions 0018 and 0020, app-platform records 0046 and 0052). `db/migrations/` holds the schema and the sync API as SQL functions
(`/api/rpc/sync_push`, `/api/rpc/sync_pull`, same JSON as `/api/sync/*`); CI builds the
`workout-db` image that applies them. Production keeps the .NET API.

## Project Structure

```
src/
  components/       — React components (App, AuthGate, SyncStatus, Toast, ...)
  storage/
    adapter.ts      — Public storage API (triggers sync when authenticated)
    local.ts        — Raw localStorage operations
    auth.ts         — Auth state management
    oidc.ts         — OIDC authorization code flow with PKCE
    remote.ts       — API client (/api/sync/push, /api/sync/pull)
    sync.ts         — Dirty tracking, debounced push/pull, migration
  types/            — TypeScript type definitions
  utils/            — Utility functions
server/             — ASP.NET Core 8 Minimal API
  Endpoints/        — POST /api/sync/push, GET /api/sync/pull
  Middleware/        — JWT → user resolution + RLS
  Data/             — PostgreSQL schema, migrator (--migrate), seed scripts (--seed)
  server.Tests/     — xUnit integration tests (Testcontainers)
db/                 — PostgREST layout (previews): migrations/ (schema + sync API in SQL), workout-db image
deploy/             — Docker, docker-compose, nginx
scripts/            — Authentik setup, docker-compose test, platform contract smoke test
platform.toml       — App platform manifest
e2e/                — Playwright E2E tests
```
