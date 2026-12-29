import { useState } from 'react';
import type { ContactInput } from '../../api/contacts';
import { fieldLabels, isMergeFieldVisible, listFields, scalarFields, setMergeResultValue, type MergeChoices } from './merge';
import { UserAvatar } from '../../ui/Users';
import { contactDisplayOverride } from './contact-validation';
import ScrollArea from '../../ui/ScrollArea';
import ContactMergeResult from './ContactMergeResult';
import Checkbox from '../../ui/Checkbox';

const scalarText = (contact: ContactInput, field: typeof scalarFields[number]) =>
  field === 'displayName' ? contactDisplayOverride(contact) : contact[field];
const scalarValue = (contact: ContactInput, field: typeof scalarFields[number]) =>
  field === 'photo' ? contact.photo ? <UserAvatar name={contact.name} photo={contact.photo} /> : '-' : scalarText(contact, field) || '-';

function listText(contact: ContactInput, field: typeof listFields[number]): string {
  if (field === 'tags' || field === 'aliases') return (contact[field] ?? []).join(', ');
  if (field === 'addresses') return contact.addresses.map((item) =>
    [item.label, item.name, item.street, item.postalCode, item.city, item.region, item.country, item.description].filter(Boolean).join(', ')).join('\n');
  return contact[field].map((item) => [item.label, item.value].filter(Boolean).join(' : ')).join('\n');
}
export default function ContactMerge({ existing, incoming, result, choices, onChange, incomingLabel = 'Imported' }: {
  existing: ContactInput; incoming: ContactInput; result: ContactInput; choices: MergeChoices; onChange: (choices: MergeChoices) => void;
  incomingLabel?: string;
}) {
  const [showEmpty, setShowEmpty] = useState(false);
  const visible = (field: typeof scalarFields[number] | typeof listFields[number]) =>
    isMergeFieldVisible(field, existing, incoming, result, showEmpty);
  const sourceClass = 'w-full rounded p-1 text-left whitespace-pre-wrap break-words transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300';
  return <div className="space-y-4">
    <p className="text-xs text-gray-400">Click an Existing or {incomingLabel} value to replace the result field, or edit the result directly. Lists are combined by default. Reset restores the default merge. Later comparisons include previous edits.</p>
    <Checkbox label="Show empty fields" checked={showEmpty} onChange={(event) => setShowEmpty(event.target.checked)} />
    <ScrollArea inertia={false} label="Merge comparison table" className="w-full">
      <table className="w-full min-w-[520px] table-fixed text-left text-xs">
        <colgroup><col className="w-[16%]" /><col className="w-[25%]" /><col className="w-[25%]" /><col className="w-[34%]" /></colgroup>
        <caption className="sr-only">Comparison of {existing.name} with {incoming.name}</caption>
        <thead className="text-gray-400"><tr>{['Field', 'Existing', incomingLabel, 'Result'].map((title) => <th key={title} className="p-2">{title}</th>)}</tr></thead>
        <tbody>
          {scalarFields.filter(visible).map((field) => <tr key={field} className="border-t border-white/10">
            <th scope="row" className="p-2 align-top text-gray-300">{fieldLabels[field]}</th>
            {([{ label: 'Existing', contact: existing }, { label: incomingLabel, contact: incoming }]).map((source) =>
              <td key={source.label} className={`p-2 align-top ${source.label === incomingLabel ? 'text-amber-200' : ''}`}>
                <button type="button" className={sourceClass} aria-label={`Use ${source.label} ${fieldLabels[field]}`}
                  onClick={() => onChange(setMergeResultValue(choices, field, scalarText(source.contact, field), result.kind))}>
                  {scalarValue(source.contact, field)}
                </button>
              </td>)}
            <td className="p-2 align-top"><ContactMergeResult field={field} result={result} choices={choices} onChange={onChange} /></td>
          </tr>)}
          {listFields.filter(visible).map((field) => <tr key={field} className="border-t border-white/10">
            <th scope="row" className="p-2 align-top text-gray-300">{fieldLabels[field]}</th>
            {([{ label: 'Existing', contact: existing }, { label: incomingLabel, contact: incoming }]).map((source) =>
              <td key={source.label} className={`p-2 align-top ${source.label === incomingLabel ? 'text-amber-200' : ''}`}>
                <button type="button" className={sourceClass} aria-label={`Use ${source.label} ${fieldLabels[field]}`}
                  onClick={() => onChange(setMergeResultValue(choices, field, source.contact[field] ?? [], result.kind))}>
                  {listText(source.contact, field) || '-'}
                </button>
              </td>)}
            <td className="p-2 align-top"><ContactMergeResult field={field} result={result} choices={choices} onChange={onChange} /></td>
          </tr>)}
        </tbody>
      </table>
    </ScrollArea>
    {result.kind === 'company' && <p className="text-xs text-amber-300">Company profile: first name, last name and date of birth are empty in the result.</p>}
    <p className="text-xs text-gray-500">{incomingLabel === 'Imported'
      ? "The target's ID, creation date, favorite status and relationships are preserved."
      : "The primary contact's ID, creation date and favorite status are preserved. Relationships are combined without self-links."}</p>
  </div>;
}
