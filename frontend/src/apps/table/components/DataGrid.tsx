import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import {
  HiOutlineArrowsPointingOut, HiOutlineArrowTopRightOnSquare, HiOutlineArrowUpRight, HiOutlineLink, HiOutlineCalendar, HiOutlineCheck, HiOutlineCodeBracket,
  HiOutlineEnvelope, HiOutlineHashtag, HiOutlineKey, HiOutlineListBullet, HiOutlineXMark,
} from "react-icons/hi2";
import type { ColumnKind, ColumnReference } from "../../../api/db";
import ScrollArea from "../../../ui/ScrollArea";
import { describeCell, isExpandable, isNumericKind, KIND_LABEL, rawText, type CellView, type DisplayMode } from "./cellFormat";
import type { SortDirection } from "./types";

type DataGridProps = {
  columns: string[];
  rows: Record<string, unknown>[];
  columnTypes: Record<string, ColumnKind>;
  /** Full database type names (from the table structure), shown in header tooltips. */
  columnTypeNames?: Record<string, string>;
  primaryKeys?: Set<string>;
  mode: DisplayMode;
  /** Number of the first row, for the row gutter when paging. */
  rowOffset: number;
  selected: Set<number>;
  onToggleRow: (rowIndex: number) => void;
  onToggleAll: (checked: boolean) => void;
  sort: { column: string; direction: SortDirection } | null;
  onSort?: (column: string) => void;
  editingCell: { rowIndex: number; column: string } | null;
  editingValue: string;
  isSaving: boolean;
  onEditingValueChange: (value: string) => void;
  onStartEdit?: (rowIndex: number, column: string) => void;
  onCommitEdit: () => void;
  onCancelEdit: () => void;
  onContextMenu: (event: MouseEvent, rowIndex: number, column: string | null) => void;
  onInspect: (rowIndex: number, column: string) => void;
  /** Columns that point to a row of another table (foreign keys), shown as links in formatted mode. */
  references?: Record<string, ColumnReference>;
  /** Label of a referenced row: a string, null when it has none, undefined while loading. */
  getReferenceLabel?: (column: string, value: string) => string | null | undefined;
  onOpenReference?: (column: string, value: unknown) => void;
};

const referenceText = (reference: ColumnReference) =>
  `${reference.schema ? `${reference.schema}.` : ""}${reference.table}.${reference.column}${reference.inferred ? " (guessed from the name)" : ""}`;

const isLinkable = (value: unknown) => (typeof value === "number" || typeof value === "string" || typeof value === "bigint") && `${value}` !== "";

const KIND_ICON: Partial<Record<ColumnKind, typeof HiOutlineHashtag>> = {
  integer: HiOutlineHashtag, number: HiOutlineHashtag, date: HiOutlineCalendar, datetime: HiOutlineCalendar,
  json: HiOutlineCodeBracket, array: HiOutlineListBullet, boolean: HiOutlineCheck,
};

function CellContent({ view }: { view: CellView }): ReactNode {
  switch (view.kind) {
    case "null":
      return <span className="text-[10px] font-medium uppercase tracking-wide text-slate-600">null</span>;
    case "boolean":
      return view.value
        ? <span className="inline-flex items-center gap-1 text-emerald-300"><HiOutlineCheck aria-hidden="true" className="h-3.5 w-3.5" />true</span>
        : <span className="inline-flex items-center gap-1 text-slate-500"><HiOutlineXMark aria-hidden="true" className="h-3.5 w-3.5" />false</span>;
    case "number":
      return <span className="tabular-nums text-sky-200">{view.text}</span>;
    case "date":
      return <span className="text-slate-200" title={view.detail}>{view.text}</span>;
    case "link":
      return (
        <a href={view.href} target="_blank" rel="noopener noreferrer" title={view.href} onClick={(event) => event.stopPropagation()}
          className="inline-flex max-w-full items-center gap-1 text-sky-300 underline decoration-sky-300/30 underline-offset-2 hover:decoration-sky-300">
          <span className="truncate">{view.text}</span>
          <HiOutlineArrowTopRightOnSquare aria-hidden="true" className="h-3 w-3 shrink-0" />
        </a>
      );
    case "email":
      return (
        <a href={view.href} onClick={(event) => event.stopPropagation()}
          className="inline-flex max-w-full items-center gap-1 text-sky-300 underline decoration-sky-300/30 underline-offset-2 hover:decoration-sky-300">
          <HiOutlineEnvelope aria-hidden="true" className="h-3 w-3 shrink-0" /><span className="truncate">{view.text}</span>
        </a>
      );
    case "json":
      return <span className="font-mono text-amber-200/90">{view.preview}</span>;
    case "color":
      return <span className="inline-flex items-center gap-1.5 font-mono"><span aria-hidden="true" className="h-3 w-3 rounded-sm border border-white/20" style={{ background: view.color }} />{view.text}</span>;
    case "binary":
      return <span className="italic text-slate-500">{view.text}</span>;
    case "mono":
      return <span className="font-mono text-slate-300">{view.text}</span>;
    case "text":
      return <span className="text-slate-200">{view.long ? view.text.replace(/\s+/g, " ") : view.text}</span>;
  }
}

const DataGrid = ({
  columns, rows, columnTypes, columnTypeNames, primaryKeys, mode, rowOffset, selected, onToggleRow, onToggleAll,
  sort, onSort, editingCell, editingValue, isSaving, onEditingValueChange, onStartEdit, onCommitEdit, onCancelEdit,
  onContextMenu, onInspect, references, getReferenceLabel, onOpenReference,
}: DataGridProps) => {
  const selectAllRef = useRef<HTMLInputElement>(null);
  const allSelected = rows.length > 0 && selected.size === rows.length;

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = selected.size > 0 && selected.size < rows.length;
  }, [selected, rows.length]);

  return (
    <ScrollArea
      label="Result rows"
      className="min-h-0 flex-1"
      contentClassName="w-max min-w-full"
      inertia={false}
    >
      <table className="min-w-full border-separate border-spacing-0 text-xs">
        <thead>
          <tr>
            <th className="sticky left-0 top-0 z-30 w-8 border-b border-r border-white/10 bg-zinc-950 px-2 py-2 text-left">
              <input ref={selectAllRef} type="checkbox" checked={allSelected} aria-label="Select all rows"
                onChange={(event) => onToggleAll(event.target.checked)} className="cursor-pointer accent-white" />
            </th>
            {columns.map((column) => {
              const kind = columnTypes[column];
              const reference = references?.[column];
              const Icon = primaryKeys?.has(column) ? HiOutlineKey : reference ? HiOutlineLink : kind ? KIND_ICON[kind] : undefined;
              const sorted = sort?.column === column;
              const baseTypeName = columnTypeNames?.[column] ?? (kind ? KIND_LABEL[kind] : undefined);
              const typeName = reference ? `${baseTypeName ? `${baseTypeName} · ` : ""}→ ${referenceText(reference)}` : baseTypeName;
              const label = (
                <span className="inline-flex items-center gap-1.5">
                  {Icon ? <Icon aria-hidden="true" className={`h-3 w-3 shrink-0 ${primaryKeys?.has(column) ? "text-amber-300" : reference ? "text-sky-300" : "text-slate-500"}`} /> : null}
                  <span>{column}</span>
                  {sorted ? <span aria-hidden="true" className="text-[10px] text-white">{sort?.direction === "asc" ? "▲" : "▼"}</span> : null}
                </span>
              );
              return (
                <th key={column} scope="col" aria-sort={sorted ? (sort?.direction === "asc" ? "ascending" : "descending") : undefined}
                  className={`sticky top-0 z-20 whitespace-nowrap border-b border-white/10 bg-zinc-950 px-3 py-2 font-semibold text-slate-200 text-left`}>
                  {onSort ? (
                    <button type="button" onClick={() => onSort(column)} title={`${typeName ? `${typeName} · ` : ""}Sort by ${column}`}
                      className="rounded hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40">
                      {label}
                    </button>
                  ) : <span title={typeName}>{label}</span>}
                </th>
              );
            })}
            {/* Takes the width left over, so the data columns keep their content width. */}
            <th aria-hidden="true" className="sticky top-0 z-20 w-full border-b border-white/10 bg-zinc-950 p-0" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => {
            const isSelected = selected.has(rowIndex);
            const rowTone = isSelected ? "bg-zinc-800" : rowIndex % 2 === 0 ? "bg-zinc-950" : "bg-black";
            return (
              <tr key={rowIndex} className="group" onContextMenu={(event) => onContextMenu(event, rowIndex, null)}>
                <td className={`sticky left-0 z-10 border-b border-r border-white/5 px-2 py-1 ${rowTone} group-hover:bg-zinc-900`}>
                  <input type="checkbox" checked={isSelected} onChange={() => onToggleRow(rowIndex)} aria-label={`Select row ${rowOffset + rowIndex + 1}`}
                    className="block cursor-pointer accent-white" />
                </td>
                {columns.map((column) => {
                  const value = row[column];
                  const kind = columnTypes[column];
                  const isEditing = editingCell?.rowIndex === rowIndex && editingCell.column === column;
                  const view = describeCell(value, kind, column, mode);
                  const expandable = isExpandable(view);
                  const reference = mode === "formatted" && isLinkable(value) ? references?.[column] : undefined;
                  const referenceLabel = reference ? getReferenceLabel?.(column, `${value}`) : undefined;
                  const alignRight = isNumericKind(kind) && !reference;
                  return (
                    <td
                      key={column}
                      className={`border-b border-white/5 px-3 py-1 ${rowTone} group-hover:bg-zinc-900 ${alignRight ? "text-right" : "text-left"}`}
                      onDoubleClick={onStartEdit ? () => onStartEdit(rowIndex, column) : undefined}
                      onContextMenu={(event) => { event.stopPropagation(); onContextMenu(event, rowIndex, column); }}
                    >
                      {isEditing ? (
                        <input
                          autoFocus
                          aria-label={`Edit ${column}`}
                          value={editingValue}
                          disabled={isSaving}
                          onChange={(event) => onEditingValueChange(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") { event.preventDefault(); onCommitEdit(); }
                            if (event.key === "Escape") { event.preventDefault(); event.currentTarget.dataset.skipCommit = "1"; onCancelEdit(); }
                          }}
                          onBlur={(event) => { if (event.currentTarget.dataset.skipCommit !== "1") onCommitEdit(); }}
                          className="w-full min-w-40 rounded border border-white/40 bg-zinc-950 px-1 py-0.5 font-mono text-xs text-white outline-none focus:ring-2 focus:ring-white/30"
                        />
                      ) : (
                        <div className={`relative flex max-w-[22rem] items-center gap-1 ${alignRight ? "justify-end" : ""}`}
                          title={reference || view.kind === "date" ? undefined : mode === "formatted" && value !== null && value !== undefined ? rawText(value).slice(0, 500) : undefined}>
                          {reference ? (
                            <button type="button"
                              onClick={(event) => { event.stopPropagation(); onOpenReference?.(column, value); }}
                              title={`Open ${reference.table} ${value}${referenceLabel ? ` · ${referenceLabel}` : ""}`}
                              className="group/link inline-flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden rounded-md border border-white/10 bg-white/[0.04] py-px pl-1.5 pr-1 text-left transition hover:border-sky-300/40 hover:bg-sky-400/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/50">
                              <span className="min-w-[4ch] shrink-[3] truncate font-mono text-[11px] tabular-nums text-slate-400">{`${value}`}</span>
                              {referenceLabel ? <span className="min-w-[6ch] shrink truncate text-slate-100">{referenceLabel}</span>
                                : referenceLabel === undefined ? <span aria-hidden="true" className="h-2 w-12 animate-pulse rounded bg-white/10 motion-reduce:animate-none" /> : null}
                              <HiOutlineArrowUpRight aria-hidden="true" className="h-3 w-3 shrink-0 text-slate-500 transition group-hover/link:text-sky-300" />
                            </button>
                          ) : (
                            <span className="min-w-0 truncate"><CellContent view={view} /></span>
                          )}
                          {expandable ? (
                            <button type="button" aria-label={`Open ${column} value`} title="Open value"
                              onClick={(event) => { event.stopPropagation(); onInspect(rowIndex, column); }}
                              className="shrink-0 rounded p-0.5 text-slate-500 opacity-0 transition hover:bg-white/10 hover:text-white focus-visible:opacity-100 group-hover:opacity-100">
                              <HiOutlineArrowsPointingOut aria-hidden="true" className="h-3 w-3" />
                            </button>
                          ) : null}
                        </div>
                      )}
                    </td>
                  );
                })}
                <td aria-hidden="true" className={`border-b border-white/5 p-0 ${rowTone} group-hover:bg-zinc-900`} />
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollArea>
  );
};

export default DataGrid;
