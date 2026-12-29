import { HiOutlineArrowPath, HiOutlineSparkles } from "react-icons/hi2";
import Alert from "../../../ui/Alert";
import Badge from "../../../ui/Badge";
import Button from "../../../ui/Button";
import Skeleton from "../../../ui/Skeleton";
import type { CleanupItem } from "../../../api/monitoring";
import { formatBytes } from "../format";
import { SubpageHeader } from "./shared";

export default function CleanupPage({ cleanup, error, busy, onBack, onMeasure, onClean, onCleanSafe }: {
  cleanup: { items: CleanupItem[]; total: number } | null;
  error: string;
  busy: boolean;
  onBack: () => void;
  onMeasure: () => void;
  onClean: (item: CleanupItem) => void;
  onCleanSafe: () => void;
}) {
  const items = cleanup ? [...cleanup.items].sort((a, b) => b.size - a.size) : [];
  const safeTotal = items.filter((i) => i.risk === "safe" && !i.error).reduce((sum, i) => sum + i.size, 0);

  return (
    <div className="flex flex-col gap-3">
      <SubpageHeader title="Reclaimable space" detail={cleanup ? formatBytes(cleanup.total) : undefined} onBack={onBack} actions={<>
        <Button variant="secondary" disabled={busy} onClick={onMeasure}>
          <HiOutlineArrowPath aria-hidden="true" className="h-4 w-4" /> Measure again
        </Button>
        <Button disabled={busy || safeTotal === 0} onClick={onCleanSafe}>
          <HiOutlineSparkles aria-hidden="true" className="h-4 w-4" /> Clean safe items · {formatBytes(safeTotal)}
        </Button>
      </>} />

      {error ? <Alert tone="danger" title={error} /> : !cleanup ? (
        <div className="space-y-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-14" />)}</div>
      ) : (
        <ul className="divide-y divide-white/5 rounded-lg border border-white/10 bg-black">
          {items.map((item) => {
            const share = cleanup.total > 0 ? (item.size / cleanup.total) * 100 : 0;
            return (
              <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <div className="min-w-[12rem] flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-gray-100">{item.label}</span>
                    {item.risk === "review" && <Badge tone="warning" className="!px-1.5 !py-0 text-[10px]">Review</Badge>}
                  </div>
                  <p className={`mt-0.5 text-xs ${item.error ? "text-red-300" : "text-gray-500"}`}>{item.error ?? item.description}</p>
                </div>
                <div className="hidden w-40 md:block">
                  <div className="h-1 overflow-hidden rounded-full bg-white/10">
                    <div className="h-full rounded-full bg-white/60" style={{ width: `${share}%` }} />
                  </div>
                </div>
                <span className="w-24 text-right text-sm tabular-nums text-white">{formatBytes(item.size)}</span>
                <Button size="sm" variant="secondary" disabled={busy || item.size === 0 || Boolean(item.error)} onClick={() => onClean(item)}>Clean</Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
