import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { EditorContent, useEditor } from '@tiptap/react';
import { LuDownload, LuMaximize2, LuMinimize2, LuMinus, LuPin, LuPinOff, LuPlus } from 'react-icons/lu';
import type { Note } from '../../../api/notes';
import { ContextMenuButton, type ContextMenuItems } from '../../../ui/ContextMenu';
import IconButton from '../../../ui/IconButton';
import ScrollArea from '../../../ui/ScrollArea';
import Select from '../../../ui/Select';
import Skeleton from '../../../ui/Skeleton';
import { useToaster } from '../../../ui/toaster-context';
import DocumentToolbar from './DocumentToolbar';
import FindBar from './FindBar';
import PageSetupDialog from './PageSetupDialog';
import './document.css';
import { documentExtensions } from './extensions';
import { downloadBlob, preparePicture } from './files';
import { fontFamiliesOf } from './fonts';
import {
  describeDocument, documentFileName, pageMetrics, parseDocument, serializeDocument, type ContentNode, type PageSetup,
} from './model';
import { PaginationExtension, type Pagination } from './pagination';
import { printPaper, type PaperView } from './print';
import { SearchExtension } from './search';

export type DocumentCommand = 'pdf' | 'docx' | 'print' | 'page-setup' | 'find' | 'picture' | 'page-break';
export type DocumentEditorHandle = { focus: () => void; run: (command: DocumentCommand) => void };

const ZOOM_KEY = 'notes_document_zoom';
const ZOOMS = ['50', '75', '100', '125', '150', '200'];
const EMIT_DELAY = 250;
const countWords = (doc: ProseMirrorNode): number => doc.textBetween(0, doc.content.size, ' ', ' ').match(/[\p{L}\p{N}]+(?:['’\-.][\p{L}\p{N}]+)*/gu)?.length ?? 0;
const errorMessage = (error: unknown): string => error instanceof Error ? error.message : 'The operation could not be completed.';

/** The part of a header or footer line for one page. */
function Running({ parts, style, page }: { parts: Array<string | undefined>; style: CSSProperties; page: number }) {
  if (!parts.some(Boolean)) return null;
  return <div className="doc-running" data-page={page} style={style}>{parts.map((part, index) => <span key={index}>{part}</span>)}</div>;
}

type Props = {
  note: Note; body: string; readOnly?: boolean; menuItems: ContextMenuItems;
  /** The document takes the whole app: folders and list are hidden. */
  focused: boolean; onToggleFocused: () => void;
  onChange: (body: string) => void; onTogglePin: () => void;
};

/** A word processor on paper pages: what is on screen is what is printed and exported. */
const DocumentEditor = forwardRef<DocumentEditorHandle, Props>(function DocumentEditor({ note, body, readOnly = false, menuItems, focused, onToggleFocused, onChange, onTogglePin }, ref) {
  const toaster = useToaster();
  const [initial] = useState(() => parseDocument(body));
  const [title, setTitle] = useState(initial.title);
  const [page, setPage] = useState(initial.page);
  const metrics = useMemo(() => pageMetrics(page), [page]);
  const [pages, setPages] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const [words, setWords] = useState(0);
  const [isSettingUp, setSettingUp] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [find, setFind] = useState(0);
  const [exporting, setExporting] = useState<string | null>(null);
  const [fontsReady, setFontsReady] = useState(false);
  const paperRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pictureRef = useRef<HTMLInputElement>(null);
  const paginationRef = useRef<Pagination | null>(null);

  // ── Saving ───────────────────────────────────────────────────────────────
  // The editor owns the text while it is open. Changes go up as one JSON body, shortly after the last one.
  const latest = useRef({ title: initial.title, page: initial.page, content: null as ProseMirrorNode | null });
  const sentRef = useRef(body);
  const timerRef = useRef<number | undefined>(undefined);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const flush = useCallback(() => {
    if (timerRef.current === undefined) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = undefined;
    const { content, ...rest } = latest.current;
    const next = serializeDocument({ version: 1, ...rest, content: content ? content.toJSON() as ContentNode : parseDocument(sentRef.current).content });
    if (next === sentRef.current) return;
    sentRef.current = next;
    onChangeRef.current(next);
  }, []);
  const schedule = useCallback(() => {
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => { flush(); if (latest.current.content) setWords(countWords(latest.current.content)); }, EMIT_DELAY);
  }, [flush]);
  // Before the page's own listeners (registered later), so nothing typed at the last moment is missed.
  useEffect(() => {
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('beforeunload', flush);
    return () => {
      document.removeEventListener('visibilitychange', flush);
      window.removeEventListener('beforeunload', flush);
      flush();
    };
  }, [flush]);

  // ── Pictures ─────────────────────────────────────────────────────────────
  const insertPicturesRef = useRef<(files: File[], position?: number) => void>(() => undefined);
  const pictureFiles = (list: FileList | undefined | null) => [...(list ?? [])].filter((file) => file.type.startsWith('image/'));

  const extensions = useMemo(() => [
    ...documentExtensions('Start writing…'), SearchExtension,
    PaginationExtension.configure({ metrics: pageMetrics(initial.page), onPages: setPages, onReady: (pagination: Pagination) => { paginationRef.current = pagination; } }),
  ], [initial]);
  const editor = useEditor({
    extensions, content: initial.content, editable: !readOnly,
    editorProps: {
      attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Document text', spellcheck: 'true' },
      handlePaste: (_view, event) => {
        const files = pictureFiles(event.clipboardData?.files);
        // Word also puts a picture of the text on the clipboard: the text itself is better.
        if (!files.length || event.clipboardData?.getData('text/plain').trim()) return false;
        insertPicturesRef.current(files);
        return true;
      },
      handleDrop: (view, event) => {
        const files = pictureFiles(event.dataTransfer?.files);
        if (!files.length) return false;
        event.preventDefault();
        insertPicturesRef.current(files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
        return true;
      },
    },
    onUpdate: ({ editor: current, transaction }) => {
      // The empty line kept at the end of a document is not an edit of its own.
      if (!transaction.docChanged) return;
      latest.current.content = current.state.doc;
      schedule();
    },
  }, [extensions]);

  useEffect(() => { if (editor) setWords(countWords(editor.state.doc)); }, [editor]);
  useEffect(() => { editor?.setEditable(!readOnly, false); }, [editor, readOnly]);
  // Another version was loaded from the server (after a conflict): show it.
  useEffect(() => {
    if (!editor || body === sentRef.current) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = undefined;
    sentRef.current = body;
    const next = parseDocument(body);
    setTitle(next.title); setPage(next.page);
    editor.commands.setContent(next.content, { emitUpdate: false });
    latest.current = { title: next.title, page: next.page, content: editor.state.doc };
  }, [body, editor]);

  insertPicturesRef.current = (files, position) => {
    void (async () => {
      for (const file of files) {
        try {
          const src = await preparePicture(file);
          if (!editor || editor.isDestroyed) return;
          const image = { type: 'image', attrs: { src, alt: '' } };
          if (position !== undefined) editor.chain().focus().insertContentAt(position, image).run();
          else editor.chain().focus().insertContent(image).run();
        } catch (error) { toaster.error('The picture could not be added.', { description: errorMessage(error) }); }
      }
    })();
  };

  // ── Zoom ─────────────────────────────────────────────────────────────────
  const [zoom, setZoomState] = useState(() => { const value = localStorage.getItem(ZOOM_KEY); return value && ZOOMS.includes(value) ? value : 'fit'; });
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setRoom(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const fit = room ? Math.max(0.3, Math.min(1.2, (room - 48) / metrics.width)) : 1;
  const scale = zoom === 'fit' ? fit : Number(zoom) / 100;
  const setZoom = (value: string) => { setZoomState(value); localStorage.setItem(ZOOM_KEY, value); };
  const stepZoom = (step: 1 | -1) => {
    const percent = Math.round(scale * 100);
    const next = step > 0 ? ZOOMS.find((value) => Number(value) > percent) : [...ZOOMS].reverse().find((value) => Number(value) < percent);
    if (next) setZoom(next);
  };

  useEffect(() => { paginationRef.current?.setScale(scale); }, [scale, editor]);
  useEffect(() => { paginationRef.current?.setMetrics(metrics); }, [metrics, editor]);

  // The page is measured with its real fonts from the start, rather than laid out twice.
  useEffect(() => {
    let active = true;
    const wanted = [...fontFamiliesOf(initial.content)].flatMap((family) => ['', 'bold ', 'italic '].map((style) => document.fonts.load(`${style}11pt ${family}`)));
    const timeout = new Promise((resolve) => { window.setTimeout(resolve, 1500); });
    void Promise.race([Promise.allSettled(wanted), timeout]).then(() => { if (active) setFontsReady(true); });
    return () => { active = false; };
  }, [initial]);

  // ── Exports ──────────────────────────────────────────────────────────────
  const reveal = useCallback((element: HTMLElement) => {
    const area = scrollRef.current;
    if (!area) return;
    const box = element.getBoundingClientRect();
    const view = area.getBoundingClientRect();
    if (box.top < view.top + 40 || box.bottom > view.bottom - 40) area.scrollTop += box.top - view.top - view.height / 3;
  }, []);
  const documentTitle = () => describeDocument({ version: 1, title, page, content: editor?.getJSON() as ContentNode ?? initial.content }).title;
  const paperView = async (): Promise<PaperView> => {
    await document.fonts.ready;
    paginationRef.current?.layoutNow();
    // The number of pages is drawn by React.
    await new Promise<void>((resolve) => { window.setTimeout(resolve, 60); });
    const paper = paperRef.current;
    if (!paper) throw new Error('The document is not displayed.');
    return { paper, metrics, scale, pages: Number(paper.dataset.pages) || 1 };
  };
  const working = async (label: string, task: () => Promise<void>) => {
    if (exporting || !editor) return;
    setExporting(label);
    try { await task(); } catch (error) { toaster.error('The export failed.', { description: errorMessage(error) }); } finally { setExporting(null); }
  };
  const run = (command: DocumentCommand) => {
    switch (command) {
      case 'pdf': return void working('PDF', async () => {
        const name = documentTitle();
        const { exportPdf } = await import('./pdf');
        downloadBlob(new Blob([await exportPdf(await paperView(), { title: name }) as BlobPart], { type: 'application/pdf' }), documentFileName(name, 'pdf'));
      });
      case 'docx': return void working('Word file', async () => {
        const name = documentTitle();
        const { exportDocx } = await import('./docx');
        downloadBlob(await exportDocx({ version: 1, title: name, page, content: editor!.getJSON() as ContentNode }), documentFileName(name, 'docx'));
      });
      case 'print': return void working('Printing', async () => { await printPaper(await paperView()); });
      case 'page-setup': if (!readOnly) setSettingUp(true); return;
      case 'find': setFind((value) => value + 1); return;
      case 'picture': if (!readOnly) pictureRef.current?.click(); return;
      case 'page-break': if (!readOnly) editor?.chain().focus().insertPageBreak().run();
    }
  };
  const runRef = useRef(run);
  runRef.current = run;
  useImperativeHandle(ref, () => ({ focus: () => editor?.commands.focus('end'), run: (command) => runRef.current(command) }), [editor]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || document.querySelector('[role="dialog"]:not([data-popover]), [role="alertdialog"]')) return;
      const key = event.key.toLowerCase();
      if (key === 'f') { event.preventDefault(); runRef.current('find'); }
      else if (key === 'p') { event.preventDefault(); runRef.current('print'); }
      else if (key === 's') { event.preventDefault(); flush(); }
      else if (key === 'k' && !readOnly && event.target instanceof HTMLElement && event.target.isContentEditable) { event.preventDefault(); event.stopPropagation(); setLinkOpen(true); }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [flush, readOnly]);

  // ── Pages ────────────────────────────────────────────────────────────────
  const stride = metrics.height + metrics.gap;
  const height = pages * stride - metrics.gap;
  const side = { left: metrics.margins.left, width: metrics.contentWidth };
  const tool = 'border-transparent text-gray-300 hover:border-white/10 hover:bg-white/5 hover:text-white disabled:opacity-30';

  return <div className="flex h-full min-h-0 flex-col">
    <div className="flex shrink-0 items-center gap-1 pb-1.5">
      <input aria-label="Document name" value={title} maxLength={200} readOnly={readOnly} placeholder="Untitled document"
        onChange={(event) => { setTitle(event.target.value); latest.current.title = event.target.value; latest.current.content ??= editor?.state.doc ?? null; schedule(); }}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); editor?.commands.focus('start'); } }}
        className="h-8 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 text-sm font-semibold text-white placeholder:font-normal placeholder:text-gray-500 hover:border-white/10 focus:border-white/20 focus:bg-white/5 focus:outline-none" />
      <button type="button" disabled={!!exporting || !editor} aria-busy={!!exporting} onClick={() => run('pdf')} title="Download as PDF"
        className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 text-xs font-semibold text-gray-200 transition hover:bg-white/10 disabled:opacity-50">
        <LuDownload aria-hidden="true" className="h-3.5 w-3.5" /> {exporting ? `${exporting}…` : 'PDF'}
      </button>
      <IconButton icon={note.pinned ? <LuPinOff /> : <LuPin />} disabled={readOnly || note.access !== 'owner'} aria-label={note.pinned ? 'Unpin document' : 'Pin document'} title={note.pinned ? 'Unpin' : 'Pin'} aria-pressed={note.pinned}
        onClick={onTogglePin} sizeClassName="h-7 w-7" className={note.pinned ? 'border-yellow-400/30 bg-yellow-400/10 text-yellow-300' : tool} />
      <IconButton icon={focused ? <LuMinimize2 /> : <LuMaximize2 />} aria-label={focused ? 'Show the library' : 'Hide the library'} title={focused ? 'Show folders and list' : 'Hide folders and list'} aria-pressed={focused}
        onClick={onToggleFocused} sizeClassName="h-7 w-7" className={tool} />
      <ContextMenuButton label="Document actions" items={[
        { label: 'Download as PDF', onSelect: () => run('pdf') }, { label: 'Download as Word (.docx)', onSelect: () => run('docx') }, { label: 'Print…', onSelect: () => run('print') },
        { type: 'separator' }, { label: 'Page setup…', disabled: readOnly, onSelect: () => run('page-setup') },
        ...(menuItems.length ? [{ type: 'separator' as const }, ...menuItems] : []),
      ]} />
    </div>
    {editor && <DocumentToolbar editor={editor} readOnly={readOnly} linkOpen={linkOpen} onLinkOpen={setLinkOpen} onInsertImage={() => run('picture')} />}
    {editor && find > 0 && <FindBar editor={editor} readOnly={readOnly} focusRequest={find} onReveal={reveal} onClose={() => setFind(0)} />}
    <ScrollArea label="Pages" inertia={false} focusable={false} scrollRef={scrollRef} className="flex-1 bg-neutral-900" contentClassName="min-w-fit px-6 py-6"
      onScroll={({ y }) => setCurrentPage(Math.max(1, Math.floor((y + (scrollRef.current?.clientHeight ?? 0) / 2 - 24) / (stride * scale)) + 1))}>
      {!fontsReady && <Skeleton className="mx-auto h-[60vh] w-full max-w-2xl" />}
      <div className={`mx-auto ${fontsReady ? '' : 'invisible h-0 overflow-hidden'}`} style={{ width: metrics.width * scale, height: fontsReady ? height * scale : 0 }}>
        <div ref={paperRef} data-pages={pages} className="doc-paper origin-top-left"
          style={{ width: metrics.width, height, transform: `scale(${scale})`, '--doc-page-content': `${metrics.contentHeight}px` } as CSSProperties}
          // A click on the margins or under the text writes there, as on any page.
          onMouseDown={(event) => { if (event.target === event.currentTarget || (event.target as HTMLElement).classList.contains('doc-sheet')) { event.preventDefault(); if (!readOnly) editor?.commands.focus('end'); } }}>
          {Array.from({ length: pages }, (_item, index) => <div key={index} className="doc-sheet" style={{ top: index * stride, width: metrics.width, height: metrics.height }} />)}
          <div className="doc-content" style={{ marginLeft: metrics.margins.left, width: metrics.contentWidth, top: metrics.margins.top }}>
            <EditorContent editor={editor} />
          </div>
          {Array.from({ length: pages }, (_item, index) => {
            const top = index * stride;
            const isBare = page.bareFirstPage && index === 0;
            const number = page.pageNumbers === 'none' ? undefined : String(index + 1);
            const footer = page.pageNumbers === 'left' ? [number, undefined, page.footer]
              : [page.footer, page.pageNumbers === 'center' ? number : undefined, page.pageNumbers === 'right' ? number : undefined];
            return <div key={index} aria-hidden="true">
              {index > 0 && <div className="doc-mask doc-mask--margin" style={{ top, height: metrics.margins.top - 1 }} />}
              <div className="doc-mask doc-mask--margin" style={{ top: top + metrics.height - metrics.margins.bottom + 1, height: metrics.margins.bottom - 1 }} />
              {index < pages - 1 && <div className="doc-mask doc-mask--gap" style={{ top: top + metrics.height, height: metrics.gap }} />}
              {!isBare && <Running page={index} parts={[page.header]} style={{ ...side, top: top + metrics.margins.top / 2 - 7 }} />}
              {!isBare && <Running page={index} parts={footer} style={{ ...side, top: top + metrics.height - metrics.margins.bottom / 2 - 7 }} />}
            </div>;
          })}
        </div>
      </div>
    </ScrollArea>
    <div className="flex shrink-0 items-center gap-3 border-t border-white/10 pt-1.5 text-[11px] tabular-nums text-gray-400">
      <span>Page {Math.min(currentPage, pages)} of {pages}</span>
      <span>{words.toLocaleString('en')} word{words === 1 ? '' : 's'}</span>
      <button type="button" disabled={readOnly} onClick={() => run('page-setup')} className="hidden rounded hover:text-white disabled:hover:text-gray-400 sm:inline" title="Page setup">
        {page.size === 'letter' ? 'US Letter' : page.size === 'legal' ? 'US Legal' : page.size.toUpperCase()}, {page.orientation}
      </button>
      <div className="ml-auto flex items-center gap-1">
        <IconButton icon={<LuMinus />} aria-label="Zoom out" title="Zoom out" sizeClassName="h-6 w-6" iconClassName="h-3.5 w-3.5" className={tool} onClick={() => stepZoom(-1)} />
        <Select label="Zoom" size="sm" className="w-28" align="end" searchable={false} value={zoom} onChange={setZoom}
          options={[{ value: 'fit', label: zoom === 'fit' ? `Fit (${Math.round(fit * 100)}%)` : 'Fit width' }, ...ZOOMS.map((value) => ({ value, label: `${value}%` }))]} />
        <IconButton icon={<LuPlus />} aria-label="Zoom in" title="Zoom in" sizeClassName="h-6 w-6" iconClassName="h-3.5 w-3.5" className={tool} onClick={() => stepZoom(1)} />
      </div>
    </div>
    <input ref={pictureRef} type="file" accept="image/*" multiple hidden onChange={(event) => { insertPicturesRef.current(pictureFiles(event.target.files)); event.target.value = ''; }} />
    {isSettingUp && <PageSetupDialog page={page} onClose={() => setSettingUp(false)} onSave={(next: PageSetup) => {
      setPage(next); latest.current.page = next; latest.current.content ??= editor?.state.doc ?? null; schedule();
    }} />}
  </div>;
});

export default DocumentEditor;
