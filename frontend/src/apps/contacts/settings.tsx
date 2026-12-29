import { useEffect, useState } from 'react';
import { HiOutlineUserGroup } from 'react-icons/hi2';
import { getContactSettings, updateContactSettings, type ContactSettings } from '../../api/contacts';
import { useEnvironments } from '../../core/environments/context';
import type { SettingsSectionDefinition } from '../../core/settings/types';
import Button from '../../ui/Button';
import SegmentedControl from '../../ui/SegmentedControl';
import { UserAvatar } from '../../ui/Users';
import { UserAvatarShapeContext } from '../../ui/userAvatarContext';
import { useToaster } from '../../ui/toaster-context';
import { app } from './app';

function ContactSettingsSection() {
  const toaster = useToaster();
  const { active, isAppEnabled, canSet } = useEnvironments();
  const canManage = canSet('apps');
  const enabled = isAppEnabled('contacts');
  const [settings, setSettings] = useState<ContactSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    setSettings(null); setError('');
    if (!enabled) return;
    let activeRequest = true;
    void getContactSettings()
      .then((result) => { if (activeRequest) setSettings(result); })
      .catch((reason: unknown) => { if (activeRequest) setError(reason instanceof Error ? reason.message : 'Unable to load contact settings.'); });
    return () => { activeRequest = false; };
  }, [active?.id, enabled, reload]);

  const save = async (avatarShape: ContactSettings['avatarShape']) => {
    if (!settings || saving || avatarShape === settings.avatarShape) return;
    setSaving(true); setError('');
    try {
      setSettings(await updateContactSettings({ avatarShape }));
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Unable to save contact settings.';
      setError(message);
      toaster.error('Contact settings not saved', { description: message });
    } finally { setSaving(false); }
  };

  return <div className="space-y-4">
    <div>
      <h2 className="text-lg font-semibold">Contacts</h2>
      <p className="mt-1 text-xs text-gray-400">Choose how contact avatars appear in this environment.</p>
    </div>
    {!enabled ? <p className="text-sm text-gray-400">Contacts is disabled in this environment.</p> : <>
      {!settings && error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {!settings && error && <Button variant="secondary" onClick={() => setReload((value) => value + 1)}>Retry</Button>}
      {!settings && !error && <p className="text-sm text-gray-400">Loading contact settings...</p>}
      {settings && <div className="max-w-md space-y-3 rounded-xl border border-white/10 bg-black/30 p-3">
        <SegmentedControl label="Avatar shape" value={settings.avatarShape} onChange={(shape) => void save(shape)}
          options={[
            { value: 'square', label: 'Square', disabled: saving || !canManage },
            { value: 'round', label: 'Round', disabled: saving || !canManage },
          ]} />
        <div className="flex items-center gap-3 text-xs text-gray-400">
          <span>Preview</span>
          <UserAvatarShapeContext.Provider value={settings.avatarShape}>
            <UserAvatar name="Contact preview" size="lg" />
          </UserAvatarShapeContext.Provider>
        </div>
        <p className="text-xs text-gray-400" role="status">
          {!canManage ? 'Your group cannot change these settings.' : saving ? 'Saving...' : error ? 'Changes were not saved.' : 'Settings are saved automatically.'}
        </p>
      </div>}
    </>}
  </div>;
}

export const settingsSection: SettingsSectionDefinition = {
  available: ({ appAccess }) => appAccess("contacts") !== "none",
  parameters: [
    { label: "Avatar shape", keywords: "contacts round square picture" },
  ],
  key: 'contacts', label: 'Contacts', description: 'Contact avatar appearance', component: ContactSettingsSection,
  icon: HiOutlineUserGroup, color: app.color, order: 47,
};
