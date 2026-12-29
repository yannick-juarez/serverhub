import { CircleMarker, MapContainer, TileLayer } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import type { ContactAddress } from '../../api/contacts';
import { mapProviders } from '../map-view/providers';

const provider = mapProviders.find((item) => item.name === 'OSM')!;

export default function LocationMap({ coordinates, zoom }: { coordinates: NonNullable<ContactAddress['coordinates']>; zoom: number }) {
  const position: [number, number] = [coordinates.lat, coordinates.lng];
  return <MapContainer center={position} zoom={zoom} scrollWheelZoom={false}
    className="relative z-0 h-40 w-full overflow-hidden rounded-md" aria-label="Location map preview">
    <TileLayer url={provider.url} attribution={provider.attribution} maxZoom={provider.maxZoom} />
    <CircleMarker center={position} radius={7} pathOptions={{ color: 'white', fillColor: '#ef4444', fillOpacity: 1 }} />
  </MapContainer>;
}
