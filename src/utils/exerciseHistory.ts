import type { Activity, ActivityLog, Exercise, GZCLPTier, GZCLPWorkoutDay, Program, Session, SetLog } from '../types';
import { GZCLP_CONFIGS } from '../types';
import { exerciseBaseId } from './exerciseCatalog';
import { findExercise } from './exercises';
import { activitiesForDay } from './gzclp';

// What the history of an exercise is read from
export interface History {
  programs: Program[];
  activities: Record<string, Activity[]>;
  gzclpDays: Record<string, GZCLPWorkoutDay[]>;
  sessions: Session[];
  exercises: Exercise[];
}

export interface PastLog {
  log: ActivityLog;
  session: Session;
  programName?: string;  // undefined once the program is deleted
  tier?: GZCLPTier;
}

// Every log of an activity's exercise in any program, newest first; before a date, if
// given. A ballet routine has only its own: its notes describe that class's combination.
export function pastLogs(
  activity: Pick<Activity, 'id' | 'name' | 'programId'>,
  history: History,
  beforeDate?: string,
): PastLog[] {
  const { programs, activities, gzclpDays, sessions, exercises } = history;
  const isBallet = programs.find(p => p.id === activity.programId)?.type === 'ballet';
  const ids = isBallet ? undefined : findExercise(exercises, activity)?.ids;

  return sessions
    .filter(s => s.status !== 'skipped' && (!beforeDate || s.date < beforeDate))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.startTime ?? '').localeCompare(a.startTime ?? ''))
    .flatMap(session => {
      const logs = session.activities.filter(log =>
        (session.programId === activity.programId && log.activityId === activity.id)
        || ids?.includes(exerciseBaseId(log.activityId)));
      if (logs.length === 0) return [];
      const all = activities[session.programId] ?? [];
      const day = gzclpDays[session.programId]?.find(d => d.dayNumber === session.workoutDay);
      const slots = [...activitiesForDay(all, day), ...all];
      return logs.map(log => ({
        log,
        session,
        programName: programs.find(p => p.id === session.programId)?.name,
        tier: slots.find(a => a.id === log.activityId)?.tier,
      }));
    });
}

// Weights compare within a rep range: what you lift for 3 says little about 10
function repRange(reps: number): 'low' | 'middle' | 'high' {
  if (reps <= 5) return 'low';
  return reps <= 12 ? 'middle' : 'high';
}

export interface SuggestedSet {
  weight: number;
  reps: number;
  // The set it comes from; undefined for a starting weight
  from?: PastLog & { set: SetLog };
}

// The weight and reps to start an exercise with.
// - A workout planned for one day keeps its planned weight.
// - Otherwise the last set in the slot's rep range, whichever program it was in; any reps
//   for a slot without a target. A set done in a tier counts for the tier's reps, so an
//   AMRAP set of 8 at the T1 weight is not taken for a T2 set.
// - A starting weight holds until such a set is logged after the program was created.
export function suggestSet(
  activity: Pick<Activity, 'tier' | 'startingWeight'>,
  past: PastLog[],
  program?: Pick<Program, 'schedule' | 'createdAt'>,
): SuggestedSet {
  const target = activity.tier && GZCLP_CONFIGS[activity.tier].reps;
  const start = activity.startingWeight;
  if (start === undefined || program?.schedule.mode !== 'once') {
    for (const entry of past) {
      const { log, session, tier } = entry;
      if (start !== undefined && program && (session.startTime ?? session.date) <= program.createdAt) continue;
      const doneFor = tier && GZCLP_CONFIGS[tier].reps;
      const set = log.sets?.filter(s => !s.isWarmup
        && (!target || repRange(doneFor ?? s.reps) === repRange(target))).pop();
      if (set) return { weight: set.weight, reps: target ?? set.reps, from: { ...entry, set } };
    }
  }
  return { weight: start ?? 0, reps: target ?? 0 };
}

export type NotesView =
  | { show: 'latest'; count: number }
  | { show: 'workouts'; count: number }   // the last N workouts with this exercise
  | { show: 'days'; count: number };      // the N days before a date

export function selectNotes(past: PastLog[], view: NotesView, date: string): PastLog[] {
  const withNotes = past.filter(p => p.log.notes?.trim());
  if (view.show === 'latest') return withNotes.slice(0, view.count);
  if (view.show === 'workouts') {
    const recent = [...new Set(past.map(p => p.session))].slice(0, view.count);
    return withNotes.filter(p => recent.includes(p.session));
  }
  const [y, m, d] = date.split('-').map(Number);
  const since = new Date(Date.UTC(y, m - 1, d - view.count)).toISOString().slice(0, 10);
  return withNotes.filter(p => p.session.date >= since);
}

// The heaviest set of each workout, oldest first; the most reps for an exercise only ever
// done at bodyweight. Bodyweight sets among weighted ones are left out: 0 is not a load.
export function topSets(past: PastLog[]): { points: { date: string; value: number }[]; title: string; unit: string } {
  const workouts = past
    .map(({ session, log }) => ({ date: session.date, sets: (log.sets ?? []).filter(s => !s.isWarmup) }))
    .filter(w => w.sets.length > 0)
    .reverse();
  const top = (field: 'weight' | 'reps') => workouts
    .map(w => ({ date: w.date, value: Math.max(...w.sets.map(s => s[field])) }));
  const weights = top('weight').filter(p => p.value > 0);
  return weights.length > 0
    ? { points: weights, title: 'Top weight', unit: 'lbs' }
    : { points: top('reps'), title: 'Most reps', unit: 'reps' };
}
