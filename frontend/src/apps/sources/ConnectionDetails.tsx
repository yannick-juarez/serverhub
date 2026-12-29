import { HiOutlineArrowPath, HiOutlinePencilSquare, HiOutlinePlay, HiOutlinePause, HiOutlineTrash, HiOutlineXMark, HiOutlineShieldCheck } from 'react-icons/hi2';
import Button from '../../ui/Button';
import Badge from '../../ui/Badge';
import ProviderIcon from './ProviderIcon';
import { getProvider, statusLabels, statusTones, type Activity, type Connection } from './model';

export default function ConnectionDetails({ connection, activity, onClose, onEdit, onCheck, onToggle, onRenew, onDelete }: {
  connection: Connection; activity: Activity[]; onClose: () => void; onEdit: () => void;
  onCheck: () => void; onToggle: () => void; onRenew: () => void; onDelete: () => void;
}) {
  const provider = getProvider(connection.providerId);
  return <aside aria-label="Connection details" className="order-first min-w-0 rounded-xl border border-white/10 bg-zinc-950 lg:sticky lg:top-5 lg:order-none">
    <div className="flex items-center justify-between border-b border-white/10 px-5 py-3">
      <h2 className="text-sm font-semibold">Connection details</h2>
      <Button variant="secondary" size="sm" onClick={onClose} aria-label="Close connection details"><HiOutlineXMark className="h-4 w-4" /></Button>
    </div>
    <div className="space-y-6 p-5">
      <div className="flex items-start gap-3"><ProviderIcon id={provider.id} /><div className="min-w-0"><h3 className="break-words font-semibold">{connection.name}</h3><p className="mt-1 text-xs text-gray-500">{provider.name}</p><Badge className="mt-2" tone={statusTones[connection.status]}>{statusLabels[connection.status]}</Badge></div></div>
      {connection.description && <p className="text-xs leading-relaxed text-gray-400">{connection.description}</p>}
      {connection.status === 'attention' && <div className="space-y-3 rounded-lg border border-amber-400/20 bg-amber-400/5 p-3">
        <p className="text-xs leading-relaxed text-amber-200">{connection.issue}</p>
        <Button variant="secondary" onClick={onRenew}>Simulate renewal</Button>
      </div>}
      <section><h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-gray-500">Configuration</h4>
        <dl className="space-y-3 text-xs">
          <div className="flex justify-between gap-4"><dt className="text-gray-500">Authentication</dt><dd className="text-right">{provider.auth}</dd></div>
          {provider.fields.map((field) => <div key={field.key} className="flex justify-between gap-4"><dt className="shrink-0 text-gray-500">{field.label}</dt><dd className="break-all text-right text-gray-300">{connection.config[field.key]}</dd></div>)}
          {provider.database && <div className="flex justify-between gap-4"><dt className="text-gray-500">SSH tunnel</dt><dd>{connection.ssh ? 'Enabled (demo)' : 'Not used'}</dd></div>}
          {connection.ssh && <><div><dt className="text-gray-500">Bastion</dt><dd className="mt-1 break-all text-gray-300">{connection.sshUser}@{connection.sshHost}:{connection.sshPort}</dd></div><div><dt className="text-gray-500">Demo key reference</dt><dd className="mt-1 break-all text-gray-300">{connection.sshKey}</dd></div></>}
          <div className="flex justify-between gap-4"><dt className="text-gray-500">Last demo check</dt><dd className="text-right">{connection.lastChecked ? new Date(connection.lastChecked).toLocaleString() : 'Not checked'}</dd></div>
        </dl>
      </section>
      <section><h4 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-gray-500"><HiOutlineShieldCheck className="h-4 w-4" />Intended access</h4>
        <div className="flex flex-wrap gap-2">{connection.scopes.map((scope) => <Badge key={scope}>{scope}</Badge>)}</div>
        <p className="mt-3 text-xs leading-relaxed text-gray-500">Ready to be reused by platform apps in a future version. No app consumes this connection yet.</p>
      </section>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={onEdit}><HiOutlinePencilSquare />Edit</Button>
        <Button variant="secondary" onClick={onCheck} disabled={connection.status === 'paused'}><HiOutlineArrowPath />Demo check</Button>
        <Button variant="secondary" onClick={onToggle}>{connection.status === 'paused' ? <HiOutlinePlay /> : <HiOutlinePause />}{connection.status === 'paused' ? 'Resume' : 'Pause'}</Button>
        <Button variant="destructive" onClick={onDelete}><HiOutlineTrash />Remove</Button>
      </div>
      <section className="border-t border-white/10 pt-4"><h4 className="mb-3 text-xs font-semibold text-gray-400">Recent demo activity</h4>
        {activity.length === 0 ? <p className="text-xs text-gray-500">No activity for this connection yet.</p> : <ul className="space-y-3">{activity.slice(0, 4).map((event) => <li key={event.id} className="text-xs">
          <p className={event.tone === 'warning' ? 'text-amber-200' : 'text-gray-300'}>{event.message}</p>
          <time dateTime={event.time} className="mt-1 block text-gray-500">{new Date(event.time).toLocaleString()}</time>
        </li>)}</ul>}
      </section>
    </div>
  </aside>;
}
