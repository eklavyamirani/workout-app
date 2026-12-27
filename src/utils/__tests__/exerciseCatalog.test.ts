import { describe, it, expect } from 'vitest';
import { activityFrom, buildCatalog, exerciseBaseId, exerciseKey, isSameExercise, searchExercises } from '../exerciseCatalog';
import type { Activity, Program } from '../../types';

const act = (id: string, name: string, extra: Partial<Activity> = {}): Activity => ({
  id, name, programId: 'p', trackingType: 'sets-reps-weight', ...extra,
});
const program = (id: string, type: Program['type'] = 'weightlifting'): Program => ({
  id, name: `Program ${id}`, type, schedule: { mode: 'flexible' }, isActive: true, createdAt: '',
});

describe('exerciseKey', () => {
  it.each([
    ['Cable crunch', 'Cable crunches'],
    ['Lateral raise', 'Lateral raises'],
    ['Pull ups', 'Pull-ups'],
    ['Pullups', 'pull up'],
    ['Bench Press', 'bench  press'],
    ['Close-Grip Bench Press', 'Close grip bench press'],
    ['Dumbell bicep curl', 'DB Bicep Curls'],
    ['Cable Fly', 'Cable flies'],
  ])('%s = %s', (a, b) => expect(exerciseKey(a)).toBe(exerciseKey(b)));

  it.each([
    ['Bench press', 'Close grip bench press'],
    ['Squat', 'Front squat'],
    ['Bicep curls', 'Dumbbell bicep curl'],
    ['Leg press', 'Leg curl'],
  ])('%s ≠ %s', (a, b) => expect(exerciseKey(a)).not.toBe(exerciseKey(b)));
});

describe('isSameExercise', () => {
  it('matches a planned copy by base id, whatever its name', () => {
    expect(isSameExercise(act('activity_1793', 'Squats'), act('activity_1793_1797_ab12cd', 'Back squat'))).toBe(true);
  });

  it('keeps GZCLP lifts of one program apart', () => {
    expect(exerciseBaseId('program_1793_squat')).toBe('squat');
    expect(isSameExercise(act('program_1793_squat', 'Squat'), act('program_1793_bench', 'Bench Press'))).toBe(false);
  });

  it('does not match on names without letters or digits', () => {
    expect(isSameExercise(act('a', '🏋️'), act('b', '💪'))).toBe(false);
  });
});

describe('buildCatalog', () => {
  const programs = [program('a'), program('b'), program('c', 'ballet')];
  const activities = {
    a: [act('activity_1', 'Squats')],
    b: [act('activity_2', 'Squat'), act('activity_3', 'Dips')],
    c: [act('routine_1', 'Plié')],
  };

  it('lists each exercise once, without ballet routines', () => {
    expect(buildCatalog(programs, activities, false).map(e => [e.exercise.name, e.source])).toEqual([
      ['Squats', 'Program a'], ['Dips', 'Program b'],
    ]);
  });

  it('adds only library exercises the user lacks', () => {
    const library = buildCatalog(programs, activities, true).filter(e => !e.source).map(e => e.exercise.name);
    expect(library).toContain('Front Squat');
    expect(library).not.toContain('Squat');
  });
});

describe('searchExercises', () => {
  const names = ['Overhead press', 'Close grip bench press', 'Bench press', 'Dumbell bicep curl', 'Lateral raises'];
  const search = (text: string) => searchExercises(names, text, n => n);

  it('lists everything for no text', () => expect(search(' ')).toEqual(names));
  it('puts the exact name first and leaves out other lifts', () => {
    expect(search('bench presses')).toEqual(['Bench press', 'Close grip bench press']);
  });
  it('finds a name with more or fewer words', () => {
    expect(search('Bicep curls')).toEqual(['Dumbell bicep curl']);
    expect(search('Seated dumbbell bicep curl')).toEqual(['Dumbell bicep curl']);
  });
  it('matches while typing', () => expect(search('late')).toEqual(['Lateral raises']));
});

describe('activityFrom', () => {
  it('keeps the identity and drops what belongs to the other program', () => {
    const source = act('activity_1_2_abc', 'Squats', { startingWeight: 185, tier: 'T1', description: '3 × 10', adhoc: true });
    const copy = activityFrom(source, 'q');
    expect(isSameExercise(copy, source)).toBe(true);
    expect(copy).toEqual({ id: expect.stringMatching(/^activity_1_\d+_/), name: 'Squats', programId: 'q', trackingType: 'sets-reps-weight' });
  });
});
