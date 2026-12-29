import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  HiCheckCircle, HiExclamationCircle, HiExclamationTriangle, HiInformationCircle, HiOutlineXMark,
} from "react-icons/hi2";
import { ToasterContext, type ToastOptions, type ToastRecord, type ToastStatus, type Toaster } from "./toaster-context";

const DEFAULT_DURATION: Record<ToastStatus, number> = { loading: 0, success: 3500, info: 3500, warning: 5000, error: 6000 };
const MAX_VISIBLE = 4;
const LEAVE_MS = 180;

const ICON: Record<Exclude<ToastStatus, "loading">, { Icon: typeof HiCheckCircle; color: string }> = {
  success: { Icon: HiCheckCircle, color: "text-[#0aac23]" },
  error: { Icon: HiExclamationCircle, color: "text-[#eb6263]" },
  warning: { Icon: HiExclamationTriangle, color: "text-[#fbb315]" },
  info: { Icon: HiInformationCircle, color: "text-gray-300" },
};

function StatusIcon({ status }: { status: ToastStatus }) {
  if (status === "loading") {
    return <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-white/20 border-t-white motion-reduce:animate-none" />;
  }
  const { Icon, color } = ICON[status];
  return <Icon aria-hidden="true" className={`h-4 w-4 shrink-0 ${color}`} />;
}

function ToastPill({ toast, leaving, onDismiss }: { toast: ToastRecord; leaving: boolean; onDismiss: () => void }) {
  const [paused, setPaused] = useState(false);
  const duration = toast.duration ?? DEFAULT_DURATION[toast.status];

  // The timer restarts whenever the toast changes (loading → success) and holds while hovered.
  useEffect(() => {
    if (!duration || paused || leaving) return;
    const timer = window.setTimeout(onDismiss, duration);
    return () => window.clearTimeout(timer);
  }, [duration, paused, leaving, onDismiss, toast.status, toast.title, toast.createdAt]);

  return (
    <div role={toast.status === "error" ? "alert" : "status"} aria-live={toast.status === "error" ? "assertive" : "polite"}
      onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
      className={`pointer-events-auto flex max-w-[min(100%,40rem)] items-center gap-2 rounded-[22px] border border-white/10 bg-zinc-950/90 py-1.5 pl-3 text-xs text-gray-200 shadow-[0_12px_32px_rgba(0,0,0,0.55)] backdrop-blur-md ${toast.action || toast.status !== "loading" ? "pr-1.5" : "pr-3"} ${leaving ? "toast-out" : "toast-in"}`}>
      {toast.color
        ? <span aria-hidden="true" className="mx-0.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: toast.color }} />
        : <StatusIcon status={toast.status} />}
      <span className="min-w-0">
        <span className="line-clamp-3 break-words text-white">{toast.title}</span>
        {toast.description && <span className="line-clamp-3 break-words text-[11px] text-gray-400">{toast.description}</span>}
      </span>
      {toast.action && (
        <button type="button" onClick={() => { toast.action?.onClick(); onDismiss(); }}
          className="shrink-0 rounded-full px-2 py-0.5 font-medium text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40">
          {toast.action.label}
        </button>
      )}
      {toast.status !== "loading" && (
        <button type="button" onClick={onDismiss} aria-label="Dismiss"
          className="shrink-0 rounded-full p-0.5 text-gray-500 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40">
          <HiOutlineXMark aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

let counter = 0;
const nextId = () => `toast-${Date.now().toString(36)}-${(counter++).toString(36)}`;

/** Mount once near the root: renders the stack top center of the screen and provides `useToaster()`. */
export default function ToasterProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastRecord[]>([]);
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const timers = useRef(new Map<string, number>());
  const current = useRef<ToastRecord[]>([]);
  useEffect(() => { current.current = toasts; }, [toasts]);

  const remove = useCallback((id: string) => {
    setLeaving((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
    if (timers.current.has(id)) return;
    timers.current.set(id, window.setTimeout(() => {
      timers.current.delete(id);
      setToasts((prev) => prev.filter((toast) => toast.id !== id));
      setLeaving((prev) => { const next = new Set(prev); next.delete(id); return next; });
    }, LEAVE_MS));
  }, []);

  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);

  const show = useCallback((options: ToastOptions) => {
    const id = options.id ?? nextId();
    const record: ToastRecord = { ...options, status: options.status ?? "info", id, createdAt: Date.now() };
    // Reviving an id that was on its way out cancels its exit.
    const pending = timers.current.get(id);
    if (pending !== undefined) { window.clearTimeout(pending); timers.current.delete(id); }
    setLeaving((prev) => { if (!prev.has(id)) return prev; const next = new Set(prev); next.delete(id); return next; });
    setToasts((prev) => (prev.some((toast) => toast.id === id)
      ? prev.map((toast) => (toast.id === id ? record : toast))
      : [...prev, record]));
    return id;
  }, []);

  const toaster = useMemo<Toaster>(() => {
    const shortcut = (status: ToastStatus) => (title: string, options?: Omit<ToastOptions, "title" | "status">) => show({ ...options, title, status });
    const api: Toaster = {
      show,
      loading: shortcut("loading"),
      success: shortcut("success"),
      error: shortcut("error"),
      warning: shortcut("warning"),
      info: shortcut("info"),
      update: (id, options) => setToasts((prev) => prev.map((toast) => (toast.id === id
        ? { ...toast, ...options, id, status: options.status ?? toast.status, title: options.title ?? toast.title, createdAt: Date.now() }
        : toast))),
      dismiss: (id) => {
        if (id) remove(id);
        else current.current.forEach((toast) => remove(toast.id));
      },
      promise: async (promise, messages) => {
        const id = show({ title: messages.loading, status: "loading" });
        try {
          const value = await promise;
          show({ id, status: "success", title: typeof messages.success === "function" ? messages.success(value) : messages.success });
          return value;
        } catch (error) {
          const fallback = error instanceof Error ? error.message : "Something went wrong.";
          const title = typeof messages.error === "function" ? messages.error(error) : messages.error ?? fallback;
          show({ id, status: "error", title });
          throw error;
        }
      },
    };
    return api;
  }, [show, remove]);

  // Newest at the top; older ones beyond the limit leave first.
  const visible = toasts.slice(-MAX_VISIBLE).reverse();

  return (
    <ToasterContext.Provider value={toaster}>
      {children}
      {createPortal(
        <div aria-label="Notifications"
          className="pointer-events-none fixed inset-x-0 top-6 z-[1300] flex flex-col items-center gap-2 px-4">
          {visible.map((toast) => (
            <ToastPill key={toast.id} toast={toast} leaving={leaving.has(toast.id)} onDismiss={() => remove(toast.id)} />
          ))}
        </div>,
        document.body,
      )}
    </ToasterContext.Provider>
  );
}
