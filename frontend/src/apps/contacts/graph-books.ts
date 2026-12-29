import type { Contact } from '../../api/contacts';
import type { GraphContactSource } from '../../api/graphs';

/** Graph sources are keyed `graph:<graphId>:<nodeId>`; their contacts use that key as bookId and are read-only. */
export const graphSourceKey = (source: Pick<GraphContactSource, 'graphId' | 'nodeId'>): string => `graph:${source.graphId}:${source.nodeId}`;
export const isGraphContact = (contact: Pick<Contact, 'id'>): boolean => contact.id.startsWith('graph:');
export const GRAPH_COLOR = '#8b5cf6';
/** The unique key of a top-level graph contact (`<book>|#<key>`); contacts only reached through a dimension have none and stay read-only. */
export const graphRecordKey = (contactId: string): string | null => {
  const at = contactId.indexOf('|#');
  return at < 0 ? null : contactId.slice(at + 2);
};

const list = (value: unknown): string[] => (Array.isArray(value) ? value : value === null || value === undefined || value === '' ? [] : [value])
  .map((item) => String(item).trim()).filter(Boolean);
const text = (value: unknown): string => value === null || value === undefined ? '' : String(value);

export type GraphDimension = { label: string; ids: string[] };
/** A graph book: its top-level contacts, every contact reachable through dimensions, and each contact's dimensions. */
export type GraphBookData = { contacts: Contact[]; index: Map<string, Contact>; dimensions: Map<string, GraphDimension[]>; overridden: Set<string> };

function toContact(id: string, bookId: string, row: Record<string, unknown>): Contact {
  const photo = text(row.photo);
  return {
    id, bookId, kind: 'person',
    name: text(row.name) || [text(row.givenName), text(row.familyName)].filter(Boolean).join(' ') || 'Unnamed',
    givenName: text(row.givenName), familyName: text(row.familyName), company: text(row.company), jobTitle: text(row.jobTitle),
    birthday: text(row.birthday).slice(0, 10), notes: text(row.notes), favorite: false, aliases: [],
    emails: list(row.emails).map((value) => ({ label: '', value })), phones: list(row.phones).map((value) => ({ label: '', value })),
    socials: list(row.socials).map((value) => ({ label: '', value })), tags: list(row.tags), addresses: [], relations: [],
    ...(photo.startsWith('data:image/') || photo.startsWith('/api/graph-photos/') ? { photo } : {}),
    createdAt: '', updatedAt: '',
  };
}

/**
 * Turns a Contacts output (bound rows plus the pool of contacts reached through Link contacts nodes) into
 * contacts the list and details can show. Ids are `<book>|<ref>`: `#key` for top-level rows, `<node>:key` for the pool.
 */
export function graphRowsToContacts(source: GraphContactSource, rows: Record<string, unknown>[], pool: Record<string, Record<string, unknown>> = {}): GraphBookData {
  const bookId = graphSourceKey(source);
  const id = (ref: string) => `${bookId}|${ref}`;
  const index = new Map<string, Contact>();
  const dimensions = new Map<string, GraphDimension[]>();
  const overridden = new Set<string>();
  const add = (ref: string, row: Record<string, unknown>) => {
    const contact = toContact(id(ref), bookId, row);
    index.set(contact.id, contact);
    if (row.overridden === true) overridden.add(contact.id);
    const links = row.links && typeof row.links === 'object' ? row.links as Record<string, unknown> : {};
    const dims = Object.entries(links).map(([label, refs]) => ({ label, ids: (Array.isArray(refs) ? refs : []).map((item) => id(String(item))) }));
    if (dims.length) dimensions.set(contact.id, dims);
    return contact;
  };
  const contacts = rows.map((row, position) => add(`#${text(row.key) || position}`, row));
  for (const [ref, row] of Object.entries(pool)) add(ref, row);
  // Links to contacts the graph did not return are dropped.
  for (const dims of dimensions.values()) for (const dim of dims) dim.ids = dim.ids.filter((item) => index.has(item));
  return { contacts, index, dimensions, overridden };
}
