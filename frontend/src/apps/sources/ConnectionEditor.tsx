import { useState, type ReactNode } from 'react';
import { HiOutlineArrowLeft, HiOutlineCheck, HiOutlineLockClosed } from 'react-icons/hi2';
import Modal from '../../ui/Modal';
import Button from '../../ui/Button';
import ProviderIcon from './ProviderIcon';
import { getProvider, validateConnection, type Connection } from './model';

const inputClass = 'w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-gray-600 focus:outline-none focus:ring-2 focus:ring-white';
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block space-y-1.5 text-xs text-gray-300"><span>{label}</span>{children}</label>;
}

export default function ConnectionEditor({ initial, onClose, onSave }: {
  initial: Connection; onClose: () => void; onSave: (connection: Connection) => void;
}) {
  const [draft, setDraft] = useState<Connection>(() => ({ ...initial, config: { ...initial.config }, scopes: [...initial.scopes] }));
  const [step, setStep] = useState(0);
  const [error, setError] = useState('');
  const provider = getProvider(draft.providerId);
  const patch = (values: Partial<Connection>) => { setDraft((previous) => ({ ...previous, ...values })); setError(''); };
  const submit = () => {
    const problem = validateConnection(step === 0 ? { ...draft, scopes: [provider.capabilities[0]] } : draft);
    if (problem) { setError(problem); return; }
    if (step < 2) { setStep(step + 1); return; }
    onSave({
      ...draft, name: draft.name.trim(), description: draft.description.trim(),
      config: Object.fromEntries(Object.entries(draft.config).map(([key, value]) => [key, value.trim()])),
      sshHost: draft.sshHost.trim(), sshUser: draft.sshUser.trim(), sshKey: draft.sshKey.trim(),
    });
  };
  return <Modal open title={initial.id ? 'Edit demo connection' : 'New demo connection'} size="md" onClose={onClose}>
    <div className="flex items-center gap-3"><ProviderIcon id={provider.id} small /><div><p className="text-sm font-semibold">{provider.name}</p><p className="text-xs text-gray-400">{provider.auth} · Demo only</p></div></div>
    <ol aria-label="Configuration steps" className="grid grid-cols-3 gap-2">
      {['Configuration', 'Access', 'Review'].map((label, index) => <li key={label} aria-current={index === step ? 'step' : undefined}
        className={`rounded-lg border px-3 py-2 text-xs ${index === step ? 'border-white/40 bg-white/10 text-white' : 'border-white/10 text-gray-500'}`}>{index + 1}. {label}</li>)}
    </ol>
    <p className="rounded-lg border border-amber-400/20 bg-amber-400/5 p-3 text-xs leading-relaxed text-amber-200">
      Use fictional values only. No credentials are collected, no authorization is requested and no service is contacted.
    </p>
    <form onSubmit={(event) => { event.preventDefault(); submit(); }} className="space-y-5">
      {step === 0 && <div className="space-y-4">
        <Field label="Connection name"><input autoFocus className={inputClass} required maxLength={100} value={draft.name} placeholder={`My ${provider.name} connection`} onChange={(event) => patch({ name: event.target.value })} /></Field>
        <Field label="Description (optional)"><textarea className={inputClass} rows={2} maxLength={500} value={draft.description} placeholder="What will this connection be used for?" onChange={(event) => patch({ description: event.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">{provider.fields.map((field) => <Field key={field.key} label={field.label}>
          <input className={inputClass} required type={field.type ?? 'text'} min={field.type === 'number' ? 1 : undefined} max={field.type === 'number' ? 65535 : undefined} step={field.type === 'number' ? 1 : undefined}
            value={draft.config[field.key]} placeholder={field.placeholder}
            onChange={(event) => patch({ config: { ...draft.config, [field.key]: event.target.value } })} />
        </Field>)}</div>
        {provider.database && <div className="space-y-4 rounded-xl border border-white/10 p-4">
          <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="accent-white" checked={draft.ssh} onChange={(event) => patch({ ssh: event.target.checked })} />Use an SSH tunnel</label>
          <p className="text-xs text-gray-500">Model a database behind a bastion host. TLS and real credential handling will be configured in the production version.</p>
          {draft.ssh && <div className="grid gap-4 sm:grid-cols-2">
            <Field label="SSH host"><input className={inputClass} required value={draft.sshHost} placeholder="bastion.example.test" onChange={(event) => patch({ sshHost: event.target.value })} /></Field>
            <Field label="SSH port"><input className={inputClass} required type="number" min={1} max={65535} step={1} value={draft.sshPort} onChange={(event) => patch({ sshPort: event.target.value })} /></Field>
            <Field label="SSH username"><input className={inputClass} required value={draft.sshUser} placeholder="tunnel" onChange={(event) => patch({ sshUser: event.target.value })} /></Field>
            <Field label="Demo key reference (not a private key)"><input className={inputClass} required value={draft.sshKey} placeholder="demo-bastion-key" onChange={(event) => patch({ sshKey: event.target.value })} /></Field>
          </div>}
        </div>}
      </div>}
      {step === 1 && <fieldset className="space-y-3"><legend className="mb-2 text-sm font-semibold">Capabilities available to the platform</legend>
        <p className="text-xs text-gray-400">Choose the intended access. These are UI examples, not actual provider permissions.</p>
        {provider.capabilities.map((scope) => <label key={scope} className="flex cursor-pointer items-center gap-3 rounded-lg border border-white/10 bg-white/[0.02] p-3 text-sm">
          <input type="checkbox" className="accent-white" checked={draft.scopes.includes(scope)}
            onChange={(event) => patch({ scopes: event.target.checked ? [...draft.scopes, scope] : draft.scopes.filter((item) => item !== scope) })} />{scope}
        </label>)}
        <div className="flex items-start gap-2 pt-2 text-xs text-gray-500"><HiOutlineLockClosed className="h-4 w-4 shrink-0" />Real credentials, OAuth scopes and access policies will be implemented with the backend.</div>
      </fieldset>}
      {step === 2 && <div className="space-y-4 rounded-xl border border-white/10 bg-white/[0.02] p-4">
        <h3 className="text-base font-semibold">{draft.name}</h3>
        {draft.description && <p className="text-sm text-gray-400">{draft.description}</p>}
        <dl className="grid gap-3 text-xs sm:grid-cols-2">{provider.fields.map((field) => <div key={field.key}><dt className="text-gray-500">{field.label}</dt><dd className="mt-1 break-all text-gray-200">{draft.config[field.key]}</dd></div>)}
          {provider.database && <div><dt className="text-gray-500">SSH tunnel</dt><dd className="mt-1">{draft.ssh ? `${draft.sshUser}@${draft.sshHost}:${draft.sshPort}` : 'Not used'}</dd></div>}
        </dl>
        <div className="flex flex-wrap gap-2">{draft.scopes.map((scope) => <span key={scope} className="rounded-md bg-white/10 px-2 py-1 text-xs text-gray-200">{scope}</span>)}</div>
        <p className="text-xs text-gray-500">The connection will be added to this demo session. Reloading the page restores the sample data.</p>
      </div>}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      <div className="flex flex-wrap justify-between gap-2 border-t border-white/10 pt-4">
        <Button variant="secondary" onClick={step === 0 ? onClose : () => { setStep(step - 1); setError(''); }}>{step === 0 ? 'Cancel' : <><HiOutlineArrowLeft />Back</>}</Button>
        <Button type="submit">{step === 2 ? <><HiOutlineCheck />{initial.id ? 'Save demo changes' : 'Create demo connection'}</> : 'Continue'}</Button>
      </div>
    </form>
  </Modal>;
}
