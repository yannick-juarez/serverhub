import type { ColumnInfo } from "../../../api/db";
import type { SelectedTable } from "./types";
import Alert from "../../../ui/Alert";
import ScrollArea from "../../../ui/ScrollArea";
import Skeleton from "../../../ui/Skeleton";

type StructurePanelProps = {
  selectedTable: SelectedTable | null;
  structureColumns: ColumnInfo[];
  isLoading: boolean;
  error: string;
};

const StructurePanel = ({ structureColumns, isLoading, error }: StructurePanelProps) => {
  return (
    <>
      {error ? (
        <Alert tone="danger" title="Unable to load structure" className="mb-3">{error}</Alert>
      ) : null}
      <ScrollArea label="Table columns" className="min-h-0 flex-1">
        {isLoading ? (
          <div className="space-y-1.5" aria-busy="true" aria-label="Loading structure">{Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-8 w-full" />)}</div>
        ) : structureColumns.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-white/10 text-slate-400">
                  <th className="px-3 py-2 text-left font-semibold">Column</th>
                  <th className="px-3 py-2 text-left font-semibold">Type</th>
                  <th className="px-3 py-2 text-left font-semibold">Nullable</th>
                  <th className="px-3 py-2 text-left font-semibold">Default</th>
                  <th className="px-3 py-2 text-left font-semibold">Key</th>
                  <th className="px-3 py-2 text-left font-semibold">Extra</th>
                </tr>
              </thead>
              <tbody>
                {structureColumns.map((col, index) => (
                  <tr key={col.column_name} className={`border-b border-white/5 ${index % 2 === 0 ? "bg-white/[0.02]" : ""}`}>
                    <td className="px-3 py-2 font-mono text-white">{col.column_name}</td>
                    <td className="px-3 py-2 font-mono text-slate-300">
                      <div>
                        {col.data_type}
                        {col.character_maximum_length ? `(${col.character_maximum_length})` : ""}
                        {col.numeric_precision !== null && col.numeric_scale !== null ? `(${col.numeric_precision},${col.numeric_scale})` : ""}
                      </div>
                      {col.enum_values && Array.isArray(col.enum_values) && col.enum_values.length > 0 && (
                        <div className="mt-1 text-[10px] text-emerald-300">
                          [{col.enum_values.join(", ")}]
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <span className={`rounded px-2 py-0.5 text-[10px] ${col.is_nullable === "YES" ? "bg-amber-500/20 text-amber-200" : "bg-slate-500/20 text-slate-300"}`}>
                        {col.is_nullable === "YES" ? "NULL" : "NOT NULL"}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-mono text-slate-400">
                      {col.column_default || "-"}
                    </td>
                    <td className="px-3 py-2">
                      {col.column_key ? (
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] ${
                            col.column_key === "PRI"
                              ? "bg-rose-500/20 text-rose-200"
                              : col.column_key === "UNI"
                              ? "bg-blue-500/20 text-blue-200"
                              : col.column_key === "MUL"
                              ? "bg-purple-500/20 text-purple-200"
                              : "bg-slate-500/20 text-slate-300"
                          }`}
                        >
                          {col.column_key}
                        </span>
                      ) : col.references ? null : (
                        "-"
                      )}
                      {col.references ? (
                        <span title={col.references.inferred ? "Guessed from the column name" : "Foreign key"}
                          className={`ml-1 inline-block whitespace-nowrap rounded px-2 py-0.5 font-mono text-[10px] ${col.references.inferred ? "border border-dashed border-sky-300/30 text-sky-200/80" : "bg-sky-500/20 text-sky-200"}`}>
                          → {col.references.schema && col.references.schema !== "public" ? `${col.references.schema}.` : ""}{col.references.table}.{col.references.column}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-slate-400">{col.extra || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="py-6 text-center text-xs text-slate-400">No columns found</p>
        )}
      </ScrollArea>
    </>
  );
};

export default StructurePanel;
