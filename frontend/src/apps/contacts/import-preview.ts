import type { Contact, ContactInput } from '../../api/contacts';
import { contactDuplicateKeys, type VcardEntry } from './vcard';
import type { ImportDecision } from './merge';

export type ImportGroup = { key: string; entries: VcardEntry[]; existing: Contact[] };
export const isDuplicateGroup = (group: ImportGroup): boolean => group.entries.length > 1 || group.existing.length > 0;
const normalize = (value: string): string => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function matchesContactSearch(contact: ContactInput | undefined, query: string, name = ''): boolean {
  const haystack = normalize([name, contact?.name, contact?.displayName, ...contact?.aliases ?? [], contact?.givenName, contact?.familyName, contact?.jobTitle, contact?.company,
    ...contact?.emails.map((item) => item.value) ?? [], ...contact?.phones.map((item) => item.value) ?? [],
    ...contact?.socials.map((item) => item.value) ?? [], ...contact?.tags ?? [],
    ...contact?.addresses.flatMap((item) => [item.label, item.name, item.street, item.postalCode, item.city, item.region, item.country, item.description]) ?? [],
  ].join(' '));
  return normalize(query).trim().split(/\s+/).every((word) => haystack.includes(word));
}
export function groupImportEntries(entries: VcardEntry[], contacts: Contact[]): ImportGroup[] {
  const nodes = [
    ...entries.flatMap((entry) => entry.parsed ? [{ entry, existing: undefined, contact: entry.parsed.contact }] : []),
    ...contacts.map((contact) => ({ entry: undefined, existing: contact, contact })),
  ];
  const parents = nodes.map((_, index) => index);
  const root = (index: number): number => {
    while (parents[index] !== index) {
      parents[index] = parents[parents[index]];
      index = parents[index];
    }
    return index;
  };
  const identities = new Map<string, number>();
  nodes.forEach((node, index) => contactDuplicateKeys(node.contact).forEach((key) => {
    const previous = identities.get(key);
    if (previous !== undefined) parents[root(index)] = root(previous);
    else identities.set(key, index);
  }));
  const grouped = new Map<number, ImportGroup>();
  nodes.forEach((node, index) => {
    const id = root(index);
    const group = grouped.get(id) ?? { key: '', entries: [], existing: [] };
    if (node.entry) group.entries.push(node.entry);
    if (node.existing) group.existing.push(node.existing);
    grouped.set(id, group);
  });
  const groups = [...grouped.values()].filter((group) => group.entries.length > 0);
  for (const group of groups) group.key = `entry:${group.entries[0].index}`;
  for (const entry of entries) if (!entry.parsed) groups.push({ key: `entry:${entry.index}`, entries: [entry], existing: [] });
  return groups.sort((a, b) => a.entries[0].name.localeCompare(b.entries[0].name, 'en', { sensitivity: 'base', numeric: true }));
}
export function prepareGroupMerge(group: ImportGroup, included: ReadonlySet<number>, previous: Record<number, ImportDecision>,
  target?: string): { decisions: Record<number, ImportDecision>; error: string } {
  const members = group.entries.filter((entry) => entry.parsed && included.has(entry.index)).sort((a, b) => a.index - b.index);
  const choices = [
    ...group.existing.map((contact) => `contact:${contact.id}`),
    ...(members.length ? [`entry:${members[0].index}`] : []),
  ];
  if (members.length && group.existing.length > 1 && !target) {
    return { decisions: previous, error: 'Choose which existing contact should receive this merge.' };
  }
  const destination = target ?? choices[0] ?? '';
  if (members.length && (!destination || !choices.includes(destination))) {
    return { decisions: previous, error: 'Choose a target included in this merge group.' };
  }
  const decisions = { ...previous };
  for (const entry of group.entries) {
    if (!entry.parsed) continue;
    const merge = included.has(entry.index) && `entry:${entry.index}` !== destination;
    const action = merge ? 'merge' : 'create';
    const key = merge ? destination : '';
    decisions[entry.index] = previous[entry.index]?.action === action && previous[entry.index]?.target === key
      ? previous[entry.index] : { action, target: key, choices: {} };
  }
  return { decisions, error: '' };
}
