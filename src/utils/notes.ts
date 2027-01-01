import type { ResearchNote } from '../types';

function newId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// The title as typed, or the first line of the text without its Markdown marks
export function noteTitle(title: string, body: string): string {
  const firstLine = body.split('\n').map(line => line.replace(/^[\s#>*-]+/, '').replace(/[*_`]/g, '').trim()).find(Boolean);
  return title.trim() || (firstLine ?? '').slice(0, 100) || 'Untitled';
}

export function newNote(title: string, body: string, now = new Date()): ResearchNote {
  const time = now.toISOString();
  return { id: newId('note'), title: noteTitle(title, body), body, createdAt: time, updatedAt: time, reflections: [] };
}

export function editNote(note: ResearchNote, title: string, body: string, now = new Date()): ResearchNote {
  return { ...note, title: noteTitle(title, body), body, updatedAt: now.toISOString() };
}

export function addReflection(note: ResearchNote, text: string, now = new Date()): ResearchNote {
  const time = now.toISOString();
  return {
    ...note,
    updatedAt: time,
    reflections: [...note.reflections, { id: newId('reflection'), text: text.trim(), createdAt: time }],
  };
}

// Notes with every word of the query somewhere in them, last touched first
export function searchNotes(notes: ResearchNote[], query: string): ResearchNote[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return notes
    .filter(note => {
      const text = [note.title, note.body, ...note.reflections.map(r => r.text)].join('\n').toLowerCase();
      return words.every(word => text.includes(word));
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

// The start of the text as one plain line, for the list
export function notePreview(body: string): string {
  return body
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[\s#>|*-]+/gm, '')
    .replace(/[*_`|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}
