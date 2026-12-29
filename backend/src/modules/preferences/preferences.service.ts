import { readStorage, updateStorage, type PlatformPreferences } from '../storage/storage.service';

export async function getPreferences(): Promise<PlatformPreferences> {
  const storage = await readStorage();
  return storage.preferences;
}

export async function patchPreferences(patch: Record<string, unknown>): Promise<PlatformPreferences> {
  const nextPatch = { ...patch };

  // Folders of the server that Files used to open: it only reaches Assets and Sources now.
  delete nextPatch.filesRoot;
  delete nextPatch.filesExtraRoots;

  if (Object.prototype.hasOwnProperty.call(nextPatch, 'filesPreviewMaxMb')) {
    const requested = nextPatch.filesPreviewMaxMb;
    const numeric = typeof requested === 'number' ? requested : Number(requested);

    if (!Number.isFinite(numeric) || numeric <= 0) {
      throw new Error('filesPreviewMaxMb must be a positive number');
    }

    // Keep a server-side guardrail for preview memory usage.
    nextPatch.filesPreviewMaxMb = Math.min(Math.max(Math.floor(numeric), 1), 300);
  }

  let preferences: PlatformPreferences = {};

  await updateStorage((current) => {
    preferences = {
      ...current.preferences,
      ...nextPatch,
    } as PlatformPreferences;

    return {
      ...current,
      preferences,
    };
  });

  return preferences;
}
