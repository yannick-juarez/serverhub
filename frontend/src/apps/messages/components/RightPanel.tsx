import type { ReactNode } from "react";
import PanelWindow from "../../../ui/PanelWindow";
import ScrollArea from "../../../ui/ScrollArea";

/** Right column of Messages: the open conversation, its edit form or a profile. */
export default function RightPanel({ title, onClose, headerRight, children }: { title: string; onClose: () => void; headerRight?: ReactNode; children: ReactNode }) {
  return (
    <aside aria-label={title} className="absolute inset-y-0 right-0 z-30 flex w-80 max-w-full flex-col border-l border-white/10 bg-black lg:static lg:shrink-0">
      <PanelWindow title={title} onClose={onClose} headerRight={headerRight} className="flex min-h-0 flex-1 flex-col"
        headerClassName="h-11 shrink-0 px-3" bodyClassName="flex min-h-0 flex-1 flex-col">
        <ScrollArea label={title} className="flex-1" contentClassName="p-3">{children}</ScrollArea>
      </PanelWindow>
    </aside>
  );
}
