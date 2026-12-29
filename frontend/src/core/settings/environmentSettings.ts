import { useEnvironments } from "../environments/context";

/** Shared by the sections that change the active environment: Environment, Users and Applications. */
export const inputClass = "w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-gray-100 outline-none focus:border-white/30";
export const primaryButtonClass = "rounded-lg bg-white/90 px-3 py-1.5 text-sm font-semibold text-black transition hover:bg-white disabled:opacity-50";

export const errorMessage = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);

/** After deleting or leaving the current environment, go on in another one. */
export function useLeaveActiveEnvironment() {
  const { refresh, activateEnvironment } = useEnvironments();
  return async () => {
    const [fallback] = await refresh();
    if (fallback) activateEnvironment(fallback);
  };
}
