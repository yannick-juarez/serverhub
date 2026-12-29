import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { PlusIcon } from "@heroicons/react/24/outline";
import type { Task, TaskBoard, TaskList } from "../../api/tasks";
import { STATUS_DOTS, STATUS_LABELS } from "../../components/planning/constants";
import Button from "../../ui/Button";
import { ContextMenuArea, ContextMenuButton, type ContextMenuItems } from "../../ui/ContextMenu";
import { cardClass, cardsOf, cardTone } from "./model";

type Drag = { kind: "card" | "list"; id: string };
type CardTarget = { listId: string; beforeId: string | null };

type Props = {
  board: TaskBoard;
  tasks: Task[];
  /** Cards left out by the filters; null without filters. */
  visible: Set<string> | null;
  /** List whose "add a card" field is open. */
  addingTo: string | null;
  /** Task open beside the board. */
  selectedId: string | null;
  onAddingTo: (listId: string | null) => void;
  renderCard: (task: Task) => ReactNode;
  cardMenu: (task: Task) => ContextMenuItems;
  listMenu: (list: TaskList) => ContextMenuItems;
  onOpenCard: (task: Task) => void;
  onAddCard: (listId: string, title: string) => Promise<void>;
  onMoveCard: (taskId: string, listId: string, beforeId: string | null) => void;
  onMoveList: (listId: string, beforeId: string | null) => void;
  onAddList: () => void;
};

function AddCard({ onAdd, onClose }: { onAdd: (title: string) => Promise<void>; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.scrollIntoView({ block: "nearest" }); }, []);
  async function add() {
    if (busy) return;
    if (!title.trim()) { ref.current?.focus(); return; }
    setBusy(true);
    try {
      await onAdd(title.trim());
      // The field stays open, to add several cards in a row.
      setTitle("");
      ref.current?.scrollIntoView({ block: "nearest" });
    } catch { /* The page reports the error; the text stays to try again. */ } finally {
      setBusy(false);
      ref.current?.focus();
    }
  }
  return <div className="space-y-2">
    <textarea ref={ref} aria-label="Task title" placeholder="What needs to be done?" rows={2} value={title} maxLength={500}
      onChange={(event) => setTitle(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void add(); }
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
      }}
      className="w-full resize-none rounded-xl border border-white/15 bg-white/[0.05] px-3 py-2 text-[13px] text-white placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-white/30" />
    <div className="flex gap-2">
      <Button size="sm" loading={busy} onClick={() => void add()}>Add task</Button>
      <Button size="sm" variant="secondary" onClick={onClose}>Close</Button>
    </div>
  </div>;
}

/** The lists of a board side by side. Cards and lists are dragged; their menus offer the same moves to the keyboard and to touch. */
export default function BoardView({ board, tasks, visible, addingTo, selectedId, onAddingTo, renderCard, cardMenu, listMenu, onOpenCard, onAddCard, onMoveCard, onMoveList, onAddList }: Props) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const [cardTarget, setCardTarget] = useState<CardTarget | null>(null);
  const [listTarget, setListTarget] = useState<{ beforeId: string | null } | null>(null);
  const end = () => { setDrag(null); setCardTarget(null); setListTarget(null); };

  function overList(event: DragEvent<HTMLElement>, list: TaskList, index: number) {
    if (!drag) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (drag.kind === "list") {
      const box = event.currentTarget.getBoundingClientRect();
      const beforeId = event.clientX < box.left + box.width / 2 ? list.list_id : board.lists[index + 1]?.list_id ?? null;
      if (listTarget?.beforeId !== beforeId || !listTarget) setListTarget({ beforeId });
      return;
    }
    const cards = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-card]")].filter((card) => card.dataset.card !== drag.id);
    const next = cards.find((card) => {
      const box = card.getBoundingClientRect();
      return event.clientY < box.top + box.height / 2;
    });
    const beforeId = next?.dataset.card ?? null;
    if (cardTarget?.listId !== list.list_id || cardTarget.beforeId !== beforeId) setCardTarget({ listId: list.list_id, beforeId });
  }

  function drop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    if (drag?.kind === "card" && cardTarget) onMoveCard(drag.id, cardTarget.listId, cardTarget.beforeId);
    if (drag?.kind === "list" && listTarget && listTarget.beforeId !== drag.id) onMoveList(drag.id, listTarget.beforeId);
    end();
  }

  const line = <div aria-hidden="true" className="h-0.5 rounded-full bg-white/70" />;
  return (
    <div className="flex min-h-0 flex-1 items-start gap-3 overflow-x-auto p-2 sm:p-4" onDragEnd={end}>
      {board.lists.map((list, index) => {
        const cards = cardsOf(tasks, list.list_id);
        const shown = visible ? cards.filter((card) => visible.has(card.task_id)) : cards;
        const over = list.wip_limit != null && cards.length > list.wip_limit;
        const target = drag?.kind === "card" && cardTarget?.listId === list.list_id ? cardTarget : null;
        return (
          // Full height, so a card can be dropped anywhere under a short list.
          <div key={list.list_id} className="h-full shrink-0" onDragOver={(event) => overList(event, list, index)} onDrop={drop}>
          <section aria-label={list.name} data-list={list.list_id}
            className={`relative flex max-h-full w-72 shrink-0 flex-col rounded-xl border bg-white/[0.02] ${over ? "border-amber-400/50" : target ? "border-white/30" : "border-white/10"} ${drag?.kind === "list" && drag.id === list.list_id ? "opacity-40" : ""}`}>
            {drag?.kind === "list" && listTarget?.beforeId === list.list_id && <span aria-hidden="true" className="absolute inset-y-0 -left-2 w-0.5 rounded-full bg-white/70" />}
            {drag?.kind === "list" && listTarget?.beforeId === null && index === board.lists.length - 1 && <span aria-hidden="true" className="absolute inset-y-0 -right-2 w-0.5 rounded-full bg-white/70" />}
            <header draggable onDragStart={(event) => {
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", list.name);
              setDrag({ kind: "list", id: list.list_id });
            }} className="flex cursor-grab items-center gap-2 border-b border-white/10 py-1.5 pl-3 pr-1.5 active:cursor-grabbing">
              <span aria-hidden="true" title={STATUS_LABELS[list.status]} className="h-2 w-2 shrink-0 rounded-full" style={{ background: STATUS_DOTS[list.status] }} />
              <h2 className="min-w-0 flex-1 truncate text-xs font-medium text-gray-200">{list.name}</h2>
              <span title={over ? "More tasks than the limit of this column" : undefined}
                className={`text-[11px] tabular-nums ${over ? "font-semibold text-amber-300" : "text-gray-500"}`}>
                {visible && shown.length !== cards.length ? `${shown.length} of ` : ""}{cards.length}{list.wip_limit != null ? ` / ${list.wip_limit}` : ""}
              </span>
              <ContextMenuButton label={`Actions for column ${list.name}`} items={listMenu(list)} />
            </header>
            <div className="flex min-h-2 flex-1 flex-col gap-2 overflow-y-auto p-2">
              {shown.map((task) => (
                <div key={task.task_id} className="space-y-2">
                  {target?.beforeId === task.task_id && line}
                  <ContextMenuArea label={`Actions for ${task.title}`} items={cardMenu(task)}>
                    <button type="button" data-card={task.task_id} draggable onClick={() => onOpenCard(task)}
                      onDragStart={(event) => {
                        event.stopPropagation();
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("text/plain", task.title);
                        setDrag({ kind: "card", id: task.task_id });
                      }}
                      aria-pressed={selectedId === task.task_id}
                      className={`block w-full ${cardClass} ${cardTone(selectedId === task.task_id)} ${drag?.id === task.task_id ? "opacity-40" : ""}`}>
                      {renderCard(task)}
                    </button>
                  </ContextMenuArea>
                </div>
              ))}
              {!shown.length && !target && addingTo !== list.list_id && <p className="px-1 py-4 text-center text-[11px] text-gray-500">{cards.length ? "No matching tasks" : "No tasks"}</p>}
              {target && target.beforeId === null && line}
              {addingTo === list.list_id && <AddCard onAdd={(title) => onAddCard(list.list_id, title)} onClose={() => onAddingTo(null)} />}
            </div>
            {addingTo !== list.list_id && <button type="button" onClick={() => onAddingTo(list.list_id)}
              className="mx-2 mb-2 flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-xs text-gray-400 hover:bg-white/5 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50">
              <PlusIcon className="h-4 w-4" />Add a task
            </button>}
          </section>
          </div>
        );
      })}
      <button type="button" onClick={onAddList}
        className="flex w-56 shrink-0 items-center gap-1.5 rounded-xl border border-dashed border-white/15 px-3 py-2.5 text-xs text-gray-400 hover:border-white/30 hover:text-white">
        <PlusIcon className="h-4 w-4" />Add a column
      </button>
    </div>
  );
}
