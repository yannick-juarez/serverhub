import { LuDatabase, LuDownload, LuExternalLink, LuFile, LuFileImage, LuFileText, LuFolder, LuPlay, LuPlug, LuShoppingBag } from "react-icons/lu";
import { Link } from "react-router-dom";
import type { NodeDefinition, NodeResult } from "../../api/graphs";
import { reducedImage } from "../../api/graph-images";
import Button from "../../ui/Button";
import ScrollArea from "../../ui/ScrollArea";
import { cellText, formatSize, pinColors } from "./model";

const fileIcon = (kind: unknown) => kind === "image" ? <LuFileImage className="h-3.5 w-3.5 text-lime-300" />
  : kind === "document" ? <LuFileText className="h-3.5 w-3.5 text-sky-300" /> : <LuFile className="h-3.5 w-3.5 text-gray-400" />;

const filesHref = (path: string) => `/files?path=${encodeURIComponent(path)}`;
const parentOf = (path: string) => path.replace(/\/[^/]*$/, "") || "/";

export default function PreviewPanel({ title, definition, result, running, exporting, onExport, onRun }: {
  title: string;
  definition?: NodeDefinition;
  result?: NodeResult;
  running: boolean;
  exporting: boolean;
  onExport: () => void;
  onRun: () => void;
}) {
  const output = result?.output;
  const header = <div className="flex items-center gap-3 border-b border-white/10 px-3 py-1.5">
    <span className="text-xs font-semibold text-gray-200">{definition ? title : "Data preview"}</span>
    {output && "rows" in output && <span className="flex items-center gap-1.5 text-[11px] text-gray-400">
      <span className={`h-2 w-2 rounded-full ${pinColors[output.type].fill}`} />
      {output.rows.length < output.total ? `First ${output.rows.length.toLocaleString()} of ${output.total.toLocaleString()} rows` : `${output.total.toLocaleString()} rows`}
      {" · "}{pinColors[output.type].label.toLowerCase()}
      {output.files && <span className="font-medium text-gray-200" title="Total size of the distinct files (a file on several rows counts once)">
        {" · "}{formatSize(output.files.size)}{output.files.count !== output.total && ` in ${output.files.count.toLocaleString()} file${output.files.count === 1 ? "" : "s"}`}
      </span>}
    </span>}
    {result && <span className="text-[11px] text-gray-500">{result.durationMs} ms</span>}
    {running && <span className="text-[11px] text-white">Running…</span>}
    <span className="flex-1" />
    {output && "rows" in output && output.total > 0 && <Button size="sm" variant="secondary" loading={exporting} onClick={onExport}>
      <LuDownload className="h-3.5 w-3.5" />Export CSV
    </Button>}
  </div>;

  if (!definition) return <div className="flex h-full flex-col">{header}
    <p className="m-auto text-xs text-gray-500">Select a node to inspect the data flowing out of it.</p>
  </div>;
  if (!result || result.status !== "ok" || !output) return <div className="flex h-full flex-col">{header}
    <div className="m-auto flex max-w-lg flex-col items-center gap-3 px-4 text-center">
      <p className={`text-xs ${result?.status === "error" ? "text-rose-300" : "text-gray-500"}`}>
        {result?.error ?? (running ? "Running…" : "Run the graph to preview this node.")}
      </p>
      {!running && <Button size="sm" variant={result?.status === "error" ? "secondary" : "primary"} onClick={onRun} title="Run (Ctrl+Enter)">
        <LuPlay className="h-3.5 w-3.5" />{result?.status === "error" ? "Run again" : "Run"}
      </Button>}
    </div>
  </div>;

  if (output.type === "database" || output.type === "shopify" || output.type === "prestashop" || output.type === "mailaccount" || output.type === "api") return <div className="flex h-full flex-col">{header}
    <div className="m-auto flex items-center gap-2 text-sm text-gray-200">
      {output.type === "database" ? <LuDatabase className="h-4 w-4 text-cyan-300" /> : output.type === "api" ? <LuPlug className="h-4 w-4 text-orange-300" /> : <LuShoppingBag className={`h-4 w-4 ${output.type === "shopify" ? "text-lime-300" : "text-cyan-300"}`} />}{output.label}
    </div>
  </div>;
  if (output.type === "folder") {
    const listing = output.listing;
    const count = (value: number, noun: string) => `${value.toLocaleString()} ${noun}${value === 1 ? "" : "s"}`;
    const shownCount = listing?.entries.length ?? 0;
    const allCount = listing ? listing.folders + listing.files : 0;
    return <div className="flex h-full min-h-0 flex-col">{header}
      <div className="flex items-center gap-2 border-b border-white/10 px-3 py-1.5 text-xs text-gray-200">
        <LuFolder className="h-3.5 w-3.5 shrink-0 text-yellow-300" /><span className="truncate font-mono text-[11px]">{output.path}</span>
        {listing && <span className="shrink-0 text-[11px] text-gray-400">
          · {count(listing.folders, "folder")} · {count(listing.files, "file")}{shownCount < allCount && ` · first ${shownCount.toLocaleString()} shown`}
        </span>}
        <span className="flex-1" />
        <Link to={filesHref(output.path)} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2 py-1 text-[11px] font-semibold hover:bg-white/10">
          <LuExternalLink className="h-3 w-3" />Open in Files
        </Link>
      </div>
      {!listing ? <p className="m-auto text-xs text-gray-500">The folder could not be read.</p>
        : allCount === 0 ? <p className="m-auto text-xs text-gray-500">This folder is empty.</p>
        : <ScrollArea label="Folder preview" className="flex-1" inertia={false}>
          <table className="min-w-full border-separate border-spacing-0 text-[11.5px]">
            <thead className="sticky top-0 z-10 bg-zinc-950">
              <tr>{["Name", "Size", "Modified"].map((label) => <th key={label} className="border-b border-white/10 px-3 py-1.5 text-left font-semibold text-gray-400">{label}</th>)}</tr>
            </thead>
            <tbody>
              {listing.entries.map((entry) => {
                const full = `${output.path.replace(/\/+$/, "")}/${entry.name}`;
                return <tr key={entry.name} className="hover:bg-white/[0.03]">
                  <td className="border-b border-white/5 px-3 py-1">
                    <span className="flex items-center gap-1.5">
                      {entry.isDirectory ? <LuFolder className="h-3.5 w-3.5 text-yellow-300" /> : fileIcon(entry.kind)}
                      {entry.isDirectory
                        ? <Link to={filesHref(full)} className="text-gray-100 hover:underline" title="Open in Files">{entry.name}</Link>
                        : <span className="text-gray-200">{entry.name}</span>}
                    </span>
                  </td>
                  <td className="whitespace-nowrap border-b border-white/5 px-3 py-1 text-gray-400">{entry.size === null ? "—" : formatSize(entry.size)}</td>
                  <td className="whitespace-nowrap border-b border-white/5 px-3 py-1 text-gray-400">{entry.modified ? new Date(entry.modified).toLocaleString() : "—"}</td>
                </tr>;
              })}
            </tbody>
          </table>
        </ScrollArea>}
    </div>;
  }

  const isFiles = output.type === "files";
  const columns = output.columns.length ? output.columns : ["(no columns)"];
  return <div className="flex h-full min-h-0 flex-col">{header}
    {output.total === 0 ? <p className="m-auto text-xs text-gray-500">No rows.</p> :
      <ScrollArea label="Data preview" className="flex-1" inertia={false}>
        <table className="min-w-full border-separate border-spacing-0 text-[11.5px]">
          <thead className="sticky top-0 z-10 bg-zinc-950">
            <tr>
              <th className="border-b border-white/10 px-2 py-1 text-right font-mono font-normal text-gray-600">#</th>
              {isFiles && <th className="border-b border-white/10 px-2 py-1" />}
              {columns.map((column) => <th key={column} className="whitespace-nowrap border-b border-white/10 px-2 py-1 text-left font-mono font-semibold text-gray-300">{column}</th>)}
            </tr>
          </thead>
          <tbody>
            {output.rows.map((row, index) => <tr key={index} className="odd:bg-white/[0.02] hover:bg-white/[0.06]">
              <td className="px-2 py-1 text-right font-mono text-gray-600">{index + 1}</td>
              {isFiles && <td className="px-2 py-1">
                <Link to={filesHref(parentOf(cellText(row.path)))} title="Open the containing folder in Files" className="flex items-center gap-1 text-gray-400 hover:text-white">
                  {fileIcon(row.kind)}<LuExternalLink className="h-3 w-3" />
                </Link>
              </td>}
              {columns.map((column) => {
                const value = row[column];
                const text = column === "size" && isFiles && typeof value === "number" ? formatSize(value) : cellText(value);
                return <td key={column} title={text.length > 60 ? text : undefined}
                  className={`max-w-[22rem] truncate whitespace-nowrap px-2 py-1 ${value === null || value === "" ? "text-gray-600" : Array.isArray(value) ? "text-pink-100" : typeof value === "number" ? "text-sky-200 tabular-nums" : "text-gray-200"}`}>
                  {value === null ? "null"
                    : typeof value === "string" && (value.startsWith("/api/graph-photos/") || value.startsWith("data:image/"))
                      ? <img loading="lazy" decoding="async" src={reducedImage(value, 128)} alt="" className="h-6 w-6 rounded object-cover" />
                      : Array.isArray(value) ? <span className="font-mono">[{text}]</span>
                        : column === "links" && value && typeof value === "object"
                          ? <span className="font-mono text-violet-200">{Object.entries(value as Record<string, unknown[]>).map(([label, refs]) => `${label}: ${Array.isArray(refs) ? refs.length : 0}`).join(" · ")}</span>
                          : text}
                </td>;
              })}
            </tr>)}
          </tbody>
        </table>
      </ScrollArea>}
  </div>;
}
