import type { ReactNode } from "react";
import Polarstar from "../../components/Polarstar";

export const publicLinkClass = "font-semibold text-white underline underline-offset-4 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300";

/** Frame of the pages open without a session (sign-up, invitation, password). In the public bundle: nothing internal here. */
export default function PublicShell({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <main className="flex min-h-[100dvh] flex-col items-center justify-center gap-6 bg-black p-4 text-white"
      style={{ backgroundImage: "radial-gradient(circle, rgba(255,255,255,0.12) 1px, transparent 1px)", backgroundSize: "26px 26px" }}>
      <a href="/landing" aria-label="Polarstar, home page" className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"><Polarstar size={40} color="white" thickness={2} /></a>
      <div className="w-full max-w-sm rounded-xl border border-white/15 bg-black p-6">{children}</div>
      {footer ? <p className="text-xs text-gray-400">{footer}</p> : null}
    </main>
  );
}
