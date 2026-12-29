import fs from 'node:fs/promises';
import path from 'node:path';
import { parseContactInput } from '../contacts/contacts.controller';
import { defaultBookId, getContact, listBooks, saveContact, type Contact, type ContactInput } from '../contacts/contacts.service';
import { createEvent, listCalendars, updateEvent } from '../calendar/calendar.service';
import { ASSETS_PATH, checkAssetsSpace, environmentAssets, isInsideFolder, readableLocations, resolveFilePath, virtualPath } from '../files/files.service';
import { asText, canWrite, runGraph, type RowSet, type RunContext } from './graphs.engine';
import { GraphError, getGraph, saveSyncLink, syncLinks } from './graphs.store';
import { configValue } from './graphs.catalog';
import { syncTasks } from './graphs.taskSync';
import { upsertSyncedOrder, type OrderInput } from '../orders/orders.service';
import { addressName, currencyCode, formatAddress, money, parseLines, resolveStatuses } from '../orders/orders.normalize';

export type ApplyResult = {
  kind: 'contacts' | 'events' | 'files' | 'orders' | 'tasks';
  created: number;
  updated: number;
  failed: { key: string; error: string }[];
  /** Files: the folder the files were gathered into, to open in Files. */
  folder?: string;
  /** Calendar the events went to. */
  calendarId?: string;
  /** Board the tasks went to. */
  boardId?: string;
  bookId?: string;
  notes?: string[];
};

const MAX_FAILURES = 50;
const MAX_RELATIONS = 200;
const list = (value: unknown): string[] => Array.isArray(value) ? value.map(asText).filter(Boolean) : [];
const channels = (values: string[], label: string) => values.map((value) => ({ label, value }));

function contactInput(record: Record<string, unknown>, tag: string, previous?: Contact): ContactInput {
  const text = (key: string) => asText(record[key]).trim();
  const pick = (key: keyof ContactInput) => text(key) || (previous ? asText(previous[key]) : '');
  // Values the Contacts app would reject are dropped instead of failing the whole contact.
  const emails = list(record.emails).filter((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 500);
  const phones = list(record.phones).filter((value) => /^\+?[\d\s().-]+$/.test(value) && value.replace(/\D/g, '').length >= 6 && value.replace(/\D/g, '').length <= 15);
  const socials = list(record.socials).filter((value) => {
    try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && value.length <= 500; } catch { return false; }
  });
  const tags = [...new Set([...(previous?.tags ?? []), ...list(record.tags), ...(tag ? [tag] : [])])];
  return parseContactInput({
    kind: previous?.kind ?? 'person',
    name: text('name'),
    givenName: pick('givenName'), familyName: pick('familyName'), jobTitle: pick('jobTitle'), company: pick('company'),
    birthday: text('birthday') || previous?.birthday || '',
    emails: emails.length ? channels(emails, 'work') : previous?.emails ?? [],
    phones: phones.length ? channels(phones, 'mobile') : previous?.phones ?? [],
    socials: socials.length ? channels(socials, 'profile') : previous?.socials ?? [],
    addresses: previous?.addresses ?? [],
    relations: previous?.relations ?? [],
    tags,
    notes: text('notes') || previous?.notes || '',
    favorite: previous?.favorite ?? false,
    ...(previous?.displayName ? { displayName: previous.displayName } : {}),
    ...(previous?.aliases ? { aliases: previous.aliases } : {}),
    ...(text('photo') ? { photo: text('photo') } : previous?.photo ? { photo: previous.photo } : {}),
  });
}

function syncContacts(graphId: string, nodeId: string, environmentId: string, owner: string, data: RowSet, tag: string, bookId?: string): ApplyResult {
  const book = bookId ? listBooks(environmentId).find((item) => item.id === bookId) : undefined;
  if (bookId && !book) throw new GraphError('Address book not found: choose another one in the Contacts output.', 404);
  const target = book?.id ?? defaultBookId(environmentId);
  const links = syncLinks(graphId, nodeId);
  const result: ApplyResult = { kind: 'contacts', created: 0, updated: 0, failed: [], bookId: target };
  const savedByKey = new Map<string, string>();
  for (const record of data.rows) {
    const key = asText(record.key);
    try {
      const linked = links.get(key);
      const previous = linked ? (() => { try { return getContact(environmentId, linked); } catch { return undefined; } })() : undefined;
      const saved = saveContact(environmentId, owner, { ...contactInput(record, tag, previous), bookId: target }, previous?.id);
      saveSyncLink(graphId, nodeId, key, saved.id);
      savedByKey.set(key, saved.id);
      if (previous) result.updated++; else result.created++;
    } catch (error) {
      if (result.failed.length < MAX_FAILURES) result.failed.push({ key: asText(record.name) || key, error: (error as Error).message });
    }
  }
  syncDimensions(environmentId, owner, data, savedByKey, result);
  return result;
}

/**
 * Dimensions linking synced contacts to each other (friends, followers among the same users) become
 * Contacts relationships labelled with the dimension; contacts of other sets stay browsable live in the graph book.
 */
function syncDimensions(environmentId: string, owner: string, data: RowSet, savedByKey: Map<string, string>, result: ApplyResult): void {
  let outside = 0;
  for (const record of data.rows) {
    const id = savedByKey.get(asText(record.key));
    const dimensions = record.links as Record<string, string[]> | undefined;
    if (!id || !dimensions) continue;
    const graphRelations = new Map<string, { contactId: string; label: string }>();
    for (const [label, refs] of Object.entries(dimensions)) {
      for (const ref of refs) {
        const target = ref.startsWith('#') ? savedByKey.get(ref.slice(1)) : undefined;
        if (!target) { outside++; continue; }
        if (target !== id && !graphRelations.has(target) && graphRelations.size < MAX_RELATIONS) graphRelations.set(target, { contactId: target, label: label.slice(0, 100) });
      }
    }
    try {
      const contact = getContact(environmentId, id);
      const kept = contact.relations.filter((relation) => !graphRelations.has(relation.contactId));
      const relations = [...kept, ...graphRelations.values()].slice(0, MAX_RELATIONS);
      if (JSON.stringify(relations) !== JSON.stringify(contact.relations)) saveContact(environmentId, owner, { ...contact, relations }, id);
    } catch (error) {
      if (result.failed.length < MAX_FAILURES) result.failed.push({ key: asText(record.name), error: (error as Error).message });
    }
  }
  if (outside) result.notes = [`${outside} link${outside > 1 ? 's' : ''} to contacts of another set stay browsable in the graph's live book only.`];
}

async function syncEvents(graphId: string, nodeId: string, environmentId: string, data: RowSet, calendarId: string): Promise<ApplyResult> {
  if (!calendarId) throw new GraphError('Choose the calendar receiving these events.');
  if (!(await listCalendars(environmentId)).some((calendar) => calendar.calendar_id === calendarId)) throw new GraphError('Calendar not found.', 404);
  const links = syncLinks(graphId, nodeId);
  const result: ApplyResult = { kind: 'events', created: 0, updated: 0, failed: [], calendarId };
  for (const record of data.rows) {
    const key = asText(record.key);
    try {
      const allDay = record.allDay === true;
      const start = new Date(asText(record.start));
      if (!Number.isFinite(start.getTime())) throw new Error('Invalid start date.');
      let end = record.end ? new Date(asText(record.end)) : null;
      if (!end || !Number.isFinite(end.getTime()) || end <= start) {
        end = allDay ? new Date(start.getTime() + 24 * 3600_000 - 1) : new Date(start.getTime() + 3600_000);
      }
      const fields = {
        calendar_id: calendarId, title: asText(record.title).slice(0, 300),
        description: asText(record.description) || null, location: asText(record.location) || null,
        all_day: allDay, start_at: start.toISOString(), end_at: end.toISOString(),
      };
      const linked = links.get(key);
      const updated = linked ? await updateEvent(linked, fields, environmentId).catch(() => null) : null;
      if (updated) { result.updated++; continue; }
      const created = await createEvent({
        ...fields, color: null, location_lat: null, location_lon: null, allows_overlap: true,
        recurrence_days: [], recurrence_start: null, recurrence_end: null, recurrence_timezone: null,
      }, environmentId);
      saveSyncLink(graphId, nodeId, key, created.event_id);
      result.created++;
    } catch (error) {
      if (result.failed.length < MAX_FAILURES) result.failed.push({ key: asText(record.title) || key, error: (error as Error).message });
    }
  }
  return result;
}

/** A field of an address object (Shopify, WooCommerce) such as its email or phone. */
function addressField(value: unknown, key: string): string {
  let record = value;
  if (typeof record === 'string' && record.trim().startsWith('{')) {
    try { record = JSON.parse(record); } catch { return ''; }
  }
  return record && typeof record === 'object' && !Array.isArray(record) ? asText((record as Record<string, unknown>)[key]).trim() : '';
}

/** One bound order row as the Orders app's input. */
export function orderFromRecord(record: Record<string, unknown>, defaults: { channel: string; currency: string }): { input: OrderInput; externalStatus: string; customerSince: string } {
  const text = (key: string, max: number) => asText(record[key]).trim().slice(0, max);
  const lines = parseLines(record.lines, { names: record.lineNames, skus: record.lineSkus, quantities: record.lineQuantities, prices: record.linePrices });
  const { status, paymentStatus } = resolveStatuses({ status: record.status, paymentStatus: record.paymentStatus, fulfillmentStatus: record.fulfillmentStatus });
  const placed = record.placedAt ? new Date(asText(record.placedAt)) : null;
  /** When the customer signed up (live feeds only: stored orders do not keep it). */
  const since = record.customerSince ? new Date(asText(record.customerSince)) : null;
  const email = text('customerEmail', 320) || addressField(record.billingAddress, 'email');
  const amount = (key: string) => Math.max(0, money(record[key]) ?? 0);
  return {
    customerSince: since && Number.isFinite(since.getTime()) ? since.toISOString() : '',
    externalStatus: [text('status', 100), text('paymentStatus', 100), text('fulfillmentStatus', 100)].filter(Boolean).join(' · ').slice(0, 300),
    input: {
      reference: text('reference', 100) || text('key', 100),
      channel: text('channel', 100) || defaults.channel,
      status, paymentStatus,
      currency: currencyCode(record.currency, defaults.currency),
      placedAt: placed && Number.isFinite(placed.getTime()) ? placed.toISOString() : new Date().toISOString(),
      customerName: (text('customerName', 200) || addressName(record.shippingAddress) || addressName(record.billingAddress)).slice(0, 200),
      customerEmail: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '',
      customerPhone: (text('customerPhone', 50) || addressField(record.billingAddress, 'phone') || addressField(record.shippingAddress, 'phone')).slice(0, 50),
      customerCompany: (text('customerCompany', 200) || addressField(record.billingAddress, 'company')).slice(0, 200),
      shippingAddress: formatAddress(record.shippingAddress),
      billingAddress: formatAddress(record.billingAddress),
      shippingTotal: amount('shippingTotal'), taxTotal: amount('taxTotal'), discountTotal: amount('discountTotal'),
      subtotal: money(record.subtotal), total: money(record.total),
      notes: text('notes', 5000),
      paymentMethod: text('paymentMethod', 100),
      shippingMethod: text('shippingMethod', 100),
      lines,
    },
  };
}

function syncOrders(graphId: string, graphName: string, nodeId: string, environmentId: string, owner: string, data: RowSet, config: { channel: string; currency: string; keepLocalStatus: boolean }): ApplyResult {
  const links = syncLinks(graphId, nodeId);
  const result: ApplyResult = { kind: 'orders', created: 0, updated: 0, failed: [] };
  const defaults = { channel: config.channel || graphName.slice(0, 100), currency: currencyCode(config.currency, 'EUR') };
  for (const record of data.rows) {
    const key = asText(record.key);
    try {
      const { input, externalStatus } = orderFromRecord(record, defaults);
      const { order, created } = upsertSyncedOrder(environmentId, owner,
        { graphId, nodeId, key, linkedId: links.get(key), externalStatus, keepLocalStatus: config.keepLocalStatus }, input);
      saveSyncLink(graphId, nodeId, key, order.id);
      if (created) result.created++; else result.updated++;
    } catch (error) {
      if (result.failed.length < MAX_FAILURES) result.failed.push({ key: asText(record.reference) || key, error: (error as Error).message });
    }
  }
  return result;
}

/** A column value as one safe folder name ("Le Bistrot / Nice" → "Le Bistrot - Nice"). */
function groupFolderName(value: unknown): string {
  const name = asText(Array.isArray(value) ? value[0] : value)
    .replace(/[\/\\]+/g, ' - ').replace(/[\u0000-\u001f<>:"|?*]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100)
    .replace(/^\.+/, '').trim();
  return name || '(none)';
}

/** Removes the symbolic links under `folder` that this run did not produce, then the subfolders left empty. Regular files stay. */
async function pruneLinks(folder: string, keep: Set<string>): Promise<number> {
  let removed = 0;
  for (const entry of await fs.readdir(folder, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(folder, entry.name);
    if (entry.isSymbolicLink()) {
      if (!keep.has(full)) { await fs.unlink(full).catch(() => undefined); removed++; }
    } else if (entry.isDirectory()) {
      removed += await pruneLinks(full, keep);
      if (!(await fs.readdir(full).catch(() => ['?'])).length) await fs.rmdir(full).catch(() => undefined);
    }
  }
  return removed;
}

type CollectOptions = { mode: 'link' | 'copy'; groupBy?: string; prune: boolean };

async function collectFiles(environmentId: string, data: RowSet, folderInput: string, options: CollectOptions): Promise<ApplyResult> {
  const relative = folderInput.trim().replace(/\\/g, '/');
  if (!relative) throw new GraphError('Choose the folder collecting these files.');
  const assets = await environmentAssets(environmentId);
  const refused = () => new GraphError('The collection folder must be a subfolder of Assets.', 403);
  const target = await resolveFilePath(environmentId, relative).catch(() => { throw refused(); });
  if (target === assets) throw refused();
  await fs.mkdir(target, { recursive: true });
  const real = await fs.realpath(target);
  if (!isInsideFolder(assets, real) || real === assets) throw refused();
  /** Originals may come from Assets or from a folder registered in Sources (checked when it was registered). */
  const sources = await readableLocations(environmentId);

  const { mode, groupBy } = options;
  const result: ApplyResult = { kind: 'files', created: 0, updated: 0, failed: [], folder: await virtualPath(environmentId, real) ?? ASSETS_PATH };
  /** Names already given, per destination folder. */
  const used = new Map<string, Set<string>>();
  /** Destinations written by this run, kept when pruning. */
  const produced = new Set<string>();
  for (const file of data.rows) {
    const source = asText(file.path);
    try {
      const realSource = await fs.realpath(source);
      if (!sources.some((folder) => isInsideFolder(folder, realSource))) throw new Error('Outside Assets and the folders of Sources.');
      if (isInsideFolder(real, realSource)) continue;
      const directory = groupBy ? path.join(real, groupFolderName(file[groupBy])) : real;
      if (directory !== real) await fs.mkdir(directory, { recursive: true });
      const names = used.get(directory) ?? new Set<string>();
      used.set(directory, names);
      const parsed = path.parse(asText(file.name) || path.basename(source));
      let name = parsed.base;
      for (let index = 2; names.has(name.toLowerCase()); index++) name = `${parsed.name}-${index}${parsed.ext}`;
      names.add(name.toLowerCase());
      const destination = path.join(directory, name);
      produced.add(destination);
      const existing = await fs.lstat(destination).catch(() => null);
      if (existing) {
        // Refresh what an earlier run collected; never overwrite a regular file someone put there.
        const current = existing.isSymbolicLink() ? await fs.realpath(destination).catch(() => null) : null;
        if (existing.isSymbolicLink() && current === realSource && mode === 'link') { result.updated++; continue; }
        if (!existing.isSymbolicLink() && mode === 'link') throw new Error(`${name} already exists in the folder.`);
        if (existing.isDirectory()) throw new Error(`${name} is a folder.`);
        await fs.rm(destination, { force: true });
        result.updated++;
      } else result.created++;
      if (mode === 'copy') {
        await checkAssetsSpace(environmentId, (await fs.stat(realSource)).size);
        await fs.copyFile(realSource, destination);
      }
      else await fs.symlink(realSource, destination);
    } catch (error) {
      if (result.failed.length < MAX_FAILURES) result.failed.push({ key: asText(file.name) || source, error: (error as Error).message });
    }
  }
  if (options.prune && mode === 'link') {
    const removed = await pruneLinks(real, produced);
    if (removed) result.notes = [`${removed} link${removed > 1 ? 's' : ''} from earlier runs removed.`];
  }
  return result;
}

/** Runs a saved graph up to one of its output nodes and pushes the result into the matching app. */
export async function applyOutput(environment: RunContext & { owner: string }, graphId: string, nodeId: string): Promise<ApplyResult> {
  const graph = getGraph(environment.environmentId, graphId);
  const node = graph.document.nodes.find((item) => item.id === nodeId);
  if (!node) throw new GraphError('Output node not found.', 404);
  const app = { 'output.contacts': 'contacts', 'output.events': 'calendar', 'output.files': 'folders', 'output.orders': 'orders', 'output.tasks': 'tasks' }[node.kind];
  if (!app) throw new GraphError('This node has no action.');
  if (!canWrite(environment, app)) throw new GraphError(`The ${app} app is disabled, or you cannot change it.`, 403);

  // An Orders output's catalog is not part of what it syncs.
  const run = await runGraph(graph.document, environment, nodeId, { skipPins: ['products'] });
  const status = run.nodes[nodeId];
  if (status?.status !== 'ok') throw new GraphError(status?.error ?? 'The graph did not reach this output.');
  const data = run.values.get(nodeId);
  if (!data || !('rows' in data)) throw new GraphError('This output received no rows.');

  if (node.kind === 'output.contacts') {
    return syncContacts(graph.id, node.id, environment.environmentId, environment.owner, data, asText(node.config.tag).trim().slice(0, 50),
      asText(node.config.bookId).trim() || undefined);
  }
  if (node.kind === 'output.tasks') {
    return syncTasks(graph, node.id, environment.environmentId, data, {
      boardId: asText(node.config.boardId), listId: asText(node.config.listId), update: configValue(node, 'existing') !== 'keep',
    });
  }
  if (node.kind === 'output.orders') {
    return syncOrders(graph.id, graph.name, node.id, environment.environmentId, environment.owner, data, {
      channel: asText(node.config.channel).trim().slice(0, 100), currency: asText(configValue(node, 'currency')).trim(),
      keepLocalStatus: configValue(node, 'statusPolicy') === 'local',
    });
  }
  if (node.kind === 'output.events' && configValue(node, 'mode') === 'live') throw new GraphError('This output is a live calendar in Planning: there is nothing to sync.');
  if (node.kind === 'output.events') return syncEvents(graph.id, node.id, environment.environmentId, data, asText(node.config.calendarId));
  const groupBy = asText(node.config.groupBy).trim();
  return collectFiles(environment.environmentId, data, asText(node.config.folder), {
    mode: node.config.mode === 'copy' ? 'copy' : 'link',
    ...(groupBy ? { groupBy } : {}),
    prune: configValue(node, 'prune') !== false,
  });
}
