import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { PageMetrics } from './model';

/**
 * Lays a document out on pages while it is edited. The text stays one continuous flow: where a page is full, a
 * "spacer" (a decoration, never part of the document) pushes what follows to the top of the next page, across the
 * bottom margin, the gap between two pages and the top margin.
 *
 * A layout pass hides the spacers, measures the natural flow, chooses the breaks, then puts the spacers back:
 * - paragraphs break between two lines, never leaving a single line alone at the bottom or the top of a page;
 * - headings stay with the paragraph that follows them;
 * - tables break between rows; pictures and rows are never cut.
 */

type BreakKind = 'block' | 'inline' | 'row';
/** `columns`: of the table a row spacer belongs to. More would add columns to the table and squeeze the others. */
type PageBreakPoint = { pos: number; kind: BreakKind; height: number; page: number; columns?: number };
type PaginationState = { decorations: DecorationSet; breaks: PageBreakPoint[] };
/** A piece of the flow: a paragraph (which may be split between lines), a table row, a picture… */
type Unit = {
  top: number; bottom: number;
  /** Where a spacer goes to start a new page with this unit. */
  breakPos: number; kind: 'block' | 'row';
  text?: { from: number; to: number; element: HTMLElement | null };
  isHeading?: boolean;
  columns?: number;
  isPageBreak?: boolean;
};

export type Pagination = { setMetrics: (metrics: PageMetrics) => void; setScale: (scale: number) => void; layoutNow: () => void };
type Options = { metrics: PageMetrics | null; onPages: (pages: number) => void; onReady: (pagination: Pagination) => void };

const key = new PluginKey<PaginationState>('pagination');
const HIDDEN_CLASS = 'doc-measuring';
/** Rounding of the browser's layout: less than this is not an overflow. */
const TOLERANCE = 1;

function spacer(point: PageBreakPoint, index: number): Decoration {
  return Decoration.widget(point.pos, () => {
    const tag = point.kind === 'inline' ? 'span' : point.kind === 'row' ? 'tr' : 'div';
    const element = document.createElement(tag);
    element.className = `doc-spacer doc-spacer--${point.kind}`;
    element.setAttribute('aria-hidden', 'true');
    element.contentEditable = 'false';
    if (point.kind === 'row') {
      const cell = document.createElement('td');
      cell.colSpan = point.columns ?? 1;
      element.append(cell);
    }
    setHeight(element, point.height);
    return element;
  }, { side: -1, marks: [], ignoreSelection: true, key: `${point.kind}-${index}-${Math.round(point.height)}` });
}
const setHeight = (element: HTMLElement, height: number) => {
  const target = element.tagName === 'TR' ? element.firstElementChild as HTMLElement : element;
  target.style.height = `${Math.max(0, height)}px`;
};

class Layout {
  private metrics: PageMetrics | null;
  private scale = 1;
  private frame = 0;
  /** What the last pass laid out: an edit that changes neither lines nor heights needs no other pass. */
  private done: { doc: ProseMirrorNode; height: number } | null = null;
  constructor(private readonly view: EditorView, private readonly options: Options) {
    this.metrics = options.metrics;
    view.dom.addEventListener('load', this.refresh, true); // pictures, once their size is known
    document.fonts?.addEventListener('loadingdone', this.refresh);
    options.onReady({
      setMetrics: (metrics) => { this.metrics = metrics; this.refresh(); },
      setScale: (scale) => { this.scale = scale; },
      layoutNow: () => { this.done = null; this.run(); },
    });
    this.schedule();
  }

  /** The same text may take another place: new page setup, a font or a picture just loaded. */
  private refresh = () => { this.done = null; this.schedule(); };
  private schedule = () => {
    if (!this.frame) this.frame = requestAnimationFrame(() => this.run());
  };
  update(view: EditorView, previous: { doc: ProseMirrorNode }) {
    if (!view.state.doc.eq(previous.doc)) this.schedule();
  }
  destroy() {
    cancelAnimationFrame(this.frame);
    this.view.dom.removeEventListener('load', this.refresh, true);
    document.fonts?.removeEventListener('loadingdone', this.refresh);
  }

  /** Typing inside one paragraph that keeps its height and holds no page break moves nothing else. */
  private isSettled(): boolean {
    const { done, view } = this;
    if (!done || view.dom.offsetHeight !== done.height) return false;
    const { doc } = view.state;
    const start = done.doc.content.findDiffStart(doc.content);
    const end = done.doc.content.findDiffEnd(doc.content);
    if (start === null || !end) return true;
    // Repeated letters make both ends overlap.
    const overlap = Math.max(0, start - Math.min(end.a, end.b));
    const from = doc.resolve(start);
    const to = doc.resolve(end.b + overlap);
    if (!from.parent.isTextblock || !from.sameParent(to) || !done.doc.resolve(start).sameParent(done.doc.resolve(end.a + overlap))) return false;
    return !(key.getState(view.state)?.breaks ?? []).some((point) => point.pos > from.start() && point.pos <= from.end());
  }

  private run() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    const { view, metrics } = this;
    // Composing (accents, Asian input): changing the DOM around the text would cancel it. Its end is an update.
    if (!metrics || view.isDestroyed || view.composing || !view.dom.isConnected) return;
    if (this.isSettled()) { this.done!.doc = view.state.doc; return; }
    const host = view.dom.parentElement;
    let result: { breaks: PageBreakPoint[]; end: number };
    host?.classList.add(HIDDEN_CLASS);
    try { result = this.measure(metrics); } finally { host?.classList.remove(HIDDEN_CLASS); }
    const current = key.getState(view.state)?.breaks ?? [];
    const same = current.length === result.breaks.length && current.every((point, index) => {
      const next = result.breaks[index];
      return point.pos === next.pos && point.kind === next.kind && point.page === next.page && Math.abs(point.height - next.height) < 1;
    });
    if (!same) view.dispatch(view.state.tr.setMeta(key, result.breaks).setMeta('addToHistory', false));
    this.align(metrics, same ? current : result.breaks);
    this.done = { doc: view.state.doc, height: view.dom.offsetHeight };
    this.options.onPages(Math.floor(Math.max(0, result.end - 1) / (metrics.height + metrics.gap)) + 1);
  }

  /** Sets each spacer to end exactly at the top of its page, whatever the rounding of the estimates. */
  private align(metrics: PageMetrics, breaks: PageBreakPoint[]) {
    const elements = [...this.view.dom.querySelectorAll<HTMLElement>('.doc-spacer')];
    if (elements.length !== breaks.length) return;
    const origin = this.view.dom.getBoundingClientRect().top;
    const boxes = elements.map((element) => element.getBoundingClientRect());
    let shift = 0;
    elements.forEach((element, index) => {
      const expected = breaks[index].page * (metrics.height + metrics.gap);
      const actual = (boxes[index].bottom - origin) / this.scale + shift;
      const difference = expected - actual;
      if (Math.abs(difference) < 0.2 || Math.abs(difference) > 60) return;
      setHeight(element, boxes[index].height / this.scale + difference);
      shift += difference;
    });
  }

  private measure(metrics: PageMetrics): { breaks: PageBreakPoint[]; end: number } {
    const units = this.units();
    const stride = metrics.height + metrics.gap;
    const breaks: PageBreakPoint[] = [];
    let page = 0;
    /** Natural offset of what is shown at the top of the current page. */
    let start = 0;
    const breakAt = (pos: number, kind: BreakKind, offset: number, columns?: number) => {
      const position = page * stride + (offset - start);
      const next = Math.max(page + 1, Math.ceil((position - TOLERANCE) / stride));
      breaks.push({ pos, kind, height: next * stride - position, page: next, ...(columns ? { columns } : {}) });
      page = next;
      start = offset;
    };
    let isForced = false;
    units.forEach((unit, index) => {
      if (isForced) { breakAt(unit.breakPos, unit.kind, unit.top, unit.columns); isForced = false; }
      if (unit.isPageBreak) { isForced = true; return; }
      let from = unit.text?.from ?? 0;
      while (unit.bottom - start > metrics.contentHeight + TOLERANCE) {
        const line = unit.text && this.lineToBreakAt(unit.text, from, start + metrics.contentHeight, start);
        if (line) {
          breakAt(line.pos, 'inline', line.top);
          from = line.pos;
          continue;
        }
        const isAtPageTop = unit.top - start <= TOLERANCE;
        if (isAtPageTop || from !== (unit.text?.from ?? 0)) break; // taller than a page: nothing more to do
        // A heading right above goes along, unless it already opens the page.
        let first = index;
        while (first > 0 && units[first - 1].isHeading && units[first - 1].top - start > TOLERANCE) first -= 1;
        if (first === 0 || units[first].top - start <= TOLERANCE) first = index;
        breakAt(units[first].breakPos, units[first].kind, units[first].top, units[first].columns);
      }
    });
    const last = units[units.length - 1];
    return { breaks, end: isForced ? page * stride + 1 : page * stride + (last ? last.bottom - start : 0) };
  }

  /** The pieces of the document from top to bottom, at their natural offsets. */
  private units(): Unit[] {
    const { view, scale } = this;
    const origin = view.dom.getBoundingClientRect().top;
    const units: Unit[] = [];
    const add = (pos: number, breakPos: number, extra: Partial<Unit> = {}) => {
      const element = view.nodeDOM(pos);
      if (!(element instanceof HTMLElement)) return;
      const box = element.getBoundingClientRect();
      units.push({ top: (box.top - origin) / scale, bottom: (box.bottom - origin) / scale, breakPos, kind: 'block', ...extra });
    };
    // `firstBreak`: the first child starts where its parent does, so the break goes before the parent.
    const walk = (node: ProseMirrorNode, start: number, firstBreak: number | null) => {
      node.forEach((child, offset, index) => {
        const pos = start + offset;
        const breakPos = index === 0 && firstBreak !== null ? firstBreak : pos;
        if (child.isTextblock) {
          const element = view.nodeDOM(pos);
          add(pos, breakPos, {
            isHeading: child.type.name === 'heading' || !!child.attrs.variant,
            text: { from: pos + 1, to: pos + 1 + child.content.size, element: element instanceof HTMLElement ? element : null },
          });
        } else if (child.type.name === 'table') {
          let columns = 0;
          child.firstChild?.forEach((cell) => { columns += Number(cell.attrs.colspan) || 1; });
          child.forEach((_row, rowOffset, rowIndex) => {
            const rowPos = pos + 1 + rowOffset;
            add(rowPos, rowIndex === 0 ? breakPos : rowPos, { kind: rowIndex === 0 ? 'block' : 'row', columns });
          });
        } else if (child.type.name === 'pageBreak') add(pos, breakPos, { isPageBreak: true });
        else if (child.isLeaf) add(pos, breakPos);
        else walk(child, pos + 1, breakPos);
      });
    };
    walk(view.state.doc, 0, null);
    return units;
  }

  /** Position and natural box of the character at `pos`. */
  private at(pos: number, origin: number) {
    const box = this.view.coordsAtPos(pos, 1);
    return { left: box.left, top: (box.top - origin) / this.scale, bottom: (box.bottom - origin) / this.scale };
  }

  /**
   * Where to break a paragraph whose text goes past `limit`: the start of its first line that does not fit, one line
   * earlier when it would be alone on the next page. Null when the whole paragraph should move instead.
   */
  private lineToBreakAt(text: NonNullable<Unit['text']>, from: number, limit: number, pageStart: number): { pos: number; top: number } | null {
    const origin = this.view.dom.getBoundingClientRect().top;
    const at = (pos: number) => this.at(pos, origin);
    const sameLine = (a: ReturnType<typeof at>, b: ReturnType<typeof at>) =>
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.4 * Math.min(a.bottom - a.top, b.bottom - b.top);
    const lineStart = (pos: number): number => {
      let start = pos;
      let box = at(start);
      while (start > from) {
        const before = at(start - 1);
        if (!sameLine(before, box)) break;
        start -= 1; box = before;
      }
      return start;
    };
    const lineTop = (pos: number): number => {
      const box = at(pos);
      const middle = (box.top + box.bottom) / 2;
      return middle - Math.max(lineHeight, box.bottom - box.top) / 2;
    };
    if (text.to <= from || at(text.to).bottom <= limit) return null;
    const lineHeight = text.element ? parseFloat(getComputedStyle(text.element).lineHeight) || 0 : 0;
    let low = from;
    let high = text.to;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (at(middle).bottom > limit) high = middle; else low = middle + 1;
    }
    let pos = lineStart(low);
    if (pos <= from) return null;
    // One line alone on the next page: take the line above along.
    if (sameLine(at(pos), at(text.to))) pos = lineStart(pos - 1);
    if (pos <= from) return null;
    // One line alone at the bottom of this page: move the whole paragraph, unless it opens the page.
    const first = at(from);
    if (from === text.from && sameLine(first, at(pos - 1)) && first.top - pageStart > lineHeight) return null;
    return { pos, top: lineTop(pos) };
  }
}

export const PaginationExtension = Extension.create<Options>({
  name: 'pagination',
  addOptions: () => ({ metrics: null, onPages: () => undefined, onReady: () => undefined }),
  addProseMirrorPlugins() {
    const { options } = this;
    return [new Plugin<PaginationState>({
      key,
      state: {
        init: () => ({ decorations: DecorationSet.empty, breaks: [] }),
        apply: (transaction, value) => {
          const breaks = transaction.getMeta(key) as PageBreakPoint[] | undefined;
          if (breaks) return { breaks, decorations: DecorationSet.create(transaction.doc, breaks.map(spacer)) };
          if (!transaction.docChanged) return value;
          return {
            decorations: value.decorations.map(transaction.mapping, transaction.doc),
            breaks: value.breaks.map((point) => ({ ...point, pos: transaction.mapping.map(point.pos, -1) })),
          };
        },
      },
      props: { decorations: (state) => key.getState(state)?.decorations },
      view: (view) => new Layout(view, options),
    })];
  },
});
