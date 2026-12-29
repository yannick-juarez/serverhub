import type { Graph, NodeDefinition } from "../../api/graphs";
import { outputLink } from "../graph/model";

/**
 * Target of a graph shortcut: `<graphId>` opens the graph in Graph; `<graphId>:<appId>:<nodeId>` opens that output in its app
 * (Globe, Contacts, Planning…), and `*` as the node every output of the graph the app shows (Globe only).
 */
export type GraphTarget = { graphId: string; appId: string | null; nodeId: string | null };
export const ALL_OUTPUTS = "*";

export function parseGraphTarget(target: string): GraphTarget {
  const [graphId, appId, nodeId] = target.split(":");
  return { graphId, appId: appId || null, nodeId: nodeId || null };
}

/** A way to open a graph outside Graph: what the shortcut stores, and the address it leads to now. */
export type GraphOpening = { target: string; appId: string; app: string; name: string; to: string };

/** One Globe address showing the sources of several: `locations=a&orbits=b`, those of a same kind separated by commas. */
function mergeGlobeLinks(links: string[]): string {
  const sources = new Map<string, string[]>();
  for (const link of links) for (const [kind, source] of new URLSearchParams(link.split("?")[1])) sources.set(kind, [...(sources.get(kind) ?? []), source]);
  return `/globe?${new URLSearchParams([...sources].map(([kind, list]) => [kind, list.join(",")]))}`;
}

/** The apps a graph can be opened in, output by output; Globe also takes all of its outputs together. */
export function graphOpenings(graph: Pick<Graph, "id" | "document">, definitions: Map<string, NodeDefinition>): GraphOpening[] {
  const openings = graph.document.nodes.flatMap((node): GraphOpening[] => {
    const definition = definitions.get(node.kind);
    const link = outputLink(graph.id, node, definition);
    return link ? [{ target: `${graph.id}:${link.appId}:${node.id}`, appId: link.appId, app: link.app, name: node.label?.trim() || definition?.label || node.id, to: link.to }] : [];
  });
  const globe = openings.filter((opening) => opening.appId === "globe");
  return globe.length < 2 ? openings : [
    { target: `${graph.id}:globe:${ALL_OUTPUTS}`, appId: "globe", app: globe[0].app, name: "All outputs", to: mergeGlobeLinks(globe.map((opening) => opening.to)) },
    ...openings,
  ];
}

/** Where a shortcut leads in the graph as it is now; null when its output is gone. `*` still works once a single output is left. */
export function resolveGraphOpening(target: string, openings: GraphOpening[]): GraphOpening | null {
  const { appId, nodeId } = parseGraphTarget(target);
  return openings.find((opening) => opening.target === target)
    ?? (nodeId === ALL_OUTPUTS ? openings.find((opening) => opening.appId === appId) : undefined) ?? null;
}
