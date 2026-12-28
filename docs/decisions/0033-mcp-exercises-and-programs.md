# 0033 — MCP: the app's exercises, and programs with several workouts

- Date: 2026-12-28 · Status: accepted (step 4 of record 0030)
- Decided by: owner (0030) and Claude Code session (details below) · Affects: `server/Mcp/{Exercises,WorkoutStore,WorkoutTools*}.cs`, `server/Program.cs`
- Reversibility: easy. No schema change; new data has the shapes the app writes (0030, 0031).

## Context
- The tools matched exercises by exact name, so "Lateral raises" planned by Claude was a new exercise
  next to "Lateral raise", without its history.
- `BaseId` gave every imported exercise (`activity_<time>_<index>`) the id `activity`: a plan for one of
  them was linked to all. The app had the same bug (fixed with 0031).
- Claude could plan one-off workouts only, and saw a program as one list of exercises.

## Decision
- `Exercises.cs` repeats the app's rules in C#: base id, name key, stored records. The tests on both sides
  read the same cases, `server/server.Tests/Fixtures/exercise-rules.json`. History, plans and new programs all go through it.
- `get_exercise_history` returns notes and cues too, and includes sessions of deleted programs when the
  exercise is kept.
- `list_programs` shows the workouts in order with the next one marked, and targets; `get_recent_workouts`
  names the workout done.
- `create_program` makes a program of 1–14 workouts on weekdays, every N days or any day. Its weights are
  starting weights, so they are not written into the exercise's text, which would go stale.
- Planned sets and reps are also stored as the activity's `target`, so the app suggests the weight for that
  rep range. The plan's text stays: `update_planned_workout` and app versions before 0031 read it.
- What `create_program` writes is a fixture (`mcp-program.json`): the server test compares with it, and an e2e
  test opens it in the app.

## Alternatives
| Option | Pros | Cons |
|--------|------|------|
| **Chosen: rules in C# and TypeScript, same test cases** | No migration, works for data already synced | Two copies to keep in step |
| Store every exercise as a record and only use ids | One rule | Needs a migration on every device; decided against in 0030 |
| `plan_workout` once per day of the rotation | No new tool | One-off programs pile up and nothing takes turns |
| Also edit or archive programs through MCP | Complete | The app's editor does it; an edit from here can lose to one made in the app |

## Revisit if
- The owner asks Claude to change a recurring program: add an update tool then.
- The app's name rules change: add the case to `exercise-rules.json`, then change both copies.

## Review
