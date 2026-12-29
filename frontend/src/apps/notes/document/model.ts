import { parseBlocks, type Block, type Inline, type ListItem } from '../markdown';

/**
 * A Notepad document: a title, a page setup and a rich content tree (the JSON of the TipTap editor).
 * This file knows nothing of the editor itself, so lists, searches and tests can read documents without loading it.
 */

export type ContentMark = { type: string; attrs?: Record<string, unknown> };
export type ContentNode = {
  type?: string; attrs?: Record<string, unknown>; content?: ContentNode[]; marks?: ContentMark[]; text?: string;
};

export type PageSize = 'a4' | 'a3' | 'a5' | 'letter' | 'legal';
export type PageOrientation = 'portrait' | 'landscape';
export type PageNumbers = 'none' | 'left' | 'center' | 'right';
/** Margins in millimetres. */
export type PageMargins = { top: number; right: number; bottom: number; left: number };
export type PageSetup = {
  size: PageSize;
  orientation: PageOrientation;
  margins: PageMargins;
  header: string;
  footer: string;
  pageNumbers: PageNumbers;
  /** No header, footer or page number on the first page, for a cover. */
  bareFirstPage: boolean;
};
export type NoteDocument = { version: 1; title: string; page: PageSetup; content: ContentNode };

/** Portrait sizes, in millimetres. */
export const PAGE_SIZES: Record<PageSize, { label: string; width: number; height: number }> = {
  a4: { label: 'A4', width: 210, height: 297 },
  a3: { label: 'A3', width: 297, height: 420 },
  a5: { label: 'A5', width: 148, height: 210 },
  letter: { label: 'US Letter', width: 215.9, height: 279.4 },
  legal: { label: 'US Legal', width: 215.9, height: 355.6 },
};
export const MARGIN_PRESETS = {
  normal: { label: 'Normal', margins: { top: 25, right: 25, bottom: 25, left: 25 } },
  narrow: { label: 'Narrow', margins: { top: 13, right: 13, bottom: 13, left: 13 } },
  wide: { label: 'Wide', margins: { top: 25, right: 50, bottom: 25, left: 50 } },
} satisfies Record<string, { label: string; margins: PageMargins }>;
export const MIN_MARGIN = 5;
export const MAX_MARGIN = 60;

export const defaultPageSetup = (): PageSetup => ({
  size: 'a4', orientation: 'portrait', margins: { ...MARGIN_PRESETS.normal.margins },
  header: '', footer: '', pageNumbers: 'center', bareFirstPage: false,
});
export const emptyContent = (): ContentNode => ({ type: 'doc', content: [{ type: 'paragraph' }] });
export const emptyDocument = (): NoteDocument => ({ version: 1, title: '', page: defaultPageSetup(), content: emptyContent() });

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? value as T : fallback;
const margin = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(MAX_MARGIN, Math.max(MIN_MARGIN, value)) : fallback;

function parsePage(input: unknown): PageSetup {
  const value = record(input);
  const base = defaultPageSetup();
  const margins = record(value.margins);
  return {
    size: oneOf(value.size, Object.keys(PAGE_SIZES) as PageSize[], base.size),
    orientation: oneOf(value.orientation, ['portrait', 'landscape'], base.orientation),
    margins: {
      top: margin(margins.top, base.margins.top), right: margin(margins.right, base.margins.right),
      bottom: margin(margins.bottom, base.margins.bottom), left: margin(margins.left, base.margins.left),
    },
    header: typeof value.header === 'string' ? value.header.slice(0, 200) : '',
    footer: typeof value.footer === 'string' ? value.footer.slice(0, 200) : '',
    pageNumbers: oneOf(value.pageNumbers, ['none', 'left', 'center', 'right'], base.pageNumbers),
    bareFirstPage: value.bareFirstPage === true,
  };
}

/** Reads a stored document; what is missing or unknown falls back to defaults. */
export function parseDocument(body: string): NoteDocument {
  if (!body.trim()) return emptyDocument();
  let raw: unknown;
  try { raw = JSON.parse(body); } catch { return emptyDocument(); }
  const value = record(raw);
  const content = record(value.content) as ContentNode;
  return {
    version: 1, title: typeof value.title === 'string' ? value.title : '', page: parsePage(value.page),
    content: content.type === 'doc' && Array.isArray(content.content) && content.content.length ? content : emptyContent(),
  };
}

export const serializeDocument = (document: NoteDocument): string => JSON.stringify(document);

// ── Page geometry (CSS pixels, 96 per inch) ──────────────────────────────────

export const MM = 96 / 25.4;
/** Space between two pages on screen. */
export const PAGE_GAP = 24;
export type PageMetrics = {
  width: number; height: number; gap: number;
  margins: PageMargins;
  contentWidth: number; contentHeight: number;
};
export function pageMetrics(page: PageSetup): PageMetrics {
  const size = PAGE_SIZES[page.size];
  const [width, height] = page.orientation === 'portrait' ? [size.width, size.height] : [size.height, size.width];
  const { top, right, bottom, left } = page.margins;
  return {
    width: width * MM, height: height * MM, gap: PAGE_GAP,
    margins: { top: top * MM, right: right * MM, bottom: bottom * MM, left: left * MM },
    contentWidth: (width - left - right) * MM, contentHeight: (height - top - bottom) * MM,
  };
}

// ── Plain text, for lists and searches ───────────────────────────────────────

const TEXT_BLOCKS = new Set(['paragraph', 'heading', 'codeBlock']);

/** The text of each paragraph, heading and code block, in reading order. */
export function textLines(node: ContentNode): string[] {
  if (TEXT_BLOCKS.has(node.type ?? '')) {
    return (node.content ?? []).map((child) => child.type === 'hardBreak' ? '\n' : child.text ?? '').join('').split('\n');
  }
  return (node.content ?? []).flatMap(textLines);
}

const hasObject = (node: ContentNode): boolean =>
  ['image', 'table', 'horizontalRule', 'pageBreak'].includes(node.type ?? '') || (node.content ?? []).some(hasObject);

export function describeDocument(document: NoteDocument): { title: string; preview: string } {
  const lines = textLines(document.content).map((line) => line.trim()).filter(Boolean);
  const title = document.title.trim() || lines[0] || 'New document';
  const rest = lines[0] === title ? lines.slice(1) : lines;
  return { title: title.slice(0, 200), preview: rest.slice(0, 12).join(' ').slice(0, 160) };
}
export const documentSearchText = (document: NoteDocument): string =>
  [document.title, document.page.header, document.page.footer, ...textLines(document.content)].join('\n');
export const isEmptyDocument = (document: NoteDocument): boolean =>
  !document.title.trim() && !hasObject(document.content) && !textLines(document.content).some((line) => line.trim());

/** A file name for exports: the title without the characters file systems refuse. */
export function documentFileName(title: string, extension: string): string {
  // eslint-disable-next-line no-control-regex
  const name = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 120);
  return `${name || 'Document'}.${extension}`;
}

// ── From Markdown ────────────────────────────────────────────────────────────

const MARKS = { strong: 'bold', em: 'italic', strike: 'strike', mark: 'highlight' } as const;

function inlineContent(nodes: Inline[], marks: ContentMark[] = []): ContentNode[] {
  return nodes.flatMap((node): ContentNode[] => {
    if (node.type === 'text' || node.type === 'code') {
      if (!node.text) return [];
      // Inline code excludes the other marks in the editor.
      const all = node.type === 'code' ? [{ type: 'code' }] : marks;
      return [{ type: 'text', text: node.text, ...(all.length ? { marks: all } : {}) }];
    }
    const mark: ContentMark = node.type === 'link' ? { type: 'link', attrs: { href: node.href } } : { type: MARKS[node.type] };
    return inlineContent(node.children, marks.some((item) => item.type === mark.type) ? marks : [...marks, mark]);
  });
}
function paragraph(lines: Inline[][]): ContentNode {
  const content = lines.flatMap((line, index) => [...(index ? [{ type: 'hardBreak' }] : []), ...inlineContent(line)]);
  return { type: 'paragraph', ...(content.length ? { content } : {}) };
}

/** Nested lists out of flat items with levels. A list holds either checklist items or plain ones. */
function listContent(items: ListItem[], ordered: boolean): ContentNode[] {
  const lists: ContentNode[] = [];
  let index = 0;
  while (index < items.length) {
    const { level, checked, number } = items[index];
    const isTask = checked !== undefined;
    const list: ContentNode = {
      type: isTask ? 'taskList' : ordered ? 'orderedList' : 'bulletList',
      ...(!isTask && ordered && number !== undefined && number !== 1 ? { attrs: { start: number } } : {}), content: [],
    };
    while (index < items.length && items[index].level <= level && (items[index].checked !== undefined) === isTask) {
      const item = items[index];
      index += 1;
      const children: ListItem[] = [];
      while (index < items.length && items[index].level > level) { children.push(items[index]); index += 1; }
      list.content!.push({
        type: isTask ? 'taskItem' : 'listItem', ...(isTask ? { attrs: { checked: item.checked } } : {}),
        content: [paragraph([item.content]), ...listContent(children, ordered)],
      });
    }
    lists.push(list);
  }
  return lists;
}

function blockContent(block: Block): ContentNode[] {
  switch (block.type) {
    case 'heading': {
      const content = inlineContent(block.content);
      return [{ type: 'heading', attrs: { level: Math.min(4, block.level) }, ...(content.length ? { content } : {}) }];
    }
    case 'paragraph': return [paragraph(block.lines)];
    case 'quote': return [{ type: 'blockquote', content: [paragraph(block.lines)] }];
    case 'divider': return [{ type: 'horizontalRule' }];
    case 'code': return [{ type: 'codeBlock', attrs: { language: block.language || null }, ...(block.text ? { content: [{ type: 'text', text: block.text }] } : {}) }];
    case 'list': return listContent(block.items, block.ordered);
  }
}

/** Turns a Markdown note into a document. Its first line, when it is a heading, also names the document. */
export function documentFromMarkdown(source: string): NoteDocument {
  const content = parseBlocks(source).flatMap(blockContent);
  const document = emptyDocument();
  if (content.length) document.content = { type: 'doc', content };
  document.title = (textLines(document.content).find((line) => line.trim()) ?? '').trim().slice(0, 120);
  return document;
}

/** Plain text, one paragraph per line. */
export function documentFromText(source: string): NoteDocument {
  const lines = source.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
  return { ...emptyDocument(), content: { type: 'doc', content: lines.map((text) => ({ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) })) } };
}
