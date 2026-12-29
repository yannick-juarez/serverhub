import { useMemo, useState } from 'react';
import { HiOutlineArrowRight } from 'react-icons/hi2';
import type { Contact, ContactInput } from '../../api/contacts';
import Alert from '../../ui/Alert';
import Button from '../../ui/Button';
import Modal from '../../ui/Modal';
import ScrollArea from '../../ui/ScrollArea';
import ContactDetails from './ContactDetails';
import ContactMerge from './ContactMerge';
import { buildContactMerge, type MergeChoices } from './merge';

export default function ContactBulkMerge({ items, contacts, busy, error, savedContacts, onClose, onConfirm }: {
  items: { key: string; contact: ContactInput }[]; contacts: Contact[]; busy: boolean; error: string; savedContacts: boolean;
  onClose: () => void; onConfirm: (key: string, result: ContactInput) => void;
}) {
  const [target, setTarget] = useState(items[0].key);
  const [choices, setChoices] = useState<Record<string, MergeChoices>>({});
  const [step, setStep] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const plan = useMemo(() => buildContactMerge(items, target, choices), [items, target, choices]);
  const review = plan.reviews[step];
  return <Modal open title={confirming ? `Confirm merge of ${items.length} contacts` : `Merge ${items.length} contacts`}
    size="md" compact busy={busy} onClose={onClose}>
    <fieldset disabled={busy} className="min-w-0 space-y-3">
      {!confirming && <label className="block space-y-2 text-xs text-neutral-400">
        <span>Primary contact</span>
        <select value={target} className="w-full rounded border border-white/10 bg-zinc-900 p-2"
          onChange={(event) => { setTarget(event.target.value); setChoices({}); setStep(0); }}>
          {items.map((item) => <option key={item.key} value={item.key}>{item.contact.name}</option>)}
        </select>
      </label>}
      <ScrollArea inertia={false} label={confirming ? 'Merge result' : 'Merge comparisons'} className="max-h-[60dvh]" contentClassName="pr-3">
        {confirming ? <>
          <p className="mb-4 text-sm text-neutral-300">{savedContacts
            ? `${items.length - 1} other profile(s) will be deleted. Their relationships will be redirected to the primary contact. This cannot be undone.`
            : `${items.length - 1} other draft(s) will be removed from this preview. Nothing is saved until import confirmation.`}</p>
          <ContactDetails contact={plan.result} contacts={contacts} />
        </> : review && <>
          <h2 className="mb-3 text-sm font-medium">Comparison {step + 1} / {plan.reviews.length}: {review.incoming.name} into {review.before.name}</h2>
          <ContactMerge existing={review.before} incoming={review.incoming} result={review.after} incomingLabel="Selected"
            choices={choices[review.key] ?? {}} onChange={(next) => setChoices((previous) => ({ ...previous, [review.key]: next }))} />
        </>}
      </ScrollArea>
    </fieldset>
    {(error || plan.error) && <Alert tone="danger" title={error || plan.error} />}
    <div className="flex flex-wrap justify-end gap-2">
      <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
      {(confirming || step > 0) && <Button variant="secondary" disabled={busy} onClick={() => {
        if (confirming) setConfirming(false); else setStep((previous) => previous - 1);
      }}>Back</Button>}
      <Button loading={busy} disabled={confirming && !!plan.error} onClick={() => {
        if (confirming) onConfirm(target, plan.result);
        else if (step + 1 < plan.reviews.length) setStep((previous) => previous + 1);
        else setConfirming(true);
      }}>
        {confirming ? `Merge ${items.length} contacts` : step + 1 < plan.reviews.length ? 'Next comparison' : 'Review result'}
        {!confirming && step + 1 < plan.reviews.length && <HiOutlineArrowRight aria-hidden="true" className="h-4 w-4" />}
      </Button>
    </div>
  </Modal>;
}
