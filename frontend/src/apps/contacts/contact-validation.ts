import type { ContactAddress, ContactInput } from '../../api/contacts';

export function locationQuery(address: ContactAddress): string {
  return [address.type === 'area' ? address.name : '', address.street, address.postalCode,
    address.city, address.region, address.country].map((part) => part?.trim()).filter(Boolean).join(', ');
}

export const emptyContact = (): ContactInput => ({
  kind: 'person', name: '', givenName: '', familyName: '', jobTitle: '', company: '', birthday: '',
  aliases: [],
  emails: [], phones: [], socials: [], addresses: [], relations: [], tags: [], notes: '', favorite: false,
});

export function contactDisplayOverride(contact: ContactInput): string {
  if (contact.displayName !== undefined) return contact.displayName;
  const fallback = [contact.givenName.trim(), contact.familyName.trim()].filter(Boolean).join(' ') || contact.company.trim();
  return contact.name.trim() === fallback ? '' : contact.name.trim();
}

export function contactDisplayName(contact: ContactInput): string {
  return contact.name.trim()
    || [contact.givenName.trim(), contact.familyName.trim()].filter(Boolean).join(' ')
    || contact.company.trim();
}

export function contactValidationError(contact: ContactInput): string {
  if (!contact.name.trim()) return 'A display name is required.';
  if (contact.displayName !== undefined && contact.displayName.length > 200) return 'The display name exceeds 200 characters.';
  if ((contact.aliases?.length ?? 0) > 50 || contact.aliases?.some((alias) => !alias.trim() || alias.length > 200)) {
    return 'Enter non-empty aliases of up to 200 characters (maximum 50).';
  }
  for (const field of ['name', 'givenName', 'familyName', 'jobTitle', 'company', 'notes'] as const) {
    const max = field === 'notes' ? 20000 : 200;
    if (contact[field].length > max) return `The ${field} field exceeds ${max} characters.`;
  }
  if (contact.birthday && (!/^\d{4}-\d{2}-\d{2}$/.test(contact.birthday)
    || !Number.isFinite(Date.parse(contact.birthday)) || new Date(contact.birthday).toISOString().slice(0, 10) !== contact.birthday
    || contact.birthday < '1800-01-01' || contact.birthday > new Date().toISOString().slice(0, 10))) return 'Invalid date of birth.';
  for (const field of ['emails', 'phones', 'socials'] as const) {
    if (contact[field].length > 50) return `Too many ${field} (maximum 50).`;
    for (const item of contact[field]) {
      if (item.label.length > 100 || !item.value.trim() || item.value.length > 500) return `Invalid ${field} label or value length.`;
      if (field === 'emails' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.value)) return 'Invalid email address.';
      if (field === 'phones' && (!/^\+?[\d\s().-]+$/.test(item.value)
        || item.value.replace(/\D/g, '').length < 6 || item.value.replace(/\D/g, '').length > 15)) return 'Invalid phone number.';
      if (field === 'socials') {
        let url: URL;
        try { url = new URL(item.value); } catch { return 'Invalid profile URL.'; }
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return 'An HTTP(S) profile URL without credentials is required.';
      }
    }
  }
  if (contact.addresses.length > 50 || contact.addresses.some((item) => item.label.length > 100 || item.street.length > 500
    || item.city.length > 200 || item.country.length > 200 || item.postalCode.length > 40
    || (item.type !== undefined && item.type !== 'address' && item.type !== 'area')
    || (item.name?.length ?? 0) > 200 || (item.region?.length ?? 0) > 200 || (item.description?.length ?? 0) > 2000
    || (item.coordinates !== undefined && (!Number.isFinite(item.coordinates.lat) || Math.abs(item.coordinates.lat) > 90
      || !Number.isFinite(item.coordinates.lng) || Math.abs(item.coordinates.lng) > 180))
    || ![item.street, item.city, item.postalCode, item.country, item.region, item.type === 'area' ? item.name : '']
      .some((value) => value?.trim()))) return 'Invalid location or too many locations (maximum 50).';
  if (contact.tags.length > 50 || contact.tags.some((tag) => !tag.trim() || tag.length > 50)) return 'Too many tags or a tag is too long.';
  if (contact.relations.length > 50 || contact.relations.some((item) => !item.contactId || !item.label.trim() || item.label.length > 100)) return 'Invalid relationship.';
  return '';
}
