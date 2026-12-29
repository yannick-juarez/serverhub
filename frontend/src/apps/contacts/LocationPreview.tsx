import { lazy, Suspense } from 'react';
import type { ContactAddress } from '../../api/contacts';

const LocationMap = lazy(() => import('./LocationMap'));

export default function LocationPreview({ address }: { address: ContactAddress }) {
  if (!address.coordinates) return <p role="status" className="mt-3 text-xs text-gray-400">
    Map preview unavailable: no coordinates saved for this location.
  </p>;
  return <div className="mt-3">
    <Suspense fallback={<p role="status" className="text-xs text-gray-400">Loading map preview...</p>}>
      <LocationMap coordinates={address.coordinates} zoom={address.street ? 15 : address.city ? 12 : 8} />
    </Suspense>
    <p className="mt-1 text-xs text-gray-400">Approximate location</p>
  </div>;
}
