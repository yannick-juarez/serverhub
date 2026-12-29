/**
 * A small Markdown dialect for notes, parsed into plain data so it renders as React elements (never raw HTML).
 *
 * Blocks: `#`–`######` headings, `-`/`*`/`+` bullets, `1.` numbered items, `- [ ]`/`- [x]` checklist items
 * (indented by two spaces per level), `>` quotes, ``` fenced code, `---` dividers and paragraphs.
 * Inline: `**bold**`, `*italic*`/`_italic_`, `~~strike~~`, `==highlight==`, `` `code` ``, `[label](url)` and bare URLs.
 */

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'link'; href: string; children: Inline[] }
  | { type: 'strong' | 'em' | 'strike' | 'mark'; children: Inline[] };

export type ListItem = { line: number; level: number; checked?: boolean; number?: number; content: Inline[] };
export type Block =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; content: Inline[] }
  | { type: 'paragraph'; lines: Inline[][] }
  | { type: 'list'; ordered: boolean; items: ListItem[] }
  | { type: 'quote'; lines: Inline[][] }
  | { type: 'code'; language: string; text: string }
  | { type: 'divider' };

const HEADING = /^(#{1,6})\s+(.*)$/;
const LIST = /^(\s*)([-*+]|\d{1,9}[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
const EMPTY_LIST = /^(\s*)([-*+]|\d{1,9}[.)])(?:\s+\[([ xX])\])?\s*$/;
const QUOTE = /^>\s?(.*)$/;
const FENCE = /^\s*```\s*([\w+-]*)\s*$/;
const DIVIDER = /^\s*([-*_])(?:\s*\1){2,}\s*$/;

/** Width of leading whitespace, tabs counting as two spaces, in list levels. */
const levelOf = (indent: string): number => Math.floor(indent.replace(/\t/g, '  ').length / 2);

export function matchListLine(line: string): { indent: string; marker: string; checked?: boolean; content: string } | null {
  const match = LIST.exec(line) ?? EMPTY_LIST.exec(line);
  if (!match) return null;
  return { indent: match[1], marker: match[2], ...(match[3] !== undefined ? { checked: match[3] !== ' ' } : {}), content: match[4] ?? '' };
}

export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index += 1; continue; }

    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !FENCE.test(lines[index])) { body.push(lines[index]); index += 1; }
      index += 1; // closing fence (or end of note)
      blocks.push({ type: 'code', language: fence[1], text: body.join('\n') });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length as 1, content: parseInline(heading[2].replace(/\s+#+\s*$/, '')) });
      index += 1;
      continue;
    }
    if (DIVIDER.test(line)) {
      blocks.push({ type: 'divider' });
      index += 1;
      continue;
    }
    const first = matchListLine(line);
    if (first) {
      const ordered = /\d/.test(first.marker);
      const items: ListItem[] = [];
      while (index < lines.length) {
        const item = matchListLine(lines[index]);
        if (!item || /\d/.test(item.marker) !== ordered) break;
        items.push({
          line: index, level: levelOf(item.indent), content: parseInline(item.content),
          ...(item.checked !== undefined ? { checked: item.checked } : {}),
          ...(ordered ? { number: Number.parseInt(item.marker, 10) } : {}),
        });
        index += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }
    if (QUOTE.test(line)) {
      const quoted: Inline[][] = [];
      while (index < lines.length && QUOTE.test(lines[index])) { quoted.push(parseInline(QUOTE.exec(lines[index])![1])); index += 1; }
      blocks.push({ type: 'quote', lines: quoted });
      continue;
    }
    // A paragraph keeps its line breaks, as typed, until a blank line or another kind of block.
    const paragraph: Inline[][] = [];
    while (index < lines.length && lines[index].trim() && !FENCE.test(lines[index]) && !HEADING.test(lines[index])
      && !matchListLine(lines[index]) && !QUOTE.test(lines[index]) && !DIVIDER.test(lines[index])) {
      paragraph.push(parseInline(lines[index]));
      index += 1;
    }
    blocks.push({ type: 'paragraph', lines: paragraph });
  }
  return blocks;
}

const SAFE_URL = /^(https?:\/\/|mailto:)/i;
const DELIMITERS: Array<{ open: string; type: 'strong' | 'em' | 'strike' | 'mark' }> = [
  { open: '**', type: 'strong' }, { open: '__', type: 'strong' }, { open: '~~', type: 'strike' },
  { open: '==', type: 'mark' }, { open: '*', type: 'em' }, { open: '_', type: 'em' },
];

export function parseInline(text: string): Inline[] {
  const result: Inline[] = [];
  let buffer = '';
  const flush = () => { if (buffer) { result.push({ type: 'text', text: buffer }); buffer = ''; } };
  let index = 0;
  while (index < text.length) {
    const rest = text.slice(index);
    // Backslash escapes a marker character.
    if (rest[0] === '\\' && rest.length > 1 && /[\\`*_~=[\]()#>+-]/.test(rest[1])) { buffer += rest[1]; index += 2; continue; }
    if (rest[0] === '`') {
      const end = text.indexOf('`', index + 1);
      if (end > index + 1) { flush(); result.push({ type: 'code', text: text.slice(index + 1, end) }); index = end + 1; continue; }
    }
    if (rest[0] === '[') {
      const link = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(rest);
      if (link && SAFE_URL.test(link[2])) {
        flush(); result.push({ type: 'link', href: link[2], children: parseInline(link[1]) }); index += link[0].length; continue;
      }
    }
    const url = /^(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/.exec(rest);
    if (url && (index === 0 || /[\s(]/.test(text[index - 1]))) {
      flush(); result.push({ type: 'link', href: url[1], children: [{ type: 'text', text: url[1] }] }); index += url[1].length; continue;
    }
    const delimiter = DELIMITERS.find(({ open }) => rest.startsWith(open));
    if (delimiter) {
      const { open, type } = delimiter;
      // Intraword underscores (snake_case) stay text; the content may not start or end with a space.
      const wordBefore = index > 0 && /\w/.test(text[index - 1]);
      const close = findClosing(text, index + open.length, open);
      if (close > index + open.length && !(open.startsWith('_') && wordBefore)
        && !/\s/.test(text[index + open.length]) && !/\s/.test(text[close - 1])
        && !(open.startsWith('_') && /\w/.test(text[close + open.length] ?? ''))) {
        flush();
        result.push({ type, children: parseInline(text.slice(index + open.length, close)) });
        index = close + open.length;
        continue;
      }
      buffer += open;
      index += open.length;
      continue;
    }
    buffer += rest[0];
    index += 1;
  }
  flush();
  return result;
}

/** Next `marker` after `from`, skipping inline code and, for `*`, the `**` pairs inside an emphasis. */
function findClosing(text: string, from: number, marker: string): number {
  let index = from;
  while (index < text.length) {
    if (text[index] === '\\') { index += 2; continue; }
    if (text[index] === '`') {
      const end = text.indexOf('`', index + 1);
      if (end > 0) { index = end + 1; continue; }
    }
    if (text.startsWith(marker, index)) {
      if (marker.length === 1 && text[index + 1] === marker) {
        // A doubled marker inside a single one opens a nested strong span: skip to its end.
        const inner = text.indexOf(marker + marker, index + 2);
        if (inner > 0) { index = inner + 2; continue; }
      }
      return index;
    }
    index += 1;
  }
  return -1;
}

/** Plain text of inline content, for titles, previews and search. */
export function inlineText(nodes: Inline[]): string {
  return nodes.map((node) => 'children' in node ? inlineText(node.children) : node.text).join('');
}

/** A line stripped of its block marker and inline formatting. */
export function plainLine(line: string): string {
  const heading = HEADING.exec(line);
  const list = heading ? null : matchListLine(line);
  const quote = heading || list ? null : QUOTE.exec(line);
  const content = heading?.[2] ?? list?.content ?? quote?.[1] ?? line;
  if (FENCE.test(content) || DIVIDER.test(content)) return '';
  return inlineText(parseInline(content)).trim();
}

/** Turns the checklist item on `line` on or off; other lines are left exactly as typed. */
export function toggleChecklistLine(source: string, line: number): string {
  const lines = source.split('\n');
  const target = lines[line];
  if (target === undefined) return source;
  lines[line] = target.replace(/^(\s*(?:[-*+]|\d{1,9}[.)])\s+\[)([ xX])(\])/, (_all, before: string, mark: string, after: string) =>
    `${before}${mark === ' ' ? 'x' : ' '}${after}`);
  return lines.join('\n');
}
