import { describe, it, expect } from 'vitest';
import { pastLogs, selectNotes, suggestSet, topSets, type History } from '../exerciseHistory';
import { listExercises } from '../exercises';
import { programWorkouts } from '../workouts';
import type { Activity, ActivityLog, GZCLPWorkoutDay, Program, Session } from '../../types';

const program = (id: string, extra: Partial<Program> = {}): Program => ({
  id, name: `Program ${id}`, type: 'weightlifting', schedule: { mode: 'flexible' }, isActive: true,
  createdAt: '2026-11-01T00:00:00.000Z', ...extra,
});
const act = (programId: string, id: string, name: string, extra: Partial<Activity> = {}): Activity => ({
  id, name, programId, trackingType: 'sets-reps-weight', ...extra,
});
const log = (activityId: string, sets: [number, number][], notes?: string): ActivityLog => ({
  activityId, trackingType: 'sets-reps-weight', ...(notes ? { notes } : {}),
  sets: sets.map(([weight, reps], i) => ({
    id: `${i}`, setNumber: i + 1, weight, reps, isWarmup: false, timestamp: '2026-01-01T00:00:00Z',
  })),
});
const session = (date: string, programId: string, activities: ActivityLog[], extra: Partial<Session> = {}): Session => ({
  id: `${date}-${programId}`, programId, date, status: 'completed', startTime: `${date}T18:00:00.000Z`, activities, ...extra,
});
const history = (
  programs: Program[], activities: Record<string, Activity[]>, sessions: Session[],
  gzclpDays: Record<string, GZCLPWorkoutDay[]> = {},
): History => ({
  programs, activities, sessions, exercises: listExercises(programs, activities, []),
  workouts: Object.fromEntries(programs.map(p => [p.id, programWorkouts(p, activities[p.id], gzclpDays[p.id])])),
});

const bench = act('p', 'bench1', 'Bench press');
const other = act('q', 'bench2', 'Bench Press');
const incline = act('q', 'incline', 'Incline bench press');
const both = { p: [bench], q: [other, incline] };

describe('pastLogs', () => {
  it('reads the exercise in every program, newest first, before the date', () => {
    const past = pastLogs(bench, history([program('p'), program('q')], both, [
      session('2026-11-10', 'p', [log('bench1', [[135, 8]])]),
      session('2026-11-15', 'q', [log('bench2', [[140, 8]]), log('incline', [[95, 8]])]),
      session('2026-11-16', 'q', [log('bench2', [[1, 1]])], { status: 'skipped' }),
      session('2026-11-20', 'p', [log('bench1', [[150, 8]])]),
    ]), '2026-11-20');
    expect(past.map(p => [p.session.date, p.programName])).toEqual([
      ['2026-11-15', 'Program q'], ['2026-11-10', 'Program p'],
    ]);
  });

  it('keeps ballet routines to their own program', () => {
    const barre = act('p', 'routine_1', 'Barre');
    const past = pastLogs(barre, history([program('p', { type: 'ballet' }), program('q')],
      { p: [barre], q: [act('q', 'x', 'Barre')] },
      [session('2026-11-15', 'q', [log('x', [])]), session('2026-11-14', 'p', [log('routine_1', [])])]));
    expect(past.map(p => p.session.programId)).toEqual(['p']);
  });
});

describe('suggestSet', () => {
  const p = program('p');
  const suggest = (activity: Activity, sessions: Session[], owner = p) => {
    const { weight, reps } = suggestSet(activity,
      pastLogs(activity, history([owner, program('q')], { ...both, p: [activity] }, sessions), '2026-12-31'), owner);
    return [weight, reps];
  };
  const mixed = session('2026-11-07', 'q', [log('bench2', [[135, 10], [155, 5], [155, 4]])]);

  it('takes the last set of any reps without a target', () => {
    expect(suggest(bench, [mixed])).toEqual([155, 4]);
  });

  it('takes the last set in the target rep range, set by set', () => {
    expect(suggest({ ...bench, tier: 'T1' }, [mixed])).toEqual([155, 3]);
    expect(suggest({ ...bench, tier: 'T2' }, [mixed])).toEqual([135, 10]);
    expect(suggest({ ...bench, tier: 'T3' }, [mixed])).toEqual([0, 15]);
  });

  it('holds a starting weight until the range is logged after the program was created', () => {
    const activity: Activity = { ...bench, tier: 'T2', startingWeight: 115 };
    const created = program('p', { createdAt: '2026-11-08T12:00:00.000Z' });
    expect(suggest(activity, [mixed], created)).toEqual([115, 10]);
    const light = session('2026-11-09', 'q', [log('bench2', [[120, 8]])]);
    expect(suggest(activity, [mixed, light], created)).toEqual([120, 10]);
  });

  it('keeps the weight of a workout planned for one day', () => {
    const once = program('p', { schedule: { mode: 'once', date: '2026-12-31' } });
    expect(suggest({ ...bench, startingWeight: 195 }, [mixed], once)).toEqual([195, 0]);
    // No planned weight: from history
    expect(suggest(bench, [mixed], once)).toEqual([155, 4]);
  });

  it('counts an AMRAP set for its tier', () => {
    const t1 = act('q', 'bench_1_a', 'Bench press', { tier: 'T1' });
    const t2 = act('q', 'bench_1_b', 'Bench press', { tier: 'T2' });
    const h = history([program('q')], { q: [t1, t2] }, [
      session('2026-11-10', 'q', [log('bench_1_b', [[115, 10], [115, 14]])]),
      session('2026-11-12', 'q', [log('bench_1_a', [[155, 3], [155, 8]])]),
    ]);
    expect(suggestSet(t2, pastLogs(t2, h)).weight).toBe(115);
    expect(suggestSet(t1, pastLogs(t1, h)).weight).toBe(155);
  });

  it('uses the target of an ordinary exercise, and what a set was planned for', () => {
    const fives: Activity = { ...bench, target: { sets: 3, reps: 5 } };
    expect(suggest(fives, [mixed])).toEqual([155, 5]);
    // Six reps of a planned five are still a set of five
    const over = session('2026-11-09', 'p', [log('bench1', [[160, 6]])]);
    expect(suggest(fives, [mixed, over])).toEqual([155, 5]);
    over.activities[0].sets![0].targetReps = 5;
    expect(suggest(fives, [mixed, over])).toEqual([160, 5]);
  });

  it('knows the tier of a GZCLP program made with one activity for both tiers', () => {
    const lift = act('g', 'program_1_bench', 'Bench Press', { tier: 'T1', startingWeight: 100 });
    const days: GZCLPWorkoutDay[] = [
      { dayNumber: 1, name: '', t1ExerciseId: 'x', t2ExerciseId: lift.id, t3ExerciseIds: [] },
      { dayNumber: 2, name: '', t1ExerciseId: lift.id, t2ExerciseId: 'x', t3ExerciseIds: [] },
    ];
    const g = program('g', { type: 'gzclp' });
    const h = history([g], { g: [lift] }, [
      session('2026-11-10', 'g', [log(lift.id, [[115, 10], [115, 14]])], { workoutDay: 1 }),
      session('2026-11-12', 'g', [log(lift.id, [[155, 3], [155, 8]])], { workoutDay: 2 }),
    ], { g: days });
    expect(suggestSet({ ...lift, tier: 'T2' }, pastLogs(lift, h), g)).toMatchObject({ weight: 115, reps: 10 });
    expect(suggestSet({ ...lift, tier: 'T1' }, pastLogs(lift, h), g)).toMatchObject({ weight: 155, reps: 3 });
  });
});

describe('selectNotes', () => {
  const past = pastLogs(bench, history([program('p')], { p: [bench] }, [
    session('2026-11-01', 'p', [log('bench1', [], 'one')]),
    session('2026-11-10', 'p', [log('bench1', [], 'two')]),
    session('2026-11-15', 'p', [log('bench1', [], '  ')]),
    session('2026-11-20', 'p', [log('bench1', [], 'three')]),
  ]));
  const show = (view: Parameters<typeof selectNotes>[1]) => selectNotes(past, view, '2026-11-21').map(p => p.log.notes);

  it('shows the latest notes', () => {
    expect(show({ show: 'latest', count: 1 })).toEqual(['three']);
    expect(show({ show: 'latest', count: 6 })).toEqual(['three', 'two', 'one']);
  });
  it('counts workouts with the exercise, with or without a note', () => {
    expect(show({ show: 'workouts', count: 3 })).toEqual(['three', 'two']);
  });
  it('counts days back from the date', () => {
    expect(show({ show: 'days', count: 11 })).toEqual(['three', 'two']);
    expect(show({ show: 'days', count: 10 })).toEqual(['three']);
  });
});

describe('topSets', () => {
  const top = (...sets: [number, number][][]) => topSets(pastLogs(bench, history([program('p')], { p: [bench] },
    sets.map((s, i) => session(`2026-11-0${i + 1}`, 'p', [log('bench1', s)])))));

  it('takes the heaviest set of each workout, oldest first', () => {
    expect(top([[135, 8], [145, 5]], [[0, 12]], [[140, 8]])).toEqual({
      title: 'Top weight', unit: 'lbs',
      points: [{ date: '2026-11-01', value: 145 }, { date: '2026-11-03', value: 140 }],
    });
  });

  it('counts reps for a bodyweight exercise', () => {
    expect(top([[0, 5], [0, 7]], [[0, 6]])).toMatchObject({ title: 'Most reps', points: [{ value: 7 }, { value: 6 }] });
  });
});
