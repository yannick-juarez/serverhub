import { Extension, Node, mergeAttributes, type Extensions } from '@tiptap/core';
import Highlight from '@tiptap/extension-highlight';
import { Image } from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import { TableKit } from '@tiptap/extension-table';
import TextAlign from '@tiptap/extension-text-align';
import { Color, FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style';
import { Placeholder } from '@tiptap/extensions';
import StarterKit from '@tiptap/starter-kit';
import { matchFont } from './fonts';

export type ParagraphVariant = 'title' | 'subtitle';
export const MAX_INDENT = 8;

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    paragraphFormat: {
      setLineSpacing: (value: number | null) => ReturnType;
      changeIndent: (step: 1 | -1) => ReturnType;
      setVariant: (variant: ParagraphVariant | null) => ReturnType;
    };
    pageBreak: { insertPageBreak: () => ReturnType };
  }
}

/** Line spacing, left indent and the Title / Subtitle styles, on whole paragraphs as in a word processor. */
const ParagraphFormat = Extension.create({
  name: 'paragraphFormat',
  addGlobalAttributes() {
    return [
      { types: ['paragraph', 'heading'], attributes: {
        lineSpacing: {
          default: null,
          parseHTML: (element) => { const value = Number(element.style.lineHeight); return value >= 0.8 && value <= 4 ? value : null; },
          renderHTML: ({ lineSpacing }) => lineSpacing ? { style: `line-height: ${Number(lineSpacing)}` } : {},
        },
        indent: {
          default: 0,
          parseHTML: (element) => Math.min(MAX_INDENT, Math.max(0, Number(element.dataset.indent) || 0)),
          renderHTML: ({ indent }) => indent ? { 'data-indent': indent, style: `margin-left: ${Number(indent) * 36}pt` } : {},
        },
      } },
      { types: ['paragraph'], attributes: {
        variant: {
          default: null,
          parseHTML: (element) => ['title', 'subtitle'].includes(element.dataset.variant ?? '') ? element.dataset.variant
            : element.classList.contains('doc-title') ? 'title' : element.classList.contains('doc-subtitle') ? 'subtitle' : null,
          renderHTML: ({ variant }) => variant ? { 'data-variant': variant } : {},
        },
      } },
    ];
  },
  addCommands() {
    return {
      setLineSpacing: (value) => ({ commands }) =>
        ['paragraph', 'heading'].map((type) => commands.updateAttributes(type, { lineSpacing: value })).some(Boolean),
      setVariant: (variant) => ({ chain }) => chain().setParagraph().updateAttributes('paragraph', { variant }).run(),
      changeIndent: (step) => ({ state, tr, dispatch }) => {
        let changed = false;
        state.doc.nodesBetween(state.selection.from, state.selection.to, (node, pos) => {
          if (node.type.name !== 'paragraph' && node.type.name !== 'heading') return;
          const indent = Math.min(MAX_INDENT, Math.max(0, (Number(node.attrs.indent) || 0) + step));
          if (indent === node.attrs.indent) return;
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent });
          changed = true;
        });
        if (changed && dispatch) dispatch(tr);
        return changed;
      },
    };
  },
  addKeyboardShortcuts() {
    const inList = () => this.editor.isActive('listItem') || this.editor.isActive('taskItem');
    return {
      // Lists and tables have their own Tab. Escape leaves the page, so the keyboard is never trapped in it.
      Tab: () => {
        if (inList() || this.editor.isActive('table')) return false;
        if (this.editor.isActive('codeBlock')) return this.editor.commands.insertContent('  ');
        this.editor.commands.changeIndent(1);
        return true;
      },
      'Shift-Tab': () => {
        if (inList() || this.editor.isActive('table')) return false;
        this.editor.commands.changeIndent(-1);
        return true;
      },
      Backspace: () => {
        const { selection } = this.editor.state;
        if (!selection.empty || selection.$from.parentOffset > 0 || !selection.$from.parent.attrs.indent) return false;
        return this.editor.commands.changeIndent(-1);
      },
      Escape: () => this.editor.commands.blur(),
    };
  },
});

const PageBreak = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  selectable: true,
  priority: 200,
  parseHTML: () => [{ tag: 'div[data-page-break]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-page-break': '' })],
  addCommands() {
    return {
      insertPageBreak: () => ({ chain }) => chain().insertContent([{ type: 'pageBreak' }, { type: 'paragraph' }]).scrollIntoView().run(),
    };
  },
  addKeyboardShortcuts() {
    return { 'Mod-Enter': () => this.editor.commands.insertPageBreak() };
  },
});

/** Pictures live inside the document as data URLs: nothing is fetched from another site when it is opened. */
const DocumentImage = Image.extend({
  addAttributes() {
    return {
      src: { default: null },
      alt: { default: null },
      /** Percentage of the text width; null keeps the natural size, within the page. */
      width: {
        default: null,
        parseHTML: (element: HTMLElement) => { const value = Number(element.dataset.width); return value >= 5 && value <= 100 ? value : null; },
        renderHTML: ({ width }: Record<string, unknown>) => width ? { 'data-width': width, style: `width: ${Number(width)}%` } : {},
      },
      align: {
        default: 'left',
        parseHTML: (element: HTMLElement) => ['center', 'right'].includes(element.dataset.align ?? '') ? element.dataset.align : 'left',
        renderHTML: ({ align }: Record<string, unknown>) => ({ 'data-align': align }),
      },
    };
  },
  parseHTML: () => [{ tag: 'img[src^="data:image/"]' }],
  addInputRules: () => [],
}).configure({ inline: false, allowBase64: true });

export function documentExtensions(placeholder = ''): Extensions {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4] },
      link: { openOnClick: false, autolink: true, defaultProtocol: 'https', protocols: ['mailto'], HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' } },
      dropcursor: { color: '#ca8a04', width: 2 },
    }),
    TextStyle, Color,
    FontSize.extend({
      addGlobalAttributes: () => [{ types: ['textStyle'], attributes: { fontSize: {
        default: null,
        // Points everywhere, as in Word; pasted pixels are converted.
        parseHTML: (element: HTMLElement) => {
          const match = /^([\d.]+)(pt|px)$/.exec(element.style.fontSize);
          if (!match) return null;
          const points = Number(match[1]) * (match[2] === 'px' ? 0.75 : 1);
          return points >= 4 && points <= 200 ? `${Math.round(points * 2) / 2}pt` : null;
        },
        renderHTML: ({ fontSize }: Record<string, unknown>) => fontSize ? { style: `font-size: ${String(fontSize)}` } : {},
      } } }],
    }),
    FontFamily.extend({
      addGlobalAttributes: () => [{ types: ['textStyle'], attributes: { fontFamily: {
        default: null,
        // Only the bundled fonts: any other would change from one device to the next.
        parseHTML: (element: HTMLElement) => matchFont(element.style.fontFamily),
        renderHTML: ({ fontFamily }: Record<string, unknown>) => fontFamily ? { style: `font-family: ${String(fontFamily)}` } : {},
      } } }],
    }),
    Highlight.configure({ multicolor: true }), Subscript, Superscript,
    TextAlign.configure({ types: ['paragraph', 'heading'], alignments: ['left', 'center', 'right', 'justify'] }),
    TaskList, TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: true, cellMinWidth: 40 } }),
    DocumentImage, PageBreak, ParagraphFormat,
    Placeholder.configure({ placeholder }),
  ];
}
