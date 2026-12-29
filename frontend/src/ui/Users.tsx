import { useContext, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { HiOutlineBuildingOffice2, HiOutlineStar } from 'react-icons/hi2';
import { reducedImage } from '../api/graph-images';
import Badge from './Badge';
import { initialsOf } from './initials';
import { useNearView } from './useNearView';
import { UserAvatarShapeContext } from './userAvatarContext';

export function UserAvatar({ name, photo, kind = 'person', size = 'sm' }: { name: string; photo?: string; kind?: 'person' | 'company'; size?: 'xs' | 'sm' | 'lg' | 'xl' }) {
  const shape = useContext(UserAvatarShapeContext);
  const [failed, setFailed] = useState<string>();
  const ref = useRef<HTMLSpanElement>(null);
  // Lists hold hundreds of photos to download: each waits, behind the initials, until its row is in view.
  const deferred = size !== 'xl' && !!photo && !photo.startsWith('data:');
  const near = useNearView(ref, deferred);
  const shown = photo && photo !== failed && (near || !deferred);
  const initials = initialsOf(name);
  const sizeClass = { xs: 'h-5 w-5 text-[9px]', sm: 'h-8 w-8 text-base', lg: 'h-12 w-12 text-lg', xl: 'h-32 w-32 text-4xl' }[size];
  return <span ref={ref} aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center overflow-hidden ${shape === 'round' ? 'rounded-full' : 'rounded'} border border-white/10 bg-white/5 font-medium text-neutral-300 ${sizeClass}`}>
    {shown ? <img decoding="async" src={reducedImage(photo, size === 'xl' ? 512 : 128)} alt="" onError={() => setFailed(photo)} className="h-full w-full object-cover" /> : kind === 'company' ? <HiOutlineBuildingOffice2 className={size === 'xl' ? 'h-10 w-10' : size === 'xs' ? 'h-3 w-3' : 'h-4 w-4'} /> : initials}
  </span>;
}
export function UserCell({ name, subtitle, photo, kind = 'person' }: { name: string; subtitle?: string; photo?: string; kind?: 'person' | 'company' }) {
  return <span className="flex min-w-0 items-center gap-2.5">
    <UserAvatar name={name} photo={photo} kind={kind} />
    <span className="min-w-0"><span className="block truncate text-sm font-semibold text-white">{name}</span>
      {subtitle && <span className="block truncate text-xs text-gray-400">{subtitle}</span>}</span>
  </span>;
}
export function UserRow({ name, subtitle, photo, kind, selected, favorite, disabled, onClick, children, checked = false, onCheckedChange, compact = false }: {
  name: string; subtitle?: string; photo?: string; kind: 'person' | 'company'; selected?: boolean; favorite?: boolean; disabled?: boolean; onClick: (event: MouseEvent<HTMLButtonElement>) => void; children?: ReactNode;
  checked?: boolean; onCheckedChange?: (checked: boolean) => void;
  compact?: boolean;
}) {
  const row = <button type="button" onClick={onClick} aria-pressed={selected} disabled={disabled}
    className={`flex w-full min-w-0 items-center gap-2 rounded border px-[5px] ${compact ? 'h-full py-0.5' : 'py-1'} text-left transition focus-visible:outline focus-visible:outline-white/60 disabled:cursor-not-allowed disabled:opacity-60 ${selected ? 'border-white/25 bg-white/10' : 'border-transparent hover:bg-white/5'}`}>
    <span className="min-w-0 flex-1"><UserCell name={name} subtitle={subtitle} photo={photo} kind={kind} /></span>
    {children}
    {favorite && <HiOutlineStar aria-label="Favorite" className="h-4 w-4 shrink-0 text-amber-300" />}
  </button>;
  return onCheckedChange ? <div className={`flex w-full min-w-0 items-center gap-1 ${compact ? 'h-full' : ''}`}>
    <input type="checkbox" aria-label={`Select ${name}`} checked={checked} disabled={disabled}
      className="h-3.5 w-3.5 shrink-0 accent-white" onChange={(event) => onCheckedChange(event.target.checked)} />
    {row}
  </div> : row;
}
export function UserDetails({ name, subtitle, photo, kind = 'person', tags = [], children }: {
  name: string; subtitle?: string; photo?: string; kind?: 'person' | 'company'; tags?: string[]; children?: ReactNode;
}) {
  return <section className="space-y-4 rounded-md border border-white/10 bg-zinc-950 p-4">
    <header className="flex items-center gap-3 border-b border-white/10 pb-4">
      <UserAvatar name={name} photo={photo} kind={kind} size="lg" />
      <div className="min-w-0"><h2 className="break-words text-lg font-semibold">{name}</h2>
        <p className="mt-1 text-xs text-gray-400">{subtitle || (kind === 'company' ? 'Company' : 'Person')}</p></div>
    </header>
    {tags.length > 0 && <div className="flex flex-wrap gap-2">{tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}</div>}
    {children}
  </section>;
}
