import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { MapContainer, Marker, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import L, { type Map as LeafletMap } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { FaLocationArrow } from 'react-icons/fa6';
import { FolderIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import { LuLayers2 } from 'react-icons/lu';
import { searchMapLocations, type MapSearchResult } from '../../api/geocoding';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import { useToast } from '../../hooks/useToast';
import { ToastContainer } from '../../components/ToastContainer';
import { mapGridUrl, mapProviders } from './providers';
import Timeline from './Timeline';

type Mode = 'map' | 'sat';
const markerIcon = L.divIcon({ className: 'custom-pulse-icon', iconSize: [30, 30] });
const userIcon = L.divIcon({ className: 'custom-pulse-icon user-location', iconSize: [30, 30] });

function MapControls({ locked, maxZoom, onMap }: { locked: boolean; maxZoom: number; onMap: (map: LeafletMap) => void }) {
  const map = useMap();
  useEffect(() => {
    onMap(map);
    map.setMaxZoom(maxZoom);
    if (map.getZoom() > maxZoom) map.setZoom(maxZoom);
  }, [map, maxZoom, onMap]);
  useEffect(() => {
    const handlers = [map.dragging, map.scrollWheelZoom, map.doubleClickZoom, map.touchZoom, map.boxZoom, map.keyboard];
    handlers.forEach((handler) => locked ? handler.disable() : handler.enable());
  }, [map, locked]);
  return null;
}

function MapContextMenu({ enabled, onCopy }: { enabled: boolean; onCopy: (value: string) => void }) {
  useMapEvents({
    contextmenu(event) {
      if (!enabled) return;
      const coordinates = `${event.latlng.lat.toFixed(5)}, ${event.latlng.lng.toFixed(5)}`;
      onCopy(coordinates);
    },
  });
  return null;
}

function SearchMarker({ result, onCopy, maxZoom }: { result: MapSearchResult; onCopy: (value: string) => void; maxZoom: number }) {
  const markerRef = useRef<L.Marker>(null);
  const map = useMap();
  useEffect(() => {
    const timer = window.setTimeout(() => markerRef.current?.openPopup(), 500);
    return () => window.clearTimeout(timer);
  }, []);
  return <Marker ref={markerRef} position={[result.lat, result.lng]} icon={markerIcon}>
    <Popup autoClose={false} closeOnClick={false}>
      <div className="min-w-52 rounded border border-white/10 bg-black/90 p-3 text-white">
        <p className="font-semibold">{result.name}</p>
        <p className="text-orange-400">{result.lat.toFixed(5)}, {result.lng.toFixed(5)}</p>
        <div className="mt-2 flex gap-2">
          <button type="button" className={buttonClass} onClick={() => onCopy(`${result.lat}, ${result.lng}`)}>Copy</button>
          <button type="button" className={buttonClass} onClick={() => map.flyTo([result.lat, result.lng], Math.min(16, maxZoom))}>Zoom</button>
        </div>
      </div>
    </Popup>
  </Marker>;
}

const buttonClass = 'rounded-lg p-2 text-white hover:bg-white/15 focus:outline-none focus:ring-2 focus:ring-white/60';

export default function MapView({ mode }: { mode: Mode }) {
  useDocumentTitle(`${mode === 'sat' ? 'Satellites' : 'Map'} - ServerHub`);
  const params = useParams();
  const parsedLat = Number(params.lat);
  const parsedLng = Number(params.lng);
  const parsedZoom = Number(params.zoom);
  const validParams = params.lat !== undefined && params.lng !== undefined && params.zoom !== undefined &&
    Number.isFinite(parsedLat) && Math.abs(parsedLat) <= 90 && Number.isFinite(parsedLng) && Math.abs(parsedLng) <= 180 &&
    Number.isFinite(parsedZoom) && parsedZoom >= 0 && parsedZoom <= 18;
  const [provider, setProvider] = useState<(typeof mapProviders)[number]>(mapProviders[0]);
  const [showSearch, setShowSearch] = useState(false);
  const [showFiles, setShowFiles] = useState(false);
  const [showLayers, setShowLayers] = useState(false);
  const [locked, setLocked] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<MapSearchResult[]>([]);
  const [userPosition, setUserPosition] = useState<[number, number] | null>(null);
  const [searching, setSearching] = useState(false);
  const [exampleFolder, setExampleFolder] = useState<'events' | 'facebook' | null>(null);
  const { toasts, showToast, removeToast } = useToast();
  const mapRef = useRef<LeafletMap | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef<AbortController | null>(null);
  const onMap = useCallback((map: LeafletMap) => { mapRef.current = map; }, []);

  const copy = async (value: string) => {
    try {
      if (!navigator.clipboard) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(value);
      showToast({ title: `Coordinates copied: ${value}`, type: 'success' });
    } catch {
      showToast({ title: 'Unable to copy coordinates.', type: 'error' });
    }
  };

  useEffect(() => () => requestRef.current?.abort(), []);
  useEffect(() => {
    if (showSearch) searchRef.current?.focus();
  }, [showSearch]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      const editing = target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName));
      if (event.key === 'Escape') setShowSearch(false);
      if (editing || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.code === 'Space') { event.preventDefault(); setShowSearch(true); }
      if (mode === 'sat' && event.key === 'Enter') { event.preventDefault(); setLocked((value) => !value); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode]);

  const search = async () => {
    const value = query.trim();
    if (!value) return;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setSearching(true);
    try {
      const locations = await searchMapLocations(value, controller.signal);
      if (controller.signal.aborted) return;
      if (!locations.length) {
        showToast({ title: 'No locations found.', type: 'error' });
        return;
      }
      const result = locations[0];
      setResults((previous) => [...previous, result]);
      mapRef.current?.flyTo([result.lat, result.lng], Math.min(12, provider.maxZoom));
      setQuery('');
      setShowSearch(false);
    } catch (error) {
      if (!controller.signal.aborted) showToast({ title: error instanceof Error ? error.message : 'Location search failed.', type: 'error' });
    } finally {
      if (requestRef.current === controller) setSearching(false);
    }
  };

  const locate = () => {
    if (!navigator.geolocation) { showToast({ title: 'Geolocation is not supported by your browser.', type: 'error' }); return; }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const position: [number, number] = [coords.latitude, coords.longitude];
        setUserPosition(position);
        mapRef.current?.flyTo(position, provider.maxZoom, { duration: 1.5 });
      },
      () => showToast({ title: 'Unable to retrieve your location. Please allow location access and try again.', type: 'error' }),
    );
  };

  return (
    <div className="relative h-full min-h-0 w-full overflow-hidden bg-black text-white">
      <MapContainer center={validParams ? [parsedLat, parsedLng] : [45, 5]} zoom={validParams ? parsedZoom : 5}
        zoomControl={false} maxZoom={provider.maxZoom} className="relative z-0 h-full w-full">
        <MapControls locked={locked && mode === 'sat'} maxZoom={provider.maxZoom} onMap={onMap} />
        <MapContextMenu enabled={mode === 'map'} onCopy={(value) => void copy(value)} />
        <TileLayer url={provider.url} attribution={provider.attribution} maxZoom={provider.maxZoom} />
        <TileLayer url={mapGridUrl} maxZoom={provider.maxZoom} />
        {results.map((result, index) => (
          <SearchMarker key={`${result.lat}:${result.lng}:${index}`} result={result} maxZoom={provider.maxZoom} onCopy={(value) => void copy(value)} />
        ))}
        {userPosition && <Marker position={userPosition} icon={userIcon}><Popup>User location: {userPosition[0].toFixed(5)}, {userPosition[1].toFixed(5)}</Popup></Marker>}
      </MapContainer>
      {mode === 'sat' && <>
        <div className="pointer-events-none absolute inset-0 z-[400]">
          <div className={`absolute inset-x-0 top-0 h-1/4 bg-black/30 ${locked ? 'backdrop-blur-sm' : ''}`} />
          <div className={`absolute inset-x-0 bottom-0 h-1/4 bg-black/30 ${locked ? 'backdrop-blur-sm' : ''}`} />
          <div className={`absolute left-0 top-1/4 h-1/2 w-1/4 bg-black/30 ${locked ? 'backdrop-blur-sm' : ''}`} />
          <div className={`absolute right-0 top-1/4 h-1/2 w-1/4 bg-black/30 ${locked ? 'backdrop-blur-sm' : ''}`} />
          <div className="absolute left-1/4 top-1/4 h-6 w-6 border-l-2 border-t-2 border-white" />
          <div className="absolute right-1/4 top-1/4 h-6 w-6 border-r-2 border-t-2 border-white" />
          <div className="absolute bottom-1/4 left-1/4 h-6 w-6 border-b-2 border-l-2 border-white" />
          <div className="absolute bottom-1/4 right-1/4 h-6 w-6 border-b-2 border-r-2 border-white" />
          <div className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 transition-all ${locked ? 'h-1/2 w-1/2' : 'h-32 w-32'}`}>
            <div className="absolute left-0 top-1/2 h-1 w-6 -translate-y-1/2 border border-black bg-white/90" />
            <div className="absolute right-0 top-1/2 h-1 w-6 -translate-y-1/2 border border-black bg-white/90" />
            <div className="absolute left-1/2 top-0 h-6 w-1 -translate-x-1/2 border border-black bg-white/90" />
            <div className="absolute bottom-0 left-1/2 h-6 w-1 -translate-x-1/2 border border-black bg-white/90" />
          </div>
          <div className="absolute left-1/2 top-[18%] -translate-x-1/2 text-xl font-semibold">{locked ? 'AREA LOCKED' : 'Select an area'}</div>
          <div className="absolute bottom-1/4 right-1/4 translate-y-6 text-xs">Return to {locked ? 'unlock' : 'lock'} area</div>
        </div>
        <button type="button" onClick={() => setLocked((value) => !value)} className="absolute bottom-20 left-1/2 z-[500] -translate-x-1/2 rounded border border-white/20 bg-black/70 px-3 py-1 text-xs">{locked ? 'Unlock area' : 'Lock area'}</button>
        <Timeline />
      </>}
      {showSearch && <form onSubmit={(event) => { event.preventDefault(); void search(); }} className="absolute left-1/2 top-1/3 z-[600] w-[min(90%,32rem)] -translate-x-1/2 rounded-xl border border-white/10 bg-black/80 p-3 shadow-xl backdrop-blur-md">
        <input ref={searchRef} aria-label="Search for a location or address" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search for a location or address" className="w-full bg-transparent text-lg text-white outline-none" />
        <div className="mt-2 flex justify-between text-xs text-white/60"><span>Enter to search, Esc to close</span><button type="submit" disabled={searching}>{searching ? 'Searching...' : 'Search'}</button></div>
      </form>}
      {showFiles && <div role="dialog" aria-label="File Explorer" className="absolute left-1/4 top-1/4 z-[600] h-1/3 w-1/2 overflow-auto rounded-md border border-white/20 bg-black/90 p-4 shadow-xl">
        <div className="flex items-center justify-between"><h2 className="font-semibold">{mode === 'sat' ? 'Requests' : 'File Explorer'}</h2><button type="button" onClick={() => setShowFiles(false)} aria-label="Close file explorer" className={buttonClass}>×</button></div>
        {mode === 'sat' ? <>
          <p className="mt-2 text-xs text-white/60">Example request browser; not connected to ServerHub files.</p>
          <div className="mt-4 flex gap-8">
            <button type="button" onClick={() => setExampleFolder('events')} className="h-fit rounded bg-white/10 px-3 py-2">Events</button>
            {exampleFolder && <div className="flex flex-col items-start gap-2">
              {exampleFolder === 'events' && <button type="button" onClick={() => setExampleFolder('facebook')} className="rounded bg-white/10 px-3 py-2">Facebook</button>}
              <span className="text-sm">{exampleFolder === 'events' ? 'GET · All Events' : 'POST · Import Facebook Event'}</span>
            </div>}
          </div>
        </> : <p className="mt-4 text-white/60">content</p>}
      </div>}
      <div className="absolute right-3 top-3 z-[600] flex flex-col gap-1 rounded-xl border border-white/10 bg-black/70 p-1 backdrop-blur-md">
        <button type="button" aria-label="Search" aria-pressed={showSearch} className={buttonClass} onClick={() => setShowSearch((value) => !value)}><MagnifyingGlassIcon className="h-4 w-4" /></button>
        <button type="button" aria-label="File Explorer" aria-pressed={showFiles} className={buttonClass} onClick={() => setShowFiles((value) => !value)}><FolderIcon className="h-4 w-4" /></button>
        <button type="button" aria-label="Map layers" aria-expanded={showLayers} className={buttonClass} onClick={() => setShowLayers((value) => !value)}><LuLayers2 className="h-4 w-4" /></button>
        <button type="button" aria-label="Current location" className={buttonClass} onClick={locate}><FaLocationArrow className="h-4 w-4" /></button>
        {showLayers && <div className="absolute right-full top-20 mr-2 w-32 rounded border border-white/10 bg-black/90 p-1">
          {mapProviders.map((item) => <button key={item.name} type="button" aria-pressed={provider.name === item.name} onClick={() => { setProvider(item); setShowLayers(false); }} className="block w-full rounded px-2 py-1 text-left text-xs hover:bg-white/10">{item.name}</button>)}
        </div>}
      </div>
      <div className="pointer-events-none absolute z-[1000]"><ToastContainer toasts={toasts} onRemove={removeToast} /></div>
    </div>
  );
}
