import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, Footer, Header, HeadingLevel, ImageRun, LevelFormat, Packer, PageBreak, PageNumber,
  PageOrientation, Paragraph, ShadingType, Tab, Table, TableCell, TableRow, TabStopType, TextRun, WidthType,
  type IParagraphOptions, type IRunOptions, type ParagraphChild,
} from 'docx';
import { bytesFromDataUrl, loadImage } from './files';
import { DEFAULT_FONT, DEFAULT_SIZE, MONO_FONT, wordFont } from './fonts';
import { PAGE_SIZES, pageMetrics, type ContentNode, type NoteDocument } from './model';

/** Writes a document as a Word file (.docx): real styles, lists, tables, pictures, header, footer and page setup. */

const TWIPS_PER_MM = 1440 / 25.4;
const twips = (mm: number): number => Math.round(mm * TWIPS_PER_MM);
const PIXEL_TWIPS = 15;
const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4];
const ALIGNMENTS = { left: AlignmentType.LEFT, center: AlignmentType.CENTER, right: AlignmentType.RIGHT, justify: AlignmentType.JUSTIFIED } as const;
const BULLETS = 'bullets';
const MONO = wordFont(MONO_FONT);

/** `#rrggbb` or `rgb()` as Word's `RRGGBB`. */
function hex(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const long = /^#([\da-f]{6})/i.exec(value);
  if (long) return long[1].toUpperCase();
  const short = /^#([\da-f])([\da-f])([\da-f])$/i.exec(value);
  if (short) return short.slice(1).map((digit) => digit + digit).join('').toUpperCase();
  const parts = /^rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/.exec(value);
  return parts ? parts.slice(1, 4).map((part) => Number(part).toString(16).padStart(2, '0')).join('').toUpperCase() : undefined;
}

type RunStyle = { -readonly [Key in keyof IRunOptions]: IRunOptions[Key] };
function runStyle(node: ContentNode, base: RunStyle): RunStyle {
  const style: RunStyle = { ...base };
  for (const { type, attrs = {} } of node.marks ?? []) {
    if (type === 'bold') style.bold = true;
    else if (type === 'italic') style.italics = true;
    else if (type === 'underline') style.underline = {};
    else if (type === 'strike') style.strike = true;
    else if (type === 'subscript') style.subScript = true;
    else if (type === 'superscript') style.superScript = true;
    else if (type === 'highlight') style.shading = { type: ShadingType.CLEAR, color: 'auto', fill: hex(attrs.color) ?? 'FEF08A' };
    else if (type === 'code') { style.font = MONO; style.shading = { type: ShadingType.CLEAR, color: 'auto', fill: 'F3F3F3' }; }
    else if (type === 'textStyle') {
      const size = parseFloat(String(attrs.fontSize ?? ''));
      if (size) style.size = Math.round(size * 2);
      if (attrs.fontFamily) style.font = wordFont(String(attrs.fontFamily));
      const color = hex(attrs.color);
      if (color) style.color = color;
    }
  }
  return style;
}

function inline(nodes: ContentNode[] | undefined, base: RunStyle = {}): ParagraphChild[] {
  return (nodes ?? []).flatMap((node): ParagraphChild[] => {
    if (node.type === 'hardBreak') return [new TextRun({ break: 1 })];
    if (!node.text) return [];
    const link = node.marks?.find((mark) => mark.type === 'link')?.attrs?.href;
    const style = runStyle(node, base);
    const lines = node.text.split('\n');
    const runs = lines.map((text, index) => new TextRun({
      ...style, ...(link ? { color: style.color ?? '0B57D0', underline: {} } : {}), text, ...(index ? { break: 1 } : {}),
    }));
    return typeof link === 'string' ? [new ExternalHyperlink({ link, children: runs })] : runs;
  });
}

type Context = {
  /** Text width in pixels, narrower inside table cells. */
  width: number;
  level: number;
  /** Styles given by what surrounds the paragraph: list, quote… */
  paragraph: IParagraphOptions;
  run: RunStyle;
};

export async function exportDocx(document: NoteDocument): Promise<Blob> {
  const { page } = document;
  const metrics = pageMetrics(page);
  // Every numbered list is its own numbering, so each starts again from its first number.
  const numberings: Array<{ reference: string; start: number }> = [];

  const paragraph = (node: ContentNode, context: Context): Paragraph => {
    const attrs = node.attrs ?? {};
    const variant = attrs.variant;
    const indent = Number(attrs.indent) || 0;
    return new Paragraph({
      ...context.paragraph,
      ...(node.type === 'heading' ? { heading: HEADINGS[Math.min(4, Number(attrs.level) || 1) - 1] } : variant === 'title' ? { heading: HeadingLevel.TITLE } : variant === 'subtitle' ? { style: 'Subtitle' } : {}),
      ...(typeof attrs.textAlign === 'string' && attrs.textAlign in ALIGNMENTS ? { alignment: ALIGNMENTS[attrs.textAlign as keyof typeof ALIGNMENTS] } : {}),
      ...(attrs.lineSpacing ? { spacing: { ...context.paragraph.spacing, line: Math.round(Number(attrs.lineSpacing) / 1.2 * 240) } } : {}),
      ...(indent && !context.paragraph.numbering ? { indent: { left: indent * 720 } } : {}),
      children: inline(node.content, context.run),
    });
  };

  const image = async (node: ContentNode, context: Context): Promise<Paragraph | null> => {
    const source = String(node.attrs?.src ?? '');
    const data = bytesFromDataUrl(source);
    if (!data) return null;
    const picture = await loadImage(source).catch(() => null);
    if (!picture) return null;
    const type = data.type === 'image/jpeg' ? 'jpg' : data.type === 'image/png' ? 'png' : data.type === 'image/gif' ? 'gif' : null;
    if (!type) return null;
    const natural = { width: picture.naturalWidth || 400, height: picture.naturalHeight || 300 };
    const wanted = node.attrs?.width ? context.width * Number(node.attrs.width) / 100 : Math.min(natural.width, context.width);
    const ratio = Math.min(wanted / natural.width, metrics.contentHeight / natural.height);
    const alt = String(node.attrs?.alt ?? '');
    return new Paragraph({
      ...context.paragraph, alignment: ALIGNMENTS[(node.attrs?.align as 'left' | 'center' | 'right') ?? 'left'] ?? AlignmentType.LEFT,
      children: [new ImageRun({ type, data: data.bytes, transformation: { width: Math.round(natural.width * ratio), height: Math.round(natural.height * ratio) }, altText: { name: alt || 'Picture', title: alt, description: alt } })],
    });
  };

  const table = async (node: ContentNode, context: Context): Promise<Table> => {
    const rows = node.content ?? [];
    const cells = rows[0]?.content ?? [];
    const widths = cells.flatMap((cell) => {
      const span = Number(cell.attrs?.colspan) || 1;
      const set = Array.isArray(cell.attrs?.colwidth) ? cell.attrs.colwidth as Array<number | null> : [];
      return Array.from({ length: span }, (_item, index) => Number(set[index]) || 0);
    });
    const used = widths.reduce((sum, width) => sum + width, 0);
    const free = widths.filter((width) => !width).length;
    const share = free ? Math.max(40, (context.width - used) / free) : 0;
    const columns = widths.map((width) => width || share);
    const border = { style: BorderStyle.SINGLE, size: 6, color: 'A3A3A3' };
    return new Table({
      width: { size: Math.round(columns.reduce((sum, width) => sum + width, 0) * PIXEL_TWIPS), type: WidthType.DXA },
      columnWidths: columns.map((width) => Math.round(width * PIXEL_TWIPS)),
      borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
      rows: await Promise.all(rows.map(async (row) => new TableRow({
        cantSplit: true,
        children: await Promise.all((row.content ?? []).map(async (cell) => {
          const isHeader = cell.type === 'tableHeader';
          const children = await blocks(cell.content, {
            width: context.width / Math.max(1, columns.length) * (Number(cell.attrs?.colspan) || 1) - 14, level: 0,
            paragraph: { spacing: { after: 40 } }, run: isHeader ? { bold: true } : {},
          });
          return new TableCell({
            columnSpan: Number(cell.attrs?.colspan) || 1, rowSpan: Number(cell.attrs?.rowspan) || 1,
            margins: { top: 60, bottom: 60, left: 100, right: 100 },
            ...(isHeader ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F3F3F3' } } : {}),
            // Word needs a paragraph at the end of every cell.
            children: children[children.length - 1] instanceof Paragraph ? children : [...children, new Paragraph({})],
          });
        })),
      }))),
    });
  };

  const list = async (node: ContentNode, context: Context): Promise<Array<Paragraph | Table>> => {
    const level = Math.min(8, context.level);
    let reference = BULLETS;
    if (node.type === 'orderedList') {
      reference = `numbers-${numberings.length}`;
      numberings.push({ reference, start: Number(node.attrs?.start) || 1 });
    }
    const result: Array<Paragraph | Table> = [];
    for (const item of node.content ?? []) {
      const isTask = item.type === 'taskItem';
      const indent = { left: 360 + 360 * level + (isTask ? 0 : 120), ...(isTask ? { hanging: 360 } : {}) };
      const [first, ...rest] = item.content ?? [];
      const inner: Context = { ...context, level: level + 1, paragraph: { spacing: { after: 40 }, indent } };
      if (first) {
        if (isTask) {
          const mark = item.attrs?.checked ? '☒' : '☐';
          const run: RunStyle = item.attrs?.checked ? { ...context.run, strike: true, color: '737373' } : context.run;
          result.push(new Paragraph({ ...inner.paragraph, tabStops: [{ type: TabStopType.LEFT, position: indent.left }],
            children: [new TextRun({ text: mark, font: 'Segoe UI Symbol' }), new TextRun({ children: [new Tab()] }), ...inline(first.content, run)] }));
        } else result.push(...await blocks([first], { ...inner, paragraph: { spacing: { after: 40 }, numbering: { reference, level } } }));
      }
      result.push(...await blocks(rest, inner));
    }
    return result;
  };

  const blocks = async (nodes: ContentNode[] | undefined, context: Context): Promise<Array<Paragraph | Table>> => {
    const result: Array<Paragraph | Table> = [];
    for (const node of nodes ?? []) {
      switch (node.type) {
        case 'paragraph': case 'heading': result.push(paragraph(node, context)); break;
        case 'bulletList': case 'orderedList': case 'taskList': result.push(...await list(node, context)); break;
        case 'blockquote': result.push(...await blocks(node.content, { ...context, run: { ...context.run, color: '525252' },
          paragraph: { ...context.paragraph, indent: { left: 240 }, border: { left: { style: BorderStyle.SINGLE, size: 18, color: 'D4D4D4', space: 10 } } } })); break;
        case 'codeBlock': result.push(new Paragraph({ ...context.paragraph, shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F5F5F5' }, children: inline(node.content, { font: MONO, size: 18 }) })); break;
        case 'horizontalRule': result.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'A3A3A3', space: 1 } } })); break;
        case 'pageBreak': result.push(new Paragraph({ children: [new PageBreak()] })); break;
        case 'image': { const picture = await image(node, context); if (picture) result.push(picture); break; }
        case 'table': result.push(await table(node, context), new Paragraph({ spacing: { after: 0, line: 120 } })); break;
        default: result.push(...await blocks(node.content, context));
      }
    }
    return result;
  };

  const children = await blocks(document.content.content, { width: metrics.contentWidth, level: 0, paragraph: {}, run: {} });

  const small = { size: 18, color: '666666' };
  const contentTwips = twips(metrics.contentWidth * 25.4 / 96);
  /** One line with a left, a centre and a right part, set with tab stops as Word does. */
  const running = (parts: { left?: string; center?: string; right?: string }) => {
    const run = (text: string | undefined) => text === '#' ? [new TextRun({ ...small, children: [PageNumber.CURRENT] })] : text ? [new TextRun({ ...small, text })] : [];
    const tab = () => new TextRun({ ...small, children: [new Tab()] });
    return new Paragraph({
      tabStops: [{ type: TabStopType.CENTER, position: Math.round(contentTwips / 2) }, { type: TabStopType.RIGHT, position: contentTwips }],
      children: [...run(parts.left), tab(), ...run(parts.center), tab(), ...run(parts.right)],
    });
  };
  const footer = footerParts(page.footer, page.pageNumbers, '#');
  const size = PAGE_SIZES[page.size];
  const decimal = [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN];
  const levels = (format: (level: number) => { format: (typeof LevelFormat)[keyof typeof LevelFormat]; text: string }, start = 1) => Array.from({ length: 9 }, (_item, level) => ({
    level, ...format(level), alignment: AlignmentType.LEFT, start: level === 0 ? start : 1,
    style: { paragraph: { indent: { left: 480 + 360 * level, hanging: 300 } } },
  }));
  const font = wordFont(DEFAULT_FONT);
  const heading = (points: number, before: number, extra: IRunOptions = {}) => ({
    run: { font, size: points * 2, bold: true, color: '111111', ...extra }, paragraph: { spacing: { before: before * 20, after: 80, line: 240 }, keepNext: true },
  });

  const file = new Document({
    title: document.title || undefined, creator: 'Notepad',
    styles: {
      default: {
        document: { run: { font, size: DEFAULT_SIZE * 2, color: '111111' }, paragraph: { spacing: { after: 160, line: 259 } } },
        title: { run: { font, size: 56, bold: true, color: '111111' }, paragraph: { spacing: { after: 120, line: 240 } } },
        heading1: heading(20, 12), heading2: heading(16, 10), heading3: heading(13, 8), heading4: heading(11, 6, { italics: true }),
      },
      paragraphStyles: [{ id: 'Subtitle', name: 'Subtitle', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: 28, color: '595959' }, paragraph: { spacing: { after: 280 } } }],
    },
    numbering: { config: [
      { reference: BULLETS, levels: levels((level) => ({ format: LevelFormat.BULLET, text: ['•', '◦', '▪'][level % 3] })) },
      ...numberings.map(({ reference, start }) => ({ reference, levels: levels((level) => ({ format: decimal[level % 3], text: `%${level + 1}.` }), start) })),
    ] },
    sections: [{
      properties: {
        titlePage: page.bareFirstPage,
        page: {
          size: { width: twips(size.width), height: twips(size.height), orientation: page.orientation === 'landscape' ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT },
          margin: { top: twips(page.margins.top), right: twips(page.margins.right), bottom: twips(page.margins.bottom), left: twips(page.margins.left), header: twips(page.margins.top / 2), footer: twips(page.margins.bottom / 2) },
        },
      },
      ...(page.header ? { headers: { default: new Header({ children: [running({ left: page.header })] }) } } : {}),
      ...(page.footer || page.pageNumbers !== 'none' ? { footers: { default: new Footer({ children: [running(footer)] }) } } : {}),
      children: children.length ? children : [new Paragraph({})],
    }],
  });
  return Packer.toBlob(file);
}

/** Places the footer text and the page number so they never share the same part of the line. */
export function footerParts(text: string, position: NoteDocument['page']['pageNumbers'], number: string): { left?: string; center?: string; right?: string } {
  if (position === 'none') return { left: text };
  if (position === 'left') return { left: number, right: text };
  return { left: text, [position]: number };
}
