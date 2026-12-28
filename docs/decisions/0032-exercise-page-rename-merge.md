# 0032 — Exercise page, with rename and merge

- Date: 2026-12-28 · Status: accepted (step 3 of record 0030)
- Decided by: owner (0030, #74) and Claude Code session (details below) · Affects: `src/components/{ExercisePage,TopSetChart,SessionView,WorkoutPreview,RollingCalendar}.tsx`, `src/utils/{exercises,exerciseHistory}.ts`, `src/storage/adapter.ts`, `src/App.tsx`
- Reversibility: the page easy. A merge rewrites activity names and joins two exercises; the app asks first and has no undo. Logged sets and notes are not touched.

## Context
- To see how a lift went, the owner had to open past workouts one by one, 30 days back (#74).
- Exercises typed under different names ("Bicep curls", "Dumbell bicep curl") have split history. 0029 only
  links spellings of the same words; the rest needs the owner's say.

## Decision
- **Page** over the open workout or calendar, so nothing typed there is lost. Opened from the chart button
  next to an exercise in a workout, or its name in the View and Preview dialogs. All workouts, any program,
  newest first, with sets and notes; cues; and the heaviest set per workout as a line. An exercise only done
  at bodyweight shows most reps instead. Ballet routines have no page (0030).
- **Rename** changes the name of every activity of the exercise, in every program, and stores its record
  with all its ids. Typing the name of another exercise offers to merge.
- **Merge** is a rename of both to one name, plus the other's ids and cues in the record. Logs refer to
  activities by id, so no session is rewritten.

## Alternatives
| Option | Pros | Cons |
|--------|------|------|
| **Chosen: rename the activities** | Every screen, export and MCP tool shows the new name as is | One write per program that has the exercise |
| Name only on the record, looked up when shown | One write, easy undo | Every place that shows a name, and the MCP server, must look it up |
| Suggest merges automatically | Less work for the owner | "Overhead tricep rows" and "Overhead barbell tricep extension": a wrong guess joins two lifts |
| Estimated 1RM line | Compares sets of different reps | A formula; #74 asks for top weight |

## Revisit if
- A merge needs undoing: keep the previous ids and names on the record.
- The old name of a merged exercise is typed again: it starts a new exercise. Store old names if it happens.
- Heavy and light days make the line jump: split it by rep range.

## Review
