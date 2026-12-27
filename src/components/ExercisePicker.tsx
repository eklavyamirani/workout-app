import React from 'react';
import { Plus } from 'lucide-react';

export interface PickerItem {
  id: string;
  name: string;
  detail: string;
}

// Exercises the user can add with one tap instead of typing a new one
export function ExercisePicker({ items, onPick }: { items: PickerItem[]; onPick: (id: string) => void }) {
  if (items.length === 0) return null;
  return (
    <ul aria-label="Existing exercises" className="max-h-60 overflow-y-auto divide-y divide-gray-100 border border-gray-200 rounded-lg bg-white">
      {items.map(item => (
        <li key={item.id}>
          <button
            type="button"
            onClick={() => onPick(item.id)}
            aria-label={`Add ${item.name}`}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-blue-50"
          >
            <span className="min-w-0">
              <span className="block truncate text-gray-900">{item.name}</span>
              <span className="block truncate text-xs text-gray-500">{item.detail}</span>
            </span>
            <Plus className="w-4 h-4 text-blue-500 flex-shrink-0" />
          </button>
        </li>
      ))}
    </ul>
  );
}
