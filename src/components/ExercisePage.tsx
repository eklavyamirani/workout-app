import React, { useEffect, useState } from 'react';
import { ArrowLeft, Pencil } from 'lucide-react';
import type { Activity, Exercise } from '../types';
import { shortDate } from '../utils/date';
import { exerciseKey } from '../utils/exerciseCatalog';
import { pastLogs, topSets, type History } from '../utils/exerciseHistory';
import { findExercise } from '../utils/exercises';
import { formatSetWeight } from '../utils/weight';
import { ExerciseCues } from './ExerciseCues';
import { TopSetChart } from './TopSetChart';

interface ExercisePageProps {
  activity: Activity;
  history: History;
  onSave: (exercise: Exercise) => void;
  // Gives the exercise its name everywhere, and takes over the other one's workouts
  onRename: (exercise: Exercise, other?: Exercise) => void;
  onClose: () => void;
}

// One exercise across all programs (#74): every workout's sets and notes, over whatever is open
export function ExercisePage({ activity, history, onSave, onRename, onClose }: ExercisePageProps) {
  const exercise = findExercise(history.exercises, activity);
  const [newName, setNewName] = useState<string | null>(null);

  // Before the handlers of the dialog underneath
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    }
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose]);

  if (!exercise) return null;
  const past = pastLogs(activity, history)
    .filter(({ log }) => log.sets?.length || log.completed || log.notes?.trim());
  const chart = topSets(past);
  const others = history.exercises
    .filter(e => e.id !== exercise.id)
    .sort((a, b) => a.name.localeCompare(b.name));

  function merge(name: string, other: Exercise) {
    if (confirm(`Merge "${exercise!.name}" and "${other.name}" into "${name}"? Their workouts, notes and cues are joined. This can't be undone.`)) {
      onRename({ ...exercise!, name }, other);
      setNewName(null);
    }
  }

  function rename() {
    const name = newName?.trim();
    if (!name || !exercise) return;
    const same = others.find(e => exerciseKey(e.name) === exerciseKey(name));
    if (same) return merge(name, same);
    if (name !== exercise.name) onRename({ ...exercise, name });
    setNewName(null);
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="exercise-page-title" className="fixed inset-0 z-[60] overflow-y-auto bg-gray-50">
      <div className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-2xl mx-auto px-4 py-4 flex items-center gap-2">
          <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg" aria-label="Close exercise" autoFocus>
            <ArrowLeft className="w-5 h-5" />
          </button>
          {newName === null ? (
            <>
              <h2 id="exercise-page-title" className="min-w-0 flex-1 text-xl font-bold text-gray-900">{exercise.name}</h2>
              <button onClick={() => setNewName(exercise.name)} className="p-2 text-gray-400 hover:bg-gray-100 rounded-lg" aria-label="Rename or merge">
                <Pencil className="w-4 h-4" />
              </button>
            </>
          ) : (
            <h2 id="exercise-page-title" className="text-xl font-bold text-gray-900">Rename or merge</h2>
          )}
        </div>
      </div>

      <div className="max-w-2xl mx-auto p-4 space-y-4">
        {newName !== null && (
          <form onSubmit={(e) => { e.preventDefault(); rename(); }} className="p-4 bg-white border border-gray-200 rounded-lg space-y-3">
            <label className="block text-sm text-gray-600">
              Name, in every program
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="mt-1 w-full p-2 border border-gray-300 rounded-lg text-base text-gray-900"
              />
            </label>
            {others.length > 0 && (
              <label className="block text-sm text-gray-600">
                Same exercise under another name?
                <select
                  value=""
                  onChange={(e) => {
                    const other = others.find(x => x.id === e.target.value);
                    if (other) merge(newName.trim() || exercise.name, other);
                  }}
                  className="mt-1 w-full p-2 border border-gray-300 rounded-lg bg-white text-base text-gray-900"
                >
                  <option value="">Merge with…</option>
                  {others.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                </select>
              </label>
            )}
            <div className="flex justify-end gap-2 text-sm">
              <button type="button" onClick={() => setNewName(null)} className="px-3 py-1.5 text-gray-600 hover:bg-gray-100 rounded-lg">Cancel</button>
              <button type="submit" disabled={!newName.trim()} className="px-3 py-1.5 bg-blue-500 text-white rounded-lg hover:bg-blue-600 disabled:opacity-50">
                Save name
              </button>
            </div>
          </form>
        )}

        <ExerciseCues cues={exercise.cues} onSave={(cues) => onSave({ ...exercise, cues: cues || undefined })} />
        <TopSetChart {...chart} />

        <section aria-label="Workouts">
          <h3 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-2">
            {past.length} {past.length === 1 ? 'workout' : 'workouts'}
          </h3>
          {past.length > 0 && (
            <ul className="bg-white rounded-lg border border-gray-200 divide-y divide-gray-100">
              {past.map(({ log, session, programName, tier }) => (
                <li key={`${session.id}-${log.activityId}`} className="px-4 py-3">
                  <p className="text-sm text-gray-500">
                    {[shortDate(session.date), tier, programName].filter(Boolean).join(' · ')}
                  </p>
                  {!!log.sets?.length && (
                    <p className="text-gray-900">
                      {log.sets.map(s => `${s.isWarmup ? 'Warm-up ' : ''}${formatSetWeight(s.weight)} × ${s.reps}`).join(', ')}
                    </p>
                  )}
                  {!log.sets?.length && log.completed && (
                    <p className="text-gray-900">Done{log.duration ? ` · ${log.duration} min` : ''}</p>
                  )}
                  {log.notes?.trim() && <p className="mt-1 text-sm text-gray-600 whitespace-pre-wrap">{log.notes}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
