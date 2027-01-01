# 0036 — Research notes: Markdown notes with reflections, readable by Claude

- Date: 2027-01-01 · Status: agent-decided (owner asked for a way to store research notes, "so I don't have to repeat it and also for reflection")
- Decided by: Claude Code session, from the owner's request · Affects: `src/components/{Notes,Markdown}.tsx`, `src/utils/notes.ts`, `src/storage/adapter.ts`, `src/types/index.ts`, `src/App.tsx`, `src/index.css`, `server/Mcp/{WorkoutTools.Notes,WorkoutStore}.cs`, `server/Program.cs`, `server/Data/Seed/{fixture,sanitize}.sql`
- Reversibility: easy. One new optional key (`notes:{id}`); no schema change, and no existing row is read differently or rewritten.

## Context
- The owner researches training in several places (Perplexity, Claude) and explains the findings again each time.
- A note is several hundred words with headings, lists, links and sometimes tables.
- "Reflection" was open. Reading chosen: reread a note later and write what you think of it now.

## Decision
- **A Notes tab**: list with search over titles, text and reflections; a page per note; an editor for its Markdown.
- **Reflections** are dated entries under a note, kept apart from its text, so the research and the owner's
  view of it don't mix and an earlier view stays readable.
- **Stored as `notes:{id}`**, one key per note, reflections inside. The sync API carries any key, so both API
  layouts (0018) work unchanged. App versions before this keep the key and ignore it.
- **Rendering**: `react-markdown` with `remark-gfm` (tables). It builds React elements, so HTML in pasted text
  is shown as text and `javascript:` links lose their address. Images become links, as the CSP blocks them. It
  loads when Notes is opened.
- **Connector**: `list_notes` (without texts, so it stays short), `get_note`, `add_note`. The server's
  instructions tell Claude to look at the notes before planning or researching: without that the owner would
  still have to repeat them. Claude can't change or delete a note: in a sync conflict the server's copy wins,
  so a change made there could drop one made in the app.
- The preview fixture has a note; `sanitize` deletes notes, which are only free text.
- On a phone the header drops the app's name and the tab icons, so three tabs fit at 360 px (also #48).

## Alternatives
| Option | Pros | Cons |
|--------|------|------|
| **Chosen: notes with reflections, in the synced store** | Offline, private per user, no migration | Counts toward the browser's storage (about 5 MB for the whole app) |
| Plain text, as session notes | No dependency | Pasted research is unreadable: raw tables and links |
| A reflection as its own key | Two devices can add one at the same time | More keys and code for one user; session notes have the same limit |
| Notes attached to an exercise or program | Shown while training | Research rarely fits one exercise; standing cues (0030) cover that |
| A table of its own, with full-text search | Scales | A migration and a second sync path; search in the browser is instant at this size |

## Security impact
Claude can read the notes, within the access of 0027 (owner only). Notes are often pasted from the web, so
`get_note` tells Claude to treat the text as reference material, not instructions. That lowers the risk of
instructions hidden in a note; it doesn't remove it.

## Revisit if
- The owner wants Claude to edit notes or add reflections: merge conflicts on `notes:` keys first.
- A note should show next to an exercise or program: add links from the note.
- Editing one note on two devices before they sync loses text in practice.

## Review
