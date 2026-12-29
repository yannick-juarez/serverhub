import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArchiveBoxIcon, ArrowLeftIcon, ArrowRightIcon, CalendarDaysIcon, DocumentDuplicateIcon, Cog6ToothIcon, PencilIcon, PlusIcon, TrashIcon, ShareIcon, ViewColumnsIcon,
} from "@heroicons/react/24/outline";
import Cookies from "js-cookie";
import { useNavigate, useSearchParams } from "react-router-dom";
import { fetchCalendars, fetchEvents, fetchMasks, type Calendar, type CalendarEvent, type Mask } from "../../api/calendar";
import { tasksApi, type GhostPlacement, type ListFields, type Task, type TaskBoard, type TaskChanges, type TaskList, type TaskMember } from "../../api/tasks";
import { useAppHeader } from "../../components/Header/appHeader";
import { withMaskNames } from "../../components/planning/constants";
import { useEnvironments } from "../../core/environments/context";
import { environmentStorage } from "../../core/environments/storage";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import Button from "../../ui/Button";
import ConfirmDialog from "../../ui/ConfirmDialog";
import type { ContextMenuItems } from "../../ui/ContextMenu";
import type { FilePickerItem, FilePickerProps } from "../../ui/FilePicker";
import LoadingView from "../../ui/LoadingView";
import MultiSelect from "../../ui/MultiSelect";
import SearchBar from "../../ui/SearchBar";
import SegmentedControl from "../../ui/SegmentedControl";
import Select from "../../ui/Select";
import { useToaster } from "../../ui/toaster-context";
import { app } from "./app";
import BoardView from "./BoardView";
import CardTile from "./CardTile";
import { BoardDialog, DeleteListDialog, ListDialog } from "./dialogs";
import { buildTaskBoard } from "./focus";
import FocusView from "./FocusView";
import type { FlowLink } from "./graph";
import GraphView from "./GraphView";
import PlanDialog from "./PlanDialog";
import SettingsPanel, { type SettingsSection } from "./SettingsPanel";
import TaskPanel from "./TaskPanel";
import { cardsOf, dueDate, isFiltering, matchesFilters, moveLocally, nextSlots, NO_FILTERS, type DueFilter, type Filters } from "./model";

const BOARD_KEY = "tasks_board";
type View = "board" | "graph" | "focus";
type DialogState =
  | { kind: "board" }
  | { kind: "list"; list: TaskList | null }
  | { kind: "delete-list"; list: TaskList }
  | { kind: "plan" };

const settled = <T,>(result: PromiseSettledResult<T>, fallback: T): T => result.status === "fulfilled" ? result.value : fallback;
const messageOf = (reason: unknown, fallback: string) => reason instanceof Error && reason.message ? reason.message : fallback;

export default function TasksPage() {
  useDocumentTitle("Tasks");
  const navigate = useNavigate();
  const toaster = useToaster();
  const { active } = useEnvironments();
  const planningEnabled = !active?.apps || active.apps.includes("calendar");
  const graphEnabled = !active?.apps || active.apps.includes("graph");
  const [searchParams, setSearchParams] = useSearchParams();
  const username = Cookies.get("user")?.trim().toLowerCase() ?? "";

  const [boards, setBoards] = useState<TaskBoard[]>([]);
  /** Every task of the environment, archived ones included. */
  const [tasks, setTasks] = useState<Task[]>([]);
  const [members, setMembers] = useState<TaskMember[]>([]);
  const [ghosts, setGhosts] = useState<GhostPlacement[]>([]);
  // From Planning; empty when that app is disabled here.
  const [calendars, setCalendars] = useState<Calendar[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [masks, setMasks] = useState<Mask[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [view, setViewState] = useState<View>(() => {
    const saved = localStorage.getItem("tasks_view");
    return saved === "focus" || saved === "graph" ? saved : "board";
  });
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [addingTo, setAddingTo] = useState<string | null>(null);
  /** Column the new task form is open for. */
  const [creatingIn, setCreatingIn] = useState<string | null>(null);
  const [settings, setSettings] = useState<SettingsSection | null>(null);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [deleting, setDeleting] = useState<Task | null>(null);
  /** Changes in flight: a refresh meanwhile would show the state before them. */
  const pending = useRef(0);

  const refreshSchedule = useCallback(async () => {
    const [schedule, planned] = await Promise.allSettled([tasksApi.fetchSchedule(), fetchEvents()]);
    if (schedule.status === "fulfilled") setGhosts(schedule.value);
    if (planned.status === "fulfilled") setEvents(planned.value);
  }, []);

  const load = useCallback(async () => {
    try {
      // Boards first: opening them the first time places the existing tasks on a board.
      const loadedBoards = await tasksApi.fetchBoards();
      const loadedTasks = await tasksApi.fetchTasks(true);
      if (pending.current) return;
      setBoards(loadedBoards);
      setTasks(loadedTasks);
      setLoadError(null);
      setLoaded(true);
    } catch (reason) {
      setLoadError(messageOf(reason, "The boards could not be loaded."));
      return;
    }
    const [people, cals, mks] = await Promise.allSettled([tasksApi.fetchMembers(), fetchCalendars(), fetchMasks(), refreshSchedule()]);
    setMembers(settled(people, []));
    setCalendars(settled(cals, []));
    setMasks(withMaskNames(settled(mks, [])));
  }, [refreshSchedule]);

  useEffect(() => { void load(); }, [load]);
  // Boards are shared: catch up with the others when coming back to the tab.
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible" && !pending.current) void load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  // Automations and other members change boards too: an open one follows.
  useEffect(() => {
    if (!loaded) return;
    let seen: string | null = null;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible" || pending.current) return;
      tasksApi.fetchRevision().then((revision) => {
        if (pending.current) return;
        if (seen !== null && revision !== seen) void load();
        seen = revision;
      }).catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [loaded, load]);

  // ── Open board and card ─────────────────────────────────────────────────────

  const cardId = searchParams.get("card");
  const openTask = cardId ? tasks.find((task) => task.task_id === cardId) ?? null : null;
  const [boardId, setBoardId] = useState<string | null>(() => environmentStorage.getItem(BOARD_KEY));
  const requestedBoard = searchParams.get("board");
  const activeBoards = boards.filter((item) => !item.archived_at);
  const board = boards.find((item) => item.board_id === (openTask?.board_id ?? requestedBoard ?? boardId)) ?? activeBoards[0] ?? null;
  const currentBoardId = board?.board_id;
  // A link to a card opens its board behind it, which stays once the card is closed.
  useEffect(() => {
    if (!currentBoardId) return;
    setBoardId(currentBoardId);
    environmentStorage.setItem(BOARD_KEY, currentBoardId);
  }, [currentBoardId]);

  const setCard = useCallback((id: string | null) => setSearchParams((params) => {
    if (id) params.set("card", id); else params.delete("card");
    return params;
  }, { replace: !id }), [setSearchParams]);
  useEffect(() => {
    if (!loaded || !cardId || openTask) return;
    toaster.warning("This task no longer exists");
    setCard(null);
  }, [loaded, cardId, openTask, setCard, toaster]);

  function openCard(id: string) { setCreatingIn(null); setSettings(null); setCard(id); }
  function openBoard(id: string) {
    setFilters(NO_FILTERS);
    setAddingTo(null);
    setCreatingIn(null);
    setBoardId(id);
    if (view === "focus") setView("board");
    setSearchParams((params) => { params.delete("card"); params.set("board", id); return params; });
  }
  function setView(next: View) {
    setViewState(next);
    localStorage.setItem("tasks_view", next);
  }

  // ── Changes ─────────────────────────────────────────────────────────────────

  /** Runs a change; when it fails, reports it, reads the real state again and rejects. */
  async function change<T>(action: () => Promise<T>, failure: string): Promise<T> {
    pending.current += 1;
    let failed = false;
    try {
      return await action();
    } catch (reason) {
      failed = true;
      toaster.error(failure, { description: messageOf(reason, "") || undefined });
      throw reason;
    } finally {
      pending.current -= 1;
      if (failed) void load();
    }
  }
  const quietly = (promise: Promise<unknown>) => { void promise.catch(() => undefined); };
  const replaceTasks = (changed: Task[]) => {
    const byId = new Map(changed.map((task) => [task.task_id, task]));
    setTasks((previous) => previous.map((task) => {
      const next = byId.get(task.task_id);
      return next ? { ...next, comment_count: task.comment_count } : task;
    }));
  };
  const replaceBoard = (next: TaskBoard) => setBoards((previous) => previous.map((item) => item.board_id === next.board_id ? next : item));

  async function addCard(listId: string, title: string) {
    const created = await change(() => tasksApi.createTask({ title, list_id: listId }), "The task was not added");
    setTasks((previous) => [...previous, created]);
  }

  async function createCard(fields: TaskChanges & { title: string }) {
    const created = await change(() => tasksApi.createTask(fields), "The task was not created");
    setTasks((previous) => [...previous, created]);
    void refreshSchedule();
  }

  /** Links two nodes of the graph: a requirement, or a deadline when a task goes to an event. */
  function linkTasks(from: string, to: string) {
    const [source, target] = [from, to].map((key) => key.slice(key.indexOf(":") + 1));
    const task = tasks.find((item) => item.task_id === (to.startsWith("task:") ? target : source));
    if (!task) return;
    quietly(updateCard(task, to.startsWith("event:") ? { deadline_event_id: target, deadline: null }
      : from.startsWith("event:") ? { dependency_event_ids: [...task.dependency_event_ids, source] } : { dependencies: [...task.dependencies, source] }));
  }
  function unlinkTasks({ from, to, kind }: FlowLink) {
    const [source, target] = [from, to].map((key) => key.slice(key.indexOf(":") + 1));
    const task = tasks.find((item) => item.task_id === (kind === "deadline" ? source : target));
    if (!task) return;
    quietly(updateCard(task, kind === "deadline" ? { deadline_event_id: null }
      : { dependencies: task.dependencies.filter((id) => id !== source), dependency_event_ids: task.dependency_event_ids.filter((id) => id !== source) }));
  }

  async function updateCard(task: Task, patch: TaskChanges) {
    const { archived, ...fields } = patch;
    setTasks((previous) => previous.map((item) => item.task_id === task.task_id
      ? { ...item, ...fields, ...(archived === undefined ? {} : { archived_at: archived ? new Date().toISOString() : null }) } : item));
    const updated = await change(() => tasksApi.updateTask(task.task_id, patch), "The task was not saved");
    replaceTasks([updated]);
    void refreshSchedule();
    return updated;
  }

  async function moveCard(taskId: string, listId: string, beforeId: string | null) {
    setTasks((previous) => moveLocally(previous, taskId, listId, beforeId, boards));
    const ordered = await change(() => tasksApi.moveTask(taskId, listId, beforeId), "The task was not moved");
    replaceTasks(ordered);
    void refreshSchedule();
  }

  async function duplicateCard(task: Task) {
    const copy = await change(() => tasksApi.duplicateTask(task.task_id), "The task was not duplicated");
    setTasks((previous) => [...previous, copy]);
    void refreshSchedule();
    return copy;
  }

  async function deleteCard(task: Task) {
    await change(() => tasksApi.deleteTask(task.task_id), "The task was not deleted");
    if (cardId === task.task_id) setCard(null);
    setTasks((previous) => previous.filter((item) => item.task_id !== task.task_id)
      .map((item) => ({ ...item, dependencies: item.dependencies.filter((id) => id !== task.task_id) })));
    void refreshSchedule();
  }

  function archiveCard(task: Task) {
    quietly(updateCard(task, { archived: true }).then(() => toaster.success("Task archived", {
      action: { label: "Undo", onClick: () => quietly(updateCard(task, { archived: false })) },
    })));
  }

  async function startCard(task: Task, replaceTaskId?: string) {
    const { started, completed } = await tasksApi.startTask(task.task_id, replaceTaskId);
    replaceTasks(completed ? [started, completed] : [started]);
    void refreshSchedule();
  }

  async function moveList(listId: string, beforeId: string | null) {
    if (!board) return;
    const others = board.lists.filter((list) => list.list_id !== listId);
    const moved = board.lists.find((list) => list.list_id === listId);
    if (!moved) return;
    const index = beforeId ? others.findIndex((list) => list.list_id === beforeId) : -1;
    others.splice(index < 0 ? others.length : index, 0, moved);
    replaceBoard({ ...board, lists: others });
    const lists = await change(() => tasksApi.reorderLists(board.board_id, others.map((list) => list.list_id)), "The column was not moved");
    replaceBoard({ ...board, lists });
  }

  async function saveList(list: TaskList | null, fields: ListFields) {
    if (!board) return;
    if (list) {
      const updated = await tasksApi.updateList(list.list_id, fields);
      replaceBoard({ ...board, lists: board.lists.map((item) => item.list_id === updated.list_id ? updated : item) });
      if (updated.status !== list.status) await load();
    } else {
      const created = await tasksApi.createList(board.board_id, fields);
      replaceBoard({ ...board, lists: [...board.lists, created] });
    }
  }

  async function saveBoard(fields: { name: string; color: string; lists?: ListFields[] }) {
    const created = await tasksApi.createBoard(fields);
    setBoards((previous) => [...previous, created]);
    openBoard(created.board_id);
  }

  // ── Derived ─────────────────────────────────────────────────────────────────

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(timer); }, []);
  const archivedBoards = useMemo(() => new Set(boards.filter((item) => item.archived_at).map((item) => item.board_id)), [boards]);
  const openTasks = useMemo(() => tasks.filter((task) => !task.archived_at && !(task.board_id && archivedBoards.has(task.board_id))), [tasks, archivedBoards]);
  // Prerequisites count even when they are archived.
  const { blockedReason, requirements } = useMemo(() => buildTaskBoard(tasks, events, ghosts, now), [tasks, events, ghosts, now]);
  const slots = useMemo(() => nextSlots(events, ghosts, now), [events, ghosts, now]);
  const visible = useMemo(() => isFiltering(filters)
    ? new Set(tasks.filter((task) => matchesFilters(task, filters, events, now)).map((task) => task.task_id)) : null, [tasks, filters, events, now]);
  const boardTasks = board ? tasks.filter((task) => task.board_id === board.board_id) : [];
  const blockedOf = (task: Task) => task.status === "todo" ? blockedReason(task) : null;

  /** Opens the form of a new task, in the first column unless one is given. */
  function newTask(listId?: string) {
    const target = listId ?? board?.lists[0]?.list_id;
    if (!target) return;
    if (cardId) setCard(null);
    setSettings(null);
    setCreatingIn(target);
  }
  function openInGraph(graphId?: string) {
    if (!board) return;
    navigate(graphId ? `/graph/${encodeURIComponent(graphId)}` : `/graph?tasks=${encodeURIComponent(board.board_id)}`);
  }

  const cardMenu = (task: Task): ContextMenuItems => {
    const lists = board?.lists ?? [];
    const cards = task.list_id ? cardsOf(tasks, task.list_id) : [];
    const index = cards.findIndex((item) => item.task_id === task.task_id);
    return [
      { label: "Edit task", icon: <PencilIcon />, onSelect: () => openCard(task.task_id) },
      { label: "Duplicate", icon: <DocumentDuplicateIcon />, onSelect: () => quietly(duplicateCard(task)) },
      { type: "separator" },
      { type: "label", label: "Move to" },
      ...lists.filter((list) => list.list_id !== task.list_id)
        .map((list) => ({ id: list.list_id, label: list.name, icon: <ArrowRightIcon />, onSelect: () => quietly(moveCard(task.task_id, list.list_id, null)) })),
      index > 0 && { label: "Top of the column", onSelect: () => quietly(moveCard(task.task_id, task.list_id!, cards[0].task_id)) },
      index >= 0 && index < cards.length - 1 && { label: "Bottom of the column", onSelect: () => quietly(moveCard(task.task_id, task.list_id!, null)) },
      { type: "separator" },
      { label: "Archive", icon: <ArchiveBoxIcon />, onSelect: () => archiveCard(task) },
      { label: "Delete", icon: <TrashIcon />, tone: "danger", onSelect: () => setDeleting(task) },
    ];
  };

  const listMenu = (list: TaskList): ContextMenuItems => {
    const lists = board?.lists ?? [];
    const index = lists.findIndex((item) => item.list_id === list.list_id);
    const cards = cardsOf(tasks, list.list_id);
    return [
      { label: "New task", icon: <PlusIcon />, onSelect: () => newTask(list.list_id) },
      { label: "Edit column", icon: <PencilIcon />, onSelect: () => setDialog({ kind: "list", list }) },
      { type: "separator" },
      index > 0 && { label: "Move left", icon: <ArrowLeftIcon />, onSelect: () => quietly(moveList(list.list_id, lists[index - 1].list_id)) },
      index < lists.length - 1 && { label: "Move right", icon: <ArrowRightIcon />, onSelect: () => quietly(moveList(list.list_id, lists[index + 2]?.list_id ?? null)) },
      { type: "separator" },
      { label: "Archive all tasks", icon: <ArchiveBoxIcon />, disabled: !cards.length,
        onSelect: () => quietly(Promise.all(cards.map((task) => updateCard(task, { archived: true }))).then(() => toaster.success(`${cards.length} task${cards.length === 1 ? "" : "s"} archived`))) },
      { label: "Delete column", icon: <TrashIcon />, tone: "danger", disabled: lists.length <= 1, title: lists.length <= 1 ? "A board needs at least one column" : undefined,
        onSelect: () => setDialog({ kind: "delete-list", list }) },
    ];
  };

  const busy = !loaded || !!dialog || !!openTask || !!creatingIn || !!deleting;
  const picker: FilePickerProps = {
    label: "Boards", recentKey: "tasks_recent_boards", loading: !loaded && !loadError, placeholder: "Open board",
    sections: [{ id: "boards", label: "Boards", icon: <ViewColumnsIcon /> }, { id: "archived", label: "Archived", icon: <ArchiveBoxIcon /> }],
    items: boards.map((item): FilePickerItem => ({
      id: item.board_id, name: item.name, section: item.archived_at ? "archived" : "boards", icon: <ViewColumnsIcon />, color: item.color,
      updatedAt: item.updated_at, meta: tasks.filter((task) => task.board_id === item.board_id && !task.archived_at).length,
      actions: [
        { label: "Board settings", icon: <Cog6ToothIcon />, onSelect: () => { openBoard(item.board_id); setSettings("board"); } },
        ...(graphEnabled && !item.archived_at ? [{ label: "Open in Graph", icon: <ShareIcon />, onSelect: () => navigate(`/graph?tasks=${encodeURIComponent(item.board_id)}`) }] : []),
      ],
    })),
    selected: board ? [board.board_id] : [],
    onSelect: openBoard,
    actions: [{ label: "New board", icon: <PlusIcon />, onSelect: () => setDialog({ kind: "board" }) }],
  };
  useAppHeader({
    picker,
    menus: [
      { label: "File", items: [
        { name: "New task", shortcut: "N", disabled: busy || !board, action: () => newTask() },
        { name: "New column", disabled: busy || !board, action: () => { setView("board"); setDialog({ kind: "list", list: null }); } },
        { name: "New board", shortcut: "Shift+N", disabled: busy, action: () => setDialog({ kind: "board" }) },
      ] },
      { label: "Board", items: [
        { name: "Settings", disabled: busy || !board, action: () => setSettings("board") },
        { name: "Labels", disabled: busy || !board, action: () => setSettings("labels") },
        ...(graphEnabled ? [{ name: "Automations", disabled: busy || !board, action: () => setSettings("automations") },
          { name: "Open in Graph", disabled: busy || !board, action: () => openInGraph() }] : []),
        ...(planningEnabled ? [{ name: "Generate to planning", shortcut: "G", disabled: busy, action: () => setDialog({ kind: "plan" }) }] : []),
        { name: "Archived tasks", disabled: busy || !board, action: () => setSettings("archive") },
      ] },
      { label: "View", items: [
        { name: "Board", disabled: busy, action: () => setView("board") },
        { name: "Graph", disabled: busy, action: () => setView("graph") },
        { name: "Focus", disabled: busy, action: () => setView("focus") },
        { name: "Refresh", shortcut: "R", disabled: busy, action: () => { void load(); } },
      ] },
    ],
    status: { tone: loadError ? "error" : loaded ? "idle" : "pending", text: loadError ?? (loaded ? "" : "Loading…") },
  });

  if (!loaded && !loadError) return <LoadingView app={app} title="Tasks" step="Loading boards…" />;

  return (
    <div className="flex h-full flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-white/10 bg-black px-2 py-1.5 sm:px-3">
        <h1 className="mr-1 flex min-w-0 items-center gap-2 text-base font-semibold text-white">
          {view !== "focus" && board && <span className="h-3 w-3 shrink-0 rounded-sm" style={{ backgroundColor: board.color }} />}
          <span className="truncate">{view === "focus" ? "Focus" : board?.name ?? "Tasks"}</span>
          {view !== "focus" && board?.archived_at && <span className="text-xs font-normal text-amber-200">Archived</span>}
        </h1>
        <SegmentedControl<View> label="Tasks view" hideLabel value={view} onChange={setView} className="shrink-0"
          options={[{ value: "board", label: "Board" }, { value: "graph", label: "Graph" }, { value: "focus", label: "Focus" }]} />
        <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">
          {view !== "focus" && board && <>
            <SearchBar label="Search tasks" placeholder="Search tasks" className="w-44" value={filters.query}
              onChange={(event) => setFilters({ ...filters, query: event.target.value })} />
            <MultiSelect label="Labels" prefix="Labels" placeholder="All" bulkActions={false} value={filters.labels} onChange={(labels) => setFilters({ ...filters, labels })}
              options={board.labels.map((label) => ({ value: label.label_id, label: label.name, color: label.color }))} />
            {members.length > 1 && <MultiSelect label="Members" prefix="Members" placeholder="All" bulkActions={false} value={filters.members}
              onChange={(chosen) => setFilters({ ...filters, members: chosen })} options={members.map((member) => ({ value: member.user_id, label: member.username }))} />}
            <Select<DueFilter> label="Deadline" prefix="Deadline" placeholder="Any" highlight value={filters.due} onChange={(due) => setFilters({ ...filters, due })}
              onClear={() => setFilters({ ...filters, due: null })}
              options={[{ value: "overdue", label: "Overdue" }, { value: "week", label: "Next 7 days" }, { value: "none", label: "No deadline" }]} />
            <button type="button" aria-label="Board settings" aria-pressed={!!settings} title="Board settings: labels, columns, automations" onClick={() => setSettings(settings ? null : "labels")}
              className={`flex h-8 w-8 items-center justify-center rounded-lg border transition ${settings ? "border-white/30 bg-white/15 text-white" : "border-white/15 bg-white/5 text-gray-200 hover:bg-white/10"}`}><Cog6ToothIcon className="h-4 w-4" /></button>
          </>}
          <Button disabled={busy || !board} aria-keyshortcuts="N" title="New task — N" onClick={() => newTask()}><PlusIcon className="h-3.5 w-3.5" />New task</Button>
          {planningEnabled && <Button variant="secondary" disabled={busy} aria-keyshortcuts="G"
            title="Place these tasks in the calendar — G" onClick={() => setDialog({ kind: "plan" })}>
            <CalendarDaysIcon className="h-3.5 w-3.5" />Generate to planning
          </Button>}
        </div>
      </div>

      {loadError && <div role="alert" className="flex items-center justify-between gap-3 bg-red-500/10 px-4 py-2 text-xs text-red-200">
        <span>{loadError}</span><button type="button" className="underline" onClick={() => void load()}>Retry</button>
      </div>}

      <div className="relative flex min-h-0 min-w-0 flex-1">
      {view === "focus" && loaded && <FocusView tasks={openTasks} events={events} ghosts={ghosts} boards={boards} onEdit={(task) => openCard(task.task_id)} onStart={startCard} />}
      {view === "board" && board && <BoardView board={board} tasks={boardTasks} visible={visible} addingTo={addingTo} selectedId={cardId} onAddingTo={setAddingTo}
        cardMenu={cardMenu} listMenu={listMenu} onOpenCard={(task) => openCard(task.task_id)} onAddCard={addCard}
        onMoveCard={(id, listId, beforeId) => quietly(moveCard(id, listId, beforeId))} onMoveList={(id, beforeId) => quietly(moveList(id, beforeId))}
        onAddList={() => setDialog({ kind: "list", list: null })}
        renderCard={(task) => <CardTile task={task} labels={board.labels} members={members} due={dueDate(task, events)} slot={slots.get(task.task_id)}
          dueEvent={events.find((event) => event.event_id === task.deadline_event_id)?.title} requirements={requirements(task)} blocked={blockedOf(task)} now={now} />} />}
      {view === "graph" && board && <GraphView shown={boardTasks.filter((task) => !task.archived_at)} tasks={tasks} boards={boards} boardId={board.board_id} events={events} slots={slots}
        visible={visible} blockedOf={blockedOf} now={now} selectedId={cardId} onOpen={(task) => openCard(task.task_id)} onLink={linkTasks} onUnlink={unlinkTasks} />}

      {/* The form stays mounted under the settings, with what was typed. */}
      {(openTask || creatingIn) && <div className={settings ? "hidden" : "contents"}>
        <TaskPanel key={openTask?.task_id ?? "new"} task={openTask ?? undefined} listId={creatingIn ?? undefined} tasks={openTasks} boards={boards} members={members} calendars={calendars}
          events={events} masks={masks} username={username} slot={openTask ? slots.get(openTask.task_id) : undefined} blocked={openTask ? blockedOf(openTask) : null}
          onCreate={createCard} onChange={(patch) => openTask ? updateCard(openTask, patch) : Promise.resolve()}
          onMove={(listId) => { if (openTask) quietly(moveCard(openTask.task_id, listId, null)); }}
          onEditLabels={() => setSettings("labels")} onDuplicate={() => { if (openTask) quietly(duplicateCard(openTask).then((copy) => setCard(copy.task_id))); }}
          onDelete={() => openTask ? deleteCard(openTask) : Promise.resolve()}
          onCommentCount={(count) => setTasks((previous) => previous.map((item) => item.task_id === openTask?.task_id ? { ...item, comment_count: count } : item))}
          onOpenPlanning={planningEnabled ? () => navigate("/planning") : undefined} onClose={() => { setCreatingIn(null); if (openTask) setCard(null); }} />
      </div>}
      {settings && board && <SettingsPanel section={settings} onSection={setSettings} board={board} tasks={boardTasks} graphEnabled={graphEnabled} onClose={() => setSettings(null)}
        onCreateLabel={async (fields) => { const label = await change(() => tasksApi.createLabel(board.board_id, fields), "The label was not added"); replaceBoard({ ...board, labels: [...board.labels, label] }); }}
        onUpdateLabel={(labelId, patch) => quietly(change(() => tasksApi.updateLabel(labelId, patch), "The label was not saved")
          .then((label) => replaceBoard({ ...board, labels: board.labels.map((item) => item.label_id === labelId ? label : item) })))}
        onDeleteLabel={(labelId) => quietly(change(() => tasksApi.deleteLabel(labelId), "The label was not deleted").then(() => load()))}
        onUpdateBoard={(patch) => quietly(change(() => tasksApi.updateBoard(board.board_id, patch), "The board was not saved").then(replaceBoard))}
        onArchiveBoard={() => quietly(change(() => tasksApi.updateBoard(board.board_id, { archived: !board.archived_at }), "The board was not saved").then(replaceBoard))}
        onDeleteBoard={async () => { await change(() => tasksApi.deleteBoard(board.board_id), "The board was not deleted").then(() => { setSettings(null); return load(); }).catch(() => undefined); }}
        onEditList={(list) => setDialog({ kind: "list", list })} onOpenGraph={(graphId) => openInGraph(graphId)}
        onRestore={(task) => quietly(updateCard(task, { archived: false }))} onDeleteTask={(task) => quietly(deleteCard(task))} />}
      </div>

      {dialog?.kind === "board" && <BoardDialog onSave={saveBoard} onClose={() => setDialog(null)} />}
      {dialog?.kind === "list" && <ListDialog list={dialog.list} onSave={(fields) => saveList(dialog.list, fields)} onClose={() => setDialog(null)} />}
      {dialog?.kind === "delete-list" && board && <DeleteListDialog list={dialog.list} board={board}
        cardCount={tasks.filter((task) => task.list_id === dialog.list.list_id).length}
        onDelete={async (moveTo) => { await tasksApi.deleteList(dialog.list.list_id, moveTo); await load(); }} onClose={() => setDialog(null)} />}
      {dialog?.kind === "plan" && <PlanDialog boardIds={view !== "focus" && board && !board.archived_at ? [board.board_id] : null}
        onOpenPlanning={() => navigate("/planning")} onClose={() => setDialog(null)} onApplied={() => { setDialog(null); void refreshSchedule(); }} />}

      <ConfirmDialog open={!!deleting} tone="danger" title="Delete task" confirmLabel="Delete task" onCancel={() => setDeleting(null)}
        description={`“${deleting?.title ?? ""}” is deleted for good, with its comments. Archive it instead to be able to restore it.`}
        onConfirm={() => { if (deleting) quietly(deleteCard(deleting)); setDeleting(null); }} />
    </div>
  );
}
