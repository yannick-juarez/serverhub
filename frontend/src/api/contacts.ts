import { apiRequest } from './http';

export type ContactChannel = { label: string; value: string };
export type ContactAddress = {
  label: string; street: string; postalCode: string; city: string; country: string;
  type?: 'address' | 'area'; name?: string; region?: string; description?: string;
  coordinates?: { lat: number; lng: number };
};
export type ContactRelation = { contactId: string; label: string };
export interface ContactInput {
  kind: 'person' | 'company';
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
  bookId?: string;
}
export interface Contact extends ContactInput {
  id: string;
  bookId: string;
  createdAt: string;
  updatedAt: string;
}
export type ContactMergeInput = { id: string; expectedUpdatedAt: string; contact: ContactInput };
export type ContactBulkResult = { contacts: Contact[]; removedIds: string[] };
export type ContactSettings = { avatarShape: 'square' | 'round' };
export const getContactSettings = (): Promise<ContactSettings> => apiRequest('/contacts/settings');
export const updateContactSettings = (settings: ContactSettings): Promise<ContactSettings> =>
  apiRequest('/contacts/settings', { method: 'PUT', body: settings });
const versions = (contacts: Contact[]) => contacts.map(({ id, updatedAt }) => ({ id, expectedUpdatedAt: updatedAt }));
export const deleteSelectedContacts = (contacts: Contact[]): Promise<ContactBulkResult> =>
  apiRequest('/contacts/bulk-delete', { method: 'POST', body: { members: versions(contacts) } });
export const mergeSelectedContacts = (contacts: Contact[], targetId: string, contact: ContactInput): Promise<ContactBulkResult> =>
  apiRequest('/contacts/merge', { method: 'POST', body: { members: versions(contacts), targetId, contact } });
export const listContacts = (): Promise<Contact[]> => apiRequest('/contacts');
export const saveContact = (input: ContactInput, id?: string): Promise<Contact> =>
  apiRequest(id ? `/contacts/${encodeURIComponent(id)}` : '/contacts', { method: id ? 'PUT' : 'POST', body: input });
export const deleteContact = (id: string): Promise<void> => apiRequest(`/contacts/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const importContacts = async (contacts: ContactInput[], merges: ContactMergeInput[] = [], bookId?: string): Promise<Contact[]> => {
  const body = { contacts, merges, ...(bookId ? { bookId } : {}) };
  if (new TextEncoder().encode(JSON.stringify(body)).length > 10 * 1024 * 1024) {
    throw new Error('Selected contacts and avatars exceed the 10 MB save limit. Select fewer contacts and import in separate batches.');
  }
  return apiRequest('/contacts/import', { method: 'POST', body });
};

/** An address book; every environment has a default one ("Personal") plus any others. */
export type ContactBook = { id: string; name: string; color: string; description: string; isDefault: boolean; count: number; createdAt: string };
export type ContactBookInput = { name: string; color: string; description: string };
export const listContactBooks = (): Promise<ContactBook[]> => apiRequest('/contacts/books');
export const createContactBook = (input: ContactBookInput): Promise<ContactBook> => apiRequest('/contacts/books', { method: 'POST', body: input });
export const updateContactBook = (id: string, input: Partial<ContactBookInput>): Promise<ContactBook> =>
  apiRequest(`/contacts/books/${encodeURIComponent(id)}`, { method: 'PATCH', body: input });
/** Deletes a book: its contacts move to `moveTo`, or are deleted when it is omitted. */
export const deleteContactBook = (id: string, moveTo?: string): Promise<{ moved: number; deleted: number }> =>
  apiRequest(`/contacts/books/${encodeURIComponent(id)}${moveTo ? `?moveTo=${encodeURIComponent(moveTo)}` : ''}`, { method: 'DELETE' });
