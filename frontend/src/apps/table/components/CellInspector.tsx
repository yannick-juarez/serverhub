import { useState } from "react";
import { HiOutlineArrowTopRightOnSquare, HiOutlineClipboard } from "react-icons/hi2";
import type { ColumnKind } from "../../../api/db";
import Badge from "../../../ui/Badge";
import Button from "../../../ui/Button";
import Modal from "../../../ui/Modal";
import ScrollArea from "../../../ui/ScrollArea";
import SegmentedControl from "../../../ui/SegmentedControl";
import { copyText } from "../../../ui/clipboard";
import { useToaster } from "../../../ui/toaster-context";
import { describeCell, KIND_LABEL, rawText } from "./cellFormat";

export type InspectedCell = { column: string; value: unknown; kind?: ColumnKind; typeName?: string; rowNumber: number };

/** Full view of one value: pretty JSON, wrapped long text, date details, with copy and open actions. */
export default function CellInspector({ cell, onClose }: { cell: InspectedCell | null; onClose: () => void }) {
  const toaster = useToaster();
  const [view, setView] = useState<"formatted" | "raw">("formatted");
  if (!cell) return null;

  const raw = rawText(cell.value);
  const described = describeCell(cell.value, cell.kind, cell.column, "formatted");
  const formatted = described.kind === "json" ? described.pretty
    : described.kind === "date" ? `${described.text}\n${described.detail}`
    : described.kind === "number" ? described.text
    : raw;
  const shown = view === "raw" ? raw : formatted;
  const isNull = cell.value === null || cell.value === undefined;
  const typeLabel = cell.typeName ?? (cell.kind ? KIND_LABEL[cell.kind] : "Value");
  const lines = shown.split("\n").length;

  const copy = async () => {
    try {
      await copyText(raw);
      toaster.success("Value copied");
    } catch (error) {
      toaster.error("Copy failed", { description: error instanceof Error ? error.message : undefined });
    }
  };

  return (
    <Modal open title={cell.column} size="md" onClose={onClose}
      headerContent={<span className="flex items-center gap-2 text-xs text-slate-400"><Badge>{typeLabel}</Badge>Row {cell.rowNumber}</span>}>
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl label="Value view" hideLabel value={view} onChange={setView}
          options={[{ value: "formatted", label: "Formatted" }, { value: "raw", label: "Raw" }]} />
        <span className="text-xs text-slate-500">{isNull ? "NULL" : `${raw.length.toLocaleString()} characters · ${lines.toLocaleString()} line${lines === 1 ? "" : "s"}`}</span>
      </div>
      <ScrollArea label={`${cell.column} value`} className="max-h-[60vh] rounded-lg border border-white/10 bg-black">
        {isNull ? (
          <p className="p-4 text-xs uppercase tracking-wide text-slate-500">null</p>
        ) : (
          <pre className={`p-4 text-xs leading-relaxed text-slate-200 ${described.kind === "json" || view === "raw" ? "font-mono" : "font-sans"} whitespace-pre-wrap break-words`}>{shown}</pre>
        )}
      </ScrollArea>
      <div className="flex flex-wrap justify-end gap-2">
        {described.kind === "link" ? (
          <Button variant="secondary" onClick={() => window.open(described.href, "_blank", "noopener,noreferrer")}>
            <HiOutlineArrowTopRightOnSquare aria-hidden="true" className="h-4 w-4" /> Open link
          </Button>
        ) : null}
        <Button variant="secondary" disabled={isNull} onClick={() => { void copy(); }}>
          <HiOutlineClipboard aria-hidden="true" className="h-4 w-4" /> Copy value
        </Button>
        <Button onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}
