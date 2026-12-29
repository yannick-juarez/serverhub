import type { ReactElement, ReactNode } from "react";
import { HiOutlineArrowLeft, HiOutlineArrowRight, HiOutlineCodeBracket, HiOutlineFunnel, HiOutlinePlus, HiOutlineTableCells } from "react-icons/hi2";
import type { DatabaseConnection } from "../../../api/connections";
import type { SelectedTable, ViewPanelContent } from "./types";
import AppToolbar from "../../../ui/AppToolbar";
import Button from "../../../ui/Button";
import IconButton from "../../../ui/IconButton";

type DatabaseTopBarProps = {
  /** Connected source; the toolbar only shows the title while none is chosen. */
  source: DatabaseConnection | null;
  selectedTable: SelectedTable | null;
  showSqlPanel: boolean;
  showViewPanel: boolean;
  viewPanelContent: ViewPanelContent;
  onToggleSqlPanel: () => void;
  onToggleViewPanel: (content: Exclude<ViewPanelContent, null>) => void;
  /** Back / Forward through the views left by following links, opening tables or searching. */
  history?: {
    canGoBack: boolean;
    canGoForward: boolean;
    onBack: () => void;
    onForward: () => void;
    backLabel?: string;
    forwardLabel?: string;
  };
  /** Global search field, rendered in the toolbar like the search of other apps. */
  search?: ReactNode;
};

/** Toggle tones, as in the Globe toolbar: a tinted resting state, a stronger fill when pressed. */
const TONES = {
  violet: {
    activeClassName: "border-violet-300/80 bg-violet-400/45 text-white",
    inactiveClassName: "border-violet-400/30 bg-violet-400/20 text-violet-200 enabled:hover:bg-violet-400/30 enabled:hover:text-violet-100",
  },
  sky: {
    activeClassName: "border-sky-300/80 bg-sky-400/45 text-white",
    inactiveClassName: "border-sky-400/30 bg-sky-400/20 text-sky-200 enabled:hover:bg-sky-400/30 enabled:hover:text-sky-100",
  },
  amber: {
    activeClassName: "border-amber-300/80 bg-amber-400/45 text-white",
    inactiveClassName: "border-amber-400/30 bg-amber-400/20 text-amber-200 enabled:hover:bg-amber-400/30 enabled:hover:text-amber-100",
  },
} as const;
type Tone = keyof typeof TONES;
const NAV_CLASS = "border-white/10 bg-white/5 text-slate-300 enabled:hover:bg-white/10 enabled:hover:text-white";
const toggleClassName = "disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40";

const DatabaseTopBar = ({
  source,
  selectedTable,
  showSqlPanel,
  showViewPanel,
  viewPanelContent,
  onToggleSqlPanel,
  onToggleViewPanel,
  history,
  search,
}: DatabaseTopBarProps) => {
  const toggle = (label: string, icon: ReactElement, tone: Tone, active: boolean, onClick: () => void, disabled = false) => (
    <IconButton icon={icon} active={active} aria-pressed={active} aria-label={label} title={label}
      disabled={disabled} onClick={onClick} className={toggleClassName} {...TONES[tone]} />
  );
  const tableView = (content: Exclude<ViewPanelContent, null>) => showViewPanel && viewPanelContent === content;

  return (
    <AppToolbar title="Table" className="pt-1.5">
      {source && history ? (
        <div role="group" aria-label="History" className="flex shrink-0 items-center gap-1">
          <IconButton icon={<HiOutlineArrowLeft />} onClick={history.onBack} disabled={!history.canGoBack} aria-label="Back"
            title={history.backLabel ? `Back to ${history.backLabel} (Alt+←)` : "Back (Alt+←)"} className={toggleClassName} inactiveClassName={NAV_CLASS} />
          <IconButton icon={<HiOutlineArrowRight />} onClick={history.onForward} disabled={!history.canGoForward} aria-label="Forward"
            title={history.forwardLabel ? `Forward to ${history.forwardLabel} (Alt+→)` : "Forward (Alt+→)"} className={toggleClassName} inactiveClassName={NAV_CLASS} />
        </div>
      ) : null}
      {source ? search : null}

      {source ? (
        <div role="group" aria-label="Table views" className={`${search ? "" : "ml-auto "}flex shrink-0 items-center gap-1`}>
          {toggle("SQL editor", <HiOutlineCodeBracket />, "violet", showSqlPanel, onToggleSqlPanel)}
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-white/10" />
          {toggle("Table structure", <HiOutlineTableCells />, "sky", tableView("structure"), () => onToggleViewPanel("structure"), !selectedTable)}
          {toggle("Search & filter", <HiOutlineFunnel />, "amber", tableView("search"), () => onToggleViewPanel("search"), !selectedTable)}
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-white/10" />
          <Button onClick={() => onToggleViewPanel("insert")} disabled={!selectedTable} aria-pressed={tableView("insert")}
            title={selectedTable ? "Insert a row" : "Pick a table to insert rows"}
            className={tableView("insert") ? "ring-2 ring-white/40 ring-offset-1 ring-offset-black" : ""}>
            <HiOutlinePlus aria-hidden="true" className="h-4 w-4" /> Insert
          </Button>
        </div>
      ) : null}
    </AppToolbar>
  );
};

export default DatabaseTopBar;
