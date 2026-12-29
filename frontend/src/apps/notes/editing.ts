import { matchListLine } from './markdown';

/** Text and selection of the editor; every helper returns the next state without touching the DOM. */
export type EditState = { value: string; start: number; end: number };
export type InlineFormat = 'bold' | 'italic' | 'strike' | 'code' | 'highlight';
export type LineFormat = 'h1' | 'h2' | 'h3' | 'bullet' | 'number' | 'check' | 'quote';

const MARKERS: Record<InlineFormat, string> = { bold: '**', italic: '*', strike: '~~', code: '`', highlight: '==' };

/** Wraps the selection in a marker, or unwraps it when it already is (markers inside or around the selection). */
export function toggleInline({ value, start, end }: EditState, format: InlineFormat): EditState {
  const marker = MARKERS[format];
  const size = marker.length;
  const selected = value.slice(start, end);
  // `**bold**` selected with its markers.
  if (selected.length >= size * 2 && selected.startsWith(marker) && selected.endsWith(marker)
    && !(format === 'italic' && selected.startsWith('**') && !selected.startsWith('***'))) {
    const inner = selected.slice(size, -size);
    return { value: value.slice(0, start) + inner + value.slice(end), start, end: start + inner.length };
  }
  // Markers just around the selection.
  if (value.slice(start - size, start) === marker && value.slice(end, end + size) === marker
    && !(format === 'italic' && value[start - 2] === '*' && value[end + 1] === '*' && value[start - 3] !== '*')) {
    return { value: value.slice(0, start - size) + selected + value.slice(end + size), start: start - size, end: end - size };
  }
  // Keep the spaces of a word selected by double click outside the markers.
  const leading = /^\s*/.exec(selected)![0].length;
  const trailing = /\s*$/.exec(selected)![0].length;
  const innerStart = start + leading;
  const innerEnd = Math.max(innerStart, end - trailing);
  const inner = value.slice(innerStart, innerEnd);
  const next = value.slice(0, innerStart) + marker + inner + marker + value.slice(innerEnd);
  return { value: next, start: innerStart + size, end: innerEnd + size };
}

/** Start and end offsets of the lines the selection touches. */
function lineRange(value: string, start: number, end: number): { from: number; to: number } {
  const from = value.lastIndexOf('\n', start - 1) + 1;
  // A selection ending at the start of a line does not include that line.
  const effectiveEnd = end > start && value[end - 1] === '\n' ? end - 1 : end;
  const newline = value.indexOf('\n', effectiveEnd);
  return { from, to: newline < 0 ? value.length : newline };
}

const BLOCK_PREFIX = /^(\s*)(?:#{1,6}\s+|>\s?|(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?)?/;

function prefixFor(format: LineFormat, number: number): string {
  switch (format) {
    case 'h1': return '# ';
    case 'h2': return '## ';
    case 'h3': return '### ';
    case 'bullet': return '- ';
    case 'number': return `${number}. `;
    case 'check': return '- [ ] ';
    case 'quote': return '> ';
  }
}

function hasFormat(line: string, format: LineFormat): boolean {
  const list = matchListLine(line);
  switch (format) {
    case 'h1': return /^#\s/.test(line);
    case 'h2': return /^##\s/.test(line);
    case 'h3': return /^###\s/.test(line);
    case 'quote': return /^>/.test(line);
    case 'check': return !!list && list.checked !== undefined;
    case 'bullet': return !!list && list.checked === undefined && /[-*+]/.test(list.marker);
    case 'number': return !!list && list.checked === undefined && /\d/.test(list.marker);
  }
}

/**
 * Gives every selected line the block format, replacing any other one; when all of them already have it,
 * removes it instead. Numbered lines are numbered from 1.
 */
export function toggleLineFormat({ value, start, end }: EditState, format: LineFormat): EditState {
  const { from, to } = lineRange(value, start, end);
  const lines = value.slice(from, to).split('\n');
  const content = lines.filter((line) => line.trim());
  const remove = content.length > 0 && content.every((line) => hasFormat(line, format));
  let number = 0;
  const next = lines.map((line) => {
    if (!line.trim() && lines.length > 1) return line;
    const match = BLOCK_PREFIX.exec(line)!;
    // Headings and quotes start at the margin; list items keep their indentation.
    const indent = format.startsWith('h') || format === 'quote' ? '' : match[1];
    const rest = line.slice(match[0].length);
    if (remove) return match[1] + rest;
    number += 1;
    return indent + prefixFor(format, number) + rest;
  }).join('\n');
  const result = value.slice(0, from) + next + value.slice(to);
  // A single caret moves with its line's prefix; a selection covers the changed lines.
  if (start === end && lines.length === 1) {
    const caret = Math.max(from, start + next.length - (to - from));
    return { value: result, start: caret, end: caret };
  }
  return { value: result, start: from, end: from + next.length };
}

/** Replaces the selection with `text`, putting the caret at `caretOffset` within it (default: at its end). */
export function insertText({ value, start, end }: EditState, text: string, caretOffset = text.length, selectLength = 0): EditState {
  const caret = start + caretOffset;
  return { value: value.slice(0, start) + text + value.slice(end), start: caret, end: caret + selectLength };
}

/** A block on its own lines: a blank line is added before and after it when needed. */
export function insertBlock(state: EditState, block: string, caretOffset = block.length): EditState {
  const { value, start, end } = state;
  const before = value.slice(0, start);
  const after = value.slice(end);
  const lead = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const trail = !after ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  return insertText(state, lead + block + trail, lead.length + caretOffset);
}

export function insertLink(state: EditState): EditState {
  const label = state.value.slice(state.start, state.end);
  if (/^https?:\/\/\S+$/.test(label)) return insertText(state, `[](${label})`, 1);
  const text = `[${label || 'link'}](https://)`;
  // Select the URL placeholder so it can be typed over.
  return insertText(state, text, text.length - 'https://)'.length, 'https://'.length);
}

/**
 * Enter on a list line continues the list (next number, unchecked box); on an empty item it ends the list.
 * Returns null when the caret line is not a list item, to let the browser insert a plain newline.
 */
export function continueList({ value, start, end }: EditState): EditState | null {
  if (start !== end) return null;
  const from = value.lastIndexOf('\n', start - 1) + 1;
  const newline = value.indexOf('\n', start);
  const lineEnd = newline < 0 ? value.length : newline;
  const line = value.slice(from, lineEnd);
  const item = matchListLine(line);
  if (item) {
    const prefixLength = line.length - item.content.length;
    if (start - from < prefixLength) return null;
    if (!item.content.trim()) {
      // Empty item: drop its marker (outdent first when nested).
      const replacement = item.indent ? item.indent.slice(2) + line.slice(item.indent.length) : '';
      const next = value.slice(0, from) + replacement + value.slice(lineEnd);
      const caret = from + replacement.length;
      return { value: next, start: caret, end: caret };
    }
    const number = Number.parseInt(item.marker, 10);
    const marker = Number.isNaN(number) ? item.marker : `${number + 1}${item.marker.slice(-1)}`;
    const prefix = `${item.indent}${marker} ${item.checked !== undefined ? '[ ] ' : ''}`;
    return insertText({ value, start, end }, `\n${prefix}`);
  }
  const quote = /^>\s?/.exec(line);
  if (quote) {
    if (!line.slice(quote[0].length).trim()) {
      const next = value.slice(0, from) + value.slice(lineEnd);
      return { value: next, start: from, end: from };
    }
    return insertText({ value, start, end }, '\n> ');
  }
  return null;
}

/** Tab / Shift+Tab on list lines: indent or outdent them by one level. Returns null elsewhere. */
export function indentLines({ value, start, end }: EditState, outdent: boolean): EditState | null {
  const { from, to } = lineRange(value, start, end);
  const lines = value.slice(from, to).split('\n');
  if (!lines.every((line) => !line.trim() || matchListLine(line))) return null;
  let firstShift = 0;
  let total = 0;
  const next = lines.map((line, index) => {
    if (!line.trim()) return line;
    const shift = outdent ? -Math.min(2, /^ */.exec(line)![0].length) : 2;
    if (index === 0) firstShift = shift;
    total += shift;
    return shift >= 0 ? ' '.repeat(shift) + line : line.slice(-shift);
  }).join('\n');
  const result = value.slice(0, from) + next + value.slice(to);
  if (start === end) {
    const caret = Math.max(from, start + firstShift);
    return { value: result, start: caret, end: caret };
  }
  return { value: result, start: Math.max(from, start + firstShift), end: end + total };
}
