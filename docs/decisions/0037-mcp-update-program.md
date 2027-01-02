# 0037 — MCP: `update_program` changes a program in place

- Date: 2027-01-01 · Status: agent-decided (the owner asked for the tool)
- Decided by: owner (edit programs from the connector) and Claude Code session (details below) · Affects: `server/Mcp/WorkoutTools.EditProgram.cs`, `server/Program.cs`
- Reversibility: easy to remove. No schema change; it writes what the app's editor writes (0031).

## Context
- Claude could create programs but not change them (0033), so each tweak became a new copy, with its rotation
  started over, and the owner deleted the old one by hand.

## Decision
- **A patch by exercise id**: `changes` (targets, starting weight, notes, swap, remove), `add` and `name`. What
  is not given stays. All of it is saved in one transaction, or none.
- **A swap is a new exercise in the same place**, with its own id, so the old one's sets are not taken for its.
  It is matched to the user's exercises by the rules of 0033. It keeps the tier; notes and targets are not copied.
- **Logged exercises stay** in the program outside the plan (`adhoc`), as in the app's editor, so past workouts
  keep their names. Unlogged ones are dropped. Sessions are never written.
- **Rotation**: `lastWorkoutDay` and workout numbers are not touched. `programs:{id}` is written only if the
  name or the exercises of a workout changed.
- Refused if a workout of the program was active in the last 15 minutes (as 0028), for planned one-offs (they
  have `update_planned_workout`) and for ballet. Old `gzclp` programs: name, targets and notes only.
- `mcp-program-edited.json` is what the server writes; an e2e test opens it in the app.

## Alternatives
| Option | Pros | Cons |
|--------|------|------|
| **Chosen: patch by exercise id** | Small calls; can't drop what it doesn't mention | More rules than a replace |
| Replace a workout's whole list, as `update_planned_workout` | Simple | Claude must repeat every note and target; a slip loses them |
| Keep the exercise id on a swap | Only one key written | The old exercise's sets become the new one's history |
| Schedule and workout order too | Complete | The app's editor does it; not asked for |

## Limits
- A starting weight only counts until the exercise is logged; then the app suggests the last logged weight.
- No undo.
- A workout done offline and not synced is unknown to the server. If the program is edited before that phone
  syncs, the server's program wins and the rotation stays one workout behind. The workout itself is kept.

## Revisit if
- The owner wants schedule, order or whole workouts changed from Claude.

## Review
