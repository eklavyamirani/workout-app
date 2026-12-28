import type { Activity, GZCLPTier, GZCLPWorkoutDay, Program, Session, Workout } from '../types';
import { GZCLP_CONFIGS } from '../types';

export function gzclpDaysKey(programId: string): string {
  return `gzclp:${programId}:days`;
}

// A workout of a program with its exercises. A program with one workout has no number or
// name for it.
export interface PlannedWorkout {
  number?: number;
  name?: string;
  activities: Activity[];
}

// The program's workouts in the order they rotate. Exercises added during a workout
// (adhoc, #65) are never planned.
export function programWorkouts(
  program: Program,
  all: Activity[],
  gzclpDays: GZCLPWorkoutDay[] = [],
): PlannedWorkout[] {
  const planned = all.filter(a => !a.adhoc);
  const find = (id: string) => planned.filter(a => a.id === id);
  if (program.workouts?.length) {
    return program.workouts.map(({ number, name, activityIds }) => ({
      number, name, activities: activityIds.flatMap(find),
    }));
  }
  // GZCLP programs made before record 0031: the tier comes from the day's slot, as a T1
  // lift can be another day's T2
  if (gzclpDays.length > 0) {
    return [...gzclpDays].sort((a, b) => a.dayNumber - b.dayNumber).map(day => {
      const slots: [string, GZCLPTier][] = [
        [day.t1ExerciseId, 'T1'],
        [day.t2ExerciseId, 'T2'],
        ...day.t3ExerciseIds.map((id): [string, GZCLPTier] => [id, 'T3']),
      ];
      const activities = slots.flatMap(([id, tier]) => find(id).map(a => ({ ...a, tier })));
      return { number: day.dayNumber, name: day.name, activities: activities.length > 0 ? activities : planned };
    });
  }
  return [{ activities: planned }];
}

// The workout after the given one, by number; the first if that one is gone or none was done
export function nextWorkout(workouts: PlannedWorkout[], last?: number): PlannedWorkout {
  const index = workouts.findIndex(w => w.number !== undefined && w.number === last);
  return workouts[(index + 1) % workouts.length];
}

// The workout a session was started with; undefined if it recorded none
export function workoutOf(workouts: PlannedWorkout[], session?: Session): PlannedWorkout | undefined {
  return workouts.find(w => w.number !== undefined && w.number === session?.workoutDay);
}

// Sets and reps an exercise is planned for: its own, else its GZCLP tier's
export function targetOf(activity: Pick<Activity, 'tier' | 'target'>): Activity['target'] {
  return activity.target ?? (activity.tier && {
    sets: GZCLP_CONFIGS[activity.tier].sets,
    reps: GZCLP_CONFIGS[activity.tier].reps,
  });
}

// "T1 · 5×3+", "3×8", "8 reps"; undefined without a target
export function describeTarget(activity: Pick<Activity, 'tier' | 'target'>): string | undefined {
  const { sets, reps } = targetOf(activity) ?? {};
  const amrap = activity.tier && reps ? '+' : '';
  const text = sets && reps ? `${sets}×${reps}${amrap}` : sets ? `${sets} sets` : reps ? `${reps} reps` : undefined;
  return [activity.tier, text].filter(Boolean).join(' · ') || undefined;
}

// A workout being edited. `from`: the program it was copied from.
export type DraftWorkout = PlannedWorkout & { number: number; name: string; from?: string };

export function isCompleteDraft(drafts: DraftWorkout[]): boolean {
  return drafts.every(w => w.activities.length > 0 && (drafts.length === 1 || w.name.trim() !== ''));
}

// What to store for edited workouts; a single one needs no `workouts`
export function fromDraft(drafts: DraftWorkout[], programId: string): { workouts?: Workout[]; activities: Activity[] } {
  return {
    workouts: drafts.length > 1
      ? drafts.map(w => ({ number: w.number, name: w.name.trim(), activityIds: w.activities.map(a => a.id) }))
      : undefined,
    activities: drafts.flatMap(w => w.activities.map(a => ({ ...a, programId }))),
  };
}
