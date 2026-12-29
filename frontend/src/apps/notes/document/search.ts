import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

/** Find and replace: highlights every match and keeps track of the current one. */
export type SearchMatch = { from: number; to: number };
type SearchState = { query: string; index: number; matches: SearchMatch[]; decorations: DecorationSet };
const EMPTY: SearchState = { query: '', index: 0, matches: [], decorations: DecorationSet.empty };
export const searchKey = new PluginKey<SearchState>('documentSearch');

/** Matches inside each paragraph, ignoring case. Formatting does not cut a word: runs are joined first. */
export function findMatches(doc: ProseMirrorNode, query: string): SearchMatch[] {
  const needle = query.toLowerCase();
  const matches: SearchMatch[] = [];
  if (!needle) return matches;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // One placeholder character per inline object keeps offsets equal to positions.
    const text = node.textBetween(0, node.content.size, undefined, '\ufffc');
    // Some capitals change length in lower case (İ): compare as typed then.
    const haystack = text.toLowerCase().length === text.length ? text.toLowerCase() : text;
    for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + needle.length)) {
      matches.push({ from: pos + 1 + at, to: pos + 1 + at + needle.length });
    }
    return false;
  });
  return matches;
}

function build(doc: ProseMirrorNode, query: string, wanted: number): SearchState {
  if (!query) return EMPTY;
  const matches = findMatches(doc, query);
  const index = matches.length ? ((wanted % matches.length) + matches.length) % matches.length : 0;
  return { query, index, matches, decorations: DecorationSet.create(doc, matches.map(({ from, to }, item) =>
    Decoration.inline(from, to, { class: item === index ? 'doc-match doc-match--current' : 'doc-match' }))) };
}

export const SearchExtension = Extension.create({
  name: 'documentSearch',
  addProseMirrorPlugins: () => [new Plugin<SearchState>({
    key: searchKey,
    state: {
      init: () => EMPTY,
      apply: (transaction, value) => {
        const change = transaction.getMeta(searchKey) as { query: string; index: number } | undefined;
        if (change) return build(transaction.doc, change.query, change.index);
        return transaction.docChanged && value.query ? build(transaction.doc, value.query, value.index) : value;
      },
    },
    props: { decorations: (state) => searchKey.getState(state)?.decorations },
  })],
});
