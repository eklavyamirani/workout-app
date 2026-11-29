import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import type { Session, SetLog } from '../types';
import { getBaseExerciseId } from '../utils/exerciseId';
import { formatSetWeight } from '../utils/weight';

// Prototype for #74 (scout proposal workout-2026-11-28-2): one page per exercise,
// every session's sets and notes for that lift, newest first, with the top weight
// over time. Not for merging.

export interface ExerciseHistoryEntry {
  date: string;
  sets: SetLog[];      // working sets (warm-ups left out)
  warmups: number;
  topWeight: number;
  notes?: string;
}

// Every session that logged sets or notes for this exercise, across programs (an
// ad hoc workout's copy of an exercise shares its base id), newest first
export function exerciseHistory(sessions: Session[], activityId: string): ExerciseHistoryEntry[] {
  const base = getBaseExerciseId(activityId);
  const entries: ExerciseHistoryEntry[] = [];
  for (const session of sessions) {
    if (session.status === 'skipped') continue;
    for (const log of session.activities) {
      if (getBaseExerciseId(log.activityId) !== base) continue;
      const all = log.sets ?? [];
      const sets = all.filter(s => !s.isWarmup);
      if (sets.length === 0 && !log.notes?.trim()) continue;
      entries.push({
        date: session.date,
        sets,
        warmups: all.length - sets.length,
        topWeight: sets.reduce((m, s) => Math.max(m, s.weight), 0),
        notes: log.notes?.trim() || undefined,
      });
    }
  }
  return entries.sort((a, b) => b.date.localeCompare(a.date));
}

function shortDate(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// "155 lbs: 3, 3, 3, 3, 6+" when every set used one weight; otherwise each set
function setsLine(sets: SetLog[]): string {
  if (sets.length === 0) return 'No sets';
  const reps = (s: SetLog) => `${s.reps}${s.isAmrap ? '+' : ''}`;
  if (sets.every(s => s.weight === sets[0].weight)) {
    return `${formatSetWeight(sets[0].weight)}: ${sets.map(reps).join(', ')}`;
  }
  return sets.map(s => `${formatSetWeight(s.weight)} × ${reps(s)}`).join(', ');
}

function TopWeightChart({ entries }: { entries: ExerciseHistoryEntry[] }) {
  const points = entries.filter(e => e.sets.length > 0).slice().reverse();
  if (points.length < 2) return null;
  const w = 320, h = 120, padL = 36, padR = 12, padT = 12, padB = 22;
  const weights = points.map(p => p.topWeight);
  const lo = Math.min(...weights), hi = Math.max(...weights);
  const span = hi - lo || 10;
  const x = (i: number) => padL + (i * (w - padL - padR)) / (points.length - 1);
  const y = (v: number) => padT + (h - padT - padB) * (1 - (v - lo) / span);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.topWeight).toFixed(1)}`).join(' ');
  return (
    <figure className="px-4 pt-3" aria-label="Top weight per session">
      <figcaption className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Top weight per session</figcaption>
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto" role="img">
        <line x1={padL} x2={w - padR} y1={y(hi)} y2={y(hi)} stroke="#e5e7eb" />
        <line x1={padL} x2={w - padR} y1={y(lo)} y2={y(lo)} stroke="#e5e7eb" />
        <text x={padL - 4} y={y(hi) + 4} textAnchor="end" fontSize="10" fill="#6b7280">{hi}</text>
        {hi !== lo && <text x={padL - 4} y={y(lo) + 4} textAnchor="end" fontSize="10" fill="#6b7280">{lo}</text>}
        <path d={path} fill="none" stroke="#3b82f6" strokeWidth="2" />
        {points.map((p, i) => (
          <g key={`${p.date}-${i}`}>
            <circle cx={x(i)} cy={y(p.topWeight)} r="3.5" fill="#3b82f6" />
            <text x={x(i)} y={h - 6} textAnchor="middle" fontSize="9" fill="#6b7280">{shortDate(p.date)}</text>
          </g>
        ))}
      </svg>
    </figure>
  );
}

interface ExerciseHistoryProps {
  name: string;
  activityId: string;
  sessions: Session[];
  onClose: () => void;
}

export function ExerciseHistory({ name, activityId, sessions, onClose }: ExerciseHistoryProps) {
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const entries = exerciseHistory(sessions, activityId);

  return (
    <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="exercise-history-title" className="bg-white rounded-t-2xl sm:rounded-2xl w-full sm:max-w-md max-h-[85vh] flex flex-col">
        <div className="flex items-start justify-between gap-2 p-4 border-b border-gray-200">
          <div className="min-w-0">
            <h3 id="exercise-history-title" className="text-lg font-semibold text-gray-900">{name}: history</h3>
            <p className="text-sm text-gray-500">
              {entries.length} session{entries.length === 1 ? '' : 's'}
              {entries.length > 0 && ` · since ${shortDate(entries[entries.length - 1].date)}`}
            </p>
          </div>
          <button onClick={onClose} className="p-1 hover:bg-gray-100 rounded-lg" aria-label="Close history" autoFocus>
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="overflow-y-auto flex-1">
          <TopWeightChart entries={entries} />
          <ol className="divide-y divide-gray-100" aria-label="Sessions">
            {entries.map((e, i) => (
              <li key={`${e.date}-${i}`} className="px-4 py-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-medium text-gray-900">{shortDate(e.date)}</span>
                  {e.warmups > 0 && <span className="text-xs text-gray-400">{e.warmups} warm-up{e.warmups === 1 ? '' : 's'}</span>}
                </div>
                <div className="text-sm text-gray-800">{setsLine(e.sets)}</div>
                {e.notes && <p className="text-sm text-amber-900 whitespace-pre-wrap mt-1">{e.notes}</p>}
              </li>
            ))}
            {entries.length === 0 && (
              <li className="px-4 py-6 text-sm text-center text-gray-500">Nothing logged for this exercise yet.</li>
            )}
          </ol>
        </div>
      </div>
    </div>
  );
}
