import type { ReactNode } from 'react';

export function ContactSection({ initial, children }: { initial: string; children: ReactNode }) {
  return <section aria-label={`Contacts: ${initial}`} className="space-y-1">
    <h3 className="flex items-center gap-2 px-2 pt-2 text-xs font-semibold text-neutral-500">
      <span>{initial}</span><span aria-hidden="true" className="h-px flex-1 bg-white/10" />
    </h3>
    {children}
  </section>;
}
