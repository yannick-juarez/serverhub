import type { Note, NoteKind } from '../../api/notes';
import { describeDiagram, diagramSearchText, parseDiagram } from './diagram/model';
import { describeDocument, documentSearchText, isEmptyDocument, parseDocument } from './document/model';
import { plainLine } from './markdown';

export const UNTITLED = 'New note';

/** What the note list shows: every note, the pinned ones, those of other people, or one folder. */
export type NoteScope = { kind: 'all' } | { kind: 'pinned' } | { kind: 'shared' } | { kind: 'folder'; id: string };

export const sameScope = (a: NoteScope, b: NoteScope): boolean =>
  a.kind === b.kind && (a.kind !== 'folder' || a.id === (b as { id: string }).id);

/** The first line with text is the title; the following ones make the preview. */
export function describeNote(body: string): { title: string; preview: string } {
  const lines = body.split('\n');
  let titleIndex = -1;
  let title = '';
  for (let index = 0; index < lines.length; index += 1) {
    title = plainLine(lines[index]);
    if (title) { titleIndex = index; break; }
  }
  if (titleIndex < 0) return { title: UNTITLED, preview: '' };
  const preview: string[] = [];
  for (let index = titleIndex + 1; index < lines.length && preview.join(' ').length < 140; index += 1) {
    const text = plainLine(lines[index]);
    if (text) preview.push(text);
  }
  return { title: title.slice(0, 200), preview: preview.join(' ').slice(0, 160) };
}

type Reading = { title: string; preview: string; search?: string };
/** What was read from the last bodies: the list describes every note on each keystroke, and documents are long. */
const readings = new Map<string, Reading>();
const MAX_READINGS = 1000;
function read(kind: NoteKind, body: string): Reading {
  const key = `${kind}:${body}`;
  let reading = readings.get(key);
  if (!reading) {
    reading = kind === 'document' ? describeDocument(parseDocument(body)) : kind === 'diagram' ? describeDiagram(parseDiagram(body)) : describeNote(body);
    if (readings.size >= MAX_READINGS) readings.delete(readings.keys().next().value!);
    readings.set(key, reading);
  }
  return reading;
}

/** Title and preview of any note: text notes from their first lines, documents and diagrams from their title and content. */
export function describeAnyNote(kind: NoteKind, body: string): { title: string; preview: string } {
  const { title, preview } = read(kind, body);
  return { title, preview };
}

/** Whether a note holds nothing worth keeping: no text, no title, no block. */
export function isEmptyNote(kind: NoteKind, body: string): boolean {
  if (kind === 'document') return isEmptyDocument(parseDocument(body));
  if (kind !== 'diagram') return !body.trim();
  const diagram = parseDiagram(body);
  return !diagram.nodes.length && !diagram.title.trim();
}

export function matchesNoteSearch(note: Note, query: string): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  // Diagrams and documents are searched by what they show, not by their JSON keys.
  const reading = read(note.kind, note.body);
  const text = reading.search ??= (note.kind === 'document' ? documentSearchText(parseDocument(note.body))
    : note.kind === 'diagram' ? diagramSearchText(parseDiagram(note.body)) : note.body).toLowerCase();
  return terms.every((term) => text.includes(term));
}

export type NoteGroup = { label: string; notes: Note[] };

const startOfDay = (date: Date): number => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
const DAY = 86_400_000;

/** Pinned notes first, then by last edit: Today, Yesterday, Previous 7 days, Previous 30 days, then by month. */
export function groupNotes(notes: Note[], now = new Date()): NoteGroup[] {
  const sorted = [...notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const groups: NoteGroup[] = [];
  const push = (label: string, note: Note) => {
    const last = groups[groups.length - 1];
    if (last?.label === label) last.notes.push(note);
    else groups.push({ label, notes: [note] });
  };
  const pinned = sorted.filter((note) => note.pinned);
  if (pinned.length) groups.push({ label: 'Pinned', notes: pinned });
  const today = startOfDay(now);
  for (const note of sorted) {
    if (note.pinned) continue;
    const date = new Date(note.updatedAt);
    const day = startOfDay(date);
    const label = day >= today ? 'Today'
      : day >= today - DAY ? 'Yesterday'
        : day >= today - 7 * DAY ? 'Previous 7 days'
          : day >= today - 30 * DAY ? 'Previous 30 days'
            : date.getFullYear() === now.getFullYear() ? date.toLocaleDateString('en', { month: 'long' })
              : String(date.getFullYear());
    push(label, note);
  }
  return groups;
}

/** Short date for the note list: the time today, the weekday this week, else the date. */
export function formatListDate(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const days = (startOfDay(now) - startOfDay(date)) / DAY;
  if (days < 1) return date.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' });
  if (days < 7) return date.toLocaleDateString('en', { weekday: 'long' });
  return date.toLocaleDateString('en', { day: 'numeric', month: 'short', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

export function formatLongDate(iso: string): string {
  return new Date(iso).toLocaleString('en', { dateStyle: 'long', timeStyle: 'short' });
}
