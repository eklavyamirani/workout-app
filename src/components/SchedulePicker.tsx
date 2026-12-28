import React from 'react';
import { Check } from 'lucide-react';
import type { ScheduleConfig } from '../types';

const DAYS_OF_WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const MODES: { mode: ScheduleConfig['mode']; label: string; desc: string }[] = [
  { mode: 'weekly', label: 'Specific days', desc: 'Same days each week' },
  { mode: 'interval', label: 'Every X days', desc: 'Regular interval' },
  { mode: 'rotation', label: 'Any day', desc: 'Every day offers the next workout' },
  { mode: 'flexible', label: 'Flexible', desc: 'No set days: start it from New workout' },
];

export function isCompleteSchedule(schedule: ScheduleConfig): boolean {
  if (schedule.mode === 'weekly') return (schedule.daysOfWeek?.length ?? 0) > 0;
  return schedule.mode !== 'interval' || (schedule.intervalDays ?? 0) > 0;
}

export function SchedulePicker({ schedule, onChange }: { schedule: ScheduleConfig; onChange: (schedule: ScheduleConfig) => void }) {
  const days = schedule.daysOfWeek ?? [];

  function pickMode(mode: ScheduleConfig['mode']) {
    if (mode === schedule.mode) return;
    onChange({
      mode,
      ...(mode === 'weekly' && { daysOfWeek: [] }),
      ...(mode === 'interval' && { intervalDays: 2 }),
    });
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        {MODES.map(({ mode, label, desc }) => (
          <button
            key={mode}
            onClick={() => pickMode(mode)}
            aria-pressed={schedule.mode === mode}
            className={`w-full p-4 rounded-lg border-2 text-left transition-colors ${
              schedule.mode === mode
                ? 'border-blue-500 bg-blue-50'
                : 'border-gray-200 hover:border-gray-300'
            }`}
          >
            <div className="flex items-center justify-between">
              <div>
                <div className="font-medium text-gray-900">{label}</div>
                <div className="text-sm text-gray-500">{desc}</div>
              </div>
              {schedule.mode === mode && <Check className="w-5 h-5 text-blue-500" />}
            </div>
          </button>
        ))}
      </div>

      {schedule.mode === 'weekly' && (
        <div className="p-4 bg-gray-50 rounded-lg">
          <p className="text-sm text-gray-600 mb-3">Select days:</p>
          <div className="flex gap-2">
            {DAYS_OF_WEEK.map((day, index) => (
              <button
                key={day}
                onClick={() => onChange({
                  ...schedule,
                  daysOfWeek: days.includes(index) ? days.filter(d => d !== index) : [...days, index].sort(),
                })}
                aria-pressed={days.includes(index)}
                className={`flex-1 py-2 rounded-lg text-sm font-medium transition-colors ${
                  days.includes(index)
                    ? 'bg-blue-500 text-white'
                    : 'bg-white border border-gray-300 text-gray-700 hover:bg-gray-50'
                }`}
              >
                {day}
              </button>
            ))}
          </div>
        </div>
      )}

      {schedule.mode === 'interval' && (
        <div className="p-4 bg-gray-50 rounded-lg">
          <label className="text-sm text-gray-600">
            Practice every
            <input
              type="number"
              min="1"
              max="14"
              value={schedule.intervalDays}
              onChange={(e) => onChange({ ...schedule, intervalDays: parseInt(e.target.value) || 1 })}
              className="w-16 mx-2 p-2 border border-gray-300 rounded text-center"
            />
            days
          </label>
        </div>
      )}
    </div>
  );
}
