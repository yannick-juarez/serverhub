import { forwardRef, useCallback, useImperativeHandle, useRef, type KeyboardEvent, type ReactElement } from 'react';
import {
  LuBold, LuCode, LuHeading1, LuHeading2, LuHeading3, LuHighlighter, LuItalic, LuLink, LuList, LuListChecks, LuListOrdered,
  LuMinus, LuPin, LuPinOff, LuSquareCode, LuStrikethrough, LuTextQuote,
} from 'react-icons/lu';
import type { Note } from '../../api/notes';
import IconButton from '../../ui/IconButton';
import { ContextMenuButton, type ContextMenuItems } from '../../ui/ContextMenu';
import ScrollArea from '../../ui/ScrollArea';
import MarkdownView from './MarkdownView';
import {
  continueList, indentLines, insertBlock, insertLink, toggleInline, toggleLineFormat,
  type EditState, type InlineFormat, type LineFormat,
} from './editing';
import { toggleChecklistLine } from './markdown';
import { formatLongDate } from './model';

export type EditorMode = 'edit' | 'split' | 'preview';
export type NoteEditorHandle = { focus: () => void };

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? '⌘' : 'Ctrl+';

type Tool = { label: string; icon: ReactElement; shortcut?: string; apply: (state: EditState) => EditState };
const inline = (format: InlineFormat) => (state: EditState) => toggleInline(state, format);
const line = (format: LineFormat) => (state: EditState) => toggleLineFormat(state, format);
const TOOL_GROUPS: Tool[][] = [
  [
    { label: 'Title', icon: <LuHeading1 />, apply: line('h1') },
    { label: 'Heading', icon: <LuHeading2 />, apply: line('h2') },
    { label: 'Subheading', icon: <LuHeading3 />, apply: line('h3') },
  ],
  [
    { label: 'Bold', icon: <LuBold />, shortcut: `${mod}B`, apply: inline('bold') },
    { label: 'Italic', icon: <LuItalic />, shortcut: `${mod}I`, apply: inline('italic') },
    { label: 'Strikethrough', icon: <LuStrikethrough />, shortcut: `${mod}Shift+X`, apply: inline('strike') },
    { label: 'Highlight', icon: <LuHighlighter />, shortcut: `${mod}Shift+H`, apply: inline('highlight') },
    { label: 'Inline code', icon: <LuCode />, shortcut: `${mod}E`, apply: inline('code') },
  ],
  [
    { label: 'Bulleted list', icon: <LuList />, shortcut: `${mod}Shift+8`, apply: line('bullet') },
    { label: 'Numbered list', icon: <LuListOrdered />, shortcut: `${mod}Shift+7`, apply: line('number') },
    { label: 'Checklist', icon: <LuListChecks />, shortcut: `${mod}Shift+L`, apply: line('check') },
    { label: 'Quote', icon: <LuTextQuote />, apply: line('quote') },
  ],
  [
    { label: 'Code block', icon: <LuSquareCode />, apply: (state) => {
      const selected = state.value.slice(state.start, state.end);
      return insertBlock(state, `\`\`\`\n${selected}\n\`\`\``, 4 + selected.length);
    } },
    { label: 'Link', icon: <LuLink />, shortcut: `${mod}K`, apply: insertLink },
    { label: 'Divider', icon: <LuMinus />, apply: (state) => insertBlock({ ...state, start: state.end }, '---') },
  ],
];

/** Keyboard shortcuts of the toolbar, by `mod+[shift+]key`. */
const SHORTCUTS: Record<string, (state: EditState) => EditState> = {
  b: inline('bold'), i: inline('italic'), e: inline('code'), k: insertLink,
  'shift+x': inline('strike'), 'shift+h': inline('highlight'), 'shift+l': line('check'),
  'shift+8': line('bullet'), 'shift+*': line('bullet'), 'shift+7': line('number'), 'shift+&': line('number'),
};

/**
 * Applies an edit through the browser's own editing command, so Undo / Redo keep working, and falls back to
 * setting the value when the command is unavailable.
 */
function applyEdit(textarea: HTMLTextAreaElement, next: EditState, onChange: (value: string) => void): void {
  const current = textarea.value;
  let prefix = 0;
  while (prefix < current.length && prefix < next.value.length && current[prefix] === next.value[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < current.length - prefix && suffix < next.value.length - prefix
    && current[current.length - 1 - suffix] === next.value[next.value.length - 1 - suffix]) suffix += 1;
  const inserted = next.value.slice(prefix, next.value.length - suffix);
  textarea.focus();
  textarea.setSelectionRange(prefix, current.length - suffix);
  let applied = false;
  try {
    applied = inserted ? document.execCommand('insertText', false, inserted) : document.execCommand('delete');
  } catch { applied = false; }
  if (!applied || textarea.value !== next.value) onChange(next.value);
  textarea.setSelectionRange(next.start, next.end);
  // A fallback value is rendered on the next frame: restore the selection after it.
  requestAnimationFrame(() => { if (document.activeElement === textarea) textarea.setSelectionRange(next.start, next.end); });
}

const NoteEditor = forwardRef<NoteEditorHandle, {
  note: Note;
  body: string;
  mode: EditorMode;
  folderName?: string;
  readOnly?: boolean;
  menuItems: ContextMenuItems;
  onChange: (body: string) => void;
  onTogglePin: () => void;
}>(function NoteEditor({ note, body, mode, folderName, readOnly = false, menuItems, onChange, onTogglePin }, ref) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => ({ focus: () => textareaRef.current?.focus() }), []);

  const run = useCallback((apply: (state: EditState) => EditState) => {
    const textarea = textareaRef.current;
    if (!textarea || readOnly) return;
    applyEdit(textarea, apply({ value: textarea.value, start: textarea.selectionStart, end: textarea.selectionEnd }), onChange);
  }, [onChange, readOnly]);

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const textarea = event.currentTarget;
    const state = { value: textarea.value, start: textarea.selectionStart, end: textarea.selectionEnd };
    if (event.nativeEvent.isComposing) return;
    if ((event.metaKey || event.ctrlKey) && !event.altKey) {
      const action = SHORTCUTS[`${event.shiftKey ? 'shift+' : ''}${event.key.toLowerCase()}`];
      if (action) { event.preventDefault(); event.stopPropagation(); run(action); }
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
      const next = continueList(state);
      if (next) { event.preventDefault(); applyEdit(textarea, next, onChange); }
      return;
    }
    if (event.key === 'Tab' && !event.altKey) {
      const next = indentLines(state, event.shiftKey);
      if (next) { event.preventDefault(); applyEdit(textarea, next, onChange); }
      // Elsewhere Tab keeps moving the focus, so the editor is never a keyboard trap.
    }
  };

  const toggleChecklist = useCallback((lineIndex: number) => {
    if (readOnly) return;
    const textarea = textareaRef.current;
    const next = toggleChecklistLine(body, lineIndex);
    // In preview only, there is no textarea to keep the undo history in.
    if (textarea && mode !== 'preview') {
      const selection = { start: textarea.selectionStart, end: textarea.selectionEnd };
      applyEdit(textarea, { value: next, ...selection }, onChange);
      textarea.blur();
    } else onChange(next);
  }, [body, mode, onChange, readOnly]);

  const showEditor = mode !== 'preview';
  const showPreview = mode !== 'edit';
  const toolButton = 'border-transparent text-white/60 hover:border-white/10 hover:bg-white/5 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent';

  return <div className="flex h-full min-h-0 flex-col">
    <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-white/10 pb-1.5">
      <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-1">
        {TOOL_GROUPS.map((group, groupIndex) => <div key={groupIndex} className="flex items-center gap-0.5 border-r border-white/10 pr-1 last:border-r-0">
          {group.map((tool) => <IconButton key={tool.label} icon={tool.icon} aria-label={tool.label}
            title={tool.shortcut ? `${tool.label} (${tool.shortcut})` : tool.label}
            disabled={readOnly || !showEditor} className={toolButton} sizeClassName="h-7 w-7"
            // Keep the textarea's selection: a mouse press on the button must not take the focus.
            onMouseDown={(event: React.MouseEvent) => event.preventDefault()}
            onClick={() => run(tool.apply)} />)}
        </div>)}
      </div>
      <div className="ml-auto flex items-center gap-1">
        <IconButton icon={note.pinned ? <LuPinOff /> : <LuPin />} active={note.pinned} disabled={readOnly || note.access !== 'owner'}
          aria-label={note.pinned ? 'Unpin note' : 'Pin note'} title={note.pinned ? 'Unpin note' : 'Pin note'} aria-pressed={note.pinned}
          onClick={onTogglePin} sizeClassName="h-7 w-7"
          className={note.pinned ? 'border-yellow-400/30 bg-yellow-400/10 text-yellow-300' : toolButton} />
        <ContextMenuButton items={menuItems} label="Note actions" disabled={!menuItems.length} />
      </div>
    </div>
    <p className="shrink-0 py-2 text-center text-[11px] text-white/40">
      {formatLongDate(note.updatedAt)}{folderName ? ` · ${folderName}` : ''}
    </p>
    <div className={`grid min-h-0 flex-1 ${showEditor && showPreview ? 'grid-cols-1 grid-rows-2 lg:grid-cols-2 lg:grid-rows-1' : 'grid-cols-1'}`}>
      {showEditor && <textarea ref={textareaRef} value={body} readOnly={readOnly} spellCheck
        aria-label="Note text" aria-keyshortcuts="Control+B Control+I Control+K Meta+B Meta+I Meta+K"
        placeholder={'Start typing…\n\n# Title   **bold**   *italic*   - [ ] to-do   - list   > quote'}
        onChange={(event) => onChange(event.target.value)} onKeyDown={handleKeyDown}
        className={`min-h-0 w-full resize-none bg-transparent px-1 pb-8 text-sm leading-relaxed text-gray-100 placeholder:text-white/25 focus:outline-none ${showPreview ? 'border-b border-white/10 lg:border-b-0 lg:border-r lg:pr-4' : ''}`} />}
      {showPreview && <ScrollArea label="Note preview" className={`min-h-0 ${showEditor ? 'lg:pl-4' : ''}`} contentClassName="px-1 pb-8 pr-3">
        {body.trim()
          ? <MarkdownView source={body} onToggleChecklist={readOnly ? undefined : toggleChecklist} />
          : <p className="text-sm text-white/30">This note is empty.</p>}
      </ScrollArea>}
    </div>
  </div>;
});

export default NoteEditor;
