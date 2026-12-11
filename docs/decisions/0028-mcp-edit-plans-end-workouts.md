# 0028 — MCP: change or delete a planned workout; end or correct a workout left open

- Date: 2026-12-11 · Status: agent-decided (owner asked for both tools)
- Decided by: Claude Code session, from the owner's request after validating record 0027 · Affects: `server/Mcp/WorkoutTools{,.Plans,.Sessions}.cs`, `server/Mcp/WorkoutStore.cs`, `server/Program.cs`, `server/server.Tests/{McpEditTests,McpTests}.cs`
- Reversibility: easy (server-only tools). Data written uses the app's own shapes; deletes are the app's sync tombstones.

## Context
The owner validated the MCP server (record 0027) and asked for: editing and deleting planned workouts
not yet started, and a tool to end a workout left in progress with an end time, because past sessions
show durations of 2931, 742 and 2 minutes (left open, or closed late). Their first `list_programs`
call once returned an error with no text.

## Decision
- **`update_planned_workout`** (programId; name, date, notes, exercises — only what changes; exercises
  replace the list) and **`delete_planned_workout`** (programId). Only for `schedule.mode = 'once'`
  programs (plan_workout's) with no session other than a skipped one; anything else is refused with the
  reason. A skipped day logged nothing: it is deleted with the plan, and on a date change (its key
  holds the old date and would keep the card there).
- The plan is read back from the activities (`description` = "Workout: notes", then "5 × 3 @ 225 lbs",
  then exercise notes, as plan_workout writes it), so changing only notes or the date keeps sets, reps
  and weights. An exercise that stays in the plan keeps its id.
- Delete = the app's own delete: `programs:{id}` and `activities:{id}` marked deleted, the id removed
  from `programs:list`.
- **`end_workout`** (date, programId; endTime, startTime, status). It covers both cases the owner
  described:
  - in progress → ended. Status `partial` by default (the app's End, record 0026), `completed` if
    asked. End time defaults to the last logged activity (the app's End). A GZCLP day that logged
    something advances the rotation, as in the app.
  - completed/partial → only the times are corrected (status unchanged), so the 2931- and 742-minute
    workouts can be fixed, and a late start (the 2-minute one) via startTime.
  Times must carry a UTC offset (the server doesn't know the user's zone). Duration = whole minutes,
  as the app computes it. Refused: end before start, end in the future, longer than 12 hours, skipped
  days, and an in-progress workout with activity in the last 15 minutes (it may be open in the app,
  and on a sync conflict the server's copy wins, so the app's next save would be lost).
- **Errors** are `McpException`s, whose message reaches Claude (the SDK hides any other exception's
  message: "An error occurred invoking …" with nothing else, likely the owner's empty error).
- **Reliability**: read-only tools no longer lock rows (`FOR UPDATE` only for writing tools), and a
  transient database error reruns the tool's transaction once (nothing was committed). The owner's
  one-off error could not be traced: workout's container logs are only in Loki, not in Log Analytics
  (`scripts/status azure kql` found none). A stale pooled connection after idle is the likely cause.

## Alternatives
| Option | Pros | Cons |
|--------|------|------|
| **Chosen: end_workout also corrects finished workouts** | Fixes the durations the owner listed, which are already closed | One tool, two behaviours (described in its text) |
| end_workout for in-progress only | Literal reading of the ask | The 2931/742-minute workouts are finished; they would stay wrong |
| Store the plan as structured data on the program | No parsing | A field the app doesn't know; plans made before need parsing anyway |
| Allow editing started plans | More flexible | Would change exercises under logged sets |
| Ending in-progress defaults to `completed` | Shorter call | The app's own End marks `partial`; Claude can't know every exercise was done |

## Revisit if
- The owner wants Claude to fix data in bulk (e.g. all sessions longer than N hours).
- Logs show another cause for the one-off error (Grafana → Loki, namespace `workout`).

## Review
(owner's comments)
