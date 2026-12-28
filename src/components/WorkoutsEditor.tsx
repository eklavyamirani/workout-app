import React, { useState } from 'react';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import type { Activity, Program, ProgramType, TrackingType } from '../types';
import { ExercisePicker } from './ExercisePicker';
import { SortableItem } from './SortableItem';
import { SortableList, arrayMove } from './SortableList';
import { activityFrom, buildCatalog, exerciseKey, isSameExercise, searchExercises } from '../utils/exerciseCatalog';
import type { History } from '../utils/exerciseHistory';
import { isStartable } from '../utils/schedule';
import { localDateString } from '../utils/date';
import { targetOf, type DraftWorkout } from '../utils/workouts';

interface WorkoutsEditorProps {
  programType: ProgramType;
  workouts: DraftWorkout[];
  onChange: (workouts: DraftWorkout[]) => void;
  // Other programs: exercises to pick, and whole programs to add as workouts
  history: History;
  // Archive the programs added as workouts
  archive: boolean;
  onArchiveChange: (archive: boolean) => void;
  // Workout numbers up to this one are taken by past sessions
  usedNumbers?: number;
}

const TRACKING: Partial<Record<ProgramType, TrackingType>> = {
  weightlifting: 'sets-reps-weight', skill: 'duration', cardio: 'duration',
};

// The workouts of a program and their exercises. With one workout it is just its exercise list.
export function WorkoutsEditor({
  programType, workouts, onChange, history, archive, onArchiveChange, usedNumbers = 0,
}: WorkoutsEditorProps) {
  const [selected, setSelected] = useState(0);
  const [typedName, setTypedName] = useState('');
  const [targetDuration, setTargetDuration] = useState(30);

  const index = Math.min(selected, workouts.length - 1);
  const workout = workouts[index];
  const trackingType = TRACKING[programType] ?? 'completion';
  const isLifting = programType === 'weightlifting';

  const update = (changes: Partial<DraftWorkout>) =>
    onChange(workouts.map((w, i) => (i === index ? { ...w, ...changes } : w)));
  const setActivities = (activities: Activity[]) => update({ activities });

  // Exercises tracked the way this program tracks them, not in this workout yet
  const draft = { id: '', name: 'This program', type: programType } as Program;
  const catalog = buildCatalog(
    [draft, ...history.programs],
    { ...history.activities, '': workouts.flatMap(w => w.activities) },
    isLifting,
  )
    .filter(e => e.exercise.trackingType === trackingType)
    .filter(e => !workout.activities.some(a => isSameExercise(a, e.exercise)));
  const suggestions = searchExercises(catalog, typedName, e => e.exercise.name);

  // Adds a picked exercise, or the typed one. A typed name the user already has is that
  // exercise, so its notes and sets carry over.
  function addActivity(picked?: Omit<Activity, 'programId'>) {
    const typed = typedName.trim();
    if (!picked && !typed) return;
    const key = exerciseKey(typed);
    const known = picked
      ?? catalog.find(e => e.source && key !== '' && exerciseKey(e.exercise.name) === key)?.exercise;
    const activity: Activity = known
      ? activityFrom(known, '', trackingType)
      : { id: `activity_${Date.now()}`, name: typed, programId: '', trackingType };
    if (trackingType === 'duration') activity.targetDuration = targetDuration;
    setActivities([...workout.activities, activity]);
    setTypedName('');
  }

  function setTarget(activity: Activity, field: 'sets' | 'reps', text: string) {
    const target = { ...targetOf(activity), [field]: parseInt(text) || undefined };
    setActivities(workout.activities.map(a => (a.id === activity.id
      ? { ...a, target: target.sets || target.reps ? target : undefined }
      : a)));
  }

  function append(added: Omit<DraftWorkout, 'number'>[]) {
    const kept = workouts.length === 1 && workout.activities.length === 0 && added[0].activities.length > 0 ? [] : workouts;
    const first = Math.max(usedNumbers, ...workouts.map(w => w.number)) + 1;
    onChange([...kept, ...added.map((w, i) => ({ ...w, number: first + i }))]);
    setSelected(kept.length);
    setTypedName('');
  }

  // Another program's workouts, as copies: same exercises, so weights and notes carry over
  function addProgram(program: Program) {
    append(history.workouts[program.id].map(w => ({
      name: w.name ?? program.name,
      from: program.id,
      activities: w.activities.map(a => ({
        ...activityFrom(a, ''),
        ...(a.tier ? { tier: a.tier } : {}),
        ...(a.target ? { target: a.target } : {}),
      })),
    })));
  }

  const addablePrograms = history.programs.filter(p => isStartable(p, localDateString()) && p.type !== 'ballet'
    && !workouts.some(w => w.from === p.id)
    && history.workouts[p.id]?.some(w => w.activities.length > 0));
  const copied = history.programs.filter(p => workouts.some(w => w.from === p.id));

  return (
    <div className="space-y-4">
      {workouts.length > 1 && (
        <>
          <p className="text-sm text-gray-500">Workouts take turns in this order.</p>
          <div className="flex flex-wrap gap-2">
            {workouts.map((w, i) => (
              <button
                key={w.number}
                onClick={() => setSelected(i)}
                aria-pressed={i === index}
                className={`px-3 py-2 rounded-lg text-sm font-medium ${
                  i === index ? 'bg-blue-500 text-white' : 'bg-gray-100 text-gray-700'
                }`}
              >
                {i + 1}. {w.name || 'Unnamed'}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            <input
              type="text"
              aria-label="Workout name"
              value={workout.name}
              onChange={(e) => update({ name: e.target.value })}
              className="min-w-0 flex-1 p-2 border border-gray-300 rounded-lg"
            />
            <button
              onClick={() => { onChange(arrayMove(workouts, index, index - 1)); setSelected(index - 1); }}
              disabled={index === 0}
              aria-label="Move workout earlier"
              className="p-2 text-gray-500 hover:bg-gray-100 rounded-lg disabled:opacity-30"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => onChange(workouts.filter((_, i) => i !== index))}
              aria-label="Remove workout"
              className="p-2 text-gray-400 hover:text-red-500 rounded-lg"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </>
      )}

      {workout.activities.length > 0 && (
        <SortableList
          items={workout.activities.map(a => a.id)}
          onReorder={(from, to) => setActivities(arrayMove(workout.activities, from, to))}
        >
          <div className="space-y-2">
            {workout.activities.map(activity => (
              <SortableItem key={activity.id} id={activity.id}>
                <div className="flex items-center gap-2 p-3 bg-white rounded-lg border border-gray-200">
                  <div className="min-w-0 flex-1">
                    <span className="font-medium">{activity.name}</span>
                    {activity.tier && <span className="text-sm text-gray-500 ml-2">{activity.tier}</span>}
                    {activity.targetDuration && (
                      <span className="text-sm text-gray-500 ml-2">({activity.targetDuration} min)</span>
                    )}
                  </div>
                  {activity.trackingType === 'sets-reps-weight' && (
                    <div className="flex items-center gap-1 text-sm text-gray-500">
                      {(['sets', 'reps'] as const).map(field => (
                        <React.Fragment key={field}>
                          {field === 'reps' && '×'}
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label={`${activity.name} ${field}`}
                            placeholder={field}
                            value={targetOf(activity)?.[field] ?? ''}
                            onChange={(e) => setTarget(activity, field, e.target.value)}
                            className="w-12 p-1 border border-gray-300 rounded text-center text-gray-900"
                          />
                        </React.Fragment>
                      ))}
                    </div>
                  )}
                  <button
                    onClick={() => setActivities(workout.activities.filter(a => a.id !== activity.id))}
                    aria-label={`Remove ${activity.name}`}
                    className="px-1 text-gray-400 hover:text-red-500"
                  >
                    ×
                  </button>
                </div>
              </SortableItem>
            ))}
          </div>
        </SortableList>
      )}

      <div className="p-4 bg-gray-50 rounded-lg space-y-3">
        <input
          type="text"
          value={typedName}
          onChange={(e) => setTypedName(e.target.value)}
          placeholder={isLifting ? 'Exercise name' : 'Activity name'}
          className="w-full p-3 border border-gray-300 rounded-lg"
          autoComplete="off"
          onKeyDown={(e) => e.key === 'Enter' && addActivity()}
        />
        <ExercisePicker
          items={suggestions.map(({ exercise, source }) => ({
            id: exercise.id, name: exercise.name, detail: source ?? 'Library',
          }))}
          onPick={id => addActivity(suggestions.find(e => e.exercise.id === id)?.exercise)}
        />

        {trackingType === 'duration' && (
          <div className="flex items-center gap-2">
            <label className="text-sm text-gray-600">Target duration:</label>
            <input
              type="number"
              min="5"
              max="180"
              value={targetDuration}
              onChange={(e) => setTargetDuration(parseInt(e.target.value) || 30)}
              className="w-20 p-2 border border-gray-300 rounded text-center"
            />
            <span className="text-sm text-gray-600">min</span>
          </div>
        )}

        <button
          onClick={() => addActivity()}
          disabled={!typedName.trim()}
          className="w-full py-2 border border-blue-500 text-blue-500 rounded-lg disabled:opacity-50 hover:bg-blue-50 transition-colors"
        >
          Add {isLifting ? 'Exercise' : 'Activity'}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <button
          onClick={() => append([{ name: `Workout ${workouts.length + 1}`, activities: [] }])}
          disabled={workout.activities.length === 0}
          className="flex items-center gap-1 px-3 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 disabled:opacity-50"
        >
          <Plus className="w-4 h-4" />
          Another workout
        </button>
        {addablePrograms.length > 0 && (
          <select
            aria-label="Add a program as a workout"
            value=""
            onChange={(e) => {
              const program = history.programs.find(p => p.id === e.target.value);
              if (program) addProgram(program);
            }}
            className="min-w-0 flex-1 px-3 py-2 border border-gray-300 text-gray-700 rounded-lg bg-white"
          >
            <option value="">Add a program…</option>
            {addablePrograms.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
      </div>

      {copied.length > 0 && (
        <label className="flex items-start gap-2 text-sm text-gray-700">
          <input type="checkbox" className="mt-1" checked={archive} onChange={(e) => onArchiveChange(e.target.checked)} />
          <span>Archive {copied.map(p => p.name).join(', ')}: off the calendar, past workouts stay</span>
        </label>
      )}
    </div>
  );
}
