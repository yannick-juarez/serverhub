import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import {
  HiOutlineAdjustmentsHorizontal, HiOutlineArchiveBox, HiOutlineArrowDownTray, HiOutlineArrowTopRightOnSquare,
  HiOutlineArrowUturnLeft, HiOutlineArrowUturnRight, HiOutlineArrowsPointingIn, HiOutlineArrowsRightLeft, HiOutlineArrowsUpDown,
  HiOutlineCamera, HiOutlineChevronDown, HiOutlineChevronLeft, HiOutlineChevronRight, HiOutlineClipboardDocument, HiOutlineDocument,
  HiOutlineDocumentDuplicate, HiOutlineEllipsisHorizontal, HiOutlineMagnifyingGlassMinus, HiOutlineMagnifyingGlassPlus,
  HiOutlineMusicalNote, HiOutlinePencilSquare, HiOutlineScissors, HiOutlineTrash, HiOutlineXMark,
} from "react-icons/hi2";
import Button from "../../ui/Button";
import EmptyState from "../../ui/EmptyState";
import ShortcutKey from "../../ui/ShortcutKey";
import { copyText } from "../../ui/clipboard";
import { useToaster } from "../../ui/toaster-context";
import {
  createMediaTicket, editMedia, mediaStreamUrl, EDITABLE_IMAGE_EXTENSIONS, type MediaEdit, type MediaTicket,
} from "../../api/media";
import { MediaViewerContext, getMediaKind, type MediaItem, type MediaViewerApi, type MediaViewerOptions } from "./context";
import CropView from "./CropView";
import ResizeView from "./ResizeView";
import { FILE_ACTIONS } from "./file-actions";

const TEXT_PREVIEW_BYTES = 512 * 1024;

const itemKey = (item: MediaItem) => `${item.source}:${item.path}`;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value.toFixed(value < 10 && unit > 0 ? 1 : 0)} ${units[unit]}`;
}

type TicketState = { status: "loading" } | { status: "ready"; ticket: MediaTicket } | { status: "error"; message: string };

function TextPreview({ url }: { url: string }) {
  const [text, setText] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { headers: { Range: `bytes=0-${TEXT_PREVIEW_BYTES - 1}` }, signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const total = Number(response.headers.get("content-range")?.split("/")[1] ?? 0);
        setTruncated(response.status === 206 && total > TEXT_PREVIEW_BYTES);
        setText(await response.text());
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Preview unavailable.");
      });
    return () => controller.abort();
  }, [url]);

  if (error) return <EmptyState title="Preview unavailable" description={error} />;
  if (text === null) return <p className="text-xs text-gray-400">Loading…</p>;
  return (
    <div className="h-full w-full max-w-5xl overflow-auto rounded-lg border border-white/10 bg-black p-4">
      <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-gray-300">{text}</pre>
      {truncated && <p className="mt-3 border-t border-white/10 pt-2 text-xs text-gray-500">Showing the first {formatBytes(TEXT_PREVIEW_BYTES)}. Download the file to read the rest.</p>}
    </div>
  );
}

/** Placeholder while a file is being fetched: a sweeping frame with the file's name, centred in the stage. */
function MediaLoader({ item, label = "Loading" }: { item: MediaItem; label?: string }) {
  return (
    <div role="status" className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
      <div className="media-loader flex aspect-[4/3] w-[min(32rem,70%)] max-h-full flex-col items-center justify-center gap-3 rounded-xl border border-white/10 bg-white/[0.03]">
        <span aria-hidden="true" className="h-6 w-6 animate-spin rounded-full border-2 border-white/15 border-t-white motion-reduce:animate-none" />
        <span className="max-w-[85%] truncate text-xs text-gray-300">{label} <span className="text-white">{item.name}</span></span>
        {item.size !== undefined && <span className="text-[11px] tabular-nums text-gray-500">{formatBytes(item.size)}</span>}
      </div>
    </div>
  );
}

function ImagePreview({ url, item, onSize }: { url: string; item: MediaItem; onSize: (size: { width: number; height: number }) => void }) {
  const [zoomed, setZoomed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  if (failed) return <EmptyState title="This image cannot be displayed" description="The format may not be supported by the browser." />;
  return (
    <div className={`flex h-full w-full ${zoomed ? "overflow-auto" : "items-center justify-center"}`}>
      {!loaded && <MediaLoader item={item} />}
      <img src={url} alt={item.name} onError={() => setFailed(true)} onClick={() => setZoomed((z) => !z)}
        onLoad={(event) => { setLoaded(true); onSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight }); }}
        className={`${zoomed ? "m-auto max-w-none cursor-zoom-out" : "max-h-full max-w-full cursor-zoom-in object-contain"} ${loaded ? "media-reveal" : "opacity-0"}`} />
      <button type="button" onClick={() => setZoomed((z) => !z)} aria-label={zoomed ? "Fit to screen" : "Actual size"}
        className="absolute bottom-4 right-4 rounded-lg border border-white/15 bg-black/70 p-2 text-gray-200 backdrop-blur transition hover:bg-white/10">
        {zoomed ? <HiOutlineMagnifyingGlassMinus aria-hidden="true" className="h-4 w-4" /> : <HiOutlineMagnifyingGlassPlus aria-hidden="true" className="h-4 w-4" />}
      </button>
    </div>
  );
}

function Preview({ item, state, videoRef, onImageSize }: {
  item: MediaItem;
  state: TicketState | undefined;
  videoRef: RefObject<HTMLVideoElement | null>;
  onImageSize: (size: { width: number; height: number }) => void;
}) {
  if (!state || state.status === "loading") return <MediaLoader item={item} label="Opening" />;
  if (state.status === "error") return <EmptyState title="This file cannot be opened" description={state.message} />;
  const url = mediaStreamUrl(state.ticket.ticket);
  const kind = state.ticket.kind ?? getMediaKind(item.name);
  switch (kind) {
    case "image":
      return <ImagePreview key={url} url={url} item={item} onSize={onImageSize} />;
    case "video":
      return <VideoPreview key={url} url={url} item={item} videoRef={videoRef} />;
    case "audio":
      return (
        <div className="flex w-full max-w-xl flex-col items-center gap-5 rounded-lg border border-white/10 bg-black p-8">
          <span aria-hidden="true" className="flex h-16 w-16 items-center justify-center rounded-xl border border-white/15 bg-white/5 text-gray-300">
            <HiOutlineMusicalNote className="h-8 w-8" />
          </span>
          <p className="max-w-full truncate text-sm font-medium text-white">{item.name}</p>
          <audio key={url} src={url} controls autoPlay className="w-full" />
        </div>
      );
    case "pdf":
      return <iframe key={url} title={item.name} src={url} className="h-full w-full max-w-5xl rounded-md border border-white/10 bg-white" />;
    case "text":
      return <TextPreview key={url} url={url} />;
    default:
      return <EmptyState icon={<HiOutlineDocument />} title="No preview for this file type" description="Download it to open it on your computer." />;
  }
}

function VideoPreview({ url, item, videoRef }: { url: string; item: MediaItem; videoRef: RefObject<HTMLVideoElement | null> }) {
  const [ready, setReady] = useState(false);
  return (
    <>
      {!ready && <MediaLoader item={item} />}
      <video ref={videoRef} src={url} controls autoPlay playsInline onLoadedData={() => setReady(true)} onError={() => setReady(true)}
        className={`max-h-full max-w-full rounded-md bg-black ${ready ? "media-reveal" : "opacity-0"}`} />
    </>
  );
}

/** Space taken by the platform chrome (environment banner on top, app dock on the left), followed live. */
function useChromeInsets() {
  const [insets, setInsets] = useState({ top: 0, left: 0 });
  useLayoutEffect(() => {
    const banner = document.querySelector<HTMLElement>('[data-app-chrome="banner"]');
    const dock = document.querySelector<HTMLElement>('[data-app-chrome="dock"]');
    const measure = () => setInsets({
      top: Math.max(0, banner?.getBoundingClientRect().bottom ?? 0),
      left: Math.max(0, dock?.getBoundingClientRect().right ?? 0),
    });
    measure();
    // The dock animates its width when it opens: the observer follows every step.
    const observer = new ResizeObserver(measure);
    if (banner) observer.observe(banner);
    if (dock) observer.observe(dock);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  return insets;
}

type Dialog = { type: "rename" | "compress" | "delete" } | null;

const MENU_ITEMS = "z-[1250] mt-1 min-w-52 rounded-lg border border-white/10 bg-zinc-950/95 p-1 text-white shadow-xl backdrop-blur-md focus:outline-none";
const MENU_ITEM = "flex w-full items-center gap-2.5 whitespace-nowrap rounded px-3 py-1.5 text-left text-xs data-[focus]:bg-white/10 data-[disabled]:opacity-40";
const MENU_LABEL = "px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-gray-500";

function ActionMenu({ label, icon, children, title }: { label?: string; icon: ReactNode; children: ReactNode; title: string }) {
  return (
    <Menu as="div" className="relative">
      <MenuButton as={Button} variant="secondary" size="sm" title={title} aria-label={label ? undefined : title}>
        {icon}{label && <> {label} <HiOutlineChevronDown aria-hidden="true" className="h-3 w-3" /></>}
      </MenuButton>
      <MenuItems modal={false} anchor="bottom end" className={MENU_ITEMS}>{children}</MenuItems>
    </Menu>
  );
}

function ActionItem({ icon, children, onClick, disabled, hint, danger }: {
  icon: ReactNode; children: ReactNode; onClick: () => void; disabled?: boolean; hint?: string; danger?: boolean;
}) {
  return (
    <MenuItem disabled={disabled}>
      <button type="button" onClick={onClick} className={`${MENU_ITEM} ${danger ? "text-[#eb6263]" : ""}`}>
        <span aria-hidden="true" className="h-4 w-4 shrink-0 [&>svg]:h-4 [&>svg]:w-4">{icon}</span>
        {children}
        {hint && <span className="ml-auto pl-4 font-mono text-[11px] text-gray-500">{hint}</span>}
      </button>
    </MenuItem>
  );
}

/** Small dialog drawn inside the viewer panel (platform modals sit below the viewer's layer). */
function InnerDialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div role="alertdialog" aria-modal="true" aria-label={title}
        className="toast-in w-full max-w-sm space-y-4 rounded-xl border border-white/15 bg-zinc-950 p-5 shadow-2xl">
        <p className="text-sm font-semibold text-white">{title}</p>
        {children}
      </div>
    </div>
  );
}

function NameForm({ initial, submitLabel, busy, onSubmit, onCancel }: {
  initial: string; submitLabel: string; busy: boolean; onSubmit: (value: string) => void; onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    // Select the base name so typing replaces it but keeps the extension.
    const dot = initial.indexOf(".", 1);
    input.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial]);
  const trimmed = value.trim();
  return (
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (trimmed && !trimmed.includes("/")) onSubmit(trimmed); }}>
      <input ref={inputRef} value={value} onChange={(event) => setValue(event.target.value)} disabled={busy} spellCheck={false}
        aria-label="Name"
        className="w-full rounded-md border border-white/10 bg-white/5 px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-white/30" />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button size="sm" type="submit" loading={busy} disabled={!trimmed || trimmed.includes("/") || trimmed === initial}>{submitLabel}</Button>
      </div>
    </form>
  );
}

const baseName = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
};
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

function Viewer({ items, index, onIndex, onClose, onItems, onChange }: {
  items: MediaItem[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
  /** Replaces the browsed list after a rename, delete or a new copy. */
  onItems: (items: MediaItem[], index: number) => void;
  /** Tells the page that opened the viewer that files changed on disk. */
  onChange?: () => void;
}) {
  const [tickets, setTickets] = useState<Record<string, TicketState>>({});
  const requested = useRef(new Set<string>());
  const closeRef = useRef<HTMLButtonElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const toaster = useToaster();
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  const [mode, setMode] = useState<"view" | "crop" | "resize">("view");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const item = items[index];
  const state = tickets[itemKey(item)];

  const request = useCallback((target: MediaItem | undefined) => {
    if (!target) return;
    const key = itemKey(target);
    if (requested.current.has(key)) return;
    requested.current.add(key);
    setTickets((prev) => ({ ...prev, [key]: { status: "loading" } }));
    createMediaTicket(target.source, target.path)
      .then((ticket) => setTickets((prev) => ({ ...prev, [key]: { status: "ready", ticket } })))
      .catch((error: unknown) => {
        requested.current.delete(key);
        setTickets((prev) => ({ ...prev, [key]: { status: "error", message: error instanceof Error ? error.message : "The file could not be opened." } }));
      });
  }, []);

  // Current item first, then its neighbours so browsing feels instant.
  useEffect(() => {
    request(items[index]);
    request(items[index + 1]);
    request(items[index - 1]);
  }, [items, index, request]);

  // Leaving an item drops its edit state.
  const currentKey = itemKey(item);
  useEffect(() => {
    setImageSize(null);
    setMode("view");
    setDialog(null);
  }, [currentKey]);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, []);

  const hasPrev = index > 0;
  const hasNext = index < items.length - 1;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Open menus handle their own keys (Esc closes the menu, not the viewer).
      if (document.querySelector('[role="menu"]')) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (busy) return;
        if (dialog) setDialog(null);
        else if (mode !== "view") setMode("view");
        else onClose();
        return;
      }
      if (dialog || mode !== "view") return;
      if (event.target instanceof HTMLElement && event.target.closest("video, audio, input, textarea")) return; // Arrows seek in media.
      if (event.key === "ArrowLeft" && hasPrev) { event.preventDefault(); onIndex(index - 1); }
      else if (event.key === "ArrowRight" && hasNext) { event.preventDefault(); onIndex(index + 1); }
    };
    // Capture phase, so page-level Esc handlers (back navigation) do not fire behind the viewer.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [index, hasPrev, hasNext, onIndex, onClose, dialog, mode, busy]);

  const ready = state?.status === "ready" ? state.ticket : null;
  const size = ready?.size ?? item.size;
  const kind = ready?.kind ?? getMediaKind(item.name);
  const extension = item.name.slice(item.name.lastIndexOf(".") + 1).toLowerCase();
  const editableImage = kind === "image" && EDITABLE_IMAGE_EXTENSIONS.includes(extension);
  const actions = FILE_ACTIONS[item.source];
  const chrome = useChromeInsets();

  /** Runs one operation with a loading toast that turns into its result. */
  const perform = async (loading: string, action: () => Promise<string>) => {
    setBusy(true);
    const id = toaster.loading(loading);
    try {
      const message = await action();
      toaster.show({ id, status: "success", title: message });
      onChange?.();
      return true;
    } catch (error) {
      toaster.show({ id, status: "error", title: error instanceof Error ? error.message : "The action failed." });
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** Saves an edited copy, shows it right after the original and opens it. */
  const edit = (loading: string, operation: MediaEdit) => void perform(loading, async () => {
    const result = await editMedia(item.source, item.path, operation);
    const copy: MediaItem = { source: item.source, path: result.path, name: result.name, size: result.size };
    onItems([...items.slice(0, index + 1), copy, ...items.slice(index + 1)], index + 1);
    setMode("view");
    return `${result.name} saved · ${formatBytes(result.size)}`;
  });

  const remove = () => void perform(`Deleting ${item.name}…`, async () => {
    await actions.remove(item.path);
    setDialog(null);
    const rest = items.filter((_, i) => i !== index);
    if (rest.length === 0) onClose();
    else onItems(rest, Math.min(index, rest.length - 1));
    return `${item.name} deleted`;
  });

  const rename = (name: string) => void perform(`Renaming ${item.name}…`, async () => {
    const path = await actions.rename(item.path, name);
    setDialog(null);
    onItems(items.map((entry, i) => (i === index ? { ...entry, path, name: nameOf(path) } : entry)), index);
    return `Renamed to ${nameOf(path)}`;
  });

  const duplicate = () => void perform(`Duplicating ${item.name}…`, async () => {
    const path = await actions.duplicate(item.path);
    const copy: MediaItem = { ...item, path, name: nameOf(path) };
    onItems([...items.slice(0, index + 1), copy, ...items.slice(index + 1)], index + 1);
    return `${copy.name} created`;
  });

  const compress = (name: string) => void perform(`Compressing ${item.name}…`, async () => {
    const archive = await actions.compress(item.path, name);
    setDialog(null);
    return `${nameOf(archive)} created`;
  });

  const copyPath = () => void copyText(item.path)
    .then(() => toaster.success("Path copied"))
    .catch(() => toaster.error("The clipboard is not available."));

  return createPortal(
    // A giant modal over the content area only (banner and dock stay visible), with a thin margin (12px) of dimmed backdrop
    // all around; clicking that margin closes the viewer.
    <div className="fixed bottom-0 right-0 z-[1200] bg-black/70 p-3 backdrop-blur-sm media-viewer-backdrop"
      style={{ top: chrome.top, left: chrome.left }}
      onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div role="dialog" aria-modal="true" aria-label={`Preview of ${item.name}`} aria-busy={busy}
      className="media-viewer-panel relative flex h-full w-full flex-col overflow-hidden rounded-xl border border-white/15 bg-black text-white shadow-[0_30px_80px_rgba(0,0,0,0.7)]">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-white/10 px-4 py-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{item.name}</p>
          <p className="truncate text-xs tabular-nums text-gray-400">
            {items.length > 1 && <>{index + 1} / {items.length} · </>}
            {size !== undefined && formatBytes(size)}
            {imageSize && <> · {imageSize.width} × {imageSize.height}</>}
            <span className="ml-2 font-mono text-gray-500">{item.path}</span>
          </p>
        </div>

        {ready && mode === "view" && <>
          {editableImage && (
            <>
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => setMode("crop")} title="Crop">
                <HiOutlineScissors aria-hidden="true" className="h-3.5 w-3.5" /> Crop
              </Button>
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => setMode("resize")} title="Resize">
                <HiOutlineArrowsPointingIn aria-hidden="true" className="h-3.5 w-3.5" /> Resize
              </Button>
              <ActionMenu title="Transform and convert" icon={<HiOutlineAdjustmentsHorizontal aria-hidden="true" className="h-3.5 w-3.5" />}>
                <p className={MENU_LABEL}>Transform (saves a copy)</p>
                <ActionItem icon={<HiOutlineArrowUturnLeft />} disabled={busy} onClick={() => edit("Rotating…", { op: "rotate", degrees: -90 })}>Rotate left</ActionItem>
                <ActionItem icon={<HiOutlineArrowUturnRight />} disabled={busy} onClick={() => edit("Rotating…", { op: "rotate", degrees: 90 })}>Rotate right</ActionItem>
                <ActionItem icon={<HiOutlineArrowsRightLeft />} disabled={busy} onClick={() => edit("Flipping…", { op: "flip", axis: "horizontal" })}>Flip horizontally</ActionItem>
                <ActionItem icon={<HiOutlineArrowsUpDown />} disabled={busy} onClick={() => edit("Flipping…", { op: "flip", axis: "vertical" })}>Flip vertically</ActionItem>
                <p className={MENU_LABEL}>Convert to</p>
                {(["jpg", "png", "webp"] as const).map((format) => (
                  <ActionItem key={format} icon={<HiOutlineDocumentDuplicate />} disabled={busy || extension === format || (format === "jpg" && extension === "jpeg")}
                    hint={`.${format}`} onClick={() => edit(`Converting to ${format.toUpperCase()}…`, { op: "convert", format })}>
                    {format === "jpg" ? "JPEG" : format.toUpperCase()}
                  </ActionItem>
                ))}
              </ActionMenu>
            </>
          )}
          {kind === "video" && (
            <Button variant="secondary" size="sm" disabled={busy} title="Save the current frame as a JPEG next to the video"
              onClick={() => edit("Saving frame…", { op: "frame", time: videoRef.current?.currentTime ?? 0 })}>
              <HiOutlineCamera aria-hidden="true" className="h-3.5 w-3.5" /> Save frame
            </Button>
          )}
          <a href={mediaStreamUrl(ready.ticket, true)} download={item.name} title="Download"
            className="inline-flex min-h-7 items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-xs font-semibold text-gray-200 transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300">
            <HiOutlineArrowDownTray aria-hidden="true" className="h-3.5 w-3.5" /> Download
          </a>
          <ActionMenu title="More actions" icon={<HiOutlineEllipsisHorizontal aria-hidden="true" className="h-4 w-4" />}>
            <ActionItem icon={<HiOutlineArrowTopRightOnSquare />} onClick={() => window.open(mediaStreamUrl(ready.ticket), "_blank", "noopener")}>Open in a new tab</ActionItem>
            <ActionItem icon={<HiOutlineClipboardDocument />} onClick={copyPath}>Copy path</ActionItem>
            <ActionItem icon={<HiOutlineDocumentDuplicate />} disabled={busy} onClick={duplicate}>Duplicate</ActionItem>
            <ActionItem icon={<HiOutlinePencilSquare />} disabled={busy} onClick={() => setDialog({ type: "rename" })}>Rename…</ActionItem>
            <ActionItem icon={<HiOutlineArchiveBox />} disabled={busy} onClick={() => setDialog({ type: "compress" })}>Compress…</ActionItem>
            <div className="my-1 h-px bg-white/10" />
            <ActionItem icon={<HiOutlineTrash />} danger disabled={busy} onClick={() => setDialog({ type: "delete" })}>Delete…</ActionItem>
          </ActionMenu>
        </>}
        <Button ref={closeRef} variant="secondary" size="sm" onClick={onClose} disabled={busy} aria-label="Close preview" aria-keyshortcuts="Escape">
          <HiOutlineXMark aria-hidden="true" className="h-4 w-4" /> <ShortcutKey>Esc</ShortcutKey>
        </Button>
      </header>

      <div className="relative flex min-h-0 flex-1 items-center justify-center p-4 sm:px-16">
        {mode === "crop" && ready ? (
          <CropView url={mediaStreamUrl(ready.ticket)} name={item.name} busy={busy} onCancel={() => setMode("view")}
            onApply={(box) => edit("Cropping…", { op: "crop", ...box })} />
        ) : mode === "resize" && ready ? (
          <ResizeView url={mediaStreamUrl(ready.ticket)} name={item.name} busy={busy} onCancel={() => setMode("view")}
            onApply={(width) => edit(`Resizing to ${width}px…`, { op: "resize", width })} />
        ) : (
          <>
            <Preview key={itemKey(item)} item={item} state={state} videoRef={videoRef} onImageSize={setImageSize} />
            {hasPrev && <NavButton side="left" label="Previous file" onClick={() => onIndex(index - 1)}><HiOutlineChevronLeft className="h-5 w-5" /></NavButton>}
            {hasNext && <NavButton side="right" label="Next file" onClick={() => onIndex(index + 1)}><HiOutlineChevronRight className="h-5 w-5" /></NavButton>}
          </>
        )}
      </div>

      {dialog?.type === "rename" && (
        <InnerDialog title="Rename" onClose={() => !busy && setDialog(null)}>
          <NameForm initial={item.name} submitLabel="Rename" busy={busy} onSubmit={rename} onCancel={() => setDialog(null)} />
        </InnerDialog>
      )}
      {dialog?.type === "compress" && (
        <InnerDialog title={`Compress ${item.name}`} onClose={() => !busy && setDialog(null)}>
          <p className="-mt-2 text-xs text-gray-400">Creates a .tar.gz archive in the same folder.</p>
          <NameForm initial={`${baseName(item.name)}.tar.gz`} submitLabel="Compress" busy={busy} onSubmit={compress} onCancel={() => setDialog(null)} />
        </InnerDialog>
      )}
      {dialog?.type === "delete" && (
        <InnerDialog title={`Delete ${item.name}?`} onClose={() => !busy && setDialog(null)}>
          <p className="text-xs text-gray-400">This permanently removes the file{size !== undefined ? ` (${formatBytes(size)})` : ""}. Nothing goes to a trash.</p>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="secondary" onClick={() => setDialog(null)} disabled={busy}>Cancel</Button>
            <Button size="sm" variant="destructive" loading={busy} onClick={remove} autoFocus>Delete</Button>
          </div>
        </InnerDialog>
      )}
    </div>
    </div>,
    document.body,
  );
}

function NavButton({ side, label, onClick, children }: { side: "left" | "right"; label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} aria-keyshortcuts={side === "left" ? "ArrowLeft" : "ArrowRight"} onClick={onClick}
      className={`absolute top-1/2 ${side === "left" ? "left-2" : "right-2"} -translate-y-1/2 rounded-full border border-white/15 bg-black/70 p-2.5 text-gray-200 backdrop-blur transition hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300`}>
      <span aria-hidden="true">{children}</span>
    </button>
  );
}

/** Mount once near the app root; any page then opens files with useMediaViewer().open(items, index). */
export default function MediaViewerProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<{ items: MediaItem[]; index: number; options: MediaViewerOptions } | null>(null);
  const close = useCallback(() => setSession(null), []);
  const api = useMemo<MediaViewerApi>(() => ({
    open: (items, index = 0, options = {}) => {
      if (items.length === 0) return;
      setSession({ items, index: Math.min(Math.max(index, 0), items.length - 1), options });
    },
    close,
  }), [close]);

  return (
    <MediaViewerContext.Provider value={api}>
      {children}
      {session && <Viewer items={session.items} index={session.index} onClose={close} onChange={session.options.onChange}
        onIndex={(index) => setSession((prev) => prev && { ...prev, index })}
        onItems={(items, index) => setSession((prev) => prev && { ...prev, items, index })} />}
    </MediaViewerContext.Provider>
  );
}
