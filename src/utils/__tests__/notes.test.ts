import { describe, expect, it } from 'vitest';
import { addReflection, editNote, newNote, notePreview, noteTitle, searchNotes } from '../notes';

const at = (day: number) => new Date(Date.UTC(2027, 0, day));

describe('noteTitle', () => {
  it('keeps the typed title', () => expect(noteTitle(' Psoas ', '# Other')).toBe('Psoas'));
  it('falls back to the first line without marks', () =>
    expect(noteTitle('', '\n## **Leg height** limits\ntext')).toBe('Leg height limits'));
  it('has a name for an empty note', () => expect(noteTitle('', ' \n')).toBe('Untitled'));
});

describe('notes', () => {
  it('edits keep the reflections and the creation date', () => {
    const note = addReflection(newNote('A', 'one', at(1)), ' felt right ', at(2));
    const edited = editNote(note, 'B', 'two', at(3));
    expect(edited).toMatchObject({ id: note.id, title: 'B', body: 'two', createdAt: at(1).toISOString(), updatedAt: at(3).toISOString() });
    expect(edited.reflections.map(r => r.text)).toEqual(['felt right']);
  });

  it('search needs every word, looks in reflections, last touched first', () => {
    const a = newNote('Hip flexors', 'Psoas above 90 degrees', at(1));
    const b = addReflection(newNote('Progression', 'GZCLP', at(2)), 'psoas work after squats', at(4));
    const c = newNote('Psoas', '', at(3));
    expect(searchNotes([a, b, c], 'PSOAS').map(n => n.title)).toEqual(['Progression', 'Psoas', 'Hip flexors']);
    expect(searchNotes([a, b, c], 'psoas 90').map(n => n.title)).toEqual(['Hip flexors']);
    expect(searchNotes([a, b, c], ' ')).toHaveLength(3);
  });

  it('preview is plain text', () =>
    expect(notePreview('## Why\n- **Psoas** lifts ([study](https://x.test/a))')).toBe('Why Psoas lifts (study)'));
});
