import { HiOutlineArrowRight } from "react-icons/hi2";
import type { SearchRowHit } from "../../../api/db";
import { summarizeHit, type Snippet } from "./searchHit";

/** Text with the first occurrence of the needle highlighted. */
export function Highlighted({ text, needle }: { text: string; needle: string }) {
  const index = needle ? text.toLowerCase().indexOf(needle.toLowerCase()) : -1;
  if (index < 0) return <>{text}</>;
  return <>{text.slice(0, index)}<mark className="rounded-sm bg-amber-300/25 px-px text-amber-100">{text.slice(index, index + needle.length)}</mark>{text.slice(index + needle.length)}</>;
}

function SnippetLine({ value }: { value: Snippet }) {
  return (
    <span className="flex min-w-0 items-baseline gap-1.5">
      <span className="shrink-0 rounded bg-white/5 px-1.5 py-px text-[10px] text-slate-400">{value.column}</span>
      <span className="min-w-0 truncate text-slate-300">
        {value.before}{value.match ? <mark className="rounded-sm bg-amber-300/25 px-px text-amber-100">{value.match}</mark> : null}{value.after}
      </span>
    </span>
  );
}

/**
 * One search match, as a readable entry: a title, where the text was found, and the row's id.
 * `compact` is for the header suggestions (one snippet, table name shown).
 */
export default function RowHitItem({ hit, needle, compact = false, showTable = false }: { hit: SearchRowHit; needle: string; compact?: boolean; showTable?: boolean }) {
  const summary = summarizeHit(hit, needle);
  const snippets = compact ? summary.snippets.slice(0, 1) : summary.snippets;
  return (
    <span className="flex min-w-0 flex-1 items-start gap-3">
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span className={`truncate ${compact ? "text-xs" : "text-sm"} font-medium text-white`}>
            {summary.titleMatches ? <Highlighted text={summary.title} needle={needle} /> : summary.title}
          </span>
          {showTable ? <span className="shrink-0 text-[11px] text-slate-500">in {hit.table}</span> : null}
          {summary.keyText ? <span className="shrink-0 rounded border border-white/10 px-1 font-mono text-[10px] text-slate-500">{summary.keyText}</span> : null}
        </span>
        {snippets.map((value) => <SnippetLine key={value.column} value={value} />)}
        {summary.titleMatches && summary.titleColumn && !compact && summary.snippets.length === 0 ? (
          <span className="block text-[11px] text-slate-500">matched in {summary.titleColumn}</span>
        ) : null}
        {!compact && summary.details.length > 0 ? (
          <span className="block truncate text-[11px] text-slate-500">
            {summary.details.map(([column, value]) => `${column}: ${value}`).join(" · ")}
          </span>
        ) : null}
      </span>
      {!compact ? <HiOutlineArrowRight aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-slate-600 transition group-hover:translate-x-0.5 group-hover:text-white" /> : null}
    </span>
  );
}
