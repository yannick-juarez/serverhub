import { newId } from '../storage/ids';
import { getDb } from '../storage/db';
import { getPrimaryEnvironmentId } from '../environments/environments.service';

export type ContactKind = 'person' | 'company';
export type ContactChannel = { label: string; value: string };
export type ContactAddress = {
  label: string; street: string; postalCode: string; city: string; country: string;
  type?: 'address' | 'area'; name?: string; region?: string; description?: string;
  coordinates?: { lat: number; lng: number };
};
export type ContactRelation = { contactId: string; label: string };
export interface ContactInput {
  kind: ContactKind;
  name: string;
  displayName?: string;
  aliases?: string[];
  givenName: string;
  familyName: string;
  jobTitle: string;
  company: string;
  birthday: string;
  emails: ContactChannel[];
  phones: ContactChannel[];
  socials: ContactChannel[];
  addresses: ContactAddress[];
  relations: ContactRelation[];
  tags: string[];
  notes: string;
  favorite: boolean;
  photo?: string;
  /** Address book; omitted on create means the default book, on update keeps the current one. */
  bookId?: string;
}
export interface Contact extends ContactInput {
  id: string;
  bookId: string;
  createdAt: string;
  updatedAt: string;
}
export type ContactMergeInput = { id: string; expectedUpdatedAt: string; contact: ContactInput };
export type ContactVersion = { id: string; expectedUpdatedAt: string };
export type ContactBulkResult = { contacts: Contact[]; removedIds: string[] };
export type AvatarShape = 'square' | 'round';
/** An address book: every environment has a default one, plus any number of others (pro, CRM, app users…). */
export interface ContactBook {
  id: string; name: string; color: string; description: string; isDefault: boolean; count: number; createdAt: string;
}
export type ContactBookInput = { name: string; color: string; description: string };
export const DEFAULT_BOOK = { name: 'Personal', color: '#3b82f6' };
export class ContactError extends Error {
  constructor(message: string, public readonly statusCode = 400) { super(message); }
}

let initializedDb: ReturnType<typeof getDb> | undefined;
function db(): ReturnType<typeof getDb> {
  const connection = getDb();
  if (connection !== initializedDb) {
    connection.exec(`
      CREATE TABLE IF NOT EXISTS contacts (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, environmentId TEXT, profile TEXT NOT NULL,
        createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_contacts_owner ON contacts(owner);
      CREATE TABLE IF NOT EXISTS contact_relations (
        sourceId TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
        targetId TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
        label TEXT NOT NULL, PRIMARY KEY(sourceId, targetId)
      );
      CREATE INDEX IF NOT EXISTS idx_contact_relations_target ON contact_relations(targetId);
      CREATE TABLE IF NOT EXISTS contact_books (
        id TEXT PRIMARY KEY, environment_id TEXT NOT NULL, name TEXT NOT NULL, color TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '', is_default INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_contact_books_environment ON contact_books(environment_id);
      CREATE TABLE IF NOT EXISTS contact_settings (
        environment_id TEXT PRIMARY KEY REFERENCES environments(id) ON DELETE CASCADE,
        avatar_shape TEXT NOT NULL CHECK (avatar_shape IN ('square', 'round'))
      );
    `);
    const columns = connection.prepare('PRAGMA table_info(contacts)').all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === 'environmentId')) {
      connection.exec('ALTER TABLE contacts ADD COLUMN environmentId TEXT');
    }
    if (!columns.some((column) => column.name === 'bookId')) connection.exec('ALTER TABLE contacts ADD COLUMN bookId TEXT');
    connection.exec('CREATE INDEX IF NOT EXISTS idx_contacts_environment ON contacts(environmentId)');
    connection.exec('CREATE INDEX IF NOT EXISTS idx_contacts_book ON contacts(bookId)');
    initializedDb = connection;
    // Contacts created before environments existed belong to the primary environment.
    connection.prepare('UPDATE contacts SET environmentId = ? WHERE environmentId IS NULL').run(getPrimaryEnvironmentId());
  }
  return connection;
}
type Row = { id: string; bookId: string; profile: string; createdAt: string; updatedAt: string };
const ROW = 'id, bookId, profile, createdAt, updatedAt';

// ── Address books ────────────────────────────────────────────────────────────

type BookRow = { id: string; name: string; color: string; description: string; isDefault: number; createdAt: string };
const BOOK = 'id, name, color, description, is_default AS isDefault, created_at AS createdAt';

/**
 * The environment's default book, created on first use; contacts saved before books existed are moved into it.
 */
export function defaultBookId(environmentId: string): string {
  const row = db().prepare('SELECT id FROM contact_books WHERE environment_id = ? AND is_default = 1').get(environmentId) as { id: string } | undefined;
  if (row) return row.id;
  const id = newId();
  db().transaction(() => {
    db().prepare(`INSERT INTO contact_books (id, environment_id, name, color, description, is_default, created_at)
      VALUES (?, ?, ?, ?, '', 1, ?)`).run(id, environmentId, DEFAULT_BOOK.name, DEFAULT_BOOK.color, new Date().toISOString());
    db().prepare('UPDATE contacts SET bookId = ? WHERE environmentId = ? AND bookId IS NULL').run(id, environmentId);
  })();
  return id;
}
export function listBooks(environmentId: string): ContactBook[] {
  defaultBookId(environmentId);
  const counts = new Map((db().prepare('SELECT bookId, COUNT(*) AS count FROM contacts WHERE environmentId = ? GROUP BY bookId')
    .all(environmentId) as Array<{ bookId: string; count: number }>).map((row) => [row.bookId, row.count]));
  return (db().prepare(`SELECT ${BOOK} FROM contact_books WHERE environment_id = ? ORDER BY is_default DESC, created_at, name`)
    .all(environmentId) as BookRow[]).map((row) => ({ ...row, isDefault: row.isDefault === 1, count: counts.get(row.id) ?? 0 }));
}
export function getBook(environmentId: string, id: string): ContactBook {
  const book = listBooks(environmentId).find((item) => item.id === id);
  if (!book) throw new ContactError('Address book not found.', 404);
  return book;
}
export function createBook(environmentId: string, input: ContactBookInput): ContactBook {
  defaultBookId(environmentId);
  if (listBooks(environmentId).length >= 100) throw new ContactError('Limit of 100 address books reached.');
  const id = newId();
  db().prepare(`INSERT INTO contact_books (id, environment_id, name, color, description, is_default, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?)`).run(id, environmentId, input.name, input.color, input.description, new Date().toISOString());
  return getBook(environmentId, id);
}
export function updateBook(environmentId: string, id: string, input: Partial<ContactBookInput>): ContactBook {
  const book = getBook(environmentId, id);
  db().prepare('UPDATE contact_books SET name = ?, color = ?, description = ? WHERE id = ?')
    .run(input.name ?? book.name, input.color ?? book.color, input.description ?? book.description, id);
  return getBook(environmentId, id);
}
/** Deletes a book other than the default one; its contacts move to `moveTo`, or are deleted with their relationships. */
export function deleteBook(environmentId: string, id: string, moveTo?: string): { moved: number; deleted: number } {
  return db().transaction(() => {
    const book = getBook(environmentId, id);
    if (book.isDefault) throw new ContactError('The default address book cannot be deleted.');
    let moved = 0;
    let deleted = 0;
    if (moveTo) {
      if (moveTo === id) throw new ContactError('Choose another address book.');
      getBook(environmentId, moveTo);
      moved = db().prepare('UPDATE contacts SET bookId = ? WHERE environmentId = ? AND bookId = ?').run(moveTo, environmentId, id).changes;
    } else {
      db().prepare(`DELETE FROM contact_relations WHERE sourceId IN (SELECT id FROM contacts WHERE bookId = ?)
        OR targetId IN (SELECT id FROM contacts WHERE bookId = ?)`).run(id, id);
      deleted = db().prepare('DELETE FROM contacts WHERE environmentId = ? AND bookId = ?').run(environmentId, id).changes;
    }
    db().prepare('DELETE FROM contact_books WHERE id = ?').run(id);
    return { moved, deleted };
  })();
}
export function getContactSettings(environmentId: string): { avatarShape: AvatarShape } {
  const row = db().prepare('SELECT avatar_shape AS avatarShape FROM contact_settings WHERE environment_id = ?')
    .get(environmentId) as { avatarShape: AvatarShape } | undefined;
  return row ?? { avatarShape: 'square' };
}
export function updateContactSettings(environmentId: string, avatarShape: AvatarShape): { avatarShape: AvatarShape } {
  db().prepare(`INSERT INTO contact_settings (environment_id, avatar_shape) VALUES (?, ?)
    ON CONFLICT(environment_id) DO UPDATE SET avatar_shape = excluded.avatar_shape`).run(environmentId, avatarShape);
  return { avatarShape };
}
const ownerKey = (owner: string): string => owner.trim().toLowerCase();
// Contacts are shared by every member of an environment; `owner` only records who created them.
function fromRow(row: Row): Contact {
  const profile = JSON.parse(row.profile) as Omit<ContactInput, 'relations'>;
  const relations = db().prepare('SELECT targetId AS contactId, label FROM contact_relations WHERE sourceId = ?')
    .all(row.id) as ContactRelation[];
  return { ...profile, aliases: profile.aliases ?? [], company: profile.company ?? '', id: row.id, bookId: row.bookId, createdAt: row.createdAt, updatedAt: row.updatedAt, relations };
}
export function listContacts(environmentId: string, bookId?: string): Contact[] {
  defaultBookId(environmentId);
  const rows = bookId
    ? db().prepare(`SELECT ${ROW} FROM contacts WHERE environmentId = ? AND bookId = ? ORDER BY createdAt DESC`).all(environmentId, bookId)
    : db().prepare(`SELECT ${ROW} FROM contacts WHERE environmentId = ? ORDER BY createdAt DESC`).all(environmentId);
  return (rows as Row[]).map(fromRow);
}
export function getContact(environmentId: string, id: string): Contact {
  defaultBookId(environmentId);
  const row = db().prepare(`SELECT ${ROW} FROM contacts WHERE environmentId = ? AND id = ?`)
    .get(environmentId, id) as Row | undefined;
  if (!row) throw new ContactError('Contact not found.', 404);
  return fromRow(row);
}
export function saveContact(environmentId: string, owner: string, input: ContactInput, id?: string): Contact {
  return db().transaction(() => {
    const existing = id ? getContact(environmentId, id) : undefined;
    const contactId = id ?? newId();
    const targets = new Set<string>();
    for (const relation of input.relations) {
      if (relation.contactId === contactId) throw new ContactError('A contact cannot be linked to itself.');
      if (targets.has(relation.contactId)) throw new ContactError('Duplicate relationship.');
      targets.add(relation.contactId);
      getContact(environmentId, relation.contactId);
    }
    const { relations, bookId: requestedBook, ...profile } = input;
    const bookId = requestedBook ?? existing?.bookId ?? defaultBookId(environmentId);
    if (requestedBook) getBook(environmentId, requestedBook);
    // Import previews must detect even two edits within the same millisecond.
    const now = new Date(Math.max(Date.now(), existing ? Date.parse(existing.updatedAt) + 1 : 0)).toISOString();
    db().prepare(`INSERT INTO contacts (id, owner, environmentId, bookId, profile, createdAt, updatedAt)
      VALUES (@id, @owner, @environmentId, @bookId, @profile, @createdAt, @updatedAt)
      ON CONFLICT(id) DO UPDATE SET bookId = excluded.bookId, profile = excluded.profile, updatedAt = excluded.updatedAt`)
      .run({ id: contactId, owner: ownerKey(owner), environmentId, bookId, profile: JSON.stringify(profile), createdAt: existing?.createdAt ?? now, updatedAt: now });
    db().prepare('DELETE FROM contact_relations WHERE sourceId = ?').run(contactId);
    const insert = db().prepare('INSERT INTO contact_relations (sourceId, targetId, label) VALUES (?, ?, ?)');
    for (const relation of relations) insert.run(contactId, relation.contactId, relation.label);
    return getContact(environmentId, contactId);
  })();
}
export function deleteContact(environmentId: string, id: string): void {
  getContact(environmentId, id);
  db().prepare('DELETE FROM contacts WHERE id = ? AND environmentId = ?').run(id, environmentId);
}
export function importContacts(environmentId: string, owner: string, inputs: ContactInput[], merges: ContactMergeInput[] = [], bookId?: string): Contact[] {
  return db().transaction(() => {
    const targets = new Set<string>();
    const existing = merges.map((merge) => {
      if (targets.has(merge.id)) throw new ContactError('A contact can only be merged once per batch.');
      targets.add(merge.id);
      const contact = getContact(environmentId, merge.id);
      if (contact.updatedAt !== merge.expectedUpdatedAt) {
        throw new ContactError('A contact has changed since the preview. Reload your address book and compare again.', 409);
      }
      return contact;
    });
    if (bookId) getBook(environmentId, bookId);
    const created = inputs.map((input) => saveContact(environmentId, owner, { ...input, bookId: input.bookId ?? bookId }));
    const updated = merges.map((merge, index) => saveContact(environmentId, owner, {
      ...merge.contact, relations: existing[index].relations, favorite: existing[index].favorite,
    }, merge.id));
    return [...created, ...updated];
  })();
}

function checkVersions(environmentId: string, versions: ContactVersion[]): Contact[] {
  if (!versions.length || versions.length > 1000) throw new ContactError('Select between 1 and 1000 contacts.');
  const seen = new Set<string>();
  return versions.map((version) => {
    if (seen.has(version.id)) throw new ContactError('Duplicate selected contact.');
    seen.add(version.id);
    const contact = getContact(environmentId, version.id);
    if (contact.updatedAt !== version.expectedUpdatedAt) {
      throw new ContactError('A selected contact has changed. Reload your address book and compare again.', 409);
    }
    return contact;
  });
}

export function deleteContacts(environmentId: string, owner: string, versions: ContactVersion[]): ContactBulkResult {
  return db().transaction(() => {
    const removedIds = checkVersions(environmentId, versions).map((contact) => contact.id);
    const removed = new Set(removedIds);
    const affected = listContacts(environmentId).filter((contact) => !removed.has(contact.id)
      && contact.relations.some((relation) => removed.has(relation.contactId)));
    for (const id of removedIds) deleteContact(environmentId, id);
    const contacts = affected.map((contact) => saveContact(environmentId, owner, {
      ...contact, relations: contact.relations.filter((relation) => !removed.has(relation.contactId)),
    }, contact.id));
    return { contacts, removedIds };
  })();
}

export function mergeContacts(environmentId: string, owner: string, targetId: string,
  versions: ContactVersion[], input: ContactInput): ContactBulkResult {
  return db().transaction(() => {
    const members = checkVersions(environmentId, versions);
    const target = members.find((contact) => contact.id === targetId);
    if (members.length < 2 || !target) throw new ContactError('Select at least two contacts, including the primary contact.');
    const selected = new Set(members.map((contact) => contact.id));
    const relations = new Map<string, ContactRelation>();
    for (const member of [target, ...members.filter((contact) => contact.id !== targetId)]) {
      for (const relation of member.relations) {
        if (!selected.has(relation.contactId) && !relations.has(relation.contactId)) relations.set(relation.contactId, relation);
      }
    }
    if (relations.size > 50) throw new ContactError('Combined relationships exceed 50 values.');
    const affected = listContacts(environmentId).filter((contact) => !selected.has(contact.id)
      && contact.relations.some((relation) => selected.has(relation.contactId) && relation.contactId !== targetId));
    const merged = saveContact(environmentId, owner, {
      ...input, favorite: target.favorite, relations: [...relations.values()],
    }, targetId);
    const contacts = affected.map((contact) => {
      const next = new Map(contact.relations.filter((relation) => !selected.has(relation.contactId) || relation.contactId === targetId)
        .map((relation) => [relation.contactId, relation]));
      for (const relation of contact.relations) {
        if (selected.has(relation.contactId) && !next.has(targetId)) next.set(targetId, { ...relation, contactId: targetId });
      }
      return saveContact(environmentId, owner, { ...contact, relations: [...next.values()] }, contact.id);
    });
    const removedIds = members.filter((contact) => contact.id !== targetId).map((contact) => contact.id);
    for (const id of removedIds) deleteContact(environmentId, id);
    return { contacts: [merged, ...contacts], removedIds };
  })();
}
