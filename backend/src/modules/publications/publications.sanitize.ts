import { definitionsByKind, type ConfigField, type FieldType } from '../graphs/graphs.catalog';
import type { GraphDocument, GraphNode } from '../graphs/graphs.store';

/**
 * A published graph leaves its environment: what names something of that environment (a connection, an account, a board…)
 * or gives access to a service (a key, a header) is taken out, and nothing it holds starts by itself for whoever uses it.
 * Only settings the catalogue declares go through, so one that is unknown here is never published by accident.
 */
export type RemovedSetting = { node: string; setting: string };

const OF_THE_ENVIRONMENT: ReadonlySet<FieldType> = new Set<FieldType>([
  'connection', 'shopifyConnection', 'prestashopConnection', 'mailAccount', 'apiConnection', 'localFolder', 'csvFile', 'modelAsset',
  'calendar', 'contactBook', 'taskBoard', 'taskList', 'taskLabel', 'taskMember', 'agent', 'agentModel',
]);
/** Named by key: the database of a connection, and the record an editor previews with (a task, a person…). */
const PRIVATE_KEYS: ReadonlySet<string> = new Set(['source.database:database', 'example']);
/** Switches that make a graph act without anyone pressing a button. */
const STARTS_BY_ITSELF: ReadonlySet<string> = new Set(['active', 'auto']);
const PUBLIC_HEADERS: ReadonlySet<string> = new Set(['accept', 'accept-language', 'content-type', 'user-agent']);

const isSecretName = (name: string): boolean => {
  const plain = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return ['key', 'sig', 'pass'].includes(plain) || /apikey|accesskey|privatekey|subscriptionkey|token|secret|password|passwd|pwd|auth(?!or)|signature|credential|session|cookie|appid|clientid/.test(plain);
};
/** `{column}` takes its value from the rows: nothing of it is written in the graph. */
const isHole = (value: string): boolean => /^\s*\{[^{}]+\}\s*$/.test(value);
const secretPair = (pair: string): boolean => {
  const at = pair.indexOf('=');
  if (at < 0) return false;
  const decode = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };
  return isSecretName(decode(pair.slice(0, at))) && pair.slice(at + 1).trim() !== '' && !isHole(decode(pair.slice(at + 1)));
};

/** An address without its credentials: the rest is kept as typed, holes included. */
function publicAddress(value: string): string {
  const [address, ...hash] = value.replace(/^(\s*[a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, '$1').split('#');
  const at = address.indexOf('?');
  const kept = at < 0 ? address : [address.slice(0, at), address.slice(at + 1).split('&').filter((pair) => !secretPair(pair)).join('&')].filter(Boolean).join('?');
  return [kept, ...hash].join('#');
}
function publicHeaders(value: string): string {
  try {
    const headers = JSON.parse(value) as Record<string, unknown>;
    const kept = Object.entries(headers).filter(([name]) => PUBLIC_HEADERS.has(name.toLowerCase()));
    return kept.length === Object.keys(headers).length ? value : kept.length ? JSON.stringify(Object.fromEntries(kept)) : '';
  } catch { return ''; }
}
/** A JSON or form body where a secret is named goes as a whole: what is left of it would not work anyway. */
const namesSecret = (body: string): boolean =>
  [...body.matchAll(/"([^"\\]{1,80})"\s*:/g)].some(([, name]) => isSecretName(name)) || (!/^\s*[[{]/.test(body) && body.split(/[&\n]/).some(secretPair));

function publicText(node: GraphNode, field: ConfigField, value: string): string {
  if (field.type === 'path') return value.trim().startsWith('/') ? '' : value;
  if (field.key === 'url' || (node.kind === 'api.request' && field.key === 'path')) return publicAddress(value);
  if (field.key === 'headers') return publicHeaders(value);
  if (field.key === 'parameters') return value.split('\n').filter((line) => !secretPair(line)).join('\n');
  if (field.key === 'body' || field.key === 'variables') return namesSecret(value) ? '' : value;
  // People written to: an address typed in full, not one read from the rows.
  if (field.key === 'to' || field.key === 'cc') return /[^\s{},;]@[^\s{},;]/.test(value) ? '' : value;
  return value;
}

/** Pictures read from a local folder of the environment. */
function publicBindings(value: unknown): { bindings: unknown; changed: boolean } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { bindings: {}, changed: false };
  let changed = false;
  const bindings = Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, binding]) => {
    const image = binding as { mode?: unknown; folderId?: unknown; prefix?: unknown } | null;
    if (image?.mode !== 'image') return [key, binding];
    const prefix = typeof image.prefix === 'string' ? publicAddress(image.prefix) : '';
    if (image.folderId || prefix !== (image.prefix ?? '')) changed = true;
    return [key, { ...image, prefix, folderId: '' }];
  }));
  return { bindings, changed };
}

export function publicGraph(document: GraphDocument): { document: GraphDocument; removed: RemovedSetting[] } {
  const removed: RemovedSetting[] = [];
  const nodes = document.nodes.map((node): GraphNode => {
    const definition = definitionsByKind.get(node.kind);
    const config: Record<string, unknown> = {};
    const drop = (setting: string) => { removed.push({ node: node.label || definition?.label || node.kind, setting }); };
    for (const field of definition?.fields ?? []) {
      const value = node.config[field.key];
      if (value === undefined) continue;
      const empty = value === null || value === '' || value === false || (Array.isArray(value) && !value.length);
      if (OF_THE_ENVIRONMENT.has(field.type) || PRIVATE_KEYS.has(field.key) || PRIVATE_KEYS.has(`${node.kind}:${field.key}`)) {
        if (!empty) drop(field.label);
      } else if (field.type === 'boolean' && STARTS_BY_ITSELF.has(field.key)) {
        config[field.key] = false;
        if (!empty) drop(field.label);
      } else if (field.type === 'bindings') {
        const { bindings, changed } = publicBindings(value);
        config[field.key] = bindings;
        if (changed) drop('Image folder');
      } else if (typeof value === 'string') {
        const kept = publicText(node, field, value);
        if (kept || !value) config[field.key] = kept;
        if (kept !== value) drop(field.label);
      } else config[field.key] = value;
    }
    return { ...node, config };
  });
  return { document: { ...document, nodes }, removed };
}
