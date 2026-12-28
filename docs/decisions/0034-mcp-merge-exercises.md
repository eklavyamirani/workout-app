# 0034 — MCP: `merge_exercises`; no semantic search

- Date: 2026-12-28 · Status: accepted
- Decided by: owner (asked for the tool; doubted semantic search) and Claude Code session (details below) · Affects: `server/Mcp/{WorkoutTools.Merge,Exercises}.cs`, `server/Program.cs`
- Reversibility: the tool easy to remove. A merge has no undo (0032); logged sets and notes are not touched.

## Context
- Duplicates can be merged in the app only (0032). Claude sees all exercise names and can point out the pairs.

## Decision
- `merge_exercises(from, into)` does what the app's merge does: `into`'s name in every program, one record
  with both ids and cues.
- One pair per call, by full name or id. A partial name is refused, so it can't hit the wrong exercise. The
  description tells Claude to have the pair confirmed by the owner; the server can't check that.
- Refused if a workout was active in the last 15 minutes, as `end_workout` (0028).
- **No semantic search.** The exercise list is short enough for Claude to read whole, and it knows that "RDL"
  is a Romanian deadlift. `get_exercise_history` returns an exercise's notes, `get_recent_workouts` all of them.

## Alternatives
| Option | Pros | Cons |
|--------|------|------|
| **Chosen: one pair per call** | Each merge is confirmed and checked | Several calls for several pairs |
| A dry run first, then a confirm token | The server enforces the two steps | Claude can do both steps alone; it proves nothing about the owner |
| Semantic search (pgvector and an embedding model) | Finds notes by meaning in a very long log | An extension on the platform's Postgres, an embedding service that gets the notes, and re-indexing on every sync |

## Revisit if
- Notes across years no longer fit in what Claude can read: add a text filter to `get_recent_workouts` first.
- A merge needs undoing: see 0032.

## Review
