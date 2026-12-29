import type { PageMetrics } from './model';

export type PaperView = { paper: HTMLElement; metrics: PageMetrics; pages: number; scale: number };

/**
 * Prints the pages exactly as they are on screen. Each sheet holds copies of the blocks that show on that page, at the
 * same place, plus its header and footer; `document.css` hides everything else while printing.
 */
export function printPaper({ paper, metrics, pages, scale }: PaperView): Promise<void> {
  const content = paper.querySelector<HTMLElement>('.ProseMirror');
  if (!content) return Promise.resolve();
  document.getElementById('doc-print')?.remove();
  const root = document.createElement('div');
  root.id = 'doc-print';
  const origin = paper.getBoundingClientRect().top;
  const blocks = [...content.children].map((element) => {
    const box = element.getBoundingClientRect();
    return { element, top: (box.top - origin) / scale, bottom: (box.bottom - origin) / scale };
  });
  const stride = metrics.height + metrics.gap;
  for (let page = 0; page < pages; page += 1) {
    const from = page * stride;
    const shown = blocks.filter((block) => block.bottom > from && block.top < from + metrics.height);
    const sheet = document.createElement('div');
    sheet.className = 'doc-paper doc-print-sheet';
    sheet.style.cssText = `width:${metrics.width}px;height:${metrics.height - 0.5}px;--doc-page-content:${metrics.contentHeight}px`;
    // The text area only: what overflows a page is cut there, as on screen.
    const area = document.createElement('div');
    area.style.cssText = `position:absolute;overflow:hidden;left:${metrics.margins.left - 40}px;width:${metrics.contentWidth + 80}px;top:${metrics.margins.top}px;height:${metrics.contentHeight + 1}px`;
    const flow = document.createElement('div');
    flow.className = 'doc-content';
    flow.style.cssText = `position:absolute;left:40px;width:${metrics.contentWidth}px;top:${(shown[0]?.top ?? from) - from - metrics.margins.top}px`;
    const inner = document.createElement('div');
    inner.className = 'ProseMirror';
    for (const { element } of shown) {
      const copy = element.cloneNode(true) as HTMLElement;
      copy.classList.remove('ProseMirror-selectednode', 'is-editor-empty');
      copy.querySelectorAll('.column-resize-handle').forEach((handle) => handle.remove());
      copy.querySelectorAll('.selectedCell, .doc-match').forEach((item) => item.classList.remove('selectedCell', 'doc-match', 'doc-match--current'));
      // The checked state is a property: copies only carry attributes.
      const boxes = element.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
      copy.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((box, index) => box.toggleAttribute('checked', boxes[index].checked));
      inner.append(copy);
    }
    flow.append(inner); area.append(flow); sheet.append(area);
    paper.querySelectorAll<HTMLElement>(`.doc-running[data-page="${page}"]`).forEach((line) => {
      const copy = line.cloneNode(true) as HTMLElement;
      copy.style.top = `${parseFloat(line.style.top) - from}px`;
      sheet.append(copy);
    });
    root.append(sheet);
  }
  const style = document.createElement('style');
  style.textContent = `@page { size: ${metrics.width / 96}in ${metrics.height / 96}in; margin: 0; }`;
  root.append(style);
  document.body.append(root);
  document.documentElement.classList.add('doc-printing');
  return new Promise((resolve) => {
    const done = () => {
      window.removeEventListener('afterprint', done);
      document.documentElement.classList.remove('doc-printing');
      root.remove();
      resolve();
    };
    window.addEventListener('afterprint', done);
    window.print();
  });
}
