import { Dialog, DialogPanel, DialogTitle } from '@headlessui/react';
import type { ReactNode } from 'react';

export default function Modal({ open, title, headerContent, busy = false, size = "lg", compact = false, onClose, children }: {
  open: boolean; title: string; headerContent?: ReactNode; busy?: boolean; size?: "sm" | "md" | "lg"; compact?: boolean; onClose: () => void; children: ReactNode;
}) {
  return <Dialog open={open} onClose={() => { if (!busy) onClose(); }} className="relative z-[1100]">
    <div className="fixed inset-0 bg-black/80" aria-hidden="true" />
    <div className="fixed inset-0 overflow-y-auto p-4 sm:p-8">
      <div className="flex min-h-full items-center justify-center">
        <DialogPanel className={`w-full ${size === "sm" ? "max-w-lg bg-black" : size === "md" ? "max-w-3xl bg-zinc-950" : "max-w-5xl bg-zinc-950"} ${compact ? "space-y-3 px-4 py-3" : "space-y-5 p-5"} rounded-xl border border-white/15 text-white shadow-2xl`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <DialogTitle className="shrink-0 text-lg font-semibold">{title}</DialogTitle>
            {headerContent}
          </div>
          {children}
        </DialogPanel>
      </div>
    </div>
  </Dialog>;
}
