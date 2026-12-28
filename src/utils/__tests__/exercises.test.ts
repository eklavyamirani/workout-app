import { describe, it, expect } from 'vitest';
import { findExercise, listExercises, renameExercise } from '../exercises';
import type { Activity, Program } from '../../types';

const program = (id: string, type: Program['type'] = 'weightlifting'): Program => ({
  id, name: id, type, schedule: { mode: 'flexible' }, isActive: true, createdAt: '',
});
const act = (id: string, name: string): Activity => ({ id, name, programId: 'p', trackingType: 'sets-reps-weight' });

const programs = [program('a'), program('b'), program('c', 'ballet')];
const activities = {
  a: [act('activity_1', 'Bench press'), act('program_9_squat', 'Squat')],
  b: [act('activity_2', 'Bench Press'), act('activity_1_5_xyz', 'Flat bench'), act('squat_7_abc', 'Squats')],
  c: [act('routine_1', 'Barre')],
};

describe('listExercises', () => {
  it('makes one exercise of the same movement in several programs', () => {
    expect(listExercises(programs, activities, [])).toEqual([
      { id: 'activity_1', name: 'Bench press', ids: ['activity_1', 'activity_2'] },
      { id: 'squat', name: 'Squat', ids: ['squat'] },
    ]);
  });

  it('builds on the stored exercise and does not change it', () => {
    const stored = { id: 'gone', name: 'Bench press', ids: ['gone'], cues: 'Elbows tucked' };
    const bench = findExercise(listExercises(programs, activities, [stored]), activities.b[0])!;
    expect(bench).toEqual({ ...stored, ids: ['gone', 'activity_1', 'activity_2'] });
    expect(stored.ids).toEqual(['gone']);
  });
});

describe('renameExercise', () => {
  const all = listExercises(programs, activities, []);
  const [bench, squat] = all;

  it('renames every activity of the exercise, and only those', () => {
    const { exercise, activities: changed } = renameExercise({ ...bench, name: 'Flat bench' }, undefined, all, activities);
    expect(exercise.ids).toEqual(['activity_1', 'activity_2']);
    expect(Object.keys(changed)).toEqual(['a', 'b']);
    expect(changed.a.map(a => a.name)).toEqual(['Flat bench', 'Squat']);
    expect(changed.b.map(a => a.name)).toEqual(['Flat bench', 'Flat bench', 'Squats']);
  });

  it('merges another exercise in, with its cues', () => {
    const { exercise, activities: changed } = renameExercise(
      { ...bench, cues: 'Elbows tucked' }, { ...squat, cues: 'Brace' }, all, activities);
    expect(exercise).toMatchObject({ id: 'activity_1', ids: ['activity_1', 'activity_2', 'squat'], cues: 'Elbows tucked\nBrace' });
    const after = listExercises(programs, { ...activities, ...changed }, [exercise]);
    expect(after).toHaveLength(1);
  });
});
