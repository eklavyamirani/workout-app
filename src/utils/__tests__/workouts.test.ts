import { describe, it, expect } from 'vitest';
import { describeTarget, fromDraft, nextWorkout, programWorkouts, workoutOf } from '../workouts';
import { prepareImportedProgram } from '../importExport';
import { exerciseBaseId } from '../exerciseCatalog';
import type { Activity, GZCLPWorkoutDay, Program, Session } from '../../types';

const program: Program = {
  id: 'p', name: 'Plan', type: 'weightlifting', schedule: { mode: 'rotation' }, isActive: true, createdAt: '',
};
const act = (id: string, extra: Partial<Activity> = {}): Activity => ({
  id, name: id, programId: 'p', trackingType: 'sets-reps-weight', ...extra,
});
const all = [act('squat'), act('bench'), act('row'), act('dips', { adhoc: true })];
const rotating: Program = {
  ...program,
  workouts: [
    { number: 3, name: 'Pull', activityIds: ['row'] },
    { number: 1, name: 'Legs', activityIds: ['squat', 'bench', 'gone'] },
  ],
};
const ids = (workouts: { activities: Activity[] }[]) => workouts.map(w => w.activities.map(a => a.id));

describe('programWorkouts', () => {
  it('makes one workout of a program without workouts, without exercises added mid-workout', () => {
    expect(programWorkouts(program, all)).toEqual([{ activities: all.slice(0, 3) }]);
  });

  it('gives each workout its exercises, in rotation order', () => {
    const workouts = programWorkouts(rotating, all);
    expect(workouts.map(w => w.name)).toEqual(['Pull', 'Legs']);
    expect(ids(workouts)).toEqual([['row'], ['squat', 'bench']]);
  });

  it('reads the days of an old GZCLP program, with the tier of the slot', () => {
    const days: GZCLPWorkoutDay[] = [
      { dayNumber: 2, name: 'Day 2', t1ExerciseId: 'bench', t2ExerciseId: 'squat', t3ExerciseIds: [] },
      { dayNumber: 1, name: 'Day 1', t1ExerciseId: 'squat', t2ExerciseId: 'bench', t3ExerciseIds: ['row'] },
    ];
    const workouts = programWorkouts({ ...program, type: 'gzclp' }, all, days);
    expect(workouts.map(w => w.number)).toEqual([1, 2]);
    expect(workouts.map(w => w.activities.map(a => `${a.tier} ${a.id}`)))
      .toEqual([['T1 squat', 'T2 bench', 'T3 row'], ['T1 bench', 'T2 squat']]);
  });
});

describe('rotation', () => {
  const workouts = programWorkouts(rotating, all);
  const session = (workoutDay?: number) => ({ workoutDay }) as Session;

  it('goes by position, not by number, and wraps', () => {
    expect(nextWorkout(workouts, undefined).name).toBe('Pull');
    expect(nextWorkout(workouts, 3).name).toBe('Legs');
    expect(nextWorkout(workouts, 1).name).toBe('Pull');
  });

  it('starts over when the last workout is gone', () => {
    expect(nextWorkout(workouts, 2).name).toBe('Pull');
  });

  it('finds the workout of a session', () => {
    expect(workoutOf(workouts, session(1))?.name).toBe('Legs');
    expect(workoutOf(workouts, session())).toBeUndefined();
    expect(workoutOf(programWorkouts(program, all), session())).toBeUndefined();
  });
});

describe('targets', () => {
  it('describes what is known', () => {
    expect(describeTarget({ tier: 'T1' })).toBe('T1 · 5×3+');
    expect(describeTarget({ tier: 'T2', target: { sets: 4, reps: 8 } })).toBe('T2 · 4×8+');
    expect(describeTarget({ target: { sets: 3, reps: 8 } })).toBe('3×8');
    expect(describeTarget({ target: { reps: 8 } })).toBe('8 reps');
    expect(describeTarget({})).toBeUndefined();
  });
});

describe('fromDraft', () => {
  it('stores workouts only when there are several', () => {
    const legs = { number: 1, name: ' Legs ', activities: [act('squat', { programId: '' })] };
    expect(fromDraft([legs], 'p')).toEqual({ workouts: undefined, activities: [act('squat')] });
    expect(fromDraft([legs, { number: 2, name: 'Pull', activities: [act('row')] }], 'p').workouts).toEqual([
      { number: 1, name: 'Legs', activityIds: ['squat'] },
      { number: 2, name: 'Pull', activityIds: ['row'] },
    ]);
  });
});

describe('import', () => {
  it('keeps the workouts, and each exercise its own', () => {
    const program = { ...rotating, workouts: rotating.workouts!.map(w => ({ ...w, activityIds: w.activityIds.filter(id => id !== 'gone') })) };
    const imported = prepareImportedProgram(program, all, []);
    expect(programWorkouts(imported.program, imported.activities).map(w => w.activities.map(a => a.name)))
      .toEqual([['row'], ['squat', 'bench']]);
    expect(new Set(imported.activities.map(a => exerciseBaseId(a.id))).size).toBe(4);
  });
});
