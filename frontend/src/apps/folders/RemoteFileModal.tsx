import { useId, useState } from 'react';
import { acquireRemoteFile, type ServerFileEntry } from '../../api/files';
import Modal from '../../ui/Modal';
import Button from '../../ui/Button';
import Alert from '../../ui/Alert';
import Input from '../../components/Input';

export default function RemoteFileModal({ directory, entry, shownPath, canRefresh, onClose, onSaved }: {
  directory: string; entry?: ServerFileEntry;
  /** The path as people read it. */
  shownPath: string;
  /** Only files of Assets are downloaded again by themselves. */
  canRefresh: boolean; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const id = useId();
  const [url, setUrl] = useState(entry?.remote?.url ?? '');
  const [name, setName] = useState('');
  const [periodic, setPeriodic] = useState(entry?.remote?.refreshSeconds != null);
  const [minutes, setMinutes] = useState(String((entry?.remote?.refreshSeconds ?? 3600) / 60));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    const interval = Number(minutes) * 60;
    if (periodic && (!Number.isSafeInteger(interval) || interval < 60 || interval > 31_536_000)) {
      setError('Choose an interval from 1 minute to 365 days.');
      return;
    }
    setBusy(true); setError('');
    try {
      await acquireRemoteFile({ path: entry?.path ?? directory, url: url.trim(), ...(name.trim() ? { name: name.trim() } : {}),
        refreshSeconds: periodic ? interval : null }, !!entry);
      await onSaved();
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Remote download failed.');
    } finally { setBusy(false); }
  };
  return <Modal open title="Remote file" size="sm" busy={busy} onClose={() => { if (!busy) onClose(); }}>
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (!busy) void submit(); }}>
      <p className="break-all text-xs text-neutral-400">{entry ? shownPath : `Save in ${shownPath}`}</p>
      <label htmlFor={`${id}-url`} className="block space-y-2 text-xs text-neutral-300">
        <span>URL</span>
        <Input id={`${id}-url`} type="url" required autoFocus value={url} disabled={busy}
          onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com/file.json" />
      </label>
      {!entry && <label htmlFor={`${id}-name`} className="block space-y-2 text-xs text-neutral-300">
        <span>Filename (optional)</span>
        <Input id={`${id}-name`} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} placeholder="Use the URL filename" />
      </label>}
      {canRefresh && <label htmlFor={`${id}-refresh`} className="block space-y-2 text-xs text-neutral-300">
        <span>Refresh</span>
        <select id={`${id}-refresh`} value={periodic ? 'periodic' : 'once'} disabled={busy}
          onChange={(event) => setPeriodic(event.target.value === 'periodic')}
          className="w-full rounded-md border border-white/15 bg-black p-2">
          <option value="once">Download once</option>
          <option value="periodic">Replace automatically</option>
        </select>
      </label>}
      {periodic && <label htmlFor={`${id}-interval`} className="block space-y-2 text-xs text-neutral-300">
        <span>Every (minutes)</span>
        <Input id={`${id}-interval`} type="number" min="1" max="525600" step="1" required value={minutes} disabled={busy}
          onChange={(event) => setMinutes(event.target.value)} />
      </label>}
      <p className="text-xs text-neutral-400">Downloads immediately. Public HTTP(S) URLs only, maximum 300 MB.
        {periodic && ' Future downloads replace the local copy, including local edits. The server must be running.'}</p>
      {error && <Alert tone="danger" title={error} />}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" loading={busy}>Download{entry ? ' & update' : ''}</Button>
      </div>
    </form>
  </Modal>;
}
