import { useId, type ComponentPropsWithRef } from 'react';
import { HiOutlineMagnifyingGlass } from 'react-icons/hi2';

type SearchBarProps = Omit<ComponentPropsWithRef<'input'>, 'type'> & { label: string };

export default function SearchBar({ label, id, className = '', placeholder = 'Search...', disabled, ...props }: SearchBarProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  return <div className={`relative min-w-0 ${disabled ? 'opacity-40' : ''} ${className}`}>
    <label htmlFor={inputId} className="sr-only">{label}</label>
    <input {...props} id={inputId} type="search" placeholder={placeholder} disabled={disabled}
      className="peer w-full rounded-md border border-gray-500/10 bg-white/5 py-2 pl-3 pr-3 text-xs text-white placeholder-shown:pl-9 placeholder:text-white/60 focus:outline-none focus:ring-2 focus:ring-white/30 transition" />
    <HiOutlineMagnifyingGlass aria-hidden="true"
      className="pointer-events-none absolute left-3 top-1/2 hidden h-4 w-4 -translate-y-1/2 text-white/60 peer-placeholder-shown:block" />
  </div>;
}
