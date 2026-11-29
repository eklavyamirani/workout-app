import { describe, it, expect } from 'vitest';
import { exerciseHistory } from '../ExerciseHistory';
import type { Session } from '../../types';

const set = (n: number, weight: number, reps: number, isWarmup = false) =>
  ({ id: `s${n}`, setNumber: n, weight, reps, isWarmup, timestamp: '2026-10-01T00:00:00Z' });

const session = (date: string, programId: string, activityId: string, sets: ReturnType<typeof set>[], extra: Partial<Session> = {}): Session => ({
  id: date, programId, date, status: 'completed',
  activities: [{ activityId, trackingType: 'sets-reps-weight', sets }], ...extra,
});

describe('exerciseHistory (prototype #74)', () => {
  it('lists every session of the exercise newest first, across programs, without warm-ups', () => {
    const sessions = [
      session('2026-09-01', 'gzclp', 'squat', [set(1, 45, 5, true), set(2, 135, 3)]),
      session('2026-10-01', 'adhoc', 'squat_1730000000000_ab12', [set(1, 150, 5)]),
      session('2026-09-15', 'gzclp', 'bench', [set(1, 95, 5)]),
      session('2026-09-20', 'gzclp', 'squat', [], { status: 'skipped' }),
    ];
    const h = exerciseHistory(sessions, 'squat');
    expect(h.map(e => e.date)).toEqual(['2026-10-01', '2026-09-01']);
    expect(h[1]).toMatchObject({ topWeight: 135, warmups: 1 });
    expect(h[1].sets).toHaveLength(1);
  });

  it('keeps a notes-only entry', () => {
    const s = session('2026-10-02', 'gzclp', 'squat', []);
    s.activities[0].notes = 'Knee felt off';
    expect(exerciseHistory([s], 'squat')).toMatchObject([{ notes: 'Knee felt off', topWeight: 0 }]);
  });
});
