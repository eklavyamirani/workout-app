import React, { useState } from 'react';
import { Pencil, Plus } from 'lucide-react';

// Standing cues of an exercise, shown in every program that has it
export function ExerciseCues({ cues, onSave }: { cues?: string; onSave: (cues: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);

  if (draft !== null) {
    return (
      <form
        className="mb-4 space-y-2"
        onSubmit={(e) => { e.preventDefault(); onSave(draft.trim()); setDraft(null); }}
      >
        <label htmlFor="exercise-cues" className="block text-sm text-gray-600">Cues, shown every time you do this exercise</label>
        <textarea
          id="exercise-cues"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={3}
          placeholder="e.g. Weight on the big toe"
          className="w-full p-2 border border-gray-300 rounded-lg"
          autoFocus
        />
        <div className="flex justify-end gap-2 text-sm">
          <button type="button" onClick={() => setDraft(null)} className="px-3 py-1.5 text-gray-600 hover:bg-gray-100 rounded-lg">
            Cancel
          </button>
          <button type="submit" className="px-3 py-1.5 bg-blue-500 text-white rounded-lg hover:bg-blue-600">
            Save cues
          </button>
        </div>
      </form>
    );
  }

  if (!cues) {
    return (
      <button onClick={() => setDraft('')} className="mb-4 flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700">
        <Plus className="w-4 h-4" />
        Add cues
      </button>
    );
  }

  return (
    <div className="mb-4 p-3 flex items-start gap-2 bg-green-50 border border-green-100 rounded-lg">
      <div className="flex-1 min-w-0">
        <h3 className="text-xs font-semibold text-green-800 uppercase tracking-wide mb-1">Cues</h3>
        <p className="text-sm text-gray-800 whitespace-pre-wrap">{cues}</p>
      </div>
      <button onClick={() => setDraft(cues)} aria-label="Change cues" className="p-1 text-green-800 hover:bg-green-100 rounded">
        <Pencil className="w-4 h-4" />
      </button>
    </div>
  );
}
