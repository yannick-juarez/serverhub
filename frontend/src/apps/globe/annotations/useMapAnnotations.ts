import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createServerDirectory, getAssetsRoot, listServerDirectory, readServerFile, uploadServerFiles, writeServerFile, type ServerFileEntry } from "../../../api/files";
import { environmentStorage } from "../../../core/environments/storage";
import { useToaster } from "../../../ui/toaster-context";
import { useHistory } from "../../notes/diagram/useHistory";
import {
  ANNOTATION_COLORS, EMPTY_MAP, MAP_EXTENSION, isMapFile, mapName, newId, nextName, parseMap, serializeMap,
  type Annotation, type AnnotationTool, type CoordinateFormat, type MapDocument,
} from "./model";

const DRAFT_KEY = "globeMapDraft", OPEN_KEY = "globeOpenMap", FOLDER_KEY = "globeMapFolder", FORMAT_KEY = "globeCoordinateFormat";
const MAX_BYTES = 20 * 1024 * 1024;
const SAVE_DELAY = 700;

/** An open map file. Writes go through `queue`, one at a time and in order. */
type MapFile = { path: string; saved: string; clean: MapDocument; conflict: boolean; queue: Promise<void> };
/** Work not on the server yet, kept while the page is loaded: leaving the app before a save ends (or after it failed) loses nothing. */
const unsaved = new Map<string, { file: MapFile; document: MapDocument }>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (event) => { if (unsaved.size) event.preventDefault(); });
}

export type MapStatus = { state: "loading" | "saving" | "saved" | "conflict" | "error"; message?: string };
const messageOf = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback;

function readDraft(): MapDocument {
  try {
    const text = environmentStorage.getItem(DRAFT_KEY);
    return text ? parseMap(text) : EMPTY_MAP;
  } catch { return EMPTY_MAP; }
}

/** The map being annotated on the globe: its file, its history, and what is selected. `filesEnabled`: the Files app is available. */
export function useMapAnnotations({ filesEnabled, requestedPath, onRequestHandled }: {
  filesEnabled: boolean; requestedPath: string | null; onRequestHandled: () => void;
}) {
  const toaster = useToaster();
  const [initialPath] = useState(() => filesEnabled ? requestedPath ?? environmentStorage.getItem(OPEN_KEY) : null);
  const [initialDocument] = useState(() => initialPath ? EMPTY_MAP : readDraft());
  const history = useHistory<MapDocument>(initialDocument);
  const { present: document, presentRef, commit, undo, redo, reset, canUndo, canRedo } = history;
  const [file, setFile] = useState<MapFile | null>(null);
  const fileRef = useRef<MapFile | null>(null);
  const [status, setStatus] = useState<MapStatus>({ state: initialPath ? "loading" : "saved" });
  /** The draft as stored: only a change writes it again. */
  const cleanDraft = useRef(initialDocument);
  const request = useRef(0);

  const [annotating, setAnnotatingState] = useState(false);
  const [tool, setTool] = useState<AnnotationTool>("select");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** Annotation whose name should take the keyboard in the panel. */
  const [namingId, setNamingId] = useState<string | null>(null);
  const [color, setColor] = useState(ANNOTATION_COLORS[0]);
  const [visible, setVisible] = useState(true);
  const [panelOpen, setPanelOpen] = useState(() => window.innerWidth >= 640);
  const [format, setFormatState] = useState<CoordinateFormat>(() => localStorage.getItem(FORMAT_KEY) === "dms" ? "dms" : "decimal");
  const setFormat = useCallback((value: CoordinateFormat) => { localStorage.setItem(FORMAT_KEY, value); setFormatState(value); }, []);
  const setAnnotating = useCallback((value: boolean) => {
    setAnnotatingState(value);
    setTool("select");
    if (value) setVisible(true);
    else setSelectedId(null);
  }, []);

  // ── Files of the maps folder ──
  const [folder, setFolder] = useState<string | null>(null);
  const [files, setFiles] = useState<ServerFileEntry[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const loadFiles = useCallback(async () => {
    if (!filesEnabled) return;
    setFilesLoading(true);
    try {
      const root = await getAssetsRoot();
      // A folder chosen when Files still opened the server is no longer reachable.
      const stored = environmentStorage.getItem(FOLDER_KEY);
      const chosen = stored?.startsWith(`${root}/`) || stored === root ? stored : null;
      const target = chosen ?? `${root}/Maps`;
      setFolder(target);
      // The default folder is only created with the first map: looked for before being listed.
      const exists = !!chosen || (await listServerDirectory(root || "/")).some((entry) => entry.isDirectory && entry.name === "Maps");
      const entries = exists ? await listServerDirectory(target) : [];
      setFiles(entries.filter((entry) => !entry.isDirectory && isMapFile(entry.name)));
    } catch { setFiles([]); } finally { setFilesLoading(false); }
  }, [filesEnabled]);
  useEffect(() => { void loadFiles(); }, [loadFiles]);

  // ── Saving ──
  const save = useCallback((target: MapFile, value: MapDocument) => {
    unsaved.set(target.path, { file: target, document: value });
    const report = (next: MapStatus) => { if (fileRef.current === target) setStatus(next); };
    target.queue = target.queue.then(async () => {
      // The user must first choose between two versions.
      if (target.conflict) { report({ state: "conflict" }); return; }
      // A newer version is waiting.
      if (unsaved.get(target.path)?.document !== value) return;
      report({ state: "saving" });
      try {
        const text = serializeMap(value);
        const current = (await readServerFile(target.path, MAX_BYTES)).content;
        if (current !== target.saved && current !== text) {
          target.conflict = true;
          report({ state: "conflict" });
          return;
        }
        if (current !== text) await writeServerFile(target.path, text);
        target.saved = text;
        target.clean = value;
        if (unsaved.get(target.path)?.document === value) {
          unsaved.delete(target.path);
          report({ state: "saved" });
        }
      } catch (error) {
        report({ state: "error", message: messageOf(error, "The map could not be saved.") });
      }
    });
  }, []);
  const saveNow = useCallback(() => {
    const target = fileRef.current;
    if (target && (presentRef.current !== target.clean || unsaved.has(target.path))) save(target, presentRef.current);
  }, [presentRef, save]);

  useEffect(() => {
    if (!file) {
      if (document === cleanDraft.current || status.state === "loading") return;
      cleanDraft.current = document;
      try {
        if (document.annotations.length || document.unsupported.length) environmentStorage.setItem(DRAFT_KEY, serializeMap(document));
        else environmentStorage.removeItem(DRAFT_KEY);
      } catch { toaster.error("This map is too large to stay in the browser", { description: "Save it to a file.", id: "globe-map-draft" }); }
      return;
    }
    if (document === file.clean && !unsaved.has(file.path)) return;
    unsaved.set(file.path, { file, document });
    const timer = window.setTimeout(() => save(file, document), SAVE_DELAY);
    return () => window.clearTimeout(timer);
  }, [document, file, save, status.state, toaster]);
  // Leaving the globe saves right away instead of waiting for the delay.
  const opened = useRef(false);
  useEffect(() => () => {
    request.current++;
    opened.current = false;
    const pending = fileRef.current && unsaved.get(fileRef.current.path);
    if (pending) save(pending.file, pending.document);
  }, [save]);

  // ── Opening ──
  const attach = useCallback((target: MapFile | null) => {
    fileRef.current = target;
    setFile(target);
    setStatus(target?.conflict ? { state: "conflict" } : { state: "saved" });
    if (target) environmentStorage.setItem(OPEN_KEY, target.path);
    else environmentStorage.removeItem(OPEN_KEY);
  }, []);
  const show = useCallback((target: MapFile | null, value: MapDocument) => {
    attach(target);
    if (!target) cleanDraft.current = value;
    reset(value);
    setSelectedId(null);
    setTool("select");
    setVisible(true);
  }, [attach, reset]);

  const openFile = useCallback(async (path: string) => {
    if (fileRef.current?.path !== path) saveNow();
    const ticket = ++request.current;
    const kept = unsaved.get(path);
    if (kept) { show(kept.file, kept.document); return; }
    setStatus({ state: "loading" });
    try {
      const { content } = await readServerFile(path, MAX_BYTES);
      if (ticket !== request.current) return;
      const value = parseMap(content);
      show({ path, saved: content, clean: value, conflict: false, queue: Promise.resolve() }, value);
      if (value.unsupported.length) toaster.info(`${value.unsupported.length} feature${value.unsupported.length > 1 ? "s" : ""} of this map cannot be drawn`, { description: "They stay in the file." });
    } catch (error) {
      if (ticket !== request.current) return;
      // The previous map (or the draft) stays open.
      if (!fileRef.current) show(null, readDraft());
      else setStatus({ state: unsaved.has(fileRef.current.path) ? "saving" : "saved" });
      toaster.error(`Unable to open ${mapName(path)}`, { description: messageOf(error, "The file could not be read.") });
    }
  }, [saveNow, show, toaster]);
  const closeFile = useCallback(() => { saveNow(); request.current++; show(null, readDraft()); }, [saveNow, show]);

  useEffect(() => {
    if (requestedPath) {
      onRequestHandled();
      if (filesEnabled) void openFile(requestedPath);
    } else if (!opened.current && initialPath) void openFile(initialPath);
    opened.current = true;
  }, [requestedPath, onRequestHandled, filesEnabled, initialPath, openFile]);

  /** Writes a new file (never over another one) and opens it: an empty map, or the one on screen. */
  const createFile = useCallback(async (name: string, directory: string, content: "empty" | "current") => {
    const target = directory.trim().replace(/\/+$/, "") || "/";
    await createServerDirectory(target);
    const taken = new Set((await listServerDirectory(target)).map((entry) => entry.name.toLowerCase()));
    let fileName = `${name}${MAP_EXTENSION}`;
    for (let index = 2; taken.has(fileName.toLowerCase()); index++) fileName = `${name} ${index}${MAP_EXTENSION}`;
    const value = content === "current" ? presentRef.current : EMPTY_MAP;
    const text = serializeMap(value);
    const [path] = await uploadServerFiles(target, [new File([text], fileName, { type: "application/json" })]);
    if (content === "current" && !fileRef.current) environmentStorage.removeItem(DRAFT_KEY);
    else saveNow();
    request.current++;
    environmentStorage.setItem(FOLDER_KEY, target);
    const created: MapFile = { path, saved: text, clean: value, conflict: false, queue: Promise.resolve() };
    // The map on screen carries on in its new file, with its history and selection.
    if (content === "current") attach(created);
    else show(created, value);
    void loadFiles();
  }, [attach, loadFiles, presentRef, saveNow, show]);

  /** The file changed elsewhere: keep this version, or drop it for the one on the server. */
  const resolveConflict = useCallback(async (keep: "mine" | "theirs") => {
    const target = fileRef.current;
    if (!target) return;
    if (keep === "theirs") {
      unsaved.delete(target.path);
      await openFile(target.path);
      return;
    }
    try {
      target.saved = (await readServerFile(target.path, MAX_BYTES)).content;
      target.conflict = false;
      save(target, presentRef.current);
    } catch (error) { toaster.error("Unable to save the map", { description: messageOf(error, "The file could not be read.") }); }
  }, [openFile, presentRef, save, toaster]);

  // ── Editing ──
  const change = useCallback((edit: (annotations: Annotation[]) => Annotation[], coalesce?: string) => {
    commit({ ...presentRef.current, annotations: edit(presentRef.current.annotations) }, coalesce);
  }, [commit, presentRef]);
  const add = useCallback((shape: Pick<Annotation, "kind" | "points" | "radius">, options: Partial<Annotation> = {}) => {
    const item: Annotation = {
      id: newId(), name: nextName(presentRef.current.annotations, shape.kind), note: "", color, details: shape.kind === "line", hidden: false, ...shape, ...options,
    };
    change((annotations) => [...annotations, item]);
    setSelectedId(item.id);
    return item.id;
  }, [change, color, presentRef]);
  const update = useCallback((item: Annotation, coalesce?: string) => {
    change((annotations) => annotations.map((other) => other.id === item.id ? item : other), coalesce);
  }, [change]);
  const remove = useCallback((id: string) => {
    change((annotations) => annotations.filter((item) => item.id !== id));
  }, [change]);

  /** Selects an annotation and shows its details, `naming` its name ready to be typed. */
  const openDetails = useCallback((id: string, naming = false) => {
    if (!annotating) setAnnotating(true);
    setTool("select");
    setSelectedId(id);
    setPanelOpen(true);
    if (naming) setNamingId(id);
  }, [annotating, setAnnotating]);
  const namingDone = useCallback(() => setNamingId(null), []);

  const { annotations } = document;
  const selected = useMemo(() => annotations.find((item) => item.id === selectedId) ?? null, [annotations, selectedId]);
  return useMemo(() => ({
    document, annotations, selected, select: setSelectedId, openDetails, namingId, namingDone, add, update, remove, undo, redo, canUndo, canRedo,
    annotating, setAnnotating, tool, setTool, color, setColor, visible, setVisible, panelOpen, setPanelOpen, format, setFormat,
    filesEnabled, filePath: file?.path ?? null, status, folder, files, filesLoading, loadFiles, openFile, closeFile, createFile, saveNow, resolveConflict,
  }), [document, annotations, selected, openDetails, namingId, namingDone, add, update, remove, undo, redo, canUndo, canRedo, annotating, setAnnotating, tool, color, visible, panelOpen, format, setFormat,
    filesEnabled, file, status, folder, files, filesLoading, loadFiles, openFile, closeFile, createFile, saveNow, resolveConflict]);
}
export type MapAnnotations = ReturnType<typeof useMapAnnotations>;
