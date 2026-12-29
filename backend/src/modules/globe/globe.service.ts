export class GlobeError extends Error {
  constructor(message: string, public readonly statusCode: number) { super(message); }
}

type CacheEntry = { expires: number; value: unknown };
const cache = new Map<string, CacheEntry>();
type CacheStatus = 'hit' | 'miss' | 'bypass';

async function cached<T>(key: string, ttl: number, bypass: boolean, load: () => Promise<T>): Promise<{ value: T; cache: CacheStatus }> {
  const existing = cache.get(key);
  if (!bypass && existing && existing.expires > Date.now()) return { value: existing.value as T, cache: 'hit' };
  const value = await load();
  if (cache.size >= 100) {
    const first = cache.keys().next().value;
    if (first) cache.delete(first);
  }
  cache.set(key, { value, expires: Date.now() + ttl });
  return { value, cache: bypass ? 'bypass' : 'miss' };
}

async function upstream(url: URL): Promise<Response> {
  try {
    return await fetch(url, { signal: AbortSignal.timeout(12000) });
  } catch (error) {
    console.error('[Globe] Upstream request failed:', error);
    throw new GlobeError('Globe data provider is unavailable.', 502);
  }
}

export async function searchSatellites(query: string, bypass: boolean) {
  return cached(`sat:${query.toLowerCase()}`, 300000, bypass, async () => {
    const url = new URL('https://celestrak.org/NORAD/elements/gp.php');
    url.searchParams.set(/^\d+$/.test(query) ? 'CATNR' : 'NAME', query);
    url.searchParams.set('FORMAT', 'json');
    const response = await upstream(url);
    if (!response.ok) throw new GlobeError(`CelesTrak returned HTTP ${response.status}.`, 502);
    const text = await response.text();
    if (text.trim().startsWith('No GP data found')) return [];
    let data: unknown;
    try { data = JSON.parse(text); } catch { throw new GlobeError('Invalid response from CelesTrak.', 502); }
    if (!Array.isArray(data) || data.some((entry) => !entry || typeof entry !== 'object' || Array.isArray(entry))) {
      throw new GlobeError('Invalid response from CelesTrak.', 502);
    }
    return data.slice(0, 50);
  });
}

export async function satelliteTle(id: string, bypass: boolean) {
  return cached(`tle:${id}`, 12 * 60 * 60 * 1000, bypass, async () => {
    const url = new URL('https://celestrak.org/NORAD/elements/gp.php');
    url.searchParams.set('CATNR', id);
    url.searchParams.set('FORMAT', 'tle');
    const response = await upstream(url);
    if (!response.ok) throw new GlobeError(`CelesTrak returned HTTP ${response.status}.`, 502);
    const lines = (await response.text()).split('\n').map((line) => line.trim()).filter(Boolean);
    const index = lines.findIndex((line) => line.startsWith('1 '));
    if (index < 0 && lines.some((line) => line.startsWith('No GP data found'))) throw new GlobeError('Satellite not found.', 404);
    if (index < 0 || !lines[index + 1]?.startsWith('2 ')) throw new GlobeError('Invalid TLE response from CelesTrak.', 502);
    return { noradId: id, line1: lines[index], line2: lines[index + 1] };
  });
}
