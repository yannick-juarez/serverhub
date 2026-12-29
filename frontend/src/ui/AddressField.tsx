import { useEffect, useId, useState } from 'react';
import Input from '../components/Input';
import { searchAddresses, type AddressSuggestion } from '../api/geocoding';

export type AddressValue = { street: string; postalCode: string; city: string; country: string; region?: string; coordinates?: { lat: number; lng: number } };
export default function AddressField({ value, onChange }: { value: AddressValue; onChange: (value: AddressValue) => void }) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    setSuggestions([]);
    setError('');
    setLoading(false);
    if (query.trim().length < 3) return;
    setLoading(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void searchAddresses(query.trim(), controller.signal).then((items) => {
        if (!controller.signal.aborted) setSuggestions(items);
      }).catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Search failed.');
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 700);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query]);
  return (
    <div className="space-y-3 rounded-lg border border-white/10 p-3">
      <p className="text-xs text-gray-500">Searches are sent to Photon. Contacts also send manually entered locations to find map coordinates when saved. Other profile fields are not shared.</p>
      <div className="space-y-2">
        <label htmlFor={`${id}-search`} className="block text-xs text-gray-300">Search for a city or address</label>
        <Input id={`${id}-search`} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Street, city, country (at least 3 characters)" />
        {loading && <p role="status" className="text-xs text-gray-400">Searching...</p>}
        {error && <p role="alert" className="text-xs text-red-300">{error} You can still enter the address manually.</p>}
        {!loading && !error && query.trim().length >= 3 && suggestions.length === 0 && <p role="status" className="text-xs text-gray-500">No suggestions available.</p>}
        {suggestions.length > 0 && <ul aria-label="Address suggestions" className="rounded-lg border border-white/10 bg-zinc-900">
          {suggestions.map((suggestion, index) => <li key={`${suggestion.display}-${index}`}>
            <button type="button" className="w-full p-3 text-left text-xs hover:bg-white/10 focus-visible:outline focus-visible:outline-violet-300"
              onClick={() => {
                const { street, postalCode, city, region, country, coordinates } = suggestion;
                onChange({ ...value, street, postalCode, city, region, country, coordinates });
                setQuery('');
              }}>{suggestion.display}</button>
          </li>)}
        </ul>}
        <p className="text-xs text-gray-500"><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline">© OpenStreetMap contributors</a> · Photon availability is not guaranteed.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {(['street', 'postalCode', 'city', 'region', 'country'] as const).map((field) => <div key={field} className="space-y-2">
          <label htmlFor={`${id}-${field}`} className="block text-xs text-gray-300">{{ street: 'Street', postalCode: 'Postal code', city: 'City', region: 'Region', country: 'Country' }[field]}</label>
          <Input id={`${id}-${field}`} value={value[field] ?? ''} onChange={(event) => onChange({ ...value, [field]: event.target.value, coordinates: undefined })}
            autoComplete={{ street: 'street-address', postalCode: 'postal-code', city: 'address-level2', region: 'address-level1', country: 'country-name' }[field]} />
        </div>)}
      </div>
    </div>
  );
}
