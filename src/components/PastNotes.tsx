import React, { useState } from 'react';
import { selectNotes, type NotesView, type PastLog } from '../utils/exerciseHistory';
import { shortDate } from '../utils/date';

// The last note on an exercise, from any program; more on request
export function PastNotes({ past, date }: { past: PastLog[]; date: string }) {
  const [view, setView] = useState<NotesView>({ show: 'latest', count: 1 });
  const total = selectNotes(past, { show: 'latest', count: Infinity }, date).length;
  if (total === 0) return null;
  const notes = selectNotes(past, view, date);

  return (
    <div role="note" aria-label="Last time" className="mb-3 p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-900">
      <h3 className="text-xs font-semibold uppercase tracking-wide">Last time</h3>
      <ul className="divide-y divide-amber-200">
        {notes.map(({ log, session, programName, tier }) => (
          <li key={`${session.id}-${log.activityId}`} className="py-2">
            <p className="text-xs">{[tier, shortDate(session.date), programName].filter(Boolean).join(' · ')}</p>
            <p className="text-sm whitespace-pre-wrap">{log.notes}</p>
          </li>
        ))}
      </ul>
      {notes.length === 0 && <p className="py-2 text-sm">No notes in that range</p>}
      {total > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {view.show === 'latest' && view.count < total && (
            <button
              onClick={() => setView({ show: 'latest', count: view.count + 5 })}
              className="py-1 font-semibold text-blue-700 hover:text-blue-900"
            >
              Show 5 more
            </button>
          )}
          <span className="flex items-center gap-1 ml-auto">
            <select
              aria-label="Which notes"
              value={view.show}
              onChange={(e) => {
                const show = e.target.value as NotesView['show'];
                setView({ show, count: { latest: 1, workouts: 5, days: 30 }[show] });
              }}
              className="p-1 border border-amber-300 rounded bg-white"
            >
              <option value="latest">Latest</option>
              <option value="workouts">Last workouts</option>
              <option value="days">Last days</option>
            </select>
            {view.show !== 'latest' && (
              <input
                type="number"
                inputMode="numeric"
                min="1"
                aria-label={`Number of ${view.show}`}
                value={view.count || ''}
                onChange={(e) => setView({ ...view, count: Math.min(3650, Math.max(0, parseInt(e.target.value) || 0)) })}
                className="w-16 p-1 border border-amber-300 rounded text-center bg-white"
              />
            )}
          </span>
        </div>
      )}
    </div>
  );
}
