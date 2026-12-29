import type { Contact, ContactAddress, ContactInput, ContactMergeInput } from '../../api/contacts';
import { phoneKey, type VcardEntry } from './vcard';
import { contactDisplayOverride, contactValidationError } from './contact-validation';

export const scalarFields = ['kind', 'name', 'displayName', 'givenName', 'familyName', 'jobTitle', 'company', 'birthday', 'notes', 'photo'] as const;
export const listFields = ['emails', 'phones', 'socials', 'addresses', 'tags', 'aliases'] as const;
export type ScalarField = typeof scalarFields[number];
export type ListField = typeof listFields[number];
export type MergeChoices = {
  scalars?: Partial<Record<ScalarField, 'existing' | 'incoming' | 'combine'>>;
  lists?: Partial<Record<ListField, 'existing' | 'union'>>;
  overrides?: Partial<Pick<ContactInput, ScalarField | ListField>>;
};
export type ImportDecision = { action: 'skip' | 'create' | 'merge'; target: string; choices: MergeChoices };
export type MergeReview = { index: number; before: ContactInput; incoming: ContactInput; after: ContactInput };
export const fieldLabels: Record<ScalarField | ListField, string> = {
  kind: 'Type', name: 'Company name', displayName: 'Display name', aliases: 'Aliases', givenName: 'First name', familyName: 'Last name', jobTitle: 'Job title', company: 'Company',
  birthday: 'Date of birth', notes: 'Notes', photo: 'Photo', emails: 'Emails', phones: 'Phone numbers', socials: 'Web links', addresses: 'Locations', tags: 'Tags',
};
export function isMergeFieldVisible(
  field: ScalarField | ListField, existing: ContactInput, incoming: ContactInput, result: ContactInput, showEmpty: boolean,
): boolean {
  if (field === 'name' && result.kind === 'person') return false;
  if (field === 'displayName' && result.kind === 'company') return false;
  return showEmpty || [existing, incoming, result].some((contact) => {
    const value = field === 'displayName' ? contactDisplayOverride(contact) : contact[field];
    return Array.isArray(value) ? value.length > 0 : !!value?.trim();
  });
}
export function setMergeResultValue<K extends ScalarField | ListField>(
  choices: MergeChoices, field: K, value: ContactInput[K], kind: ContactInput['kind'],
): MergeChoices {
  const overrides = { ...choices.overrides, [field]: value };
  if (field === 'name' && typeof value === 'string' && kind === 'person') overrides.displayName = value;
  if (field === 'displayName') delete overrides.name;
  return { ...choices, overrides };
}
function union<T>(existing: T[], incoming: T[], key: (value: T) => string): T[] {
  const seen = new Set<string>();
  return [...existing, ...incoming].filter((value) => {
    const identity = key(value);
    if (seen.has(identity)) return false;
    seen.add(identity); return true;
  });
}
const normalized = (value: string): string => value.trim().replace(/\s+/g, ' ').toLowerCase();
function socialKey(value: string): string {
  try { return new URL(value).href; } catch { return normalized(value); }
}
function mergeAddresses(existing: ContactAddress[], incoming: ContactAddress[]): ContactAddress[] {
  const result: ContactAddress[] = [];
  const seen = new Map<string, number>();
  for (const item of [...existing, ...incoming]) {
    const key = JSON.stringify([item.type ?? 'address', item.label, item.name ?? '', item.street, item.postalCode, item.city,
      item.region ?? '', item.country, item.description ?? ''].map(normalized));
    const index = seen.get(key);
    if (index === undefined) { seen.set(key, result.length); result.push(item); }
    else if (!result[index].coordinates && item.coordinates) result[index] = { ...result[index], coordinates: item.coordinates };
  }
  return result;
}
export function mergeContact(existing: ContactInput, incoming: ContactInput, choices: MergeChoices): ContactInput {
  existing = { ...existing, displayName: contactDisplayOverride(existing) };
  incoming = { ...incoming, displayName: contactDisplayOverride(incoming) };
  const result = { ...existing };
  for (const field of scalarFields) {
    const choice = choices.scalars?.[field] ?? (existing[field] ? 'existing' : 'incoming');
    if (choice === 'incoming') {
      if (field === 'kind') result.kind = incoming.kind;
      else if (field === 'photo') result.photo = incoming.photo ?? '';
      else if (field === 'displayName') result.displayName = contactDisplayOverride(incoming);
      else result[field] = incoming[field];
    } else if (choice === 'combine' && field === 'notes') {
      result.notes = union([existing.notes], [incoming.notes], (value) => value.trim()).filter(Boolean).join('\n\n');
    }
  }
  result.emails = choices.lists?.emails === 'existing' ? existing.emails : union(existing.emails, incoming.emails, (item) => normalized(item.value));
  result.phones = choices.lists?.phones === 'existing' ? existing.phones : union(existing.phones, incoming.phones, (item) => phoneKey(item.value));
  result.socials = choices.lists?.socials === 'existing' ? existing.socials : union(existing.socials, incoming.socials, (item) => socialKey(item.value));
  result.addresses = choices.lists?.addresses === 'existing' ? existing.addresses : mergeAddresses(existing.addresses, incoming.addresses);
  result.tags = choices.lists?.tags === 'existing' ? existing.tags : union(existing.tags, incoming.tags, normalized);
  result.aliases = choices.lists?.aliases === 'existing' ? existing.aliases ?? [] : union(existing.aliases ?? [], incoming.aliases ?? [], normalized);
  if (choices.scalars?.name === 'incoming' && choices.scalars.displayName === undefined) result.displayName = incoming.displayName;
  Object.assign(result, choices.overrides);
  if (result.kind === 'person' && result.displayName !== undefined && choices.overrides?.name === undefined) {
    result.name = result.displayName.trim() || [result.givenName, result.familyName].filter(Boolean).join(' ') || result.company;
  }
  if (result.kind === 'company') { result.givenName = ''; result.familyName = ''; result.company = ''; result.birthday = ''; }
  return result;
}
export function buildImportPlan(entries: VcardEntry[], decisions: Record<number, ImportDecision>, contacts: Contact[]) {
  const targets = new Map<string, { contact: ContactInput; original?: Contact; changed: boolean }>(
    contacts.map((contact) => [`contact:${contact.id}`, { contact, original: contact, changed: false }]),
  );
  const reviews: MergeReview[] = [];
  const errors: string[] = [];
  for (const entry of entries) {
    const decision = decisions[entry.index];
    if (!entry.parsed || !decision || decision.action === 'skip') continue;
    if (decision.action === 'create') {
      targets.set(`entry:${entry.index}`, { contact: entry.parsed.contact, changed: true });
      continue;
    }
    const target = targets.get(decision.target);
    if (!target) { errors.push(`${entry.name}: select an existing target contact or an earlier new contact.`); continue; }
    const after = mergeContact(target.contact, entry.parsed.contact, decision.choices);
    reviews.push({ index: entry.index, before: target.contact, incoming: entry.parsed.contact, after });
    target.contact = after; target.changed = true;
  }
  const creates: ContactInput[] = [];
  const merges: ContactMergeInput[] = [];
  for (const target of targets.values()) {
    if (!target.changed) continue;
    const previousErrors = errors.length;
    for (const field of listFields) {
      if ((target.contact[field]?.length ?? 0) > 50) errors.push(`${target.contact.name}: ${fieldLabels[field]} exceeds 50 values. Keep the existing list or edit the file.`);
    }
    if (target.contact.notes.length > 20000) errors.push(`${target.contact.name}: combined notes exceed 20,000 characters.`);
    if (errors.length === previousErrors) {
      const validationError = contactValidationError(target.contact);
      if (validationError) errors.push(`${target.contact.name}: ${validationError}`);
    }
    if (target.original) merges.push({ id: target.original.id, expectedUpdatedAt: target.original.updatedAt, contact: target.contact });
    else creates.push(target.contact);
  }
  return { creates, merges, reviews, errors };
}

export function removeImportedEntry(entries: VcardEntry[], decisions: Record<number, ImportDecision>, index: number, saved: Contact) {
  const remaining = entries.filter((entry) => entry.index !== index);
  const nextDecisions: Record<number, ImportDecision> = {};
  for (const entry of remaining) {
    const decision = decisions[entry.index];
    if (!decision) continue;
    nextDecisions[entry.index] = decision.target === `entry:${index}`
      ? { ...decision, target: `contact:${saved.id}` } : decision;
  }

  return { entries: remaining, decisions: nextDecisions };
}

export function removeImportedSelection(entries: VcardEntry[], decisions: Record<number, ImportDecision>,
  selected: ReadonlySet<number>, saved: Contact[], createCount: number, mergeCount: number) {
  const creates = entries.filter((entry) => selected.has(entry.index) && decisions[entry.index]?.action === 'create');
  if (creates.length !== createCount || saved.length !== createCount + mergeCount) {
    throw new Error('The server did not return all imported contacts. Reload the address book before trying again.');
  }
  // The import API returns created contacts in input order, followed by updated contacts.
  const targets = new Map(creates.map((entry, index) => [`entry:${entry.index}`, `contact:${saved[index].id}`]));
  const remaining = entries.filter((entry) => !selected.has(entry.index));
  const nextDecisions: Record<number, ImportDecision> = {};
  for (const entry of remaining) {
    const decision = decisions[entry.index];
    if (!decision) continue;
    const target = targets.get(decision.target);
    nextDecisions[entry.index] = target ? { ...decision, target } : decision;
  }
  return { entries: remaining, decisions: nextDecisions, targets };
}

export function buildContactMerge(items: { key: string; contact: ContactInput }[], target: string, choices: Record<string, MergeChoices>) {
  const primary = items.find((item) => item.key === target);
  if (!primary || items.length < 2) throw new Error('Select at least two contacts, including the primary contact.');
  let result = primary.contact;
  const reviews = items.filter((item) => item.key !== target).map((item) => {
    const before = result;
    result = mergeContact(before, item.contact, choices[item.key] ?? {});
    return { key: item.key, before, incoming: item.contact, after: result };
  });
  const selected = new Set(items.map((item) => item.key));
  result = { ...result, relations: union(primary.contact.relations,
    items.filter((item) => item.key !== target).flatMap((item) => item.contact.relations), (relation) => relation.contactId)
    .filter((relation) => !selected.has(relation.contactId)) };
  return { result, reviews, error: contactValidationError(result) };
}

export function removeImportEntries(entries: VcardEntry[], decisions: Record<number, ImportDecision>, selected: ReadonlySet<number>) {
  if (entries.some((entry) => !selected.has(entry.index) && decisions[entry.index]?.action === 'merge'
    && [...selected].some((index) => decisions[entry.index].target === `entry:${index}`))) {
    throw new Error('Other profiles merge into a selected contact. Change their target before deleting it.');
  }
  return {
    entries: entries.filter((entry) => !selected.has(entry.index)),
    decisions: Object.fromEntries(Object.entries(decisions).filter(([index]) => !selected.has(Number(index)))),
  };
}

export function consolidateImportEntries(entries: VcardEntry[], decisions: Record<number, ImportDecision>,
  selected: ReadonlySet<number>, primary: number, contact: ContactInput) {
  const members = entries.filter((entry) => selected.has(entry.index));
  if (members.length < 2 || !members.every((entry) => entry.parsed) || !members.some((entry) => entry.index === primary)) {
    throw new Error('Select at least two valid profiles, including the primary contact.');
  }
  const index = Math.min(...members.map((entry) => entry.index));
  const primaryDecision = decisions[primary];
  const next: Record<number, ImportDecision> = {};
  for (const entry of entries) {
    if (selected.has(entry.index) || !decisions[entry.index]) continue;
    const decision = decisions[entry.index];
    next[entry.index] = [...selected].some((member) => decision.target === `entry:${member}`)
      ? { ...decision, target: `entry:${index}` } : decision;
  }
  next[index] = primaryDecision?.action === 'merge' && primaryDecision.target.startsWith('contact:')
    ? { ...primaryDecision, choices: {} } : { action: 'create', target: '', choices: {} };
  return {
    index,
    entries: entries.flatMap((entry) => entry.index === index ? [{
      index, name: contact.name, parsed: { contact, warnings: [...new Set(members.flatMap((member) => member.parsed?.warnings ?? []))] },
    }] : selected.has(entry.index) ? [] : [entry]),
    decisions: next,
  };
}
