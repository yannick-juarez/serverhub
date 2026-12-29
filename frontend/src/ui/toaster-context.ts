import { createContext, useContext } from "react";

export type ToastStatus = "loading" | "success" | "error" | "warning" | "info";

export type ToastOptions = {
  /** Main line. Keep it short: the toast is a single pill. */
  title: string;
  /** Optional second, dimmer line. */
  description?: string;
  status?: ToastStatus;
  /** Shows a dot of this CSS color instead of the status icon (e.g. an environment's color). */
  color?: string;
  /** Milliseconds before it disappears; 0 keeps it. Defaults: loading never, error 6s, others 3.5s. */
  duration?: number;
  /** Reuse an id to replace a toast in place (e.g. loading → success) instead of stacking a new one. */
  id?: string;
  action?: { label: string; onClick: () => void };
};

export type ToastRecord = Required<Pick<ToastOptions, "title" | "status">> & Omit<ToastOptions, "title" | "status"> & { id: string; createdAt: number };

export type Toaster = {
  show: (options: ToastOptions) => string;
  loading: (title: string, options?: Omit<ToastOptions, "title" | "status">) => string;
  success: (title: string, options?: Omit<ToastOptions, "title" | "status">) => string;
  error: (title: string, options?: Omit<ToastOptions, "title" | "status">) => string;
  warning: (title: string, options?: Omit<ToastOptions, "title" | "status">) => string;
  info: (title: string, options?: Omit<ToastOptions, "title" | "status">) => string;
  /** Changes a toast that is still on screen; a dismissed id is ignored. */
  update: (id: string, options: Partial<ToastOptions>) => void;
  dismiss: (id?: string) => void;
  /** Shows a loading toast while the promise runs, then turns it into success or error. */
  promise: <T>(promise: Promise<T>, messages: {
    loading: string;
    success: string | ((value: T) => string);
    error?: string | ((error: unknown) => string);
  }) => Promise<T>;
};

const noop = () => "";
const fallback: Toaster = {
  show: noop, loading: noop, success: noop, error: noop, warning: noop, info: noop,
  update: () => undefined, dismiss: () => undefined, promise: (promise) => promise,
};

export const ToasterContext = createContext<Toaster>(fallback);

/** Platform-wide toasts, shown top center of the screen. */
export const useToaster = () => useContext(ToasterContext);
