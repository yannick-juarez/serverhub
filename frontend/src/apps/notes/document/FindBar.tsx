import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { LuChevronDown, LuChevronUp, LuX } from 'react-icons/lu';
import Button from '../../../ui/Button';
import IconButton from '../../../ui/IconButton';
import { searchKey } from './search';

const field = 'h-7 min-w-0 flex-1 rounded-md border border-white/10 bg-white/5 px-2 text-xs text-white placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-white/30';

/** Find and replace, above the pages. */
export default function FindBar({ editor, readOnly, focusRequest, onReveal, onClose }: {
  editor: Editor; readOnly: boolean;
  /** Changes each time the user asks for the search again: the field takes the focus back. */
  focusRequest: number;
  onReveal: (element: HTMLElement) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const { count, index } = useEditorState({ editor, selector: ({ editor: current }) => {
    const search = searchKey.getState(current.state);
    return { count: search?.matches.length ?? 0, index: search?.index ?? 0 };
  } });

  const search = (text: string, position: number) => {
    editor.view.dispatch(editor.state.tr.setMeta(searchKey, { query: text, index: position }));
    requestAnimationFrame(() => {
      const match = editor.isDestroyed ? null : editor.view.dom.querySelector<HTMLElement>('.doc-match--current');
      if (match) onReveal(match);
    });
  };
  useEffect(() => { inputRef.current?.focus(); inputRef.current?.select(); }, [focusRequest]);
  useEffect(() => () => {
    if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(searchKey, { query: '', index: 0 }));
  }, [editor]);

  const replace = (all: boolean) => {
    const state = searchKey.getState(editor.state);
    if (!state?.matches.length) return;
    const { tr } = editor.state;
    const targets = all ? [...state.matches].reverse() : [state.matches[state.index]];
    // From the end, so earlier positions stay right; the text keeps the formatting it replaces.
    for (const { from, to } of targets) { if (replacement) tr.insertText(replacement, from, to); else tr.delete(from, to); }
    editor.view.dispatch(tr);
    // Not the text just written: replacing "a" with "aa" must move on.
    const next = all ? 0 : searchKey.getState(editor.state)?.matches.findIndex((match) => match.from >= targets[0].from + replacement.length) ?? 0;
    search(query, Math.max(0, next));
  };

  return <div role="search" aria-label="Find in document" className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-white/10 py-1.5"
    onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); editor.commands.focus(); } }}>
    <input ref={inputRef} className={`${field} max-w-64`} aria-label="Find" placeholder="Find" value={query}
      onChange={(event) => { setQuery(event.target.value); search(event.target.value, 0); }}
      onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); search(query, index + (event.shiftKey ? -1 : 1)); } }} />
    <span aria-live="polite" className="w-16 shrink-0 text-center text-[11px] tabular-nums text-gray-400">{query ? count ? `${index + 1} of ${count}` : 'None' : ''}</span>
    <IconButton icon={<LuChevronUp />} aria-label="Previous match" title="Previous (Shift+Enter)" disabled={!count} sizeClassName="h-7 w-7" className="border-transparent text-gray-300 hover:bg-white/10 disabled:opacity-30" onClick={() => search(query, index - 1)} />
    <IconButton icon={<LuChevronDown />} aria-label="Next match" title="Next (Enter)" disabled={!count} sizeClassName="h-7 w-7" className="border-transparent text-gray-300 hover:bg-white/10 disabled:opacity-30" onClick={() => search(query, index + 1)} />
    {!readOnly && <>
      <input className={`${field} max-w-64`} aria-label="Replace with" placeholder="Replace with" value={replacement} onChange={(event) => setReplacement(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); replace(false); } }} />
      <Button size="sm" variant="secondary" disabled={!count} onClick={() => replace(false)}>Replace</Button>
      <Button size="sm" variant="secondary" disabled={!count} onClick={() => replace(true)}>Replace all</Button>
    </>}
    <IconButton icon={<LuX />} aria-label="Close search" sizeClassName="h-7 w-7" className="ml-auto border-transparent text-gray-300 hover:bg-white/10" onClick={onClose} />
  </div>;
}
