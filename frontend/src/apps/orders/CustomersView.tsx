import { useNavigate } from 'react-router-dom';
import { HiChevronDown, HiChevronUp, HiChevronUpDown, HiOutlineUserPlus, HiOutlineUsers } from 'react-icons/hi2';
import type { Customer } from '../../api/orders';
import Button from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import StatTile from '../../ui/StatTile';
import { count, money, shortDate } from './labels';
import type { CustomerSegment, CustomerSort } from './live';

const COLUMNS: { key: CustomerSort['key']; label: string; numeric?: boolean; title?: string }[] = [
  { key: 'name', label: 'Customer' },
  { key: 'contact', label: 'Contact' },
  { key: 'since', label: 'Signed up', title: 'When the customer signed up at the shop' },
  { key: 'orders', label: 'Orders', numeric: true },
  { key: 'spent', label: 'Spent', numeric: true },
  { key: 'lastOrder', label: 'Last order' },
  { key: 'channels', label: 'Channels' },
];
const share = (part: number, whole: number) => whole ? `${Math.round((part / whole) * 100)}%` : '—';

/** Shown above the customers list: who bought in the period, who is new, who comes back, and what they are worth (click to filter). */
export function CustomerFigures({ customers, active, fresh, currency, period, segment, onSegment }: {
  customers: Customer[]; active: Set<string>; fresh: Set<string>; currency: string; period: string;
  segment: CustomerSegment | null; onSegment: (segment: CustomerSegment | null) => void;
}) {
  const spentOf = (customer: Customer) => customer.spent.find((entry) => entry.currency === currency)?.total ?? 0;
  const repeat = customers.filter((customer) => customer.orders > 1).length;
  const buyers = customers.filter((customer) => spentOf(customer) > 0);
  const spent = buyers.reduce((sum, customer) => sum + spentOf(customer), 0);
  const orders = customers.reduce((sum, customer) => sum + customer.orders, 0);
  const top = buyers.reduce<Customer | null>((best, customer) => !best || spentOf(customer) > spentOf(best) ? customer : best, null);
  const toggle = (target: CustomerSegment) => onSegment(segment === target ? null : target);

  return <>
    <StatTile compact label="Customers" value={count(customers.length)} detail={`${count(active.size)} ordered · ${period}`} />
    <StatTile compact label={`New · ${period}`} value={count(fresh.size)} detail={`First order · ${share(fresh.size, active.size)} of the period's customers`}
      active={segment === 'new'} actionLabel={segment === 'new' ? 'Show every customer' : 'Show new customers'} onClick={() => toggle('new')} />
    <StatTile compact label="Repeat customers" value={count(repeat)} detail={`${share(repeat, customers.length)} ordered twice or more`}
      active={segment === 'repeat'} actionLabel={segment === 'repeat' ? 'Show every customer' : 'Show repeat customers'} onClick={() => toggle('repeat')} />
    <StatTile compact label="Average spent" value={buyers.length ? money(spent / buyers.length, currency) : '—'}
      detail={customers.length ? `Per customer · ${count(Math.round((orders / customers.length) * 10) / 10)} orders on average` : 'No customer yet'} />
    <StatTile compact label="Top customer" value={top ? money(spentOf(top), currency) : '—'} detail={top ? top.name || top.email : 'No paid order'} />
  </>;
}

/** Text columns start A→Z, numbers and dates start with the highest / most recent. */
const firstDirection = (key: CustomerSort['key']): CustomerSort['dir'] => key === 'name' || key === 'contact' || key === 'channels' ? 'asc' : 'desc';

export default function CustomersView({ customers, query, filtered, onClearFilters, busy, sort, onSort, selectedKey, onOpen, onAddContact }: {
  customers: Customer[]; query: string; filtered?: boolean; onClearFilters?: () => void; busy: boolean; sort: CustomerSort; onSort: (sort: CustomerSort) => void;
  selectedKey: string | null; onOpen: (customer: Customer) => void; onAddContact?: (customer: Customer) => void;
}) {
  const navigate = useNavigate();
  if (!customers.length) {
    return <EmptyState icon={<HiOutlineUsers />} className="min-h-[40vh] justify-center"
      title={query || filtered ? 'No customer matches these filters.' : 'No customers yet.'}
      description={query || filtered ? 'Try another search or clear the filters.' : 'Customers appear here from the name and email of their orders.'}
      action={filtered && onClearFilters ? <Button variant="secondary" onClick={onClearFilters}>Clear filters</Button> : undefined} />;
  }
  const sortBy = (key: CustomerSort['key']) => onSort(sort.key === key ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: firstDirection(key) });
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[860px] text-xs">
        <thead className="sticky top-0 z-10 bg-black text-left text-[11px] uppercase tracking-wider text-gray-500">
          <tr className="border-b border-white/10">
            {COLUMNS.map(({ key, label, numeric, title }) => {
              const active = sort.key === key;
              const Icon = !active ? HiChevronUpDown : sort.dir === 'asc' ? HiChevronUp : HiChevronDown;
              return <th key={key} scope="col" aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                className={`px-3 py-2 font-medium ${numeric ? 'text-right' : ''}`}>
                <button type="button" title={title} onClick={() => sortBy(key)}
                  className={`inline-flex items-center gap-1 rounded uppercase tracking-wider transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 ${active ? 'text-white' : ''}`}>
                  {label}<Icon aria-hidden="true" className={`h-3 w-3 ${active ? '' : 'opacity-40'}`} />
                </button>
              </th>;
            })}
            <th className="px-3 py-2"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/5">
          {customers.map((customer) => {
            const selected = selectedKey === customer.key;
            return <tr key={customer.key} aria-selected={selected} tabIndex={0}
              className={`cursor-pointer outline-none transition focus-visible:bg-white/[0.06] ${selected ? 'bg-white/[0.08]' : 'hover:bg-white/[0.04]'}`}
              onClick={() => onOpen(customer)} onKeyDown={(event) => { if (event.key === 'Enter') onOpen(customer); }}>
              <td className="px-3 py-2.5">
                <span className="block font-medium text-gray-100">{customer.name || customer.email}</span>
                {customer.company && <span className="block text-[11px] text-gray-500">{customer.company}</span>}
              </td>
              <td className="px-3 py-2.5 text-gray-400">
                <span className="block">{customer.email}</span>
                {customer.phone && <span className="block text-[11px] text-gray-500">{customer.phone}</span>}
              </td>
              <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-gray-400">
                {customer.since ? shortDate(customer.since) : <span className="text-gray-600" title="Not given by the source">—</span>}
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums">{customer.orders}</td>
              <td className="px-3 py-2.5 text-right tabular-nums text-gray-100">
                {customer.spent.length ? customer.spent.map((entry) => <span key={entry.currency} className="block">{money(entry.total, entry.currency)}</span>) : <span className="text-gray-500">—</span>}
              </td>
              <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-gray-400">{shortDate(customer.lastOrderAt)}{customer.orders > 1 && <span className="block text-[11px] text-gray-600">first {shortDate(customer.firstOrderAt)}</span>}</td>
              <td className="px-3 py-2.5 text-gray-400">{customer.channels.join(', ') || '—'}</td>
              <td className="px-3 py-2.5 text-right" onClick={(event) => event.stopPropagation()}>
                {customer.contactId
                  ? <Button size="sm" variant="secondary" onClick={() => navigate(`/contacts?contact=${encodeURIComponent(customer.contactId!)}`)}>Open contact</Button>
                  : onAddContact && <Button size="sm" variant="secondary" disabled={busy} onClick={() => onAddContact(customer)} title="Create a contact from this customer's latest order"><HiOutlineUserPlus className="h-4 w-4" /> Add to Contacts</Button>}
              </td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>
  );
}
