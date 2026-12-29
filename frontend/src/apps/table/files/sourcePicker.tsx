import { HiCircleStack, HiOutlineDocumentText, HiOutlineTableCells } from "react-icons/hi2";
import type { ConnectionsResponse } from "../../../api/connections";
import type { InterfaceFile } from "../../../api/upload";
import type { ContextMenuItems } from "../../../ui/ContextMenu";
import type { FilePickerItem, FilePickerSection } from "../../../ui/FilePicker";
import { fileKey, formatSize, isCsv } from "./tableFiles";

/** Sections and items of the header picker, the same whether a database or a file is open. */
export const SOURCE_SECTIONS: FilePickerSection[] = [
  { id: "postgresql", label: "PostgreSQL", icon: <HiCircleStack /> },
  { id: "mysql", label: "MySQL", icon: <HiCircleStack /> },
  { id: "files", label: "Files", icon: <HiOutlineTableCells /> },
];

export const connectionPickerItems = (connections: ConnectionsResponse): FilePickerItem[] =>
  connections.db.filter((item) => item.db_id !== null).map((item) => {
    const check = item.lastCheck;
    return {
      id: item.db_id!, name: item.name, section: item.engine, icon: <HiCircleStack />,
      color: item.engine === "mysql" ? "#fb923c" : "#60a5fa",
      detail: `${item.username}@${item.host}:${item.port}${item.default_database ? ` / ${item.default_database}` : ""}`,
      keywords: [item.host, item.default_database, item.engine].filter(Boolean).join(" "),
      meta: <span aria-label={!check ? "Not tested" : check.success ? "Reachable" : "Last test failed"}
        title={!check ? "Not tested yet" : check.success ? `Tested ${new Date(check.at).toLocaleString()}` : check.error ?? "Unknown error"}
        className={`inline-block h-1.5 w-1.5 rounded-full ${!check ? "bg-white/20" : check.success ? "bg-emerald-400" : "bg-red-400"}`} />,
    };
  });

export const filePickerItems = (files: InterfaceFile[], menuFor: (file: InterfaceFile) => ContextMenuItems): FilePickerItem[] => files.map((file) => ({
  menu: menuFor(file),
  id: fileKey(file.id), name: file.name, section: "files",
  icon: isCsv(file) ? <HiOutlineDocumentText /> : <HiOutlineTableCells />,
  color: isCsv(file) ? "#34d399" : "#a3e635",
  detail: `${isCsv(file) ? "CSV" : "Excel"} · ${formatSize(file.size)}`,
  keywords: file.destination,
}));
