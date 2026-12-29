import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ContactSelectionBar from '../src/apps/contacts/ContactSelectionBar';
import ContactMergeResult from '../src/apps/contacts/ContactMergeResult';
import ContactDetails from '../src/apps/contacts/ContactDetails';
import { ToastContainer } from '../src/components/ToastContainer';
import { isPossibleDuplicate, maxVcardBytes, parseVcardFile, parseVcards } from '../src/apps/contacts/vcard';
import { buildContactMerge, buildImportPlan, mergeContact, removeImportedEntry, removeImportedSelection, consolidateImportEntries, removeImportEntries, setMergeResultValue, isMergeFieldVisible } from '../src/apps/contacts/merge';
import { selectVisibleContacts } from '../src/apps/contacts/selection';
import type { Contact } from '../src/api/contacts';
import { contactDisplayName, contactDisplayOverride, contactValidationError, emptyContact, locationQuery } from '../src/apps/contacts/contact-validation';
import { groupImportEntries, matchesContactSearch, prepareGroupMerge } from '../src/apps/contacts/import-preview';
import { groupByInitial } from '../src/apps/contacts/alphabetical';
import { isPlainContactShortcut } from '../src/apps/contacts/useContactShortcut';
import { nextContactIndex } from '../src/apps/contacts/useContactNavigation';
import { makeContactAvatarFromBlob } from '../src/apps/contacts/photo';
import { readVcardFile } from '../src/apps/contacts/vcard-file';

const card = (lines: string[], version = '3.0'): string => ['BEGIN:VCARD', `VERSION:${version}`, ...lines, 'END:VCARD'].join('\r\n');
test('compact save notification is centered and does not change standard notifications', () => {
  const toasts = [{ id: 'save', title: 'Contact saved.', type: 'success' as const, duration: 2000 }];
  const compact = renderToStaticMarkup(createElement(ToastContainer, { toasts, onRemove: () => {}, compact: true }));
  assert.match(compact, /left-1\/2/);
  assert.match(compact, /role="status"/);
  assert.match(compact, /Contact saved\./);
  assert.doesNotMatch(compact, /aria-label="Close"/);
  const standard = renderToStaticMarkup(createElement(ToastContainer, { toasts, onRemove: () => {} }));
  assert.match(standard, /right-4/);
  assert.match(standard, /aria-label="Close"/);
});
test('contact details prepare map previews for each location', () => {
  const address = { label: 'Work', street: '1 Main Street', postalCode: '75001', city: 'Paris', country: 'France', name: 'Office', coordinates: { lat: 48.85, lng: 2.35 } };
  const area = { ...address, type: 'area' as const, name: 'Alps', street: '', postalCode: '', city: '', region: 'Auvergne-Rhône-Alpes' };
  assert.equal(locationQuery(address), '1 Main Street, 75001, Paris, France');
  assert.equal(locationQuery(area), 'Alps, Auvergne-Rhône-Alpes, France');
  assert.equal(locationQuery({ ...address, street: ' ', postalCode: '', city: '', country: '' }), '');
  const contact = { ...emptyContact(), name: 'Ada', addresses: [address, { ...area, coordinates: undefined }] };
  const details = renderToStaticMarkup(createElement(ContactDetails, { contact, contacts: [], showLocationMaps: true }));
  assert.match(details, /Approximate location/);
  assert.match(details, /no coordinates saved/);
  assert.doesNotMatch(details, /Addresses are sent to Photon/);
  assert.doesNotMatch(renderToStaticMarkup(createElement(ContactDetails, { contact, contacts: [] })), /Loading map preview/);
});
test('merging duplicate locations retains available coordinates', () => {
  const address = { label: '', street: '', postalCode: '', city: 'Paris', country: 'France' };
  const existing = { ...emptyContact(), name: 'Ada', addresses: [address] };
  const incoming = { ...existing, addresses: [{ ...address, coordinates: { lat: 48.85, lng: 2.35 } }] };
  assert.deepEqual(mergeContact(existing, incoming, {}).addresses, incoming.addresses);
  assert.equal(contactValidationError({ ...existing, addresses: [{ ...address, coordinates: { lat: 91, lng: 0 } }] }),
    'Invalid location or too many locations (maximum 50).');
});
test('locations support named areas, search and lossless merging alongside legacy addresses', () => {
  const legacy = { label: 'Work', street: '1 Main Street', postalCode: '', city: 'Paris', country: 'France' };
  const area = { type: 'area' as const, label: 'Lives here', name: 'Alps', description: 'Near the mountains',
    region: 'Auvergne-Rhône-Alpes', street: '', postalCode: '', city: '', country: 'France' };
  const contact = { ...emptyContact(), name: 'Ada', addresses: [legacy, area] };
  assert.equal(contactValidationError(contact), '');
  assert.equal(matchesContactSearch(contact, 'lives rhone mountains'), true);
  assert.match(renderToStaticMarkup(createElement(ContactDetails, { contact, contacts: [] })), /Near the mountains/);
  assert.match(renderToStaticMarkup(createElement(ContactMergeResult, { field: 'addresses', result: contact, choices: {}, onChange: () => {} })),
    /Result Locations 2 description/);
  const incoming = { ...emptyContact(), name: 'Ada', addresses: [
    { ...legacy, type: 'address' as const }, { ...area, label: 'Visits' },
  ] };
  assert.deepEqual(mergeContact(contact, incoming, {}).addresses, [legacy, area, incoming.addresses[1]]);
  assert.equal(contactValidationError({ ...contact, addresses: [{ ...area, name: '', region: '', country: '', description: 'Only a note' }] }),
    'Invalid location or too many locations (maximum 50).');
  assert.equal(contactValidationError({ ...contact, addresses: [{ ...area, name: 'Cabin', region: '', country: '' }] }), '');
});
test('aborting a file read terminates the import worker and rejects instead of completing', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  let terminated = 0;
  class PendingWorker {
    postMessage() {}
    terminate() { terminated += 1; }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, writable: true, value: PendingWorker });
  try {
    const controller = new AbortController();
    const reading = readVcardFile(new File(['demo'], 'demo.vcf'), controller.signal, () => {
      assert.fail('An aborted import must not report progress.');
    });
    controller.abort();
    await assert.rejects(reading, { name: 'AbortError' });
    assert.equal(terminated, 1);
  } finally {
    if (original) Object.defineProperty(globalThis, 'Worker', original);
    else Reflect.deleteProperty(globalThis, 'Worker');
  }
});
test('selection actions hide Merge until at least two contacts are selected', () => {
  const render = (count: number, active = true) => renderToStaticMarkup(createElement(ContactSelectionBar, {
    active, count, visibleCount: 3, checkedVisibleCount: count, disabled: false,
    onClear: () => {}, onSelectAll: () => {}, onDelete: () => {}, onMerge: () => {},
  }));
  assert.equal(render(0, false).includes('type="checkbox"'), false);
  assert.equal(render(0, false).includes('Select all'), false);
  assert.equal(render(0, false), '');
  assert.equal(render(0).includes('Clear'), true);
  assert.equal(render(0).includes('Selection actions'), false);
  assert.equal(render(1).includes('Delete 1'), true);
  assert.equal(render(1).includes('Merge 1'), false);
  assert.equal(render(2).includes('Merge 2'), true);
  assert.equal(render(2).includes('aria-keyshortcuts="M"'), true);
  assert.equal(render(1).includes('aria-keyshortcuts="Delete"'), true);
});
test('select all is restricted to visible search results and preserves hidden selections', () => {
  const selected = new Set(['hidden']);
  const visible = ['joana1', 'joana2', 'joana3'];
  const all = selectVisibleContacts(selected, visible, true);
  assert.deepEqual([...all], ['hidden', ...visible]);
  assert.deepEqual([...selectVisibleContacts(all, visible, false)], ['hidden']);
  assert.deepEqual([...selected], ['hidden']);
});
test('bulk comparisons accumulate choices around any selected primary and combine relationships without self-links', () => {
  const items = [
    { key: 'a', contact: { ...emptyContact(), name: 'Joana A', notes: 'A', phones: [{ label: 'Home', value: '+33123456789' }], relations: [{ contactId: 'external', label: 'Friend' }] } },
    { key: 'b', contact: { ...emptyContact(), name: 'Joana B', notes: 'B', favorite: true, relations: [{ contactId: 'a', label: 'Duplicate' }] } },
    { key: 'c', contact: { ...emptyContact(), name: 'Joana C', notes: 'C', emails: [{ label: 'Work', value: 'joana@example.com' }] } },
  ];
  const plan = buildContactMerge(items, 'b', { a: { scalars: { notes: 'combine' } }, c: { scalars: { notes: 'combine' } } });
  assert.equal(plan.result.name, 'Joana B');
  assert.equal(plan.result.favorite, true);
  assert.equal(plan.result.notes, 'B\n\nA\n\nC');
  assert.equal(plan.reviews[1].before.notes, 'B\n\nA');
  assert.equal(plan.result.phones.length, 1);
  assert.equal(plan.result.emails.length, 1);
  assert.deepEqual(plan.result.relations, [{ contactId: 'external', label: 'Friend' }]);
  assert.equal(plan.error, '');
  assert.equal(items[1].contact.notes, 'B');
});
test('editable comparison results propagate to later merges, allow clearing and reject invalid values', () => {
  const first = { ...emptyContact(), name: 'Ada', displayName: 'Ada', notes: 'Original',
    emails: [{ label: 'Work', value: 'ada@example.com' }], socials: [{ label: 'Web', value: 'https://example.com' }] };
  const second = { ...emptyContact(), name: 'Ada Two', displayName: 'Ada Two', notes: 'Incoming' };
  const third = { ...emptyContact(), name: 'Ada Three', displayName: 'Ada Three' };
  const items = [{ key: 'a', contact: first }, { key: 'b', contact: second }, { key: 'c', contact: third }];
  const edited = buildContactMerge(items, 'a', {
    b: { overrides: { name: 'Custom', displayName: 'Custom', notes: '', emails: [], socials: [{ label: 'Web', value: '' }] } },
  });
  assert.equal(edited.reviews[1].before.name, 'Custom');
  assert.equal(edited.reviews[1].before.notes, '');
  assert.deepEqual(edited.reviews[1].before.emails, []);
  assert.match(edited.error, /Invalid socials/);
  const corrected = buildContactMerge(items, 'a', {
    b: { overrides: { name: 'Custom', displayName: 'Custom', emails: [{ label: 'Home', value: 'new@example.com' }] } },
  });
  assert.equal(corrected.result.name, 'Custom');
  assert.deepEqual(corrected.result.emails, [{ label: 'Home', value: 'new@example.com' }]);
  assert.equal(corrected.error, '');
  assert.equal(buildContactMerge(items, 'a', { b: { overrides: { name: '', displayName: '' } } }).reviews[0].after.name, '');
  assert.equal(buildContactMerge(items, 'a', { b: {} }).result.name, 'Ada', 'reset uses the comparison choice');
});
test('merge comparison renders editable result fields', () => {
  const contact = { ...emptyContact(), name: 'Ada', emails: [{ label: 'Work', value: 'ada@example.com' }] };
  const render = (field: 'notes' | 'emails') => renderToStaticMarkup(createElement(ContactMergeResult, {
    field, result: contact, choices: {}, onChange: () => {},
  }));
  assert.match(render('notes'), /aria-label="Result Notes"/);
  assert.match(render('emails'), /aria-label="Result Emails 1 value"/);
});
test('merge comparisons hide unused fields but preserve source values, manual results and optional empty fields', () => {
  const person = { ...emptyContact(), name: 'Ada Lovelace', givenName: 'Ada', familyName: 'Lovelace' };
  const incoming = { ...person, emails: [{ label: 'Work', value: 'ada@example.com' }] };
  const result = { ...person, notes: 'Manual note', aliases: ['Countess'] };
  assert.equal(isMergeFieldVisible('birthday', person, incoming, result, false), false);
  assert.equal(isMergeFieldVisible('birthday', person, incoming, result, true), true);
  assert.equal(isMergeFieldVisible('emails', person, incoming, result, false), true);
  assert.equal(isMergeFieldVisible('notes', person, incoming, result, false), true);
  assert.equal(isMergeFieldVisible('aliases', person, incoming, result, false), true);
  assert.equal(isMergeFieldVisible('name', person, incoming, result, true), false, 'resolved person name is never a separate row');
  assert.equal(isMergeFieldVisible('displayName', person, incoming, result, false), false, 'legacy computed name is not an optional display name');
  assert.equal(isMergeFieldVisible('displayName', person, incoming, { ...result, displayName: 'Ada' }, false), true);
  const company = { ...emptyContact(), kind: 'company' as const, name: 'Acme' };
  assert.equal(isMergeFieldVisible('name', person, incoming, company, false), true);
  assert.equal(isMergeFieldVisible('displayName', person, incoming, company, true), false);
});
test('source values replace edited results and whole lists, including empty values, without mutating choices', () => {
  const existing = { ...emptyContact(), name: 'Ada', displayName: 'Ada', notes: 'Original',
    emails: [{ label: 'Work', value: 'ada@example.com' }] };
  const incoming = { ...emptyContact(), name: 'Grace', displayName: 'Grace', notes: '',
    emails: [{ label: 'Home', value: 'grace@example.com' }] };
  const edited = { overrides: { notes: 'Manual', emails: [...existing.emails, ...incoming.emails] } };
  const notes = setMergeResultValue(edited, 'notes', incoming.notes, 'person');
  assert.equal(mergeContact(existing, incoming, notes).notes, '');
  const emails = setMergeResultValue(notes, 'emails', incoming.emails, 'person');
  assert.deepEqual(mergeContact(existing, incoming, emails).emails, incoming.emails);
  assert.deepEqual(mergeContact(existing, incoming, setMergeResultValue(emails, 'emails', [], 'person')).emails, []);
  const restored = setMergeResultValue(emails, 'emails', existing.emails, 'person');
  assert.deepEqual(mergeContact(existing, incoming, restored).emails, existing.emails);
  assert.equal(edited.overrides.notes, 'Manual');
  assert.equal(edited.overrides.emails.length, 2);
  assert.equal(incoming.emails.length, 1);
});
test('source name and display name replacements follow the same synchronization as manual edits', () => {
  const existing = { ...emptyContact(), name: 'Ada', displayName: 'Ada', givenName: 'Ada' };
  const incoming = { ...emptyContact(), name: 'Grace', displayName: '', givenName: 'Grace' };
  const selected = setMergeResultValue({ overrides: { name: 'Manual', displayName: 'Manual' } }, 'name', incoming.name, 'person');
  assert.equal(mergeContact(existing, incoming, selected).name, 'Grace');
  assert.equal(mergeContact(existing, incoming, selected).displayName, 'Grace');
  const cleared = setMergeResultValue(selected, 'displayName', contactDisplayOverride(incoming), 'person');
  assert.equal(mergeContact(existing, incoming, cleared).name, 'Ada');
  assert.equal(mergeContact(existing, incoming, cleared).displayName, '');
});
test('import plans persist edited results and block invalid comparison edits', () => {
  const entries = parseVcards([card(['FN:Primary']), card(['FN:Incoming']), card(['FN:Last'])].join('\n'));
  const decisions = {
    0: { action: 'create' as const, target: '', choices: {} },
    1: { action: 'merge' as const, target: 'entry:0', choices: {
      overrides: { name: 'Edited', displayName: 'Edited', phones: [{ label: 'Mobile', value: '+33612345678' }] },
    } },
    2: { action: 'merge' as const, target: 'entry:0', choices: {} },
  };
  const plan = buildImportPlan(entries, decisions, []);
  assert.equal(plan.reviews[1].before.name, 'Edited');
  assert.equal(plan.creates[0].name, 'Edited');
  assert.deepEqual(plan.creates[0].phones, [{ label: 'Mobile', value: '+33612345678' }]);
  assert.deepEqual(plan.errors, []);
  const invalid = buildImportPlan(entries, {
    ...decisions, 1: { ...decisions[1], choices: { overrides: { emails: [{ label: '', value: 'invalid' }] } } },
  }, []);
  assert.ok(invalid.errors.some((message) => message.includes('Invalid email')));
});
test('merges search results across import groups into an early anchor and remaps dependent drafts', () => {
  const entries = parseVcards([card(['FN:Joana A']), card(['FN:Dependent']), card(['FN:Joana B']), card(['FN:Joana C'])].join('\n'));
  const decisions = {
    0: { action: 'create' as const, target: '', choices: {} },
    1: { action: 'merge' as const, target: 'entry:0', choices: {} },
    2: { action: 'create' as const, target: '', choices: {} },
    3: { action: 'create' as const, target: '', choices: {} },
  };
  const selected = new Set([0, 2, 3]);
  const merged = consolidateImportEntries(entries, decisions, selected, 3, { ...emptyContact(), name: 'Joana C' });
  assert.deepEqual(merged.entries.map((entry) => entry.index), [0, 1]);
  assert.equal(merged.entries[0].name, 'Joana C');
  assert.equal(merged.decisions[1].target, 'entry:0');
  assert.equal(buildImportPlan(merged.entries, merged.decisions, []).errors.length, 0);
  assert.equal(buildImportPlan(merged.entries, merged.decisions, []).creates.length, 1);
  assert.throws(() => removeImportEntries(entries, decisions, selected), /Change their target/);
  assert.deepEqual(removeImportEntries(entries, decisions, new Set([2, 3])).entries.map((entry) => entry.index), [0, 1]);
  assert.equal(entries.length, 4);
});
test('individual imports exclude other entries and remap dependent merges to the saved contact', () => {
  const entries = parseVcards([card(['FN:Anchor']), card(['FN:Related', 'EMAIL:related@example.com']), card(['FN:Other'])].join('\n'));
  const decisions = {
    0: { action: 'create' as const, target: '', choices: {} },
    1: { action: 'merge' as const, target: 'entry:0', choices: { lists: { emails: 'union' as const } } },
    2: { action: 'create' as const, target: '', choices: {} },
  };
  const single = buildImportPlan([entries[0]], decisions, []);
  assert.deepEqual(single.creates.map((contact) => contact.name), ['Anchor']);
  assert.equal(buildImportPlan([entries[1]], decisions, []).errors.length, 1, 'unsaved targets must be imported first');
  const saved: Contact = { ...single.creates[0], id: 'saved-anchor', createdAt: '2024-01-01', updatedAt: '2024-01-02' };
  const remaining = removeImportedEntry(entries, decisions, 0, saved);
  assert.deepEqual(remaining.entries.map((entry) => entry.index), [1, 2]);
  assert.equal(remaining.decisions[0], undefined);
  assert.equal(remaining.decisions[1].target, 'contact:saved-anchor');
  assert.deepEqual(remaining.decisions[1].choices, decisions[1].choices);
  assert.equal(decisions[1].target, 'entry:0', 'original preview is not mutated');
  const next = buildImportPlan([remaining.entries[0]], remaining.decisions, [saved]);
  assert.equal(next.creates.length, 0);
  assert.equal(next.merges.length, 1);
  assert.equal(next.merges[0].expectedUpdatedAt, saved.updatedAt);
  assert.equal(next.merges[0].contact.emails[0].value, 'related@example.com');
  assert.equal(next.reviews.length, 1);
  assert.equal(next.errors.length, 0);
});
test('selected imports retain other drafts and rebase their merge targets to created contacts', () => {
  const entries = parseVcards([card(['FN:First']), card(['FN:Second']), card(['FN:Merge']), card(['FN:Later']), card(['FN:Other'])].join('\n'));
  const decisions = {
    0: { action: 'create' as const, target: '', choices: {} },
    1: { action: 'create' as const, target: '', choices: {} },
    2: { action: 'merge' as const, target: 'entry:0', choices: {} },
    3: { action: 'merge' as const, target: 'entry:1', choices: {} },
    4: { action: 'create' as const, target: '', choices: {} },
  };
  const selected = new Set([0, 1, 2]);
  const plan = buildImportPlan(entries.filter((entry) => selected.has(entry.index)), decisions, []);
  assert.equal(plan.creates.length, 2);
  assert.equal(plan.reviews.length, 1);
  const saved = plan.creates.map((contact, index): Contact => ({
    ...contact, id: `saved-${index}`, createdAt: '2024-01-01', updatedAt: '2024-01-02',
  }));
  const remaining = removeImportedSelection(entries, decisions, selected, saved, plan.creates.length, plan.merges.length);
  assert.deepEqual(remaining.entries.map((entry) => entry.index), [3, 4]);
  assert.equal(remaining.decisions[3].target, 'contact:saved-1');
  assert.equal(decisions[3].target, 'entry:1');
  assert.deepEqual(buildImportPlan(remaining.entries, remaining.decisions, saved).errors, []);
  assert.throws(() => removeImportedSelection(entries, decisions, selected, saved.slice(0, 1), 2, 0), /did not return all/);
  assert.match(buildImportPlan([entries[2]], decisions, []).errors[0], /select an existing target/);
});
test('distinguishes optional display names from generated and legacy names', () => {
  const contact = { ...emptyContact(), name: 'Ada Lovelace', givenName: 'Ada', familyName: 'Lovelace' };
  assert.equal(contactDisplayOverride(contact), '');
  assert.equal(contactDisplayOverride({ ...contact, name: 'Countess' }), 'Countess');
  assert.equal(contactDisplayOverride({ ...contact, displayName: 'Ada Lovelace' }), 'Ada Lovelace');
  assert.equal(contactDisplayOverride({ ...contact, displayName: '' }), '');
});
test('imports, searches and merges aliases without duplicates', () => {
  const entry = parseVcards(card(['FN:Ada Lovelace', 'N:Lovelace;Ada;;;', 'NICKNAME:Countess,Enchantress']))[0];
  assert.deepEqual(entry.parsed?.contact.aliases, ['Countess', 'Enchantress']);
  assert.equal(matchesContactSearch(entry.parsed?.contact, 'enchantress'), true);
  assert.equal(entry.parsed?.warnings.length, 0);
  const existing = { ...emptyContact(), name: 'Ada Lovelace', givenName: 'Ada', familyName: 'Lovelace', displayName: '', aliases: ['Countess'] };
  const incoming = { ...existing, displayName: 'Ada', aliases: ['countess', 'Enchantress'] };
  const merged = mergeContact(existing, incoming, { scalars: { displayName: 'incoming' } });
  assert.equal(merged.name, 'Ada');
  assert.deepEqual(merged.aliases, ['Countess', 'Enchantress']);
  assert.equal(mergeContact(merged, existing, { scalars: { displayName: 'incoming' } }).name, 'Ada Lovelace');
  assert.deepEqual(mergeContact(existing, incoming, { lists: { aliases: 'existing' } }).aliases, ['Countess']);
  assert.match(contactValidationError({ ...existing, aliases: [' '] }), /aliases/);
  assert.match(contactValidationError({ ...existing, aliases: Array(51).fill('Alias') }), /aliases/);
});
test('contact navigation starts at the appropriate end and stops at list boundaries', () => {
  assert.equal(nextContactIndex(0, -1, 'down'), -1);
  assert.equal(nextContactIndex(3, -1, 'down'), 0);
  assert.equal(nextContactIndex(3, -1, 'up'), 2);
  assert.equal(nextContactIndex(3, 1, 'down'), 2);
  assert.equal(nextContactIndex(3, 1, 'up'), 0);
  assert.equal(nextContactIndex(3, 0, 'up'), -1);
  assert.equal(nextContactIndex(3, 2, 'down'), -1);
});
test('contact letter shortcuts ignore modifiers, repeats and composition', () => {
  const event = { key: 'o', defaultPrevented: false, isComposing: false, repeat: false, ctrlKey: false, metaKey: false,
    altKey: false, shiftKey: false, composedPath: () => [] };
  assert.equal(isPlainContactShortcut(event, ['o', 'f']), true);
  assert.equal(isPlainContactShortcut({ ...event, key: 'f' }, ['o', 'f']), true);
  assert.equal(isPlainContactShortcut({ ...event, key: 'ArrowDown', repeat: true }, ['arrowdown'], false, true), true);
  for (const change of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true },
    { isComposing: true }, { repeat: true }, { defaultPrevented: true }, { key: 'n' }]) {
    assert.equal(isPlainContactShortcut({ ...event, ...change }, ['o', 'f']), false);
  }
});
test('resolves an optional display name from person names or company', () => {
  const contact = emptyContact();
  assert.equal(contactDisplayName(contact), '');
  assert.equal(contactDisplayName({ ...contact, givenName: ' Ada ', familyName: ' Lovelace ', company: 'Analytical' }), 'Ada Lovelace');
  assert.equal(contactDisplayName({ ...contact, familyName: ' Lovelace ' }), 'Lovelace');
  assert.equal(contactDisplayName({ ...contact, name: ' Countess ', givenName: 'Ada' }), 'Countess');
  assert.equal(contactDisplayName({ ...contact, name: ' ', company: ' Analytical ' }), 'Analytical');
  const name = contactDisplayName({ ...contact, givenName: 'A'.repeat(200), familyName: 'B'.repeat(200) });
  assert.match(contactValidationError({ ...contact, name }), /exceeds 200/);
});
test('rejects unsupported and oversized manually selected photos before decoding', async () => {
  await assert.rejects(makeContactAvatarFromBlob(new Blob(['photo'], { type: 'image/gif' })), /JPEG, PNG or WebP/);
  await assert.rejects(makeContactAvatarFromBlob(new Blob([new Uint8Array(20 * 1024 * 1024 + 1)], { type: 'image/png' })), /exceeds 20 MB/);
});
test('alphabetical sections combine accented initials, keep item order and collect non-letter names last', () => {
  const names = ['Zoé', 'élodie', 'Émile', 'Alice', '1 Company', '🤖 Robot', 'Éloïse', '李'];
  const original = [...names];
  const sections = groupByInitial(names, (name) => name);
  assert.deepEqual(sections.map((section) => section.initial), ['A', 'E', 'Z', '李', '#']);
  assert.deepEqual(sections.find((section) => section.initial === 'E')?.items, ['élodie', 'Émile', 'Éloïse']);
  assert.deepEqual(sections.at(-1)?.items, ['1 Company', '🤖 Robot']);
  assert.deepEqual(names, original);
  assert.deepEqual(groupByInitial([], (name: string) => name), []);
});
test('duplicate groups retain all related profiles, including transitive and existing matches, without reordering sources', () => {
  const entries = parseVcards([
    card(['FN:Zulu', 'EMAIL:a@example.com']),
    card(['FN:Alpha', 'EMAIL:a@example.com', 'TEL:0612345678']),
    card(['FN:Other', 'TEL:+33612345678']),
    card(['FN:Unrelated']),
    card(['NOTE:No identity']),
  ].join('\n'));
  const existing: Contact = { ...entries[2].parsed!.contact, id: 'existing', createdAt: '2026-01-01', updatedAt: '2026-01-01' };
  const before = JSON.stringify(entries);
  const groups = groupImportEntries(entries, [existing]);
  const related = groups.find((group) => group.existing.length)!;
  assert.deepEqual(related.entries.map((entry) => entry.index), [0, 1, 2]);
  const section = groupByInitial(groups, (group) => group.entries[0].name).find((item) => item.items.includes(related));
  assert.equal(section?.initial, 'Z');
  assert.deepEqual(section?.items.find((group) => group === related)?.entries.map((entry) => entry.index), [0, 1, 2]);
  assert.equal(related.existing[0].id, 'existing');
  assert.equal(groups.length, 3);
  assert.equal(JSON.stringify(entries), before);
  assert.equal(matchesContactSearch({ ...existing, name: 'Élodie', addresses: [{ label: '', street: '', city: 'Paris', postalCode: '', country: '' }] }, 'elodie paris'), true);
  assert.equal(matchesContactSearch(existing, 'missing'), false);
});
test('merges a subset of 19 candidates and keeps excluded profiles separate, including the original anchor', () => {
  const entries = parseVcards(Array.from({ length: 19 }, (_, index) =>
    card([`FN:Profile ${index}`, 'EMAIL:shared@example.com', `NOTE:Note ${index}`])).join('\n'));
  const group = groupImportEntries(entries, [])[0];
  const included = new Set(entries.slice(7).map((entry) => entry.index));
  const prepared = prepareGroupMerge(group, included, {});
  assert.equal(prepared.error, '');
  const plan = buildImportPlan(entries, prepared.decisions, []);
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.creates.length, 8);
  assert.equal(plan.reviews.length, 11);
  assert.equal(prepared.decisions[0].action, 'create');
  assert.equal(prepared.decisions[7].action, 'create');
  assert.equal(prepared.decisions[18].target, 'entry:7');
  included.delete(7);
  const rebased = prepareGroupMerge(group, included, prepared.decisions);
  assert.equal(rebased.decisions[7].action, 'create');
  assert.equal(rebased.decisions[18].target, 'entry:8');
  assert.deepEqual(buildImportPlan(entries, rebased.decisions, []).errors, []);
});
test('ambiguous existing merge targets require a choice and never combine existing contacts implicitly', () => {
  const entries = parseVcards(card(['FN:Import', 'EMAIL:shared@example.com']));
  const contact = entries[0].parsed!.contact;
  const existing = ['one', 'two'].map((id) => ({ ...contact, id, createdAt: '2026-01-01', updatedAt: '2026-01-01' }));
  const group = groupImportEntries(entries, existing)[0];
  const ambiguous = prepareGroupMerge(group, new Set([0]), {});
  assert.match(ambiguous.error, /Choose/);
  assert.deepEqual(ambiguous.decisions, {});
  const prepared = prepareGroupMerge(group, new Set([0]), {}, 'contact:two');
  const plan = buildImportPlan(entries, prepared.decisions, existing);
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.merges.map((merge) => merge.id), ['two']);
  const separate = prepareGroupMerge(group, new Set(), prepared.decisions);
  assert.equal(separate.decisions[0].action, 'create');
  assert.equal(buildImportPlan(entries, separate.decisions, existing).merges.length, 0);
});
test('maps macOS multi-contact exports, Apple labels, structured addresses, escaped text and folded UTF-8 lines', () => {
  const entries = parseVcards('\uFEFF' + [
    card([
      'N:Durand;Élodie;;;', 'FN:Élodie Durand', 'ORG:Demo;Equipe', 'TITLE:Designer',
      'item1.EMAIL;type=HOME:elodie@example.com', 'item1.X-ABLabel:_$!<Home>!$_',
      'item2.TEL;type=CELL:+33 6 12 34 56 78', 'item2.X-ABLabel:Personnel',
      'item3.ADR;type=WORK:;Batiment A;1 rue Demo;Paris;IDF;75001;France',
      'item3.X-ABLabel:Bureau', 'BDAY:1990-01-15', 'URL:https://example.com',
      'X-SOCIALPROFILE;type=LinkedIn:https://example.com/profil',
      'CATEGORIES:Amis,Travail', 'NOTE:Texte\\, avec virgule\\nLigne suivante et une lon',
      ' gue note.', 'PHOTO;ENCODING=b:ZGVtbw==',
    ]),
    card(['FN:Entreprise Demo', 'ORG:Entreprise Demo', 'X-ABShowAs:COMPANY']),
  ].join('\r\n'));
  assert.equal(entries.length, 2);
  const parsed = entries[0].parsed;
  assert.ok(parsed);
  const contact = parsed.contact;
  assert.equal(contact.name, 'Élodie Durand');
  assert.equal(contact.givenName, 'Élodie');
  assert.equal(contact.familyName, 'Durand');
  assert.equal(contact.birthday, '1990-01-15');
  assert.deepEqual(contact.emails, [{ label: 'Home', value: 'elodie@example.com' }]);
  assert.equal(contact.phones[0].label, 'Personnel');
  assert.deepEqual(contact.addresses[0], { label: 'Bureau', street: 'Batiment A, 1 rue Demo', city: 'Paris, IDF', postalCode: '75001', country: 'France' });
  assert.equal(contact.socials.length, 2);
  assert.deepEqual(contact.tags, ['Amis', 'Travail']);
  assert.match(contact.notes, /Texte, avec virgule\nLigne suivante et une longue note\./);
  assert.equal(contact.company, 'Demo / Equipe');
  assert.doesNotMatch(contact.notes, /Organization:/);
  assert.equal(contact.photo, 'data:image/jpeg;base64,ZGVtbw==');
  assert.deepEqual(parsed.warnings, []);
  assert.equal(entries[1].parsed?.contact.kind, 'company');
});
test('supports vCard 4.0 URIs, compact birthdays and preserves unsupported values without creating unsafe links', () => {
  const [entry] = parseVcards(card([
    'N:Test;Demo;;;', 'FN:Demo Test', 'BDAY:20000229', 'TEL;VALUE=uri:tel:+33612345678',
    'EMAIL:mailto:demo@example.com', 'URL:javascript:alert(1)', 'TEL:123;ext=45', 'EMAIL:bad-address',
    'RELATED;TYPE=friend:urn:uuid:demo',
  ], '4.0'));
  const parsed = entry.parsed;
  assert.ok(parsed);
  assert.equal(parsed.contact.birthday, '2000-02-29');
  assert.equal(parsed.contact.phones[0].value, '+33612345678');
  assert.equal(parsed.contact.emails[0].value, 'demo@example.com');
  assert.deepEqual(parsed.contact.socials, []);
  assert.match(parsed.contact.notes, /javascript:alert\(1\)/);
  assert.match(parsed.contact.notes, /123;ext=45/);
  assert.match(parsed.contact.notes, /bad-address/);
  assert.equal(parsed.warnings.length, 4);
});
test('yearless Apple birthdays and partial dates remain in notes rather than inventing a birth year', () => {
  for (const birthday of ['BDAY;X-APPLE-OMIT-YEAR=1604:1604-06-15', 'BDAY:--0615']) {
    const [entry] = parseVcards(card(['FN:Demo', birthday], '4.0'));
    assert.ok(entry.parsed);
    assert.equal(entry.parsed.contact.birthday, '');
    assert.match(entry.parsed.contact.notes, /Birthday/);
    assert.equal(entry.parsed.warnings.length, 1);
  }
});
test('detects existing/in-file duplicates by normalized name, email or international phone', () => {
  const contact = parseVcards(card(['FN:Élodie  Durand', 'EMAIL:demo@example.com', 'TEL:0612345678']))[0].parsed!.contact;
  assert.equal(isPossibleDuplicate({ ...contact, name: 'elodie durand', emails: [], phones: [] }, [contact]), true);
  assert.equal(isPossibleDuplicate({ ...contact, name: 'Other', emails: [{ label: '', value: 'DEMO@example.com' }], phones: [] }, [contact]), true);
  assert.equal(isPossibleDuplicate({ ...contact, name: 'Other', emails: [], phones: [{ label: '', value: '+33 6 12 34 56 78' }] }, [contact]), true);
  assert.equal(isPossibleDuplicate({ ...contact, name: 'Unrelated', emails: [], phones: [] }, [contact]), false);
});
test('reports invalid cards individually and rejects malformed, excessive or non-vCard files', () => {
  const entries = parseVcards([card(['FN:Valid']), card(['FN:Old'], '2.1'), card(['NOTE:No identity']), card(['FN:' + 'a'.repeat(201)])].join('\n'));
  assert.ok(entries[0].parsed);
  assert.ok(entries.slice(1).every((entry) => entry.error && !entry.parsed));
  for (const source of ['', 'not a vcard', 'BEGIN:VCARD\nFN:Incomplete', 'END:VCARD',
    'BEGIN:VCARD\nBEGIN:VCARD\nEND:VCARD', card(['FN:Demo']) + '\ntrailing junk']) {
    assert.throws(() => parseVcards(source));
  }
  assert.throws(() => parseVcards(Array.from({ length: 1001 }, () => card(['FN:Demo'])).join('\n')), /1000/);
});
function streamedFile(source: string, chunkSize = 65536): Pick<File, 'size' | 'stream'> {
  const bytes = new TextEncoder().encode(source);
  let offset = 0;
  return {
    size: bytes.length,
    stream: () => new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= bytes.length) { controller.close(); return; }
        controller.enqueue(bytes.subarray(offset, offset + chunkSize)); offset += chunkSize;
      },
    }),
  };
}
test('reports bytes before photo processing finishes and counts completed contacts', async () => {
  const file = streamedFile([card(['FN:With photo', 'PHOTO;ENCODING=b;TYPE=PNG:ZGVtbw==']), card(['FN:Next'])].join('\r\n'));
  const progress: Array<{ loaded: number; contacts: number }> = [];
  let releasePhoto: ((photo: string) => void) | undefined;
  const processing = parseVcardFile(file, (loaded, contacts) => progress.push({ loaded, contacts }),
    () => new Promise((resolve) => { releasePhoto = resolve; }));
  while (!releasePhoto) await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(progress[0], { loaded: file.size, contacts: 0 });
  releasePhoto('data:image/jpeg;base64,ZGVtbw==');
  const entries = await processing;
  assert.equal(entries.length, 2);
  assert.deepEqual(progress.at(-1), { loaded: file.size, contacts: 2 });
});
test('streamed import preserves UTF-8, folded fields, Apple labels and photo warnings across chunk/line boundaries', async () => {
  for (const newline of ['\n', '\r', '\r\n']) {
    const source = '\uFEFF' + [
      'BEGIN:VCARD', 'VERSION:3.0', 'FN:Élodie 😀', 'item1.EMAIL:demo@example.com',
      'item1.X-ABLabel:_$!<Home>!$_', 'NOTE:Folded', '  note',
      'PHOTO;ENCODING=b:ZGVtbw==', ' ZGVtbw==', 'TITLE:Designer', 'END:VCARD',
      'BEGIN:VCARD', 'VERSION:3.0', 'FN:Second', 'END:VCARD',
    ].join(newline);
    for (const size of [1, 7, 64]) assert.deepEqual(await parseVcardFile(streamedFile(source, size)), parseVcards(source));
  }
});
test('streams a full 1 GiB export without retaining the photo and rejects oversized metadata before reading', async () => {
  const encoder = new TextEncoder();
  const header = encoder.encode('BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Large export\r\nPHOTO;ENCODING=b:');
  const footer = encoder.encode('\r\nEND:VCARD\r\n');
  const photoChunk = new Uint8Array(65536).fill(65);
  let remaining = maxVcardBytes - header.length - footer.length;
  let started = false;
  let finalProgress = 0;
  const entries = await parseVcardFile({
    size: maxVcardBytes,
    stream: () => new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!started) { controller.enqueue(header); started = true; }
        else if (remaining > 0) {
          const length = Math.min(remaining, photoChunk.length);
          controller.enqueue(photoChunk.subarray(0, length)); remaining -= length;
        } else { controller.enqueue(footer); controller.close(); }
      },
    }),
  }, (loaded) => { finalProgress = loaded; });
  assert.equal(finalProgress, 1024 ** 3);
  assert.equal(entries[0].parsed?.contact.name, 'Large export');
  assert.match(entries[0].parsed?.warnings[0] ?? '', /Photo not imported.*larger than 2 MB/);
  await assert.rejects(() => parseVcardFile({
    size: maxVcardBytes + 1,
    stream: () => { throw new Error('Oversized file must not be read'); },
  }), /exceeds 1 GB/);
});
test('streamed import keeps the 1000-contact cap and reports oversized text without losing the next contact', async () => {
  const contacts = Array.from({ length: 1000 }, () => card(['FN:Demo'])).join('\n');
  assert.equal((await parseVcardFile(streamedFile(contacts))).length, 1000);
  await assert.rejects(() => parseVcardFile(streamedFile(contacts + '\n' + card(['FN:Extra']))), /1000/);
  const entries = await parseVcardFile(streamedFile(card(['FN:Oversized', 'NOTE:' + 'a'.repeat(1024 * 1024)]) + '\n' + card(['FN:Valid'])));
  assert.match(entries[0].error ?? '', /too much text/);
  assert.equal(entries[1].parsed?.contact.name, 'Valid');
  await assert.rejects(() => parseVcardFile(streamedFile('BEGIN:VCARD\nFN:Incomplete')), /Incomplete/);
  await assert.rejects(() => parseVcardFile(streamedFile('not a vcard')), /other than vCard/);
});
test('merge keeps existing scalars and relationships, fills blanks, unions lists and allows explicit replacements', () => {
  const existing = parseVcards(card(['FN:Existing', 'EMAIL:Demo@example.com', 'TEL:0612345678', 'NOTE:Old notes']))[0].parsed!.contact;
  existing.favorite = true;
  existing.relations = [{ contactId: 'company', label: 'Employee' }];
  const incoming = parseVcards(card([
    'FN:Incoming', 'TITLE:Designer', 'EMAIL:demo@example.com', 'EMAIL:new@example.com',
    'TEL:+33 6 12 34 56 78', 'NOTE:New notes',
  ]))[0].parsed!.contact;
  const original = JSON.stringify(existing);
  const merged = mergeContact(existing, incoming, {});
  assert.equal(merged.name, 'Existing');
  assert.equal(merged.jobTitle, 'Designer');
  assert.equal(merged.notes, 'Old notes');
  assert.equal(merged.emails.length, 2);
  assert.equal(merged.phones.length, 1);
  assert.equal(merged.favorite, true);
  assert.deepEqual(merged.relations, existing.relations);
  const chosen = mergeContact(existing, incoming, { scalars: { name: 'incoming', notes: 'combine' }, lists: { emails: 'existing' } });
  assert.equal(chosen.name, 'Incoming');
  assert.equal(chosen.notes, 'Old notes\n\nNew notes');
  assert.deepEqual(chosen.emails, existing.emails);
  assert.equal(JSON.stringify(existing), original);
});
test('invalid cards retain editable fields and are excluded until their corrected draft passes validation', () => {
  const [entry] = parseVcards(card(['FN:' + 'a'.repeat(201), 'EMAIL:keep@example.com', 'NOTE:Keep this note']));
  assert.ok(entry.error);
  assert.equal(entry.parsed, undefined);
  assert.ok(entry.draft);
  assert.equal(entry.draft.contact.emails[0].value, 'keep@example.com');
  const corrected = { ...entry.draft.contact, name: 'Corrected name' };
  assert.equal(contactValidationError(corrected), '');
  assert.match(contactValidationError({ ...corrected, phones: [{ label: '', value: 'bad phone' }] }), /phone/);
  assert.match(contactValidationError({ ...corrected, socials: [{ label: '', value: 'javascript:alert(1)' }] }), /HTTP/);
  assert.equal(buildImportPlan([entry], { 0: { action: 'create', target: '', choices: {} } }, []).creates.length, 0);
  const repaired = { index: entry.index, name: corrected.name, parsed: { contact: corrected, warnings: entry.draft.warnings } };
  assert.equal(buildImportPlan([repaired], { 0: { action: 'create', target: '', choices: {} } }, []).creates[0].name, corrected.name);
});
test('streamed photo processing is awaited per contact and failed image decoding leaves an explicit warning', async () => {
  const source = [card(['FN:One', 'PHOTO;ENCODING=b;TYPE=PNG:ZGVtbw==']),
    card(['FN:Two', 'PHOTO:data:image/png;base64,ZGVtbw=='], '4.0')].join('\n');
  let processed = 0;
  const entries = await parseVcardFile(streamedFile(source, 7), () => {}, async (photo) => {
    assert.match(photo, /^data:image\/png;base64,/);
    processed++;
    if (processed === 2) throw new Error('Unreadable image.');
    return 'data:image/jpeg;base64,dGh1bWI=';
  });
  assert.equal(processed, 2);
  assert.equal(entries[0].parsed?.contact.photo, 'data:image/jpeg;base64,dGh1bWI=');
  assert.equal(entries[1].parsed?.contact.photo, undefined);
  assert.match(entries[1].parsed?.warnings[0] ?? '', /Unreadable image/);
  const existing = { ...entries[0].parsed!.contact, photo: 'existing' };
  const incoming = { ...existing, photo: 'incoming' };
  assert.equal(mergeContact(existing, incoming, {}).photo, 'existing');
  assert.equal(mergeContact(existing, incoming, { scalars: { photo: 'incoming' } }).photo, 'incoming');
});
test('merge planning accumulates comparisons for the same target and merges in-file duplicates before creation', () => {
  const entries = parseVcards([
    card(['FN:One', 'EMAIL:one@example.com']), card(['FN:Two', 'EMAIL:two@example.com']),
    card(['FN:Three', 'EMAIL:three@example.com']), card(['FN:Four', 'EMAIL:four@example.com']),
  ].join('\n'));
  const existing: Contact = { ...entries[0].parsed!.contact, id: 'target', createdAt: '2020-01-01', updatedAt: '2020-01-02' };
  const plan = buildImportPlan(entries, {
    0: { action: 'create', target: '', choices: {} },
    1: { action: 'merge', target: 'entry:0', choices: {} },
    2: { action: 'merge', target: 'contact:target', choices: {} },
    3: { action: 'merge', target: 'contact:target', choices: {} },
  }, [existing]);
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.creates.length, 1);
  assert.equal(plan.creates[0].emails.length, 2);
  assert.equal(plan.merges.length, 1);
  assert.equal(plan.merges[0].id, existing.id);
  assert.equal(plan.merges[0].expectedUpdatedAt, existing.updatedAt);
  assert.equal(plan.merges[0].contact.emails.length, 3);
  assert.equal(plan.reviews[2].before.emails.length, 2, 'later review includes preceding merge');
});
test('merge planning rejects removed targets and oversized unions without silently discarding data', () => {
  const entries = parseVcards(card(['FN:New', 'EMAIL:new@example.com']));
  const existing: Contact = { ...entries[0].parsed!.contact, id: 'target', createdAt: '2020-01-01', updatedAt: '2020-01-02' };
  existing.emails = Array.from({ length: 50 }, (_, index) => ({ label: '', value: `demo${index}@example.com` }));
  assert.equal(buildImportPlan(entries, { 0: { action: 'merge', target: 'entry:missing', choices: {} } }, [existing]).errors.length, 1);
  const decisions = { 0: { action: 'merge' as const, target: 'contact:target', choices: {} } };
  assert.equal(buildImportPlan(entries, decisions, [existing]).errors.length, 1);
  assert.equal(buildImportPlan(entries, { 0: { ...decisions[0], choices: { lists: { emails: 'existing' } } } }, [existing]).errors.length, 0);
});
