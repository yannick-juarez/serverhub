import { PDFDocument, PDFName, PDFString, PDFFont, rgb, setCharacterSpacing, type PDFImage, type PDFPage, type RGB } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { bytesFromDataUrl, loadBytes, loadImage } from './files';
import { DEFAULT_FONT, FONT_FILES, matchFont } from './fonts';
import type { PaperView } from './print';

/**
 * Draws the pages on screen into a PDF: every word at the place the browser gave it, with the same fonts. The file
 * is the document as it looks in the editor, with real text (selectable, searchable) and working links.
 */

const POINT = 0.75;
type Box = { left: number; top: number; right: number; bottom: number };
type Color = { color: RGB; opacity: number };

function parseColor(value: string): Color | null {
  const match = /^rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+))?\)$/.exec(value);
  if (!match) return null;
  const opacity = match[4] === undefined ? 1 : Number(match[4]);
  return opacity === 0 ? null : { color: rgb(Number(match[1]) / 255, Number(match[2]) / 255, Number(match[3]) / 255), opacity };
}

const remember = <Result>(compute: (text: string) => Result): (text: string) => Result => {
  const known = new Map<string, Result>();
  return (text) => {
    let result = known.get(text);
    if (result === undefined) { result = compute(text); known.set(text, result); }
    return result;
  };
};
/** Shaping a word is slow, and a text uses the same words again and again: each is shaped once per font. */
function rememberWords(font: PDFFont): PDFFont {
  font.encodeText = remember(font.encodeText.bind(font));
  const width = remember((text) => PDFFont.prototype.widthOfTextAtSize.call(font, text, 1000));
  font.widthOfTextAtSize = (text, size) => width(text) * size / 1000;
  return font;
}

type Run = { text: string; font: PDFFont | null };

/** Embeds the font files on demand. A family is split by alphabet: each character uses the file that has it. */
class Fonts {
  private readonly cuts = new Map<string, Run[]>();
  private readonly files = new Map<string, Promise<{ font: PDFFont; characters: Set<number> } | null>>();
  constructor(private readonly pdf: PDFDocument) {}

  private file(family: string, alphabet: string, bold: boolean, italic: boolean) {
    const name = `${family.toLowerCase()}-${alphabet}-${bold ? 700 : 400}-${italic ? 'italic' : 'normal'}.woff`;
    let pending = this.files.get(name);
    if (!pending) {
      const url = Object.entries(FONT_FILES).find(([path]) => path.endsWith(`/${name}`))?.[1];
      pending = url === undefined ? Promise.resolve(null) : loadBytes(url).then(async (bytes) => {
        const font = rememberWords(await this.pdf.embedFont(bytes, { subset: true }));
        return { font, characters: new Set(font.getCharacterSet()) };
      });
      this.files.set(name, pending);
    }
    return pending;
  }

  /** Cuts a text into runs of one font; `font: null` for characters no bundled font has (emoji…). */
  async runs(text: string, family: string, bold: boolean, italic: boolean): Promise<Run[]> {
    const key = `${family}|${bold}|${italic}|${text}`;
    const known = this.cuts.get(key);
    if (known) return known;
    const runs: Run[] = [];
    for (const character of text) {
      const code = character.codePointAt(0)!;
      let found: PDFFont | null = null;
      const last = runs[runs.length - 1];
      const joins = code === 0x200d || (code >= 0xfe00 && code <= 0xfe0f) || (code >= 0x1f3fb && code <= 0x1f3ff);
      if (last && last.font === null && joins) { last.text += character; continue; }
      search: for (const candidate of new Set([family, 'Inter', 'Arimo'])) {
        for (const alphabet of code < 0x100 ? ['latin'] : ['latin', 'latin-ext', 'greek', 'cyrillic', 'vietnamese']) {
          const file = await this.file(candidate, alphabet, bold, italic);
          if (file?.characters.has(code)) { found = file.font; break search; }
        }
      }
      if (last && last.font === found) last.text += character;
      else runs.push({ text: character, font: found });
    }
    this.cuts.set(key, runs);
    return runs;
  }
}

const roman = (value: number): string => {
  let rest = value;
  return ([[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']] as Array<[number, string]>)
    .reduce((text, [size, sign]) => { let next = text; while (rest >= size) { next += sign; rest -= size; } return next; }, '');
};
const letters = (value: number): string => value > 26 ? letters(Math.floor((value - 1) / 26)) + letters(((value - 1) % 26) + 1) : String.fromCharCode(96 + value);

const metricsCanvas = () => document.createElement('canvas').getContext('2d')!;

export async function exportPdf(view: PaperView, info: { title: string }): Promise<Uint8Array> {
  const { paper, metrics, pages, scale } = view;
  await document.fonts.ready;
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(info.title, { showInWindowTitleBar: true });
  pdf.setCreator('Notepad'); pdf.setProducer('Notepad');
  const sheets = Array.from({ length: pages }, () => pdf.addPage([metrics.width * POINT, metrics.height * POINT]));
  const fonts = new Fonts(pdf);
  const context = metricsCanvas();
  const stride = metrics.height + metrics.gap;
  const origin = paper.getBoundingClientRect();
  const content = paper.querySelector<HTMLElement>('.ProseMirror');
  if (!content) throw new Error('The document is not displayed.');

  const local = (box: DOMRect): Box => ({
    left: (box.left - origin.left) / scale, right: (box.right - origin.left) / scale,
    top: (box.top - origin.top) / scale, bottom: (box.bottom - origin.top) / scale,
  });
  /** The parts of a box that show: on each page, inside its text area. */
  const visibleParts = (box: Box): Array<{ page: PDFPage; box: Box }> => {
    const parts: Array<{ page: PDFPage; box: Box }> = [];
    for (let index = Math.max(0, Math.floor(box.top / stride)); index < pages && index * stride < box.bottom; index += 1) {
      const from = index * stride + metrics.margins.top;
      const top = Math.max(box.top, from);
      const bottom = Math.min(box.bottom, from + metrics.contentHeight + 1);
      if (bottom > top) parts.push({ page: sheets[index], box: { left: box.left, right: box.right, top: top - index * stride, bottom: bottom - index * stride } });
    }
    return parts;
  };
  const y = (offset: number) => (metrics.height - offset) * POINT;
  const fill = (page: PDFPage, box: Box, { color, opacity }: Color) => page.drawRectangle({
    x: box.left * POINT, y: y(box.bottom), width: (box.right - box.left) * POINT, height: (box.bottom - box.top) * POINT, color, opacity,
  });

  const drawBox = (element: HTMLElement, style: CSSStyleDeclaration) => {
    const background = parseColor(style.backgroundColor);
    const isInline = style.display === 'inline';
    if (background) {
      for (const rect of isInline ? element.getClientRects() : [element.getBoundingClientRect()]) {
        for (const part of visibleParts(local(rect))) fill(part.page, part.box, background);
      }
    }
    if (isInline) return;
    const box = local(element.getBoundingClientRect());
    // Table borders are shared by two cells: drawn half on each side of the edge.
    const isCell = element.tagName === 'TD' || element.tagName === 'TH';
    for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) {
      const width = parseFloat(style[`border${side}Width`]);
      const color = parseColor(style[`border${side}Color`]);
      if (!width || !color || style[`border${side}Style`] === 'none') continue;
      const half = isCell ? width / 2 : 0;
      const line = side === 'Top' ? { ...box, top: box.top - half, bottom: box.top + width - half }
        : side === 'Bottom' ? { ...box, top: box.bottom - width + half, bottom: box.bottom + half }
          : side === 'Left' ? { ...box, left: box.left - half, right: box.left + width - half }
            : { ...box, left: box.right - width + half, right: box.right + half };
      for (const part of visibleParts(line)) fill(part.page, part.box, color);
    }
  };

  const fontOf = (style: CSSStyleDeclaration) => {
    const size = parseFloat(style.fontSize);
    context.font = `${style.fontStyle} ${style.fontWeight} ${size}px ${style.fontFamily}`;
    const box = context.measureText('x');
    return {
      size, css: context.font, family: matchFont(style.fontFamily) ?? DEFAULT_FONT, bold: Number(style.fontWeight) >= 600, italic: style.fontStyle === 'italic',
      ascent: box.fontBoundingBoxAscent, descent: box.fontBoundingBoxDescent, color: parseColor(style.color) ?? { color: rgb(0, 0, 0), opacity: 1 },
    };
  };
  type TextFont = ReturnType<typeof fontOf>;

  /** Draws characters no font of the document has, such as emoji, as a small picture made by the browser. */
  const drawPicture = async (page: PDFPage, text: string, left: number, baseline: number, font: TextFont): Promise<number> => {
    context.font = font.css;
    const width = context.measureText(text).width;
    const height = font.ascent + font.descent;
    if (width < 0.5 || !text.trim()) return width;
    const zoom = 4;
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(width * zoom); canvas.height = Math.ceil(height * zoom * 1.2);
    const target = canvas.getContext('2d')!;
    target.scale(zoom, zoom);
    target.font = font.css;
    target.fillStyle = `rgb(${font.color.color.red * 255} ${font.color.color.green * 255} ${font.color.color.blue * 255})`;
    target.fillText(text, 0, font.ascent + height * 0.1);
    const image = await pdf.embedPng(bytesFromDataUrl(canvas.toDataURL('image/png'))!.bytes);
    page.drawImage(image, { x: left * POINT, y: y(baseline + font.descent + height * 0.1), width: (canvas.width / zoom) * POINT, height: (canvas.height / zoom) * POINT });
    return width;
  };

  /** `width`: of the text on screen, without its last space. The browser kerns letters, the PDF does not: spread evenly. */
  const drawText = async (page: PDFPage, text: string, left: number, baseline: number, font: TextFont, width?: number): Promise<void> => {
    let x = left;
    const runs = await fonts.runs(text, font.family, font.bold, font.italic);
    const word = text.trimEnd();
    if (width && runs.length === 1 && runs[0].font && word) {
      const spacing = (width - runs[0].font.widthOfTextAtSize(word, font.size)) / word.length;
      if (Math.abs(spacing) > 0.001 && Math.abs(spacing) < font.size * 0.15) {
        page.pushOperators(setCharacterSpacing(spacing * POINT));
        page.drawText(text, { x: x * POINT, y: y(baseline), size: font.size * POINT, font: runs[0].font, color: font.color.color, opacity: font.color.opacity });
        page.pushOperators(setCharacterSpacing(0));
        return;
      }
    }
    for (const run of runs) {
      if (!run.font) { x += await drawPicture(page, run.text, x, baseline, font); continue; }
      page.drawText(run.text, { x: x * POINT, y: y(baseline), size: font.size * POINT, font: run.font, color: font.color.color, opacity: font.color.opacity });
      x += run.font.widthOfTextAtSize(run.text, font.size);
    }
  };

  const addLink = (page: PDFPage, box: Box, href: string) => {
    const annotation = pdf.context.obj({
      Type: 'Annot', Subtype: 'Link', Border: [0, 0, 0],
      Rect: [box.left * POINT, y(box.bottom), box.right * POINT, y(box.top)],
      A: { Type: 'Action', S: 'URI', URI: PDFString.of(new URL(href, window.location.href).href) },
    });
    const list = page.node.lookup(PDFName.of('Annots'));
    const reference = pdf.context.register(annotation);
    if (list && 'push' in list) (list as unknown as { push: (item: typeof reference) => void }).push(reference);
    else page.node.set(PDFName.of('Annots'), pdf.context.obj([reference]));
  };

  const range = document.createRange();
  const drawTextNode = async (node: Text, parent: HTMLElement, clip: boolean) => {
    const text = node.data;
    if (!text.trim()) return;
    const font = fontOf(getComputedStyle(parent));
    const href = parent.closest('a')?.getAttribute('href');
    let isUnderlined = false;
    let isStruck = false;
    for (let element: HTMLElement | null = parent; element && element !== paper; element = element.parentElement) {
      const line = getComputedStyle(element).textDecorationLine;
      isUnderlined ||= line.includes('underline');
      isStruck ||= line.includes('line-through');
    }
    const drawPiece = async (piece: string, rect: DOMRect, width?: number) => {
      const box = local(rect);
      const pageIndex = Math.floor((box.top + box.bottom) / 2 / stride);
      const page = sheets[pageIndex];
      if (!page || rect.width === 0) return;
      const from = pageIndex * stride;
      const middle = (box.top + box.bottom) / 2 - from;
      if (clip && (middle < metrics.margins.top || middle > metrics.margins.top + metrics.contentHeight)) return;
      const baseline = box.top - from + font.ascent + (box.bottom - box.top - font.ascent - font.descent) / 2;
      const printed = piece.replace(/[\n\t\u00ad\u200b]/g, '');
      if (printed.trim()) await drawText(page, printed, box.left, baseline, font, width);
      const thickness = Math.max(0.6, font.size / 16);
      const line = (offset: number) => fill(page, { left: box.left, right: box.right, top: baseline + offset, bottom: baseline + offset + thickness }, font.color);
      if (isUnderlined) line(font.size * 0.12);
      if (isStruck) line(-font.size * 0.28);
      if (href) addLink(page, { left: box.left, right: box.right, top: box.top - from, bottom: box.bottom - from }, href);
    };
    // Word by word, so the text follows the browser's justification and kerning; the space after keeps copies readable.
    for (const match of text.matchAll(/\S+\s?|\s+/g)) {
      range.setStart(node, match.index); range.setEnd(node, match.index + match[0].length);
      const boxes = [...range.getClientRects()].filter((box) => box.width > 0);
      if (boxes.length <= 1) {
        const word = match[0].trimEnd();
        if (word) range.setEnd(node, match.index + word.length);
        if (boxes[0]) await drawPiece(match[0], boxes[0], word ? range.getBoundingClientRect().width / scale : undefined);
        continue;
      }
      // A word cut over several lines: group its characters by line.
      let piece = '';
      let start = match.index;
      let current: DOMRect | null = null;
      const flush = async (end: number) => {
        if (!piece || !current) return;
        range.setStart(node, start); range.setEnd(node, end);
        const top = current.top;
        const box = [...range.getClientRects()].find((item) => item.width > 0 && Math.abs(item.top - top) < 2);
        if (box) await drawPiece(piece, box);
      };
      let index = match.index;
      for (const character of match[0]) {
        range.setStart(node, index); range.setEnd(node, index + character.length);
        const box: DOMRect | undefined = [...range.getClientRects()].find((item) => item.width > 0);
        if (box && current && Math.abs(box.top - (current as DOMRect).top) >= 2) { await flush(index); piece = ''; start = index; current = box; }
        current ??= box ?? null;
        piece += character;
        index += character.length;
      }
      await flush(index);
    }
  };

  const images = new Map<string, Promise<PDFImage>>();
  const drawImage = async (element: HTMLImageElement) => {
    const box = local(element.getBoundingClientRect());
    const pageIndex = Math.floor((box.top + 1) / stride);
    const page = sheets[pageIndex];
    if (!page || box.right <= box.left || !element.naturalWidth) return;
    let image = images.get(element.src);
    if (!image) {
      const data = bytesFromDataUrl(element.src);
      const asPng = async () => {
        const source = await loadImage(element.src);
        const canvas = document.createElement('canvas');
        canvas.width = source.naturalWidth; canvas.height = source.naturalHeight;
        canvas.getContext('2d')!.drawImage(source, 0, 0);
        return pdf.embedPng(bytesFromDataUrl(canvas.toDataURL('image/png'))!.bytes);
      };
      // Files with an unusual encoding are redrawn by the browser.
      image = data?.type === 'image/jpeg' ? pdf.embedJpg(data.bytes).catch(asPng) : data?.type === 'image/png' ? pdf.embedPng(data.bytes).catch(asPng) : asPng();
      images.set(element.src, image);
    }
    // `object-fit: contain`: the picture keeps its proportions inside its box.
    const ratio = Math.min((box.right - box.left) / element.naturalWidth, (box.bottom - box.top) / element.naturalHeight);
    const width = element.naturalWidth * ratio;
    const height = element.naturalHeight * ratio;
    const left = box.left + (box.right - box.left - width) / 2;
    const top = box.top - pageIndex * stride + (box.bottom - box.top - height) / 2;
    page.drawImage(await image, { x: left * POINT, y: y(top + height), width: width * POINT, height: height * POINT });
  };

  const drawCheckbox = (input: HTMLInputElement) => {
    const box = local(input.getBoundingClientRect());
    const pageIndex = Math.floor(box.top / stride);
    const page = sheets[pageIndex];
    if (!page) return;
    const size = (box.right - box.left) * POINT;
    const x = box.left * POINT;
    const bottom = y(box.bottom - pageIndex * stride);
    const dark = rgb(0.07, 0.07, 0.07);
    page.drawRectangle({ x: x + 0.4, y: bottom + 0.4, width: size - 0.8, height: size - 0.8, borderWidth: 0.8, borderColor: input.checked ? dark : rgb(0.45, 0.45, 0.45), color: input.checked ? dark : rgb(1, 1, 1) });
    if (!input.checked) return;
    const stroke = { thickness: size * 0.13, color: rgb(1, 1, 1) };
    page.drawLine({ start: { x: x + size * 0.22, y: bottom + size * 0.5 }, end: { x: x + size * 0.42, y: bottom + size * 0.28 }, ...stroke });
    page.drawLine({ start: { x: x + size * 0.42, y: bottom + size * 0.28 }, end: { x: x + size * 0.78, y: bottom + size * 0.72 }, ...stroke });
  };

  /** Bullets and numbers are drawn by the browser outside the text: they are made again here. */
  const drawMarker = async (item: HTMLElement) => {
    const list = item.parentElement;
    const first = [...item.children].find((child) => !child.classList.contains('doc-spacer'));
    if (!list || !(first instanceof HTMLElement) || list.dataset.type === 'taskList') return;
    const style = getComputedStyle(item);
    const font = fontOf(style);
    const box = local(first.getBoundingClientRect());
    const pageIndex = Math.floor(box.top / stride);
    const page = sheets[pageIndex];
    if (!page) return;
    const middle = box.top - pageIndex * stride + parseFloat(getComputedStyle(first).lineHeight) / 2;
    const baseline = middle + (font.ascent - font.descent) / 2;
    const edge = local(item.getBoundingClientRect()).left;
    const kind = style.listStyleType;
    if (list.tagName === 'UL') {
      const radius = font.size * 0.17;
      const center = { x: (edge - font.size * 0.62) * POINT, y: y(baseline - font.size * 0.3) };
      if (kind === 'square') page.drawRectangle({ x: center.x - radius * POINT, y: center.y - radius * POINT, width: 2 * radius * POINT, height: 2 * radius * POINT, color: font.color.color });
      else if (kind === 'circle') page.drawCircle({ ...center, size: radius * POINT, borderWidth: 0.7, borderColor: font.color.color });
      else page.drawCircle({ ...center, size: radius * POINT, color: font.color.color });
      return;
    }
    const position = [...list.children].filter((child) => child.tagName === 'LI').indexOf(item) + ((list as HTMLOListElement).start || 1);
    const label = `${kind === 'lower-alpha' ? letters(position) : kind === 'lower-roman' ? roman(position) : position}.`;
    context.font = font.css;
    await drawText(page, label, edge - context.measureText(`${label} `).width, baseline, font);
  };

  const walk = async (element: HTMLElement, clip: boolean): Promise<void> => {
    if (element.classList.contains('doc-spacer') || element.hasAttribute('data-page-break') || element.classList.contains('column-resize-handle')) return;
    const style = getComputedStyle(element);
    if (style.display === 'none') return;
    if (element instanceof HTMLImageElement) return drawImage(element);
    if (element instanceof HTMLInputElement) return drawCheckbox(element);
    // The label of a checklist item also holds text for screen readers only.
    if (element.tagName === 'LABEL') { element.querySelectorAll('input').forEach(drawCheckbox); return; }
    if (clip) drawBox(element, style);
    if (element.tagName === 'LI') await drawMarker(element);
    for (const child of element.childNodes) {
      if (child instanceof Text) await drawTextNode(child, element, clip);
      else if (child instanceof HTMLElement) await walk(child, clip);
    }
  };
  for (const block of content.children) if (block instanceof HTMLElement) await walk(block, true);
  for (const line of paper.querySelectorAll<HTMLElement>('.doc-running')) await walk(line, false);
  return pdf.save();
}
