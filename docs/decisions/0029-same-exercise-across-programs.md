# 0029 — The same exercise across programs: pick it, and its notes and sets carry over

- Date: 2026-12-27 · Status: agent-decided
- Decided by: Claude Code session, from an owner report and issue #15 · Affects: `src/utils/exerciseCatalog.ts`, `src/utils/exerciseHistory.ts`, `src/components/ExercisePicker.tsx`, `src/components/SessionView.tsx`, `src/components/CreateProgram.tsx`, `src/App.tsx`, `src/utils/exerciseId.ts`, `server/Mcp/WorkoutTools.cs`, `e2e/exercise-identity.spec.ts`
- Reversibility: easy. No new fields, no stored data rewritten, no server change (the base id follow-up changes only how the server reads ids).

## Context
- Adding an exercise took free text only, so the log has "Cable crunch" and "Cable crunches", "Lateral
  raise" and "Lateral raises" as separate exercises.
- Spelling was only half of it. Notes ("Last time") and prefill were looked up by activity id within one
  program (records 0016, 0026), so even an identically named exercise in another program started blank.
  Every workout planned over MCP (record 0027) is a new program, so it always started blank.

## Decision
- **Same exercise** = same base id (the id without the program prefix or `_timestamp_random` suffix, as MCP
  plans already make them) or same name key. The key ignores case, accents, punctuation, spaces and
  plurals, and expands db/bb/kb and the spelling "dumbell". A different word is a different exercise:
  "Bicep curls" and "Dumbbell bicep curl" are not joined automatically.
- **Matched when read**, so exercises already stored under two spellings share history at once.
- **Notes and prefill** come from the latest earlier session of any program with that exercise. This
  supersedes "history doesn't cross programs" in 0016. Exceptions: ballet routines (their notes describe
  that class's combination), and sets of an activity with a tier or starting weight (GZCLP, planned
  workouts), where the program prescribes the weight: only its own sets replace it.
- **Adding** (mid-workout and Create Program): the name field searches the user's exercises from all
  programs, then the built-in library for lifting programs. A picked exercise keeps its base id and name.
  A typed name with the key of an exercise the user has becomes that exercise; if it is already in the
  workout, it opens. "Also add to every future workout" applies to picked ones too.
- **Base id of GZCLP lifts** (follow-up, 2026-12-27): `getBaseExerciseId` and the server's `BaseId` took
  the lift in `program_<n>_squat` for the random suffix and returned `program`, the same for squat, bench,
  deadlift, ohp and rdl. Both now drop the program prefix first. Stored ids are not rewritten: references
  exist only for ballet movements, whose ids have no such prefix.

## Alternatives
| Option | Pros | Cons |
|--------|------|------|
| **Chosen: match by base id or name key when read** | Fixes existing data; no migration or sync change | Name rules in code; synonyms need the picker |
| Picker only | Small | Notes still stay in one program; existing duplicates unchanged |
| Global exercise table with `exerciseId` on activities | Explicit identity, rename and merge | Migration of synced blobs, MCP and import/export changes |
| Fuzzy automatic matching | Catches synonyms | Would join different lifts (front squat and squat) and show wrong weights |

## Revisit if
- The owner wants to join existing synonyms ("Bicep curls" and "Dumbell bicep curl"): needs a merge action,
  which needs explicit identity.
- The exercise page (#74) is built: it should use `isSameExercise`.
- MCP `get_exercise_history` and `plan_workout` still match names exactly (ignoring case); give them the
  same key if Claude's history misses a spelling.

## Review
(owner's comments)
