import type { ContactAddress } from '../../api/contacts';
import { searchMapLocations } from '../../api/geocoding';
import { locationQuery } from './contact-validation';

export async function locateAddresses(addresses: ContactAddress[]): Promise<{ addresses: ContactAddress[]; missing: number }> {
  const resolved: ContactAddress[] = [];
  let missing = 0;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    for (const address of addresses) {
      if (address.coordinates) {
        resolved.push(address);
        continue;
      }
      if (controller.signal.aborted) {
        resolved.push(address);
        missing++;
        continue;
      }
      try {
        const [location] = await searchMapLocations(locationQuery(address), controller.signal);
        if (location) resolved.push({ ...address, coordinates: { lat: location.lat, lng: location.lng } });
        else { resolved.push(address); missing++; }
      } catch {
        resolved.push(address);
        missing++;
      }
    }
  } finally {
    clearTimeout(timer);
  }
  return { addresses: resolved, missing };
}
