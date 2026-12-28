# 0030 — Exercises are shared; programs only place them

- Date: 2026-12-27 · Status: accepted (design reviewed with the owner in chat); step 1 built, steps 2–4 planned
- Decided by: owner and Claude Code session · Affects (step 1): `src/types/index.ts`, `src/utils/exercises.ts`, `src/utils/exerciseHistory.ts`, `src/components/{SessionView,GZCLPSetup,PastNotes,ExerciseCues}.tsx`, `src/App.tsx`, `src/storage/adapter.ts`, `server/Data/Seed/sanitize.sql`
- Reversibility: easy for step 1. One new optional key (`exercises:{id}`); no stored data is rewritten.

## Context
- `Activity` did three jobs: what the exercise is, its place in a program, and what its history is filed
  under. Each fix (0016, 0029) showed another leak.
- GZCLP: bench is T2 on day 1 and T1 on day 2 with one activity id, so each prefilled the other's weight.
  Setup asked for one starting weight for both.
- Owner: a program is a combination of movements; weights, notes and future metadata belong to the
  movement and transfer. GZCLP, its rotation included, is just a plan of workouts.

## Decision
**Model**

| | Is | Holds |
|---|---|---|
| Exercise | the movement, one for all programs | name, cues; later rename, merge |
| Activity | its slot in one program | tier/target, starting weight, plan text |
| ActivityLog | what happened | sets, session notes |

Nothing derived is stored on the exercise (no "last weight"): it always comes from the logs.

**Step 1 (this change)**
- **Exercises are worked out when read** (`listExercises`), by base id or name (0029). A record is stored
  only when it holds something the activities can't tell: cues, or the ids of a deleted program's
  exercises, whose sessions would otherwise lose their history. `ids` lists the base ids of its activities.
- **Weight**: the last set in the slot's rep range (1–5, 6–12, 13+), whichever program it was in. A slot
  without a target takes the last set of any reps. A set done in a GZCLP tier counts for the tier's reps,
  so an AMRAP set of 8 at the T1 weight is not offered for T2. Reps come from the target if there is one.
  The source ("Last: 135 × 8 · Sat, Dec 26 · Upper") is shown, since a light day carries over too.
- **Set on purpose wins**: a starting weight holds until a set in that range is logged after the program was
  created; a workout planned for one day keeps its planned weight.
- **GZCLP setup** makes one activity per exercise and tier, each with its own weight, filled in from history.
  Ids are `<exercise>_<time>_<random>` like everywhere else. Programs made before keep one activity for both
  tiers; their logs get the tier from the session's `workoutDay`.
- **Notes**: the exercise's last note, from any program and tier, labelled; "Show 5 more", or the notes of the
  last N workouts with the exercise, or of the last N days.
- **Cues**: standing text per exercise, shown in every program.

**Next steps**, each its own change:
2. Plans hold one or more workouts, with an order (rotate) separate from the schedule (when). GZCLP becomes a
   template; existing programs can be combined into one plan. Slots get optional target sets and reps.
3. Exercise page (#74), with rename and merge (adds to `ids`).
4. MCP: same exercises, structured targets, plan a rotation.

GZCLP progression (+5 lbs, changing sets and reps) is not built. If it is, it is an optional rule on a slot,
not a program type.

## Alternatives
| Option | Pros | Cons |
|--------|------|------|
| **Chosen: exercises worked out when read, stored on demand** | No migration; old clients and the MCP server need no change | Links by base id, a naming rule every writer must follow |
| `exerciseId` on every activity and log, records for all | Explicit | Rewrites every program's activities; phone and laptop would each create the records and conflict; MCP plans lack the field until step 4 |
| History by GZCLP tier ("track") | Exact for GZCLP | Walls weights off by program; the owner wants them to transfer |
| Separate exercises "Bench T1", "Bench T2" | Simple | Splits cues, notes and history |
| Estimate a weight across rep ranges (1RM formula) | Always a suggestion | A guess shown as if it were history |

## Revisit if
- Rep ranges are too coarse (5 and 6 reps fall apart, 6 and 12 together).
- The same exercise on other equipment needs its own weight (cable crunch 110 with two pulleys, 55 with one).
- Ordinary programs suggest a low-rep weight after a GZCLP day: they have no target until step 2.

## Review
