import type { ReactNode } from 'react';
import type { Contact, ContactInput } from '../../api/contacts';
import Badge from '../../ui/Badge';
import { UserAvatar, UserRow } from '../../ui/Users';
import { formatPhone } from '../../ui/phone';
import { contactDisplayOverride } from './contact-validation';
import LocationPreview from './LocationPreview';

function safeWebLink(value: string): string | undefined {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function DetailField({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0 space-y-2">
    <dt className="text-xs text-gray-300">{label}</dt>
    <dd className="min-h-8 rounded-md border border-gray-500/10 bg-white/5 px-3 py-2 text-sm text-neutral-200 break-words">{children || <span className="text-neutral-500">—</span>}</dd>
  </div>;
}

export default function ContactDetails({ contact, contacts, onSelectContact, actions, plain = false, showLocationMaps = false }: {
  contact: ContactInput & { id?: string; createdAt?: string; updatedAt?: string };
  contacts: Contact[]; onSelectContact?: (id: string) => void; actions?: ReactNode; plain?: boolean; showLocationMaps?: boolean;
}) {
  const incoming = contact.id ? contacts.flatMap((item) => item.relations.filter((relation) => relation.contactId === contact.id)
    .map((relation) => ({ contact: item, label: `Incoming: ${relation.label}` }))) : [];
  const related = [
    ...contact.relations.flatMap((relation) => {
      const target = contacts.find((item) => item.id === relation.contactId);
      return target ? [{ contact: target, label: relation.label }] : [];
    }), ...incoming,
  ];
  return <section aria-label="Contact details" className={`space-y-5 ${plain ? '' : 'rounded-md border border-white/10 bg-[#050506] p-3 shadow-md shadow-black/30'}`}>
    <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-4">
      <UserAvatar name={contact.name} photo={contact.photo} kind={contact.kind} size="xl" />
      <dl className="min-w-0 space-y-4">
        <div className="flex items-start gap-3">
          <h2 className="min-w-0 flex-1 break-words pt-1 text-[1.375rem] font-semibold leading-8 sm:text-[1.625rem]">{contact.name || 'Unnamed contact'}</h2>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
        {contact.kind === 'company' && <DetailField label="Company name">{contact.name}</DetailField>}
        {contact.kind === 'person' && contactDisplayOverride(contact) && <DetailField label="Display name">{contactDisplayOverride(contact)}</DetailField>}
        {contact.kind === 'person' && <div className="grid gap-4 sm:grid-cols-2">
          <DetailField label="First name">{contact.givenName}</DetailField>
          <DetailField label="Last name">{contact.familyName}</DetailField>
        </div>}
        {!!contact.aliases?.length && <DetailField label="Aliases">
          <ul className="space-y-1">{contact.aliases.map((alias, index) => <li key={index}>{alias}</li>)}</ul>
        </DetailField>}
      </dl>
    </div>
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] items-start gap-4">
      {contact.kind === 'person' && <DetailField label="Company">{contact.company}</DetailField>}
      <DetailField label={contact.kind === 'person' ? 'Job title / occupation' : 'Industry / activity'}>{contact.jobTitle}</DetailField>
    </dl>
    {contact.favorite && <p className="text-xs text-neutral-400">Favorite contact</p>}
    {(['phones', 'emails', 'socials'] as const).map((field) => contact[field].length > 0 &&
      <section key={field} className="space-y-3 border-t border-white/10 pt-4">
        <h3 className="text-sm font-medium">{{ phones: 'Phone numbers', emails: 'Email addresses', socials: 'Social profiles & websites' }[field]}</h3>
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-4">
          {contact[field].map((channel, index) => {
            const href = field === 'phones' ? `tel:${channel.value.replace(/[^\d+]/g, '')}`
              : field === 'emails' ? `mailto:${channel.value}` : safeWebLink(channel.value);
            const value = field === 'phones' ? formatPhone(channel.value) : channel.value;
            return <DetailField key={index} label={channel.label || { phones: 'Phone', emails: 'Email address', socials: 'Profile URL' }[field]}>
              {href ? <a className="break-all underline-offset-4 hover:underline" href={href}
                target={field === 'socials' ? '_blank' : undefined} rel={field === 'socials' ? 'noreferrer' : undefined}>
                {value}
              </a> : value}
            </DetailField>;
          })}
        </dl>
      </section>)}
    {contact.birthday && <section className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-t border-white/10 pt-4">
      <h3 className="text-sm font-medium">Date of birth</h3>
      <time className="text-sm text-neutral-200" dateTime={contact.birthday}>{new Date(`${contact.birthday}T12:00:00`).toLocaleDateString('en-GB')}</time>
    </section>}
    {contact.addresses.length > 0 && <section className="space-y-3 border-t border-white/10 pt-4">
      <h3 className="text-sm font-medium">Locations</h3>
      {showLocationMaps && <p className="text-xs text-gray-500">Map tiles are provided by OpenStreetMap.</p>}
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-4">
        {contact.addresses.map((address, index) => <DetailField key={index} label={address.label || 'Location'}>
          <address className="whitespace-pre-line not-italic">{[address.name, address.street,
            [address.postalCode, address.city].filter(Boolean).join(' '), address.region, address.country].filter(Boolean).join('\n')}</address>
          {address.description && <p className="mt-2 whitespace-pre-wrap text-xs text-gray-400">{address.description}</p>}
          {showLocationMaps && <LocationPreview key={`${address.coordinates?.lat}:${address.coordinates?.lng}`} address={address} />}
        </DetailField>
        )}
      </dl>
    </section>}
    {related.length > 0 && <section className="space-y-1 border-t border-white/10 pt-4">
      <h3 className="mb-2 text-sm font-medium">Relationships</h3>
      {related.map(({ contact: target, label }, index) => onSelectContact
        ? <UserRow key={index} kind={target.kind} name={target.name} photo={target.photo} subtitle={label} onClick={() => onSelectContact(target.id)} />
        : <p key={index} className="text-sm text-neutral-300">{target.name} <span className="text-xs text-neutral-500">{label}</span></p>)}
    </section>}
    {contact.tags.length > 0 && <section className="space-y-2 border-t border-white/10 pt-4">
      <h3 className="text-sm font-medium">Tags</h3>
      <div className="flex flex-wrap gap-2">{contact.tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}</div>
    </section>}
    {contact.notes && <section className="space-y-2 border-t border-white/10 pt-4"><h3 className="text-sm font-medium">Notes</h3>
      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-300">{contact.notes}</p>
    </section>}
    {contact.createdAt && contact.updatedAt && <p className="border-t border-white/10 pt-4 text-xs text-neutral-500">
      Created {new Date(contact.createdAt).toLocaleDateString('en-GB')} / Updated {new Date(contact.updatedAt).toLocaleDateString('en-GB')}
    </p>}
  </section>;
}
