import type { ReactNode } from 'react';

export default function AppToolbar({ title, children, className = '' }: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return <header className={`flex shrink-0 flex-wrap items-center gap-3 border-b border-white/10 bg-black px-2 pb-1.5 sm:px-3 ${className}`}>
    <h1 className="shrink-0 text-base font-semibold">{title}</h1>
    {children}
  </header>;
}
