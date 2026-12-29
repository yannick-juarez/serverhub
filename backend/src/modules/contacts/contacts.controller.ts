import type { Request, Response } from 'express';
import * as service from './contacts.service';
import type { ContactInput, ContactChannel } from './contacts.service';
import { canSet, environmentIdOf } from '../../middleware/environment';
import { PHOTO_PATTERN } from '../graphs/graphs.photos';

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new service.ContactError('A JSON object is required.');
  return value as Record<string, unknown>;
}
function text(value: unknown, field: string, max = 200, required = false): string {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw new service.ContactError(`${field}: ${required ? 'non-empty ' : ''}text is required (maximum ${max} characters).`);
  }
  return value.trim();
}
function array<T>(value: unknown, parse: (item: unknown) => T, max = 50): T[] {
  if (!Array.isArray(value) || value.length > max) throw new service.ContactError(`A list is required (maximum ${max} items).`);
  return value.map(parse);
}
function channels(value: unknown, kind: 'email' | 'phone' | 'social'): ContactChannel[] {
  return array(value, (item) => {
    const obj = object(item);
    const channel = { label: text(obj.label, 'Label', 100), value: text(obj.value, 'Contact detail', 500, true) };
    if (kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(channel.value)) throw new service.ContactError('Invalid email address.');
    if (kind === 'phone' && (!/^\+?[\d\s().-]+$/.test(channel.value) || channel.value.replace(/\D/g, '').length < 6 || channel.value.replace(/\D/g, '').length > 15)) {
      throw new service.ContactError('Invalid phone number.');
    }
    if (kind === 'social') {
      let url: URL;
      try { url = new URL(channel.value); } catch { throw new service.ContactError('Invalid profile URL.'); }
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new service.ContactError('An HTTP(S) URL without credentials is required.');
    }
    return channel;
  });
}
export function parseContactInput(body: unknown): ContactInput {
  const value = object(body);
  if (value.kind !== 'person' && value.kind !== 'company') throw new service.ContactError('Invalid contact type.');
  if (typeof value.favorite !== 'boolean') throw new service.ContactError('Favorite: a boolean is required.');
  const birthday = text(value.birthday, 'Date of birth', 10);
  if (birthday && (!/^\d{4}-\d{2}-\d{2}$/.test(birthday) || !Number.isFinite(Date.parse(birthday))
    || new Date(birthday).toISOString().slice(0, 10) !== birthday || birthday > new Date().toISOString().slice(0, 10)
    || birthday < '1800-01-01')) throw new service.ContactError('Date of birth is invalid or in the future.');
  if (value.kind === 'company' && birthday) throw new service.ContactError('Date of birth only applies to people.');
  const photo = value.photo === undefined ? '' : text(value.photo, 'Photo', 8192);
  if (photo && !PHOTO_PATTERN.test(photo)) {
    const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(photo);
    if (!match) throw new service.ContactError('An embedded JPEG, PNG or WebP avatar is required.');
    const bytes = Buffer.from(match[2], 'base64');
    const valid = match[1] === 'jpeg' ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
      : match[1] === 'png' ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    if (!valid || bytes.toString('base64') !== match[2]) throw new service.ContactError('Invalid photo data.');
  }
  return {
    kind: value.kind, name: text(value.name, 'Name', 200, true),
    ...(value.displayName === undefined ? {} : { displayName: text(value.displayName, 'Display name') }),
    aliases: value.aliases === undefined ? [] : [...new Set(array(value.aliases, (item) => text(item, 'Alias', 200, true)))],
    givenName: text(value.givenName, 'First name'), familyName: text(value.familyName, 'Last name'),
    jobTitle: text(value.jobTitle, 'Job title'),
    company: value.company === undefined ? '' : text(value.company, 'Company'), birthday, favorite: value.favorite, ...(photo ? { photo } : {}),
    ...(value.bookId === undefined || value.bookId === null || value.bookId === '' ? {} : { bookId: text(value.bookId, 'Address book', 100, true) }),
    emails: channels(value.emails, 'email'), phones: channels(value.phones, 'phone'), socials: channels(value.socials, 'social'),
    addresses: array(value.addresses, (item) => {
      const obj = object(item);
      if (obj.type !== undefined && obj.type !== 'address' && obj.type !== 'area') throw new service.ContactError('Invalid location type.');
      let coordinates: service.ContactAddress['coordinates'];
      if (obj.coordinates !== undefined) {
        const point = object(obj.coordinates);
        if (typeof point.lat !== 'number' || !Number.isFinite(point.lat) || Math.abs(point.lat) > 90
          || typeof point.lng !== 'number' || !Number.isFinite(point.lng) || Math.abs(point.lng) > 180) {
          throw new service.ContactError('Invalid location coordinates.');
        }
        coordinates = { lat: point.lat, lng: point.lng };
      }
      const address: service.ContactAddress = {
        label: text(obj.label, 'Label', 100), street: text(obj.street, 'Street', 500),
        postalCode: text(obj.postalCode, 'Postal code', 40), city: text(obj.city, 'City'),
        country: text(obj.country, 'Country'),
        ...(obj.type === undefined ? {} : { type: obj.type }),
        ...(obj.name === undefined ? {} : { name: text(obj.name, 'Location name') }),
        ...(obj.region === undefined ? {} : { region: text(obj.region, 'Region') }),
        ...(obj.description === undefined ? {} : { description: text(obj.description, 'Location description', 2000) }),
        ...(coordinates === undefined ? {} : { coordinates }),
      };
      if (!address.street && !address.city && !address.postalCode && !address.country && !address.region
        && !(address.type === 'area' && address.name)) throw new service.ContactError('The location is empty.');
      return address;
    }),
    relations: array(value.relations, (item) => {
      const obj = object(item);
      return { contactId: text(obj.contactId, 'Linked contact', 100, true), label: text(obj.label, 'Relationship', 100, true) };
    }),
    tags: [...new Set(array(value.tags, (item) => text(item, 'Tag', 50, true)))],
    notes: text(value.notes, 'Notes', 20000),
  };
}
function owner(req: Request): string {
  if (!req.user) throw new service.ContactError('Authentication required.', 401);
  return req.user.username;
}
export async function getSettings(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: service.getContactSettings(environmentIdOf(req)) });
}
export async function updateSettings(req: Request, res: Response): Promise<void> {
  if (!canSet(req, 'apps')) throw new service.ContactError('You are not allowed to change the settings of this environment.', 403);
  const { avatarShape } = object(req.body);
  if (avatarShape !== 'square' && avatarShape !== 'round') throw new service.ContactError('Invalid avatar shape.');
  res.json({ success: true, data: service.updateContactSettings(environmentIdOf(req), avatarShape) });
}
export async function list(req: Request, res: Response): Promise<void> {
  const bookId = typeof req.query.bookId === 'string' && req.query.bookId ? req.query.bookId : undefined;
  if (bookId) service.getBook(environmentIdOf(req), bookId);
  res.json({ success: true, data: service.listContacts(environmentIdOf(req), bookId) });
}

function bookInput(value: unknown, partial: boolean): Partial<service.ContactBookInput> {
  const body = object(value);
  const out: Partial<service.ContactBookInput> = {};
  if (!partial || body.name !== undefined) out.name = text(body.name, 'Name', 80, true);
  if (!partial || body.color !== undefined) {
    if (typeof body.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(body.color)) throw new service.ContactError('Color: a #rrggbb value is required.');
    out.color = body.color.toLowerCase();
  }
  if (!partial || body.description !== undefined) out.description = body.description === undefined ? '' : text(body.description, 'Description', 500);
  return out;
}
export async function listBooks(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: service.listBooks(environmentIdOf(req)) });
}
export async function createBook(req: Request, res: Response): Promise<void> {
  res.status(201).json({ success: true, data: service.createBook(environmentIdOf(req), bookInput(req.body, false) as service.ContactBookInput) });
}
export async function updateBook(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: service.updateBook(environmentIdOf(req), req.params.bookId, bookInput(req.body, true)) });
}
export async function deleteBook(req: Request, res: Response): Promise<void> {
  const moveTo = typeof req.query.moveTo === 'string' && req.query.moveTo ? req.query.moveTo : undefined;
  res.json({ success: true, data: service.deleteBook(environmentIdOf(req), req.params.bookId, moveTo) });
}
export async function get(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: service.getContact(environmentIdOf(req), req.params.id) });
}
export async function create(req: Request, res: Response): Promise<void> {
  const data = service.saveContact(environmentIdOf(req), owner(req), parseContactInput(req.body));
  res.status(201).json({ success: true, data });
}
export async function importBatch(req: Request, res: Response): Promise<void> {
  const body = object(req.body);
  const raw = body.contacts;
  const rawMerges = body.merges ?? [];
  if (!Array.isArray(raw) || !Array.isArray(rawMerges) || raw.length + rawMerges.length === 0) {
    throw new service.ContactError('No contacts to import or merge.', 400);
  }
  if (raw.length + rawMerges.length > 1000) throw new service.ContactError('Import is limited to 1000 contacts.', 400);
  const merges = rawMerges.map((value: unknown) => {
    const merge = object(value);
    return {
      id: text(merge.id, 'Target contact', 100, true),
      expectedUpdatedAt: text(merge.expectedUpdatedAt, 'Contact version', 100, true),
      contact: parseContactInput(merge.contact),
    };
  });
  const bookId = body.bookId === undefined || body.bookId === null || body.bookId === '' ? undefined : text(body.bookId, 'Address book', 100, true);
  const data = service.importContacts(environmentIdOf(req), owner(req), raw.map(parseContactInput), merges, bookId);
  res.status(201).json({ success: true, data });
}
export async function update(req: Request, res: Response): Promise<void> {
  const data = service.saveContact(environmentIdOf(req), owner(req), parseContactInput(req.body), req.params.id);
  res.json({ success: true, data });
}
export async function remove(req: Request, res: Response): Promise<void> {
  service.deleteContact(environmentIdOf(req), req.params.id);
  res.json({ success: true, message: 'Contact deleted.' });
}

function parseVersions(value: unknown): service.ContactVersion[] {
  return array(value, (item) => {
    const version = object(item);
    return {
      id: text(version.id, 'Selected contact', 100, true),
      expectedUpdatedAt: text(version.expectedUpdatedAt, 'Contact version', 100, true),
    };
  }, 1000);
}
export async function removeSelected(req: Request, res: Response): Promise<void> {
  const body = object(req.body);
  const data = service.deleteContacts(environmentIdOf(req), owner(req), parseVersions(body.members));
  res.json({ success: true, data });
}
export async function mergeSelected(req: Request, res: Response): Promise<void> {
  const body = object(req.body);
  const data = service.mergeContacts(environmentIdOf(req), owner(req), text(body.targetId, 'Primary contact', 100, true),
    parseVersions(body.members), parseContactInput(body.contact));
  res.json({ success: true, data });
}
