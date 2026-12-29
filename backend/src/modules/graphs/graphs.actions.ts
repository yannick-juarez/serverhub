import fs from 'node:fs/promises';
import path from 'node:path';
import * as calendar from '../calendar/calendar.service';
import type { StoredCalendarEvent } from '../storage/storage.service';
import { saveContact, type ContactInput } from '../contacts/contacts.service';
import { parseContactInput } from '../contacts/contacts.controller';
import { isAppEnabled } from '../environments/environments.service';
import { mutateRemoteFiles } from '../files/remote-files.service';
import { getMailAccount, mailAccountTarget, type PublicMailAccount } from '../mail/mail.accounts';
import { setFlags } from '../mail/mail.imap';
import { createReview, outgoing, type NewReview } from '../mail/mail.reviews';
import { sendMessage } from '../mail/mail.send';
import { createNote } from '../notes/notes.service';
import { configValue, schemas } from './graphs.catalog';
import { asText, canWrite, parseDate, type Row, type RowSet, type RunContext } from './graphs.engine';
import { changeFile, destinationFolder, freeName, type FileAction } from './graphs.fileActions';
import { checkAssetsSpace, readableLocations } from '../files/files.service';
import { GraphError, type GraphNode } from './graphs.store';
import { MAX_ACTION_ROWS, PREVIEW_ONLY, type Automation } from './graphs.tasks';
import { fill } from './graphs.template';

/**
 * What graphs do in the other apps: events, files, contacts, notes and mail (tasks are in graphs.tasks.ts). Like
 * them, these nodes only write in a real run (`context.automation`); elsewhere they show what they would do.
 */
const APPS: Record<string, [id: string, label: string]> = {
  calendar: ['calendar', 'Planning'], files: ['folders', 'Files'], contacts: ['contacts', 'Contacts'], notes: ['notes', 'Notepad'], mail: ['mail', 'Mail'],
};
export const ACTION_KINDS = new Set(['calendar.events', 'calendar.create', 'calendar.update', 'calendar.delete', 'files.write', 'files.move', 'files.copy', 'files.delete',
  'contacts.create', 'notes.create', 'mail.reply', 'mail.send', 'mail.mark']);

const EVENT_COLUMNS = ['eventId', ...schemas.event.fields.map((field) => field.key), 'calendar'];
const DAY = 86_400_000;
const text = (config: Record<string, unknown>, key: string) => typeof config[key] === 'string' ? (config[key] as string).trim() : '';
const withColumns = (input: RowSet, rows: Row[], added: string[] = []): RowSet => ({ ...input, columns: [...new Set([...input.columns, ...added])], rows });

const eventRow = (event: StoredCalendarEvent, names: Map<string, string>): Row => ({
  eventId: event.event_id, key: event.event_id, title: event.title, start: event.start_at, end: event.end_at, allDay: event.all_day,
  location: event.location ?? '', description: event.description ?? '', calendar: names.get(event.calendar_id) ?? '',
});
function dateOf(template: string, row: Row, field: string): string {
  const value = fill(template, row);
  const date = parseDate(value, true);
  if (!date) throw new GraphError(value ? `${field}: "${value.slice(0, 60)}" is not a date.` : `${field} is empty.`);
  return date;
}

/** Runs `write` on each row. A row that fails is left out, with a warning; when all do, the node fails. */
async function eachRow(input: RowSet, live: Automation | null, context: RunContext, warnings: string[], write: (row: Row) => Promise<Row | null>): Promise<Row[]> {
  const rows: Row[] = [];
  const errors: string[] = [];
  for (const row of input.rows) {
    if (live && context.signal?.aborted) throw new GraphError('Stopped.');
    try {
      const result = await write(row);
      if (result) rows.push(result);
    } catch (error) { errors.push((error as Error).message); }
  }
  if (errors.length && errors.length === input.rows.length) throw new GraphError(errors[0]);
  if (errors.length) warnings.push(`${errors.length} row${errors.length > 1 ? 's' : ''} failed: ${errors[0]}`);
  return rows;
}

export async function actionNode(node: GraphNode, input: RowSet | undefined, context: RunContext, warnings: string[]): Promise<RowSet> {
  const { environmentId } = context;
  const { config } = node;
  const [appId, appLabel] = APPS[node.kind.split('.')[0]];
  if (!isAppEnabled({ apps: context.apps }, appId)) throw new GraphError(`${appLabel} is disabled in this environment.`);

  if (node.kind === 'calendar.events') {
    const names = new Map((await calendar.listCalendars(environmentId)).map((item) => [item.calendar_id, item.name]));
    const wanted = text(config, 'calendarId');
    if (wanted && !names.has(wanted)) throw new GraphError('This calendar no longer exists.');
    const days = (key: string) => Math.max(0, Number(configValue(node, key)) || 0) * DAY;
    const [from, to] = [Date.now() - days('before'), Date.now() + days('after')];
    const events = (await calendar.listEvents(environmentId)).filter((event) => (!wanted || event.calendar_id === wanted)
      && (event.recurrence_days?.length || (Date.parse(event.end_at) >= from && Date.parse(event.start_at) <= to)));
    return { type: 'events', columns: EVENT_COLUMNS, rows: events.sort((a, b) => a.start_at.localeCompare(b.start_at)).map((event) => eventRow(event, names)) };
  }

  if (!input) throw new GraphError('Connect the input.');
  if (input.rows.length > MAX_ACTION_ROWS) throw new GraphError(`An action handles at most ${MAX_ACTION_ROWS} rows at once: filter them, or put "For each row" before it.`);
  const live = context.automation?.live.has(node.id) ? context.automation : null;
  if (live && !canWrite(context, appId)) throw new GraphError(`This graph may not change ${appLabel}: whoever saved or started it has no access to it.`);
  if (!live && !context.automation) warnings.push(PREVIEW_ONLY);
  /** Called right before a change, so a loop knows the row must not be handled a second time. */
  const writing = () => { if (live) live.wrote = true; };
  const each = (write: (row: Row) => Promise<Row | null>) => eachRow(input, live, context, warnings, write);
  const required = (key: string, label: string) => { const value = text(config, key); if (!value) throw new GraphError(`${label} is required.`); return value; };

  switch (node.kind) {
    case 'calendar.create': {
      const calendarId = required('calendarId', 'Calendar');
      const names = new Map((await calendar.listCalendars(environmentId)).map((item) => [item.calendar_id, item.name]));
      if (!names.has(calendarId)) throw new GraphError('This calendar no longer exists.');
      const [title, start] = [required('title', 'Title'), required('start', 'Start')];
      const allDay = configValue(node, 'allDay') === true;
      const rows = await each(async (row) => {
        const name = fill(title, row).slice(0, 300);
        if (!name) throw new GraphError('A row gave an empty title.');
        const from = dateOf(start, row, 'Start');
        const wantedEnd = text(config, 'end') && fill(text(config, 'end'), row) ? dateOf(text(config, 'end'), row, 'End') : null;
        const until = wantedEnd ?? new Date(Date.parse(from) + (allDay ? DAY - 1 : Math.max(60, Number(configValue(node, 'duration')) || 3600) * 1000)).toISOString();
        if (until <= from) throw new GraphError(`"${name}" ends before it starts.`);
        const fields = { calendar_id: calendarId, title: name, start_at: from, end_at: until, all_day: allDay,
          location: fill(text(config, 'location'), row).slice(0, 500) || null, description: fill(text(config, 'description'), row).slice(0, 20_000) || null };
        if (!live) return { eventId: null, key: '', title: name, start: from, end: until, allDay, location: fields.location ?? '', description: fields.description ?? '', calendar: names.get(calendarId) };
        writing();
        return eventRow(await calendar.createEvent({ ...fields, color: null, location_lat: null, location_lon: null, allows_overlap: true,
          recurrence_days: [], recurrence_start: null, recurrence_end: null, recurrence_timezone: null }, environmentId), names);
      });
      return { type: 'events', columns: EVENT_COLUMNS, rows };
    }
    case 'calendar.update': case 'calendar.delete': {
      const names = new Map((await calendar.listCalendars(environmentId)).map((item) => [item.calendar_id, item.name]));
      const events = new Map((await calendar.listEvents(environmentId)).map((event) => [event.event_id, event]));
      const filled = ['title', 'start', 'end', 'location', 'description'].filter((key) => text(config, key));
      if (node.kind === 'calendar.update' && !filled.length) throw new GraphError('Fill in at least one field to change.');
      return withColumns(input, await each(async (row) => {
        const event = events.get(asText(row.eventId));
        if (!event) {
          // A preview of "Create event" has no event yet.
          if (!live && 'eventId' in row) return row;
          throw new GraphError(`"${asText(row.title)}" is not an event of Planning: read it with "Events".`);
        }
        if (node.kind === 'calendar.delete') {
          if (live) { writing(); await calendar.deleteEvent(event.event_id, environmentId); }
          return row;
        }
        const values = Object.fromEntries(filled.map((key) => [key, fill(text(config, key), row)]));
        const start = values.start ? dateOf(text(config, 'start'), row, 'Start') : event.start_at;
        const end = values.end ? dateOf(text(config, 'end'), row, 'End')
          : new Date(Date.parse(start) + Date.parse(event.end_at) - Date.parse(event.start_at)).toISOString();
        if (end <= start) throw new GraphError(`"${event.title}" would end before it starts.`);
        const patch = { ...(values.title ? { title: values.title.slice(0, 300) } : {}), start_at: start, end_at: end,
          ...(values.location ? { location: values.location.slice(0, 500) } : {}), ...(values.description ? { description: values.description.slice(0, 20_000) } : {}) };
        if (!live) return { ...row, ...eventRow({ ...event, ...patch }, names) };
        writing();
        return { ...row, ...eventRow(await calendar.updateEvent(event.event_id, patch, environmentId), names) };
      }), EVENT_COLUMNS);
    }

    case 'files.delete': case 'files.move': case 'files.copy': {
      const action = node.kind.slice(6) as FileAction;
      const folder = action === 'delete' ? '' : required('folder', 'Destination folder');
      if (!live) return input;
      const sources = await readableLocations(environmentId);
      const destination = folder ? await destinationFolder(environmentId, folder) : undefined;
      const [taken, seen] = [new Set<string>(), new Set<string>()];
      const groupBy = text(config, 'groupBy');
      return withColumns(input, await each(async (row) => {
        const listed = asText(row.path);
        const real = listed ? await fs.realpath(listed).catch(() => null) : null;
        if (!real) throw new GraphError(`${asText(row.name) || listed || 'A row'}: file not found.`);
        if (seen.has(real)) return null;
        seen.add(real);
        writing();
        const changed = await changeFile(action, real, { environmentId, sources, folder: destination, group: groupBy ? row[groupBy] : undefined, grouped: !!groupBy, taken });
        return changed?.destination ? { ...row, path: changed.destination, name: path.basename(changed.destination) } : row;
      }));
    }
    case 'files.write': {
      const [folder, name, content] = [required('folder', 'Folder'), required('name', 'File name'), required('content', 'Content')];
      const exists = String(configValue(node, 'exists'));
      const destination = live ? await destinationFolder(environmentId, folder) : folder;
      const taken = new Set<string>();
      const rows = await each(async (row) => {
        // One name in the folder, never a path out of it.
        const base = fill(name, row).replace(/[/\\]+/g, '-').replace(/[\u0000-\u001f<>:"|?*]/g, '').replace(/^\.+/, '').trim().slice(0, 200);
        if (!base) throw new GraphError('A row gave an empty file name.');
        const body = fill(content, row);
        if (Buffer.byteLength(body) > 5 * 1024 * 1024) throw new GraphError(`${base}: a file is limited to 5 MB.`);
        let target = path.join(destination, base);
        if (live) {
          writing();
          await checkAssetsSpace(environmentId, Buffer.byteLength(body));
          const present = await fs.lstat(target).catch(() => null);
          if (present && exists === 'rename') target = await freeName(destination, base, taken);
          else if (present && !present.isFile()) throw new GraphError(`${base} is not a regular file.`);
          await mutateRemoteFiles([target], () => exists === 'append' && present ? fs.appendFile(target, `\n${body}`, 'utf8') : fs.writeFile(target, body, { encoding: 'utf8', flag: exists === 'replace' ? 'w' : 'wx' }));
        }
        return { ...row, name: path.basename(target), path: target, extension: path.extname(target).slice(1).toLowerCase(), size: Buffer.byteLength(body), modified: new Date().toISOString() };
      });
      return { type: 'files', columns: [...new Set(['name', 'path', 'extension', 'size', 'modified', ...input.columns])], rows };
    }

    case 'contacts.create': {
      const name = required('name', 'Name');
      return withColumns(input, await each(async (row) => {
        const value = (key: string, max = 200) => fill(text(config, key), row).slice(0, max);
        const list = (key: string, label: string) => value(key, 1000).split(/[,;\n]/).map((item) => item.trim()).filter(Boolean).map((item) => ({ label, value: item }));
        const contact: ContactInput = parseContactInput({
          kind: 'person', name: fill(name, row).slice(0, 200), givenName: '', familyName: '', jobTitle: '', company: value('company'), birthday: '',
          emails: list('email', 'work'), phones: list('phone', 'mobile'), socials: [], addresses: [], relations: [], tags: [], notes: value('notes', 5000), favorite: false,
          ...(text(config, 'bookId') ? { bookId: text(config, 'bookId') } : {}),
        });
        if (!live) return { ...row, contactId: null };
        writing();
        return { ...row, contactId: saveContact(environmentId, live.owner, contact).id };
      }), ['contactId']);
    }
    case 'notes.create': {
      const body = required('body', 'Text');
      return withColumns(input, await each(async (row) => {
        const note = fill(body, row).slice(0, 100_000);
        if (!note) throw new GraphError('A row gave an empty note.');
        if (!live) return { ...row, noteId: null };
        writing();
        return { ...row, noteId: createNote(environmentId, live.owner, { body: note }).id };
      }), ['noteId']);
    }

    case 'mail.mark': {
      const as = String(configValue(node, 'as'));
      const changes = as === 'read' ? { seen: true } : as === 'unread' ? { seen: false } : { flagged: as === 'flagged' };
      const shown = as === 'read' || as === 'unread' ? { read: as === 'read' } : { flagged: as === 'flagged' };
      return withColumns(input, await each(async (row) => {
        const uid = Number(row.uid);
        if (!row.accountId || !row.folder || !Number.isInteger(uid) || uid < 1) throw new GraphError('Only messages of a mail account can be marked.');
        if (live) { writing(); await setFlags(mailAccountTarget(environmentId, asText(row.accountId)), asText(row.folder), [uid], changes); }
        return { ...row, ...shown };
      }));
    }
    case 'mail.send': case 'mail.reply': {
      const reply = node.kind === 'mail.reply';
      const review = configValue(node, 'delivery') !== 'send';
      const body = required('text', reply ? 'Answer' : 'Text');
      const accounts = new Map<string, PublicMailAccount>();
      const accountOf = (id: string) => {
        if (!accounts.has(id)) accounts.set(id, getMailAccount(environmentId, id));
        return accounts.get(id)!;
      };
      if (!reply) { required('accountId', 'Send from'); required('to', 'To'); required('subject', 'Subject'); }
      let skipped = 0;
      const rows = await each(async (row) => {
        const accountId = text(config, 'accountId') || (reply ? asText(row.accountId) : '');
        if (!accountId) throw new GraphError('Choose the account that sends the answers.');
        const account = accountOf(accountId);
        const written = fill(body, row);
        if (!written) throw new GraphError('A row gave an empty message.');
        const signed = account.signature ? `${written}\n\n-- \n${account.signature}` : written;
        let message: { to: string[]; cc: string[]; subject: string; text: string };
        let thread: NonNullable<NewReview['thread']> = {};
        let original: NewReview['original'] = null;
        if (reply) {
          if (configValue(node, 'skipAnswered') === true && row.answered === true) { skipped++; return null; }
          const to = asText(row.replyTo) || asText(row.from);
          // Two robots answering each other would never stop.
          const robot = /(^|[<\s])(no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon|postmaster|bounces?)([+@-])/i.test(`${to} ${asText(row.from)}`);
          if (robot || to.toLowerCase().includes(account.email.toLowerCase())) { skipped++; return null; }
          const subject = asText(row.subject);
          const from = [asText(row.fromName), asText(row.from)].filter(Boolean).join(' · ');
          const received = asText(row.text).slice(0, 20_000);
          const quoted = configValue(node, 'quote') === true && received
            ? `\n\n${row.date ? `${new Date(asText(row.date)).toUTCString().replace(/ \d\d:.*$/, '')}, ` : ''}${asText(row.fromName) || asText(row.from)}:\n${received.split(/\r?\n/).map((line) => `> ${line}`).join('\n')}` : '';
          message = { to: [to], cc: [], subject: /^re\s*:/i.test(subject) ? subject : `Re: ${subject}`.trim(), text: `${signed}${quoted}` };
          const uid = Number(row.uid);
          const messageId = asText(row.messageId).trim();
          thread = {
            ...(/^<[^<>\s]{1,900}>$/.test(messageId) ? { inReplyTo: messageId, references: [messageId] } : {}),
            ...(row.accountId && row.folder && Number.isInteger(uid) && uid > 0 ? { accountId: asText(row.accountId), original: { folder: asText(row.folder), uid } } : {}),
          };
          original = { from, subject, date: asText(row.date) || null, text: received };
        } else {
          const addresses = (key: string) => fill(text(config, key), row).split(/[,;\n]/).map((item) => item.trim()).filter(Boolean);
          message = { to: addresses('to'), cc: addresses('cc'), subject: fill(text(config, 'subject'), row).replace(/\s+/g, ' ').slice(0, 900), text: signed };
        }
        const sameAccount = thread.accountId === accountId;
        const ready = outgoing(message, sameAccount ? thread : { ...thread, original: undefined });
        const status = review ? 'to review' : 'sent';
        if (!live) return { ...row, mail_to: ready.to.join(', '), mail_subject: ready.subject, mail_status: status };
        writing();
        if (review) {
          createReview(environmentId, { ...message, accountId, thread, original, graphId: live.graph.id, graphName: live.graph.name,
            ...(reply && asText(row.key) ? { sourceKey: `${live.graph.id}:${node.id}:${asText(row.key)}` } : {}) });
        } else await sendMessage(mailAccountTarget(environmentId, accountId), { ...ready, automatic: true });
        return { ...row, ...(reply && !review ? { answered: true } : {}), mail_to: ready.to.join(', '), mail_subject: ready.subject, mail_status: status };
      });
      if (skipped) warnings.push(`${skipped} message${skipped > 1 ? 's' : ''} skipped: already answered, or sent by a robot or by this account.`);
      return withColumns(input, rows, ['mail_to', 'mail_subject', 'mail_status']);
    }
    default: throw new GraphError(`Unsupported node: ${node.kind}.`);
  }
}
