import React, { useState } from 'react';
import { ArrowLeft, Check } from 'lucide-react';
import type { Program, ProgramType, ScheduleConfig, Activity } from '../types';
import type { History } from '../utils/exerciseHistory';
import { fromDraft, isCompleteDraft, type DraftWorkout } from '../utils/workouts';
import { SchedulePicker, isCompleteSchedule } from './SchedulePicker';
import { WorkoutsEditor } from './WorkoutsEditor';

interface CreateProgramProps {
  // Existing programs, to take exercises and workouts from
  history: History;
  onComplete: (program: Program, activities: Activity[], archive: string[]) => void;
  onCancel: () => void;
  onSelectGZCLP?: () => void;
  onSelectBallet?: () => void;
}

export function CreateProgram({ history, onComplete, onCancel, onSelectGZCLP, onSelectBallet }: CreateProgramProps) {
  const [step, setStep] = useState(1);
  const [programType, setProgramType] = useState<ProgramType | null>(null);
  const [name, setName] = useState('');
  const [schedule, setSchedule] = useState<ScheduleConfig>({ mode: 'weekly', daysOfWeek: [] });
  const [workouts, setWorkouts] = useState<DraftWorkout[]>([{ number: 1, name: 'Workout 1', activities: [] }]);
  const [archive, setArchive] = useState(true);

  function handleComplete() {
    const programId = `program_${Date.now()}`;
    
    const program: Program = {
      id: programId,
      name: name.trim(),
      type: programType!,
      schedule,
      isActive: true,
      createdAt: new Date().toISOString(),
    };

    const { workouts: stored, activities } = fromDraft(workouts, programId);
    onComplete({ ...program, workouts: stored }, activities, archive ? workouts.flatMap(w => w.from ?? []) : []);
  }

  const canProceedStep1 = programType !== null;
  const canProceedStep2 = name.trim().length > 0;
  const canProceedStep3 = isCompleteSchedule(schedule);
  const canComplete = isCompleteDraft(workouts);

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-2xl mx-auto px-4 py-4">
          <div className="flex items-center gap-4">
            <button onClick={onCancel} className="p-2 hover:bg-gray-100 rounded-lg">
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div>
              <h1 className="text-xl font-bold text-gray-900">Create Program</h1>
              <p className="text-sm text-gray-500">Step {step} of 4</p>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-2xl mx-auto p-4">
        {/* Step 1: Program Type */}
        {step === 1 && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-gray-900">What kind of program?</h2>
            <div className="space-y-2">
              {/* GZCLP Option */}
              {onSelectGZCLP && (
                <button
                  onClick={onSelectGZCLP}
                  className="w-full p-4 rounded-lg border-2 text-left transition-colors border-blue-200 bg-blue-50 hover:border-blue-300"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-medium text-gray-900">GZCLP Program</div>
                      <div className="text-sm text-gray-500">Structured 4-day split with T1/T2/T3 tiers and progression</div>
                    </div>
                    <span className="text-xs bg-blue-100 text-blue-700 px-2 py-1 rounded">Recommended</span>
                  </div>
                </button>
              )}
              
              {/* Ballet Option */}
              {onSelectBallet && (
                <button
                  onClick={onSelectBallet}
                  className="w-full p-4 rounded-lg border-2 text-left transition-colors border-purple-200 bg-purple-50 hover:border-purple-300"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-medium text-gray-900">Ballet Class</div>
                      <div className="text-sm text-gray-500">Pre-built barre + center with level-based templates</div>
                    </div>
                    <span className="text-xs bg-purple-100 text-purple-700 px-2 py-1 rounded">New</span>
                  </div>
                </button>
              )}

              {[
                { type: 'weightlifting' as ProgramType, label: 'Simple Weightlifting', desc: 'Track sets, reps, and weight (no tiers)' },
                { type: 'skill' as ProgramType, label: 'Skill Practice', desc: 'Duration-based practice sessions' },
                { type: 'cardio' as ProgramType, label: 'Cardio', desc: 'Track duration and distance' },
                { type: 'custom' as ProgramType, label: 'Custom', desc: 'Define your own tracking' },
              ].map(({ type, label, desc }) => (
                <button
                  key={type}
                  onClick={() => setProgramType(type)}
                  className={`w-full p-4 rounded-lg border-2 text-left transition-colors ${
                    programType === type 
                      ? 'border-blue-500 bg-blue-50' 
                      : 'border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-medium text-gray-900">{label}</div>
                      <div className="text-sm text-gray-500">{desc}</div>
                    </div>
                    {programType === type && <Check className="w-5 h-5 text-blue-500" />}
                  </div>
                </button>
              ))}
            </div>
            <button
              onClick={() => setStep(2)}
              disabled={!canProceedStep1}
              className="w-full py-3 bg-blue-500 text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed hover:bg-blue-600 transition-colors"
            >
              Continue
            </button>
          </div>
        )}

        {/* Step 2: Program Name */}
        {step === 2 && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-gray-900">Name your program</h2>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={programType === 'skill' ? 'e.g., Violin Practice' : 'e.g., Strength Training'}
              className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              autoFocus
            />
            <div className="flex gap-2">
              <button
                onClick={() => setStep(1)}
                className="flex-1 py-3 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
              >
                Back
              </button>
              <button
                onClick={() => setStep(3)}
                disabled={!canProceedStep2}
                className="flex-1 py-3 bg-blue-500 text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed hover:bg-blue-600 transition-colors"
              >
                Continue
              </button>
            </div>
          </div>
        )}

        {/* Step 3: Schedule */}
        {step === 3 && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-gray-900">When do you practice?</h2>
            
            <SchedulePicker schedule={schedule} onChange={setSchedule} />

            <div className="flex gap-2">
              <button
                onClick={() => setStep(2)}
                className="flex-1 py-3 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
              >
                Back
              </button>
              <button
                onClick={() => setStep(4)}
                disabled={!canProceedStep3}
                className="flex-1 py-3 bg-blue-500 text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed hover:bg-blue-600 transition-colors"
              >
                Continue
              </button>
            </div>
          </div>
        )}

        {/* Step 4: Activities */}
        {step === 4 && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-gray-900">
              {programType === 'weightlifting' ? 'Add exercises' : 'Add activities'}
            </h2>

            <WorkoutsEditor
              programType={programType!}
              workouts={workouts}
              onChange={setWorkouts}
              history={history}
              archive={archive}
              onArchiveChange={setArchive}
            />

            <div className="flex gap-2">
              <button
                onClick={() => setStep(3)}
                className="flex-1 py-3 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
              >
                Back
              </button>
              <button
                onClick={handleComplete}
                disabled={!canComplete}
                className="flex-1 py-3 bg-blue-500 text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed hover:bg-blue-600 transition-colors"
              >
                Create Program
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
