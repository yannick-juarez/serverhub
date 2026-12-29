import type { ContactInput } from '../../api/contacts';
import Button from '../../ui/Button';
import { UserAvatar } from '../../ui/Users';
import { fieldLabels, setMergeResultValue, type ListField, type MergeChoices, type ScalarField } from './merge';

const inputClass = 'w-full min-w-0 rounded border border-white/15 bg-zinc-900 p-1.5 text-xs text-white';

export default function ContactMergeResult({ field, result, choices, onChange }: {
  field: ScalarField | ListField; result: ContactInput; choices: MergeChoices; onChange: (choices: MergeChoices) => void;
}) {
  const label = fieldLabels[field];
  const set = <K extends ScalarField | ListField>(key: K, value: ContactInput[K]) => {
    onChange(setMergeResultValue(choices, key, value, result.kind));
  };
  const reset = () => {
    const overrides = { ...choices.overrides };
    if (field === 'name' && result.kind === 'person' && overrides.displayName === overrides.name) delete overrides.displayName;
    if (field === 'displayName') delete overrides.name;
    delete overrides[field];
    onChange({ ...choices, overrides });
  };
  const edited = choices.overrides && Object.prototype.hasOwnProperty.call(choices.overrides, field);
  let editor;
  if (field === 'kind') {
    editor = <select aria-label={`Result ${label}`} value={result.kind} className={inputClass}
      onChange={(event) => {
        if (event.target.value === 'person' || event.target.value === 'company') set('kind', event.target.value);
      }}><option value="person">Person</option><option value="company">Company</option></select>;
  } else if (field === 'photo') {
    editor = <div className="space-y-1">
      {result.photo ? <UserAvatar name={result.name} photo={result.photo} /> : <span className="text-gray-400">No photo</span>}
      {result.photo && <Button size="sm" variant="secondary" onClick={() => set('photo', '')}>Remove photo</Button>}
    </div>;
  } else if (field === 'emails' || field === 'phones' || field === 'socials') {
    editor = <div className="space-y-2">
      {result[field].map((item, index) => <div key={index} className="space-y-1">
        <input aria-label={`Result ${label} ${index + 1} label`} value={item.label} maxLength={100} className={inputClass}
          onChange={(event) => set(field, result[field].map((entry, i) => i === index ? { ...entry, label: event.target.value } : entry))} />
        <input aria-label={`Result ${label} ${index + 1} value`} value={item.value} maxLength={500} className={inputClass}
          onChange={(event) => set(field, result[field].map((entry, i) => i === index ? { ...entry, value: event.target.value } : entry))} />
        <Button size="sm" variant="secondary" aria-label={`Remove result ${label} ${index + 1}`}
          onClick={() => set(field, result[field].filter((_, i) => i !== index))}>Remove</Button>
      </div>)}
      <Button size="sm" variant="secondary" aria-label={`Add result ${label}`} disabled={result[field].length >= 50}
        onClick={() => set(field, [...result[field], { label: '', value: '' }])}>Add</Button>
    </div>;
  } else if (field === 'addresses') {
    editor = <div className="space-y-2">
      {result.addresses.map((item, index) => <div key={index} className="space-y-1">
        {(['label', 'name', 'street', 'postalCode', 'city', 'region', 'country'] as const).map((part) => <input key={part}
          aria-label={`Result ${label} ${index + 1} ${part}`} placeholder={part} value={item[part] ?? ''} className={inputClass}
          maxLength={{ label: 100, name: 200, street: 500, postalCode: 40, city: 200, region: 200, country: 200 }[part]}
          onChange={(event) => set('addresses', result.addresses.map((entry, i) => i === index ? { ...entry, [part]: event.target.value, ...(part === 'label' ? {} : { coordinates: undefined }) } : entry))} />)}
        <textarea aria-label={`Result ${label} ${index + 1} description`} placeholder="description" value={item.description ?? ''}
          maxLength={2000} rows={2} className={inputClass}
          onChange={(event) => set('addresses', result.addresses.map((entry, i) => i === index ? { ...entry, description: event.target.value } : entry))} />
        <Button size="sm" variant="secondary" aria-label={`Remove result ${label} ${index + 1}`}
          onClick={() => set('addresses', result.addresses.filter((_, i) => i !== index))}>Remove</Button>
      </div>)}
      <Button size="sm" variant="secondary" aria-label={`Add result ${label}`} disabled={result.addresses.length >= 50}
        onClick={() => set('addresses', [...result.addresses, { label: '', street: '', postalCode: '', city: '', country: '' }])}>Add</Button>
    </div>;
  } else if (field === 'tags' || field === 'aliases') {
    editor = <div className="space-y-2">
      {(result[field] ?? []).map((value, index) => <div key={index} className="space-y-1">
        <input aria-label={`Result ${label} ${index + 1}`} value={value} maxLength={field === 'tags' ? 50 : 200} className={inputClass}
          onChange={(event) => set(field, (result[field] ?? []).map((item, i) => i === index ? event.target.value : item))} />
        <Button size="sm" variant="secondary" aria-label={`Remove result ${label} ${index + 1}`}
          onClick={() => set(field, (result[field] ?? []).filter((_, i) => i !== index))}>Remove</Button>
      </div>)}
      <Button size="sm" variant="secondary" aria-label={`Add result ${label}`} disabled={(result[field]?.length ?? 0) >= 50}
        onClick={() => set(field, [...result[field] ?? [], ''])}>Add</Button>
    </div>;
  } else if (field === 'notes') {
    editor = <textarea aria-label={`Result ${label}`} value={result.notes} maxLength={20000} rows={3} className={inputClass}
      onChange={(event) => set('notes', event.target.value)} />;
  } else {
    editor = <input aria-label={`Result ${label}`} type={field === 'birthday' ? 'date' : 'text'}
      value={result[field] ?? ''} maxLength={200} className={inputClass}
      onChange={(event) => set(field, event.target.value)} />;
  }
  return <div className="space-y-1">
    {editor}
    {edited && <Button size="sm" variant="secondary" aria-label={`Reset result ${label}`} onClick={reset}>Reset</Button>}
  </div>;
}
