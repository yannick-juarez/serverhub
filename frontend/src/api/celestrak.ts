import { ApiError, apiRequest } from './http';

type CelesTrakEntry = {
  OBJECT_NAME?: string; OBJECT_ID?: string; NORAD_CAT_ID?: number; EPOCH?: string;
  TLE_LINE1?: string; TLE_LINE2?: string; INCLINATION?: number; MEAN_MOTION?: number;
};
export type CelestrakSearchItem = {
  id: string; title: string; subtitle: string; meta: string; noradId?: string;
  tleLine1?: string; tleLine2?: string; meanMotion?: number; inclination?: number;
};
export type CelestrakCacheStatus = 'hit' | 'miss' | 'bypass' | 'unknown';
type Options = { signal?: AbortSignal; skipCache?: boolean };

export async function searchCelestrakSatellites(query: string, options?: Options): Promise<{ items: CelestrakSearchItem[]; cache: CelestrakCacheStatus }> {
  const params = new URLSearchParams({ query: query.trim() });
  if (options?.skipCache) params.set('skipCache', '1');
  const result = await apiRequest<{ items: CelesTrakEntry[]; cache: CelestrakCacheStatus }>(`/globe/satellites?${params}`, { signal: options?.signal });
  return { cache: result.cache, items: result.items.map((entry) => {
    const id = String(entry.NORAD_CAT_ID ?? 'unknown');
    return {
      id, noradId: id, title: entry.OBJECT_NAME ?? `NORAD ${id}`,
      subtitle: `NORAD ${id} · ${entry.OBJECT_ID ?? 'Unknown'}`,
      meta: [entry.EPOCH ? `Epoch ${entry.EPOCH}` : 'TLE',
        typeof entry.INCLINATION === 'number' ? `Incl ${entry.INCLINATION.toFixed(1)}°` : '',
        typeof entry.MEAN_MOTION === 'number' ? `MM ${entry.MEAN_MOTION.toFixed(2)}` : ''].filter(Boolean).join(' · '),
      tleLine1: entry.TLE_LINE1, tleLine2: entry.TLE_LINE2, meanMotion: entry.MEAN_MOTION, inclination: entry.INCLINATION,
    };
  }) };
}
export async function fetchCelestrakTle(noradId: string, options?: Options): Promise<{ noradId: string; line1: string; line2: string } | null> {
  const params = new URLSearchParams();
  if (options?.skipCache) params.set('skipCache', '1');
  try {
    return await apiRequest(`/globe/satellites/${encodeURIComponent(noradId)}?${params}`, { signal: options?.signal });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}
