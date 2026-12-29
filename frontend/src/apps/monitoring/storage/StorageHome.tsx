import { useMemo } from "react";
import { HiOutlineArrowsPointingOut, HiOutlineMagnifyingGlass } from "react-icons/hi2";
import Alert from "../../../ui/Alert";
import Button from "../../../ui/Button";
import Skeleton from "../../../ui/Skeleton";
import type { CleanupItem, FolderTree, LargeFilesResult, StorageVolumes } from "../../../api/monitoring";
import { Panel, UsageMeter } from "../components";
import { formatBytes } from "../format";
import Treemap from "../Treemap";
import { treemapItemsFor, type StorageTool } from "./model";
import { CategoryBar } from "./shared";

function OpenButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button size="sm" variant="secondary" onClick={onClick}>
      <HiOutlineArrowsPointingOut aria-hidden="true" className="h-3.5 w-3.5" /> {label}
    </Button>
  );
}

export default function StorageHome({ volumes, volumesError, rootTree, rootTreeLoading, cleanup, cleanupError, large, largeLoading, largeError, onOpen, onScanLarge }: {
  volumes: StorageVolumes | null;
  volumesError: string;
  rootTree: FolderTree | undefined;
  rootTreeLoading: boolean;
  cleanup: { items: CleanupItem[]; total: number } | null;
  cleanupError: string;
  large: LargeFilesResult | null;
  largeLoading: boolean;
  largeError: string;
  onOpen: (tool: StorageTool, path?: string) => void;
  onScanLarge: () => void;
}) {
  const previewItems = useMemo(() => (rootTree ? treemapItemsFor(rootTree, 16) : []), [rootTree]);
  const topCleanup = cleanup ? [...cleanup.items].filter((i) => i.size > 0).sort((a, b) => b.size - a.size).slice(0, 4) : [];

  return (
    <div className="flex flex-col gap-4">
      <Panel title="Volumes" description={volumes?.disks.length
        ? volumes.disks.map((d) => `${d.name || d.device} · ${d.type} · ${formatBytes(d.size)}`).join("  ·  ")
        : undefined}>
        {volumesError ? <Alert tone="danger" title={volumesError} /> : !volumes ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"><Skeleton className="h-14" /><Skeleton className="h-14" /></div>
        ) : (
          <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">
            {volumes.volumes.map((volume) => (
              <div key={volume.device} className="flex items-end gap-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <UsageMeter label={volume.mount} metric="disk" percent={volume.use}
                    detail={`${formatBytes(volume.used)} / ${formatBytes(volume.size)}`} />
                  <p className="flex flex-wrap gap-x-2 text-[11px] text-gray-500">
                    <span className="font-mono">{volume.device}</span>
                    <span>{volume.type}</span>
                    {volume.label && <span>{volume.label}</span>}
                    <span className="text-gray-400">{formatBytes(volume.available)} free</span>
                  </p>
                </div>
                <Button size="sm" variant="secondary" onClick={() => onOpen("explorer", volume.mount)} title={`Explore ${volume.mount}`}>
                  Explore
                </Button>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Panel title="Disk Map" description={rootTree ? `/ · ${formatBytes(rootTree.size)}` : undefined}
          actions={<OpenButton label="Open explorer" onClick={() => onOpen("explorer", "/")} />}>
          {rootTree ? (
            <Treemap label="Space used in /" items={previewItems} total={rootTree.size} className="relative h-56"
              onSelect={(path) => onOpen("explorer", path)} />
          ) : rootTreeLoading ? <Skeleton className="h-56" /> : null}
        </Panel>

        <Panel title="Reclaimable space" actions={<OpenButton label="Open cleanup" onClick={() => onOpen("cleanup")} />}>
          {cleanupError ? <Alert tone="danger" title={cleanupError} /> : !cleanup ? (
            <div className="space-y-2"><Skeleton className="h-8 w-32" /><Skeleton className="h-36" /></div>
          ) : (
            <div className="space-y-3">
              <p className="text-3xl font-semibold tabular-nums tracking-tight text-white">{formatBytes(cleanup.total)}</p>
              <ul className="divide-y divide-white/5">
                {topCleanup.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                    <span className="truncate text-gray-300">{item.label}</span>
                    <span className="tabular-nums text-gray-100">{formatBytes(item.size)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>

        <Panel title="Large files" description={large ? `${large.count} files over ${large.minSizeMb >= 1024 ? "1 GB" : `${large.minSizeMb} MB`}` : undefined}
          actions={<OpenButton label="Open list" onClick={() => onOpen("large")} />}>
          {largeError ? <Alert tone="danger" title={largeError} /> : largeLoading && !large ? (
            <div className="space-y-2"><Skeleton className="h-8 w-32" /><Skeleton className="h-36" /></div>
          ) : !large ? (
            <Button variant="secondary" onClick={onScanLarge}><HiOutlineMagnifyingGlass aria-hidden="true" className="h-4 w-4" /> Scan /</Button>
          ) : (
            <div className="space-y-3">
              <p className="text-3xl font-semibold tabular-nums tracking-tight text-white">{formatBytes(large.total)}</p>
              <CategoryBar files={large.files} className="h-2" />
              <ul className="divide-y divide-white/5">
                {large.files.slice(0, 4).map((file) => (
                  <li key={file.path} className="flex items-center justify-between gap-3 py-2 text-xs" title={file.path}>
                    <span className="truncate text-gray-300">{file.name}</span>
                    <span className="shrink-0 tabular-nums text-gray-100">{formatBytes(file.size)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
