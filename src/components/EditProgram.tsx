import React, { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { Activity, Program } from '../types';
import type { History } from '../utils/exerciseHistory';
import { fromDraft, isCompleteDraft, type DraftWorkout } from '../utils/workouts';
import { SchedulePicker, isCompleteSchedule } from './SchedulePicker';
import { WorkoutsEditor } from './WorkoutsEditor';

interface EditProgramProps {
  program: Program;
  history: History;
  onSave: (program: Program, activities: Activity[], archive: string[]) => void;
  onCancel: () => void;
}

export function EditProgram({ program, history, onSave, onCancel }: EditProgramProps) {
  // Ballet routines are edited in the class; the days of an old GZCLP program stay as they are
  const hasWorkouts = program.type !== 'ballet' && program.type !== 'gzclp';
  const usedNumbers = Math.max(0, ...history.sessions
    .filter(s => s.programId === program.id)
    .map(s => s.workoutDay ?? 0));

  const [name, setName] = useState(program.name);
  const [schedule, setSchedule] = useState(program.schedule);
  const [workouts, setWorkouts] = useState<DraftWorkout[]>(() => history.workouts[program.id].map(w => ({
    ...w, number: w.number ?? usedNumbers + 1, name: w.name ?? program.name,
  })));
  const [archive, setArchive] = useState(true);

  const canSave = name.trim() !== '' && isCompleteSchedule(schedule) && (!hasWorkouts || isCompleteDraft(workouts));

  function handleSave() {
    const updated = { ...program, name: name.trim(), schedule };
    if (!hasWorkouts) {
      onSave(updated, history.activities[program.id] ?? [], []);
      return;
    }
    const { workouts: stored, activities } = fromDraft(workouts, program.id);
    onSave({ ...updated, workouts: stored }, activities, archive ? workouts.flatMap(w => w.from ?? []) : []);
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-2xl mx-auto px-4 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <button onClick={onCancel} className="p-2 hover:bg-gray-100 rounded-lg" aria-label="Back">
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h1 className="text-xl font-bold text-gray-900">Edit Program</h1>
          </div>
          <button
            onClick={handleSave}
            disabled={!canSave}
            className="px-4 py-2 bg-blue-500 text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed hover:bg-blue-600"
          >
            Save
          </button>
        </div>
      </div>

      <div className="max-w-2xl mx-auto p-4 space-y-6">
        <label className="block">
          <span className="block text-sm text-gray-600 mb-1">Program name</span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full p-3 border border-gray-300 rounded-lg"
          />
        </label>
        {hasWorkouts && (
          <WorkoutsEditor
            programType={program.type}
            workouts={workouts}
            onChange={setWorkouts}
            history={{ ...history, programs: history.programs.filter(p => p.id !== program.id) }}
            archive={archive}
            onArchiveChange={setArchive}
            usedNumbers={usedNumbers}
          />
        )}
        {schedule.mode !== 'once' && (
          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-gray-900">Schedule</h2>
            <SchedulePicker schedule={schedule} onChange={setSchedule} />
          </section>
        )}
      </div>
    </div>
  );
}
