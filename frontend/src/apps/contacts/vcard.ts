import ICAL from 'ical.js';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import type { ContactInput } from '../../api/contacts';
import { contactValidationError } from './contact-validation';

export type ImportedContact = { contact: ContactInput; warnings: string[] };
export const maxVcardBytes = 1024 * 1024 * 1024;
export const maxVcardContacts = 1000;
const supportedProperties = new Set(['version', 'fn', 'n', 'org', 'title', 'role', 'kind', 'x-abshowas', 'email', 'tel', 'url',
  'x-socialprofile', 'adr', 'bday', 'categories', 'nickname', 'note', 'x-ablabel', 'x-apple-omit-year', 'photo']);
const metadataProperties = new Set(['uid', 'rev', 'prodid', 'x-abuid']);
class ContactDraftError extends Error {
  constructor(message: string, readonly draft: ImportedContact) { super(message); }
}

function text(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map(text).filter(Boolean).join(', ');
  return '';
}
function values(property: ICAL.Property | null): string[] {
  const value: unknown = property?.getFirstValue();
  return Array.isArray(value) ? value.map(text) : [text(value)];
}
function propertyText(card: ICAL.Component, name: string): string {
  return text(card.getFirstPropertyValue(name));
}
export function phoneKey(value: string): string {
  return parsePhoneNumberFromString(value, 'FR')?.number ?? value.replace(/\D/g, '');
}
const nameKey = (name: string): string => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();
export function contactDuplicateKeys(contact: ContactInput): string[] {
  return [
    ...(nameKey(contact.name) ? [`name:${nameKey(contact.name)}`] : []),
    ...contact.emails.filter((email) => email.value).map((email) => `email:${email.value.toLowerCase()}`),
    ...contact.phones.map((phone) => phoneKey(phone.value)).filter(Boolean).map((phone) => `phone:${phone}`),
  ];
}
export function isPossibleDuplicate(contact: ContactInput, others: ContactInput[]): boolean {
  const keys = new Set(contactDuplicateKeys(contact));
  return others.some((other) => contactDuplicateKeys(other).some((key) => keys.has(key)));
}

function mapCard(card: ICAL.Component): ImportedContact {
  const warnings: string[] = [];
  const extraNotes: string[] = [];
  const preserve = (label: string, value: string) => {
    extraNotes.push(`${label}: ${value}`);
    warnings.push(`${label} preserved in notes (unsupported format).`);
  };
  const version = propertyText(card, 'version');
  let issue = version !== '3.0' && version !== '4.0' ? 'Only vCard 3.0 and 4.0 are supported. Review this contact before importing.' : '';
  const [familyName = '', givenName = '', middle = '', prefix = '', suffix = ''] = values(card.getFirstProperty('n'));
  const organization = values(card.getFirstProperty('org')).filter(Boolean).join(' / ');
  const company = propertyText(card, 'kind').toLowerCase() === 'org' || propertyText(card, 'x-abshowas').toLowerCase() === 'company';
  const name = propertyText(card, 'fn') || [prefix, givenName, middle, familyName, suffix].filter(Boolean).join(' ') || organization
    || propertyText(card, 'email') || propertyText(card, 'tel');
  const contact: ContactInput = {
    kind: company ? 'company' : 'person', name, givenName: company ? '' : givenName, familyName: company ? '' : familyName,
    jobTitle: propertyText(card, 'title') || propertyText(card, 'role'), company: company ? '' : organization.slice(0, 200), birthday: '',
    emails: [], phones: [], socials: [], addresses: [], relations: [], tags: [], aliases: [], notes: '', favorite: false,
  };
  const label = (property: ICAL.Property): string => {
    const group = property.getFirstParameter('group');
    const custom = group ? card.getAllProperties('x-ablabel').find((item) => item.getFirstParameter('group') === group) : undefined;
    const raw = custom ? text(custom.getFirstValue()) : text(property.getParameter('type'));
    return raw.replace(/_\$!<([^>]+)>!\$_/g, '$1');
  };
  for (const property of card.getAllProperties()) {
    const value = text(property.getFirstValue());
    const channelLabel = label(property);
    if (property.getFirstParameter('encoding')?.toLowerCase() === 'quoted-printable') {
      issue = 'Quoted-printable encoding is not supported. Review and correct the decoded fields before importing.';
    }
    switch (property.name) {
      case 'photo': {
        const raw: unknown = property.getFirstValue();
        const photo = raw instanceof ICAL.Binary ? raw.toString() : text(raw);
        const mime = text(property.getParameter('type')).toLowerCase().replace(/^image\//, '').replace(/^jpg$/, 'jpeg');
        const data = photo.startsWith('data:') ? photo : `data:image/${mime || 'jpeg'};base64,${photo}`;
        if (photo && data.length <= 2 * 1024 * 1024 && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(data)) {
          if (!contact.photo) contact.photo = data;
        } else warnings.push('Photo not imported: unsupported, external or larger than 2 MB. Embedded JPEG, PNG and WebP are supported.');
        break;
      }
      case 'email': {
        const email = value.replace(/^mailto:/i, '');
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) contact.emails.push({ label: channelLabel, value: email });
        else if (value) preserve('Email', value);
        break;
      }
      case 'tel': {
        const number = value.replace(/^tel:/i, '');
        if (/^\+?[\d\s().-]+$/.test(number) && number.replace(/\D/g, '').length >= 6 && number.replace(/\D/g, '').length <= 15) {
          contact.phones.push({ label: channelLabel, value: number });
        } else if (value) preserve('Phone', value);
        break;
      }
      case 'url':
      case 'x-socialprofile': {
        let url: URL;
        try { url = new URL(value); }
        catch { if (value) preserve('Web profile', value); break; }
        if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
          contact.socials.push({ label: channelLabel, value });
        } else if (value) preserve('Web profile', value);
        break;
      }
      case 'adr': {
        const [poBox, extended, street, city, region, postalCode = '', country = ''] = values(property);
        const address = { label: channelLabel, street: [poBox, extended, street].filter(Boolean).join(', '),
          city: [city, region].filter(Boolean).join(', '), postalCode, country };
        if (address.street || address.city || address.postalCode || address.country) contact.addresses.push(address);
        break;
      }
      case 'bday': {
        const raw: unknown = property.getFirstValue();
        const birthday = typeof raw === 'string' ? raw : raw instanceof ICAL.VCardTime ? raw.toString() : '';
        const date = birthday.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
        if (!company && !propertyText(card, 'x-apple-omit-year') && !property.getFirstParameter('x-apple-omit-year') && /^\d{4}-\d{2}-\d{2}$/.test(date)
          && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date
          && date >= '1800-01-01' && date <= new Date().toISOString().slice(0, 10)) contact.birthday = date;
        else preserve('Birthday', birthday || property.toICALString());
        break;
      }
      case 'categories':
        contact.tags.push(...property.getValues().map((item: unknown) => text(item)).filter(Boolean));
        break;
      case 'nickname':
        contact.aliases?.push(...property.getValues().map((item: unknown) => text(item)).filter(Boolean));
        break;
      case 'note':
        if (value) extraNotes.push(value);
        break;
    }
  }
  if (organization && (company ? organization !== contact.name : organization.length > 200)) extraNotes.push(`Organization: ${organization}`);
  const unsupported = [...new Set(card.getAllProperties().map((property) => property.name)
    .filter((name) => !supportedProperties.has(name) && !metadataProperties.has(name)))];
  if (unsupported.length) warnings.push(`Fields not imported: ${unsupported.join(', ')}.`);
  contact.tags = [...new Set(contact.tags)];
  contact.aliases = [...new Set(contact.aliases)];
  contact.notes = extraNotes.join('\n\n');
  issue ||= contactValidationError(contact);
  if (issue) throw new ContactDraftError(issue, { contact, warnings });
  return { contact, warnings };
}

export type VcardEntry = { index: number; name: string; parsed?: ImportedContact; draft?: ImportedContact; error?: string };
function mapEntry(source: string, index: number): VcardEntry {
  try {
    const parsed = mapCard(ICAL.Component.fromString(source));
    return { index, name: parsed.contact.name, parsed };
  } catch (error) {
    const draft = error instanceof ContactDraftError ? error.draft : undefined;
    return { index, name: draft?.contact.name || `Contact ${index + 1}`, ...(draft ? { draft } : {}),
      error: error instanceof Error ? error.message : 'Unreadable vCard contact.' };
  }
}
export function parseVcards(source: string): VcardEntry[] {
  if (new TextEncoder().encode(source).length > maxVcardBytes) throw new Error('The file exceeds 1 GB.');
  const lines = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const blocks: string[] = [];
  let current: string[] | null = null;
  for (const line of lines) {
    if (/^BEGIN:VCARD$/i.test(line)) {
      if (current) throw new Error('Invalid vCard file: nested contact start.');
      current = [line];
    } else if (/^END:VCARD$/i.test(line)) {
      if (!current) throw new Error('Invalid vCard file: contact end without a start.');
      current.push(line);
      blocks.push(current.join('\r\n'));
      if (blocks.length > maxVcardContacts) throw new Error('Import is limited to 1000 contacts per file. Export your address book in smaller batches.');
      current = null;
    } else if (current) current.push(line);
    else if (line.trim()) throw new Error('This file contains data other than vCard contacts.');
  }

  if (current) throw new Error('Incomplete vCard file: missing contact end.');
  if (!blocks.length) throw new Error('No contacts found. Select a .vcf file exported from Contacts.');
  return blocks.map(mapEntry);
}

export async function parseVcardFile(
  file: Pick<File, 'size' | 'stream'>,
  onProgress: (loaded: number, contacts: number) => void = () => {},
  preparePhoto?: (photo: string) => Promise<string>,
): Promise<VcardEntry[]> {
  if (file.size > maxVcardBytes) throw new Error('The file exceeds 1 GB.');
  const reader = file.stream().getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const entries: VcardEntry[] = [];
  const maxCardChars = 1024 * 1024;
  let card: string[] | null = null;
  let cardChars = 0;
  let cardError = '';
  let line = '';
  let continuation: boolean | undefined;
  let skipLine = false;
  let skipProperty = false;
  let pendingCR = false;
  let loaded = 0;
  let photoProperty = false;
  let photoChars = 0;
  let photoStart = 0;
  const append = (fragment: string) => {
    if (!fragment || skipLine) return;
    if (continuation === undefined) {
      continuation = /^[ \t]/.test(fragment);
      if (continuation && skipProperty) { skipLine = true; return; }
      if (!continuation) skipProperty = false;
      if (!continuation) photoProperty = false;
    }
    if (!continuation && card) {
      const prefix = (line + fragment).slice(0, 1024);
      const property = /^(?:[^:;.\s]+\.)?([^:;.\s]+)[:;]/.exec(prefix);
      if (property?.[1].toLowerCase() === 'photo' && !photoProperty) {
        photoProperty = true; photoChars += line.length; photoStart = card.length;
      }
      if (property && !supportedProperties.has(property[1].toLowerCase())
        && !['begin', 'end'].includes(property[1].toLowerCase())) {
        // Keep the property name for warnings, never its potentially huge binary value.
        line = `${property[0].slice(0, -1)}:`;
        skipLine = true; skipProperty = true;
        return;
      }
    }
    if (photoProperty) {
      photoChars += fragment.length;
      if (photoChars > 2 * 1024 * 1024) {
        card?.splice(photoStart);
        line = 'PHOTO:'; skipLine = true; skipProperty = true;
        return;
      }
    }
    if (!photoProperty && line.length + fragment.length > maxCardChars) {
      if (!card) throw new Error('Invalid vCard file: excessive text outside a contact.');
      cardError = 'This contact contains too much text to preview (maximum 1,048,576 characters, excluding photos).';
      line = ''; skipLine = true; skipProperty = true;
      return;
    }
    line += fragment;
  };
  const finishLine = () => {
    if (/^BEGIN:VCARD$/i.test(line)) {
      if (card) throw new Error('Invalid vCard file: nested contact start.');
      card = ['BEGIN:VCARD']; cardChars = 0; cardError = ''; photoChars = 0;
    } else if (/^END:VCARD$/i.test(line)) {
      if (!card) throw new Error('Invalid vCard file: contact end without a start.');
      if (entries.length >= maxVcardContacts) throw new Error('Import is limited to 1000 contacts per file. Export your address book in smaller batches.');
      const index = entries.length;
      const entry: VcardEntry = cardError ? { index, name: `Contact ${index + 1}`, error: cardError }
        : mapEntry([...card, 'END:VCARD'].join('\r\n'), index);
      card = null; cardChars = 0;
      line = ''; continuation = undefined; skipLine = false;
      return (async () => {
        const imported = entry.parsed ?? entry.draft;
        if (imported?.contact.photo && preparePhoto) {
          try { imported.contact.photo = await preparePhoto(imported.contact.photo); }
          catch (error) {
            delete imported.contact.photo;
            imported.warnings.push(`Photo not imported: ${error instanceof Error ? error.message : 'image processing failed.'}`);
          }
        }
        entries.push(entry);
        onProgress(loaded, entries.length);
      })();
    } else if (card) {
      if (photoProperty) { if (line) card.push(line); }
      else if (cardChars + line.length + 2 > maxCardChars) {
        cardError = 'This contact contains too much text to preview (maximum 1,048,576 characters, excluding photos).';
      } else if (line && !cardError) { card.push(line); cardChars += line.length + 2; }
    } else if (line.trim()) throw new Error('This file contains data other than vCard contacts.');
    line = ''; continuation = undefined; skipLine = false;
  };
  const consume = async (text: string) => {
    if (pendingCR && text.startsWith('\n')) text = text.slice(1);
    if (!text) return;
    pendingCR = false;
    const separators = /\r\n|\r|\n/g;
    let start = 0;
    for (let match = separators.exec(text); match; match = separators.exec(text)) {
      append(text.slice(start, match.index));
      const pending = finishLine();
      if (pending) await pending;
      start = match.index + match[0].length;
      pendingCR = match[0] === '\r' && start === text.length;
    }
    append(text.slice(start));
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      loaded += value.byteLength;
      if (loaded > maxVcardBytes) throw new Error('The file exceeds 1 GB.');
      onProgress(loaded, entries.length);
      await consume(decoder.decode(value, { stream: true }));
    }
    await consume(decoder.decode());
    if (line || skipLine) await finishLine();
    if (card) throw new Error('Incomplete vCard file: missing contact end.');
    if (!entries.length) throw new Error('No contacts found. Select a .vcf file exported from Contacts.');
    return entries;
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}
