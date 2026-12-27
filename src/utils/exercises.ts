import type { Activity, Exercise, Program } from '../types';
import { exerciseBaseId, exerciseKey } from './exerciseCatalog';

// The exercise an activity is a slot for: by its base id, else by its name
export function findExercise(
  exercises: Exercise[],
  activity: Pick<Activity, 'id' | 'name'>,
): Exercise | undefined {
  const base = exerciseBaseId(activity.id);
  const key = exerciseKey(activity.name);
  return exercises.find(e => e.ids.includes(base))
    ?? (key ? exercises.find(e => exerciseKey(e.name) === key) : undefined);
}

// Every exercise the user has: the stored ones, plus those only activities tell of.
// Worked out when read, so there is nothing to migrate or to keep in step between
// devices. Ballet routines are not exercises.
export function listExercises(
  programs: Program[],
  activities: Record<string, Activity[]>,
  stored: Exercise[],
): Exercise[] {
  const exercises = stored.map(e => ({ ...e, ids: [...e.ids] }));
  for (const program of programs) {
    if (program.type === 'ballet') continue;
    for (const activity of activities[program.id] ?? []) {
      const base = exerciseBaseId(activity.id);
      const exercise = findExercise(exercises, activity);
      if (!exercise) exercises.push({ id: base, name: activity.name, ids: [base] });
      else if (!exercise.ids.includes(base)) exercise.ids.push(base);
    }
  }
  return exercises;
}
