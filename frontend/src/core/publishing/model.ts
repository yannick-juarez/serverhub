import type { PublicationCategory, PublicationState } from "../../api/publications";

/** Categories of the template gallery, in order. */
export const templateCategories: { id: PublicationCategory; label: string }[] = [
  { id: "commerce", label: "Commerce" },
  { id: "contacts", label: "Contacts" },
  { id: "mail", label: "Mail" },
  { id: "planning", label: "Planning" },
  { id: "tasks", label: "Tasks" },
  { id: "files", label: "Files" },
  { id: "data", label: "Data & APIs" },
];

export const TITLE_MAX = 100;
export const DESCRIPTION_MAX = 600;
export const usesText = (uses: number): string => uses === 0 ? "New" : `Used ${uses} time${uses === 1 ? "" : "s"}`;

/** "CRM: Connection, Database", one line per node, in the order of the graph. */
export function removedByNode(removed: PublicationState["removed"]): { node: string; settings: string }[] {
  const byNode = new Map<string, Set<string>>();
  for (const { node, setting } of removed) byNode.set(node, (byNode.get(node) ?? new Set()).add(setting));
  return [...byNode].map(([node, settings]) => ({ node, settings: [...settings].join(", ") }));
}
