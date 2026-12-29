import { useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { HiOutlineCamera, HiOutlineTrash } from 'react-icons/hi2';
import type { Contact, ContactBook, ContactInput, ContactChannel, ContactAddress } from '../../api/contacts';
import Input from '../../components/Input';
import AddressField from '../../ui/AddressField';
import DateField from '../../ui/DateField';
import PhoneField from '../../ui/PhoneField';
import Button from '../../ui/Button';
import Checkbox from '../../ui/Checkbox';
import SegmentedControl from '../../ui/SegmentedControl';
import Alert from '../../ui/Alert';
import ScrollArea from '../../ui/ScrollArea';
import ShortcutKey from '../../ui/ShortcutKey';
import { UserAvatar } from '../../ui/Users';
import { UserAvatarShapeContext } from '../../ui/userAvatarContext';
import { contactDisplayName, contactDisplayOverride, contactValidationError, emptyContact } from './contact-validation';
import { makeContactAvatarFromBlob } from './photo';
import { isPlainContactShortcut } from './useContactShortcut';

function Field({ label, value, onChange, required = false, type = 'text', autoFocus = false }: {
  label: string; value: string; onChange: (value: string) => void; required?: boolean; type?: 'text' | 'email' | 'url'; autoFocus?: boolean;
}) {
  const id = useId();
  return <div className="space-y-2"><label htmlFor={id} className="block text-xs text-gray-300">{label}</label>
    <Input id={id} value={value} onChange={(event) => onChange(event.target.value)} required={required} autoFocus={autoFocus} type={type} maxLength={type === 'text' ? 200 : 500} /></div>;
}
function Section({ title, onAdd, children }: { title: string; onAdd?: () => void; children: ReactNode }) {
  return <section className="space-y-3 border-t border-white/10 pt-4">
    <div className="flex min-h-8 items-center justify-between gap-2"><h3 className="text-sm font-medium">{title}</h3>
      {onAdd && <Button size="sm" variant="secondary" onClick={onAdd}>Add</Button>}</div>{children}
  </section>;
}
export default function ContactEditor({ contact, contacts, books = [], defaultBookId, saving, error, onSave, onCancel, onDelete, hideTitle = false }: {
  contact?: ContactInput & { id?: string }; contacts: Contact[]; books?: ContactBook[]; defaultBookId?: string; saving: boolean; error: string;
  onSave: (input: ContactInput) => void; onCancel: () => void; onDelete?: () => void; hideTitle?: boolean;
}) {
  const avatarShape = useContext(UserAvatarShapeContext);
  const [draft, setDraft] = useState<ContactInput>(() => contact
    ? { ...contact, name: contact.kind === 'person' ? contactDisplayOverride(contact) : contact.name }
    : { ...emptyContact(), ...(defaultBookId ? { bookId: defaultBookId } : {}) });
  const bookFieldId = useId();
  const [validationError, setValidationError] = useState('');
  const [tagsText, setTagsText] = useState(contact?.tags.join(', ') ?? '');
  const [dirty, setDirty] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const [showBirthday, setShowBirthday] = useState(!!contact?.birthday);
  const [showDisplayName, setShowDisplayName] = useState(!!contact && !!contactDisplayOverride(contact));
  const [showAliases, setShowAliases] = useState(!!contact?.aliases?.length);
  const photoRequest = useRef(0);
  const formRef = useRef<HTMLFormElement>(null);
  const notesId = useId();
  const photoId = useId();
  useEffect(() => () => { photoRequest.current++; }, []);
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const scope = form.closest('[role="dialog"]') ?? form;
    const cancel = () => {
      if (!saving) { if (dirty) setConfirmCancel(true); else onCancel(); }
    };
    const handleReturn = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !(event.target instanceof Node)) return;
      const dialog = document.querySelector('[role="dialog"], [role="alertdialog"]');
      if (dialog && !dialog.contains(form)) return;
      const inside = scope.contains(event.target);
      if ((contact && isPlainContactShortcut(event, ['arrowleft']))
        || (event.key === 'Escape' && !inside)) {
        event.preventDefault(); event.stopPropagation();
        cancel();
      }
    };
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !(event.target instanceof Node) || !scope.contains(event.target)) return;
      const target = event.target instanceof Element ? event.target : null;
      const plainEnter = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
        && !target?.closest('textarea, select, button, a, [contenteditable]:not([contenteditable="false"]), input[type="file"], input[type="date"], input[type="search"], input[type="checkbox"]');
      if (event.key === 'Enter' && ((event.ctrlKey || event.metaKey) || plainEnter)) {
        event.preventDefault();
        if (!saving && !processingPhoto && !event.repeat) form.requestSubmit();
      } else if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation();
        cancel();
      }
    };
    document.addEventListener('keydown', handleReturn, true);
    document.addEventListener('keydown', handleShortcut);
    return () => {
      document.removeEventListener('keydown', handleReturn, true);
      document.removeEventListener('keydown', handleShortcut);
    };
  }, [contact, dirty, saving, processingPhoto, onCancel]);
  const update = <K extends keyof ContactInput>(key: K, value: ContactInput[K]) => {
    setDraft((previous) => ({ ...previous, [key]: value })); setDirty(true);
  };
  const updateChannel = (field: 'emails' | 'phones' | 'socials', index: number, patch: Partial<ContactChannel>) => {
    update(field, draft[field].map((channel, item) => item === index ? { ...channel, ...patch } : channel));
  };
  const updateLocation = (index: number, patch: Partial<ContactAddress>) => {
    update('addresses', draft.addresses.map((item, i) => i === index ? { ...item, ...patch } : item));
  };
  const remove = <K extends 'emails' | 'phones' | 'socials' | 'addresses' | 'relations'>(field: K, index: number) => {
    update(field, draft[field].filter((_, item) => item !== index) as ContactInput[K]);
  };
  const choosePhoto = async (file: File) => {
    const request = ++photoRequest.current;
    setPhotoError(''); setProcessingPhoto(true);
    try {
      const photo = await makeContactAvatarFromBlob(file);
      if (request === photoRequest.current) update('photo', photo);
    } catch (reason) {
      if (request === photoRequest.current) setPhotoError(reason instanceof Error ? reason.message : 'The photo could not be processed.');
    } finally {
      if (request === photoRequest.current) setProcessingPhoto(false);
    }
  };
  return <form ref={formRef} onInvalidCapture={(event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement) || target !== event.currentTarget.querySelector('input:invalid, select:invalid, textarea:invalid')) return;
    const container = target.closest<HTMLElement>('.ui-scroll-area');
    if (!container) return;
    const box = target.getBoundingClientRect();
    const view = container.getBoundingClientRect();
    if (box.top < view.top || box.bottom > view.bottom) container.scrollTop += box.top - view.top - 16;
  }} onSubmit={(event) => {
    event.preventDefault();
    if (saving || processingPhoto) return;
    const name = contactDisplayName(draft);
    const resolved = { ...draft, name, displayName: draft.kind === 'person' ? draft.name.trim() : '',
      aliases: [...new Set((draft.aliases ?? []).map((alias) => alias.trim()))] };
    const message = name ? contactValidationError(resolved) : 'Enter a display name, first name, last name or company.';
    setValidationError(message);
    if (message) {
      const container = event.currentTarget.querySelector<HTMLElement>('[aria-label="Contact form fields"]');
      if (container) container.scrollTop = 0;
    }
    if (!message) { setConfirmCancel(false); onSave(resolved); }
  }} className="flex h-full min-h-0 flex-col overflow-hidden rounded-md border border-white/10 bg-[#050506] p-3 shadow-md shadow-black/30">
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
      {!hideTitle && <h2 className="text-lg font-semibold">{contact ? 'Edit contact' : 'New contact'}</h2>}
      <SegmentedControl label="Profile type" hideLabel value={draft.kind} options={[{ value: 'person', label: 'Person', disabled: saving }, { value: 'company', label: 'Company', disabled: saving }]}
        onChange={(kind) => { setDraft((previous) => ({ ...previous, kind, birthday: kind === 'company' ? '' : previous.birthday, givenName: kind === 'company' ? '' : previous.givenName, familyName: kind === 'company' ? '' : previous.familyName, company: kind === 'company' ? '' : previous.company })); setDirty(true); }} />
    </header>
    <ScrollArea inertia={false} label="Contact form fields" className="flex-1" contentClassName="space-y-4 py-4 pr-4">
    {(validationError || error) && <Alert tone="danger" title={validationError || error} />}
    <fieldset disabled={saving} className="space-y-5 disabled:opacity-70">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-4">
        <div className="group relative">
          <UserAvatar name={contactDisplayName(draft)} photo={draft.photo} kind={draft.kind} size="xl" />
          <div className={`absolute inset-0 flex items-center justify-center gap-2 ${avatarShape === 'round' ? 'rounded-full' : 'rounded'} bg-black/60 transition-opacity ${
            processingPhoto ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'}`}>
            {processingPhoto ? <span role="status" className="text-xs font-semibold text-gray-200">Processing...</span> : <>
              <input id={photoId} type="file" accept="image/jpeg,image/png,image/webp"
                className="peer sr-only" aria-label={draft.photo ? 'Change contact photo' : 'Add contact photo'} aria-describedby={`${photoId}-help`}
                onChange={(event) => {
                  const file = event.target.files?.[0]; event.target.value = '';
                  if (file) void choosePhoto(file);
                }} />
              <label htmlFor={photoId} title={draft.photo ? 'Change photo' : 'Add photo'}
                className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-white/20 bg-black/70 text-white hover:bg-white/20 peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-300">
                <HiOutlineCamera aria-hidden="true" className="h-4 w-4" />
              </label>
              {draft.photo && <button type="button" title="Remove photo" aria-label="Remove contact photo"
                onClick={() => { setPhotoError(''); update('photo', ''); }}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/20 bg-black/70 text-red-300 hover:bg-red-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300">
                <HiOutlineTrash aria-hidden="true" className="h-4 w-4" />
              </button>}
            </>}
          </div>
          <span id={`${photoId}-help`} className="sr-only">JPEG, PNG or WebP, up to 20 MB.</span>
        </div>
        <div className="min-w-0 space-y-4">
          <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium">Names</h3>
            <div className="flex flex-wrap gap-2">
              {draft.kind === 'person' && !showDisplayName && <Button size="sm" variant="secondary" onClick={() => setShowDisplayName(true)}>Add display name</Button>}
              {!showAliases && <Button size="sm" variant="secondary" onClick={() => { setShowAliases(true); update('aliases', ['']); }}>Add alias</Button>}
            </div>
          </div>
          {draft.kind === 'company' && <Field label="Company name *" value={draft.name} onChange={(value) => update('name', value)} required autoFocus />}
          {draft.kind === 'person' && showDisplayName && <div className="space-y-2">
            <Field label="Display name" value={draft.name} onChange={(value) => update('name', value)} />
            <Button size="sm" variant="secondary" onClick={() => { setShowDisplayName(false); update('name', ''); }}>Remove display name</Button>
          </div>}
          {draft.kind === 'person' && <div className="grid gap-4 sm:grid-cols-2">
            <Field label="First name" value={draft.givenName} onChange={(value) => update('givenName', value)} autoFocus />
            <Field label="Last name" value={draft.familyName} onChange={(value) => update('familyName', value)} />
          </div>}
          {showAliases && <div className="space-y-3">
            {(draft.aliases ?? []).map((alias, index) => <div key={index} className="space-y-2">
              <Field label={`Alias ${index + 1}`} value={alias} onChange={(value) => update('aliases', (draft.aliases ?? []).map((item, i) => i === index ? value : item))} required />
              <Button size="sm" variant="secondary" onClick={() => {
                const aliases = (draft.aliases ?? []).filter((_, i) => i !== index);
                update('aliases', aliases); if (!aliases.length) setShowAliases(false);
              }}>Remove alias</Button>
            </div>)}
            <Button size="sm" variant="secondary" disabled={(draft.aliases?.length ?? 0) >= 50} onClick={() => update('aliases', [...draft.aliases ?? [], ''])}>Add alias</Button>
          </div>}
        </div>
      </div>
      {photoError && <Alert tone="danger" title="Photo could not be added">{photoError}</Alert>}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] items-start gap-4">
        {draft.kind === 'person' && <Field label="Company" value={draft.company} onChange={(value) => update('company', value)} />}
        <Field label={draft.kind === 'person' ? 'Job title / occupation' : 'Industry / activity'} value={draft.jobTitle} onChange={(value) => update('jobTitle', value)} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Checkbox label="Favorite contact" checked={draft.favorite} onChange={(event) => update('favorite', event.target.checked)} />
        {books.length > 1 && <label htmlFor={bookFieldId} className="flex items-center gap-2 text-xs text-gray-300">Address book
          <select id={bookFieldId} value={draft.bookId ?? ''} onChange={(event) => update('bookId', event.target.value)}
            className="rounded-lg border border-white/10 bg-zinc-900 px-2 py-1.5 text-sm text-white">
            {books.map((book) => <option key={book.id} value={book.id}>{book.name}</option>)}
          </select>
        </label>}
      </div>
      {(['phones', 'emails', 'socials'] as const).map((field) => <Section key={field} title={{ emails: 'Email addresses', phones: 'Phone numbers', socials: 'Social profiles & websites' }[field]}
        onAdd={() => update(field, [...draft[field], { label: '', value: '' }])}>
        {draft[field].map((channel, index) => {
          const labelField = <Field label="Label (work, personal...)" value={channel.label} onChange={(label) => updateChannel(field, index, { label })} />;
          return <div key={index} className="space-y-3 rounded-lg border border-white/10 p-3">
          <div className="grid items-start gap-3 sm:grid-cols-2">
            {field === 'phones' ? <><PhoneField value={channel.value} onChange={(value) => updateChannel(field, index, { value })} />{labelField}</> : <>
              {labelField}
              <Field label={field === 'emails' ? 'Email address *' : 'Profile URL *'} type={field === 'emails' ? 'email' : 'url'} required
                value={channel.value} onChange={(value) => updateChannel(field, index, { value })} /></>}
          </div>
          <Button size="sm" variant="secondary" onClick={() => remove(field, index)}>Remove</Button>
        </div>;
        })}
      </Section>)}
      {draft.kind === 'person' && <Section title="Date of birth" onAdd={showBirthday ? undefined : () => setShowBirthday(true)}>
        {showBirthday && <div className="space-y-3">
          <DateField label="Date" value={draft.birthday} onChange={(value) => update('birthday', value)} />
          <Button size="sm" variant="secondary" onClick={() => { setShowBirthday(false); if (draft.birthday) update('birthday', ''); }}>Remove date of birth</Button>
        </div>}
      </Section>}
      <Section title="Locations" onAdd={() => update('addresses', [...draft.addresses, { label: '', street: '', postalCode: '', city: '', country: '' }])}>
        {draft.addresses.map((address, index) => <div key={index} className="space-y-3 rounded-lg border border-white/10 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Label (work, home, lives here...)" value={address.label} onChange={(label) => updateLocation(index, { label })} />
            <Field label="Location name" value={address.name ?? ''} onChange={(name) => updateLocation(index, { name, ...(address.type === 'area' ? { coordinates: undefined } : {}) })} />
          </div>
          <AddressField value={address}
            onChange={(value) => updateLocation(index, { street: value.street, postalCode: value.postalCode, city: value.city, region: value.region, country: value.country, coordinates: value.coordinates })} />
          <label className="block space-y-2 text-xs text-gray-300"><span>Description</span>
            <textarea value={address.description ?? ''} maxLength={2000} rows={2}
              onChange={(event) => updateLocation(index, { description: event.target.value })}
              className="w-full rounded-md border border-white/10 bg-white/5 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-white/30" />
          </label>
          <Button size="sm" variant="secondary" onClick={() => remove('addresses', index)}>Remove location</Button>
        </div>)}
      </Section>
      <Section title="Relationships" onAdd={() => update('relations', [...draft.relations, { contactId: '', label: '' }])}>
        <p className="text-xs text-gray-500">Directed relationships between profiles: employee of, partner, family... Incoming relationships appear on the linked profile.</p>
        {draft.relations.map((relation, index) => <div key={index} className="space-y-3 rounded-lg border border-white/10 p-3">
          <label className="block space-y-2 text-xs text-gray-300"><span>Linked contact *</span>
            <select required value={relation.contactId} onChange={(event) => update('relations', draft.relations.map((item, i) => i === index ? { ...item, contactId: event.target.value } : item))}
              className="w-full rounded-md border border-white/10 bg-zinc-900 p-2 text-xs text-white">
              <option value="">Select a contact</option>
              {contacts.filter((item) => item.id !== contact?.id && !draft.relations.some((link, i) => i !== index && link.contactId === item.id)).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>
          <Field label="Relationship type *" required value={relation.label} onChange={(label) => update('relations', draft.relations.map((item, i) => i === index ? { ...item, label } : item))} />
          <Button size="sm" variant="secondary" onClick={() => remove('relations', index)}>Remove relationship</Button>
        </div>)}
      </Section>
      <Field label="Tags (comma-separated)" value={tagsText} onChange={(value) => {
        setTagsText(value); update('tags', [...new Set(value.split(',').map((tag) => tag.trim()).filter(Boolean))]);
      }} />
      <div className="space-y-2"><label htmlFor={notesId} className="block text-xs text-gray-300">Notes</label>
        <textarea id={notesId} value={draft.notes} maxLength={20000} onChange={(event) => update('notes', event.target.value)}
          rows={5} className="w-full rounded-md border border-white/10 bg-white/5 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-white/30" /></div>
    </fieldset>
    </ScrollArea>
    {confirmCancel && <Alert tone="warning" title="Discard unsaved changes?" action={
      <Button variant="destructive" size="sm" disabled={saving} onClick={onCancel}>Discard</Button>
    } />}
    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-white/10 pt-4">
      {onDelete && <Button className="mr-auto" variant="destructive" disabled={saving} onClick={onDelete}>Delete</Button>}
      <Button variant="secondary" aria-keyshortcuts={contact ? 'Escape ArrowLeft' : 'Escape'} title={contact ? 'Cancel (Esc / Left arrow)' : 'Cancel (Esc)'} disabled={saving} onClick={() => dirty ? setConfirmCancel(true) : onCancel()}>Cancel <ShortcutKey>{contact ? 'Esc / ←' : 'Esc'}</ShortcutKey></Button>
      <Button type="submit" aria-keyshortcuts="Enter Control+Enter Meta+Enter" title="Save (Enter)" loading={saving} disabled={processingPhoto}>Save <ShortcutKey>Enter</ShortcutKey></Button>
    </div>
  </form>;
}
