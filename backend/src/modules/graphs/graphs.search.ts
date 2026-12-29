/**
 * "Searchable locations": the graph's end of Globe's search bar. What is typed there enters the graph as rows, one per
 * kind of search it looks like (a registration, a callsign…), so the next nodes can ask an API or filter a table.
 */
import { asText, NodeError, type Row } from './graphs.engine';
import { configValue } from './graphs.catalog';
import type { GraphDocument, GraphNode } from './graphs.store';

export const MAX_SEARCH = 200;
export const SEARCH_COLUMNS = ['query', 'kind'];

export function searchRows(node: GraphNode, typed: string | undefined, warnings: string[]): Row[] {
  let query = (typed ?? asText(configValue(node, 'default'))).trim().slice(0, MAX_SEARCH);
  if (configValue(node, 'letters') === 'upper') query = query.toUpperCase();
  if (configValue(node, 'letters') === 'lower') query = query.toLowerCase();
  const rules = asText(configValue(node, 'rules')).split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const separator = line.indexOf(':');
    const kind = line.slice(0, separator).trim();
    if (separator < 1 || !kind) throw new NodeError(`Kinds of search: write one “name: pattern” per line (“${line.slice(0, 40)}”).`);
    try { return { kind, pattern: new RegExp(line.slice(separator + 1).trim(), 'i') }; }
    catch { throw new NodeError(`Kinds of search: the pattern of “${kind}” is not a valid regular expression.`); }
  });
  if (!rules.length) return [{ query, kind: '' }];
  const matches = rules.filter((rule) => rule.pattern.test(query)).map((rule) => ({ query, kind: rule.kind }));
  if (!matches.length) warnings.push(query ? `“${query}” does not look like anything this graph can search.` : 'No kind of search accepts an empty search.');
  return matches;
}

/** The search input feeding an output, if any: Globe then sends it what is typed in its search bar. */
export function searchOf(document: GraphDocument, outputId: string): { placeholder: string } | null {
  const seen = new Set<string>();
  for (const queue = [outputId]; queue.length;) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = document.nodes.find((item) => item.id === id);
    if (node?.kind === 'input.search') return { placeholder: asText(configValue(node, 'placeholder')).trim().slice(0, 100) || 'Search this graph' };
    queue.push(...document.edges.filter((edge) => edge.to === id).map((edge) => edge.from));
  }
  return null;
}
