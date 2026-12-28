import type { Activity, Program, TrackingType } from '../types';
import { DEFAULT_GZCLP_EXERCISES } from '../types';
import { getBaseExerciseId } from './exerciseId';

// Which activities are the same exercise. Activity ids are per program, so the same lift
// has another id in every program; it is recognised by its base id or by its name.

const WORD_ALIASES: Record<string, string> = {
  db: 'dumbbell',
  dumbell: 'dumbbell',
  bb: 'barbell',
  kb: 'kettlebell',
};

function singular(word: string): string {
  if (/(ch|sh|ss|x)es$/.test(word)) return word.slice(0, -2);
  if (/[^aeiou]ies$/.test(word)) return `${word.slice(0, -3)}y`;
  if (word.length > 2 && /[^s]s$/.test(word)) return word.slice(0, -1);
  return word;
}

function words(name: string): string[] {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f'\u2019]/g, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map(w => WORD_ALIASES[w] ?? WORD_ALIASES[singular(w)] ?? singular(w));
}

// "Pull-ups", "pull up" and "Pullups" share a key. Only spelling is ignored: a name with
// another word ("Close grip bench press") is another exercise.
export function exerciseKey(name: string): string {
  return words(name).join('');
}

// The id without what makes it unique to a program: GZCLP's program prefix, or the
// _timestamp_random suffix. The prefix goes first: in program_123_squat, getBaseExerciseId
// would take _123_squat for the suffix. Imported exercises (activity_123_0) have no suffix:
// without it they would all be "activity".
export function exerciseBaseId(id: string): string {
  if (/^activity_\d+_\d+$/.test(id)) return id;
  return getBaseExerciseId(id.replace(/^program_\d+_/, ''));
}

type Named = Pick<Activity, 'id' | 'name'>;

export function isSameExercise(a: Named, b: Named): boolean {
  if (exerciseBaseId(a.id) === exerciseBaseId(b.id)) return true;
  const key = exerciseKey(a.name);
  return key !== '' && key === exerciseKey(b.name);
}

export interface CatalogEntry {
  // An activity of the user's, or a library exercise
  exercise: Omit<Activity, 'programId'>;
  // Program it comes from; undefined for the library
  source?: string;
}

// The user's exercises across programs, each once, then the library ones they don't have.
// Ballet routines are not exercises and stay out.
export function buildCatalog(
  programs: Program[],
  activities: Record<string, Activity[]>,
  includeLibrary: boolean,
): CatalogEntry[] {
  const entries: CatalogEntry[] = [];
  const add = (entry: CatalogEntry) => {
    if (!entries.some(e => isSameExercise(e.exercise, entry.exercise))) entries.push(entry);
  };
  for (const program of programs) {
    if (program.type === 'ballet') continue;
    for (const exercise of activities[program.id] ?? []) add({ exercise, source: program.name });
  }
  if (includeLibrary) DEFAULT_GZCLP_EXERCISES.forEach(exercise => add({ exercise }));
  return entries;
}

// Exercises whose name resembles the text, best first; all of them for no text. More than
// half the words of the shorter name must match, so "Bicep curls" finds "Dumbbell bicep
// curl" but "Bench press" does not find "Overhead press".
export function searchExercises<T>(items: T[], text: string, nameOf: (item: T) => string): T[] {
  const query = words(text);
  if (query.length === 0) return items;
  const key = query.join('');
  return items
    .map(item => {
      const name = words(nameOf(item));
      const itemKey = name.join('');
      if (itemKey === key) return { item, score: 3 };
      if (itemKey.startsWith(key)) return { item, score: 2 };
      const hits = query.filter(q => name.some(n => n.startsWith(q))).length;
      return { item, score: hits / Math.max(1, Math.min(query.length, name.length)) };
    })
    .filter(x => x.score > 0.5)
    .sort((a, b) => b.score - a.score)
    .map(x => x.item);
}

// An activity for a program from an exercise the user already has. It keeps the base id
// and name, so notes, sets and references carry over; plan text, weight and tier belong to
// the program it came from.
export function activityFrom(
  exercise: Omit<Activity, 'programId'>,
  programId: string,
  trackingType: TrackingType = exercise.trackingType,
): Activity {
  return {
    id: `${exerciseBaseId(exercise.id)}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: exercise.name,
    programId,
    trackingType,
    ...(exercise.muscleGroups ? { muscleGroups: exercise.muscleGroups } : {}),
    ...(exercise.equipment ? { equipment: exercise.equipment } : {}),
    ...(exercise.customFields ? { customFields: exercise.customFields } : {}),
    ...(exercise.targetDuration && trackingType === 'duration' ? { targetDuration: exercise.targetDuration } : {}),
  };
}
