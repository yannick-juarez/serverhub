import { useState } from 'react';
import { HiOutlineChevronDown, HiOutlineChevronRight } from 'react-icons/hi2';
import type { Contact } from '../../api/contacts';
import { UserRow } from '../../ui/Users';

const PAGE = 100;

/** The dimensions of a graph contact (Friends, Followers, Contacts…): each opens a related contact, which has its own. */
export default function GraphDimensions({ dimensions, onOpen }: {
  dimensions: { label: string; contacts: Contact[] }[]; onOpen: (contact: Contact, label: string) => void;
}) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [shown, setShown] = useState<Record<string, number>>({});
  if (!dimensions.length) return null;
  return <section aria-label="Dimensions" className="mt-6 space-y-3 border-t border-white/10 pt-4">
    {dimensions.map(({ label, contacts }) => {
      const open = !closed.has(label);
      const search = (filters[label] ?? '').trim().toLowerCase();
      const matches = search ? contacts.filter((contact) => [contact.name, contact.emails[0]?.value, contact.jobTitle].join(' ').toLowerCase().includes(search)) : contacts;
      const limit = shown[label] ?? PAGE;
      return <div key={label} className="space-y-2">
        <button type="button" aria-expanded={open} onClick={() => setClosed((previous) => { const next = new Set(previous); if (open) next.add(label); else next.delete(label); return next; })}
          className="flex w-full items-center gap-2 text-left text-sm font-medium text-white">
          {open ? <HiOutlineChevronDown className="h-4 w-4 text-white/40" /> : <HiOutlineChevronRight className="h-4 w-4 text-white/40" />}
          {label}<span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-normal tabular-nums text-white/60">{contacts.length}</span>
        </button>
        {open && (contacts.length === 0 ? <p className="pl-6 text-xs text-white/40">None.</p> : <div className="space-y-1 pl-6">
          {contacts.length > 12 && <input type="search" aria-label={`Filter ${label}`} placeholder={`Filter ${contacts.length} ${label.toLowerCase()}…`}
            value={filters[label] ?? ''} onChange={(event) => setFilters((previous) => ({ ...previous, [label]: event.target.value }))}
            className="mb-1 w-full rounded-lg border border-white/10 bg-zinc-900 px-2 py-1.5 text-xs text-white placeholder:text-white/30 focus:border-white/30 focus:outline-none" />}
          {matches.slice(0, limit).map((contact) => <UserRow key={contact.id} compact name={contact.name} photo={contact.photo} kind={contact.kind}
            subtitle={[contact.jobTitle, contact.company].filter(Boolean).join(' / ') || contact.emails[0]?.value || contact.phones[0]?.value}
            onClick={() => onOpen(contact, label)} />)}
          {matches.length > limit && <button type="button" onClick={() => setShown((previous) => ({ ...previous, [label]: limit + PAGE }))}
            className="text-xs text-white/50 hover:text-white">Show {Math.min(PAGE, matches.length - limit)} more of {matches.length - limit}</button>}
        </div>)}
      </div>;
    })}
  </section>;
}
