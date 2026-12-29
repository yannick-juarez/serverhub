import { useMemo, useState } from "react";
import { HiOutlineMagnifyingGlass, HiOutlineServerStack } from "react-icons/hi2";
import Alert from "../../../ui/Alert";
import Button from "../../../ui/Button";
import EmptyState from "../../../ui/EmptyState";
import SegmentedControl from "../../../ui/SegmentedControl";
import Skeleton from "../../../ui/Skeleton";
import type { LargeFilesResult } from "../../../api/monitoring";
import { formatBytes, formatRelativeDate } from "../format";
import { canPreview, useMediaViewer, type MediaItem } from "../../../components/MediaViewer/context";
import { groupFiles, groupOf, type DeleteTarget, type MinSize } from "./model";
import { CategoryBar, DeleteFileButton, SubpageHeader } from "./shared";

export default function LargeFilesPage({ path, minSize, result, loading, error, onBack, onMinSize, onScan, onDelete }: {
  path: string;
  minSize: MinSize;
  result: LargeFilesResult | null;
  loading: boolean;
  error: string;
  onBack: () => void;
  onMinSize: (value: MinSize) => void;
  onScan: () => void;
  onDelete: (target: DeleteTarget) => void;
}) {
  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const groups = useMemo(() => groupFiles(result?.files ?? []), [result]);
  const listedTotal = groups.reduce((sum, g) => sum + g.size, 0);
  const files = useMemo(() => (result?.files ?? []).filter((f) => !groupFilter || groupOf(f.category).id === groupFilter), [result, groupFilter]);
  const viewer = useMediaViewer();
  const previewable = useMemo<MediaItem[]>(() => files.filter((f) => canPreview(f.name, "storage"))
    .map((f) => ({ source: "storage", path: f.path, name: f.name, size: f.size })), [files]);

  return (
    <div className="flex flex-col gap-3">
      <SubpageHeader title="Large files" detail={result ? `${result.count} files · ${formatBytes(result.total)}` : undefined} onBack={onBack} actions={<>
        <span className="max-w-[16rem] truncate font-mono text-xs text-gray-400" title={path}>{path}</span>
        <SegmentedControl<MinSize> label="Minimum size" hideLabel value={minSize} onChange={onMinSize} options={[
          { value: "50", label: "50 MB" }, { value: "100", label: "100 MB" }, { value: "500", label: "500 MB" }, { value: "1024", label: "1 GB" },
        ]} />
        <Button loading={loading} onClick={onScan}>
          {!loading && <HiOutlineMagnifyingGlass aria-hidden="true" className="h-4 w-4" />} Scan
        </Button>
      </>} />

      {error ? <Alert tone="danger" title={error} />
        : loading && !result ? <div className="space-y-2"><Skeleton className="h-8" /><Skeleton className="h-96" /></div>
        : !result ? <EmptyState icon={<HiOutlineServerStack />} title="No scan yet" action={<Button onClick={onScan}>Scan {path}</Button>} />
        : result.files.length === 0 ? <EmptyState title="No file above this size" />
        : (
          <div className={`flex flex-col gap-3 transition-opacity ${loading ? "pointer-events-none opacity-50" : ""}`}>
            <div className="space-y-3 rounded-lg border border-white/10 bg-black p-4">
              <CategoryBar files={result.files} activeGroup={groupFilter} />
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by type">
                <button type="button" aria-pressed={!groupFilter} onClick={() => setGroupFilter(null)}
                  className={`rounded-md border px-2 py-1 text-xs transition ${!groupFilter ? "border-white bg-white text-black" : "border-white/10 text-gray-300 hover:bg-white/5"}`}>
                  All · {formatBytes(listedTotal)}
                </button>
                {groups.map((group) => (
                  <button key={group.id} type="button" aria-pressed={groupFilter === group.id}
                    onClick={() => setGroupFilter(groupFilter === group.id ? null : group.id)}
                    className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition ${groupFilter === group.id ? "border-white bg-white text-black" : "border-white/10 text-gray-300 hover:bg-white/5"}`}>
                    <span aria-hidden="true" className="h-2 w-2 rounded-sm" style={{ backgroundColor: group.color }} />
                    {group.label} · {formatBytes(group.size)} <span className="text-[11px] opacity-60">({group.count})</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-hidden rounded-lg border border-white/10 bg-black">
              <table className="w-full text-xs">
                <thead className="sticky top-0 z-10 bg-black">
                  <tr className="border-b border-white/10 text-left text-gray-400">
                    <th scope="col" className="px-4 py-2 font-medium">File</th>
                    <th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">Type</th>
                    <th scope="col" className="hidden px-4 py-2 font-medium lg:table-cell">Owner</th>
                    <th scope="col" className="hidden px-4 py-2 font-medium lg:table-cell">Modified</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">Size</th>
                    <th scope="col" className="w-10 px-4 py-2"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {files.map((file) => {
                    const group = groupOf(file.category);
                    return (
                      <tr key={file.path} className="group border-b border-white/5 last:border-0 hover:bg-white/5">
                        <td className="max-w-0 px-4 py-1.5">
                          {canPreview(file.name, "storage") ? (
                            <button type="button" title="Preview" onClick={() => viewer.open(previewable, previewable.findIndex((p) => p.path === file.path), { onChange: onScan })}
                              className="block max-w-full truncate text-left font-medium text-gray-100 hover:text-white hover:underline">{file.name}</button>
                          ) : <p className="truncate font-medium text-gray-100">{file.name}</p>}
                          <p className="truncate font-mono text-[11px] text-gray-500" title={file.path}>{file.path.slice(0, file.path.length - file.name.length)}</p>
                        </td>
                        <td className="hidden whitespace-nowrap px-4 py-1.5 text-gray-300 md:table-cell">
                          <span className="inline-flex items-center gap-1.5">
                            <span aria-hidden="true" className="h-2 w-2 rounded-sm" style={{ backgroundColor: group.color }} />{group.label}
                          </span>
                        </td>
                        <td className="hidden whitespace-nowrap px-4 py-1.5 text-gray-400 lg:table-cell">{file.owner}</td>
                        <td className="hidden whitespace-nowrap px-4 py-1.5 text-gray-400 lg:table-cell" title={new Date(file.modified).toLocaleString()}>
                          {formatRelativeDate(file.modified)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-1.5 text-right tabular-nums text-white">{formatBytes(file.size)}</td>
                        <td className="px-4 py-1.5 text-right">
                          <DeleteFileButton name={file.name} onClick={() => onDelete({ path: file.path, name: file.name, size: file.size })} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {result.count > result.files.length && (
                <p className="border-t border-white/10 px-4 py-2 text-xs text-gray-500">Showing the {result.files.length} largest of {result.count} files.</p>
              )}
            </div>
          </div>
        )}
    </div>
  );
}
