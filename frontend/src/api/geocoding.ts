import { photonApiUrl } from '../config/geocoding';

export type AddressSuggestion = { street: string; postalCode: string; city: string; region: string; country: string; display: string; coordinates: { lat: number; lng: number } };
export type MapSearchResult = { lat: number; lng: number; name: string };

function coordinatesOf(feature: Record<string, unknown>): { lat: number; lng: number } {
  const geometry = feature.geometry;
  if (!geometry || typeof geometry !== 'object' || !('coordinates' in geometry) || !Array.isArray(geometry.coordinates)) {
    throw new Error('Invalid location coordinates.');
  }
  const [lng, lat] = geometry.coordinates;
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng) ||
    Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new Error('Invalid location coordinates.');
  return { lat, lng };
}

export async function searchMapLocations(query: string, signal: AbortSignal): Promise<MapSearchResult[]> {
  const url = new URL(photonApiUrl);
  url.searchParams.set('q', query);
  url.searchParams.set('limit', '5');
  const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error(`Location search is unavailable (HTTP ${response.status}).`);
  const data: unknown = await response.json();
  if (!data || typeof data !== 'object' || !('features' in data) || !Array.isArray(data.features)) {
    throw new Error('Invalid response from the location service.');
  }
  return data.features.map((feature: unknown): MapSearchResult => {
    if (!feature || typeof feature !== 'object' || !('geometry' in feature) || !('properties' in feature) ||
      !feature.geometry || typeof feature.geometry !== 'object' || !('coordinates' in feature.geometry) ||
      !Array.isArray(feature.geometry.coordinates) || !feature.properties || typeof feature.properties !== 'object') {
      throw new Error('Invalid location suggestion.');
    }
    const { lat, lng } = coordinatesOf(feature);
    const props = feature.properties as Record<string, unknown>;
    const name = ['name', 'street', 'city', 'state', 'country']
      .map((key) => typeof props[key] === 'string' ? props[key] : '')
      .filter((value, index, values) => value && values.indexOf(value) === index)
      .join(', ');
    return { lat, lng, name: name || `${lat.toFixed(5)}, ${lng.toFixed(5)}` };
  });
}

export async function searchAddresses(query: string, signal: AbortSignal): Promise<AddressSuggestion[]> {
  const url = new URL(photonApiUrl);
  url.searchParams.set('q', query);
  url.searchParams.set('lang', 'en');
  url.searchParams.set('limit', '5');
  // Never attach ServerHub cookies or authorization to a geocoding provider.
  const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error(`Address search is unavailable (HTTP ${response.status}).`);
  const data: unknown = await response.json();
  if (!data || typeof data !== 'object' || !('features' in data) || !Array.isArray(data.features)) {
    throw new Error('Invalid response from the address service.');
  }
  return data.features.map((feature: unknown) => {
    if (!feature || typeof feature !== 'object' || !('properties' in feature) || !feature.properties || typeof feature.properties !== 'object') {
      throw new Error('Invalid address suggestion.');
    }
    const props = feature.properties as Record<string, unknown>;
    const text = (key: string): string => typeof props[key] === 'string' ? props[key] : '';
    const kind = text('type') || text('osm_value');
    const name = text('name');
    const street = [text('housenumber'), text('street') || (['street', 'house', 'residential'].includes(kind) ? name : '')].filter(Boolean).join(' ');
    const postalCode = text('postcode');
    const country = text('country') || (kind === 'country' ? name : '');
    const region = text('state') || (kind === 'state' ? name : '');
    const city = text('city') || text('town') || text('village') || text('district')
      || (['city', 'town', 'village', 'municipality'].includes(kind) ? name : '')
      || (!street && kind !== 'country' && kind !== 'state' ? name : '');
    const display = [name, street, postalCode, city, region, country].filter((value, index, values) => value && values.indexOf(value) === index).join(', ');
    return { street, postalCode, city, region, country, display, coordinates: coordinatesOf(feature) };
  }).filter((suggestion) => suggestion.display);
}
