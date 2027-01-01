import React, { useEffect, useState } from 'react';
import { ArrowLeft, Pencil, Plus, Trash2 } from 'lucide-react';
import type { ResearchNote } from '../types';
import { noteStorage } from '../storage/adapter';
import { addReflection, editNote, newNote, notePreview, searchNotes } from '../utils/notes';
import { Markdown } from './Markdown';

const NOT_SAVED = "Not saved: this browser's storage is full. Copy your text before leaving this page.";

// "Jan 1, 2027", on the user's calendar
function noteDate(time: string): string {
  return new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// Research notes (record 0036): find, read, edit, and add what you think of them now
export default function Notes() {
  const [notes, setNotes] = useState<ResearchNote[]>([]);
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const load = () => noteStorage.getAll().then(setNotes);
  useEffect(() => {
    load();
    window.addEventListener('sync:updated', load);
    window.addEventListener('sync:conflict', load);
    return () => {
      window.removeEventListener('sync:updated', load);
      window.removeEventListener('sync:conflict', load);
    };
  }, []);

  const open = notes.find(n => n.id === openId);

  async function save(note: ResearchNote): Promise<boolean> {
    const saved = await noteStorage.save(note);
    if (saved) await load();
    return saved;
  }

  // Edits start from the stored note: a sync may have changed it since it was opened
  async function saveText(title: string, body: string): Promise<boolean> {
    const stored = openId && await noteStorage.get(openId);
    const note = stored ? editNote(stored, title, body) : newNote(title, body);
    if (!await save(note)) return false;
    setOpenId(note.id);
    setEditing(false);
    return true;
  }

  async function reflect(text: string): Promise<boolean> {
    const stored = openId && await noteStorage.get(openId);
    return !!stored && save(addReflection(stored, text));
  }

  async function remove(note: ResearchNote) {
    if (!confirm(`Delete "${note.title}"${note.reflections.length ? ' and its reflections' : ''}? This can't be undone.`)) return;
    await noteStorage.delete(note.id);
    setOpenId(null);
    await load();
  }

  if (editing) {
    return <NoteEditor note={open} onSave={saveText} onCancel={() => setEditing(false)} />;
  }

  if (open) {
    return (
      <NotePage
        key={open.id}
        note={open}
        onBack={() => setOpenId(null)}
        onEdit={() => setEditing(true)}
        onDelete={() => remove(open)}
        onReflect={reflect}
      />
    );
  }

  const found = searchNotes(notes, query);
  return (
    <div className="p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-gray-900">Research notes</h2>
        <button
          onClick={() => setEditing(true)}
          className="flex items-center gap-1 px-4 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600 transition-colors"
        >
          <Plus className="w-4 h-4" />
          New note
        </button>
      </div>

      {notes.length === 0 ? (
        <p className="py-8 text-center text-gray-500">
          No notes yet. Paste research you want to keep; Markdown headings, lists, links and tables are shown as such.
        </p>
      ) : (
        <>
          <input
            type="search"
            aria-label="Search notes"
            placeholder="Search notes and reflections"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full p-3 border border-gray-300 rounded-lg bg-white"
          />
          {found.length === 0 && <p className="py-4 text-center text-gray-500">No note has all of those words</p>}
          <ul className="space-y-3">
            {found.map(note => (
              <li key={note.id}>
                <button
                  onClick={() => { setOpenId(note.id); window.scrollTo(0, 0); }}
                  className="w-full p-4 text-left bg-white border border-gray-200 rounded-lg hover:border-blue-300 transition-colors"
                >
                  <span className="block font-semibold text-gray-900">{note.title}</span>
                  <span className="text-sm text-gray-600 line-clamp-2">{notePreview(note.body)}</span>
                  <span className="block mt-1 text-xs text-gray-500">
                    {noteDate(note.updatedAt)}
                    {note.reflections.length > 0 && ` · ${note.reflections.length} ${note.reflections.length === 1 ? 'reflection' : 'reflections'}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function NotePage({ note, onBack, onEdit, onDelete, onReflect }: {
  note: ResearchNote;
  onBack: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onReflect: (text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const saved = await onReflect(text);
    setError(saved ? '' : NOT_SAVED);
    if (saved) setText('');
  }

  return (
    <div className="p-4 space-y-4">
      <div className="flex items-start gap-1">
        <button onClick={onBack} className="p-2 -ml-2 hover:bg-gray-200 rounded-lg" aria-label="All notes">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="min-w-0 flex-1 pt-1">
          <h2 className="text-xl font-bold text-gray-900 break-words">{note.title}</h2>
          <p className="text-xs text-gray-500">Saved {noteDate(note.createdAt)}</p>
        </div>
        <button onClick={onEdit} className="p-2 text-gray-500 hover:bg-gray-200 rounded-lg" aria-label="Edit note">
          <Pencil className="w-4 h-4" />
        </button>
        <button onClick={onDelete} className="p-2 text-gray-500 hover:bg-gray-200 rounded-lg" aria-label="Delete note">
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      {note.body.trim() && (
        <article className="p-4 bg-white border border-gray-200 rounded-lg">
          <Markdown text={note.body} />
        </article>
      )}

      <section aria-labelledby="reflections-title" className="p-4 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 space-y-3">
        <h3 id="reflections-title" className="text-xs font-semibold uppercase tracking-wide">Reflections</h3>
        {note.reflections.length > 0 && (
          <ul className="divide-y divide-amber-200">
            {note.reflections.map(r => (
              <li key={r.id} className="py-2">
                <p className="text-xs">{noteDate(r.createdAt)}</p>
                <p className="whitespace-pre-wrap break-words">{r.text}</p>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={submit} className="space-y-2">
          <textarea
            aria-label="New reflection"
            placeholder="What do you make of this now?"
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="w-full p-2 border border-amber-300 rounded-lg bg-white text-base text-gray-900"
          />
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <button type="submit" disabled={!text.trim()} className="px-3 py-1.5 bg-amber-700 text-white rounded-lg text-sm disabled:opacity-50">
            Add reflection
          </button>
        </form>
      </section>
    </div>
  );
}

function NoteEditor({ note, onSave, onCancel }: {
  note?: ResearchNote;
  onSave: (title: string, body: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(note?.title ?? '');
  const [body, setBody] = useState(note?.body ?? '');
  const [error, setError] = useState('');
  const changed = title !== (note?.title ?? '') || body !== (note?.body ?? '');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!await onSave(title, body)) setError(NOT_SAVED);
  }

  return (
    <form onSubmit={submit} className="p-4 space-y-4">
      <h2 className="text-lg font-semibold text-gray-900">{note ? 'Edit note' : 'New note'}</h2>
      <label className="block text-sm text-gray-600">
        Title
        <input
          type="text"
          value={title}
          placeholder="First line of the text if left empty"
          onChange={(e) => setTitle(e.target.value)}
          className="mt-1 w-full p-3 border border-gray-300 rounded-lg bg-white text-base text-gray-900"
        />
      </label>
      <label className="block text-sm text-gray-600">
        Text (Markdown)
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          className="mt-1 w-full h-[50vh] p-3 border border-gray-300 rounded-lg bg-white text-base text-gray-900"
        />
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => { if (!changed || confirm('Discard your changes?')) onCancel(); }}
          className="px-4 py-2 text-gray-600 hover:bg-gray-200 rounded-lg"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!title.trim() && !body.trim()}
          className="px-4 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600 disabled:opacity-50"
        >
          Save
        </button>
      </div>
    </form>
  );
}
