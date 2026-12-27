import { describe, it, expect } from 'vitest';
import { earlierLogs } from '../exerciseHistory';
import type { Activity, ActivityLog, Program, Session, SetLog } from '../../types';

const program = (id: string, type: Program['type'] = 'weightlifting'): Program => ({
  id, name: id, type, schedule: { mode: 'flexible' }, isActive: true, createdAt: '',
});
const act = (programId: string, id: string, name: string, extra: Partial<Activity> = {}): Activity => ({
  id, name, programId, trackingType: 'sets-reps-weight', ...extra,
});
const set = (weight: number): SetLog => ({
  id: `s${weight}`, setNumber: 1, weight, reps: 5, isWarmup: false, timestamp: '2026-01-01T00:00:00Z',
});
const log = (activityId: string, weight?: number, notes?: string): ActivityLog => ({
  activityId, trackingType: 'sets-reps-weight', ...(weight ? { sets: [set(weight)] } : {}), ...(notes ? { notes } : {}),
});
const session = (date: string, programId: string, activities: ActivityLog[], status: Session['status'] = 'completed'): Session => ({
  id: `${date}-${programId}`, programId, date, status, activities,
});

const squat = act('p', 'squat1', 'Squats');
const activities = { p: [squat], other: [act('other', 'squat2', 'Squat'), act('other', 'front', 'Front squat')] };

describe('earlierLogs', () => {
  it('takes sets and notes each from the latest earlier session that has them', () => {
    const result = earlierLogs([squat], program('p'), '2026-11-20', [
      session('2026-11-10', 'p', [log('squat1', 100, 'knees out')]),
      session('2026-11-15', 'p', [log('squat1', 105, '  ')]),
      session('2026-11-18', 'p', [log('squat1', 110, 'skipped')], 'skipped'),
      session('2026-11-20', 'p', [log('squat1', 120, 'today')]),
    ], activities);
    expect(result.previousSets.squat1[0].weight).toBe(105);
    expect(result.previousNotes.squat1).toEqual({ date: '2026-11-10', notes: 'knees out' });
  });

  it('reads the same exercise in other programs, not similar ones', () => {
    const result = earlierLogs([squat], program('p'), '2026-11-20', [
      session('2026-11-10', 'p', [log('squat1', 100, 'old')]),
      session('2026-11-15', 'other', [log('squat2', 140, 'brace')]),
      session('2026-11-16', 'other', [log('front', 60, 'elbows up')]),
    ], activities);
    expect(result.previousSets.squat1[0].weight).toBe(140);
    expect(result.previousNotes.squat1).toEqual({ date: '2026-11-15', notes: 'brace' });
  });

  it('prefers this program on the same date', () => {
    const result = earlierLogs([squat], program('p'), '2026-11-20', [
      session('2026-11-15', 'other', [log('squat2', 140)]),
      session('2026-11-15', 'p', [log('squat1', 100)]),
    ], activities);
    expect(result.previousSets.squat1[0].weight).toBe(100);
  });

  it('keeps a prescribed weight: only notes come from other programs', () => {
    for (const extra of [{ startingWeight: 195 }, { tier: 'T2' as const }]) {
      const result = earlierLogs([{ ...squat, ...extra }], program('p'), '2026-11-20', [
        session('2026-11-15', 'other', [log('squat2', 140, 'brace')]),
      ], activities);
      expect(result.previousSets).toEqual({});
      expect(result.previousNotes.squat1.notes).toBe('brace');
    }
  });

  it('recognises a planned copy of a deleted program by its id', () => {
    const planned = act('p', 'activity_1_1797_ab12cd', 'Squats');
    const result = earlierLogs([planned], program('p'), '2026-11-20', [
      session('2026-11-15', 'gone', [log('activity_1', 140)]),
    ], { p: [planned] });
    expect(result.previousSets[planned.id][0].weight).toBe(140);
  });

  it('leaves ballet routines to their own program', () => {
    const barre = act('p', 'r1', 'Barre', { trackingType: 'completion' });
    const result = earlierLogs([barre], program('p', 'ballet'), '2026-11-20', [
      session('2026-11-15', 'other', [log('r2', undefined, 'other combination')]),
    ], { p: [barre], other: [act('other', 'r2', 'Barre')] });
    expect(result.previousNotes).toEqual({});
  });
});
