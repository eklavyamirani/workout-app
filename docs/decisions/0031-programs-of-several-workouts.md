# 0031 — Programs can hold several workouts that take turns; GZCLP is one of them

- Date: 2026-12-28 · Status: accepted (step 2 of record 0030)
- Decided by: owner (0030) and Claude Code session (details below) · Affects: `src/types/index.ts`, `src/utils/{workouts,exerciseHistory,exerciseCatalog,importExport}.ts`, `src/components/{WorkoutsEditor,SchedulePicker,EditProgram,CreateProgram,GZCLPSetup,RollingCalendar,ProgramList,SessionView,WorkoutPreview}.tsx`, `src/App.tsx`
- Reversibility: easy. New optional fields only; programs with one workout are stored as before. An older client shows a new rotating program as one workout with all its exercises.

## Context
- A program was one list of exercises. Only GZCLP had several workouts, in its own key and type, so an
  ordinary week (legs, chest, back) had to be several programs and nothing said which one is next.
- A program could not be changed after it was created.
- The owner: GZCLP is not special, its rotation included; existing programs should be combinable.

## Decision
- **`Program.workouts?: { number, name, activityIds }[]`**, in rotation order, stored only when there is more
  than one. An activity belongs to one workout, so its target and starting weight can differ per workout.
- **Rotation**: next is the workout after `lastWorkoutDay`, by position. `number` stays with a workout when
  it moves, and is not reused once a session has it. Sessions keep using `workoutDay`, so MCP `end_workout`
  advances any rotation unchanged.
- **Order and schedule are separate.** On set days the calendar shows the workouts ahead in turn (Mon Upper,
  Wed Legs, …). With "Any day" (GZCLP's default) every day offers the next one. A skipped day does not use up
  a workout. New workout lists every workout of the program, next one first.
- **GZCLP is a template**: setup makes an ordinary program with four workouts and tier labels. Programs with
  the old `gzclp:{id}:days` still work; their workouts can't be edited, only name and schedule.
- **Targets**: optional sets and reps per exercise; a tier supplies its own. Each set stores `targetReps`
  (same field as PR #44), and counts for that rep range later (0030).
- **Editing**: tap a program under Programs. An exercise removed from the plan stays in the program outside
  the plan (`adhoc`) if it was logged, so past workouts keep its name.
- **Combining** copies a program's exercises in as a workout. The originals are archived by default
  (`isActive: false`): off the calendar and New workout, past workouts stay, restorable under Programs.
- **Fix**: imported exercises (`activity_<time>_<index>`) all had the base id `activity`, so 0029 took them
  for one exercise. Their whole id is now the base id. The MCP server has the same rule; that follows in step 4.

## Alternatives
| Option | Pros | Cons |
|--------|------|------|
| **Chosen: workouts on the program** | One write per change, syncs with the program | Program and activities are two keys, as before |
| One activity shared by several workouts, target per slot | Fewer activities | Starting weight and logs of the two slots mix (the T1/T2 bug) |
| Refer to other programs from a plan instead of copying | No copies | Editing or deleting one changes the other; sessions belong to two programs |
| Delete the originals after combining | Shorter list | Their past workouts leave the calendar's list |
| Convert old GZCLP programs | One format | Needs activity ids split that old logs refer to; the owner has none |

## Revisit if
- Two workouts of one program on the same day are wanted: sessions are keyed by date and program, so a
  program has one per day.
- Old GZCLP programs are gone: drop the `gzclp` type and the days key.

## Review
