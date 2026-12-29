import type { ColumnInfo } from "../../../api/db";
import type { SelectedTable } from "./types";
import Alert from "../../../ui/Alert";
import Button from "../../../ui/Button";
import ScrollArea from "../../../ui/ScrollArea";
import Skeleton from "../../../ui/Skeleton";

type InsertPanelProps = {
  selectedTable: SelectedTable | null;
  structureColumns: ColumnInfo[];
  isLoading: boolean;
  error: string;
  formData: Record<string, string>;
  insertError: string;
  isInserting: boolean;
  isEditMode: boolean;
  onChange: (columnName: string, value: string) => void;
  onSubmit: () => void;
  onReset: () => void;
};

const InsertPanel = ({
  structureColumns,
  isLoading,
  error,
  formData,
  insertError,
  isInserting,
  isEditMode,
  onChange,
  onSubmit,
  onReset,
}: InsertPanelProps) => {
  return (
    <>
      <ScrollArea label={isEditMode ? "Edit row fields" : "Insert row fields"} className="min-h-0 flex-1" contentClassName="space-y-3 pr-1">
        {isLoading ? (
          <div className="space-y-1.5" aria-busy="true" aria-label="Loading structure">{Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-8 w-full" />)}</div>
        ) : error ? (
          <Alert tone="danger" title="Unable to load structure">{error}</Alert>
        ) : structureColumns.length > 0 ? (
          <>

            {insertError && (
              <Alert tone="danger" title={isEditMode ? "Update failed" : "Insert failed"}>{insertError}</Alert>
            )}

            <div className="space-y-4">
              {structureColumns
                .filter((col) => !col.extra?.includes("auto_increment") && !col.column_default?.includes("nextval"))
                .map((col) => {
                  const isRequired = col.is_nullable?.toLowerCase() === "no" && !col.column_default;
                  const dataType = col.data_type?.toLowerCase() || "";

                  let inputType = "text";
                  if (
                    dataType.includes("int") ||
                    dataType.includes("decimal") ||
                    dataType.includes("numeric") ||
                    dataType.includes("float") ||
                    dataType.includes("double")
                  ) {
                    inputType = "number";
                  } else if (dataType.includes("date") || dataType.includes("time")) {
                    inputType = dataType.includes("timestamp") ? "datetime-local" : "date";
                  } else if (dataType.includes("bool")) {
                    inputType = "checkbox";
                  }

                  return (
                    <div key={col.column_name} className="space-y-1">
                      <label className="flex items-center gap-2 text-sm">
                        <span className="font-medium">{col.column_name}</span>
                        <span className="text-xs text-slate-400">({col.data_type})</span>
                        {isRequired && <span className="text-red-400">*</span>}
                        {col.column_default && (
                          <span className="text-xs text-amber-400" title={`Default: ${col.column_default}`}>
                            [default]
                          </span>
                        )}
                      </label>

                      {inputType === "checkbox" ? (
                        <input
                          type="checkbox"
                          checked={formData[col.column_name] === "true" || formData[col.column_name] === "1"}
                          onChange={(e) => onChange(col.column_name, e.target.checked ? "true" : "false")}
                          className="h-4 w-4 rounded accent-white focus:ring-2 focus:ring-white/30"
                        />
                      ) : col.enum_values && Array.isArray(col.enum_values) && col.enum_values.length > 0 ? (
                        <select
                          value={formData[col.column_name] || ""}
                          onChange={(e) => onChange(col.column_name, e.target.value)}
                          className="w-full rounded-md border border-gray-500/10 bg-white/5 px-3 py-2 text-xs text-white placeholder:text-white/60 focus:outline-none focus:ring-2 focus:ring-white/30 transition"
                        >
                          <option value="">-- Select {col.column_name} --</option>
                          {col.enum_values.map((enumValue) => (
                            <option key={enumValue} value={enumValue}>
                              {enumValue}
                            </option>
                          ))}
                        </select>
                      ) : dataType.includes("text") || (col.character_maximum_length && Number(col.character_maximum_length) > 100) ? (
                        <textarea
                          value={formData[col.column_name] || ""}
                          onChange={(e) => onChange(col.column_name, e.target.value)}
                          placeholder={col.column_default ? `Default: ${col.column_default}` : ""}
                          rows={3}
                          className="w-full rounded-md border border-gray-500/10 bg-white/5 px-3 py-2 text-xs text-white placeholder:text-white/60 focus:outline-none focus:ring-2 focus:ring-white/30 transition"
                        />
                      ) : (
                        <input
                          type={inputType}
                          value={formData[col.column_name] || ""}
                          onChange={(e) => onChange(col.column_name, e.target.value)}
                          placeholder={col.column_default ? `Default: ${col.column_default}` : ""}
                          step={
                            dataType.includes("float") || dataType.includes("double") || dataType.includes("decimal")
                              ? "any"
                              : undefined
                          }
                          className="w-full rounded-md border border-gray-500/10 bg-white/5 px-3 py-2 text-xs text-white placeholder:text-white/60 focus:outline-none focus:ring-2 focus:ring-white/30 transition"
                        />
                      )}
                    </div>
                  );
                })}
            </div>

            <div className="flex gap-2 pt-4 border-t border-white/10">
              <Button className="flex-1" onClick={onSubmit} loading={isInserting} disabled={isInserting}>
                {isEditMode ? "Update row" : "Insert row"}
              </Button>
              <Button variant="secondary" onClick={onReset} disabled={isInserting}>Reset</Button>
            </div>
          </>
        ) : (
          <p className="py-6 text-center text-xs text-slate-400">No columns found</p>
        )}
      </ScrollArea>
    </>
  );
};

export default InsertPanel;
