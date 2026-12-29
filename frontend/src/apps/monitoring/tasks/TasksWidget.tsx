import { useEffect, useMemo, useState } from "react";
import { HiOutlineArrowsPointingOut } from "react-icons/hi2";
import { fetchCronJobs, type CronJob } from "../../../api/cron";
import Alert from "../../../ui/Alert";
import Button from "../../../ui/Button";
import Skeleton from "../../../ui/Skeleton";
import { Panel } from "../components";
import { errorMessage } from "../format";
import { humanizeSchedule } from "./schedule";

const PREVIEW_COUNT = 3;

function nextRunTime(job: CronJob): number {
  const time = job.nextRun ? new Date(job.nextRun).getTime() : NaN;
  return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time;
}

function formatNextRun(job: CronJob): string {
  if (!job.enabled) return "Paused";
  const time = nextRunTime(job);
  if (!Number.isFinite(time)) return "—";
  const minutes = Math.round((time - Date.now()) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `in ${minutes} min`;
  if (minutes < 24 * 60) return `in ${Math.round(minutes / 60)} h`;
  return `in ${Math.round(minutes / (24 * 60))} d`;
}

/** Overview widget for scheduled tasks (cron); `onOpen` opens the full Tasks manager. */
export default function TasksWidget({ onOpen }: { onOpen: () => void }) {
  const [jobs, setJobs] = useState<CronJob[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetchCronJobs()
      .then((result) => { if (!cancelled) setJobs(result); })
      .catch((err) => { if (!cancelled) setError(errorMessage(err)); });
    return () => { cancelled = true; };
  }, []);

  const active = jobs?.filter((job) => job.enabled).length ?? 0;
  const preview = useMemo(() => (jobs ?? [])
    .slice()
    .sort((a, b) => Number(b.enabled) - Number(a.enabled) || nextRunTime(a) - nextRunTime(b) || a.name.localeCompare(b.name))
    .slice(0, PREVIEW_COUNT), [jobs]);

  return (
    <Panel title="Scheduled tasks"
      description={jobs ? `${active} active · ${jobs.length - active} paused` : undefined}
      actions={
        <Button size="sm" variant="secondary" onClick={onOpen}>
          <HiOutlineArrowsPointingOut aria-hidden="true" className="h-3.5 w-3.5" /> Open tasks
        </Button>
      }>
      {error ? <Alert tone="danger" title={error} /> : !jobs ? (
        <div className="space-y-2"><Skeleton className="h-8" /><Skeleton className="h-8" /><Skeleton className="h-8" /></div>
      ) : jobs.length === 0 ? (
        <p className="text-xs text-gray-400">No scheduled tasks yet.</p>
      ) : (
        <ul className="-my-2 divide-y divide-white/5">
          {preview.map((job) => (
            <li key={job.id}>
              <button type="button" onClick={onOpen} title={job.command}
                className="flex w-full items-center gap-3 py-2 text-left text-xs hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/40">
                <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${job.enabled ? "bg-emerald-400" : "bg-gray-500"}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-gray-200">{job.name}</span>
                  <span className="block truncate text-[11px] text-gray-500">{humanizeSchedule(job.schedule) ?? <span className="font-mono">{job.schedule}</span>}</span>
                </span>
                <span className={`shrink-0 tabular-nums ${job.enabled ? "text-gray-300" : "text-gray-500"}`}>{formatNextRun(job)}</span>
              </button>
            </li>
          ))}
          {jobs.length > PREVIEW_COUNT && (
            <li className="py-2 text-[11px] text-gray-500">+ {jobs.length - PREVIEW_COUNT} more</li>
          )}
        </ul>
      )}
    </Panel>
  );
}
