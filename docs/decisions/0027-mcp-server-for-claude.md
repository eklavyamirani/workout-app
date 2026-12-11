# 0027 — MCP server for Claude: read the workout log, plan a workout to start

- Date: 2026-12-10 · Status: agent-decided (owner asked for the feature, for authentication so only they can connect, and to merge and deploy)
- Decided by: Claude Code session, from the owner's request · Affects: `server/Mcp/*`, `server/Program.cs`, `server/Data/UserDirectory.cs`, `server/Middleware/UserResolverMiddleware.cs`, `server/server.Tests/{McpTests.cs,Fixtures/StubIdentityProvider.cs}`, `src/types/index.ts`, `src/utils/schedule.ts`, `src/components/{RollingCalendar,ProgramList,SessionView,WorkoutPreview}.tsx`; app-platform `gitops/apps/workout/app.yaml`
- Reversibility: easy. Unset `MCP_ALLOWED_GROUPS` or `APP_URL` and the endpoint is not mapped; drop `mcpResource` in app.yaml and Pocket ID stops issuing tokens for it. Planned workouts are ordinary programs the owner can delete; `schedule.mode: 'once'` is new and optional (old clients show such a program under New workout only).

## Context
The owner wants Claude (custom connector) to read their workout log (recent workouts, exercises, sets,
weights) and to add a planned workout they then start in the app, with only them able to connect.

The app is local-first: the SPA syncs JSON values per key (`programs:*`, `activities:*`,
`sessions:{date}:{programId}`) to `user_data`, isolated per user by RLS. The platform already lets
Claude sign in to an app's MCP endpoint (app-platform record 0193): Pocket ID accepts Claude's Client ID
Metadata Documents (CIMD) and issues tokens whose `aud` is the app's MCP URL when the app declares
`oidcClient.mcpResource`. Any Pocket ID account can get such a token, so the app must check groups.
Papertrade (record 0192) is the reference: `platform-admins` from userinfo.

## Decision
- **Endpoint** `https://workout.app.ekkylab.uk/api/mcp`, Streamable HTTP, stateless, with the official
  C# SDK (`ModelContextProtocol.AspNetCore` 2.4.1). Under `/api` so the edge already routes it to the API.
- **Authentication**: OAuth 2.1 through the platform's Pocket ID. A 401 names the RFC 9728 metadata at
  `/.well-known/oauth-protected-resource/api/mcp` (routed to the API in app.yaml), which names Pocket ID
  as the authorization server. Separate JwtBearer scheme `McpBearer`: signature, issuer, expiry, and
  audience = the MCP resource only (the SPA's client id is refused, and MCP tokens are refused by
  `/api/sync`). Then Pocket ID userinfo (cached 5 min per token) must return the same `sub` and a group in
  `MCP_ALLOWED_GROUPS` (`platform-admins`). The endpoint is not mapped unless `APP_URL` and
  `MCP_ALLOWED_GROUPS` are set (fail closed).
- **Identity**: the token's `(iss, sub)` maps to the same `users` row as the app (record 0004), and every
  tool runs in one transaction carrying the RLS user id (record 0002).
- **Tools**: `list_programs`, `get_recent_workouts`, `get_exercise_history` (read-only), `plan_workout`.
- **A planned workout is a one-off program**: `schedule: { mode: 'once', date }`, its exercises as the
  program's activities with the plan text in `description` (shown as "Plan" while logging and in the
  preview) and `startingWeight` = the planned weight (prefills the weight field). It is on the calendar
  on that date and under New workout until the date passes. The tool writes `activities:*`,
  `programs:*` and appends to `programs:list` with a version check; the app's next pull picks them up
  (`programs:list` conflicts merge on the client).

- **Behind the edge** (fix after the first deploy, 2026-12-11): TLS ends at Traefik, so the API saw
  `http` and the SDK refused to serve the `https` metadata URL (404). The API now applies
  `X-Forwarded-Proto` (only that header; the pod is reachable only through Traefik, which sets it).
  Tests run the app on an `https` URL with requests arriving over `http` plus the header, as on the platform.

## Alternatives
| Option | Pros | Cons |
|--------|------|------|
| **Chosen: one-off program (`mode: 'once'`)** | Uses the existing start flow, history and prefill; one small client change; plan stays readable after the workout | Programs list grows by one entry per plan (labelled "Planned", deletable) |
| A `planned` session in an existing program | No new program | New session status every view must understand; exercises not in the program would need adhoc activities; GZCLP rotation would be disturbed |
| Interval schedule with `createdAt` = date and `until` = date | No client change | Depends on parsing a timestamp as a local day; plan text would not show while logging |
| Pre-registered Pocket ID client typed into Claude's advanced settings | Group restriction at the IdP | Manual secret per Claude surface; record 0193 chose CIMD for all apps |
| Allow any Pocket ID account (data is per-user anyway) | Others could use it | Owner asked that only they can connect |

## Security impact
New public endpoint `/api/mcp` and metadata path; both need a valid bearer token except the metadata
(public by design). Write access is limited to adding new keys and appending to `programs:list`; no tool
deletes or overwrites logged workouts. Tokens are audience-bound, so a token for papertrade or the SPA is
refused here and vice versa.

## Revisit if
- The owner wants Claude to edit or delete planned workouts, or log sets.
- Pocket ID gains group restrictions for CIMD clients (move the check there too).
- Weights in kg are needed (the app assumes lbs throughout).

## Review
(owner's comments)
