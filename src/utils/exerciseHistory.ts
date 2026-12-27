import type { Activity, ActivityLog, Program, Session, SetLog } from '../types';
import { isSameExercise } from './exerciseCatalog';

export interface EarlierLogs {
  previousSets: Record<string, SetLog[]>;
  previousNotes: Record<string, { date: string; notes: string }>;
}

// What was last logged for each of a program's activities, keyed by activity id: the sets
// (prefill) and the notes ("Last time"). Read from every program that has the exercise,
// not only this one. Two exceptions:
// - Ballet routines: their notes describe that class's combination.
// - Sets of an activity with a tier or a starting weight: the program (GZCLP, or a planned
//   workout) says what to lift, so only its own sets replace that.
export function earlierLogs(
  wanted: Activity[],
  program: Program,
  beforeDate: string,
  sessions: Session[],
  activities: Record<string, Activity[]>,
): EarlierLogs {
  const result: EarlierLogs = { previousSets: {}, previousNotes: {} };
  const earlier = sessions
    .filter(s => s.date < beforeDate && s.status !== 'skipped')
    // Newest first; on the same date this program's session wins
    .sort((a, b) => b.date.localeCompare(a.date)
      || Number(b.programId === program.id) - Number(a.programId === program.id));

  const isOwn = (activity: Activity, session: Session, log: ActivityLog) =>
    session.programId === program.id && log.activityId === activity.id;
  const isSame = (activity: Activity, session: Session, log: ActivityLog) => {
    if (isOwn(activity, session, log)) return true;
    if (program.type === 'ballet') return false;
    // The activity may be gone (program deleted): its id still tells
    const name = activities[session.programId]?.find(a => a.id === log.activityId)?.name ?? '';
    return isSameExercise(activity, { id: log.activityId, name });
  };

  for (const activity of wanted) {
    const prescribed = activity.tier !== undefined || activity.startingWeight !== undefined;
    for (const session of earlier) {
      for (const log of session.activities) {
        const matchesSets = prescribed ? isOwn : isSame;
        if (!result.previousSets[activity.id] && log.sets?.length && matchesSets(activity, session, log)) {
          result.previousSets[activity.id] = log.sets;
        }
        if (!result.previousNotes[activity.id] && log.notes?.trim() && isSame(activity, session, log)) {
          result.previousNotes[activity.id] = { date: session.date, notes: log.notes };
        }
      }
      if (result.previousSets[activity.id] && result.previousNotes[activity.id]) break;
    }
  }
  return result;
}
