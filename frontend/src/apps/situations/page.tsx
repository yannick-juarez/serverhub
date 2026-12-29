import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  HiOutlineXMark,
  HiOutlineClock,
  HiOutlineUser,
  HiOutlineTag,
  HiOutlineChevronRight,
  HiOutlineArrowPath,
  HiOutlineCheckCircle,
  HiOutlineFire,
  HiOutlineShieldExclamation,
  HiOutlineServerStack,
  HiOutlineSignal,
  HiOutlineCircleStack,
  HiOutlineCpuChip,
  HiOutlineGlobeAlt,
  HiOutlineDocumentText,
  HiOutlineBanknotes,
  HiOutlineCog6Tooth,
} from 'react-icons/hi2';
import { getSituations, type Category, type CategoryColor, type Situation, type SituationData } from '../../api/situations';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import ScrollArea from '../../ui/ScrollArea';
import AppToolbar from '../../ui/AppToolbar';
import LoadingView from '../../ui/LoadingView';
import SearchBar from '../../ui/SearchBar';
import { app } from './app';
import ViewModeControl from '../../ui/ViewModeControl';
import { categoryBadgeColors } from './colors';

type Priority = string;
type Status = string;
type Tag = string;

// ── Style helpers ──────────────────────────────────────────────────────────────
const PRIORITY_STYLES: Record<CategoryColor, { dot: string; text: string; badge: string; ring: string }> = {
  rose: {
    dot: 'bg-rose-500',
    text: 'text-rose-400',
    badge: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    ring: 'border-l-rose-500',
  },
  orange: {
    dot: 'bg-orange-400',
    text: 'text-orange-400',
    badge: 'bg-orange-400/15 text-orange-300 border-orange-400/30',
    ring: 'border-l-orange-400',
  },
  amber: {
    dot: 'bg-amber-400',
    text: 'text-amber-400',
    badge: 'bg-amber-400/15 text-amber-300 border-amber-400/30',
    ring: 'border-l-amber-400',
  },
  blue: {
    dot: 'bg-blue-400',
    text: 'text-blue-400',
    badge: 'bg-blue-400/15 text-blue-300 border-blue-400/30',
    ring: 'border-l-blue-400',
  },
  violet: { dot: 'bg-violet-400', text: 'text-violet-400', badge: 'bg-violet-500/15 text-violet-300 border-violet-500/30', ring: 'border-l-violet-400' },
  emerald: { dot: 'bg-emerald-400', text: 'text-emerald-400', badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30', ring: 'border-l-emerald-400' },
  neutral: { dot: 'bg-slate-400', text: 'text-slate-400', badge: 'bg-white/10 text-white/60 border-white/10', ring: 'border-l-slate-400' },
};

const STATUS_STYLES: Record<CategoryColor, string> = {
  neutral: 'bg-white/10 text-white/60',
  violet: 'bg-violet-500/15 text-violet-300',
  amber: 'bg-amber-500/15 text-amber-300',
  emerald: 'bg-emerald-500/15 text-emerald-300',
  rose: 'bg-rose-500/15 text-rose-300',
  orange: 'bg-orange-500/15 text-orange-300',
  blue: 'bg-blue-500/15 text-blue-300',
};

const CategoriesContext = createContext<SituationData | null>(null);
function category(categories: Category[], id: string): Category {
  const found = categories.find((item) => item.id === id);
  if (!found) throw new Error(`Unknown situation category: ${id}`);
  return found;
}
function useCategories(): SituationData {
  const data = useContext(CategoriesContext);
  if (!data) throw new Error('Situation categories are unavailable');
  return data;
}

const TAG_ICONS: Record<Tag, React.ReactNode> = {
  Security: <HiOutlineShieldExclamation className="h-3 w-3" />,
  Infrastructure: <HiOutlineServerStack className="h-3 w-3" />,
  Network: <HiOutlineSignal className="h-3 w-3" />,
  Database: <HiOutlineCircleStack className="h-3 w-3" />,
  API: <HiOutlineCpuChip className="h-3 w-3" />,
  Compliance: <HiOutlineDocumentText className="h-3 w-3" />,
  Finance: <HiOutlineBanknotes className="h-3 w-3" />,
  Operations: <HiOutlineCog6Tooth className="h-3 w-3" />,
  Global: <HiOutlineGlobeAlt className="h-3 w-3" />,
  Tech: <HiOutlineFire className="h-3 w-3" />,
};

function relativeTime(iso: string) {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return `${Math.round(diff)}s ago`;
  if (diff < 3600) return `${Math.round(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)}h ago`;
  return `${Math.round(diff / 86400)}d ago`;
}

// ── Sub-components ─────────────────────────────────────────────────────────────
function PriorityDot({ priority }: { priority: Priority }) {
  const item = category(useCategories().priorities, priority);
  return (
    <span
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${PRIORITY_STYLES[item.color].dot} ${
        priority === 'critical' ? 'animate-pulse shadow-[0_0_6px_2px_rgba(244,63,94,0.5)]' : ''
      }`}
    />
  );
}

function PriorityBadge({ priority }: { priority: Priority }) {
  const item = category(useCategories().priorities, priority);
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${PRIORITY_STYLES[item.color].badge}`}>
      <PriorityDot priority={priority} />
      {item.label}
    </span>
  );
}

function StatusBadge({ status }: { status: Status }) {
  const item = category(useCategories().statuses, status);
  return (
    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${STATUS_STYLES[item.color]}`}>
      {item.label}
    </span>
  );
}

function TagPill({ tag, small = false }: { tag: Tag; small?: boolean }) {
  const item = category(useCategories().tags, tag);
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border ${categoryBadgeColors[item.color]} ${small ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-xs'}`}>
      {TAG_ICONS[tag] ?? <HiOutlineTag className="h-3 w-3" />}
      {item.label}
    </span>
  );
}

// ── Situation detail panel ─────────────────────────────────────────────────────
function SituationDetail({ situation, onClose }: { situation: Situation; onClose: () => void }) {
  const ps = PRIORITY_STYLES[category(useCategories().priorities, situation.priority).color];
  return (
    <div className="flex h-full flex-col overflow-hidden border-l border-white/10 bg-black/30 backdrop-blur-md">
      {/* Header */}
      <div className={`border-b border-white/10 px-4 py-3 border-l-2 ${ps.ring}`}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-white/40">{situation.id}</span>
              <PriorityBadge priority={situation.priority} />
              <StatusBadge status={situation.status} />
            </div>
            <h2 className="text-sm font-semibold leading-snug text-white">{situation.title}</h2>
          </div>
          <button
            onClick={onClose}
            className="mt-0.5 shrink-0 rounded p-1 text-white/40 transition hover:bg-white/10 hover:text-white/80"
          >
            <HiOutlineXMark className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      <ScrollArea label="Situation details" className="flex-1" contentClassName="px-4 py-3 text-sm">
        {/* Meta */}
        <div className="mb-4 grid grid-cols-2 gap-2 text-xs text-white/60">
          <div className="flex items-center gap-1.5">
            <HiOutlineUser className="h-3 w-3 shrink-0" />
            <span>{situation.assignee} · {situation.team}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <HiOutlineClock className="h-3 w-3 shrink-0" />
            <span>Opened {relativeTime(situation.createdAt)}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <HiOutlineArrowPath className="h-3 w-3 shrink-0" />
            <span>Updated {relativeTime(situation.updatedAt)}</span>
          </div>
        </div>

        {/* Description */}
        <p className="mb-4 rounded-lg border border-white/8 bg-white/5 p-3 text-xs leading-relaxed text-white/75">
          {situation.description}
        </p>

        {/* Tags */}
        <div className="mb-4">
          <div className="mb-1.5 flex items-center gap-1 text-[10px] text-white/40">
            <HiOutlineTag className="h-3 w-3" /> Tags
          </div>
          <div className="flex flex-wrap gap-1.5">
            {situation.tags.map((t) => <TagPill key={t} tag={t} />)}
          </div>
        </div>

        {/* Affected systems */}
        <div className="mb-4">
          <div className="mb-1.5 text-[10px] text-white/40">Affected systems</div>
          <div className="flex flex-wrap gap-1.5">
            {situation.affectedSystems.map((s) => (
              <span key={s} className="rounded border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-[10px] text-white/60">{s}</span>
            ))}
          </div>
        </div>

        {/* Timeline */}
        <div>
          <div className="mb-2 text-[10px] text-white/40">Timeline</div>
          <div className="flex flex-col gap-0">
            {situation.timeline.map((event, i) => (
              <div key={i} className="flex gap-3 py-2">
                <div className="flex flex-col items-center">
                  <div className={`h-2 w-2 shrink-0 rounded-full ${i === 0 ? ps.dot : 'bg-white/20'}`} />
                  {i < situation.timeline.length - 1 && (
                    <div className="mt-1 w-px flex-1 bg-white/10" />
                  )}
                </div>
                <div className="min-w-0 pb-1">
                  <div className="mb-0.5 flex items-center gap-2">
                    <span className="font-mono text-[10px] text-white/35">{event.time}</span>
                    <span className="text-[10px] font-semibold text-white/60">{event.actor}</span>
                  </div>
                  <p className="text-xs leading-relaxed text-white/55">{event.message}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}

// ── Situation list card ────────────────────────────────────────────────────────
function SituationCard({
  situation,
  selected,
  onClick,
}: {
  situation: Situation;
  selected: boolean;
  onClick: () => void;
}) {
  const ps = PRIORITY_STYLES[category(useCategories().priorities, situation.priority).color];
  return (
    <button
      onClick={onClick}
      className={`w-full text-left rounded-lg border border-l-2 p-3 transition ${ps.ring} ${
        selected
          ? 'border-white/20 bg-white/10'
          : 'border-white/10 bg-white/5 hover:bg-white/8'
      }`}
    >
      <div className="mb-1.5 flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <PriorityDot priority={situation.priority} />
          <span className="truncate text-xs font-semibold text-white/90">{situation.title}</span>
        </div>
        <HiOutlineChevronRight className={`h-3.5 w-3.5 shrink-0 mt-0.5 transition ${selected ? 'text-white/70' : 'text-white/25'}`} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5 pl-4">
        <span className="font-mono text-[10px] text-white/30">{situation.id}</span>
        <StatusBadge status={situation.status} />
        {situation.tags.slice(0, 2).map((t) => <TagPill key={t} tag={t} small />)}
        {situation.tags.length > 2 && (
          <span className="text-[10px] text-white/30">+{situation.tags.length - 2}</span>
        )}
      </div>
      <div className="mt-1.5 flex items-center gap-3 pl-4 text-[10px] text-white/35">
        <span className="flex items-center gap-1"><HiOutlineUser className="h-2.5 w-2.5" />{situation.assignee}</span>
        <span className="flex items-center gap-1"><HiOutlineClock className="h-2.5 w-2.5" />{relativeTime(situation.updatedAt)}</span>
      </div>
    </button>
  );
}

function SituationRow({ situation, onClick }: { situation: Situation; onClick: () => void }) {
  const priority = category(useCategories().priorities, situation.priority);
  return (
    <button onClick={onClick} className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 border-b border-white/10 px-4 py-3 text-left hover:bg-white/5">
      <PriorityDot priority={situation.priority} />
      <span className="w-16 shrink-0 font-mono text-[10px] text-white/40">{situation.id}</span>
      <span className="min-w-40 flex-1 text-xs font-semibold text-white/90">{situation.title}</span>
      <span className={`text-xs capitalize ${PRIORITY_STYLES[priority.color].text}`}>{priority.label}</span>
      <StatusBadge status={situation.status} />
      <span className="flex flex-wrap gap-1">{situation.tags.map((tag) => <TagPill key={tag} tag={tag} small />)}</span>
      <span className="text-xs text-white/50">{situation.assignee}</span>
      <span className="text-[10px] text-white/35">{relativeTime(situation.updatedAt)}</span>
      <HiOutlineChevronRight className="h-4 w-4 text-white/30" />
    </button>
  );
}

// ── Main page ──────────────────────────────────────────────────────────────────
export default function SituationsPage() {
  useDocumentTitle('SITUATIONS - INTERFACE');

  const [data, setData] = useState<SituationData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [search, setSearch] = useState('');
  const [selectedPriorities, setSelectedPriorities] = useState<Set<Priority>>(new Set());
  const [selectedStatuses, setSelectedStatuses] = useState<Set<Status>>(new Set());
  const [selectedTags, setSelectedTags] = useState<Set<Tag>>(new Set());
  const [selected, setSelected] = useState<Situation | null>(null);

  useEffect(() => {
    let active = true;
    getSituations().then((result) => { if (active) setData(result); })
      .catch((err: unknown) => { if (active) setError(err instanceof Error ? err.message : 'Unable to load situations.'); });
    return () => { active = false; };
  }, []);

  function togglePriority(p: Priority) {
    setSelectedPriorities((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p); else next.add(p);
      return next;
    });
  }
  function toggleStatus(s: Status) {
    setSelectedStatuses((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s); else next.add(s);
      return next;
    });
  }
  function toggleTag(t: Tag) {
    setSelectedTags((prev) => {
      const next = new Set(prev);
      if (next.has(t)) next.delete(t); else next.add(t);
      return next;
    });
  }
  function clearFilters() {
    setSelectedPriorities(new Set());
    setSelectedStatuses(new Set());
    setSelectedTags(new Set());
    setSearch('');
  }

  const hasFilters = selectedPriorities.size > 0 || selectedStatuses.size > 0 || selectedTags.size > 0 || search.trim().length > 0;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.situations ?? []).filter((s) => {
      if (selectedPriorities.size > 0 && !selectedPriorities.has(s.priority)) return false;
      if (selectedStatuses.size > 0 && !selectedStatuses.has(s.status)) return false;
      if (selectedTags.size > 0 && !s.tags.some((t) => selectedTags.has(t))) return false;
      if (q && !s.title.toLowerCase().includes(q) && !s.id.toLowerCase().includes(q) && !s.description.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data, search, selectedPriorities, selectedStatuses, selectedTags]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const situation of data?.situations ?? []) c[situation.priority] = (c[situation.priority] ?? 0) + 1;
    return c;
  }, [data]);

  if (error) return <div role="alert" className="p-5 text-sm text-red-300">{error}</div>;
  if (!data) return <LoadingView app={app} title="Situations" step="Loading situations…" />;
  const { situations, priorities, statuses, tags } = data;
  return (
    <CategoriesContext.Provider value={data}>
    <div className="relative flex h-full w-full flex-col overflow-hidden text-white">
      {/* Background */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -left-24 -top-32 h-96 w-96 rounded-full bg-rose-500/10 blur-3xl" />
        <div className="absolute right-0 top-10 h-80 w-80 rounded-full bg-violet-500/8 blur-3xl" />
        <div className="absolute bottom-0 left-1/3 h-64 w-64 rounded-full bg-amber-500/8 blur-3xl" />
        <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-black/15 to-black/60" />
      </div>

      <AppToolbar title="Situations" className="relative z-10 pt-1.5">
        <SearchBar label="Search situations" className="min-w-[200px] flex-1"
          placeholder="Search title, ID or description..." value={search} onChange={(event) => setSearch(event.target.value)} />
        <span className="shrink-0 rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
          {situations.filter((s) => !category(statuses, s.status).closed).length} active
        </span>
        <ViewModeControl value={view} onChange={setView} />
        <Link to="/settings/situations" aria-label="Situation settings" title="Situation settings" className="rounded-md p-1.5 text-white/50 hover:bg-white/10 hover:text-white"><HiOutlineCog6Tooth /></Link>
      </AppToolbar>

      <div className="relative z-10 flex min-h-0 flex-1">
      {/* ── Sidebar ────────────────────────────────────────────────────────── */}
      <aside className="relative z-10 flex w-56 shrink-0 flex-col border-r border-white/10 bg-black/30 backdrop-blur-md">
        <ScrollArea label="Situation filters" className="flex-1" contentClassName="px-3 py-3 text-xs">
          {/* Priority */}
          <div className="mb-3">
            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-white/35">Priority</p>
            <div className="flex flex-col gap-0.5">
              {priorities.map((item) => {
                const p = item.id;
                const active = selectedPriorities.has(p);
                const ps = PRIORITY_STYLES[item.color];
                return (
                  <button
                    key={p}
                    onClick={() => togglePriority(p)}
                    className={`flex items-center justify-between rounded-md px-2 py-1 transition ${
                      active ? 'bg-white/10' : 'hover:bg-white/5'
                    }`}
                  >
                    <span className={`flex items-center gap-2 capitalize font-medium ${active ? ps.text : 'text-white/60'}`}>
                      <PriorityDot priority={p} />
                      {item.label}
                    </span>
                    <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] text-white/50">{counts[p] ?? 0}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Status */}
          <div className="mb-3">
            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-white/35">Status</p>
            <div className="flex flex-col gap-0.5">
              {statuses.map((item) => {
                const s = item.id;
                const active = selectedStatuses.has(s);
                const count = situations.filter((st) => st.status === s).length;
                return (
                  <button
                    key={s}
                    onClick={() => toggleStatus(s)}
                    className={`flex items-center justify-between rounded-md px-2 py-1 capitalize transition ${
                      active ? 'bg-white/10 text-white/90' : 'text-white/55 hover:bg-white/5'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      {item.closed
                        ? <HiOutlineCheckCircle className="h-3 w-3" />
                        : <HiOutlineArrowPath className={`h-3 w-3 ${s === 'mitigating' ? 'text-amber-400' : ''}`} />}
                      {item.label}
                    </span>
                    <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] text-white/50">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tags */}
          <div className="mb-3">
            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-white/35">Tags</p>
            <div className="flex flex-col gap-0.5">
              {tags.map((item) => {
                const t = item.id;
                const active = selectedTags.has(t);
                const count = situations.filter((s) => s.tags.includes(t)).length;
                return (
                  <button
                    key={t}
                    onClick={() => toggleTag(t)}
                    className={`flex items-center justify-between rounded-md px-2 py-1 transition ${
                      active ? 'bg-white/10 text-white/90' : 'text-white/55 hover:bg-white/5'
                    }`}
                  >
                    <span className={`flex items-center gap-2 ${PRIORITY_STYLES[item.color].text}`}>
                      {TAG_ICONS[t] ?? <HiOutlineTag className="h-3 w-3" />}
                      {item.label}
                    </span>
                    <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] text-white/50">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </ScrollArea>

        {/* Clear filters */}
        {hasFilters && (
          <div className="border-t border-white/10 px-3 py-2">
            <button
              onClick={clearFilters}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/5 py-1.5 text-xs text-white/50 transition hover:bg-white/10 hover:text-white/80"
            >
              <HiOutlineXMark className="h-3.5 w-3.5" /> Clear filters
            </button>
          </div>
        )}
      </aside>

      {/* ── Main content ────────────────────────────────────────────────────── */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        {/* Topbar */}
        <div className="flex shrink-0 items-center justify-between border-b border-white/10 bg-black/30 px-4 py-2.5 backdrop-blur-md">
          <div>
            <p className="text-sm font-semibold">
              {filtered.length} situation{filtered.length !== 1 ? 's' : ''}
              {hasFilters ? ' (filtered)' : ''}
            </p>
            {hasFilters && (
              <p className="text-[10px] text-white/40">
                {selectedPriorities.size > 0 && `Priority: ${[...selectedPriorities].map((id) => category(priorities, id).label).join(', ')} · `}
                {selectedStatuses.size > 0 && `Status: ${[...selectedStatuses].map((id) => category(statuses, id).label).join(', ')} · `}
                {selectedTags.size > 0 && `Tags: ${[...selectedTags].map((id) => category(tags, id).label).join(', ')}`}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {priorities.map((p) => (
              <span key={p.id} title={p.label} className={`flex items-center gap-1 text-[10px] ${PRIORITY_STYLES[p.color].text}`}>
                <PriorityDot priority={p.id} />
                {counts[p.id] ?? 0}
              </span>
            ))}
          </div>
        </div>

        {/* List + detail */}
        <div className="flex min-h-0 flex-1">
          {/* Situation list */}
          <ScrollArea label="Situation list" className={selected ? 'w-72 shrink-0 border-r border-white/10' : 'flex-1'} contentClassName="flex min-h-full flex-col">
            {filtered.length === 0 ? (
              <div className="flex flex-1 items-center justify-center text-xs text-white/30">
                No situations match the current filters.
              </div>
            ) : (
              <div className={selected ? 'flex flex-col gap-2 p-3' : view === 'grid' ? 'grid grid-cols-1 gap-3 p-3 md:grid-cols-2 xl:grid-cols-3' : 'flex flex-col'}>
                {filtered.map((s) => (
                  selected || view === 'grid' ? <SituationCard
                    key={s.id}
                    situation={s}
                    selected={selected?.id === s.id}
                    onClick={() => setSelected((prev) => (prev?.id === s.id ? null : s))}
                  /> : <SituationRow key={s.id} situation={s} onClick={() => setSelected(s)} />
                ))}
              </div>
            )}
          </ScrollArea>

          {/* Detail panel */}
          {selected && (
            <div className="min-w-0 flex-1">
              <SituationDetail situation={selected} onClose={() => setSelected(null)} />
            </div>
          )}

        </div>
      </div>
      </div>
    </div>
    </CategoriesContext.Provider>
  );
}
